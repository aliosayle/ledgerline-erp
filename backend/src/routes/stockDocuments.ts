import { Router, Response } from 'express';
import {
  createStockDocument,
  deleteStockDocument,
  getStockDocumentById,
  listStockDocuments,
  postStockDocument,
  updateStockDocument,
} from '../services/stockDocumentService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();
router.use(authenticateToken);

router.get(
  '/',
  requirePermission('stock_ops:view_list', 'stock:view_list', 'stock:read'),
  asyncHandler(async (req, res: Response) => {
    const data = await listStockDocuments({
      docType: typeof req.query.docType === 'string' ? req.query.docType : null,
      limit: req.query.limit ? Number(req.query.limit) : 100,
    });
    res.json({ success: true, data });
  })
);

router.get(
  '/:id',
  requirePermission('stock_ops:view_list', 'stock:view_list', 'stock:read'),
  asyncHandler(async (req, res: Response) => {
    const row = await getStockDocumentById(req.params.id);
    if (!row) {
      res.status(404).json({ success: false, error: 'Not found' });
      return;
    }
    res.json({ success: true, data: row });
  })
);

router.post(
  '/',
  requirePermission(
    'stock_ops:create',
    'stock_ops:edit',
    'stock_ops:transfer',
    'stock_ops:adjust',
    'stock_ops:opening',
    'stock_ops:post',
    'stock:write'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await createStockDocument(req.body, req.user?.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'stock',
      entityType: 'stock_document',
      entityId: row!.id,
      entityReference: row!.docNo || row!.id,
      page: 'stock',
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:id',
  requirePermission(
    'stock_ops:create',
    'stock_ops:edit',
    'stock_ops:transfer',
    'stock_ops:adjust',
    'stock_ops:opening',
    'stock_ops:post',
    'stock:write'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await updateStockDocument(req.params.id, req.body);
    res.json({ success: true, data: row });
  })
);

router.post(
  '/:id/post',
  requirePermission(
    'stock_ops:create',
    'stock_ops:edit',
    'stock_ops:transfer',
    'stock_ops:adjust',
    'stock_ops:opening',
    'stock_ops:post',
    'stock:write'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await postStockDocument(req.params.id, req.user?.username || req.user?.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'post',
      actionCategory: 'stock',
      entityType: 'stock_document',
      entityId: row!.id,
      entityReference: row!.docNo || row!.id,
      page: 'stock',
    });
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:id',
  requirePermission(
    'stock_ops:create',
    'stock_ops:edit',
    'stock_ops:transfer',
    'stock_ops:adjust',
    'stock_ops:opening',
    'stock_ops:post',
    'stock:write'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await deleteStockDocument(req.params.id);
    res.json({ success: true });
  })
);

export default router;
