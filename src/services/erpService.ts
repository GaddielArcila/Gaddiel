import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  BusinessSettings,
  CostBreakdown,
  Customer,
  ErpRole,
  Lot,
  LotStatus,
  MovementType,
  Product,
  Production,
  ProductionPlan,
  Reservation,
  ReservationItem,
  ReservationPayment,
  Sale,
  SaleItem,
  SpecialPrice,
  VolumePriceTier,
  WorkspaceMember,
} from '../types/erp';

export const WORKSPACE_ID = 'erp_workspace';
export const BOOTSTRAP_ADMIN_EMAIL = 'gaddielarcila@gmail.com';

export class BusinessRuleError extends Error {
  statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'BusinessRuleError';
    this.statusCode = statusCode;
  }
}

const VALIDATION_LIMITS = {
  businessName: 120,
  productName: 120,
  productDescription: 500,
  productType: 60,
  presentation: 80,
  imageUrl: 300,
  lotCode: 64,
  location: 100,
  responsible: 100,
  observations: 500,
  reason: 250,
  customerName: 120,
  phone: 30,
  email: 120,
  address: 250,
  preferences: 250,
  notes: 300,
} as const;

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
}

function getTodayInTimezone(timezone = 'America/Lima'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function computeLotStatus(physical: number, available: number, minStock: number): LotStatus {
  if (physical <= 0 || available <= 0) return 'agotado';
  if (available <= minStock) return 'stock_bajo';
  return 'disponible';
}

function formatMovCode(movementCount: number, offset = 1): string {
  const nextNum = Math.max(1, movementCount + offset);
  return `MOV-${String(nextNum).padStart(5, '0')}`;
}

function defaultSettingsPayload(ownerId: string) {
  return {
    ownerId,
    businessName: 'Panificadora Artesanal',
    currency: 'PEN' as const,
    timezone: 'America/Lima',
    safetyStockDefault: 15,
    paymentMethods: ['Efectivo', 'Yape', 'Plin', 'Transferencia', 'Tarjeta', 'Otro'],
    segmentationConfig: {
      frequentMinPurchases: 3,
      vipMinSpent: 500,
      inactiveDays: 30,
    },
  };
}

function makeAuditPayload(params: {
  ownerId: string;
  module: string;
  action: string;
  description: string;
  referenceCode: string;
  userEmail: string;
}) {
  return {
    ownerId: params.ownerId,
    module: sanitizeText(params.module, 40) || 'sistema',
    action: sanitizeText(params.action, 80) || 'operacion',
    description: sanitizeText(params.description, 400) || 'Operación registrada',
    referenceCode: sanitizeText(params.referenceCode, 64),
    userEmail: sanitizeText(params.userEmail, 120) || 'usuario',
    createdAt: serverTimestamp(),
  };
}

function rethrowOrHandle(err: unknown, op: OperationType, path: string): never {
  if (err instanceof BusinessRuleError) {
    throw err;
  }
  handleFirestoreError(err, op, path);
}

// ============================================================================
// ESPACIO COMPARTIDO, ROLES Y MIGRACIÓN
// ============================================================================
function normalizeEmail(email: string): string {
  return email.trim().toLowerCase().slice(0, 120);
}

function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length >= 5 && email.length <= 120;
}

export async function resolveUserWorkspaceMembership(firebaseUser: {
  uid: string;
  email: string | null;
  displayName: string | null;
}): Promise<{
  status: 'authorized' | 'inactive' | 'pending';
  member: WorkspaceMember | null;
}> {
  const email = normalizeEmail(firebaseUser.email || '');
  if (!isValidEmailFormat(email)) {
    throw new BusinessRuleError('Tu cuenta de Google no tiene un correo electrónico válido.');
  }

  const fallbackName = email.split('@')[0] || 'Usuario';
  const displayName = sanitizeText(firebaseUser.displayName || fallbackName, 120) || 'Usuario';
  const memberRef = doc(db, 'workspaceMembers', email);

  try {
    const memberSnap = await getDoc(memberRef);
    if (memberSnap.exists()) {
      const existing = {
        id: memberSnap.id,
        ...(memberSnap.data() as Omit<WorkspaceMember, 'id'>),
      };
      if (!existing.active) {
        return { status: 'inactive', member: existing };
      }
      if (existing.uid !== firebaseUser.uid || (!existing.uid && existing.displayName !== displayName)) {
        await updateDoc(memberRef, {
          uid: firebaseUser.uid,
          displayName: existing.uid ? existing.displayName : displayName,
          updatedAt: serverTimestamp(),
        });
      }
      return {
        status: 'authorized',
        member: {
          ...existing,
          uid: firebaseUser.uid,
          displayName: existing.uid ? existing.displayName : displayName,
        },
      };
    }

    const wsRef = doc(db, 'workspaces', WORKSPACE_ID);
    const wsSnap = await getDoc(wsRef);

    if (!wsSnap.exists()) {
      const batch = writeBatch(db);
      batch.set(wsRef, {
        ownerId: WORKSPACE_ID,
        adminUid: firebaseUser.uid,
        adminEmail: email,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(memberRef, {
        ownerId: WORKSPACE_ID,
        email,
        displayName,
        role: 'administrador' as ErpRole,
        active: true,
        uid: firebaseUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      return {
        status: 'authorized',
        member: {
          id: email,
          ownerId: WORKSPACE_ID,
          email,
          displayName,
          role: 'administrador',
          active: true,
          uid: firebaseUser.uid,
        },
      };
    }

    if (email === BOOTSTRAP_ADMIN_EMAIL) {
      await setDoc(memberRef, {
        ownerId: WORKSPACE_ID,
        email,
        displayName,
        role: 'administrador' as ErpRole,
        active: true,
        uid: firebaseUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      return {
        status: 'authorized',
        member: {
          id: email,
          ownerId: WORKSPACE_ID,
          email,
          displayName,
          role: 'administrador',
          active: true,
          uid: firebaseUser.uid,
        },
      };
    }

    return { status: 'pending', member: null };
  } catch (err) {
    rethrowOrHandle(err, OperationType.GET, `workspaceMembers/${email}`);
  }
}

export async function upsertWorkspaceMember(
  adminEmail: string,
  input: { email: string; displayName: string; role: ErpRole }
): Promise<void> {
  const email = normalizeEmail(input.email);
  if (!isValidEmailFormat(email)) {
    throw new BusinessRuleError('Ingresa un correo de Google válido.');
  }
  const role: ErpRole =
    input.role === 'administrador' || input.role === 'panadero' || input.role === 'caja'
      ? input.role
      : 'caja';
  const displayName = sanitizeText(input.displayName || email.split('@')[0], 120) || email.split('@')[0];
  const normalizedAdmin = normalizeEmail(adminEmail);

  try {
    const memberRef = doc(db, 'workspaceMembers', email);
    const snap = await getDoc(memberRef);

    if (snap.exists() && email === normalizedAdmin) {
      const current = snap.data() as WorkspaceMember;
      if (current.role !== role) {
        throw new BusinessRuleError('No puedes cambiar tu propio rol de administrador.');
      }
    }

    const batch = writeBatch(db);
    if (snap.exists()) {
      batch.update(memberRef, {
        displayName,
        role,
        active: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(memberRef, {
        ownerId: WORKSPACE_ID,
        email,
        displayName,
        role,
        active: true,
        uid: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId: WORKSPACE_ID,
        module: 'configuracion',
        action: snap.exists() ? 'Actualizar usuario del equipo' : 'Autorizar usuario del equipo',
        description: `Acceso ${role} asignado a ${email} (${displayName}).`,
        referenceCode: email,
        userEmail: adminEmail,
      })
    );
    await batch.commit();
  } catch (err) {
    rethrowOrHandle(err, OperationType.WRITE, `workspaceMembers/${email}`);
  }
}

export async function updateWorkspaceMemberRole(
  adminEmail: string,
  member: WorkspaceMember,
  role: ErpRole
): Promise<void> {
  if (member.email.toLowerCase() === normalizeEmail(adminEmail)) {
    throw new BusinessRuleError('No puedes cambiar tu propio rol de administrador.');
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'workspaceMembers', member.id), {
      role,
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId: WORKSPACE_ID,
        module: 'configuracion',
        action: 'Cambiar rol de usuario',
        description: `Rol de ${member.email} actualizado a ${role}.`,
        referenceCode: member.email,
        userEmail: adminEmail,
      })
    );
    await batch.commit();
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `workspaceMembers/${member.id}`);
  }
}

export async function toggleWorkspaceMemberActive(
  adminEmail: string,
  member: WorkspaceMember,
  active: boolean
): Promise<void> {
  if (member.email.toLowerCase() === normalizeEmail(adminEmail) && !active) {
    throw new BusinessRuleError('No puedes desactivar tu propia cuenta de administrador.');
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'workspaceMembers', member.id), {
      active,
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId: WORKSPACE_ID,
        module: 'configuracion',
        action: active ? 'Reactivar acceso de usuario' : 'Suspender acceso de usuario',
        description: `Usuario ${member.email} marcado como ${active ? 'activo' : 'suspendido'}.`,
        referenceCode: member.email,
        userEmail: adminEmail,
      })
    );
    await batch.commit();
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `workspaceMembers/${member.id}`);
  }
}

export async function deleteWorkspaceMember(
  adminEmail: string,
  member: WorkspaceMember
): Promise<void> {
  if (member.email.toLowerCase() === normalizeEmail(adminEmail)) {
    throw new BusinessRuleError('No puedes eliminar tu propia cuenta de administrador.');
  }
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'workspaceMembers', member.id));
    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId: WORKSPACE_ID,
        module: 'configuracion',
        action: 'Revocar acceso de usuario',
        description: `Acceso revocado para ${member.email} (${member.role}).`,
        referenceCode: member.email,
        userEmail: adminEmail,
      })
    );
    await batch.commit();
  } catch (err) {
    rethrowOrHandle(err, OperationType.DELETE, `workspaceMembers/${member.id}`);
  }
}

async function commitBatchedWrites(
  ops: Array<(batch: ReturnType<typeof writeBatch>) => void>
): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const fn of chunk) fn(batch);
    await batch.commit();
  }
}

