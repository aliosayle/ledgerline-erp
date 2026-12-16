import { Router, Response } from 'express';
import {
  listWarehouseMasters,
  getWarehouseMasterById,
  createWarehouseMaster,
  updateWarehouseMaster,
  deleteWarehouseMaster,
} from '../services/stockSiteService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();
router.use(authenticateToken);

const READ = requirePermission(
  'masters_warehouses:view_list',
  'masters:read',
  'stock:view_list',
  'stock:read'
);
const CREATE = requirePermission('masters_warehouses:create', 'masters:write', 'stock:write');
const EDIT = requirePermission('masters_warehouses:edit', 'masters:write', 'stock:write');
const DEL = requirePermission('masters_warehouses:delete', 'masters:write', 'stock:write');

router.get(
  '/',
  READ,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const activeOnly =
      String(req.query.activeOnly || '').trim() === '1' ||
      String(req.query.activeOnly || '').toLowerCase() === 'true';
    res.json({ success: true, data: await listWarehouseMasters({ activeOnly }) });
  })
);

router.get(
  '/:id',
  READ,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await getWarehouseMasterById(req.params.id);
    if (!row) {
      res.status(404).json({ success: false, error: 'Not found' });
      return;
    }
    res.json({ success: true, data: row });
  })
);

router.post(
  '/',
  CREATE,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await createWarehouseMaster(req.body || {});
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'masters',
      entityType: 'warehouses',
      entityId: row?.id,
      entityReference: row?.code || row?.name,
      page: 'warehouses',
      newValue: row,
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:id',
  EDIT,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await updateWarehouseMaster(req.params.id, req.body || {});
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'masters',
      entityType: 'warehouses',
      entityId: row?.id,
      entityReference: row?.code || row?.name,
      page: 'warehouses',
      newValue: req.body,
    });
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:id',
  DEL,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const existing = await getWarehouseMasterById(req.params.id);
    if (!existing) {
      res.status(404).json({ success: false, error: 'Not found' });
      return;
    }
    await deleteWarehouseMaster(req.params.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'delete',
      actionCategory: 'masters',
      entityType: 'warehouses',
      entityId: req.params.id,
      page: 'warehouses',
    });
    res.json({ success: true });
  })
);

export default router;
