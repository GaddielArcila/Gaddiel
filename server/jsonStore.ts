import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const WORKSPACE_ID = 'erp_workspace';

export type StoreCollectionName =
  | 'workspace'
  | 'users'
  | 'sessions'
  | 'businessSettings'
  | 'products'
  | 'priceHistory'
  | 'specialPrices'
  | 'lots'
  | 'productions'
  | 'inventoryMovements'
  | 'customers'
  | 'sales'
  | 'reservations'
  | 'productionPlans'
  | 'auditLogs';

const ALLOWED_COLLECTIONS: ReadonlySet<StoreCollectionName> = new Set([
  'workspace',
  'users',
  'sessions',
  'businessSettings',
  'products',
  'priceHistory',
  'specialPrices',
  'lots',
  'productions',
  'inventoryMovements',
  'customers',
  'sales',
  'reservations',
  'productionPlans',
  'auditLogs',
]);

export interface WorkspaceMeta {
  initialized: boolean;
  adminUserId: string;
  adminUsername: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface StoredUser {
  id: string;
  ownerId: string;
  username: string;
  displayName: string;
  role: 'administrador' | 'produccion' | 'caja' | 'panadero';
  active: boolean;
  passwordHash: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface StoredSession {
  tokenHash: string;
  userId: string;
  createdAtMs: number;
  expiresAtMs: number;
}

export interface StoreRecord {
  id: string;
  ownerId: string;
  createdAt?: { millis: number };
  updatedAt?: { millis: number };
  [key: string]: unknown;
}

export interface ErpDatabaseSnapshot {
  workspace: WorkspaceMeta;
  users: StoredUser[];
  sessions: StoredSession[];
  businessSettings: StoreRecord[];
  products: StoreRecord[];
  priceHistory: StoreRecord[];
  specialPrices: StoreRecord[];
  lots: StoreRecord[];
  productions: StoreRecord[];
  inventoryMovements: StoreRecord[];
  customers: StoreRecord[];
  sales: StoreRecord[];
  reservations: StoreRecord[];
  productionPlans: StoreRecord[];
  auditLogs: StoreRecord[];
}

interface SignedEnvelope<T> {
  version: 1;
  collection: StoreCollectionName;
  updatedAtMs: number;
  sha256: string;
  data: T;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const BACKUP_DIR = path.resolve(DATA_DIR, 'backups');

function defaultWorkspaceMeta(): WorkspaceMeta {
  return {
    initialized: false,
    adminUserId: '',
    adminUsername: '',
    createdAtMs: 0,
    updatedAtMs: 0,
  };
}

function defaultCollectionData<K extends StoreCollectionName>(
  collection: K
): ErpDatabaseSnapshot[K] {
  if (collection === 'workspace') {
    return defaultWorkspaceMeta() as ErpDatabaseSnapshot[K];
  }
  return [] as unknown as ErpDatabaseSnapshot[K];
}

function assertSafeCollectionPath(fileName: string, baseDir: string): string {
  const resolved = path.resolve(baseDir, fileName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Ruta de almacenamiento fuera del directorio autorizado.');
  }
  return resolved;
}

function getCollectionFilePath(collection: StoreCollectionName): string {
  if (!ALLOWED_COLLECTIONS.has(collection)) {
    throw new Error(`Colección no permitida: ${collection}`);
  }
  return assertSafeCollectionPath(`${collection}.json`, DATA_DIR);
}

function getBackupFilePath(collection: StoreCollectionName): string {
  if (!ALLOWED_COLLECTIONS.has(collection)) {
    throw new Error(`Colección no permitida: ${collection}`);
  }
  return assertSafeCollectionPath(`${collection}.bak.json`, BACKUP_DIR);
}

function computeDigest(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function verifyAndUnwrap<K extends StoreCollectionName>(
  collection: K,
  rawText: string
): ErpDatabaseSnapshot[K] {
  const parsed = JSON.parse(rawText) as Partial<SignedEnvelope<ErpDatabaseSnapshot[K]>>;
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    parsed.version !== 1 ||
    parsed.collection !== collection ||
    typeof parsed.sha256 !== 'string' ||
    parsed.data === undefined
  ) {
    throw new Error(`Formato inválido en archivo ${collection}.json`);
  }

  const expectedDigest = computeDigest(parsed.data);
  const actualBuf = Buffer.from(parsed.sha256, 'hex');
  const expectedBuf = Buffer.from(expectedDigest, 'hex');
  if (
    actualBuf.length === 0 ||
    actualBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(actualBuf, expectedBuf)
  ) {
    throw new Error(`Verificación de integridad fallida en ${collection}.json`);
  }

  return parsed.data;
}

async function ensureDirectories(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  await fs.mkdir(BACKUP_DIR, { recursive: true, mode: 0o700 });
  await fs.chmod(DATA_DIR, 0o700).catch(() => undefined);
  await fs.chmod(BACKUP_DIR, 0o700).catch(() => undefined);
}

async function atomicWriteEnvelope<K extends StoreCollectionName>(
  targetPath: string,
  collection: K,
  data: ErpDatabaseSnapshot[K]
): Promise<void> {
  const envelope: SignedEnvelope<ErpDatabaseSnapshot[K]> = {
    version: 1,
    collection,
    updatedAtMs: Date.now(),
    sha256: computeDigest(data),
    data,
  };
  const serialized = JSON.stringify(envelope, null, 2);
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const tempPath = assertSafeCollectionPath(
    `${base}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`,
    dir
  );

  const handle = await fs.open(tempPath, 'w', 0o600);
  try {
    await handle.writeFile(serialized, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }

  await fs.rename(tempPath, targetPath);
  await fs.chmod(targetPath, 0o600).catch(() => undefined);
}

async function readCollectionFromDisk<K extends StoreCollectionName>(
  collection: K
): Promise<ErpDatabaseSnapshot[K]> {
  const primaryPath = getCollectionFilePath(collection);
  const backupPath = getBackupFilePath(collection);

  try {
    const raw = await fs.readFile(primaryPath, 'utf8');
    return verifyAndUnwrap(collection, raw);
  } catch (primaryErr) {
    const isMissing =
      primaryErr &&
      typeof primaryErr === 'object' &&
      'code' in primaryErr &&
      (primaryErr as { code: string }).code === 'ENOENT';

    // Si existe respaldo válido, recuperar automáticamente
    try {
      const bakRaw = await fs.readFile(backupPath, 'utf8');
      const recovered = verifyAndUnwrap(collection, bakRaw);
      await atomicWriteEnvelope(primaryPath, collection, recovered);
      return recovered;
    } catch {
      if (isMissing) {
        const emptyData = defaultCollectionData(collection);
        await atomicWriteEnvelope(primaryPath, collection, emptyData);
        await atomicWriteEnvelope(backupPath, collection, emptyData);
        return emptyData;
      }
      throw primaryErr;
    }
  }
}

async function writeCollectionToDisk<K extends StoreCollectionName>(
  collection: K,
  data: ErpDatabaseSnapshot[K]
): Promise<void> {
  const primaryPath = getCollectionFilePath(collection);
  const backupPath = getBackupFilePath(collection);

  // Actualizar respaldo con la versión previa o confirmada antes de sobreescribir
  try {
    const existingRaw = await fs.readFile(primaryPath, 'utf8');
    const verifiedPrev = verifyAndUnwrap(collection, existingRaw);
    await atomicWriteEnvelope(backupPath, collection, verifiedPrev);
  } catch {
    // Si no había archivo previo válido, respaldar el nuevo estado directamente
  }

  await atomicWriteEnvelope(primaryPath, collection, data);
  await atomicWriteEnvelope(backupPath, collection, data);
}

let cachedSnapshot: ErpDatabaseSnapshot | null = null;
let revisionCounter = 1;
let lockChain: Promise<void> = Promise.resolve();
const changeListeners = new Set<(revision: number) => void>();

export function getStoreRevision(): number {
  return revisionCounter;
}

export function subscribeStoreChanges(listener: (revision: number) => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

function notifyStoreChanged(): void {
  revisionCounter += 1;
  for (const listener of changeListeners) {
    try {
      listener(revisionCounter);
    } catch {
      // Ignorar errores de suscriptores SSE cerrados
    }
  }
}

async function loadInitialSnapshot(): Promise<ErpDatabaseSnapshot> {
  if (cachedSnapshot) {
    return cachedSnapshot;
  }
  await ensureDirectories();
  const [
    workspace,
    users,
    sessions,
    businessSettings,
    products,
    priceHistory,
    specialPrices,
    lots,
    productions,
    inventoryMovements,
    customers,
    sales,
    reservations,
    productionPlans,
    auditLogs,
  ] = await Promise.all([
    readCollectionFromDisk('workspace'),
    readCollectionFromDisk('users'),
    readCollectionFromDisk('sessions'),
    readCollectionFromDisk('businessSettings'),
    readCollectionFromDisk('products'),
    readCollectionFromDisk('priceHistory'),
    readCollectionFromDisk('specialPrices'),
    readCollectionFromDisk('lots'),
    readCollectionFromDisk('productions'),
    readCollectionFromDisk('inventoryMovements'),
    readCollectionFromDisk('customers'),
    readCollectionFromDisk('sales'),
    readCollectionFromDisk('reservations'),
    readCollectionFromDisk('productionPlans'),
    readCollectionFromDisk('auditLogs'),
  ]);

  cachedSnapshot = {
    workspace,
    users,
    sessions,
    businessSettings,
    products,
    priceHistory,
    specialPrices,
    lots,
    productions,
    inventoryMovements,
    customers,
    sales,
    reservations,
    productionPlans,
    auditLogs,
  };
  return cachedSnapshot;
}

export async function initializeJsonStore(): Promise<void> {
  await withStoreLock(async () => {
    await loadInitialSnapshot();
  });
}

function cloneSnapshot(snap: ErpDatabaseSnapshot): ErpDatabaseSnapshot {
  return structuredClone(snap);
}

export async function withStoreLock<T>(
  fn: (db: ErpDatabaseSnapshot, markDirty: (...cols: StoreCollectionName[]) => void) => Promise<T> | T
): Promise<T> {
  const prevLock = lockChain;
  let releaseLock!: () => void;
  lockChain = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });

  await prevLock;
  try {
    const current = await loadInitialSnapshot();
    const working = cloneSnapshot(current);
    const dirtyCols = new Set<StoreCollectionName>();
    const markDirty = (...cols: StoreCollectionName[]) => {
      for (const c of cols) {
        if (ALLOWED_COLLECTIONS.has(c)) dirtyCols.add(c);
      }
    };

    const result = await fn(working, markDirty);

    if (dirtyCols.size > 0) {
      await ensureDirectories();
      const colsToWrite = Array.from(dirtyCols);
      for (const col of colsToWrite) {
        await writeCollectionToDisk(col, working[col]);
      }
      cachedSnapshot = working;

      const hasDomainChange = colsToWrite.some((c) => c !== 'sessions');
      if (hasDomainChange) {
        notifyStoreChanged();
      }
    }

    return result;
  } finally {
    releaseLock();
  }
}

export async function readStoreSnapshot(): Promise<ErpDatabaseSnapshot> {
  return withStoreLock((db) => cloneSnapshot(db));
}
