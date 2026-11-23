import { Router, Response } from 'express';
import {
  listUsers,
  createUser,
  updateUser,
  listPermissions,
  getUserById,
} from '../services/userService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();

router.use(authenticateToken);

router.get(
  '/',
  requirePermission('users:read'),
  asyncHandler(async (_req, res: Response) => {
    const users = await listUsers();
    res.json({ success: true, data: users });
  })
);

router.get(
  '/permissions/catalog',
  requirePermission('permissions:read', 'users:read'),
  asyncHandler(async (_req, res: Response) => {
    const permissions = await listPermissions();
    res.json({ success: true, data: permissions });
  })
);

router.get(
  '/:id',
  requirePermission('users:read'),
  asyncHandler(async (req, res: Response) => {
    const user = await getUserById(req.params.id);
    if (!user) {
      res.status(404).json({ success: false, error: 'User not found' });
      return;
    }
    res.json({ success: true, data: user });
  })
);

router.post(
  '/',
  requirePermission('users:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = await createUser(req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'users',
      entityType: 'user',
      entityId: user.id,
      entityReference: user.username,
      page: 'users',
      newValue: { username: user.username, role: user.role },
    });
    res.status(201).json({ success: true, data: user });
  })
);

router.put(
  '/:id',
  requirePermission('users:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = await updateUser(req.params.id, req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'users',
      entityType: 'user',
      entityId: user.id,
      entityReference: user.username,
      page: 'users',
      newValue: req.body,
    });
    res.json({ success: true, data: user });
  })
);

export default router;
