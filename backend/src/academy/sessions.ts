import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../utils/prisma';
import { AcademyError, permitsSession, canCms, canPublish, type Purpose, type AuthMethod } from './policy';

export const randomSecret = () => randomBytes(32).toString('base64url');
export const hashSecret = (value: string) => createHash('sha256').update(value).digest('hex');
const tokenPattern = /^ma1_[A-Za-z0-9_-]{43}$/;
const WEEK = 7 * 24 * 3600 * 1000;
export type AcademyActor = { id: string; name: string; email: string; role: string; sessionId: string; purpose: Purpose; authMethod: AuthMethod; expiresAt: Date };
export interface AcademyRequest extends Request { academy?: AcademyActor }

export function readAcademyToken(req: Request) {
  const token = req.get('Authorization')?.match(/^Academy (ma1_[A-Za-z0-9_-]{43})$/)?.[1];
  return token ?? null;
}
export async function issueSession(db: Prisma.TransactionClient, userId: string, purpose: Purpose, authMethod: AuthMethod, staffExpiry?: Date) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, role: true, isActive: true } });
  if (!user?.isActive || !permitsSession(user.role, purpose, authMethod)) throw new AcademyError(403, 'ROLE_DENIED', 'Akses Academy ditolak');
  const now = new Date();
  const expires = authMethod === 'STAFF_JWT' ? Math.min(now.getTime() + WEEK, staffExpiry?.getTime() ?? 0) : now.getTime() + WEEK;
  if (!Number.isFinite(expires) || expires <= now.getTime()) throw new AcademyError(401, 'SESSION_EXPIRED', 'Sesi staf sudah berakhir');
  const token = `ma1_${randomSecret()}`;
  const expiresAt = new Date(expires);
  await db.academySession.create({ data: { userId, tokenHash: hashSecret(token), purpose, authMethod, createdAt: now, expiresAt } });
  return { token, expiresAt, purpose };
}

export async function resolveSession(token: string | null, now = new Date()): Promise<AcademyActor | null> {
  if (!token || !tokenPattern.test(token)) return null;
  const session = await prisma.academySession.findUnique({ where: { tokenHash: hashSecret(token) }, select: {
    id: true, purpose: true, authMethod: true, expiresAt: true, revokedAt: true,
    user: { select: { id: true, name: true, email: true, role: true, isActive: true } },
  } });
  if (!session || session.revokedAt || session.expiresAt <= now || !session.user.isActive || !permitsSession(session.user.role, session.purpose, session.authMethod)) return null;
  return { id: session.user.id, name: session.user.name, email: session.user.email, role: session.user.role, sessionId: session.id, purpose: session.purpose, authMethod: session.authMethod, expiresAt: session.expiresAt };
}

export async function authenticateAcademy(req: AcademyRequest, res: Response, next: NextFunction) {
  res.set('Cache-Control', 'private, no-store');
  try {
    const actor = await resolveSession(readAcademyToken(req));
    if (!actor) return res.status(401).json({ success: false, code: 'SESSION_REQUIRED', message: 'Silakan masuk ke Academy' });
    req.academy = actor;
    return next();
  } catch { return res.status(503).json({ success: false, code: 'SESSION_UNAVAILABLE', message: 'Sesi sementara tidak tersedia' }); }
}
export function requireAcademyLearn(req: AcademyRequest, res: Response, next: NextFunction) {
  if (req.academy?.purpose !== 'LEARN') return res.status(403).json({ success: false, code: 'LEARN_REQUIRED', message: 'Sesi belajar diperlukan' });
  return next();
}
export function requireAcademyCms(req: AcademyRequest, res: Response, next: NextFunction) {
  if (req.academy?.purpose !== 'CMS' || !canCms(req.academy.role)) return res.status(403).json({ success: false, code: 'CMS_REQUIRED', message: 'Akses CMS Academy diperlukan' });
  return next();
}
export function requireAcademyPublisher(req: AcademyRequest, res: Response, next: NextFunction) {
  if (req.academy?.purpose !== 'CMS' || !canPublish(req.academy.role)) return res.status(403).json({ success: false, code: 'PUBLISH_DENIED', message: 'Izin penerbitan Academy diperlukan' });
  return next();
}

// Idempotent. Staff portal logout only revokes a related STAFF_JWT session,
// not a separate Google learner/admin session in the same browser.
export async function revokeSession(token: string | null, staffOnly: boolean) {
  if (!token || !tokenPattern.test(token)) return { clear: true };
  const tokenHash = hashSecret(token);
  const existing = await prisma.academySession.findUnique({ where: { tokenHash }, select: { authMethod: true } });
  if (staffOnly && existing?.authMethod === 'GOOGLE') return { clear: false };
  await prisma.academySession.updateMany({ where: { tokenHash, revokedAt: null, ...(staffOnly ? { authMethod: 'STAFF_JWT' as const } : {}) }, data: { revokedAt: new Date() } });
  return { clear: true };
}