export async function migrateLegacyUidDataIfNeeded(
  uid: string,
  userEmail: string
): Promise<number> {
  if (!uid || uid === WORKSPACE_ID) return 0;

  try {
    const colNames = [
      'products',
      'customers',
      'lots',
      'priceHistory',
      'specialPrices',
      'productions',
      'inventoryMovements',
      'sales',
      'reservations',
      'productionPlans',
    ] as const;

    const legacySettingsSnap = await getDocs(
      query(collection(db, 'businessSettings'), where('ownerId', '==', uid))
    );
    const snaps = await Promise.all(
      colNames.map((name) => getDocs(query(collection(db, name), where('ownerId', '==', uid))))
    );

    const docsByCol = new Map<(typeof colNames)[number], typeof snaps[number]['docs']>();
    let totalLegacyDocs = legacySettingsSnap.size;
    colNames.forEach((name, idx) => {
      docsByCol.set(name, snaps[idx].docs);
      totalLegacyDocs += snaps[idx].size;
    });

    if (totalLegacyDocs === 0) return 0;

    // 1. Migrar configuración si el workspace aún no tiene una
    const wsSettingsSnap = await getDocs(
      query(collection(db, 'businessSettings'), where('ownerId', '==', WORKSPACE_ID))
    );
    if (wsSettingsSnap.empty && !legacySettingsSnap.empty) {
      const legacySetting = legacySettingsSnap.docs[0].data() as Omit<BusinessSettings, 'id'>;
      await setDoc(doc(db, 'businessSettings', WORKSPACE_ID), {
        ownerId: WORKSPACE_ID,
        businessName: legacySetting.businessName || 'Panificadora Artesanal',
        currency: legacySetting.currency || 'PEN',
        timezone: legacySetting.timezone || 'America/Lima',
        safetyStockDefault: Number(legacySetting.safetyStockDefault) || 15,
        paymentMethods: legacySetting.paymentMethods?.length
          ? legacySetting.paymentMethods
          : ['Efectivo', 'Yape', 'Plin', 'Transferencia', 'Tarjeta', 'Otro'],
        segmentationConfig: legacySetting.segmentationConfig || {
          frequentMinPurchases: 3,
          vipMinSpent: 500,
          inactiveDays: 30,
        },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const idMap = new Map<string, string>();
    const deleteRefs: DocumentReference[] = legacySettingsSnap.docs.map((d) => d.ref);

    // 2. Pass 1: Productos y Clientes
    const pass1Ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    for (const d of docsByCol.get('products') || []) {
      deleteRefs.push(d.ref);
      const newId = makeId('prod');
      idMap.set(d.id, newId);
      const data = d.data();
      pass1Ops.push((batch) => {
        batch.set(doc(db, 'products', newId), {
          ...data,
          ownerId: WORKSPACE_ID,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    }
    for (const d of docsByCol.get('customers') || []) {
      deleteRefs.push(d.ref);
      const newId = makeId('cli');
      idMap.set(d.id, newId);
      const data = d.data();
      pass1Ops.push((batch) => {
        batch.set(doc(db, 'customers', newId), {
          ...data,
          ownerId: WORKSPACE_ID,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    }
    await commitBatchedWrites(pass1Ops);

    // 3. Pass 2: Lotes, Historial de precios, Precios especiales
    const pass2Ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    for (const d of docsByCol.get('lots') || []) {
      deleteRefs.push(d.ref);
      const newId = makeId('lot');
      idMap.set(d.id, newId);
      const data = d.data() as Omit<Lot, 'id'>;
      pass2Ops.push((batch) => {
        batch.set(doc(db, 'lots', newId), {
          ...data,
          ownerId: WORKSPACE_ID,
          productId: idMap.get(data.productId) || data.productId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    }
    for (const d of docsByCol.get('priceHistory') || []) {
      deleteRefs.push(d.ref);
      const data = d.data();
      const mappedProductId = idMap.get(String(data.productId)) || String(data.productId);
      pass2Ops.push((batch) => {
        batch.set(doc(db, 'priceHistory', makeId('phist')), {
          ...data,
          ownerId: WORKSPACE_ID,
          productId: mappedProductId,
          createdAt: serverTimestamp(),
        });
      });
    }
    for (const d of docsByCol.get('specialPrices') || []) {
      deleteRefs.push(d.ref);
      const data = d.data();
      pass2Ops.push((batch) => {
        batch.set(doc(db, 'specialPrices', makeId('sp')), {
          ...data,
          ownerId: WORKSPACE_ID,
          productId: idMap.get(String(data.productId)) || String(data.productId),
          customerId: idMap.get(String(data.customerId)) || String(data.customerId),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    }
    await commitBatchedWrites(pass2Ops);

    // 4. Pass 3: Producciones, Movimientos, Ventas, Reservas y Planes
    const pass3Ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    for (const d of docsByCol.get('productions') || []) {
      deleteRefs.push(d.ref);
      const data = d.data() as Omit<Production, 'id'>;
      if (data.status === 'anulada') continue;
      const newId = makeId('prod_ord');
      idMap.set(d.id, newId);
      pass3Ops.push((batch) => {
        batch.set(doc(db, 'productions', newId), {
          ...data,
          ownerId: WORKSPACE_ID,
          productId: idMap.get(data.productId) || data.productId,
          lotId: idMap.get(data.lotId) || data.lotId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    }
    for (const d of docsByCol.get('sales') || []) {
      deleteRefs.push(d.ref);
      const data = d.data() as Omit<Sale, 'id'>;
      if (data.status === 'anulada') continue;
      const newId = makeId('vta');
      idMap.set(d.id, newId);
      pass3Ops.push((batch) => {
        batch.set(doc(db, 'sales', newId), {
          ...data,
          ownerId: WORKSPACE_ID,
          customerId: data.customerId ? idMap.get(data.customerId) || data.customerId : '',
          items: (data.items || []).map((it) => ({
            ...it,
            productId: idMap.get(it.productId) || it.productId,
            lotId: idMap.get(it.lotId) || it.lotId,
          })),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    }
    for (const d of docsByCol.get('reservations') || []) {
      deleteRefs.push(d.ref);
      const data = d.data() as Omit<Reservation, 'id'>;
      if (data.deliveryStatus === 'cancelada') continue;
      const newId = makeId('res');
      idMap.set(d.id, newId);
      pass3Ops.push((batch) => {
        batch.set(doc(db, 'reservations', newId), {
          ...data,
          ownerId: WORKSPACE_ID,
          customerId: idMap.get(data.customerId) || data.customerId,
          items: (data.items || []).map((it) => ({
            ...it,
            productId: idMap.get(it.productId) || it.productId,
            lotId: it.lotId ? idMap.get(it.lotId) || it.lotId : '',
          })),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    }
    for (const d of docsByCol.get('inventoryMovements') || []) {
      deleteRefs.push(d.ref);
      const data = d.data();
      pass3Ops.push((batch) => {
        batch.set(doc(db, 'inventoryMovements', makeId('mov')), {
          ...data,
          ownerId: WORKSPACE_ID,
          productId: idMap.get(String(data.productId)) || String(data.productId),
          lotId: idMap.get(String(data.lotId)) || String(data.lotId),
          referenceId: data.referenceId
            ? idMap.get(String(data.referenceId)) || String(data.referenceId)
            : '',
          createdAt: serverTimestamp(),
        });
      });
    }
    for (const d of docsByCol.get('productionPlans') || []) {
      deleteRefs.push(d.ref);
      const data = d.data();
      pass3Ops.push((batch) => {
        batch.set(doc(db, 'productionPlans', makeId('plan')), {
          ...data,
          ownerId: WORKSPACE_ID,
          productId: idMap.get(String(data.productId)) || String(data.productId),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    }
    await commitBatchedWrites(pass3Ops);

    // 5. Eliminar documentos legados por UID
    await commitBatchedWrites(
      deleteRefs.map((ref) => (batch) => {
        batch.delete(ref);
      })
    );

    const logRef = doc(db, 'auditLogs', makeId('log'));
    await setDoc(
      logRef,
      makeAuditPayload({
        ownerId: WORKSPACE_ID,
        module: 'sistema',
        action: 'Migrar datos a espacio compartido',
        description: `Se migraron ${totalLegacyDocs} registros previos al espacio compartido de la empresa.`,
        referenceCode: WORKSPACE_ID,
        userEmail,
      })
    );

    return totalLegacyDocs;
  } catch (err) {
    console.error('Error migrando datos previos:', err);
    return 0;
  }
}

// ============================================================================
// CONFIGURACIÓN Y REINICIO DE ESPACIO DE TRABAJO
// ============================================================================
export async function ensureBusinessSettings(ownerId: string): Promise<void> {
  const path = `businessSettings/${ownerId}`;
  try {
    const q = query(collection(db, 'businessSettings'), where('ownerId', '==', ownerId));
    const snap = await getDocs(q);
    if (snap.empty) {
      await setDoc(doc(db, 'businessSettings', ownerId), {
        ...defaultSettingsPayload(ownerId),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    rethrowOrHandle(err, OperationType.WRITE, path);
  }
}

export async function updateBusinessSettings(
  ownerId: string,
  userEmail: string,
  updates: Pick<
    BusinessSettings,
    'businessName' | 'currency' | 'timezone' | 'safetyStockDefault' | 'paymentMethods' | 'segmentationConfig'
  >
): Promise<void> {
  const cleanedMethods = (updates.paymentMethods || [])
    .map((m) => sanitizeText(m, 40))
    .filter(Boolean)
    .slice(0, 10);

  if (cleanedMethods.length === 0) {
    throw new BusinessRuleError('Debe configurar al menos un método de pago.');
  }

  const currency =
    updates.currency === 'USD' || updates.currency === 'EUR' ? updates.currency : 'PEN';
  const timezone = sanitizeText(updates.timezone, 64) || 'America/Lima';
  const path = `businessSettings/${ownerId}`;

  try {
    const settingsRef = doc(db, 'businessSettings', ownerId);
    const snap = await getDocs(
      query(collection(db, 'businessSettings'), where('ownerId', '==', ownerId))
    );
    const payload = {
      businessName: sanitizeText(updates.businessName, VALIDATION_LIMITS.businessName) || 'Mi Negocio',
      currency,
      timezone,
      safetyStockDefault: Math.max(0, Number(updates.safetyStockDefault) || 0),
      paymentMethods: cleanedMethods,
      segmentationConfig: {
        frequentMinPurchases: Math.max(1, Number(updates.segmentationConfig?.frequentMinPurchases) || 3),
        vipMinSpent: Math.max(0, Number(updates.segmentationConfig?.vipMinSpent) || 500),
        inactiveDays: Math.max(1, Number(updates.segmentationConfig?.inactiveDays) || 30),
      },
      updatedAt: serverTimestamp(),
    };

    const batch = writeBatch(db);
    if (snap.empty) {
      batch.set(settingsRef, {
        ownerId,
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      batch.update(settingsRef, payload);
    }

    const logRef = doc(db, 'auditLogs', makeId('log'));
    batch.set(
      logRef,
      makeAuditPayload({
        ownerId,
        module: 'configuracion',
        action: 'Actualizar configuración',
        description: `Configuración actualizada (${currency}, ${timezone}).`,
        referenceCode: 'CONFIG',
        userEmail,
      })
    );

    await batch.commit();
  } catch (err) {
    rethrowOrHandle(err, OperationType.WRITE, path);
  }
}

export async function resetWorkspaceValues(
  ownerId: string,
  userEmail: string
): Promise<number> {
  const collectionsToDelete = [
    'reservations',
    'sales',
    'productions',
    'inventoryMovements',
    'lots',
    'specialPrices',
    'priceHistory',
    'productionPlans',
    'customers',
    'products',
  ] as const;

  try {
    const refsToDelete = [];
    for (const colName of collectionsToDelete) {
      const q = query(collection(db, colName), where('ownerId', '==', ownerId));
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        refsToDelete.push(d.ref);
      }
    }

    const CHUNK_SIZE = 400;
    for (let i = 0; i < refsToDelete.length; i += CHUNK_SIZE) {
      const chunk = refsToDelete.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    const settingsRef = doc(db, 'businessSettings', ownerId);
    const settingsSnap = await getDocs(
      query(collection(db, 'businessSettings'), where('ownerId', '==', ownerId))
    );
    const batch = writeBatch(db);
    if (!settingsSnap.empty) {
      batch.update(settingsRef, {
        ...defaultSettingsPayload(ownerId),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(settingsRef, {
        ...defaultSettingsPayload(ownerId),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId,
        module: 'configuracion',
        action: 'Reiniciar valores del sistema',
        description: `Reinicio completo de datos operativos (${refsToDelete.length} registros eliminados) y restauración de parámetros base.`,
        referenceCode: ownerId,
        userEmail,
      })
    );
    await batch.commit();

    return refsToDelete.length;
  } catch (err) {
    rethrowOrHandle(err, OperationType.DELETE, `businessSettings/${ownerId}`);
  }
}

// ============================================================================
// PRODUCTOS Y PRECIOS
// ============================================================================
export async function createProduct(
  ownerId: string,
  userEmail: string,
  input: {
    name: string;
    description: string;
    type: string;
    weightGrams: number;
    presentation: string;
    suggestedPrice: number;
    estimatedCost: number;
    minStock: number;
    maxStock: number;
    imageUrl: string;
    volumePricing: VolumePriceTier[];
  }
): Promise<string> {
  const name = sanitizeText(input.name, VALIDATION_LIMITS.productName);
  if (!name) throw new BusinessRuleError('El nombre del producto es obligatorio.');

  const cleanVolume = (input.volumePricing || [])
    .filter((v) => v && Number(v.minQty) > 0 && Number(v.unitPrice) >= 0)
    .slice(0, 10)
    .map((v) => ({ minQty: Number(v.minQty), unitPrice: Number(v.unitPrice) }));

  const suggestedPrice = Math.max(0, Number(input.suggestedPrice) || 0);
  const estimatedCost = Math.max(0, Number(input.estimatedCost) || 0);
  const presentation =
    sanitizeText(input.presentation, VALIDATION_LIMITS.presentation) || 'Caja x 900g';
  const prodId = makeId('prod');

  try {
    // 1. Crear producto primero para satisfacer exists() en reglas de priceHistory
    await setDoc(doc(db, 'products', prodId), {
      ownerId,
      name,
      description: sanitizeText(input.description, VALIDATION_LIMITS.productDescription),
      type: sanitizeText(input.type, VALIDATION_LIMITS.productType) || 'Panetón Clásico',
      weightGrams: Math.max(1, Number(input.weightGrams) || 900),
      presentation,
      suggestedPrice,
      estimatedCost,
      minStock: Math.max(0, Number(input.minStock) || 0),
      maxStock: Math.max(0, Number(input.maxStock) || 0),
      imageUrl: sanitizeText(input.imageUrl, VALIDATION_LIMITS.imageUrl),
      volumePricing: cleanVolume,
      status: 'activo',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // 2. Registrar historial inicial de precios y auditoría
    const batch = writeBatch(db);
    batch.set(doc(db, 'priceHistory', makeId('phist')), {
      ownerId,
      productId: prodId,
      productName: name,
      previousPrice: 0,
      newPrice: suggestedPrice,
      previousCost: 0,
      newCost: estimatedCost,
      reason: 'Creación inicial de producto',
      changedBy: sanitizeText(userEmail, 120) || 'usuario',
      createdAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId,
        module: 'productos',
        action: 'Crear producto',
        description: `Producto creado: ${name} (${presentation}).`,
        referenceCode: prodId,
        userEmail,
      })
    );
    await batch.commit();
    return prodId;
  } catch (err) {
    rethrowOrHandle(err, OperationType.CREATE, `products/${prodId}`);
  }
}

export async function updateProduct(
  ownerId: string,
  userEmail: string,
  existing: Product,
  updates: {
    name: string;
    description: string;
    type: string;
    weightGrams: number;
    presentation: string;
    suggestedPrice: number;
    estimatedCost: number;
    minStock: number;
    maxStock: number;
    imageUrl: string;
    volumePricing: VolumePriceTier[];
    status: 'activo' | 'inactivo';
    priceChangeReason?: string;
  }
): Promise<void> {
  const name = sanitizeText(updates.name, VALIDATION_LIMITS.productName);
  if (!name) throw new BusinessRuleError('El nombre del producto es obligatorio.');

  const cleanVolume = (updates.volumePricing || [])
    .filter((v) => v && Number(v.minQty) > 0 && Number(v.unitPrice) >= 0)
    .slice(0, 10)
    .map((v) => ({ minQty: Number(v.minQty), unitPrice: Number(v.unitPrice) }));

  const newPrice = Math.max(0, Number(updates.suggestedPrice) || 0);
  const newCost = Math.max(0, Number(updates.estimatedCost) || 0);
  const prevPrice = Number(existing.suggestedPrice) || 0;
  const prevCost = Number(existing.estimatedCost) || 0;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'products', existing.id), {
      name,
      description: sanitizeText(updates.description, VALIDATION_LIMITS.productDescription),
      type: sanitizeText(updates.type, VALIDATION_LIMITS.productType) || 'Panetón Clásico',
      weightGrams: Math.max(1, Number(updates.weightGrams) || 900),
      presentation:
        sanitizeText(updates.presentation, VALIDATION_LIMITS.presentation) || 'Caja x 900g',
      suggestedPrice: newPrice,
      estimatedCost: newCost,
      minStock: Math.max(0, Number(updates.minStock) || 0),
      maxStock: Math.max(0, Number(updates.maxStock) || 0),
      imageUrl: sanitizeText(updates.imageUrl, VALIDATION_LIMITS.imageUrl),
      volumePricing: cleanVolume,
      status: updates.status === 'inactivo' ? 'inactivo' : 'activo',
      updatedAt: serverTimestamp(),
    });

    if (newPrice !== prevPrice || newCost !== prevCost) {
      batch.set(doc(db, 'priceHistory', makeId('phist')), {
        ownerId,
        productId: existing.id,
        productName: name,
        previousPrice: prevPrice,
        newPrice,
        previousCost: prevCost,
        newCost,
        reason: sanitizeText(updates.priceChangeReason || 'Actualización de catálogo', 250),
        changedBy: sanitizeText(userEmail, 120) || 'usuario',
        createdAt: serverTimestamp(),
      });
    }

    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId,
        module: 'productos',
        action: 'Editar producto',
        description: `Producto actualizado: ${name}.`,
        referenceCode: existing.id,
        userEmail,
      })
    );
    await batch.commit();
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `products/${existing.id}`);
  }
}

export async function createSpecialPrice(
  ownerId: string,
  userEmail: string,
  input: {
    productId: string;
    productName: string;
    customerId: string;
    customerName: string;
    specialPrice: number;
    notes: string;
  }
): Promise<void> {
  const spId = makeId('sp');
  const specialPrice = Math.max(0, Number(input.specialPrice) || 0);
  const productName = sanitizeText(input.productName, VALIDATION_LIMITS.productName);
  const customerName = sanitizeText(input.customerName, VALIDATION_LIMITS.customerName);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'specialPrices', spId), {
      ownerId,
      productId: sanitizeText(input.productId, 128),
      productName,
      customerId: sanitizeText(input.customerId, 128),
      customerName,
      specialPrice,
      notes: sanitizeText(input.notes, 250),
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId,
        module: 'productos',
        action: 'Precio especial cliente',
        description: `Precio especial (${specialPrice}) asignado a ${customerName} en ${productName}.`,
        referenceCode: spId,
        userEmail,
      })
    );
    await batch.commit();
  } catch (err) {
    rethrowOrHandle(err, OperationType.CREATE, `specialPrices/${spId}`);
  }
}

export async function toggleSpecialPrice(
  ownerId: string,
  userEmail: string,
  item: SpecialPrice
): Promise<void> {
  const nextActive = !item.active;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'specialPrices', item.id), {
      active: nextActive,
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId,
        module: 'productos',
        action: nextActive ? 'Activar tarifa especial' : 'Desactivar tarifa especial',
        description: `Tarifa especial para ${item.customerName} en ${item.productName} marcada como ${nextActive ? 'activa' : 'inactiva'}.`,
        referenceCode: item.id,
        userEmail,
      })
    );
    await batch.commit();
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `specialPrices/${item.id}`);
  }
}

export async function removeSpecialPrice(
  ownerId: string,
  userEmail: string,
  item: SpecialPrice
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'specialPrices', item.id));
    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId,
        module: 'productos',
        action: 'Eliminar tarifa especial',
        description: `Tarifa especial (${item.specialPrice}) eliminada para ${item.customerName} en ${item.productName}.`,
        referenceCode: item.id,
        userEmail,
      })
    );
    await batch.commit();
  } catch (err) {
    rethrowOrHandle(err, OperationType.DELETE, `specialPrices/${item.id}`);
  }
}

// ============================================================================
// PRODUCCIÓN E INGRESO ATÓMICO A INVENTARIO
// ============================================================================
export async function registerProduction(
  ownerId: string,
  userEmail: string,
  input: {
    productionCode: string;
    productionDate: string;
    producedAt: string;
    product: Product;
    quantityProduced: number;
    weightGrams: number;
    lotCode: string;
    location: string;
    costBreakdown: CostBreakdown;
    totalCostManual?: number;
    hasCostData: boolean;
    responsible: string;
    observations: string;
    movementCount: number;
  }
): Promise<string> {
  const quantityProduced = Math.floor(Number(input.quantityProduced) || 0);
  if (quantityProduced <= 0) {
    throw new BusinessRuleError('La cantidad producida debe ser mayor que cero.');
  }

  const breakdownSum =
    Math.max(0, Number(input.costBreakdown?.ingredients) || 0) +
    Math.max(0, Number(input.costBreakdown?.packaging) || 0) +
    Math.max(0, Number(input.costBreakdown?.labor) || 0) +
    Math.max(0, Number(input.costBreakdown?.other) || 0);

  const totalCost = input.hasCostData
    ? breakdownSum > 0
      ? breakdownSum
      : Math.max(0, Number(input.totalCostManual) || 0)
    : 0;
  const unitCost =
    input.hasCostData && quantityProduced > 0
      ? Number((totalCost / quantityProduced).toFixed(4))
      : 0;

  const lotId = makeId('lot');
  const prodId = makeId('prod_ord');
  const movId = makeId('mov');
  const logId = makeId('log');

  const productName = sanitizeText(input.product.name, VALIDATION_LIMITS.productName);
  const presentation =
    sanitizeText(input.product.presentation, VALIDATION_LIMITS.presentation) || 'Caja x 900g';
  const lotCode = sanitizeText(input.lotCode, VALIDATION_LIMITS.lotCode);
  const productionCode = sanitizeText(input.productionCode, 40);
  const productionDate = sanitizeText(input.productionDate, 20);
  const responsible = sanitizeText(input.responsible, VALIDATION_LIMITS.responsible) || 'Operador';
  const observations = sanitizeText(input.observations, VALIDATION_LIMITS.observations);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'lots', lotId), {
      ownerId,
      lotCode,
      productId: input.product.id,
      productName,
      variant: presentation,
      productionDate,
      physicalStock: quantityProduced,
      committedStock: 0,
      availableStock: quantityProduced,
      unitCost,
      location:
        sanitizeText(input.location || 'Almacén Principal', VALIDATION_LIMITS.location) ||
        'Almacén Principal',
      status: computeLotStatus(quantityProduced, quantityProduced, Number(input.product.minStock) || 0),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'productions', prodId), {
      ownerId,
      productionCode,
      producedAt: sanitizeText(input.producedAt, 40),
      productionDate,
      productId: input.product.id,
      productName,
      variant: presentation,
      quantityProduced,
      weightGrams: Math.max(1, Number(input.weightGrams) || Number(input.product.weightGrams) || 900),
      lotId,
      lotCode,
      costBreakdown: {
        ingredients: Math.max(0, Number(input.costBreakdown?.ingredients) || 0),
        packaging: Math.max(0, Number(input.costBreakdown?.packaging) || 0),
        labor: Math.max(0, Number(input.costBreakdown?.labor) || 0),
        other:
          breakdownSum === 0 && totalCost > 0
            ? totalCost
            : Math.max(0, Number(input.costBreakdown?.other) || 0),
      },
      totalCost,
      unitCost,
      hasCostData: Boolean(input.hasCostData && totalCost > 0),
      responsible,
      observations,
      status: 'confirmada',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'inventoryMovements', movId), {
      ownerId,
      movementCode: formatMovCode(input.movementCount, 1),
      movementDate: productionDate,
      productId: input.product.id,
      productName,
      lotId,
      lotCode,
      type: 'entrada_produccion',
      quantity: quantityProduced,
      stockBefore: 0,
      stockAfter: quantityProduced,
      committedBefore: 0,
      committedAfter: 0,
      reason: sanitizeText(`Ingreso automático por producción ${productionCode}`, 250),
      referenceType: 'produccion',
      referenceId: prodId,
      referenceCode: productionCode,
      responsibleUser: sanitizeText(userEmail, 120) || 'usuario',
      observations: sanitizeText(observations, 400),
      createdAt: serverTimestamp(),
    });

    batch.set(
      doc(db, 'auditLogs', logId),
      makeAuditPayload({
        ownerId,
        module: 'produccion',
        action: 'Registrar producción',
        description: `Producidos ${quantityProduced} uds de ${productName} (Lote ${lotCode}).`,
        referenceCode: productionCode,
        userEmail,
      })
    );

    await batch.commit();
    return prodId;
  } catch (err) {
    rethrowOrHandle(err, OperationType.CREATE, `productions/${prodId}`);
  }
}

export async function updateProductionDetails(
  ownerId: string,
  userEmail: string,
  production: Production,
  updates: {
    costBreakdown: CostBreakdown;
    totalCostManual?: number;
    hasCostData: boolean;
    responsible: string;
    observations: string;
  }
): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const prodRef = doc(db, 'productions', production.id);
      const prodSnap = await tx.get(prodRef);
      if (!prodSnap.exists()) {
        throw new BusinessRuleError('Producción no encontrada.', 404);
      }
      const currentProd = prodSnap.data() as Production;
      if (currentProd.status === 'anulada') {
        throw new BusinessRuleError('No se puede editar una producción anulada.');
      }

      const lotRef = doc(db, 'lots', currentProd.lotId);
      const lotSnap = await tx.get(lotRef);

      const breakdownSum =
        Math.max(0, Number(updates.costBreakdown?.ingredients) || 0) +
        Math.max(0, Number(updates.costBreakdown?.packaging) || 0) +
        Math.max(0, Number(updates.costBreakdown?.labor) || 0) +
        Math.max(0, Number(updates.costBreakdown?.other) || 0);

      const totalCost = updates.hasCostData
        ? breakdownSum > 0
          ? breakdownSum
          : Math.max(0, Number(updates.totalCostManual) || 0)
        : 0;
      const qty = Number(currentProd.quantityProduced) || 0;
      const unitCost =
        updates.hasCostData && qty > 0 ? Number((totalCost / qty).toFixed(4)) : 0;

      tx.update(prodRef, {
        costBreakdown: {
          ingredients: Math.max(0, Number(updates.costBreakdown?.ingredients) || 0),
          packaging: Math.max(0, Number(updates.costBreakdown?.packaging) || 0),
          labor: Math.max(0, Number(updates.costBreakdown?.labor) || 0),
          other:
            breakdownSum === 0 && totalCost > 0
              ? totalCost
              : Math.max(0, Number(updates.costBreakdown?.other) || 0),
        },
        totalCost,
        unitCost,
        hasCostData: Boolean(updates.hasCostData && totalCost > 0),
        responsible: sanitizeText(updates.responsible, VALIDATION_LIMITS.responsible) || 'Operador',
        observations: sanitizeText(updates.observations, VALIDATION_LIMITS.observations),
        updatedAt: serverTimestamp(),
      });

      if (lotSnap.exists()) {
        const lotData = lotSnap.data() as Lot;
        if (lotData.status !== 'anulado') {
          tx.update(lotRef, {
            unitCost,
            updatedAt: serverTimestamp(),
          });
        }
      }

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'produccion',
          action: 'Actualizar costos/detalles de producción',
          description: `Actualizada producción ${currentProd.productionCode}.`,
          referenceCode: currentProd.productionCode,
          userEmail,
        })
      );
    });
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `productions/${production.id}`);
  }
}

export async function annulProduction(
  ownerId: string,
  userEmail: string,
  production: Production,
  reason: string,
  timezone: string,
  movementCount: number
): Promise<void> {
  const cleanReason = sanitizeText(reason, VALIDATION_LIMITS.reason);
  try {
    await runTransaction(db, async (tx) => {
      const prodRef = doc(db, 'productions', production.id);
      const prodSnap = await tx.get(prodRef);
      if (!prodSnap.exists()) {
        throw new BusinessRuleError('Producción no encontrada.', 404);
      }
      const currentProd = prodSnap.data() as Production;
      if (currentProd.status === 'anulada') {
        throw new BusinessRuleError('Esta producción ya se encuentra anulada.');
      }

      const lotRef = doc(db, 'lots', currentProd.lotId);
      const lotSnap = await tx.get(lotRef);
      if (!lotSnap.exists()) {
        throw new BusinessRuleError('No se encontró el lote asociado a la producción.');
      }
      const lotData = lotSnap.data() as Lot;
      const committed = Number(lotData.committedStock) || 0;
      const physical = Number(lotData.physicalStock) || 0;
      const producedQty = Number(currentProd.quantityProduced) || 0;

      if (committed > 0) {
        throw new BusinessRuleError(
          `El lote ${lotData.lotCode} tiene ${committed} unidades comprometidas en reservas. Libere las reservas antes de anular.`
        );
      }
      if (physical < producedQty) {
        throw new BusinessRuleError(
          `No es posible anular la producción porque parte del lote ${lotData.lotCode} ya fue vendida o ajustada (stock actual: ${physical} vs producido: ${producedQty}).`
        );
      }

      const nextPhysical = physical - producedQty;
      tx.update(lotRef, {
        physicalStock: nextPhysical,
        availableStock: nextPhysical,
        status: 'anulado',
        updatedAt: serverTimestamp(),
      });

      const prevObs = String(currentProd.observations ?? '');
      tx.update(prodRef, {
        status: 'anulada',
        observations: sanitizeText(
          `${prevObs ? prevObs + ' | ' : ''}ANULADA: ${cleanReason}`,
          VALIDATION_LIMITS.observations
        ),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'inventoryMovements', makeId('mov')), {
        ownerId,
        movementCode: formatMovCode(movementCount, 1),
        movementDate: getTodayInTimezone(timezone),
        productId: currentProd.productId,
        productName: currentProd.productName,
        lotId: currentProd.lotId,
        lotCode: currentProd.lotCode,
        type: 'anulacion',
        quantity: producedQty,
        stockBefore: physical,
        stockAfter: nextPhysical,
        committedBefore: committed,
        committedAfter: committed,
        reason: sanitizeText(
          `Anulación de producción ${currentProd.productionCode}: ${cleanReason}`,
          250
        ),
        referenceType: 'produccion',
        referenceId: production.id,
        referenceCode: currentProd.productionCode,
        responsibleUser: sanitizeText(userEmail, 120) || 'usuario',
        observations: sanitizeText(cleanReason, 400),
        createdAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'produccion',
          action: 'Anular producción',
          description: `Anulada producción ${currentProd.productionCode} (-${producedQty} uds en lote ${currentProd.lotCode}).`,
          referenceCode: currentProd.productionCode,
          userEmail,
        })
      );
    });
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `productions/${production.id}`);
  }
}

// ============================================================================
// INVENTARIO Y AJUSTES MANUALES
// ============================================================================
export async function adjustInventoryLot(
  ownerId: string,
  userEmail: string,
  input: {
    lotId: string;
    productMinStock: number;
    type: Extract<
      MovementType,
      'ajuste_positivo' | 'ajuste_negativo' | 'merma' | 'producto_danado' | 'devolucion'
    >;
    quantity: number;
    reason: string;
    observations: string;
    location?: string;
    timezone: string;
    movementCount: number;
  }
): Promise<void> {
  const quantity = Math.floor(Number(input.quantity) || 0);
  const reason = sanitizeText(input.reason, VALIDATION_LIMITS.reason);
  if (quantity <= 0) {
    throw new BusinessRuleError('La cantidad del ajuste debe ser mayor a cero.');
  }
  if (!reason) {
    throw new BusinessRuleError('Debe ingresar un motivo obligatorio para el ajuste.');
  }

  try {
    await runTransaction(db, async (tx) => {
      const lotRef = doc(db, 'lots', input.lotId);
      const lotSnap = await tx.get(lotRef);
      if (!lotSnap.exists()) {
        throw new BusinessRuleError('El lote seleccionado no existe.', 404);
      }
      const lot = lotSnap.data() as Lot;
      if (lot.status === 'anulado') {
        throw new BusinessRuleError('No se puede ajustar un lote anulado.');
      }

      const prodSnap = await tx.get(doc(db, 'products', lot.productId));
      const productMinStock = prodSnap.exists()
        ? Number((prodSnap.data() as Product).minStock) || 0
        : Number(input.productMinStock) || 0;

      const physical = Number(lot.physicalStock) || 0;
      const committed = Number(lot.committedStock) || 0;
      const isIncrease = input.type === 'ajuste_positivo' || input.type === 'devolucion';
      const nextPhysical = isIncrease ? physical + quantity : physical - quantity;

      if (nextPhysical < 0) {
        throw new BusinessRuleError(
          `Stock negativo bloqueado: el lote ${lot.lotCode} solo tiene ${physical} uds físicas.`
        );
      }
      if (committed > nextPhysical) {
        throw new BusinessRuleError(
          `Operación bloqueada: el stock físico resultante (${nextPhysical}) sería inferior al stock comprometido en reservas (${committed}).`
        );
      }

      const nextAvailable = nextPhysical - committed;
      tx.update(lotRef, {
        physicalStock: nextPhysical,
        availableStock: nextAvailable,
        status: computeLotStatus(nextPhysical, nextAvailable, productMinStock),
        ...(typeof input.location === 'string'
          ? { location: sanitizeText(input.location, VALIDATION_LIMITS.location) }
          : {}),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'inventoryMovements', makeId('mov')), {
        ownerId,
        movementCode: formatMovCode(input.movementCount, 1),
        movementDate: getTodayInTimezone(input.timezone),
        productId: lot.productId,
        productName: lot.productName,
        lotId: input.lotId,
        lotCode: lot.lotCode,
        type: input.type,
        quantity,
        stockBefore: physical,
        stockAfter: nextPhysical,
        committedBefore: committed,
        committedAfter: committed,
        reason,
        referenceType: 'ajuste',
        referenceId: input.lotId,
        referenceCode: lot.lotCode,
        responsibleUser: sanitizeText(userEmail, 120) || 'usuario',
        observations: sanitizeText(input.observations, 400),
        createdAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'inventario',
          action: `Ajuste (${input.type})`,
          description: `Lote ${lot.lotCode}: ${physical} -> ${nextPhysical} uds. Motivo: ${reason}.`,
          referenceCode: lot.lotCode,
          userEmail,
        })
      );
    });
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `lots/${input.lotId}`);
  }
}

// ============================================================================
// CLIENTES
// ============================================================================
export async function createCustomer(
  ownerId: string,
  userEmail: string,
  input: {
    customerCode: string;
    fullName: string;
    dniCe: string;
    phone: string;
    whatsapp: string;
    email: string;
    address: string;
    birthDate: string;
    preferences: string;
    observations: string;
    registeredDate: string;
  }
): Promise<string> {
  const fullName = sanitizeText(input.fullName, VALIDATION_LIMITS.customerName);
  if (!fullName) throw new BusinessRuleError('El nombre completo del cliente es obligatorio.');
  const whatsapp = sanitizeText(input.whatsapp, VALIDATION_LIMITS.phone);
  if (!whatsapp) throw new BusinessRuleError('El número de teléfono WhatsApp es obligatorio.');

  const custId = makeId('cli');
  const customerCode = sanitizeText(input.customerCode, 40) || `CLI-${Date.now().toString().slice(-4)}`;
  const birthDateStr = sanitizeText(input.birthDate, 20);
  const regDateStr = sanitizeText(input.registeredDate, 20);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'customers', custId), {
      ownerId,
      customerCode,
      fullName,
      dniCe: sanitizeText(input.dniCe, 30),
      phone: sanitizeText(input.phone || whatsapp, VALIDATION_LIMITS.phone),
      whatsapp,
      email: sanitizeText(input.email, VALIDATION_LIMITS.email),
      address: sanitizeText(input.address, VALIDATION_LIMITS.address),
      birthDate: birthDateStr.length === 10 ? birthDateStr : '',
      preferences: sanitizeText(input.preferences, VALIDATION_LIMITS.preferences),
      observations: sanitizeText(input.observations, VALIDATION_LIMITS.observations),
      status: 'activo',
      loyaltyPoints: 0,
      registeredDate: regDateStr.length === 10 ? regDateStr : getTodayInTimezone(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId,
        module: 'clientes',
        action: 'Registrar cliente',
        description: `Cliente registrado: ${fullName} (${customerCode}).`,
        referenceCode: customerCode,
        userEmail,
      })
    );
    await batch.commit();
    return custId;
  } catch (err) {
    rethrowOrHandle(err, OperationType.CREATE, `customers/${custId}`);
  }
}

export async function updateCustomer(
  ownerId: string,
  userEmail: string,
  existing: Customer,
  updates: {
    fullName: string;
    dniCe: string;
    phone: string;
    whatsapp: string;
    email: string;
    address: string;
    birthDate: string;
    preferences: string;
    observations: string;
    status: 'activo' | 'inactivo';
    loyaltyPoints: number;
  }
): Promise<void> {
  const fullName = sanitizeText(updates.fullName, VALIDATION_LIMITS.customerName);
  if (!fullName) throw new BusinessRuleError('El nombre completo del cliente es obligatorio.');

  const birthDateStr = sanitizeText(updates.birthDate, 20);
  const whatsapp = sanitizeText(updates.whatsapp, VALIDATION_LIMITS.phone);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'customers', existing.id), {
      fullName,
      dniCe: sanitizeText(updates.dniCe, 30),
      phone: sanitizeText(updates.phone || whatsapp, VALIDATION_LIMITS.phone),
      whatsapp,
      email: sanitizeText(updates.email, VALIDATION_LIMITS.email),
      address: sanitizeText(updates.address, VALIDATION_LIMITS.address),
      birthDate: birthDateStr.length === 10 ? birthDateStr : '',
      preferences: sanitizeText(updates.preferences, VALIDATION_LIMITS.preferences),
      observations: sanitizeText(updates.observations, VALIDATION_LIMITS.observations),
      status: updates.status === 'inactivo' ? 'inactivo' : 'activo',
      loyaltyPoints: Math.max(0, Number(updates.loyaltyPoints) || 0),
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId,
        module: 'clientes',
        action: 'Actualizar cliente',
        description: `Datos actualizados de ${fullName}.`,
        referenceCode: existing.customerCode || existing.id,
        userEmail,
      })
    );
    await batch.commit();
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `customers/${existing.id}`);
  }
}

