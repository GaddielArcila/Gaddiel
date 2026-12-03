import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  ApiRuleError,
  assertLoginRateLimit,
  clearAuthAttempts,
  clearSessionCookie,
  createSessionRecord,
  hashPassword,
  normalizeUsername,
  recordFailedAuthAttempt,
  requireAuth,
  requireRole,
  resolveSessionFromRequest,
  setSessionCookie,
  toPublicUser,
  validatePassword,
  verifyCsrf,
  verifyPassword,
  type AuthenticatedRequest,
  type PublicErpRole,
} from './auth';
import {
  getStoreRevision,
  readStoreSnapshot,
  subscribeStoreChanges,
  withStoreLock,
  WORKSPACE_ID,
  type StoreRecord,
  type StoredUser,
} from './jsonStore';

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
  pickupOption: 80,
  pickupNotes: 250,
} as const;

const DEFAULT_PICKUP_OPTIONS = [
  'Recojo Chosica',
  'Recojo Instituto Italiano',
  'Shalom',
  'Olva',
];

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function makeId(prefix: string): string {
  const rand = crypto.randomBytes(4).toString('hex');
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

function nowStamp(): { millis: number } {
  return { millis: Date.now() };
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

function computeLotStatus(
  physical: number,
  available: number,
  minStock: number
): 'disponible' | 'stock_bajo' | 'agotado' | 'anulado' {
  if (physical <= 0 || available <= 0) return 'agotado';
  if (available <= minStock) return 'stock_bajo';
  return 'disponible';
}

function formatMovCode(movementCount: number, offset = 1): string {
  const nextNum = Math.max(1, movementCount + offset);
  return `MOV-${String(nextNum).padStart(5, '0')}`;
}

function defaultSettingsRecord(ownerId: string): StoreRecord {
  const ts = nowStamp();
  return {
    id: ownerId,
    ownerId,
    businessName: 'Panificadora Artesanal',
    currency: 'PEN',
    timezone: 'America/Lima',
    safetyStockDefault: 15,
    lotExpirationDays: 20,
    paymentMethods: ['Efectivo', 'Yape', 'Plin', 'Transferencia', 'Tarjeta', 'Otro'],
    pickupOptions: [...DEFAULT_PICKUP_OPTIONS],
    segmentationConfig: {
      frequentMinPurchases: 3,
      vipMinSpent: 500,
      inactiveDays: 30,
    },
    createdAt: ts,
    updatedAt: ts,
  };
}

function makeAuditRecord(params: {
  ownerId: string;
  module: string;
  action: string;
  description: string;
  referenceCode: string;
  userEmail: string;
}): StoreRecord {
  return {
    id: makeId('log'),
    ownerId: params.ownerId,
    module: sanitizeText(params.module, 40) || 'sistema',
    action: sanitizeText(params.action, 80) || 'operacion',
    description: sanitizeText(params.description, 400) || 'Operación registrada',
    referenceCode: sanitizeText(params.referenceCode, 64),
    userEmail: sanitizeText(params.userEmail, 120) || 'usuario',
    createdAt: nowStamp(),
  };
}

function normalizeRole(raw: unknown, fallback: PublicErpRole = 'caja'): PublicErpRole {
  if (
    raw === 'administrador' ||
    raw === 'produccion' ||
    raw === 'panadero' ||
    raw === 'caja'
  ) {
    return raw === 'panadero' ? 'produccion' : raw;
  }
  return fallback;
}

function getClientAttemptKey(req: Request, username: string): string {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  return `${ip}:${username}`;
}

function sortByCreatedDesc<T extends { createdAt?: { millis?: number } }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (b.createdAt?.millis ?? 0) - (a.createdAt?.millis ?? 0));
}

function wrapAsync(
  handler: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    handler(req, res, next).catch(next);
  };
}

