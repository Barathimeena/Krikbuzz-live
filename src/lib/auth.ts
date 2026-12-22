import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { adminAuth } from './firebase-admin.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const envSecret = process.env['SESSION_SECRET'];
  return envSecret && envSecret.trim().length >= 16 ? envSecret.trim() : EPHEMERAL_SECRET;
}

export interface SafeUser {
  id: number;
  uid: string;
  name: string;
  email: string;
  role: 'fan' | 'admin';
  favouriteTeams: string[];
  createdAt: Date;
}

export interface AuthRequest extends Request {
  user?: SafeUser;
}

interface TokenPayload {
  sub: number;
  uid: string;
  email: string;
  role: string;
  exp: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(keyHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

export function signSessionToken(user: SafeUser): string {
  const payload: TokenPayload = {
    sub: user.id,
    uid: user.uid,
    email: user.email,
    role: user.role,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(body)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.sub || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function toSafeUser(row: typeof users.$inferSelect): SafeUser {
  return {
    id: row.id,
    uid: row.uid,
    name: row.name,
    email: row.email,
    role: row.role === 'admin' ? 'admin' : 'fan',
    favouriteTeams: Array.isArray(row.favouriteTeams) ? row.favouriteTeams : [],
    createdAt: row.createdAt,
  };
}

export function isConfiguredAdminEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  const configured = (process.env['ADMIN_EMAIL'] ?? 'barathimeena0808@gmail.com')
    .trim()
    .toLowerCase();
  return Boolean(normalized && configured && normalized === configured);
}

export async function resolveUserFromToken(token: string): Promise<SafeUser | null> {
  if (!token) return null;

  // 1. Check server-signed session token first (fast path)
  const localPayload = verifySessionToken(token);
  if (localPayload) {
    try {
      const [row] = await db
        .select()
        .from(users)
        .where(eq(users.id, localPayload.sub))
        .limit(1);
      return row ? toSafeUser(row) : null;
    } catch (error) {
      console.error('Database user lookup failed during auth:', error);
      return null;
    }
  }

  // 2. Otherwise verify Firebase ID token cryptographically
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email ?? '').trim().toLowerCase();
    if (!email) return null;

    const existing = await db
      .select()
      .from(users)
      .where(eq(users.uid, decoded.uid))
      .limit(1);

    if (existing[0]) {
      return toSafeUser(existing[0]);
    }

    const displayName = decoded.name || email.split('@')[0] || 'Cricket Fan';
    const role = isConfiguredAdminEmail(email) ? 'admin' : 'fan';
    const [created] = await db
      .insert(users)
      .values({
        uid: decoded.uid,
        email,
        name: displayName,
        role,
        favouriteTeams: ['CS'],
      })
      .onConflictDoUpdate({
        target: users.email,
        set: { uid: decoded.uid, name: displayName, ...(role === 'admin' ? { role: 'admin' } : {}) },
      })
      .returning();

    return created ? toSafeUser(created) : null;
  } catch {
    return null;
  }
}

export async function optionalAuth(
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice('Bearer '.length).trim();
    if (token) {
      req.user = (await resolveUserFromToken(token)) ?? undefined;
    }
  }
  next();
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const user = await resolveUserFromToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
    return;
  }
  req.user = user;
  next();
}

export function requireAdmin(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Admin access required for this action.' });
    return;
  }
  next();
}