// ============================================================================
// VENTAS DIRECTAS CON DESCUENTO ATÓMICO DE INVENTARIO
// ============================================================================
export async function createSale(
  ownerId: string,
  userEmail: string,
  input: {
    saleNumber: string;
    saleDate: string;
    saleDateTime: string;
    customerId: string;
    customerName: string;
    isOccasional: boolean;
    isNationalShipping?: boolean;
    shippingDepartment?: string;
    shippingProvince?: string;
    shippingDistrict?: string;
    shippingAddress?: string;
    transportAgency?: string;
    shippingTracking?: string;
    items: SaleItem[];
    paidAmount: number;
    paymentMethod: string;
    observations: string;
    productsById: Map<string, Product>;
    movementCount: number;
  }
): Promise<string> {
  if (!input.items || input.items.length === 0) {
    throw new BusinessRuleError('Debe agregar al menos un producto a la venta.');
  }

  const items = input.items.slice(0, 25);
  const saleNumber = sanitizeText(input.saleNumber, 40);
  const saleDate = sanitizeText(input.saleDate, 20);
  const customerName =
    sanitizeText(input.customerName, VALIDATION_LIMITS.customerName) || 'Cliente Ocasional';

  const subtotal = items.reduce((acc, it) => acc + Number(it.quantity) * Number(it.unitPrice), 0);
  const discountTotal = items.reduce((acc, it) => acc + (Number(it.discount) || 0), 0);
  const total = Math.max(0, subtotal - discountTotal);
  const paidAmount = Math.min(total, Math.max(0, Number(input.paidAmount) || 0));
  const pendingDebt = Math.max(0, Number((total - paidAmount).toFixed(2)));
  const paymentStatus =
    pendingDebt <= 0.009 ? 'pagado' : paidAmount > 0 ? 'parcial' : 'pendiente';
  const estimatedCostTotal = items.reduce(
    (acc, it) => acc + Number(it.quantity) * (Number(it.unitCost) || 0),
    0
  );
  const hasCompleteCost = items.every((it) => Number(it.unitCost) > 0);
  const saleId = makeId('vta');

  try {
    await runTransaction(db, async (tx) => {
      const uniqueLotIds = Array.from(new Set(items.map((it) => String(it.lotId))));
      const lotMap = new Map<string, Lot>();

      for (const lotId of uniqueLotIds) {
        const lotSnap = await tx.get(doc(db, 'lots', lotId));
        if (!lotSnap.exists()) {
          throw new BusinessRuleError('Uno de los lotes seleccionados ya no existe.');
        }
        lotMap.set(lotId, { id: lotSnap.id, ...(lotSnap.data() as Omit<Lot, 'id'>) });
      }

      const qtyByLot = new Map<string, number>();
      for (const item of items) {
        const qty = Math.floor(Number(item.quantity) || 0);
        if (qty <= 0) throw new BusinessRuleError('Las cantidades deben ser mayores a 0.');
        qtyByLot.set(item.lotId, (qtyByLot.get(item.lotId) ?? 0) + qty);
      }

      for (const [lotId, reqQty] of qtyByLot.entries()) {
        const lot = lotMap.get(lotId)!;
        if (lot.status === 'anulado') {
          throw new BusinessRuleError(`El lote ${lot.lotCode} está anulado.`);
        }
        const avail = Number(lot.availableStock) || 0;
        if (reqQty > avail) {
          throw new BusinessRuleError(
            `Stock disponible insuficiente en el lote ${lot.lotCode} (${lot.productName}). Disponible: ${avail}, solicitado: ${reqQty}.`
          );
        }
      }

      const prodMinMap = new Map<string, number>();
      for (const lot of lotMap.values()) {
        if (!prodMinMap.has(lot.productId)) {
          const cached = input.productsById.get(lot.productId);
          if (cached) {
            prodMinMap.set(lot.productId, Number(cached.minStock) || 10);
          } else {
            const pSnap = await tx.get(doc(db, 'products', lot.productId));
            prodMinMap.set(
              lot.productId,
              pSnap.exists() ? Number((pSnap.data() as Product).minStock) || 10 : 10
            );
          }
        }
      }

      const runningStock = new Map<string, number>();
      for (const [lotId, lot] of lotMap.entries()) {
        runningStock.set(lotId, Number(lot.physicalStock) || 0);
      }

      items.forEach((item, idx) => {
        const lotId = item.lotId;
        const qty = Math.floor(Number(item.quantity) || 0);
        const lot = lotMap.get(lotId)!;
        const stockBefore = runningStock.get(lotId)!;
        const stockAfter = stockBefore - qty;
        runningStock.set(lotId, stockAfter);

        tx.set(doc(db, 'inventoryMovements', makeId('mov')), {
          ownerId,
          movementCode: formatMovCode(input.movementCount, idx + 1),
          movementDate: saleDate,
          productId: item.productId,
          productName: item.productName,
          lotId,
          lotCode: item.lotCode,
          type: 'salida_venta',
          quantity: qty,
          stockBefore,
          stockAfter,
          committedBefore: Number(lot.committedStock) || 0,
          committedAfter: Number(lot.committedStock) || 0,
          reason: sanitizeText(`Salida por venta ${saleNumber}`, 250),
          referenceType: 'venta',
          referenceId: saleId,
          referenceCode: saleNumber,
          responsibleUser: sanitizeText(userEmail, 120) || 'usuario',
          observations: sanitizeText(customerName, 400),
          createdAt: serverTimestamp(),
        });
      });

      for (const [lotId, lot] of lotMap.entries()) {
        const nextPhysical = runningStock.get(lotId)!;
        const committed = Number(lot.committedStock) || 0;
        const nextAvailable = nextPhysical - committed;
        const minStock = prodMinMap.get(lot.productId) ?? 10;
        tx.update(doc(db, 'lots', lotId), {
          physicalStock: nextPhysical,
          availableStock: nextAvailable,
          status: computeLotStatus(nextPhysical, nextAvailable, minStock),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'sales', saleId), {
        ownerId,
        saleNumber,
        saleDate,
        saleDateTime: sanitizeText(input.saleDateTime, 40) || new Date().toISOString(),
        customerId: sanitizeText(input.customerId, 128),
        customerName,
        isOccasional: Boolean(input.isOccasional),
        isNationalShipping: Boolean(input.isNationalShipping),
        shippingDepartment: sanitizeText(input.shippingDepartment || '', 60),
        shippingProvince: sanitizeText(input.shippingProvince || '', 60),
        shippingDistrict: sanitizeText(input.shippingDistrict || '', 60),
        shippingAddress: sanitizeText(input.shippingAddress || '', VALIDATION_LIMITS.address),
        transportAgency: sanitizeText(input.transportAgency || '', 80),
        shippingTracking: sanitizeText(input.shippingTracking || '', 60),
        items,
        subtotal: Number(subtotal.toFixed(2)),
        discountTotal: Number(discountTotal.toFixed(2)),
        total: Number(total.toFixed(2)),
        estimatedCostTotal: Number(estimatedCostTotal.toFixed(2)),
        hasCompleteCost,
        paidAmount: Number(paidAmount.toFixed(2)),
        pendingDebt,
        paymentMethod: sanitizeText(input.paymentMethod, 40) || 'Efectivo',
        paymentStatus,
        status: 'confirmada',
        observations: sanitizeText(input.observations, VALIDATION_LIMITS.observations),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'ventas',
          action: 'Registrar venta',
          description: `Venta ${saleNumber} por ${total.toFixed(2)} (${customerName}).`,
          referenceCode: saleNumber,
          userEmail,
        })
      );
    });

    return saleId;
  } catch (err) {
    rethrowOrHandle(err, OperationType.CREATE, `sales/${saleId}`);
  }
}

