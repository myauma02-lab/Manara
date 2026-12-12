import { timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { AcademyError } from './policy';

export const academyEnabled = () => process.env.ACADEMY_AUTH_ENABLED === 'true';
export const registrationEnabled = () => process.env.ACADEMY_REGISTRATION_ENABLED === 'true';
export function fixedEqual(a: string, b: string): boolean {
  const aa = Buffer.from(a), bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
export function requireAcademyBff(req: Request, res: Response, next: NextFunction) {
  res.set('Cache-Control', 'private, no-store');
  const secret = process.env.ACADEMY_BFF_SECRET;
  if (!academyEnabled() || !secret || secret.length < 32) return res.status(503).json({ success: false, code: 'ACADEMY_UNAVAILABLE', message: 'Academy belum diaktifkan' });
  const candidate = req.get('X-Manara-Academy-BFF') || '';
  if (!fixedEqual(candidate, secret)) return res.status(403).json({ success: false, code: 'BFF_REQUIRED', message: 'Akses ditolak' });
  return next();
}

export function googleConfig() {
  const clientId = process.env.ACADEMY_GOOGLE_CLIENT_ID;
  const clientSecret = process.env.ACADEMY_GOOGLE_CLIENT_SECRET;
  try {
    const origin = new URL(process.env.ACADEMY_SITE_ORIGIN || '');
    if (!clientId || !clientSecret || origin.protocol !== 'https:' || origin.origin !== origin.href.replace(/\/$/, '') || origin.username || origin.password) throw Error();
    return { clientId, clientSecret, redirectUri: `${origin.origin}/api/academy/auth/google/callback` };
  } catch { throw new AcademyError(503, 'GOOGLE_UNAVAILABLE', 'Google Login belum dikonfigurasi'); }
}
