import { Router, Response } from 'express';
import {
  cancelPurchaseOrder,
  createPurchaseOrder,
  deletePurchaseOrder,
  getPurchaseOrderById,
  listPurchaseOrders,
  postPurchaseOrder,
  updatePurchaseOrder,
} from '../services/purchaseOrderService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();
router.use(authenticateToken);

router.get(
  '/',
  requirePermission('purchase_orders:read', 'sales_orders:read', 'accounts:read'),
  asyncHandler(async (req, res: Response) => {
    res.json({
      success: true,
      data: await listPurchaseOrders({
        supplierAccountId:
          typeof req.query.supplierAccountId === 'string' ? req.query.supplierAccountId : null,
        docType: typeof req.query.docType === 'string' ? req.query.docType : null,
        limit: req.query.limit ? Number(req.query.limit) : 200,
      }),
    });
  })
);

router.get(
  '/:id',
  requirePermission('purchase_orders:read', 'sales_orders:read', 'accounts:read'),
  asyncHandler(async (req, res: Response) => {
    const row = await getPurchaseOrderById(req.params.id);
    if (!row) {
      res.status(404).json({ success: false, error: 'Not found' });
      return;
    }
    res.json({ success: true, data: row });
  })
);

router.post(
  '/',
  requirePermission('purchase_orders:write', 'sales_orders:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await createPurchaseOrder(req.body, req.user?.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'purchase_orders',
      entityType: 'purchase_order',
      entityId: row!.id,
      entityReference: row!.docNo,
      page: 'purchases',
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:id',
  requirePermission('purchase_orders:write', 'sales_orders:write'),
  asyncHandler(async (req, res: Response) => {
    res.json({ success: true, data: await updatePurchaseOrder(req.params.id, req.body) });
  })
);

router.post(
  '/:id/post',
  requirePermission('purchase_orders:write', 'sales_orders:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    res.json({
      success: true,
      data: await postPurchaseOrder(req.params.id, req.user?.username || req.user?.id),
    });
  })
);

router.post(
  '/:id/cancel',
  requirePermission('purchase_orders:write', 'sales_orders:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    res.json({
      success: true,
      data: await cancelPurchaseOrder(req.params.id, req.user?.username || req.user?.id),
    });
  })
);

router.delete(
  '/:id',
  requirePermission('purchase_orders:write', 'sales_orders:write'),
  asyncHandler(async (req, res: Response) => {
    await deletePurchaseOrder(req.params.id);
    res.json({ success: true });
  })
);

export default router;