export async function registerSalePayment(
  ownerId: string,
  userEmail: string,
  sale: Sale,
  amount: number,
  paymentMethod: string,
  note: string
): Promise<void> {
  const numAmount = Number(amount) || 0;
  if (numAmount <= 0) {
    throw new BusinessRuleError('El monto del cobro debe ser mayor a cero.');
  }
  const method = sanitizeText(paymentMethod, 40) || 'Efectivo';
  const cleanNote = sanitizeText(note, 200);

  try {
    await runTransaction(db, async (tx) => {
      const saleRef = doc(db, 'sales', sale.id);
      const saleSnap = await tx.get(saleRef);
      if (!saleSnap.exists()) {
        throw new BusinessRuleError('Venta no encontrada.', 404);
      }
      const current = saleSnap.data() as Sale;
      if (current.status === 'anulada') {
        throw new BusinessRuleError('No se puede registrar pago en una venta anulada.');
      }

      const total = Number(current.total) || 0;
      const paid = Number(current.paidAmount) || 0;
      const nextPaid = Math.min(total, Number((paid + numAmount).toFixed(2)));
      const nextPending = Math.max(0, Number((total - nextPaid).toFixed(2)));
      const nextStatus = nextPending <= 0.009 ? 'pagado' : 'parcial';
      const prevObs = String(current.observations ?? '');

      tx.update(saleRef, {
        paidAmount: nextPaid,
        pendingDebt: nextPending,
        paymentStatus: nextStatus,
        paymentMethod: method,
        observations: sanitizeText(
          cleanNote
            ? `${prevObs ? prevObs + ' | ' : ''}Cobro (${method}): ${cleanNote}`
            : `${prevObs ? prevObs + ' | ' : ''}Cobro (${method})`,
          VALIDATION_LIMITS.observations
        ),
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'ventas',
          action: 'Cobro de deuda de venta',
          description: `Cobrado ${numAmount.toFixed(2)} en venta ${current.saleNumber}. Saldo: ${nextPending.toFixed(2)}.`,
          referenceCode: current.saleNumber,
          userEmail,
        })
      );
    });
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `sales/${sale.id}`);
  }
}