export function createErpRouter(): express.Router {
  const router = express.Router();

  // Protección CSRF para todas las mutaciones HTTP
  router.use(verifyCsrf);

  // ==========================================================================
  // AUTENTICACIÓN Y SESIÓN
  // ==========================================================================
  router.get(
    '/auth/session',
    wrapAsync(async (req, res) => {
      const resolved = await resolveSessionFromRequest(req);
      if (!resolved.user) {
        res.json({
          authenticated: false,
          hasAdmin: resolved.hasAdmin,
          user: null,
        });
        return;
      }
      res.json({
        authenticated: true,
        hasAdmin: resolved.hasAdmin,
        user: resolved.user,
      });
    })
  );

  router.post(
    '/auth/setup-admin',
    wrapAsync(async (req, res) => {
      const username = normalizeUsername(req.body?.username);
      const password = validatePassword(req.body?.password);
      const displayName = sanitizeText(req.body?.displayName || username, 120) || username;
      const attemptKey = getClientAttemptKey(req, username);
      assertLoginRateLimit(attemptKey);

      const passwordHash = await hashPassword(password);

      const { user, rawToken } = await withStoreLock((db, markDirty) => {
        const hasAdmin =
          db.workspace.initialized || db.users.some((u) => u.role === 'administrador');
        if (hasAdmin || db.users.length > 0) {
          throw new ApiRuleError(
            'Ya existe un Administrador configurado en el sistema. Inicia sesión con tu usuario y contraseña.',
            409
          );
        }

        const now = Date.now();
        const adminId = makeId('usr');
        const newUser: StoredUser = {
          id: adminId,
          ownerId: WORKSPACE_ID,
          username,
          displayName,
          role: 'administrador',
          active: true,
          passwordHash,
          createdAtMs: now,
          updatedAtMs: now,
        };

        db.users.push(newUser);
        db.workspace = {
          initialized: true,
          adminUserId: adminId,
          adminUsername: username,
          createdAtMs: now,
          updatedAtMs: now,
        };

        if (!db.businessSettings.some((s) => s.ownerId === WORKSPACE_ID)) {
          db.businessSettings.push(defaultSettingsRecord(WORKSPACE_ID));
          markDirty('businessSettings');
        }

        const session = createSessionRecord(adminId);
        db.sessions = db.sessions.filter((s) => s.expiresAtMs > now);
        db.sessions.push(session.record);

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'configuracion',
            action: 'Inicializar Primer Administrador',
            description: `Administrador inicial "${username}" configurado con almacenamiento seguro en archivos JSON.`,
            referenceCode: username,
            userEmail: username,
          })
        );

        markDirty('users', 'workspace', 'sessions', 'auditLogs');
        return { user: toPublicUser(newUser), rawToken: session.rawToken };
      });

      clearAuthAttempts(attemptKey);
      setSessionCookie(res, rawToken);
      res.status(201).json({ user });
    })
  );

  router.post(
    '/auth/login',
    wrapAsync(async (req, res) => {
      const username = normalizeUsername(req.body?.username);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!password) {
        throw new ApiRuleError('Ingresa tu contraseña.', 400);
      }

      const attemptKey = getClientAttemptKey(req, username);
      assertLoginRateLimit(attemptKey);

      const snap = await readStoreSnapshot();
      const targetUser = snap.users.find((u) => u.username === username);
      if (!targetUser) {
        recordFailedAuthAttempt(attemptKey);
        throw new ApiRuleError('Usuario o contraseña incorrectos.', 401);
      }

      const validPassword = await verifyPassword(password, targetUser.passwordHash);
      if (!validPassword) {
        recordFailedAuthAttempt(attemptKey);
        throw new ApiRuleError('Usuario o contraseña incorrectos.', 401);
      }

      if (!targetUser.active) {
        throw new ApiRuleError(
          'Tu cuenta fue suspendida por el Administrador del sistema.',
          403
        );
      }

      const rawToken = await withStoreLock((db, markDirty) => {
        const now = Date.now();
        const session = createSessionRecord(targetUser.id);
        db.sessions = db.sessions.filter((s) => s.expiresAtMs > now);
        db.sessions.push(session.record);
        markDirty('sessions');
        return session.rawToken;
      });

      clearAuthAttempts(attemptKey);
      setSessionCookie(res, rawToken);
      res.json({ user: toPublicUser(targetUser) });
    })
  );

  router.post(
    '/auth/logout',
    wrapAsync(async (req, res) => {
      const resolved = await resolveSessionFromRequest(req);
      if (resolved.tokenHash) {
        await withStoreLock((db, markDirty) => {
          db.sessions = db.sessions.filter((s) => s.tokenHash !== resolved.tokenHash);
          markDirty('sessions');
        });
      }
      clearSessionCookie(res);
      res.json({ ok: true });
    })
  );

  // ==========================================================================
  // LECTURA DE ESTADO Y EVENTOS EN TIEMPO REAL (AUTENTICADOS)
  // ==========================================================================
  router.get(
    '/erp/state',
    requireAuth,
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const snap = await readStoreSnapshot();
      const canReadCustomers = user.role === 'administrador' || user.role === 'caja';
      const isAdmin = user.role === 'administrador';

      const rawSettings =
        snap.businessSettings.find((s) => s.ownerId === WORKSPACE_ID) ||
        defaultSettingsRecord(WORKSPACE_ID);
      const settings = {
        ...rawSettings,
        lotExpirationDays:
          Number(rawSettings.lotExpirationDays) > 0
            ? Math.round(Number(rawSettings.lotExpirationDays))
            : 20,
        pickupOptions:
          Array.isArray(rawSettings.pickupOptions) && rawSettings.pickupOptions.length > 0
            ? rawSettings.pickupOptions
            : [...DEFAULT_PICKUP_OPTIONS],
      };

      const workspaceMembers = isAdmin
        ? [...snap.users]
            .sort((a, b) => b.createdAtMs - a.createdAtMs)
            .map((u) => ({
              id: u.id,
              ownerId: u.ownerId,
              email: u.username,
              username: u.username,
              displayName: u.displayName,
              role: u.role,
              active: u.active,
              uid: u.id,
              createdAt: { millis: u.createdAtMs },
              updatedAt: { millis: u.updatedAtMs },
            }))
        : [];

      res.json({
        revision: getStoreRevision(),
        settings,
        products: sortByCreatedDesc(snap.products),
        priceHistory: sortByCreatedDesc(snap.priceHistory),
        specialPrices: sortByCreatedDesc(snap.specialPrices),
        lots: sortByCreatedDesc(snap.lots),
        productions: sortByCreatedDesc(snap.productions),
        movements: sortByCreatedDesc(snap.inventoryMovements),
        customers: canReadCustomers ? sortByCreatedDesc(snap.customers) : [],
        sales: sortByCreatedDesc(snap.sales),
        reservations: sortByCreatedDesc(snap.reservations),
        productionPlans: sortByCreatedDesc(snap.productionPlans),
        auditLogs: isAdmin ? sortByCreatedDesc(snap.auditLogs) : [],
        workspaceMembers,
      });
    })
  );

  router.get('/erp/events', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (revision: number) => {
      res.write(`event: update\ndata: ${JSON.stringify({ revision })}\n\n`);
    };

    sendEvent(getStoreRevision());
    const unsubscribe = subscribeStoreChanges(sendEvent);
    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
      res.end();
    });
  });

  // ==========================================================================
  // GESTIÓN DE USUARIOS Y ROLES (SOLO ADMINISTRADOR)
  // ==========================================================================
  router.post(
    '/erp/users',
    requireAuth,
    requireRole('administrador'),
    wrapAsync(async (req, res) => {
      const admin = req.authUser!;
      const username = normalizeUsername(req.body?.username);
      const password = validatePassword(req.body?.password);
      const role = normalizeRole(req.body?.role, 'caja');
      const displayName = sanitizeText(req.body?.displayName || username, 120) || username;

      const passwordHash = await hashPassword(password);

      const created = await withStoreLock((db, markDirty) => {
        if (db.users.some((u) => u.username === username)) {
          throw new ApiRuleError(`El usuario "${username}" ya existe en el sistema.`, 409);
        }

        const now = Date.now();
        const newUser: StoredUser = {
          id: makeId('usr'),
          ownerId: WORKSPACE_ID,
          username,
          displayName,
          role,
          active: true,
          passwordHash,
          createdAtMs: now,
          updatedAtMs: now,
        };
        db.users.push(newUser);
        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'configuracion',
            action: 'Crear usuario del equipo',
            description: `Usuario ${username} creado con rol ${role} (${displayName}).`,
            referenceCode: username,
            userEmail: admin.username,
          })
        );
        markDirty('users', 'auditLogs');
        return toPublicUser(newUser);
      });

      res.status(201).json({ user: created });
    })
  );

  router.patch(
    '/erp/users/:id/role',
    requireAuth,
    requireRole('administrador'),
    wrapAsync(async (req, res) => {
      const admin = req.authUser!;
      const targetId = sanitizeText(req.params.id, 128);
      const role = normalizeRole(req.body?.role, 'caja');

      await withStoreLock((db, markDirty) => {
        const target = db.users.find((u) => u.id === targetId);
        if (!target) {
          throw new ApiRuleError('Usuario no encontrado.', 404);
        }
        if (target.id === admin.id || target.username === admin.username) {
          throw new ApiRuleError('No puedes cambiar tu propio rol de administrador.', 400);
        }
        target.role = role;
        target.updatedAtMs = Date.now();
        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'configuracion',
            action: 'Cambiar rol de usuario',
            description: `Rol de ${target.username} actualizado a ${role}.`,
            referenceCode: target.username,
            userEmail: admin.username,
          })
        );
        markDirty('users', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.patch(
    '/erp/users/:id/active',
    requireAuth,
    requireRole('administrador'),
    wrapAsync(async (req, res) => {
      const admin = req.authUser!;
      const targetId = sanitizeText(req.params.id, 128);
      const active = Boolean(req.body?.active);

      await withStoreLock((db, markDirty) => {
        const target = db.users.find((u) => u.id === targetId);
        if (!target) {
          throw new ApiRuleError('Usuario no encontrado.', 404);
        }
        if ((target.id === admin.id || target.username === admin.username) && !active) {
          throw new ApiRuleError('No puedes desactivar tu propia cuenta de administrador.', 400);
        }
        target.active = active;
        target.updatedAtMs = Date.now();
        if (!active) {
          db.sessions = db.sessions.filter((s) => s.userId !== target.id);
          markDirty('sessions');
        }
        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'configuracion',
            action: active ? 'Reactivar acceso de usuario' : 'Suspender acceso de usuario',
            description: `Usuario ${target.username} marcado como ${active ? 'activo' : 'suspendido'}.`,
            referenceCode: target.username,
            userEmail: admin.username,
          })
        );
        markDirty('users', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.delete(
    '/erp/users/:id',
    requireAuth,
    requireRole('administrador'),
    wrapAsync(async (req, res) => {
      const admin = req.authUser!;
      const targetId = sanitizeText(req.params.id, 128);

      await withStoreLock((db, markDirty) => {
        const target = db.users.find((u) => u.id === targetId);
        if (!target) {
          throw new ApiRuleError('Usuario no encontrado.', 404);
        }
        if (target.id === admin.id || target.username === admin.username) {
          throw new ApiRuleError('No puedes eliminar tu propia cuenta de administrador.', 400);
        }
        db.users = db.users.filter((u) => u.id !== target.id);
        db.sessions = db.sessions.filter((s) => s.userId !== target.id);
        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'configuracion',
            action: 'Revocar acceso de usuario',
            description: `Acceso revocado para ${target.username} (${target.role}).`,
            referenceCode: target.username,
            userEmail: admin.username,
          })
        );
        markDirty('users', 'sessions', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  // ==========================================================================
  // CONFIGURACIÓN Y REINICIO DEL ESPACIO DE TRABAJO (SOLO ADMINISTRADOR)
  // ==========================================================================
  router.put(
    '/erp/settings',
    requireAuth,
    requireRole('administrador'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const body = req.body || {};
      const cleanedMethods = (Array.isArray(body.paymentMethods) ? body.paymentMethods : [])
        .map((m: unknown) => sanitizeText(m, 40))
        .filter(Boolean)
        .slice(0, 10);

      if (cleanedMethods.length === 0) {
        throw new ApiRuleError('Debe configurar al menos un método de pago.', 400);
      }

      const currency =
        body.currency === 'USD' || body.currency === 'EUR' ? body.currency : 'PEN';
      const timezone = sanitizeText(body.timezone, 64) || 'America/Lima';

      await withStoreLock((db, markDirty) => {
        const idx = db.businessSettings.findIndex((s) => s.ownerId === WORKSPACE_ID);
        const existing = idx >= 0 ? db.businessSettings[idx] : defaultSettingsRecord(WORKSPACE_ID);
        const ts = nowStamp();
        const updated: StoreRecord = {
          ...existing,
          id: existing.id || WORKSPACE_ID,
          ownerId: WORKSPACE_ID,
          businessName:
            sanitizeText(body.businessName, VALIDATION_LIMITS.businessName) || 'Mi Negocio',
          currency,
          timezone,
          safetyStockDefault: Math.max(0, Number(body.safetyStockDefault) || 0),
          lotExpirationDays: Math.min(
            3650,
            Math.max(1, Math.round(Number(body.lotExpirationDays) || 20))
          ),
          paymentMethods: cleanedMethods,
          segmentationConfig: {
            frequentMinPurchases: Math.max(
              1,
              Number(body.segmentationConfig?.frequentMinPurchases) || 3
            ),
            vipMinSpent: Math.max(0, Number(body.segmentationConfig?.vipMinSpent) || 500),
            inactiveDays: Math.max(1, Number(body.segmentationConfig?.inactiveDays) || 30),
          },
          createdAt: existing.createdAt || ts,
          updatedAt: ts,
        };
        if (idx >= 0) {
          db.businessSettings[idx] = updated;
        } else {
          db.businessSettings.push(updated);
        }

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'configuracion',
            action: 'Actualizar configuración',
            description: `Configuración actualizada (${currency}, ${timezone}).`,
            referenceCode: 'CONFIG',
            userEmail: user.username,
          })
        );
        markDirty('businessSettings', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.put(
    '/erp/pickup-options',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const rawOptions = Array.isArray(req.body?.pickupOptions) ? req.body.pickupOptions : [];
      const seen = new Set<string>();
      const cleanedOptions: string[] = [];

      for (const item of rawOptions) {
        const clean = sanitizeText(item, VALIDATION_LIMITS.pickupOption);
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        cleanedOptions.push(clean);
        if (cleanedOptions.length >= 10) break;
      }

      if (cleanedOptions.length === 0) {
        throw new ApiRuleError('Debe haber al menos una opción de recojo.', 400);
      }

      await withStoreLock((db, markDirty) => {
        const idx = db.businessSettings.findIndex((s) => s.ownerId === WORKSPACE_ID);
        const existing = idx >= 0 ? db.businessSettings[idx] : defaultSettingsRecord(WORKSPACE_ID);
        const ts = nowStamp();
        const updated: StoreRecord = {
          ...existing,
          id: existing.id || WORKSPACE_ID,
          ownerId: WORKSPACE_ID,
          pickupOptions: cleanedOptions,
          createdAt: existing.createdAt || ts,
          updatedAt: ts,
        };
        if (idx >= 0) {
          db.businessSettings[idx] = updated;
        } else {
          db.businessSettings.push(updated);
        }

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'clientes',
            action: 'Actualizar opciones de recojo',
            description: `Opciones de recojo actualizadas: ${cleanedOptions.join(', ')}.`,
            referenceCode: 'RECOJO',
            userEmail: user.username,
          })
        );
        markDirty('businessSettings', 'auditLogs');
      });

      res.json({ pickupOptions: cleanedOptions });
    })
  );

  router.post(
    '/erp/workspace/reset',
    requireAuth,
    requireRole('administrador'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const confirmText = sanitizeText(req.body?.confirmText, 32).toUpperCase();
      if (confirmText !== 'REINICIAR') {
        throw new ApiRuleError('Confirmación inválida para reiniciar los datos.', 400);
      }

      const deletedCount = await withStoreLock((db, markDirty) => {
        const count =
          db.reservations.length +
          db.sales.length +
          db.productions.length +
          db.inventoryMovements.length +
          db.lots.length +
          db.specialPrices.length +
          db.priceHistory.length +
          db.productionPlans.length +
          db.customers.length +
          db.products.length;

        db.reservations = [];
        db.sales = [];
        db.productions = [];
        db.inventoryMovements = [];
        db.lots = [];
        db.specialPrices = [];
        db.priceHistory = [];
        db.productionPlans = [];
        db.customers = [];
        db.products = [];
        db.businessSettings = [defaultSettingsRecord(WORKSPACE_ID)];
        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'configuracion',
            action: 'Reiniciar valores del sistema',
            description: `Reinicio completo de datos operativos (${count} registros eliminados) y restauración de parámetros base.`,
            referenceCode: WORKSPACE_ID,
            userEmail: user.username,
          })
        );

        markDirty(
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
          'businessSettings',
          'auditLogs'
        );
        return count;
      });

      res.json({ deletedCount });
    })
  );

  // ==========================================================================
  // PRODUCTOS Y PRECIOS ESPECIALES
  // ==========================================================================
  router.post(
    '/erp/products',
    requireAuth,
    requireRole('administrador', 'produccion', 'panadero'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const body = req.body || {};
      const type =
        sanitizeText(body.type, VALIDATION_LIMITS.productType) || 'Panetón Clásico';
      const name = sanitizeText(body.name || type, VALIDATION_LIMITS.productName) || type;

      const cleanVolume = (Array.isArray(body.volumePricing) ? body.volumePricing : [])
        .filter((v: { minQty?: unknown; unitPrice?: unknown }) => v && Number(v.minQty) > 0 && Number(v.unitPrice) >= 0)
        .slice(0, 10)
        .map((v: { minQty?: unknown; unitPrice?: unknown }) => ({
          minQty: Number(v.minQty),
          unitPrice: Number(v.unitPrice),
        }));

      const suggestedPrice = Math.max(0, Number(body.suggestedPrice) || 0);
      const estimatedCost = Math.max(0, Number(body.estimatedCost) || 0);
      const presentation =
        sanitizeText(body.presentation, VALIDATION_LIMITS.presentation) || 'Caja x 900g';

      const prodId = await withStoreLock((db, markDirty) => {
        const id = makeId('prod');
        const ts = nowStamp();
        db.products.push({
          id,
          ownerId: WORKSPACE_ID,
          name,
          description: sanitizeText(body.description, VALIDATION_LIMITS.productDescription),
          type,
          weightGrams: Math.max(1, Number(body.weightGrams) || 900),
          presentation,
          suggestedPrice,
          estimatedCost,
          minStock: Math.max(0, Number(body.minStock) || 0),
          maxStock: Math.max(0, Number(body.maxStock) || 0),
          imageUrl: sanitizeText(body.imageUrl, VALIDATION_LIMITS.imageUrl),
          volumePricing: cleanVolume,
          status: 'activo',
          createdAt: ts,
          updatedAt: ts,
        });

        db.priceHistory.push({
          id: makeId('phist'),
          ownerId: WORKSPACE_ID,
          productId: id,
          productName: name,
          previousPrice: 0,
          newPrice: suggestedPrice,
          previousCost: 0,
          newCost: estimatedCost,
          reason: 'Creación inicial de producto',
          changedBy: user.username,
          createdAt: ts,
        });

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'productos',
            action: 'Crear producto',
            description: `Producto creado: ${name} (${presentation}).`,
            referenceCode: id,
            userEmail: user.username,
          })
        );

        markDirty('products', 'priceHistory', 'auditLogs');
        return id;
      });

      res.status(201).json({ id: prodId });
    })
  );

  router.put(
    '/erp/products/:id',
    requireAuth,
    requireRole('administrador', 'produccion', 'panadero'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const prodId = sanitizeText(req.params.id, 128);
      const body = req.body || {};
      const type =
        sanitizeText(body.type, VALIDATION_LIMITS.productType) || 'Panetón Clásico';
      const name = sanitizeText(body.name || type, VALIDATION_LIMITS.productName) || type;

      const cleanVolume = (Array.isArray(body.volumePricing) ? body.volumePricing : [])
        .filter((v: { minQty?: unknown; unitPrice?: unknown }) => v && Number(v.minQty) > 0 && Number(v.unitPrice) >= 0)
        .slice(0, 10)
        .map((v: { minQty?: unknown; unitPrice?: unknown }) => ({
          minQty: Number(v.minQty),
          unitPrice: Number(v.unitPrice),
        }));

      const newPrice = Math.max(0, Number(body.suggestedPrice) || 0);
      const newCost = Math.max(0, Number(body.estimatedCost) || 0);

      await withStoreLock((db, markDirty) => {
        const idx = db.products.findIndex((p) => p.id === prodId);
        if (idx < 0) {
          throw new ApiRuleError('Producto no encontrado.', 404);
        }
        const existing = db.products[idx];
        const prevPrice = Number(existing.suggestedPrice) || 0;
        const prevCost = Number(existing.estimatedCost) || 0;
        const ts = nowStamp();

        db.products[idx] = {
          ...existing,
          name,
          description: sanitizeText(body.description, VALIDATION_LIMITS.productDescription),
          type,
          weightGrams: Math.max(1, Number(body.weightGrams) || 900),
          presentation:
            sanitizeText(body.presentation, VALIDATION_LIMITS.presentation) || 'Caja x 900g',
          suggestedPrice: newPrice,
          estimatedCost: newCost,
          minStock: Math.max(0, Number(body.minStock) || 0),
          maxStock: Math.max(0, Number(body.maxStock) || 0),
          imageUrl: sanitizeText(body.imageUrl, VALIDATION_LIMITS.imageUrl),
          volumePricing: cleanVolume,
          status: body.status === 'inactivo' ? 'inactivo' : 'activo',
          updatedAt: ts,
        };

        if (newPrice !== prevPrice || newCost !== prevCost) {
          db.priceHistory.push({
            id: makeId('phist'),
            ownerId: WORKSPACE_ID,
            productId: prodId,
            productName: name,
            previousPrice: prevPrice,
            newPrice,
            previousCost: prevCost,
            newCost,
            reason: sanitizeText(body.priceChangeReason || 'Actualización de catálogo', 250),
            changedBy: user.username,
            createdAt: ts,
          });
          markDirty('priceHistory');
        }

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'productos',
            action: 'Editar producto',
            description: `Producto actualizado: ${name}.`,
            referenceCode: prodId,
            userEmail: user.username,
          })
        );
        markDirty('products', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.post(
    '/erp/special-prices',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const body = req.body || {};
      const specialPrice = Math.max(0, Number(body.specialPrice) || 0);
      const productId = sanitizeText(body.productId, 128);
      const customerId = sanitizeText(body.customerId, 128);

      await withStoreLock((db, markDirty) => {
        const prod = db.products.find((p) => p.id === productId);
        const cust = db.customers.find((c) => c.id === customerId);
        const productName =
          sanitizeText(prod?.name || body.productName, VALIDATION_LIMITS.productName);
        const customerName =
          sanitizeText(cust?.fullName || body.customerName, VALIDATION_LIMITS.customerName);

        if (!productId || !customerId || !productName || !customerName) {
          throw new ApiRuleError('Seleccione un cliente y un producto válidos.', 400);
        }

        const spId = makeId('sp');
        const ts = nowStamp();
        db.specialPrices.push({
          id: spId,
          ownerId: WORKSPACE_ID,
          productId,
          productName,
          customerId,
          customerName,
          specialPrice,
          notes: sanitizeText(body.notes, 250),
          active: true,
          createdAt: ts,
          updatedAt: ts,
        });

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'productos',
            action: 'Precio especial cliente',
            description: `Precio especial (${specialPrice}) asignado a ${customerName} en ${productName}.`,
            referenceCode: spId,
            userEmail: user.username,
          })
        );
        markDirty('specialPrices', 'auditLogs');
      });

      res.status(201).json({ ok: true });
    })
  );

  router.patch(
    '/erp/special-prices/:id/toggle',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const spId = sanitizeText(req.params.id, 128);

      await withStoreLock((db, markDirty) => {
        const item = db.specialPrices.find((sp) => sp.id === spId);
        if (!item) {
          throw new ApiRuleError('Tarifa especial no encontrada.', 404);
        }
        const nextActive = !Boolean(item.active);
        item.active = nextActive;
        item.updatedAt = nowStamp();

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'productos',
            action: nextActive ? 'Activar tarifa especial' : 'Desactivar tarifa especial',
            description: `Tarifa especial para ${String(item.customerName)} en ${String(item.productName)} marcada como ${nextActive ? 'activa' : 'inactiva'}.`,
            referenceCode: spId,
            userEmail: user.username,
          })
        );
        markDirty('specialPrices', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.delete(
    '/erp/special-prices/:id',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const spId = sanitizeText(req.params.id, 128);

      await withStoreLock((db, markDirty) => {
        const item = db.specialPrices.find((sp) => sp.id === spId);
        if (!item) {
          throw new ApiRuleError('Tarifa especial no encontrada.', 404);
        }
        db.specialPrices = db.specialPrices.filter((sp) => sp.id !== spId);
        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'productos',
            action: 'Eliminar tarifa especial',
            description: `Tarifa especial (${Number(item.specialPrice) || 0}) eliminada para ${String(item.customerName)} en ${String(item.productName)}.`,
            referenceCode: spId,
            userEmail: user.username,
          })
        );
        markDirty('specialPrices', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  // ==========================================================================
  // PRODUCCIÓN E INGRESO ATÓMICO A INVENTARIO
  // ==========================================================================
  router.post(
    '/erp/productions',
    requireAuth,
    requireRole('administrador', 'produccion', 'panadero'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const body = req.body || {};
      const quantityProduced = Math.floor(Number(body.quantityProduced) || 0);
      if (quantityProduced <= 0) {
        throw new ApiRuleError('La cantidad producida debe ser mayor que cero.', 400);
      }

      const productId = sanitizeText(body.productId, 128);
      const breakdownSum =
        Math.max(0, Number(body.costBreakdown?.ingredients) || 0) +
        Math.max(0, Number(body.costBreakdown?.packaging) || 0) +
        Math.max(0, Number(body.costBreakdown?.labor) || 0) +
        Math.max(0, Number(body.costBreakdown?.other) || 0);

      const hasCostDataFlag = Boolean(body.hasCostData);
      const totalCost = hasCostDataFlag
        ? breakdownSum > 0
          ? breakdownSum
          : Math.max(0, Number(body.totalCostManual) || 0)
        : 0;
      const unitCost =
        hasCostDataFlag && quantityProduced > 0
          ? Number((totalCost / quantityProduced).toFixed(4))
          : 0;

      const prodId = await withStoreLock((db, markDirty) => {
        const product = db.products.find((p) => p.id === productId);
        if (!product) {
          throw new ApiRuleError('El producto seleccionado no existe.', 404);
        }

        const lotId = makeId('lot');
        const newProdId = makeId('prod_ord');
        const movId = makeId('mov');
        const ts = nowStamp();

        const productName = sanitizeText(product.name, VALIDATION_LIMITS.productName);
        const presentation =
          sanitizeText(product.presentation, VALIDATION_LIMITS.presentation) || 'Caja x 900g';
        const lotCode = sanitizeText(body.lotCode, VALIDATION_LIMITS.lotCode);
        const productionCode = sanitizeText(body.productionCode, 40);
        const productionDate = sanitizeText(body.productionDate, 20);
        const responsible =
          sanitizeText(body.responsible, VALIDATION_LIMITS.responsible) || 'Operador';
        const observations = sanitizeText(body.observations, VALIDATION_LIMITS.observations);
        const minStock = Number(product.minStock) || 0;

        db.lots.push({
          id: lotId,
          ownerId: WORKSPACE_ID,
          lotCode,
          productId: product.id,
          productName,
          variant: presentation,
          productionDate,
          physicalStock: quantityProduced,
          committedStock: 0,
          availableStock: quantityProduced,
          unitCost,
          location:
            sanitizeText(body.location || 'Almacén Principal', VALIDATION_LIMITS.location) ||
            'Almacén Principal',
          status: computeLotStatus(quantityProduced, quantityProduced, minStock),
          createdAt: ts,
          updatedAt: ts,
        });

        db.productions.push({
          id: newProdId,
          ownerId: WORKSPACE_ID,
          productionCode,
          producedAt: sanitizeText(body.producedAt, 40),
          productionDate,
          productId: product.id,
          productName,
          variant: presentation,
          quantityProduced,
          weightGrams: Math.max(
            1,
            Number(body.weightGrams) || Number(product.weightGrams) || 900
          ),
          lotId,
          lotCode,
          costBreakdown: {
            ingredients: Math.max(0, Number(body.costBreakdown?.ingredients) || 0),
            packaging: Math.max(0, Number(body.costBreakdown?.packaging) || 0),
            labor: Math.max(0, Number(body.costBreakdown?.labor) || 0),
            other:
              breakdownSum === 0 && totalCost > 0
                ? totalCost
                : Math.max(0, Number(body.costBreakdown?.other) || 0),
          },
          totalCost,
          unitCost,
          hasCostData: Boolean(hasCostDataFlag && totalCost > 0),
          responsible,
          observations,
          status: 'confirmada',
          createdAt: ts,
          updatedAt: ts,
        });

        db.inventoryMovements.push({
          id: movId,
          ownerId: WORKSPACE_ID,
          movementCode: formatMovCode(db.inventoryMovements.length, 1),
          movementDate: productionDate,
          productId: product.id,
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
          referenceId: newProdId,
          referenceCode: productionCode,
          responsibleUser: user.username,
          observations: sanitizeText(observations, 400),
          createdAt: ts,
        });

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'produccion',
            action: 'Registrar producción',
            description: `Producidos ${quantityProduced} uds de ${productName} (Lote ${lotCode}).`,
            referenceCode: productionCode,
            userEmail: user.username,
          })
        );

        markDirty('lots', 'productions', 'inventoryMovements', 'auditLogs');
        return newProdId;
      });

      res.status(201).json({ id: prodId });
    })
  );

  router.patch(
    '/erp/productions/:id',
    requireAuth,
    requireRole('administrador', 'produccion', 'panadero'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const prodId = sanitizeText(req.params.id, 128);
      const body = req.body || {};

      await withStoreLock((db, markDirty) => {
        const currentProd = db.productions.find((p) => p.id === prodId);
        if (!currentProd) {
          throw new ApiRuleError('Producción no encontrada.', 404);
        }
        if (currentProd.status === 'anulada') {
          throw new ApiRuleError('No se puede editar una producción anulada.', 400);
        }

        const breakdownSum =
          Math.max(0, Number(body.costBreakdown?.ingredients) || 0) +
          Math.max(0, Number(body.costBreakdown?.packaging) || 0) +
          Math.max(0, Number(body.costBreakdown?.labor) || 0) +
          Math.max(0, Number(body.costBreakdown?.other) || 0);
        const hasCostDataFlag = Boolean(body.hasCostData);
        const totalCost = hasCostDataFlag
          ? breakdownSum > 0
            ? breakdownSum
            : Math.max(0, Number(body.totalCostManual) || 0)
          : 0;
        const qty = Number(currentProd.quantityProduced) || 0;
        const unitCost =
          hasCostDataFlag && qty > 0 ? Number((totalCost / qty).toFixed(4)) : 0;
        const ts = nowStamp();

        currentProd.costBreakdown = {
          ingredients: Math.max(0, Number(body.costBreakdown?.ingredients) || 0),
          packaging: Math.max(0, Number(body.costBreakdown?.packaging) || 0),
          labor: Math.max(0, Number(body.costBreakdown?.labor) || 0),
          other:
            breakdownSum === 0 && totalCost > 0
              ? totalCost
              : Math.max(0, Number(body.costBreakdown?.other) || 0),
        };
        currentProd.totalCost = totalCost;
        currentProd.unitCost = unitCost;
        currentProd.hasCostData = Boolean(hasCostDataFlag && totalCost > 0);
        currentProd.responsible =
          sanitizeText(body.responsible, VALIDATION_LIMITS.responsible) || 'Operador';
        currentProd.observations = sanitizeText(
          body.observations,
          VALIDATION_LIMITS.observations
        );
        currentProd.updatedAt = ts;

        const lot = db.lots.find((l) => l.id === currentProd.lotId);
        if (lot && lot.status !== 'anulado') {
          lot.unitCost = unitCost;
          lot.updatedAt = ts;
          markDirty('lots');
        }

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'produccion',
            action: 'Actualizar costos/detalles de producción',
            description: `Actualizada producción ${String(currentProd.productionCode)}.`,
            referenceCode: String(currentProd.productionCode),
            userEmail: user.username,
          })
        );
        markDirty('productions', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.post(
    '/erp/productions/:id/annul',
    requireAuth,
    requireRole('administrador', 'produccion', 'panadero'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const prodId = sanitizeText(req.params.id, 128);
      const cleanReason = sanitizeText(req.body?.reason, VALIDATION_LIMITS.reason);
      const timezone = sanitizeText(req.body?.timezone, 64) || 'America/Lima';

      await withStoreLock((db, markDirty) => {
        const currentProd = db.productions.find((p) => p.id === prodId);
        if (!currentProd) {
          throw new ApiRuleError('Producción no encontrada.', 404);
        }
        if (currentProd.status === 'anulada') {
          throw new ApiRuleError('Esta producción ya se encuentra anulada.', 400);
        }

        const lot = db.lots.find((l) => l.id === currentProd.lotId);
        if (!lot) {
          throw new ApiRuleError('No se encontró el lote asociado a la producción.', 404);
        }

        const committed = Number(lot.committedStock) || 0;
        const physical = Number(lot.physicalStock) || 0;
        const producedQty = Number(currentProd.quantityProduced) || 0;

        if (committed > 0) {
          throw new ApiRuleError(
            `El lote ${String(lot.lotCode)} tiene ${committed} unidades comprometidas en reservas. Libere las reservas antes de anular.`,
            400
          );
        }
        if (physical < producedQty) {
          throw new ApiRuleError(
            `No es posible anular la producción porque parte del lote ${String(lot.lotCode)} ya fue vendida o ajustada (stock actual: ${physical} vs producido: ${producedQty}).`,
            400
          );
        }

        const ts = nowStamp();
        const nextPhysical = physical - producedQty;
        lot.physicalStock = nextPhysical;
        lot.availableStock = nextPhysical;
        lot.status = 'anulado';
        lot.updatedAt = ts;

        const prevObs = String(currentProd.observations ?? '');
        currentProd.status = 'anulada';
        currentProd.observations = sanitizeText(
          `${prevObs ? prevObs + ' | ' : ''}ANULADA: ${cleanReason}`,
          VALIDATION_LIMITS.observations
        );
        currentProd.updatedAt = ts;

        db.inventoryMovements.push({
          id: makeId('mov'),
          ownerId: WORKSPACE_ID,
          movementCode: formatMovCode(db.inventoryMovements.length, 1),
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
            `Anulación de producción ${String(currentProd.productionCode)}: ${cleanReason}`,
            250
          ),
          referenceType: 'produccion',
          referenceId: prodId,
          referenceCode: currentProd.productionCode,
          responsibleUser: user.username,
          observations: sanitizeText(cleanReason, 400),
          createdAt: ts,
        });

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'produccion',
            action: 'Anular producción',
            description: `Anulada producción ${String(currentProd.productionCode)} (-${producedQty} uds en lote ${String(currentProd.lotCode)}).`,
            referenceCode: String(currentProd.productionCode),
            userEmail: user.username,
          })
        );

        markDirty('lots', 'productions', 'inventoryMovements', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  // ==========================================================================
  // INVENTARIO Y AJUSTES MANUALES
  // ==========================================================================
  router.post(
    '/erp/lots/:id/adjust',
    requireAuth,
    requireRole('administrador', 'produccion', 'panadero'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const lotId = sanitizeText(req.params.id, 128);
      const body = req.body || {};
      const quantity = Math.floor(Number(body.quantity) || 0);
      const reason = sanitizeText(body.reason, VALIDATION_LIMITS.reason);
      const allowedTypes = new Set([
        'ajuste_positivo',
        'ajuste_negativo',
        'merma',
        'producto_danado',
        'devolucion',
      ]);
      const type = allowedTypes.has(body.type) ? String(body.type) : 'ajuste_positivo';

      if (quantity <= 0) {
        throw new ApiRuleError('La cantidad del ajuste debe ser mayor a cero.', 400);
      }
      if (!reason) {
        throw new ApiRuleError('Debe ingresar un motivo obligatorio para el ajuste.', 400);
      }

      await withStoreLock((db, markDirty) => {
        const lot = db.lots.find((l) => l.id === lotId);
        if (!lot) {
          throw new ApiRuleError('El lote seleccionado no existe.', 404);
        }
        if (lot.status === 'anulado') {
          throw new ApiRuleError('No se puede ajustar un lote anulado.', 400);
        }

        const prod = db.products.find((p) => p.id === lot.productId);
        const productMinStock = prod
          ? Number(prod.minStock) || 0
          : Number(body.productMinStock) || 0;

        const physical = Number(lot.physicalStock) || 0;
        const committed = Number(lot.committedStock) || 0;
        const isIncrease = type === 'ajuste_positivo' || type === 'devolucion';
        const nextPhysical = isIncrease ? physical + quantity : physical - quantity;

        if (nextPhysical < 0) {
          throw new ApiRuleError(
            `Stock negativo bloqueado: el lote ${String(lot.lotCode)} solo tiene ${physical} uds físicas.`,
            400
          );
        }
        if (committed > nextPhysical) {
          throw new ApiRuleError(
            `Operación bloqueada: el stock físico resultante (${nextPhysical}) sería inferior al stock comprometido en reservas (${committed}).`,
            400
          );
        }

        const ts = nowStamp();
        const nextAvailable = nextPhysical - committed;
        lot.physicalStock = nextPhysical;
        lot.availableStock = nextAvailable;
        lot.status = computeLotStatus(nextPhysical, nextAvailable, productMinStock);
        if (typeof body.location === 'string') {
          lot.location = sanitizeText(body.location, VALIDATION_LIMITS.location);
        }
        lot.updatedAt = ts;

        db.inventoryMovements.push({
          id: makeId('mov'),
          ownerId: WORKSPACE_ID,
          movementCode: formatMovCode(db.inventoryMovements.length, 1),
          movementDate: getTodayInTimezone(sanitizeText(body.timezone, 64) || 'America/Lima'),
          productId: lot.productId,
          productName: lot.productName,
          lotId,
          lotCode: lot.lotCode,
          type,
          quantity,
          stockBefore: physical,
          stockAfter: nextPhysical,
          committedBefore: committed,
          committedAfter: committed,
          reason,
          referenceType: 'ajuste',
          referenceId: lotId,
          referenceCode: lot.lotCode,
          responsibleUser: user.username,
          observations: sanitizeText(body.observations, 400),
          createdAt: ts,
        });

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'inventario',
            action: `Ajuste (${type})`,
            description: `Lote ${String(lot.lotCode)}: ${physical} -> ${nextPhysical} uds. Motivo: ${reason}.`,
            referenceCode: String(lot.lotCode),
            userEmail: user.username,
          })
        );
        markDirty('lots', 'inventoryMovements', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  // ==========================================================================
  // CLIENTES
  // ==========================================================================
  router.post(
    '/erp/customers',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const body = req.body || {};
      const fullName = sanitizeText(body.fullName, VALIDATION_LIMITS.customerName);
      if (!fullName) {
        throw new ApiRuleError('El nombre completo del cliente es obligatorio.', 400);
      }
      const whatsapp = sanitizeText(body.whatsapp, VALIDATION_LIMITS.phone);
      if (!whatsapp) {
        throw new ApiRuleError('El número de teléfono WhatsApp es obligatorio.', 400);
      }

      const custId = await withStoreLock((db, markDirty) => {
        const id = makeId('cli');
        const ts = nowStamp();
        const customerCode =
          sanitizeText(body.customerCode, 40) || `CLI-${Date.now().toString().slice(-4)}`;
        const regDateStr = sanitizeText(body.registeredDate, 20);

        db.customers.push({
          id,
          ownerId: WORKSPACE_ID,
          customerCode,
          fullName,
          dniCe: sanitizeText(body.dniCe, 30),
          phone: sanitizeText(body.phone || whatsapp, VALIDATION_LIMITS.phone),
          whatsapp,
          email: sanitizeText(body.email, VALIDATION_LIMITS.email),
          address: sanitizeText(body.address, VALIDATION_LIMITS.address),
          preferences: sanitizeText(body.preferences, VALIDATION_LIMITS.preferences),
          observations: sanitizeText(body.observations, VALIDATION_LIMITS.observations),
          status: 'activo',
          registeredDate: regDateStr.length === 10 ? regDateStr : getTodayInTimezone(),
          createdAt: ts,
          updatedAt: ts,
        });

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'clientes',
            action: 'Registrar cliente',
            description: `Cliente registrado: ${fullName} (${customerCode}).`,
            referenceCode: customerCode,
            userEmail: user.username,
          })
        );
        markDirty('customers', 'auditLogs');
        return id;
      });

      res.status(201).json({ id: custId });
    })
  );

  router.put(
    '/erp/customers/:id',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const custId = sanitizeText(req.params.id, 128);
      const body = req.body || {};
      const fullName = sanitizeText(body.fullName, VALIDATION_LIMITS.customerName);
      if (!fullName) {
        throw new ApiRuleError('El nombre completo del cliente es obligatorio.', 400);
      }

      await withStoreLock((db, markDirty) => {
        const customer = db.customers.find((c) => c.id === custId);
        if (!customer) {
          throw new ApiRuleError('Cliente no encontrado.', 404);
        }
        const ts = nowStamp();
        const whatsapp = sanitizeText(body.whatsapp, VALIDATION_LIMITS.phone);

        customer.fullName = fullName;
        customer.dniCe = sanitizeText(body.dniCe, 30);
        customer.phone = sanitizeText(body.phone || whatsapp, VALIDATION_LIMITS.phone);
        customer.whatsapp = whatsapp;
        customer.email = sanitizeText(body.email, VALIDATION_LIMITS.email);
        customer.address = sanitizeText(body.address, VALIDATION_LIMITS.address);
        customer.preferences = sanitizeText(body.preferences, VALIDATION_LIMITS.preferences);
        customer.observations = sanitizeText(
          body.observations,
          VALIDATION_LIMITS.observations
        );
        customer.status = body.status === 'inactivo' ? 'inactivo' : 'activo';
        customer.updatedAt = ts;

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'clientes',
            action: 'Actualizar cliente',
            description: `Datos actualizados de ${fullName}.`,
            referenceCode: String(customer.customerCode || custId),
            userEmail: user.username,
          })
        );
        markDirty('customers', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  // ==========================================================================
  // VENTAS DIRECTAS CON DESCUENTO ATÓMICO DE INVENTARIO
  // ==========================================================================
  router.post(
    '/erp/sales',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const body = req.body || {};
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        throw new ApiRuleError('Debe agregar al menos un producto a la venta.', 400);
      }

      const items = rawItems.slice(0, 25);
      const saleNumber = sanitizeText(body.saleNumber, 40);
      const saleDate = sanitizeText(body.saleDate, 20);
      const customerName =
        sanitizeText(body.customerName, VALIDATION_LIMITS.customerName) || 'Cliente Ocasional';

      const subtotal = items.reduce(
        (acc: number, it: { quantity?: unknown; unitPrice?: unknown }) =>
          acc + Number(it.quantity) * Number(it.unitPrice),
        0
      );
      const discountTotal = items.reduce(
        (acc: number, it: { discount?: unknown }) => acc + (Number(it.discount) || 0),
        0
      );
      const total = Math.max(0, subtotal - discountTotal);
      const paidAmount = Math.min(total, Math.max(0, Number(body.paidAmount) || 0));
      const pendingDebt = Math.max(0, Number((total - paidAmount).toFixed(2)));
      const paymentStatus =
        pendingDebt <= 0.009 ? 'pagado' : paidAmount > 0 ? 'parcial' : 'pendiente';
      const estimatedCostTotal = items.reduce(
        (acc: number, it: { quantity?: unknown; unitCost?: unknown }) =>
          acc + Number(it.quantity) * (Number(it.unitCost) || 0),
        0
      );
      const hasCompleteCost = items.every(
        (it: { unitCost?: unknown }) => Number(it.unitCost) > 0
      );

      const saleId = await withStoreLock((db, markDirty) => {
        const id = makeId('vta');
        const ts = nowStamp();
        const uniqueLotIds = Array.from(
          new Set<string>(items.map((it: { lotId?: unknown }) => String(it.lotId || '')))
        );
        const lotMap = new Map<string, StoreRecord>();

        for (const lotId of uniqueLotIds) {
          const lot = db.lots.find((l) => l.id === lotId);
          if (!lot) {
            throw new ApiRuleError('Uno de los lotes seleccionados ya no existe.', 404);
          }
          lotMap.set(lotId, lot);
        }

        const qtyByLot = new Map<string, number>();
        for (const item of items) {
          const qty = Math.floor(Number(item.quantity) || 0);
          if (qty <= 0) {
            throw new ApiRuleError('Las cantidades deben ser mayores a 0.', 400);
          }
          qtyByLot.set(item.lotId, (qtyByLot.get(item.lotId) ?? 0) + qty);
        }

        for (const [lotId, reqQty] of qtyByLot.entries()) {
          const lot = lotMap.get(lotId)!;
          if (lot.status === 'anulado') {
            throw new ApiRuleError(`El lote ${String(lot.lotCode)} está anulado.`, 400);
          }
          const avail = Number(lot.availableStock) || 0;
          if (reqQty > avail) {
            throw new ApiRuleError(
              `Stock disponible insuficiente en el lote ${String(lot.lotCode)} (${String(lot.productName)}). Disponible: ${avail}, solicitado: ${reqQty}.`,
              400
            );
          }
        }

        const prodMinMap = new Map<string, number>();
        for (const lot of lotMap.values()) {
          const pId = String(lot.productId);
          if (!prodMinMap.has(pId)) {
            const p = db.products.find((prod) => prod.id === pId);
            prodMinMap.set(pId, p ? Number(p.minStock) || 10 : 10);
          }
        }

        const runningStock = new Map<string, number>();
        for (const [lotId, lot] of lotMap.entries()) {
          runningStock.set(lotId, Number(lot.physicalStock) || 0);
        }

        const baseMovCount = db.inventoryMovements.length;
        items.forEach(
          (
            item: {
              lotId: string;
              quantity: number;
              productId: string;
              productName: string;
              lotCode: string;
            },
            idx: number
          ) => {
            const lotId = item.lotId;
            const qty = Math.floor(Number(item.quantity) || 0);
            const lot = lotMap.get(lotId)!;
            const stockBefore = runningStock.get(lotId)!;
            const stockAfter = stockBefore - qty;
            runningStock.set(lotId, stockAfter);

            db.inventoryMovements.push({
              id: makeId('mov'),
              ownerId: WORKSPACE_ID,
              movementCode: formatMovCode(baseMovCount, idx + 1),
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
              referenceId: id,
              referenceCode: saleNumber,
              responsibleUser: user.username,
              observations: sanitizeText(customerName, 400),
              createdAt: ts,
            });
          }
        );

        for (const [lotId, lot] of lotMap.entries()) {
          const nextPhysical = runningStock.get(lotId)!;
          const committed = Number(lot.committedStock) || 0;
          const nextAvailable = nextPhysical - committed;
          const minStock = prodMinMap.get(String(lot.productId)) ?? 10;
          lot.physicalStock = nextPhysical;
          lot.availableStock = nextAvailable;
          lot.status = computeLotStatus(nextPhysical, nextAvailable, minStock);
          lot.updatedAt = ts;
        }

        db.sales.push({
          id,
          ownerId: WORKSPACE_ID,
          saleNumber,
          saleDate,
          saleDateTime: sanitizeText(body.saleDateTime, 40) || new Date().toISOString(),
          customerId: sanitizeText(body.customerId, 128),
          customerName,
          isOccasional: Boolean(body.isOccasional),
          pickupOption: sanitizeText(body.pickupOption, VALIDATION_LIMITS.pickupOption),
          pickupNotes: sanitizeText(body.pickupNotes, VALIDATION_LIMITS.pickupNotes),
          isNationalShipping: Boolean(body.isNationalShipping),
          shippingDepartment: sanitizeText(body.shippingDepartment || '', 60),
          shippingProvince: sanitizeText(body.shippingProvince || '', 60),
          shippingDistrict: sanitizeText(body.shippingDistrict || '', 60),
          shippingAddress: sanitizeText(body.shippingAddress || '', VALIDATION_LIMITS.address),
          transportAgency: sanitizeText(body.transportAgency || '', 80),
          shippingTracking: sanitizeText(body.shippingTracking || '', 60),
          items,
          subtotal: Number(subtotal.toFixed(2)),
          discountTotal: Number(discountTotal.toFixed(2)),
          total: Number(total.toFixed(2)),
          estimatedCostTotal: Number(estimatedCostTotal.toFixed(2)),
          hasCompleteCost,
          paidAmount: Number(paidAmount.toFixed(2)),
          pendingDebt,
          paymentMethod: sanitizeText(body.paymentMethod, 40) || 'Efectivo',
          paymentStatus,
          status: 'confirmada',
          observations: sanitizeText(body.observations, VALIDATION_LIMITS.observations),
          createdAt: ts,
          updatedAt: ts,
        });

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'ventas',
            action: 'Registrar venta',
            description: `Venta ${saleNumber} por ${total.toFixed(2)} (${customerName}).`,
            referenceCode: saleNumber,
            userEmail: user.username,
          })
        );

        markDirty('lots', 'inventoryMovements', 'sales', 'auditLogs');
        return id;
      });

      res.status(201).json({ id: saleId });
    })
  );

  router.post(
    '/erp/sales/:id/payment',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const saleId = sanitizeText(req.params.id, 128);
      const numAmount = Number(req.body?.amount) || 0;
      if (numAmount <= 0) {
        throw new ApiRuleError('El monto del cobro debe ser mayor a cero.', 400);
      }
      const method = sanitizeText(req.body?.paymentMethod, 40) || 'Efectivo';
      const cleanNote = sanitizeText(req.body?.note, 200);

      await withStoreLock((db, markDirty) => {
        const current = db.sales.find((s) => s.id === saleId);
        if (!current) throw new ApiRuleError('Venta no encontrada.', 404);
        if (current.status === 'anulada') {
          throw new ApiRuleError('No se puede registrar pago en una venta anulada.', 400);
        }

        const total = Number(current.total) || 0;
        const paid = Number(current.paidAmount) || 0;
        const nextPaid = Math.min(total, Number((paid + numAmount).toFixed(2)));
        const nextPending = Math.max(0, Number((total - nextPaid).toFixed(2)));
        const nextStatus = nextPending <= 0.009 ? 'pagado' : 'parcial';
        const prevObs = String(current.observations ?? '');
        const ts = nowStamp();

        current.paidAmount = nextPaid;
        current.pendingDebt = nextPending;
        current.paymentStatus = nextStatus;
        current.paymentMethod = method;
        current.observations = sanitizeText(
          cleanNote
            ? `${prevObs ? prevObs + ' | ' : ''}Cobro (${method}): ${cleanNote}`
            : `${prevObs ? prevObs + ' | ' : ''}Cobro (${method})`,
          VALIDATION_LIMITS.observations
        );
        current.updatedAt = ts;

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'ventas',
            action: 'Cobro de deuda de venta',
            description: `Cobrado ${numAmount.toFixed(2)} en venta ${String(current.saleNumber)}. Saldo: ${nextPending.toFixed(2)}.`,
            referenceCode: String(current.saleNumber),
            userEmail: user.username,
          })
        );
        markDirty('sales', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.patch(
    '/erp/sales/:id/shipping',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const saleId = sanitizeText(req.params.id, 128);
      const cleanTracking = sanitizeText(req.body?.shippingTracking, 60);
      const cleanAgency = sanitizeText(req.body?.transportAgency, 80);

      await withStoreLock((db, markDirty) => {
        const current = db.sales.find((s) => s.id === saleId);
        if (!current) throw new ApiRuleError('Venta no encontrada.', 404);
        if (current.status === 'anulada') {
          throw new ApiRuleError('No se puede actualizar guía en una venta anulada.', 400);
        }

        const nextAgency = cleanAgency || String(current.transportAgency || '');
        current.isNationalShipping = true;
        current.shippingTracking = cleanTracking;
        current.transportAgency = nextAgency;
        current.updatedAt = nowStamp();

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'ventas',
            action: 'Actualizar guía de envío',
            description: `Guía de envío actualizada para venta ${String(current.saleNumber)} (Tracking: ${cleanTracking || '—'}, Agencia: ${nextAgency || '—'}).`,
            referenceCode: String(current.saleNumber),
            userEmail: user.username,
          })
        );
        markDirty('sales', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.patch(
    '/erp/sales/:id/customer',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const saleId = sanitizeText(req.params.id, 128);
      const requestedId = sanitizeText(req.body?.customerId, 128);
      const requestedName = sanitizeText(
        req.body?.customerName,
        VALIDATION_LIMITS.customerName
      );
      const isOccasional = Boolean(req.body?.isOccasional);

      await withStoreLock((db, markDirty) => {
        const current = db.sales.find((s) => s.id === saleId);
        if (!current) throw new ApiRuleError('Venta no encontrada.', 404);
        if (current.status === 'anulada') {
          throw new ApiRuleError('No se puede modificar el cliente de una venta anulada.', 400);
        }

        let nextCustomerId = '';
        let nextCustomerName = requestedName || 'Venta Rápida';
        let nextIsOccasional = true;

        if (!isOccasional && requestedId) {
          const cust = db.customers.find((c) => c.id === requestedId);
          if (!cust) throw new ApiRuleError('El cliente seleccionado no existe.', 404);
          nextCustomerId = cust.id;
          nextCustomerName =
            sanitizeText(cust.fullName, VALIDATION_LIMITS.customerName) || nextCustomerName;
          nextIsOccasional = false;
        }

        const prevName = String(current.customerName || 'Venta Rápida');
        current.customerId = nextCustomerId;
        current.customerName = nextCustomerName;
        current.isOccasional = nextIsOccasional;
        current.updatedAt = nowStamp();

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'ventas',
            action: 'Actualizar cliente de venta',
            description: `Cliente actualizado en venta ${String(current.saleNumber)}: "${prevName}" → "${nextCustomerName}".`,
            referenceCode: String(current.saleNumber),
            userEmail: user.username,
          })
        );
        markDirty('sales', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.post(
    '/erp/sales/:id/annul',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const saleId = sanitizeText(req.params.id, 128);
      const cleanReason = sanitizeText(req.body?.reason, VALIDATION_LIMITS.reason);
      const todayStr = getTodayInTimezone(
        sanitizeText(req.body?.timezone, 64) || 'America/Lima'
      );

      await withStoreLock((db, markDirty) => {
        const current = db.sales.find((s) => s.id === saleId);
        if (!current) throw new ApiRuleError('Venta no encontrada.', 404);
        if (current.status === 'anulada') {
          throw new ApiRuleError('La venta ya fue anulada.', 400);
        }

        const items = Array.isArray(current.items) ? current.items : [];
        const uniqueLotIds = Array.from(
          new Set<string>(items.map((it: { lotId?: unknown }) => String(it.lotId || '')))
        );
        const lotMap = new Map<string, StoreRecord>();

        for (const lotId of uniqueLotIds) {
          const lot = db.lots.find((l) => l.id === lotId);
          if (!lot) {
            throw new ApiRuleError('Falta un lote asociado para revertir la venta.', 404);
          }
          lotMap.set(lotId, lot);
        }

        const prodMinMap = new Map<string, number>();
        for (const lot of lotMap.values()) {
          const pId = String(lot.productId);
          if (!prodMinMap.has(pId)) {
            const p = db.products.find((prod) => prod.id === pId);
            prodMinMap.set(pId, p ? Number(p.minStock) || 10 : 10);
          }
        }

        const runningStock = new Map<string, number>();
        for (const [lotId, lot] of lotMap.entries()) {
          runningStock.set(lotId, Number(lot.physicalStock) || 0);
        }

        const ts = nowStamp();
        const baseMovCount = db.inventoryMovements.length;

        items.forEach(
          (
            item: {
              lotId: string;
              quantity: number;
              productId: string;
              productName: string;
              lotCode: string;
            },
            idx: number
          ) => {
            const lotId = item.lotId;
            const qty = Number(item.quantity) || 0;
            const lot = lotMap.get(lotId)!;
            const stockBefore = runningStock.get(lotId)!;
            const stockAfter = stockBefore + qty;
            runningStock.set(lotId, stockAfter);

            db.inventoryMovements.push({
              id: makeId('mov'),
              ownerId: WORKSPACE_ID,
              movementCode: formatMovCode(baseMovCount, idx + 1),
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
                `Reversión por anulación de venta ${String(current.saleNumber)}: ${cleanReason}`,
                250
              ),
              referenceType: 'venta',
              referenceId: saleId,
              referenceCode: current.saleNumber,
              responsibleUser: user.username,
              observations: sanitizeText(cleanReason, 400),
              createdAt: ts,
            });
          }
        );

        for (const [lotId, lot] of lotMap.entries()) {
          const nextPhysical = runningStock.get(lotId)!;
          const committed = Number(lot.committedStock) || 0;
          const nextAvailable = nextPhysical - committed;
          const minStock = prodMinMap.get(String(lot.productId)) ?? 10;
          lot.physicalStock = nextPhysical;
          lot.availableStock = nextAvailable;
          lot.status = computeLotStatus(nextPhysical, nextAvailable, minStock);
          lot.updatedAt = ts;
        }

        const prevObs = String(current.observations ?? '');
        current.status = 'anulada';
        current.observations = sanitizeText(
          `${prevObs ? prevObs + ' | ' : ''}ANULADA: ${cleanReason}`,
          VALIDATION_LIMITS.observations
        );
        current.updatedAt = ts;

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'ventas',
            action: 'Anular venta',
            description: `Venta ${String(current.saleNumber)} anulada y stock revertido. Motivo: ${cleanReason}.`,
            referenceCode: String(current.saleNumber),
            userEmail: user.username,
          })
        );
        markDirty('lots', 'inventoryMovements', 'sales', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  // ==========================================================================
  // RESERVAS Y PEDIDOS ANTICIPADOS
  // ==========================================================================
  router.post(
    '/erp/reservations',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const body = req.body || {};
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        throw new ApiRuleError('Debe agregar al menos un producto a la reserva.', 400);
      }

      const confirmImmediately = Boolean(body.confirmImmediately);
      const normalizedItems = rawItems.slice(0, 25).map(
        (it: {
          productId?: unknown;
          productName?: unknown;
          variant?: unknown;
          lotId?: unknown;
          lotCode?: unknown;
          quantity?: unknown;
          deliveredQuantity?: unknown;
          agreedUnitPrice?: unknown;
          unitCost?: unknown;
          subtotal?: unknown;
        }) => {
          const cleanLotId = sanitizeText(it.lotId || '', 128);
          return {
            ...it,
            lotId: cleanLotId,
            lotCode: sanitizeText(it.lotCode || '', 64) || 'Por asignar',
            lotCommitted: Boolean(confirmImmediately && cleanLotId),
          };
        }
      );

      const total = Number(
        normalizedItems
          .reduce(
            (acc: number, it: { quantity?: unknown; agreedUnitPrice?: unknown }) =>
              acc + Number(it.quantity) * Number(it.agreedUnitPrice),
            0
          )
          .toFixed(2)
      );
      const advancePaid = Math.min(total, Math.max(0, Number(body.advancePaid) || 0));
      const balancePending = Math.max(0, Number((total - advancePaid).toFixed(2)));
      const paymentStatus =
        balancePending <= 0.009 ? 'pagada' : advancePaid > 0 ? 'parcial' : 'pendiente';
      const deliveryStatus = confirmImmediately ? 'confirmada' : 'pendiente';
      const paymentMethod = sanitizeText(body.paymentMethod, 40) || 'Efectivo';
      const createdDate = sanitizeText(body.createdDate, 20);
      const reservationNumber = sanitizeText(body.reservationNumber, 40);
      const customerId = sanitizeText(body.customerId, 128);

      const payments =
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

      const lotItems = normalizedItems.filter((it: { lotId: string }) => Boolean(it.lotId));

      const resId = await withStoreLock((db, markDirty) => {
        const customer = db.customers.find((c) => c.id === customerId);
        if (!customer) {
          throw new ApiRuleError('El cliente seleccionado no existe.', 404);
        }

        const ts = nowStamp();
        const lotMap = new Map<string, StoreRecord>();
        const prodMinMap = new Map<string, number>();

        if (confirmImmediately && lotItems.length > 0) {
          const uniqueLotIds = Array.from(
            new Set<string>(lotItems.map((it: { lotId: string }) => String(it.lotId)))
          );
          for (const lotId of uniqueLotIds) {
            const l = db.lots.find((lot) => lot.id === lotId);
            if (!l) {
              throw new ApiRuleError('Uno de los lotes seleccionados no existe.', 404);
            }
            lotMap.set(lotId, l);
            const pId = String(l.productId);
            if (!prodMinMap.has(pId)) {
              const p = db.products.find((prod) => prod.id === pId);
              prodMinMap.set(pId, p ? Number(p.minStock) || 10 : 10);
            }
          }

          const qtyByLot = new Map<string, number>();
          for (const it of lotItems) {
            qtyByLot.set(it.lotId, (qtyByLot.get(it.lotId) ?? 0) + (Number(it.quantity) || 0));
          }

          for (const [lotId, qty] of qtyByLot.entries()) {
            const lot = lotMap.get(lotId)!;
            if (lot.status === 'anulado') {
              throw new ApiRuleError(`El lote ${String(lot.lotCode)} está anulado.`, 400);
            }
            const avail = Number(lot.availableStock) || 0;
            if (qty > avail) {
              throw new ApiRuleError(
                `Stock disponible insuficiente en lote ${String(lot.lotCode)} para comprometer la reserva (Disponible: ${avail}, requerido: ${qty}).`,
                400
              );
            }
          }

          for (const [lotId, qty] of qtyByLot.entries()) {
            const lot = lotMap.get(lotId)!;
            const nextCommitted = (Number(lot.committedStock) || 0) + qty;
            const physical = Number(lot.physicalStock) || 0;
            const nextAvailable = physical - nextCommitted;
            const minStock = prodMinMap.get(String(lot.productId)) ?? 10;
            lot.committedStock = nextCommitted;
            lot.availableStock = nextAvailable;
            lot.status = computeLotStatus(physical, nextAvailable, minStock);
            lot.updatedAt = ts;
          }
          markDirty('lots');
        }

        const newResId = makeId('res');
        const customerFullName = sanitizeText(
          customer.fullName,
          VALIDATION_LIMITS.customerName
        );
        db.reservations.push({
          id: newResId,
          ownerId: WORKSPACE_ID,
          reservationNumber,
          createdDate,
          customerId,
          customerName: customerFullName,
          customerPhone: sanitizeText(customer.phone || customer.whatsapp, 30),
          pickupOption: sanitizeText(body.pickupOption, VALIDATION_LIMITS.pickupOption),
          pickupNotes: sanitizeText(body.pickupNotes, VALIDATION_LIMITS.pickupNotes),
          isNationalShipping: Boolean(body.isNationalShipping),
          shippingDepartment: sanitizeText(body.shippingDepartment || '', 60),
          shippingProvince: sanitizeText(body.shippingProvince || '', 60),
          shippingDistrict: sanitizeText(body.shippingDistrict || '', 60),
          shippingAddress: sanitizeText(body.shippingAddress || '', VALIDATION_LIMITS.address),
          transportAgency: sanitizeText(body.transportAgency || '', 80),
          shippingTracking: sanitizeText(body.shippingTracking || '', 60),
          items: normalizedItems,
          total,
          advancePaid,
          balancePending,
          expectedDeliveryDate: sanitizeText(body.expectedDeliveryDate, 20),
          expectedDeliveryTime: sanitizeText(body.expectedDeliveryTime, 10),
          actualDeliveryDate: '',
          paymentMethod,
          paymentStatus,
          deliveryStatus,
          stockCommitted: Boolean(confirmImmediately && lotItems.length > 0),
          payments,
          observations: sanitizeText(body.observations, VALIDATION_LIMITS.observations),
          createdAt: ts,
          updatedAt: ts,
        });

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'reservas',
            action: confirmImmediately ? 'Crear y confirmar reserva' : 'Crear reserva pendiente',
            description: `Reserva ${reservationNumber} de ${customerFullName} por ${total.toFixed(2)}.`,
            referenceCode: reservationNumber,
            userEmail: user.username,
          })
        );
        markDirty('reservations', 'auditLogs');
        return newResId;
      });

      res.status(201).json({ id: resId });
    })
  );

  router.post(
    '/erp/reservations/:id/confirm',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const resId = sanitizeText(req.params.id, 128);

      await withStoreLock((db, markDirty) => {
        const current = db.reservations.find((r) => r.id === resId);
        if (!current) throw new ApiRuleError('Reserva no encontrada.', 404);
        if (current.stockCommitted) {
          throw new ApiRuleError('El stock de esta reserva ya se encuentra comprometido.', 400);
        }
        if (current.deliveryStatus === 'cancelada' || current.deliveryStatus === 'entregada') {
          throw new ApiRuleError('La reserva ya está cerrada.', 400);
        }

        const items = Array.isArray(current.items) ? current.items : [];
        const lotItems = items.filter((it: { lotId?: unknown }) =>
          Boolean(typeof it.lotId === 'string' && it.lotId.trim())
        );
        const uniqueLotIds = Array.from(
          new Set<string>(lotItems.map((it: { lotId: string }) => String(it.lotId)))
        );
        const lotMap = new Map<string, StoreRecord>();
        const prodMinMap = new Map<string, number>();

        for (const lotId of uniqueLotIds) {
          const lot = db.lots.find((l) => l.id === lotId);
          if (!lot) throw new ApiRuleError('Falta un lote asociado a la reserva.', 404);
          lotMap.set(lotId, lot);
          const pId = String(lot.productId);
          if (!prodMinMap.has(pId)) {
            const p = db.products.find((prod) => prod.id === pId);
            prodMinMap.set(pId, p ? Number(p.minStock) || 10 : 10);
          }
        }

        const qtyByLot = new Map<string, number>();
        for (const it of lotItems) {
          const rem = Math.max(
            0,
            (Number(it.quantity) || 0) - (Number(it.deliveredQuantity) || 0)
          );
          qtyByLot.set(it.lotId, (qtyByLot.get(it.lotId) ?? 0) + rem);
        }

        for (const [lotId, qty] of qtyByLot.entries()) {
          const lot = lotMap.get(lotId)!;
          const avail = Number(lot.availableStock) || 0;
          if (qty > avail) {
            throw new ApiRuleError(
              `Stock disponible insuficiente en lote ${String(lot.lotCode)} (Disponible: ${avail}, requerido: ${qty}).`,
              400
            );
          }
        }

        const ts = nowStamp();
        for (const [lotId, qty] of qtyByLot.entries()) {
          const lot = lotMap.get(lotId)!;
          const nextCommitted = (Number(lot.committedStock) || 0) + qty;
          const physical = Number(lot.physicalStock) || 0;
          const nextAvailable = physical - nextCommitted;
          const minStock = prodMinMap.get(String(lot.productId)) ?? 10;
          lot.committedStock = nextCommitted;
          lot.availableStock = nextAvailable;
          lot.status = computeLotStatus(physical, nextAvailable, minStock);
          lot.updatedAt = ts;
        }
        if (uniqueLotIds.length > 0) {
          markDirty('lots');
        }

        current.deliveryStatus = 'confirmada';
        current.stockCommitted = uniqueLotIds.length > 0;
        current.items = items.map((it: { lotId?: unknown }) => ({
          ...it,
          lotCommitted: Boolean(typeof it.lotId === 'string' && it.lotId.trim()),
        }));
        current.updatedAt = ts;

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'reservas',
            action: 'Confirmar reserva',
            description:
              uniqueLotIds.length > 0
                ? `Reserva ${String(current.reservationNumber)} confirmada y stock comprometido.`
                : `Reserva ${String(current.reservationNumber)} confirmada (lote se asignará al entregar).`,
            referenceCode: String(current.reservationNumber),
            userEmail: user.username,
          })
        );
        markDirty('reservations', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.post(
    '/erp/reservations/:id/ready',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const resId = sanitizeText(req.params.id, 128);

      await withStoreLock((db, markDirty) => {
        const current = db.reservations.find((r) => r.id === resId);
        if (!current) throw new ApiRuleError('Reserva no encontrada.', 404);
        if (current.deliveryStatus === 'pendiente' && !current.stockCommitted) {
          throw new ApiRuleError(
            'Confirme la reserva primero antes de marcarla como lista.',
            400
          );
        }

        current.deliveryStatus = 'lista';
        current.updatedAt = nowStamp();
        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'reservas',
            action: 'Reserva lista para entrega',
            description: `Reserva ${String(current.reservationNumber)} marcada lista para entrega.`,
            referenceCode: String(current.reservationNumber),
            userEmail: user.username,
          })
        );
        markDirty('reservations', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.patch(
    '/erp/reservations/:id/status',
    requireAuth,
    requireRole('administrador'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const resId = sanitizeText(req.params.id, 128);
      const allowedStatuses = new Set([
        'pendiente',
        'confirmada',
        'lista',
        'entrega_parcial',
        'entregada',
        'cancelada',
      ]);
      const rawStatus = sanitizeText(req.body?.deliveryStatus, 32);
      if (!allowedStatuses.has(rawStatus)) {
        throw new ApiRuleError('Estado de reserva no válido.', 400);
      }
      const nextStatus = rawStatus as
        | 'pendiente'
        | 'confirmada'
        | 'lista'
        | 'entrega_parcial'
        | 'entregada'
        | 'cancelada';
      const cleanReason = sanitizeText(req.body?.reason, VALIDATION_LIMITS.reason);
      const timezone = sanitizeText(req.body?.timezone, 64) || 'America/Lima';

      await withStoreLock((db, markDirty) => {
        const current = db.reservations.find((r) => r.id === resId);
        if (!current) throw new ApiRuleError('Reserva no encontrada.', 404);
        const prevStatus = String(current.deliveryStatus || 'pendiente');
        if (prevStatus === nextStatus) {
          throw new ApiRuleError('La reserva ya se encuentra en ese estado.', 400);
        }

        const ts = nowStamp();
        const items = Array.isArray(current.items) ? current.items : [];

        const releaseCommittedStock = () => {
          if (!current.stockCommitted) return;
          const releaseByLot = new Map<string, number>();
          for (const it of items) {
            const rem = Math.max(
              0,
              (Number(it.quantity) || 0) - (Number(it.deliveredQuantity) || 0)
            );
            if (it.lotId && it.lotCommitted !== false && rem > 0) {
              releaseByLot.set(it.lotId, (releaseByLot.get(it.lotId) ?? 0) + rem);
            }
          }
          for (const [lotId, relQty] of releaseByLot.entries()) {
            const lot = db.lots.find((l) => l.id === lotId);
            if (!lot) continue;
            const prod = db.products.find((p) => p.id === lot.productId);
            const minStock = prod ? Number(prod.minStock) || 10 : 10;
            const nextCommitted = Math.max(0, (Number(lot.committedStock) || 0) - relQty);
            const physical = Number(lot.physicalStock) || 0;
            const nextAvailable = physical - nextCommitted;
            lot.committedStock = nextCommitted;
            lot.availableStock = nextAvailable;
            lot.status = computeLotStatus(physical, nextAvailable, minStock);
            lot.updatedAt = ts;
          }
          current.stockCommitted = false;
          current.items = items.map((it: Record<string, unknown>) => ({
            ...it,
            lotCommitted: false,
          }));
          markDirty('lots');
        };

        if (nextStatus === 'pendiente' || nextStatus === 'cancelada') {
          releaseCommittedStock();
        } else if (nextStatus === 'confirmada' || nextStatus === 'lista') {
          if (!current.stockCommitted) {
            const lotItems = items.filter((it: { lotId?: unknown; quantity?: unknown; deliveredQuantity?: unknown }) => {
              const rem = Math.max(
                0,
                (Number(it.quantity) || 0) - (Number(it.deliveredQuantity) || 0)
              );
              return typeof it.lotId === 'string' && it.lotId.trim() !== '' && rem > 0;
            });
            const uniqueLotIds = Array.from(
              new Set<string>(lotItems.map((it: { lotId: string }) => String(it.lotId)))
            );
            const lotMap = new Map<string, StoreRecord>();
            const prodMinMap = new Map<string, number>();

            for (const lotId of uniqueLotIds) {
              const lot = db.lots.find((l) => l.id === lotId);
              if (!lot) throw new ApiRuleError('Falta un lote asociado a la reserva.', 404);
              if (lot.status === 'anulado') {
                throw new ApiRuleError(`El lote ${String(lot.lotCode)} está anulado.`, 400);
              }
              lotMap.set(lotId, lot);
              const pId = String(lot.productId);
              if (!prodMinMap.has(pId)) {
                const p = db.products.find((prod) => prod.id === pId);
                prodMinMap.set(pId, p ? Number(p.minStock) || 10 : 10);
              }
            }

            const qtyByLot = new Map<string, number>();
            for (const it of lotItems) {
              const rem = Math.max(
                0,
                (Number(it.quantity) || 0) - (Number(it.deliveredQuantity) || 0)
              );
              qtyByLot.set(it.lotId, (qtyByLot.get(it.lotId) ?? 0) + rem);
            }
            for (const [lotId, qty] of qtyByLot.entries()) {
              const lot = lotMap.get(lotId)!;
              const avail = Number(lot.availableStock) || 0;
              if (qty > avail) {
                throw new ApiRuleError(
                  `Stock disponible insuficiente en lote ${String(lot.lotCode)} (Disponible: ${avail}, requerido: ${qty}).`,
                  400
                );
              }
            }
            for (const [lotId, qty] of qtyByLot.entries()) {
              const lot = lotMap.get(lotId)!;
              const nextCommitted = (Number(lot.committedStock) || 0) + qty;
              const physical = Number(lot.physicalStock) || 0;
              const nextAvailable = physical - nextCommitted;
              const minStock = prodMinMap.get(String(lot.productId)) ?? 10;
              lot.committedStock = nextCommitted;
              lot.availableStock = nextAvailable;
              lot.status = computeLotStatus(physical, nextAvailable, minStock);
              lot.updatedAt = ts;
            }
            if (uniqueLotIds.length > 0) {
              current.stockCommitted = true;
              current.items = items.map((it: { lotId?: unknown }) => ({
                ...it,
                lotCommitted: Boolean(typeof it.lotId === 'string' && it.lotId.trim()),
              }));
              markDirty('lots');
            }
          }
        } else if (nextStatus === 'entregada') {
          const pendingItems = items.filter(
            (it: { quantity?: unknown; deliveredQuantity?: unknown }) =>
              (Number(it.quantity) || 0) - (Number(it.deliveredQuantity) || 0) > 0
          );
          if (pendingItems.length > 0) {
            const missingLot = pendingItems.find(
              (it: { lotId?: unknown }) => typeof it.lotId !== 'string' || !it.lotId.trim()
            );
            if (missingLot) {
              throw new ApiRuleError(
                'Hay productos sin lote asignado. Usa el botón "Registrar entrega" para asignar el lote y descontar el inventario.',
                400
              );
            }

            const uniqueLotIds = Array.from(
              new Set<string>(pendingItems.map((it: { lotId: string }) => String(it.lotId)))
            );
            const lotMap = new Map<string, StoreRecord>();
            const prodMinMap = new Map<string, number>();
            for (const lotId of uniqueLotIds) {
              const lot = db.lots.find((l) => l.id === lotId);
              if (!lot) throw new ApiRuleError('Uno de los lotes asignados ya no existe.', 404);
              if (lot.status === 'anulado') {
                throw new ApiRuleError(`El lote ${String(lot.lotCode)} está anulado.`, 400);
              }
              lotMap.set(lotId, lot);
              const pId = String(lot.productId);
              if (!prodMinMap.has(pId)) {
                const p = db.products.find((prod) => prod.id === pId);
                prodMinMap.set(pId, p ? Number(p.minStock) || 10 : 10);
              }
            }

            const runningPhysical = new Map<string, number>();
            const runningCommitted = new Map<string, number>();
            for (const [lotId, lot] of lotMap.entries()) {
              runningPhysical.set(lotId, Number(lot.physicalStock) || 0);
              runningCommitted.set(lotId, Number(lot.committedStock) || 0);
            }

            const stockCommitted = Boolean(current.stockCommitted);
            const todayStr = getTodayInTimezone(timezone);
            const baseMovCount = db.inventoryMovements.length;
            let movOffset = 0;

            for (const item of items) {
              const deliverNow = Math.max(
                0,
                (Number(item.quantity) || 0) - (Number(item.deliveredQuantity) || 0)
              );
              if (deliverNow === 0) continue;
              const lotId = String(item.lotId);
              const chosenLot = lotMap.get(lotId)!;
              const physBefore = runningPhysical.get(lotId)!;
              const commBefore = runningCommitted.get(lotId)!;
              const wasCommittedOnThisLot = stockCommitted && item.lotCommitted !== false;

              if (deliverNow > physBefore) {
                throw new ApiRuleError(
                  `Stock físico insuficiente en lote ${String(chosenLot.lotCode)} (${physBefore} disponibles).`,
                  400
                );
              }
              if (!wasCommittedOnThisLot && deliverNow > physBefore - commBefore) {
                throw new ApiRuleError(
                  `Stock disponible insuficiente en lote ${String(chosenLot.lotCode)} (Disponible: ${physBefore - commBefore}, requerido: ${deliverNow}).`,
                  400
                );
              }

              const physAfter = physBefore - deliverNow;
              const commAfter = wasCommittedOnThisLot
                ? Math.max(0, commBefore - deliverNow)
                : commBefore;
              runningPhysical.set(lotId, physAfter);
              runningCommitted.set(lotId, commAfter);
              movOffset += 1;

              db.inventoryMovements.push({
                id: makeId('mov'),
                ownerId: WORKSPACE_ID,
                movementCode: formatMovCode(baseMovCount, movOffset),
                movementDate: todayStr,
                productId: item.productId,
                productName: item.productName,
                lotId,
                lotCode: String(chosenLot.lotCode),
                type: 'salida_reserva',
                quantity: deliverNow,
                stockBefore: physBefore,
                stockAfter: physAfter,
                committedBefore: commBefore,
                committedAfter: commAfter,
                reason: sanitizeText(
                  `Entrega por cambio de estado de reserva ${String(current.reservationNumber)}`,
                  250
                ),
                referenceType: 'reserva',
                referenceId: resId,
                referenceCode: current.reservationNumber,
                responsibleUser: user.username,
                observations: sanitizeText(current.customerName, 400),
                createdAt: ts,
              });
            }

            for (const [lotId, lot] of lotMap.entries()) {
              const nextPhysical = runningPhysical.get(lotId)!;
              const nextCommitted = runningCommitted.get(lotId)!;
              const nextAvailable = nextPhysical - nextCommitted;
              const minStock = prodMinMap.get(String(lot.productId)) ?? 10;
              lot.physicalStock = nextPhysical;
              lot.committedStock = nextCommitted;
              lot.availableStock = nextAvailable;
              lot.status = computeLotStatus(nextPhysical, nextAvailable, minStock);
              lot.updatedAt = ts;
            }

            current.items = items.map((it: { quantity?: unknown; lotCommitted?: unknown }) => ({
              ...it,
              deliveredQuantity: Number(it.quantity) || 0,
              lotCommitted: false,
            }));
            current.stockCommitted = false;
            current.actualDeliveryDate = todayStr;
            markDirty('lots', 'inventoryMovements');
          }
        }

        current.deliveryStatus = nextStatus;
        current.updatedAt = ts;

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'reservas',
            action: 'Modificar estado de reserva',
            description: `Estado de reserva ${String(current.reservationNumber)} cambiado de "${prevStatus}" a "${nextStatus}"${cleanReason ? `. Motivo: ${cleanReason}` : ''}.`,
            referenceCode: String(current.reservationNumber),
            userEmail: user.username,
          })
        );
        markDirty('reservations', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.post(
    '/erp/reservations/:id/payment',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const resId = sanitizeText(req.params.id, 128);
      const numAmount = Number(req.body?.amount) || 0;
      if (numAmount <= 0) {
        throw new ApiRuleError('El monto del pago debe ser mayor a cero.', 400);
      }
      const cleanMethod = sanitizeText(req.body?.method, 40) || 'Efectivo';
      const cleanDate = sanitizeText(req.body?.date, 20);
      const cleanNote = sanitizeText(req.body?.note || 'Abono de reserva', 120);

      await withStoreLock((db, markDirty) => {
        const current = db.reservations.find((r) => r.id === resId);
        if (!current) throw new ApiRuleError('Reserva no encontrada.', 404);
        if (current.deliveryStatus === 'cancelada') {
          throw new ApiRuleError('No se puede registrar pago en una reserva cancelada.', 400);
        }

        const total = Number(current.total) || 0;
        const advancePaid = Number(current.advancePaid) || 0;
        const nextAdvance = Math.min(total, Number((advancePaid + numAmount).toFixed(2)));
        const nextBalance = Math.max(0, Number((total - nextAdvance).toFixed(2)));
        const nextPayStatus =
          nextBalance <= 0.009 ? 'pagada' : nextAdvance > 0 ? 'parcial' : 'pendiente';
        const prevPayments = Array.isArray(current.payments) ? current.payments : [];

        current.advancePaid = nextAdvance;
        current.balancePending = nextBalance;
        current.paymentStatus = nextPayStatus;
        current.paymentMethod = cleanMethod;
        current.payments = [
          ...prevPayments,
          {
            id: makeId('pay'),
            date: cleanDate,
            amount: Number(numAmount.toFixed(2)),
            method: cleanMethod,
            note: cleanNote,
          },
        ].slice(0, 30);
        current.updatedAt = nowStamp();

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'reservas',
            action: 'Registrar pago de reserva',
            description: `Abono de ${numAmount.toFixed(2)} en reserva ${String(current.reservationNumber)}. Saldo: ${nextBalance.toFixed(2)}.`,
            referenceCode: String(current.reservationNumber),
            userEmail: user.username,
          })
        );
        markDirty('reservations', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.patch(
    '/erp/reservations/:id/shipping',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const resId = sanitizeText(req.params.id, 128);
      const cleanTracking = sanitizeText(req.body?.shippingTracking, 60);
      const cleanAgency = sanitizeText(req.body?.transportAgency, 80);

      await withStoreLock((db, markDirty) => {
        const current = db.reservations.find((r) => r.id === resId);
        if (!current) throw new ApiRuleError('Reserva no encontrada.', 404);
        if (current.deliveryStatus === 'cancelada') {
          throw new ApiRuleError('No se puede actualizar guía en una reserva cancelada.', 400);
        }

        const nextAgency = cleanAgency || String(current.transportAgency || '');
        current.isNationalShipping = true;
        current.shippingTracking = cleanTracking;
        current.transportAgency = nextAgency;
        current.updatedAt = nowStamp();

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'reservas',
            action: 'Actualizar guía de envío de reserva',
            description: `Guía de envío actualizada para reserva ${String(current.reservationNumber)} (Tracking: ${cleanTracking || '—'}, Agencia: ${nextAgency || '—'}).`,
            referenceCode: String(current.reservationNumber),
            userEmail: user.username,
          })
        );
        markDirty('reservations', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.post(
    '/erp/reservations/:id/deliver',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const resId = sanitizeText(req.params.id, 128);
      const body = req.body || {};
      const cleanQtys: number[] = (
        Array.isArray(body.deliverQuantitiesByIndex) ? body.deliverQuantitiesByIndex : []
      ).map((n: unknown) => Math.max(0, Math.floor(Number(n) || 0)));
      const cleanLots: string[] = (
        Array.isArray(body.deliverLotIdsByIndex) ? body.deliverLotIdsByIndex : []
      ).map((s: unknown) => sanitizeText(s, 128));
      const addPay = Math.max(0, Number(body.additionalPayment) || 0);
      const cleanMethod = sanitizeText(body.paymentMethod, 40);
      const cleanDate = sanitizeText(body.deliveryDate, 20);
      const totalToDeliver = cleanQtys.reduce((a, b) => a + b, 0);

      if (totalToDeliver <= 0) {
        throw new ApiRuleError('Debe indicar al menos una unidad para entregar.', 400);
      }

      await withStoreLock((db, markDirty) => {
        const current = db.reservations.find((r) => r.id === resId);
        if (!current) throw new ApiRuleError('Reserva no encontrada.', 404);
        if (current.deliveryStatus === 'cancelada' || current.deliveryStatus === 'entregada') {
          throw new ApiRuleError('Esta reserva no admite nuevas entregas.', 400);
        }

        const items = Array.isArray(current.items) ? current.items : [];
        const resolvedLotIds: string[] = items.map(
          (item: { lotId?: unknown; productName?: unknown }, idx: number) => {
            const deliverNow = cleanQtys[idx] ?? 0;
            const fallback = sanitizeText(item.lotId, 128);
            const chosen = cleanLots[idx] || fallback;
            if (deliverNow > 0 && !chosen) {
              throw new ApiRuleError(
                `Seleccione un lote con stock disponible para entregar ${String(item.productName)}.`,
                400
              );
            }
            return chosen;
          }
        );

        const uniqueLotIds = Array.from(new Set(resolvedLotIds.filter(Boolean)));
        const lotMap = new Map<string, StoreRecord>();
        const prodMinMap = new Map<string, number>();

        for (const lotId of uniqueLotIds) {
          const lot = db.lots.find((l) => l.id === lotId);
          if (!lot) throw new ApiRuleError('Uno de los lotes seleccionados ya no existe.', 404);
          if (lot.status === 'anulado') {
            throw new ApiRuleError(`El lote ${String(lot.lotCode)} está anulado.`, 400);
          }
          lotMap.set(lotId, lot);
          const pId = String(lot.productId);
          if (!prodMinMap.has(pId)) {
            const p = db.products.find((prod) => prod.id === pId);
            prodMinMap.set(pId, p ? Number(p.minStock) || 10 : 10);
          }
        }

        const runningPhysical = new Map<string, number>();
        const runningCommitted = new Map<string, number>();
        for (const [lotId, lot] of lotMap.entries()) {
          runningPhysical.set(lotId, Number(lot.physicalStock) || 0);
          runningCommitted.set(lotId, Number(lot.committedStock) || 0);
        }

        const stockCommitted = Boolean(current.stockCommitted);
        const updatedItems = items.map(
          (
            item: {
              productId: string;
              productName: string;
              lotId?: string;
              lotCode?: string;
              lotCommitted?: boolean;
              quantity: number;
              deliveredQuantity: number;
              unitCost?: number;
            },
            idx: number
          ) => {
            const deliverNow = cleanQtys[idx] ?? 0;
            const remaining = (Number(item.quantity) || 0) - (Number(item.deliveredQuantity) || 0);
            if (deliverNow > remaining) {
              throw new ApiRuleError(
                `No puede entregar más de lo pendiente (${remaining}) en ${item.productName}.`,
                400
              );
            }
            if (deliverNow === 0) return item;
            const chosenLotId = resolvedLotIds[idx];
            const chosenLot = lotMap.get(chosenLotId)!;
            if (String(chosenLot.productId) !== item.productId) {
              throw new ApiRuleError(
                `El lote ${String(chosenLot.lotCode)} no corresponde al producto ${item.productName}.`,
                400
              );
            }
            const prevUnitCost = Number(item.unitCost) || 0;
            const lotUnitCost = Number(chosenLot.unitCost) || 0;
            const wasItemCommitted =
              stockCommitted && item.lotCommitted !== false && String(item.lotId || '') === chosenLotId;
            return {
              ...item,
              lotId: chosenLotId,
              lotCode: String(chosenLot.lotCode),
              lotCommitted: wasItemCommitted,
              unitCost: prevUnitCost > 0 ? prevUnitCost : lotUnitCost,
              deliveredQuantity: (Number(item.deliveredQuantity) || 0) + deliverNow,
            };
          }
        );

        const ts = nowStamp();
        const baseMovCount = db.inventoryMovements.length;
        let movOffset = 0;

        for (let idx = 0; idx < items.length; idx++) {
          const deliverNow = cleanQtys[idx] ?? 0;
          if (deliverNow === 0) continue;

          const item = items[idx];
          const lotId = resolvedLotIds[idx];
          const chosenLot = lotMap.get(lotId)!;
          const physBefore = runningPhysical.get(lotId)!;
          const commBefore = runningCommitted.get(lotId)!;
          const wasCommittedOnThisLot =
            stockCommitted && item.lotCommitted !== false && String(item.lotId || '') === lotId;

          if (deliverNow > physBefore) {
            throw new ApiRuleError(
              `Stock físico insuficiente en lote ${String(chosenLot.lotCode)} (${physBefore} disponibles).`,
              400
            );
          }
          if (!wasCommittedOnThisLot && deliverNow > physBefore - commBefore) {
            throw new ApiRuleError(
              `Stock disponible insuficiente en lote ${String(chosenLot.lotCode)} (Disponible: ${physBefore - commBefore}, requerido: ${deliverNow}).`,
              400
            );
          }

          const physAfter = physBefore - deliverNow;
          const commAfter = wasCommittedOnThisLot
            ? Math.max(0, commBefore - deliverNow)
            : commBefore;
          runningPhysical.set(lotId, physAfter);
          runningCommitted.set(lotId, commAfter);
          movOffset += 1;

          db.inventoryMovements.push({
            id: makeId('mov'),
            ownerId: WORKSPACE_ID,
            movementCode: formatMovCode(baseMovCount, movOffset),
            movementDate: cleanDate,
            productId: item.productId,
            productName: item.productName,
            lotId,
            lotCode: String(chosenLot.lotCode),
            type: 'salida_reserva',
            quantity: deliverNow,
            stockBefore: physBefore,
            stockAfter: physAfter,
            committedBefore: commBefore,
            committedAfter: commAfter,
            reason: sanitizeText(`Entrega de reserva ${String(current.reservationNumber)}`, 250),
            referenceType: 'reserva',
            referenceId: resId,
            referenceCode: current.reservationNumber,
            responsibleUser: user.username,
            observations: sanitizeText(current.customerName, 400),
            createdAt: ts,
          });
        }

        for (const [lotId, lot] of lotMap.entries()) {
          const nextPhysical = runningPhysical.get(lotId)!;
          const nextCommitted = runningCommitted.get(lotId)!;
          const nextAvailable = nextPhysical - nextCommitted;
          const minStock = prodMinMap.get(String(lot.productId)) ?? 10;
          lot.physicalStock = nextPhysical;
          lot.committedStock = nextCommitted;
          lot.availableStock = nextAvailable;
          lot.status = computeLotStatus(nextPhysical, nextAvailable, minStock);
          lot.updatedAt = ts;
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
                  method: cleanMethod || String(current.paymentMethod || 'Efectivo'),
                  note: 'Pago al momento de entrega',
                },
              ].slice(0, 30)
            : prevPayments;

        current.items = updatedItems;
        current.deliveryStatus = nextDeliveryStatus;
        current.stockCommitted = allDelivered ? false : stockCommitted;
        current.actualDeliveryDate = allDelivered
          ? cleanDate
          : String(current.actualDeliveryDate || '');
        current.advancePaid = nextAdvance;
        current.balancePending = nextBalance;
        current.paymentStatus = nextPayStatus;
        current.payments = nextPayments;
        current.updatedAt = ts;

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'reservas',
            action: allDelivered ? 'Entrega total de reserva' : 'Entrega parcial de reserva',
            description: `Entregadas ${totalToDeliver} uds de reserva ${String(current.reservationNumber)}.`,
            referenceCode: String(current.reservationNumber),
            userEmail: user.username,
          })
        );
        markDirty('lots', 'inventoryMovements', 'reservations', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  router.post(
    '/erp/reservations/:id/cancel',
    requireAuth,
    requireRole('administrador', 'caja'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const resId = sanitizeText(req.params.id, 128);
      const cleanReason = sanitizeText(req.body?.reason, VALIDATION_LIMITS.reason);

      await withStoreLock((db, markDirty) => {
        const current = db.reservations.find((r) => r.id === resId);
        if (!current) throw new ApiRuleError('Reserva no encontrada.', 404);
        if (current.deliveryStatus === 'cancelada' || current.deliveryStatus === 'entregada') {
          throw new ApiRuleError('La reserva ya está finalizada.', 400);
        }

        const ts = nowStamp();
        if (current.stockCommitted) {
          const items = Array.isArray(current.items) ? current.items : [];
          const releaseByLot = new Map<string, number>();
          for (const it of items) {
            const rem = Math.max(
              0,
              (Number(it.quantity) || 0) - (Number(it.deliveredQuantity) || 0)
            );
            if (it.lotId && it.lotCommitted !== false && rem > 0) {
              releaseByLot.set(it.lotId, (releaseByLot.get(it.lotId) ?? 0) + rem);
            }
          }

          for (const [lotId, relQty] of releaseByLot.entries()) {
            const lot = db.lots.find((l) => l.id === lotId);
            if (!lot) continue;
            const prod = db.products.find((p) => p.id === lot.productId);
            const minStock = prod ? Number(prod.minStock) || 10 : 10;
            const nextCommitted = Math.max(0, (Number(lot.committedStock) || 0) - relQty);
            const physical = Number(lot.physicalStock) || 0;
            const nextAvailable = physical - nextCommitted;
            lot.committedStock = nextCommitted;
            lot.availableStock = nextAvailable;
            lot.status = computeLotStatus(physical, nextAvailable, minStock);
            lot.updatedAt = ts;
          }
          markDirty('lots');
        }

        const prevObs = String(current.observations ?? '');
        current.deliveryStatus = 'cancelada';
        current.stockCommitted = false;
        current.observations = sanitizeText(
          `${prevObs ? prevObs + ' | ' : ''}CANCELADA: ${cleanReason}`,
          VALIDATION_LIMITS.observations
        );
        current.updatedAt = ts;

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'reservas',
            action: 'Cancelar reserva',
            description: `Reserva ${String(current.reservationNumber)} cancelada. Stock comprometido liberado.`,
            referenceCode: String(current.reservationNumber),
            userEmail: user.username,
          })
        );
        markDirty('reservations', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  // ==========================================================================
  // PLANES DE PRODUCCIÓN
  // ==========================================================================
  router.post(
    '/erp/production-plans',
    requireAuth,
    requireRole('administrador', 'produccion', 'panadero'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const plans = Array.isArray(req.body?.plans) ? req.body.plans : [];
      if (plans.length === 0) {
        throw new ApiRuleError('No hay filas válidas para guardar en el plan.', 400);
      }

      await withStoreLock((db, markDirty) => {
        const ts = nowStamp();
        for (const p of plans) {
          db.productionPlans.push({
            id: makeId('plan'),
            ownerId: WORKSPACE_ID,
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
              p.confidenceLevel === 'alta' || p.confidenceLevel === 'baja'
                ? p.confidenceLevel
                : 'media',
            status: 'aprobado',
            notes: sanitizeText(p.notes, VALIDATION_LIMITS.notes),
            createdAt: ts,
            updatedAt: ts,
          });
        }

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'planificacion',
            action: 'Aprobar plan de producción',
            description: `Se aprobó un plan de producción con ${plans.length} partida(s) programadas.`,
            referenceCode: sanitizeText(plans[0]?.planCode, 40),
            userEmail: user.username,
          })
        );
        markDirty('productionPlans', 'auditLogs');
      });

      res.status(201).json({ ok: true });
    })
  );

  router.patch(
    '/erp/production-plans/:id/status',
    requireAuth,
    requireRole('administrador', 'produccion', 'panadero'),
    wrapAsync(async (req, res) => {
      const user = req.authUser!;
      const planId = sanitizeText(req.params.id, 128);
      const nextStatus = req.body?.status === 'completado' ? 'completado' : 'cancelado';

      await withStoreLock((db, markDirty) => {
        const plan = db.productionPlans.find((p) => p.id === planId);
        if (!plan) {
          throw new ApiRuleError('Plan de producción no encontrado.', 404);
        }
        plan.status = nextStatus;
        plan.updatedAt = nowStamp();

        db.auditLogs.push(
          makeAuditRecord({
            ownerId: WORKSPACE_ID,
            module: 'planificacion',
            action: `Plan ${nextStatus}`,
            description: `Plan ${String(plan.planCode)} (${String(plan.productName)}) marcado como ${nextStatus}.`,
            referenceCode: String(plan.planCode),
            userEmail: user.username,
          })
        );
        markDirty('productionPlans', 'auditLogs');
      });

      res.json({ ok: true });
    })
  );

  // Manejador 404 JSON para rutas /api desconocidas
  router.use((_req, res) => {
    res.status(404).json({ error: 'Ruta de API no encontrada.' });
  });

  // Manejador de errores de API
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ApiRuleError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error('[ERP API Error]', err);
    res.status(500).json({ error: 'Error interno al procesar la operación.' });
  });

  return router;
}
