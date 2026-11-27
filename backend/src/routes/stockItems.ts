import { Router, Response } from 'express';
import {
  createStockItem,
  deleteStockItem,
  getStockItemByCode,
  getStockItemById,
  listStockItems,
  searchStockItems,
  updateStockItem,
} from '../services/stockItemService';
import { listStockMovements } from '../services/stockLedgerService';
import { listItemSites, listPendingTransfers } from '../services/stockSiteService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();
router.use(authenticateToken);

router.get(
  '/movements',
  requirePermission('stock:read', 'sales_orders:read'),
  asyncHandler(async (req, res: Response) => {
    const data = await listStockMovements({
      itemCode: typeof req.query.itemCode === 'string' ? req.query.itemCode : null,
      docId: typeof req.query.docId === 'string' ? req.query.docId : null,
      limit: req.query.limit ? Number(req.query.limit) : 200,
    });
    res.json({ success: true, data });
  })
);

router.get(
  '/by-code/:code/movements',
  requirePermission('stock:read', 'sales_orders:read'),
  asyncHandler(async (req, res: Response) => {
    const code = decodeURIComponent(req.params.code);
    const data = await listStockMovements({
      itemCode: code,
      limit: req.query.limit ? Number(req.query.limit) : 200,
    });
    res.json({ success: true, data });
  })
);

router.get(
  '/by-code/:code/sites',
  requirePermission('stock:read', 'sales_orders:read'),
  asyncHandler(async (req, res: Response) => {
    const code = decodeURIComponent(req.params.code);
    res.json({ success: true, data: await listItemSites(code) });
  })
);

router.get(
  '/by-code/:code/pending-transfers',
  requirePermission('stock:read', 'sales_orders:read'),
  asyncHandler(async (req, res: Response) => {
    const code = decodeURIComponent(req.params.code);
    const data = await listPendingTransfers(code, req.query.limit ? Number(req.query.limit) : 200);
    res.json({ success: true, data });
  })
);

router.get(
  '/',
  requirePermission('stock:read', 'sales_orders:read'),
  asyncHandler(async (_req, res: Response) => {
    res.json({ success: true, data: await listStockItems() });
  })
);

router.get(
  '/search',
  requirePermission('stock:read', 'sales_orders:read'),
  asyncHandler(async (req, res: Response) => {
    const q = String(req.query.q ?? '');
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 40));
    res.json({ success: true, data: await searchStockItems(q, limit) });
  })
);

router.get(
  '/by-code/:code',
  requirePermission('stock:read', 'sales_orders:read'),
  asyncHandler(async (req, res: Response) => {
    const row = await getStockItemByCode(decodeURIComponent(req.params.code));
    if (!row) {
      res.status(404).json({ success: false, error: 'Stock item not found' });
      return;
    }
    res.json({ success: true, data: row });
  })
);

router.get(
  '/:id',
  requirePermission('stock:read', 'sales_orders:read'),
  asyncHandler(async (req, res: Response) => {
    const row = await getStockItemById(req.params.id);
    if (!row) {
      res.status(404).json({ success: false, error: 'Stock item not found' });
      return;
    }
    res.json({ success: true, data: row });
  })
);

router.post(
  '/',
  requirePermission('stock:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await createStockItem(req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'stock',
      entityType: 'stock_item',
      entityId: row!.id,
      entityReference: row!.itemCode,
      page: 'stock',
      newValue: { itemCode: row!.itemCode, description: row!.description },
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:id',
  requirePermission('stock:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await updateStockItem(req.params.id, req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'stock',
      entityType: 'stock_item',
      entityId: row!.id,
      entityReference: row!.itemCode,
      page: 'stock',
      newValue: req.body,
    });
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:id',
  requirePermission('stock:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await deleteStockItem(req.params.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'delete',
      actionCategory: 'stock',
      entityType: 'stock_item',
      entityId: req.params.id,
      page: 'stock',
    });
    res.json({ success: true });
  })
);

export default router;