export async function updateSaleShipping(
  ownerId: string,
  userEmail: string,
  sale: Sale,
  shippingTracking: string,
  transportAgency: string
): Promise<void> {
  const cleanTracking = sanitizeText(shippingTracking, 60);
  const cleanAgency = sanitizeText(transportAgency, 80);

  try {
    await runTransaction(db, async (tx) => {
      const saleRef = doc(db, 'sales', sale.id);
      const saleSnap = await tx.get(saleRef);
      if (!saleSnap.exists()) {
        throw new BusinessRuleError('Venta no encontrada.', 404);
      }
      const current = saleSnap.data() as Sale;
      if (current.status === 'anulada') {
        throw new BusinessRuleError('No se puede actualizar guía en una venta anulada.');
      }

      const nextAgency = cleanAgency || current.transportAgency || '';
      tx.update(saleRef, {
        isNationalShipping: true,
        shippingTracking: cleanTracking,
        transportAgency: nextAgency,
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'ventas',
          action: 'Actualizar guía de envío',
          description: `Guía de envío actualizada para venta ${current.saleNumber} (Tracking: ${cleanTracking || '—'}, Agencia: ${nextAgency || '—'}).`,
          referenceCode: current.saleNumber,
          userEmail,
        })
      );
    });
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `sales/${sale.id}`);
  }
}

