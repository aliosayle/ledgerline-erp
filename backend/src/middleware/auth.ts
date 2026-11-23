import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { JwtPayload } from '../types';
import { getUserById } from '../services/userService';

export interface AuthRequest extends Request {
  user?: Awaited<ReturnType<typeof getUserById>>;
  tokenPayload?: JwtPayload;
}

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
    const user = await getUserById(payload.userId);
    if (!user || !user.isActive) {
      res.status(401).json({ success: false, error: 'Invalid session' });
      return;
    }
    req.user = user;
    req.tokenPayload = payload;
    next();
  } catch {
    res.status(401).json({ success: false, error: 'Invalid or expired token' });
  }
}

export function requirePermission(...perms: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }
    if (user.role === 'admin' || user.permissions.includes('admin:all')) {
      next();
      return;
    }
    const ok = perms.some((p) => user.permissions.includes(p));
    if (!ok) {
      res.status(403).json({ success: false, error: 'Insufficient permissions' });
      return;
    }
    next();
  };
}
