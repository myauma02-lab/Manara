import { isStaffRole } from '../middleware/auth';

export type Purpose = 'LEARN' | 'CMS';
export type AuthMethod = 'GOOGLE' | 'STAFF_JWT';
export const isAcademyRole = (role: unknown): role is 'ACADEMY_LEARNER' | 'ACADEMY_ADMIN' => role === 'ACADEMY_LEARNER' || role === 'ACADEMY_ADMIN';
const editors = ['ACADEMY_ADMIN', 'SUPERADMIN', 'SEKJEN', 'PUBLIKASI_ADMIN', 'PUBLIKASI_EDITOR'];
export const canPublish = (role: string) => editors.includes(role);
export const canCms = (role: string) => canPublish(role) || role === 'PUBLIKASI_WRITER';
export const canEditOwn = (role: string, actorId: string, ownerId: string) => canPublish(role) || (role === 'PUBLIKASI_WRITER' && actorId === ownerId);
export function permitsSession(role: string, purpose: Purpose, method: AuthMethod) {
  if (method === 'GOOGLE' ? !isAcademyRole(role) : !isStaffRole(role)) return false;
  return purpose === 'LEARN' || (purpose === 'CMS' && canCms(role));
}

// Only local Academy paths; no query, fragments, encoded slashes, backslashes,
// protocol-relative URLs or dot-segments. CMS intent cannot return to staff CMS.
export function safeReturnTo(value: unknown, purpose: Purpose): string {
  const fallback = purpose === 'CMS' ? '/academy/cms' : '/academy/saya';
  if (typeof value !== 'string' || value.length > 512 || !/^\/academy(?:\/[A-Za-z0-9_-]+)*\/?$/.test(value)) return fallback;
  const cms = value === '/academy/cms' || value.startsWith('/academy/cms/');
  if ((purpose === 'CMS') !== cms || value.startsWith('/academy/masuk')) return fallback;
  return value;
}

export class AcademyError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
