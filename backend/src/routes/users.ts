import { Router, Response } from 'express';
import {
  listUsers,
  createUser,
  updateUser,
  listPermissions,
  getUserById,
} from '../services/userService';
import { getUserAccess, setUserAccess, cloneUserAccess } from '../services/roleService';
import { loadEffectiveAccess, permissionNamesArray } from '../services/effectiveAccessService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();

router.use(authenticateToken);

router.get(
  '/',
  requirePermission('users:read', 'users:view_list'),
  asyncHandler(async (_req, res: Response) => {
    const users = await listUsers();
    res.json({ success: true, data: users });
  })
);

router.get(
  '/permissions/catalog',
  requirePermission('permissions:read', 'permissions:view_list', 'users:read', 'users:view_list'),
  asyncHandler(async (_req, res: Response) => {
    const permissions = await listPermissions();
    res.json({ success: true, data: permissions });
  })
);

router.get(
  '/:id/access',
  requirePermission('users:read', 'users:view_list', 'users:manage'),
  asyncHandler(async (req, res: Response) => {
    const user = await getUserById(req.params.id);
    if (!user) {
      res.status(404).json({ success: false, error: 'User not found' });
      return;
    }
    const access = await getUserAccess(req.params.id);
    const effective = await loadEffectiveAccess(req.params.id, { bypassCache: true });
    res.json({
      success: true,
      data: {
        user: { id: user.id, username: user.username, role: user.role, isAdmin: user.isAdmin },
        ...access,
        effectivePermissions: effective ? permissionNamesArray(effective) : [],
        effectiveIsAdmin: effective?.isAdmin ?? false,
        effectiveRoleCodes: effective?.roleCodes ?? [],
        effectiveTimeWindows: effective?.timeWindows ?? [],
      },
    });
  })
);

router.put(
  '/:id/access',
  requirePermission('users:write', 'users:edit', 'users:manage'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = await getUserById(req.params.id);
    if (!user) {
      res.status(404).json({ success: false, error: 'User not found' });
      return;
    }
    const access = await setUserAccess(req.params.id, req.body || {}, req.user?.id);
    const effective = await loadEffectiveAccess(req.params.id, { bypassCache: true });
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'users',
      entityType: 'user_access',
      entityId: user.id,
      entityReference: user.username,
      page: 'users',
      newValue: {
        roleIds: req.body?.roleIds,
        directPermissionNames: req.body?.directPermissionNames,
        scopeCount: req.body?.scopes?.length,
        timeWindowCount: req.body?.timeWindows?.length,
      },
    });
    res.json({
      success: true,
      data: {
        ...access,
        effectivePermissions: effective ? permissionNamesArray(effective) : [],
        effectiveIsAdmin: effective?.isAdmin ?? false,
        effectiveTimeWindows: effective?.timeWindows ?? [],
      },
    });
  })
);

router.post(
  '/:id/access/clone',
  requirePermission('users:write', 'users:edit', 'users:manage'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const fromUserId = String(req.body?.fromUserId || '');
    if (!fromUserId) {
      res.status(400).json({ success: false, error: 'fromUserId required' });
      return;
    }
    const toUser = await getUserById(req.params.id);
    const fromUser = await getUserById(fromUserId);
    if (!toUser || !fromUser) {
      res.status(404).json({ success: false, error: 'User not found' });
      return;
    }
    const access = await cloneUserAccess(fromUserId, req.params.id, req.user?.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'users',
      entityType: 'user_access',
      entityId: toUser.id,
      entityReference: toUser.username,
      page: 'users',
      newValue: { clonedFrom: fromUser.username },
    });
    res.json({ success: true, data: access });
  })
);

router.get(
  '/:id',
  requirePermission('users:read', 'users:view_list'),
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
  requirePermission('users:write', 'users:create'),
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
      newValue: { username: user.username, role: user.role, roleIds: req.body?.roleIds },
    });
    res.status(201).json({ success: true, data: user });
  })
);

router.put(
  '/:id',
  requirePermission('users:write', 'users:edit'),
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