export async function updateSaleCustomer(
  ownerId: string,
  userEmail: string,
  sale: Sale,
  input: {
    customerId: string;
    customerName: string;
    isOccasional: boolean;
  }
): Promise<void> {
  const requestedId = sanitizeText(input.customerId, 128);
  const requestedName = sanitizeText(input.customerName, VALIDATION_LIMITS.customerName);

  try {
    await runTransaction(db, async (tx) => {
      const saleRef = doc(db, 'sales', sale.id);
      const saleSnap = await tx.get(saleRef);
      if (!saleSnap.exists()) {
        throw new BusinessRuleError('Venta no encontrada.', 404);
      }
      const current = saleSnap.data() as Sale;
      if (current.status === 'anulada') {
        throw new BusinessRuleError('No se puede modificar el cliente de una venta anulada.');
      }

      let nextCustomerId = '';
      let nextCustomerName = requestedName || 'Venta Rápida';
      let nextIsOccasional = true;

      if (!input.isOccasional && requestedId) {
        const custSnap = await tx.get(doc(db, 'customers', requestedId));
        if (!custSnap.exists()) {
          throw new BusinessRuleError('El cliente seleccionado no existe.', 404);
        }
        const custData = custSnap.data() as Customer;
        nextCustomerId = custSnap.id;
        nextCustomerName =
          sanitizeText(custData.fullName, VALIDATION_LIMITS.customerName) || nextCustomerName;
        nextIsOccasional = false;
      }

      const prevName = current.customerName || 'Venta Rápida';
      tx.update(saleRef, {
        customerId: nextCustomerId,
        customerName: nextCustomerName,
        isOccasional: nextIsOccasional,
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'ventas',
          action: 'Actualizar cliente de venta',
          description: `Cliente actualizado en venta ${current.saleNumber}: "${prevName}" → "${nextCustomerName}".`,
          referenceCode: current.saleNumber,
          userEmail,
        })
      );
    });
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `sales/${sale.id}`);
  }
}

export async function annulSale(
  ownerId: string,
  userEmail: string,
  sale: Sale,
  reason: string,
  timezone: string,
  productsById: Map<string, Product>,
  movementCount: number
): Promise<void> {
  const cleanReason = sanitizeText(reason, VALIDATION_LIMITS.reason);
  const todayStr = getTodayInTimezone(timezone);

  try {
    await runTransaction(db, async (tx) => {
      const saleRef = doc(db, 'sales', sale.id);
      const saleSnap = await tx.get(saleRef);
      if (!saleSnap.exists()) {
        throw new BusinessRuleError('Venta no encontrada.', 404);
      }
      const current = saleSnap.data() as Sale;
      if (current.status === 'anulada') {
        throw new BusinessRuleError('La venta ya fue anulada.');
      }

      const items = current.items || [];
      const uniqueLotIds = Array.from(new Set(items.map((it) => String(it.lotId))));
      const lotMap = new Map<string, Lot>();

      for (const lotId of uniqueLotIds) {
        const lotSnap = await tx.get(doc(db, 'lots', lotId));
        if (!lotSnap.exists()) {
          throw new BusinessRuleError('Falta un lote asociado para revertir la venta.');
        }
        lotMap.set(lotId, { id: lotSnap.id, ...(lotSnap.data() as Omit<Lot, 'id'>) });
      }

      const prodMinMap = new Map<string, number>();
      for (const lot of lotMap.values()) {
        if (!prodMinMap.has(lot.productId)) {
          const cached = productsById.get(lot.productId);
          if (cached) {
            prodMinMap.set(lot.productId, Number(cached.minStock) || 10);
          } else {
            const pSnap = await tx.get(doc(db, 'products', lot.productId));
            prodMinMap.set(
              lot.productId,
              pSnap.exists() ? Number((pSnap.data() as Product).minStock) || 10 : 10
            );
          }
        }
      }

      const runningStock = new Map<string, number>();
      for (const [lotId, lot] of lotMap.entries()) {
        runningStock.set(lotId, Number(lot.physicalStock) || 0);
      }

      items.forEach((item, idx) => {
        const lotId = item.lotId;
        const qty = Number(item.quantity) || 0;
        const lot = lotMap.get(lotId)!;
        const stockBefore = runningStock.get(lotId)!;
        const stockAfter = stockBefore + qty;
        runningStock.set(lotId, stockAfter);

        tx.set(doc(db, 'inventoryMovements', makeId('mov')), {
          ownerId,
          movementCode: formatMovCode(movementCount, idx + 1),
          movementDate: todayStr,
          productId: item.productId,
          productName: item.productName,
          lotId,
          lotCode: item.lotCode,
          type: 'anulacion',
          quantity: qty,
          stockBefore,
          stockAfter,
          committedBefore: Number(lot.committedStock) || 0,
          committedAfter: Number(lot.committedStock) || 0,
          reason: sanitizeText(
            `Reversión por anulación de venta ${current.saleNumber}: ${cleanReason}`,
            250
          ),
          referenceType: 'venta',
          referenceId: sale.id,
          referenceCode: current.saleNumber,
          responsibleUser: sanitizeText(userEmail, 120) || 'usuario',
          observations: sanitizeText(cleanReason, 400),
          createdAt: serverTimestamp(),
        });
      });

      for (const [lotId, lot] of lotMap.entries()) {
        const nextPhysical = runningStock.get(lotId)!;
        const committed = Number(lot.committedStock) || 0;
        const nextAvailable = nextPhysical - committed;
        const minStock = prodMinMap.get(lot.productId) ?? 10;

        tx.update(doc(db, 'lots', lotId), {
          physicalStock: nextPhysical,
          availableStock: nextAvailable,
          status: computeLotStatus(nextPhysical, nextAvailable, minStock),
          updatedAt: serverTimestamp(),
        });
      }

      const prevObs = String(current.observations ?? '');
      tx.update(saleRef, {
        status: 'anulada',
        observations: sanitizeText(
          `${prevObs ? prevObs + ' | ' : ''}ANULADA: ${cleanReason}`,
          VALIDATION_LIMITS.observations
        ),
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'ventas',
          action: 'Anular venta',
          description: `Venta ${current.saleNumber} anulada y stock revertido. Motivo: ${cleanReason}.`,
          referenceCode: current.saleNumber,
          userEmail,
        })
      );
    });
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `sales/${sale.id}`);
  }
}

// ============================================================================
// RESERVAS Y PEDIDOS ANTICIPADOS
// ============================================================================
export async function createReservation(
  ownerId: string,
  userEmail: string,
  input: {
    reservationNumber: string;
    createdDate: string;
    customer: Customer;
    isNationalShipping?: boolean;
    shippingDepartment?: string;
    shippingProvince?: string;
    shippingDistrict?: string;
    shippingAddress?: string;
    transportAgency?: string;
    shippingTracking?: string;
    items: ReservationItem[];
    advancePaid: number;
    expectedDeliveryDate: string;
    expectedDeliveryTime: string;
    paymentMethod: string;
    confirmImmediately: boolean;
    observations: string;
    productsById: Map<string, Product>;
  }
): Promise<string> {
  if (!input.items || input.items.length === 0) {
    throw new BusinessRuleError('Debe agregar al menos un producto a la reserva.');
  }

  const normalizedItems = input.items.slice(0, 25).map((it) => ({
    ...it,
    lotId: sanitizeText(it.lotId || '', 128),
    lotCode: sanitizeText(it.lotCode || '', 64) || 'Por asignar',
  }));

  const total = Number(
    normalizedItems
      .reduce((acc, it) => acc + Number(it.quantity) * Number(it.agreedUnitPrice), 0)
      .toFixed(2)
  );
  const advancePaid = Math.min(total, Math.max(0, Number(input.advancePaid) || 0));
  const balancePending = Math.max(0, Number((total - advancePaid).toFixed(2)));
  const paymentStatus =
    balancePending <= 0.009 ? 'pagada' : advancePaid > 0 ? 'parcial' : 'pendiente';
  const deliveryStatus = input.confirmImmediately ? 'confirmada' : 'pendiente';
  const paymentMethod = sanitizeText(input.paymentMethod, 40) || 'Efectivo';
  const createdDate = sanitizeText(input.createdDate, 20);
  const reservationNumber = sanitizeText(input.reservationNumber, 40);

  const payments: ReservationPayment[] =
    advancePaid > 0
      ? [
          {
            id: makeId('pay'),
            date: createdDate,
            amount: advancePaid,
            method: paymentMethod,
            note: 'Adelanto inicial',
          },
        ]
      : [];

  const resId = makeId('res');
  const lotItems = normalizedItems.filter((it) => Boolean(it.lotId));

  try {
    await runTransaction(db, async (tx) => {
      const custSnap = await tx.get(doc(db, 'customers', input.customer.id));
      if (!custSnap.exists()) {
        throw new BusinessRuleError('El cliente seleccionado no existe.');
      }
      const customerData = custSnap.data() as Customer;

      const lotMap = new Map<string, Lot>();
      const prodMinMap = new Map<string, number>();

      if (input.confirmImmediately && lotItems.length > 0) {
        const uniqueLotIds = Array.from(new Set(lotItems.map((it) => it.lotId)));
        for (const lotId of uniqueLotIds) {
          const lSnap = await tx.get(doc(db, 'lots', lotId));
          if (!lSnap.exists()) {
            throw new BusinessRuleError('Uno de los lotes seleccionados no existe.');
          }
          const lData = { id: lSnap.id, ...(lSnap.data() as Omit<Lot, 'id'>) };
          lotMap.set(lotId, lData);
          if (!prodMinMap.has(lData.productId)) {
            const cached = input.productsById.get(lData.productId);
            if (cached) {
              prodMinMap.set(lData.productId, Number(cached.minStock) || 10);
            } else {
              const pSnap = await tx.get(doc(db, 'products', lData.productId));
              prodMinMap.set(
                lData.productId,
                pSnap.exists() ? Number((pSnap.data() as Product).minStock) || 10 : 10
              );
            }
          }
        }

        const qtyByLot = new Map<string, number>();
        for (const it of lotItems) {
          qtyByLot.set(it.lotId, (qtyByLot.get(it.lotId) ?? 0) + (Number(it.quantity) || 0));
        }

        for (const [lotId, qty] of qtyByLot.entries()) {
          const lot = lotMap.get(lotId)!;
          if (lot.status === 'anulado') {
            throw new BusinessRuleError(`El lote ${lot.lotCode} está anulado.`);
          }
          const avail = Number(lot.availableStock) || 0;
          if (qty > avail) {
            throw new BusinessRuleError(
              `Stock disponible insuficiente en lote ${lot.lotCode} para comprometer la reserva (Disponible: ${avail}, requerido: ${qty}).`
            );
          }
        }

        for (const [lotId, qty] of qtyByLot.entries()) {
          const lot = lotMap.get(lotId)!;
          const nextCommitted = (Number(lot.committedStock) || 0) + qty;
          const physical = Number(lot.physicalStock) || 0;
          const nextAvailable = physical - nextCommitted;
          const minStock = prodMinMap.get(lot.productId) ?? 10;
          tx.update(doc(db, 'lots', lotId), {
            committedStock: nextCommitted,
            availableStock: nextAvailable,
            status: computeLotStatus(physical, nextAvailable, minStock),
            updatedAt: serverTimestamp(),
          });
        }
      }

      const customerFullName = sanitizeText(customerData.fullName, VALIDATION_LIMITS.customerName);
      tx.set(doc(db, 'reservations', resId), {
        ownerId,
        reservationNumber,
        createdDate,
        customerId: input.customer.id,
        customerName: customerFullName,
        customerPhone: sanitizeText(customerData.phone || customerData.whatsapp, 30),
        isNationalShipping: Boolean(input.isNationalShipping),
        shippingDepartment: sanitizeText(input.shippingDepartment || '', 60),
        shippingProvince: sanitizeText(input.shippingProvince || '', 60),
        shippingDistrict: sanitizeText(input.shippingDistrict || '', 60),
        shippingAddress: sanitizeText(input.shippingAddress || '', VALIDATION_LIMITS.address),
        transportAgency: sanitizeText(input.transportAgency || '', 80),
        shippingTracking: sanitizeText(input.shippingTracking || '', 60),
        items: normalizedItems,
        total,
        advancePaid,
        balancePending,
        expectedDeliveryDate: sanitizeText(input.expectedDeliveryDate, 20),
        expectedDeliveryTime: sanitizeText(input.expectedDeliveryTime, 10),
        actualDeliveryDate: '',
        paymentMethod,
        paymentStatus,
        deliveryStatus,
        stockCommitted: Boolean(input.confirmImmediately && lotItems.length > 0),
        payments,
        observations: sanitizeText(input.observations, VALIDATION_LIMITS.observations),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'reservas',
          action: input.confirmImmediately ? 'Crear y confirmar reserva' : 'Crear reserva pendiente',
          description: `Reserva ${reservationNumber} de ${customerFullName} por ${total.toFixed(2)}.`,
          referenceCode: reservationNumber,
          userEmail,
        })
      );
    });

    return resId;
  } catch (err) {
    rethrowOrHandle(err, OperationType.CREATE, `reservations/${resId}`);
  }
}

