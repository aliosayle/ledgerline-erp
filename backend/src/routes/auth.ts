import { Router, Response } from 'express';
import { authenticateUser } from '../services/userService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();

router.post(
  '/login',
  asyncHandler(async (req, res: Response) => {
    const { username, password } = req.body || {};
    if (!username || !password) {
      res.status(400).json({ success: false, error: 'Username and password required' });
      return;
    }

    const session = await authenticateUser(String(username), String(password));
    if (!session) {
      await writeAuditLog({
        username: String(username),
        action: 'login_failed',
        actionCategory: 'auth',
        page: 'login',
        route: '/auth/login',
        ipAddress: req.ip,
        userAgent: req.get('user-agent') || undefined,
        status: 'failure',
      });
      res.status(401).json({ success: false, error: 'Invalid username or password' });
      return;
    }

    await writeAuditLog({
      userId: session.user.id,
      username: session.user.username,
      action: 'login',
      actionCategory: 'auth',
      page: 'login',
      route: '/auth/login',
      ipAddress: req.ip,
      userAgent: req.get('user-agent') || undefined,
    });

    res.json({ success: true, data: session, message: 'Login successful' });
  })
);

router.get(
  '/profile',
  authenticateToken,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    res.json({ success: true, data: { user: req.user } });
  })
);

router.post('/logout', authenticateToken, (_req, res) => {
  res.json({ success: true, message: 'Logged out' });
});

export default router;
