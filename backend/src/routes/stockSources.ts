import { Router, Response } from 'express';
import {
  listStockSources,
  getStockSourceById,
  createStockSource,
  updateStockSource,
  deleteStockSource,
  listStockSourceLookups,
  ensureStockSourcesSchema,
} from '../services/stockSourceService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();
router.use(authenticateToken);

const READ = requirePermission(
  'masters_stock_sources:view_list',
  'masters:read',
  'stock:view_list',
  'stock:read'
);
const CREATE = requirePermission('masters_stock_sources:create', 'masters:write', 'stock:write');
const EDIT = requirePermission('masters_stock_sources:edit', 'masters:write', 'stock:write');
const DEL = requirePermission('masters_stock_sources:delete', 'masters:write', 'stock:write');

router.get(
  '/lookups',
  READ,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await ensureStockSourcesSchema();
    const q = typeof req.query.q === 'string' ? req.query.q : null;
    res.json({ success: true, data: await listStockSourceLookups(q) });
  })
);

router.get(
  '/',
  READ,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const activeOnly =
      String(req.query.activeOnly || '').trim() === '1' ||
      String(req.query.activeOnly || '').toLowerCase() === 'true';
    const q = typeof req.query.q === 'string' ? req.query.q : null;
    res.json({ success: true, data: await listStockSources({ activeOnly, q }) });
  })
);

router.get(
  '/:id',
  READ,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await getStockSourceById(req.params.id);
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
    const row = await createStockSource(req.body || {});
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'masters',
      entityType: 'stock_sources',
      entityId: row?.id,
      entityReference: row?.name,
      page: 'stock-sources',
      newValue: row,
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:id',
  EDIT,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await updateStockSource(req.params.id, req.body || {});
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'masters',
      entityType: 'stock_sources',
      entityId: row?.id,
      entityReference: row?.name,
      page: 'stock-sources',
      newValue: row,
    });
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:id',
  DEL,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await deleteStockSource(req.params.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'delete',
      actionCategory: 'masters',
      entityType: 'stock_sources',
      entityId: req.params.id,
      page: 'stock-sources',
    });
    res.json({ success: true });
  })
);

export default router;
