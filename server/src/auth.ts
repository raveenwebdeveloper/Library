import { createHash, randomBytes } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { pool, writeAudit } from './db.js';

export type LibraryRole = 'owner' | 'librarian' | 'student';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: LibraryRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const SESSION_COOKIE = 'lib_session';
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const newOpaqueToken = () => randomBytes(32).toString('base64url');

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (!token || token.length > 128) {
      return res.status(401).json({ error: 'unauthenticated' });
    }
    const { rows } = await pool.query<{
      id: string;
      email: string;
      display_name: string;
      role: LibraryRole;
    }>(
      `SELECT u.id, u.email, u.display_name, u.role
       FROM app_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now() AND u.is_enabled = true`,
      [hashToken(token)],
    );
    const row = rows[0];
    if (!row) return res.status(401).json({ error: 'unauthenticated' });
    req.user = { id: row.id, email: row.email, displayName: row.display_name, role: row.role };
    return next();
  } catch (err) {
    return next(err);
  }
}

export function requireRole(...roles: LibraryRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: 'unauthenticated' });
    if (!roles.includes(req.user.role)) {
      void writeAudit(pool, {
        actorUserId: req.user.id,
        action: 'access.denied',
        entityType: 'route',
        entityId: req.originalUrl,
        status: 'denied',
        severity: 'warning',
      }).catch(() => {});
      return res.status(403).json({ error: 'forbidden' });
    }
    return next();
  };
}
