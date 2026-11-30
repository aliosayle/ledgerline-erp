import { Router, Response } from 'express';
import {
  listRoles,
  getRoleById,
  createRole,
  updateRole,
  deleteRole,
} from '../services/roleService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();

router.use(authenticateToken);

router.get(
  '/',
  requirePermission('roles:view_list', 'roles:manage', 'users:read', 'users:view_list', 'users:manage'),
  asyncHandler(async (_req, res: Response) => {
    const roles = await listRoles();
    res.json({ success: true, data: roles });
  })
);

router.get(
  '/:id',
  requirePermission('roles:view_list', 'roles:manage', 'users:read', 'users:manage'),
  asyncHandler(async (req, res: Response) => {
    const role = await getRoleById(req.params.id);
    if (!role) {
      res.status(404).json({ success: false, error: 'Role not found' });
      return;
    }
    res.json({ success: true, data: role });
  })
);

router.post(
  '/',
  requirePermission('roles:create', 'roles:manage', 'users:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const role = await createRole(req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'roles',
      entityType: 'role',
      entityId: role.id,
      entityReference: role.code,
      page: 'roles',
      newValue: { code: role.code, name: role.name },
    });
    res.status(201).json({ success: true, data: role });
  })
);

router.put(
  '/:id',
  requirePermission('roles:edit', 'roles:manage', 'users:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const role = await updateRole(req.params.id, req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'roles',
      entityType: 'role',
      entityId: role.id,
      entityReference: role.code,
      page: 'roles',
      newValue: req.body,
    });
    res.json({ success: true, data: role });
  })
);

router.delete(
  '/:id',
  requirePermission('roles:delete', 'roles:manage', 'users:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await deleteRole(req.params.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'delete',
      actionCategory: 'roles',
      entityType: 'role',
      entityId: req.params.id,
      page: 'roles',
    });
    res.json({ success: true });
  })
);

export default router;
