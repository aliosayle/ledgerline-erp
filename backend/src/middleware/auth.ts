import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { JwtPayload } from '../types';
import { getUserById } from '../services/userService';
import {
  loadEffectiveAccess,
  hasEffectivePermission,
  type EffectiveAccess,
} from '../services/effectiveAccessService';

export interface AuthRequest extends Request {
  user?: Awaited<ReturnType<typeof getUserById>>;
  tokenPayload?: JwtPayload;
  /** Server-loaded effective access (DB). Prefer this over JWT claims. */
  access?: EffectiveAccess;
}

/**
 * Authenticate JWT for identity only (userId).
 * Always re-loads user + effective permissions from DB — never trusts JWT role/permissions.
 */
export async function authenticateToken(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    res.status(401).json({ success: false, error: 'Authentication required' });
    return;
  }

  try {
    const secret = process.env.JWT_SECRET || 'ledgerline-dev-jwt-secret-change-in-prod';
    const payload = jwt.verify(token, secret) as JwtPayload;
    const userId = payload.userId;
    if (!userId) {
      res.status(401).json({ success: false, error: 'Invalid session' });
      return;
    }

    const [user, access] = await Promise.all([getUserById(userId), loadEffectiveAccess(userId)]);
    if (!user || !user.isActive || !access) {
      res.status(401).json({ success: false, error: 'Invalid session' });
      return;
    }

    // Overlay effective permissions + admin flag from DB (ignore JWT claims).
    user.permissions = [...access.permissions].sort();
    user.role = access.dbRole;
    (user as any).isAdmin = access.isAdmin;
    (user as any).roleCodes = access.roleCodes;
    (user as any).timeWindows = access.timeWindows;

    req.user = user;
    req.access = access;
    // Keep payload for audit only; do not use for authorization.
    req.tokenPayload = { userId: payload.userId, username: payload.username };
    next();
  } catch {
    res.status(401).json({ success: false, error: 'Invalid or expired token' });
  }
}

/**
 * Require any of the listed permissions (legacy aliases honored).
 * Admin override is server-side only from EffectiveAccess (DB).
 */
export function requirePermission(...perms: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const access = req.access;
    if (!access || !req.user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }
    if (hasEffectivePermission(access, ...perms)) {
      next();
      return;
    }
    res.status(403).json({
      success: false,
      error: 'Insufficient permissions',
      code: 'PERMISSION_DENIED',
    });
  };
}

/** Convenience: require resource+verb form. */
export function requireResourceVerb(resource: string, verb: string) {
  return requirePermission(`${resource}:${verb}`);
}