export async function confirmReservation(
  ownerId: string,
  userEmail: string,
  reservation: Reservation,
  productsById: Map<string, Product>
): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const resRef = doc(db, 'reservations', reservation.id);
      const resSnap = await tx.get(resRef);
      if (!resSnap.exists()) {
        throw new BusinessRuleError('Reserva no encontrada.', 404);
      }
      const current = resSnap.data() as Reservation;
      if (current.stockCommitted) {
        throw new BusinessRuleError('El stock de esta reserva ya se encuentra comprometido.');
      }
      if (current.deliveryStatus === 'cancelada' || current.deliveryStatus === 'entregada') {
        throw new BusinessRuleError('La reserva ya está cerrada.');
      }

      const items = current.items || [];
      const lotItems = items.filter((it) => Boolean(it.lotId && it.lotId.trim()));
      const uniqueLotIds = Array.from(new Set(lotItems.map((it) => it.lotId)));
      const lotMap = new Map<string, Lot>();
      const prodMinMap = new Map<string, number>();

      for (const lotId of uniqueLotIds) {
        const lSnap = await tx.get(doc(db, 'lots', lotId));
        if (!lSnap.exists()) {
          throw new BusinessRuleError('Falta un lote asociado a la reserva.');
        }
        const lData = { id: lSnap.id, ...(lSnap.data() as Omit<Lot, 'id'>) };
        lotMap.set(lotId, lData);
        if (!prodMinMap.has(lData.productId)) {
          const cached = productsById.get(lData.productId);
          if (cached) {
            prodMinMap.set(lData.productId, Number(cached.minStock) || 10);
          } else {
            const pSnap = await tx.get(doc(db, 'products', lData.productId));
            prodMinMap.set(
              lData.productId,
              pSnap.exists() ? Number((pSnap.data() as Product).minStock) || 10 : 10
            );
          }
        }
      }

      const qtyByLot = new Map<string, number>();
      for (const it of lotItems) {
        const rem = Math.max(0, (Number(it.quantity) || 0) - (Number(it.deliveredQuantity) || 0));
        qtyByLot.set(it.lotId, (qtyByLot.get(it.lotId) ?? 0) + rem);
      }

      for (const [lotId, qty] of qtyByLot.entries()) {
        const lot = lotMap.get(lotId)!;
        const avail = Number(lot.availableStock) || 0;
        if (qty > avail) {
          throw new BusinessRuleError(
            `Stock disponible insuficiente en lote ${lot.lotCode} (Disponible: ${avail}, requerido: ${qty}).`
          );
        }
      }

      for (const [lotId, qty] of qtyByLot.entries()) {
        const lot = lotMap.get(lotId)!;
        const nextCommitted = (Number(lot.committedStock) || 0) + qty;
        const physical = Number(lot.physicalStock) || 0;
        const nextAvailable = physical - nextCommitted;
        const minStock = prodMinMap.get(lot.productId) ?? 10;

        tx.update(doc(db, 'lots', lotId), {
          committedStock: nextCommitted,
          availableStock: nextAvailable,
          status: computeLotStatus(physical, nextAvailable, minStock),
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(resRef, {
        deliveryStatus: 'confirmada',
        stockCommitted: uniqueLotIds.length > 0,
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'reservas',
          action: 'Confirmar reserva',
          description:
            uniqueLotIds.length > 0
              ? `Reserva ${current.reservationNumber} confirmada y stock comprometido.`
              : `Reserva ${current.reservationNumber} confirmada (lote se asignará al entregar).`,
          referenceCode: current.reservationNumber,
          userEmail,
        })
      );
    });
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `reservations/${reservation.id}`);
  }
}

export async function markReservationReady(
  ownerId: string,
  userEmail: string,
  reservation: Reservation
): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const resRef = doc(db, 'reservations', reservation.id);
      const resSnap = await tx.get(resRef);
      if (!resSnap.exists()) {
        throw new BusinessRuleError('Reserva no encontrada.', 404);
      }
      const current = resSnap.data() as Reservation;
      if (current.deliveryStatus === 'pendiente' && !current.stockCommitted) {
        throw new BusinessRuleError('Confirme la reserva primero antes de marcarla como lista.');
      }

      tx.update(resRef, {
        deliveryStatus: 'lista',
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'reservas',
          action: 'Reserva lista para entrega',
          description: `Reserva ${current.reservationNumber} marcada lista para entrega.`,
          referenceCode: current.reservationNumber,
          userEmail,
        })
      );
    });
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `reservations/${reservation.id}`);
  }
}

export async function addReservationPayment(
  ownerId: string,
  userEmail: string,
  reservation: Reservation,
  amount: number,
  method: string,
  date: string,
  note: string
): Promise<void> {
  const numAmount = Number(amount) || 0;
  if (numAmount <= 0) {
    throw new BusinessRuleError('El monto del pago debe ser mayor a cero.');
  }
  const cleanMethod = sanitizeText(method, 40) || 'Efectivo';
  const cleanDate = sanitizeText(date, 20);
  const cleanNote = sanitizeText(note || 'Abono de reserva', 120);

  try {
    await runTransaction(db, async (tx) => {
      const resRef = doc(db, 'reservations', reservation.id);
      const resSnap = await tx.get(resRef);
      if (!resSnap.exists()) {
        throw new BusinessRuleError('Reserva no encontrada.', 404);
      }
      const current = resSnap.data() as Reservation;
      if (current.deliveryStatus === 'cancelada') {
        throw new BusinessRuleError('No se puede registrar pago en una reserva cancelada.');
      }

      const total = Number(current.total) || 0;
      const advancePaid = Number(current.advancePaid) || 0;
      const nextAdvance = Math.min(total, Number((advancePaid + numAmount).toFixed(2)));
      const nextBalance = Math.max(0, Number((total - nextAdvance).toFixed(2)));
      const nextPayStatus =
        nextBalance <= 0.009 ? 'pagada' : nextAdvance > 0 ? 'parcial' : 'pendiente';
      const prevPayments = Array.isArray(current.payments) ? current.payments : [];
      const newPayments = [
        ...prevPayments,
        {
          id: makeId('pay'),
          date: cleanDate,
          amount: Number(numAmount.toFixed(2)),
          method: cleanMethod,
          note: cleanNote,
        },
      ].slice(0, 30);

      tx.update(resRef, {
        advancePaid: nextAdvance,
        balancePending: nextBalance,
        paymentStatus: nextPayStatus,
        paymentMethod: cleanMethod,
        payments: newPayments,
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'reservas',
          action: 'Registrar pago de reserva',
          description: `Abono de ${numAmount.toFixed(2)} en reserva ${current.reservationNumber}. Saldo: ${nextBalance.toFixed(2)}.`,
          referenceCode: current.reservationNumber,
          userEmail,
        })
      );
    });
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `reservations/${reservation.id}`);
  }
}

export async function updateReservationShipping(
  ownerId: string,
  userEmail: string,
  reservation: Reservation,
  shippingTracking: string,
  transportAgency: string
): Promise<void> {
  const cleanTracking = sanitizeText(shippingTracking, 60);
  const cleanAgency = sanitizeText(transportAgency, 80);

  try {
    await runTransaction(db, async (tx) => {
      const resRef = doc(db, 'reservations', reservation.id);
      const resSnap = await tx.get(resRef);
      if (!resSnap.exists()) {
        throw new BusinessRuleError('Reserva no encontrada.', 404);
      }
      const current = resSnap.data() as Reservation;
      if (current.deliveryStatus === 'cancelada') {
        throw new BusinessRuleError('No se puede actualizar guía en una reserva cancelada.');
      }

      const nextAgency = cleanAgency || current.transportAgency || '';
      tx.update(resRef, {
        isNationalShipping: true,
        shippingTracking: cleanTracking,
        transportAgency: nextAgency,
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'reservas',
          action: 'Actualizar guía de envío de reserva',
          description: `Guía de envío actualizada para reserva ${current.reservationNumber} (Tracking: ${cleanTracking || '—'}, Agencia: ${nextAgency || '—'}).`,
          referenceCode: current.reservationNumber,
          userEmail,
        })
      );
    });
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `reservations/${reservation.id}`);
  }
}

