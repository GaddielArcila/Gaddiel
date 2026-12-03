import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  readStoreSnapshot,
  withStoreLock,
  type StoredSession,
  type StoredUser,
} from './jsonStore';

export type PublicErpRole = 'administrador' | 'produccion' | 'caja' | 'panadero';

export interface PublicUser {
  id: string;
  username: string;
  email: string;
  displayName: string;
  role: PublicErpRole;
  active: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AuthenticatedRequest extends Request {
  authUser?: PublicUser;
  authTokenHash?: string;
}

export const SESSION_COOKIE_NAME = 'paneton_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 días (persiste al recargar hasta cerrar sesión)

export class ApiRuleError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ApiRuleError';
    this.statusCode = statusCode;
  }
}

export function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    username: user.username,
    email: user.username,
    displayName: user.displayName,
    role: user.role,
    active: user.active,
    createdAtMs: user.createdAtMs,
    updatedAtMs: user.updatedAtMs,
  };
}

export function normalizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new ApiRuleError('Ingresa el nombre de usuario.', 400);
  }
  const clean = raw.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(clean)) {
    throw new ApiRuleError(
      'El usuario debe tener entre 3 y 40 caracteres (letras, números, punto, guion o guion bajo, sin espacios).',
      400
    );
  }
  return clean;
}

export function validatePassword(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length < 6 || raw.length > 128) {
    throw new ApiRuleError('La contraseña debe tener entre 6 y 128 caracteres.', 400);
  }
  return raw;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, hexKey] = parts;
  if (!salt || !hexKey) return false;
  const expected = Buffer.from(hexKey, 'hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, expected.length, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSessionRecord(userId: string): {
  rawToken: string;
  record: StoredSession;
} {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  return {
    rawToken,
    record: {
      tokenHash: hashSessionToken(rawToken),
      userId,
      createdAtMs: now,
      expiresAtMs: now + SESSION_TTL_MS,
    },
  };
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function setSessionCookie(res: Response, rawToken: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

export function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

// Limitador de intentos fallidos de acceso en memoria
const authAttempts = new Map<string, { count: number; resetAtMs: number }>();

export function assertLoginRateLimit(key: string): void {
  const now = Date.now();
  const entry = authAttempts.get(key);
  if (entry && entry.resetAtMs > now && entry.count >= 10) {
    throw new ApiRuleError(
      'Demasiados intentos fallidos. Espera unos minutos e intenta nuevamente.',
      429
    );
  }
}

export function recordFailedAuthAttempt(key: string): void {
  const now = Date.now();
  const entry = authAttempts.get(key);
  if (!entry || entry.resetAtMs <= now) {
    authAttempts.set(key, { count: 1, resetAtMs: now + 5 * 60 * 1000 });
  } else {
    entry.count += 1;
  }
}

export function clearAuthAttempts(key: string): void {
  authAttempts.delete(key);
}

export function verifyCsrf(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const customHeader = req.get('x-requested-with');
  if (customHeader !== 'PanetonERP') {
    res.status(403).json({ error: 'Solicitud rechazada por verificación de origen.' });
    return;
  }

  const origin = req.get('origin');
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const rawExpectedHost = req.get('x-forwarded-host') || req.get('host') || '';
      const expectedHost = rawExpectedHost.split(',')[0].trim().toLowerCase();
      if (expectedHost && originHost !== expectedHost) {
        res.status(403).json({ error: 'Origen de solicitud no autorizado.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Encabezado Origin inválido.' });
      return;
    }
  }

  next();
}

export async function resolveSessionFromRequest(req: Request): Promise<{
  user: PublicUser | null;
  tokenHash: string | null;
  hasAdmin: boolean;
}> {
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  const snap = await readStoreSnapshot();
  const hasAdmin =
    snap.workspace.initialized || snap.users.some((u) => u.role === 'administrador');

  if (!rawToken) {
    return { user: null, tokenHash: null, hasAdmin };
  }

  const tokenHash = hashSessionToken(rawToken);
  const now = Date.now();
  const session = snap.sessions.find((s) => s.tokenHash === tokenHash);
  if (!session || session.expiresAtMs <= now) {
    if (session) {
      await withStoreLock((db, markDirty) => {
        db.sessions = db.sessions.filter((s) => s.expiresAtMs > now && s.tokenHash !== tokenHash);
        markDirty('sessions');
      });
    }
    return { user: null, tokenHash: null, hasAdmin };
  }

  const user = snap.users.find((u) => u.id === session.userId);
  if (!user || !user.active) {
    await withStoreLock((db, markDirty) => {
      db.sessions = db.sessions.filter((s) => s.tokenHash !== tokenHash);
      markDirty('sessions');
    });
    return { user: null, tokenHash: null, hasAdmin };
  }

  return { user: toPublicUser(user), tokenHash, hasAdmin };
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const resolved = await resolveSessionFromRequest(req);
    if (!resolved.user || !resolved.tokenHash) {
      res.status(401).json({ error: 'Sesión no iniciada o expirada.' });
      return;
    }
    req.authUser = resolved.user;
    req.authTokenHash = resolved.tokenHash;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...allowedRoles: PublicErpRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const role = req.authUser?.role;
    if (!role || !allowedRoles.includes(role)) {
      res.status(403).json({
        error: 'No tienes permisos suficientes para realizar esta operación.',
      });
      return;
    }
    next();
  };
}
