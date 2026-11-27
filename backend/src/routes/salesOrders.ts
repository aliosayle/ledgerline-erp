import { Router, Response } from 'express';
import {
  cancelSalesOrder,
  createSalesOrder,
  deleteSalesOrder,
  getSalesOrderById,
  listSalesOrders,
  postSalesOrder,
  updateSalesOrder,
} from '../services/salesOrderService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();
router.use(authenticateToken);

router.get(
  '/',
  requirePermission('sales_orders:read'),
  asyncHandler(async (req, res: Response) => {
    const data = await listSalesOrders({
      customerAccountId:
        typeof req.query.customerAccountId === 'string' ? req.query.customerAccountId : null,
      customerCode: typeof req.query.customerCode === 'string' ? req.query.customerCode : null,
      docType: typeof req.query.docType === 'string' ? req.query.docType : 'sales_order',
      status: typeof req.query.status === 'string' ? req.query.status : null,
      limit: req.query.limit ? Number(req.query.limit) : 200,
    });
    res.json({ success: true, data });
  })
);

router.get(
  '/:id',
  requirePermission('sales_orders:read'),
  asyncHandler(async (req, res: Response) => {
    const row = await getSalesOrderById(req.params.id);
    if (!row) {
      res.status(404).json({ success: false, error: 'Sales order not found' });
      return;
    }
    res.json({ success: true, data: row });
  })
);

router.post(
  '/',
  requirePermission('sales_orders:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await createSalesOrder(req.body, req.user?.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'sales_orders',
      entityType: 'sales_order',
      entityId: row!.id,
      entityReference: row!.docNo || row!.id,
      page: 'sales-orders',
      newValue: { docNo: row!.docNo, customerCode: row!.customerCode, netAmt: row!.netAmt },
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:id',
  requirePermission('sales_orders:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await updateSalesOrder(req.params.id, req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'sales_orders',
      entityType: 'sales_order',
      entityId: row!.id,
      entityReference: row!.docNo || row!.id,
      page: 'sales-orders',
      newValue: req.body,
    });
    res.json({ success: true, data: row });
  })
);

router.post(
  '/:id/post',
  requirePermission('sales_orders:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await postSalesOrder(req.params.id, req.user?.username || req.user?.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'post',
      actionCategory: 'sales_orders',
      entityType: 'sales_order',
      entityId: row!.id,
      entityReference: row!.docNo || row!.id,
      page: 'sales-orders',
      newValue: {
        status: row!.status,
        postedJournalId: row!.postedJournalId,
        netAmt: row!.netAmt,
      },
    });
    res.json({ success: true, data: row });
  })
);

router.post(
  '/:id/cancel',
  requirePermission('sales_orders:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await cancelSalesOrder(req.params.id, req.user?.username || req.user?.id);
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:id',
  requirePermission('sales_orders:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await deleteSalesOrder(req.params.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'delete',
      actionCategory: 'sales_orders',
      entityType: 'sales_order',
      entityId: req.params.id,
      page: 'sales-orders',
    });
    res.json({ success: true });
  })
);

export default router;