export async function deliverReservation(
  ownerId: string,
  userEmail: string,
  reservation: Reservation,
  deliverQuantitiesByIndex: number[],
  additionalPayment: number,
  paymentMethod: string,
  deliveryDate: string,
  productsById: Map<string, Product>,
  movementCount: number,
  deliverLotIdsByIndex?: string[]
): Promise<void> {
  const cleanQtys = deliverQuantitiesByIndex.map((n) => Math.max(0, Math.floor(Number(n) || 0)));
  const cleanLots = (deliverLotIdsByIndex || []).map((s) => sanitizeText(s, 128));
  const addPay = Math.max(0, Number(additionalPayment) || 0);
  const cleanMethod = sanitizeText(paymentMethod, 40);
  const cleanDate = sanitizeText(deliveryDate, 20);
  const totalToDeliver = cleanQtys.reduce((a, b) => a + b, 0);

  if (totalToDeliver <= 0) {
    throw new BusinessRuleError('Debe indicar al menos una unidad para entregar.');
  }

  try {
    await runTransaction(db, async (tx) => {
      const resRef = doc(db, 'reservations', reservation.id);
      const resSnap = await tx.get(resRef);
      if (!resSnap.exists()) {
        throw new BusinessRuleError('Reserva no encontrada.', 404);
      }
      const current = resSnap.data() as Reservation;
      if (current.deliveryStatus === 'cancelada' || current.deliveryStatus === 'entregada') {
        throw new BusinessRuleError('Esta reserva no admite nuevas entregas.');
      }

      const items = current.items || [];
      const resolvedLotIds: string[] = items.map((item, idx) => {
        const deliverNow = cleanQtys[idx] ?? 0;
        const fallback = sanitizeText(item.lotId, 128);
        const chosen = cleanLots[idx] || fallback;
        if (deliverNow > 0 && !chosen) {
          throw new BusinessRuleError(
            `Seleccione un lote con stock disponible para entregar ${item.productName}.`
          );
        }
        return chosen;
      });

      const uniqueLotIds = Array.from(new Set(resolvedLotIds.filter(Boolean)));
      const lotMap = new Map<string, Lot>();
      const prodMinMap = new Map<string, number>();

      for (const lotId of uniqueLotIds) {
        const lSnap = await tx.get(doc(db, 'lots', lotId));
        if (!lSnap.exists()) {
          throw new BusinessRuleError('Uno de los lotes seleccionados ya no existe.');
        }
        const lData = { id: lSnap.id, ...(lSnap.data() as Omit<Lot, 'id'>) };
        if (lData.status === 'anulado') {
          throw new BusinessRuleError(`El lote ${lData.lotCode} está anulado.`);
        }
        lotMap.set(lotId, lData);
        if (!prodMinMap.has(lData.productId)) {
          const cached = productsById.get(lData.productId);
          if (cached) {
            prodMinMap.set(lData.productId, Number(cached.minStock) || 10);
          } else {
            const pSnap = await tx.get(doc(db, 'products', lData.productId));
            prodMinMap.set(
              lData.productId,
              pSnap.exists() ? Number((pSnap.data() as Product).minStock) || 10 : 10
            );
          }
        }
      }

      const runningPhysical = new Map<string, number>();
      const runningCommitted = new Map<string, number>();
      for (const [lotId, lot] of lotMap.entries()) {
        runningPhysical.set(lotId, Number(lot.physicalStock) || 0);
        runningCommitted.set(lotId, Number(lot.committedStock) || 0);
      }

      const stockCommitted = Boolean(current.stockCommitted);
      const updatedItems = items.map((item, idx) => {
        const deliverNow = cleanQtys[idx] ?? 0;
        const remaining = (Number(item.quantity) || 0) - (Number(item.deliveredQuantity) || 0);
        if (deliverNow > remaining) {
          throw new BusinessRuleError(
            `No puede entregar más de lo pendiente (${remaining}) en ${item.productName}.`
          );
        }
        if (deliverNow === 0) return item;
        const chosenLotId = resolvedLotIds[idx];
        const chosenLot = lotMap.get(chosenLotId)!;
        if (chosenLot.productId !== item.productId) {
          throw new BusinessRuleError(
            `El lote ${chosenLot.lotCode} no corresponde al producto ${item.productName}.`
          );
        }
        const prevUnitCost = Number(item.unitCost) || 0;
        const lotUnitCost = Number(chosenLot.unitCost) || 0;
        return {
          ...item,
          lotId: chosenLotId,
          lotCode: chosenLot.lotCode,
          unitCost: prevUnitCost > 0 ? prevUnitCost : lotUnitCost,
          deliveredQuantity: (Number(item.deliveredQuantity) || 0) + deliverNow,
        };
      });

      let movOffset = 0;
      for (let idx = 0; idx < items.length; idx++) {
        const deliverNow = cleanQtys[idx] ?? 0;
        if (deliverNow === 0) continue;

        const item = items[idx];
        const lotId = resolvedLotIds[idx];
        const chosenLot = lotMap.get(lotId)!;
        const physBefore = runningPhysical.get(lotId)!;
        const commBefore = runningCommitted.get(lotId)!;
        const wasCommittedOnThisLot = stockCommitted && String(item.lotId || '') === lotId;

        if (deliverNow > physBefore) {
          throw new BusinessRuleError(
            `Stock físico insuficiente en lote ${chosenLot.lotCode} (${physBefore} disponibles).`
          );
        }
        if (!wasCommittedOnThisLot && deliverNow > physBefore - commBefore) {
          throw new BusinessRuleError(
            `Stock disponible insuficiente en lote ${chosenLot.lotCode} (Disponible: ${physBefore - commBefore}, requerido: ${deliverNow}).`
          );
        }

        const physAfter = physBefore - deliverNow;
        const commAfter = wasCommittedOnThisLot
          ? Math.max(0, commBefore - deliverNow)
          : commBefore;
        runningPhysical.set(lotId, physAfter);
        runningCommitted.set(lotId, commAfter);
        movOffset += 1;

        tx.set(doc(db, 'inventoryMovements', makeId('mov')), {
          ownerId,
          movementCode: formatMovCode(movementCount, movOffset),
          movementDate: cleanDate,
          productId: item.productId,
          productName: item.productName,
          lotId,
          lotCode: chosenLot.lotCode,
          type: 'salida_reserva',
          quantity: deliverNow,
          stockBefore: physBefore,
          stockAfter: physAfter,
          committedBefore: commBefore,
          committedAfter: commAfter,
          reason: sanitizeText(`Entrega de reserva ${current.reservationNumber}`, 250),
          referenceType: 'reserva',
          referenceId: reservation.id,
          referenceCode: current.reservationNumber,
          responsibleUser: sanitizeText(userEmail, 120) || 'usuario',
          observations: sanitizeText(current.customerName, 400),
          createdAt: serverTimestamp(),
        });
      }

      for (const [lotId, lot] of lotMap.entries()) {
        const nextPhysical = runningPhysical.get(lotId)!;
        const nextCommitted = runningCommitted.get(lotId)!;
        const nextAvailable = nextPhysical - nextCommitted;
        const minStock = prodMinMap.get(lot.productId) ?? 10;
        tx.update(doc(db, 'lots', lotId), {
          physicalStock: nextPhysical,
          committedStock: nextCommitted,
          availableStock: nextAvailable,
          status: computeLotStatus(nextPhysical, nextAvailable, minStock),
          updatedAt: serverTimestamp(),
        });
      }

      const allDelivered = updatedItems.every(
        (it) => Number(it.deliveredQuantity) >= Number(it.quantity)
      );
      const nextDeliveryStatus = allDelivered ? 'entregada' : 'entrega_parcial';
      const total = Number(current.total) || 0;
      const advancePaid = Number(current.advancePaid) || 0;
      const nextAdvance = Math.min(total, Number((advancePaid + addPay).toFixed(2)));
      const nextBalance = Math.max(0, Number((total - nextAdvance).toFixed(2)));
      const nextPayStatus =
        nextBalance <= 0.009 ? 'pagada' : nextAdvance > 0 ? 'parcial' : 'pendiente';
      const prevPayments = Array.isArray(current.payments) ? current.payments : [];
      const nextPayments =
        addPay > 0
          ? [
              ...prevPayments,
              {
                id: makeId('pay'),
                date: cleanDate,
                amount: Number(addPay.toFixed(2)),
                method: cleanMethod || current.paymentMethod || 'Efectivo',
                note: 'Pago al momento de entrega',
              },
            ].slice(0, 30)
          : prevPayments;

      tx.update(resRef, {
        items: updatedItems,
        deliveryStatus: nextDeliveryStatus,
        stockCommitted: allDelivered ? false : stockCommitted,
        actualDeliveryDate: allDelivered ? cleanDate : current.actualDeliveryDate || '',
        advancePaid: nextAdvance,
        balancePending: nextBalance,
        paymentStatus: nextPayStatus,
        payments: nextPayments,
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'reservas',
          action: allDelivered ? 'Entrega total de reserva' : 'Entrega parcial de reserva',
          description: `Entregadas ${totalToDeliver} uds de reserva ${current.reservationNumber}.`,
          referenceCode: current.reservationNumber,
          userEmail,
        })
      );
    });
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `reservations/${reservation.id}`);
  }
}

export async function cancelReservation(
  ownerId: string,
  userEmail: string,
  reservation: Reservation,
  reason: string,
  productsById: Map<string, Product>
): Promise<void> {
  const cleanReason = sanitizeText(reason, VALIDATION_LIMITS.reason);

  try {
    await runTransaction(db, async (tx) => {
      const resRef = doc(db, 'reservations', reservation.id);
      const resSnap = await tx.get(resRef);
      if (!resSnap.exists()) {
        throw new BusinessRuleError('Reserva no encontrada.', 404);
      }
      const current = resSnap.data() as Reservation;
      if (current.deliveryStatus === 'cancelada' || current.deliveryStatus === 'entregada') {
        throw new BusinessRuleError('La reserva ya está finalizada.');
      }

      if (current.stockCommitted) {
        const items = current.items || [];
        const releaseByLot = new Map<string, number>();
        for (const it of items) {
          const rem = Math.max(0, (Number(it.quantity) || 0) - (Number(it.deliveredQuantity) || 0));
          if (it.lotId && rem > 0) {
            releaseByLot.set(it.lotId, (releaseByLot.get(it.lotId) ?? 0) + rem);
          }
        }

        const lotSnaps = new Map<string, Lot>();
        const prodMinMap = new Map<string, number>();
        for (const lotId of releaseByLot.keys()) {
          const lSnap = await tx.get(doc(db, 'lots', lotId));
          if (!lSnap.exists()) continue;
          const lData = { id: lSnap.id, ...(lSnap.data() as Omit<Lot, 'id'>) };
          lotSnaps.set(lotId, lData);
          if (!prodMinMap.has(lData.productId)) {
            const cached = productsById.get(lData.productId);
            if (cached) {
              prodMinMap.set(lData.productId, Number(cached.minStock) || 10);
            } else {
              const pSnap = await tx.get(doc(db, 'products', lData.productId));
              prodMinMap.set(
                lData.productId,
                pSnap.exists() ? Number((pSnap.data() as Product).minStock) || 10 : 10
              );
            }
          }
        }

        for (const [lotId, relQty] of releaseByLot.entries()) {
          const lot = lotSnaps.get(lotId);
          if (!lot) continue;
          const nextCommitted = Math.max(0, (Number(lot.committedStock) || 0) - relQty);
          const physical = Number(lot.physicalStock) || 0;
          const nextAvailable = physical - nextCommitted;
          const minStock = prodMinMap.get(lot.productId) ?? 10;
          tx.update(doc(db, 'lots', lotId), {
            committedStock: nextCommitted,
            availableStock: nextAvailable,
            status: computeLotStatus(physical, nextAvailable, minStock),
            updatedAt: serverTimestamp(),
          });
        }
      }

      const prevObs = String(current.observations ?? '');
      tx.update(resRef, {
        deliveryStatus: 'cancelada',
        stockCommitted: false,
        observations: sanitizeText(
          `${prevObs ? prevObs + ' | ' : ''}CANCELADA: ${cleanReason}`,
          VALIDATION_LIMITS.observations
        ),
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'auditLogs', makeId('log')),
        makeAuditPayload({
          ownerId,
          module: 'reservas',
          action: 'Cancelar reserva',
          description: `Reserva ${current.reservationNumber} cancelada. Stock comprometido liberado.`,
          referenceCode: current.reservationNumber,
          userEmail,
        })
      );
    });
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `reservations/${reservation.id}`);
  }
}

// ============================================================================
// PLANES DE PRODUCCIÓN
// ============================================================================
export async function saveProductionPlans(
  ownerId: string,
  userEmail: string,
  plans: Array<{
    planCode: string;
    targetDate: string;
    productId: string;
    productName: string;
    estimatedDemand: number;
    confirmedReservations: number;
    projectedAvailableStock: number;
    safetyStock: number;
    recommendedQty: number;
    plannedQty: number;
    confidenceLevel: 'alta' | 'media' | 'baja';
    notes: string;
  }>
): Promise<void> {
  if (!plans || plans.length === 0) {
    throw new BusinessRuleError('No hay filas válidas para guardar en el plan.');
  }

  try {
    const batch = writeBatch(db);
    for (const p of plans) {
      const id = makeId('plan');
      batch.set(doc(db, 'productionPlans', id), {
        ownerId,
        planCode: sanitizeText(p.planCode, 40),
        targetDate: sanitizeText(p.targetDate, 20),
        productId: sanitizeText(p.productId, 128),
        productName: sanitizeText(p.productName, VALIDATION_LIMITS.productName),
        estimatedDemand: Math.max(0, Number(p.estimatedDemand) || 0),
        confirmedReservations: Math.max(0, Number(p.confirmedReservations) || 0),
        projectedAvailableStock: Number(p.projectedAvailableStock) || 0,
        safetyStock: Math.max(0, Number(p.safetyStock) || 0),
        recommendedQty: Math.max(0, Number(p.recommendedQty) || 0),
        plannedQty: Math.max(0, Number(p.plannedQty) || 0),
        confidenceLevel:
          p.confidenceLevel === 'alta' || p.confidenceLevel === 'baja' ? p.confidenceLevel : 'media',
        status: 'aprobado',
        notes: sanitizeText(p.notes, VALIDATION_LIMITS.notes),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId,
        module: 'planificacion',
        action: 'Aprobar plan de producción',
        description: `Se aprobó un plan de producción con ${plans.length} partida(s) programadas.`,
        referenceCode: sanitizeText(plans[0]?.planCode, 40),
        userEmail,
      })
    );
    await batch.commit();
  } catch (err) {
    rethrowOrHandle(err, OperationType.CREATE, 'productionPlans');
  }
}

export async function updateProductionPlanStatus(
  ownerId: string,
  userEmail: string,
  plan: ProductionPlan,
  status: 'completado' | 'cancelado'
): Promise<void> {
  const nextStatus = status === 'completado' ? 'completado' : 'cancelado';
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'productionPlans', plan.id), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'auditLogs', makeId('log')),
      makeAuditPayload({
        ownerId,
        module: 'planificacion',
        action: `Plan ${nextStatus}`,
        description: `Plan ${plan.planCode} (${plan.productName}) marcado como ${nextStatus}.`,
        referenceCode: plan.planCode,
        userEmail,
      })
    );
    await batch.commit();
  } catch (err) {
    rethrowOrHandle(err, OperationType.UPDATE, `productionPlans/${plan.id}`);
  }
}
