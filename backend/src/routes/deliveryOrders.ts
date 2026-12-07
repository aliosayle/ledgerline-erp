import { Router, Response } from 'express';
import {
  cancelDeliveryOrder,
  confirmDeliveryOrder,
  createDeliveryOrder,
  deleteDeliveryOrder,
  getDeliveryOrderById,
  getSalesOrderFulfillment,
  listDeliveryOrders,
  postDeliveryOrder,
  updateDeliveryOrder,
} from '../services/deliveryOrderService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import { hasEffectivePermission } from '../services/effectiveAccessService';
import { assertSiteCodesInScope } from '../utils/scopeAssert';

const router = Router();
router.use(authenticateToken);

function deny(res: Response) {
  res.status(403).json({
    success: false,
    error: 'Insufficient permissions',
    code: 'PERMISSION_DENIED',
  });
}

function requireDoVerb(...verbs: string[]) {
  return (req: AuthRequest, res: Response, next: () => void) => {
    if (!req.access || !req.user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }
    const names = verbs.map((v) =>
      v.includes(':') ? v : (`delivery_orders:${v}` as string)
    );
    if (!hasEffectivePermission(req.access, ...names)) {
      deny(res);
      return;
    }
    next();
  };
}

router.get(
  '/',
  requireDoVerb('view_list'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const pendingOnly =
      req.query.pendingOnly === '1' ||
      req.query.pendingOnly === 'true' ||
      req.query.status === 'pending_depot';
    const data = await listDeliveryOrders({
      sourceOrderId:
        typeof req.query.sourceOrderId === 'string' ? req.query.sourceOrderId : null,
      status: typeof req.query.status === 'string' ? req.query.status : null,
      site: typeof req.query.site === 'string' ? req.query.site : null,
      pendingOnly,
      limit: req.query.limit ? Number(req.query.limit) : 200,
    });
    res.json({ success: true, data });
  })
);

router.get(
  '/fulfillment/:orderId',
  requireDoVerb('view_list', 'sales_orders:view_detail', 'sales_orders:read'),
  asyncHandler(async (req, res: Response) => {
    const data = await getSalesOrderFulfillment(req.params.orderId);
    if (!data) {
      res.status(404).json({ success: false, error: 'Sales order not found' });
      return;
    }
    res.json({ success: true, data });
  })
);

router.get(
  '/:id',
  requireDoVerb('view_detail'),
  asyncHandler(async (req, res: Response) => {
    const row = await getDeliveryOrderById(req.params.id);
    if (!row) {
      res.status(404).json({ success: false, error: 'Delivery order not found' });
      return;
    }
    res.json({ success: true, data: row });
  })
);

router.post(
  '/',
  requireDoVerb('create'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (req.body?.site) {
      await assertSiteCodesInScope(req.access, [String(req.body.site)]);
    }
    const row = await createDeliveryOrder(req.body, req.user?.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'delivery_orders',
      entityType: 'delivery_order',
      entityId: row!.id,
      entityReference: row!.docNo || row!.id,
      page: 'delivery-orders',
      newValue: {
        docNo: row!.docNo,
        sourceOrderId: row!.sourceOrderId,
        site: row!.site,
      },
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:id',
  requireDoVerb('edit'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (req.body?.site) {
      await assertSiteCodesInScope(req.access, [String(req.body.site)]);
    }
    const row = await updateDeliveryOrder(req.params.id, req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'delivery_orders',
      entityType: 'delivery_order',
      entityId: row!.id,
      entityReference: row!.docNo || row!.id,
      page: 'delivery-orders',
      newValue: req.body,
    });
    res.json({ success: true, data: row });
  })
);

router.post(
  '/:id/post',
  requireDoVerb('post'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const existing = await getDeliveryOrderById(req.params.id);
    if (existing?.site) {
      await assertSiteCodesInScope(req.access, [String(existing.site)]);
    }
    const row = await postDeliveryOrder(req.params.id, req.user?.username || req.user?.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'post',
      actionCategory: 'delivery_orders',
      entityType: 'delivery_order',
      entityId: row!.id,
      entityReference: row!.docNo || row!.id,
      page: 'delivery-orders',
      newValue: { status: row!.status, postedAt: row!.postedAt },
    });
    res.json({ success: true, data: row });
  })
);

router.post(
  '/:id/confirm',
  requireDoVerb('confirm'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const existing = await getDeliveryOrderById(req.params.id);
    if (existing?.site) {
      await assertSiteCodesInScope(req.access, [String(existing.site)]);
    }
    const row = await confirmDeliveryOrder(
      req.params.id,
      req.user?.username || req.user?.id
    );
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'confirm',
      actionCategory: 'delivery_orders',
      entityType: 'delivery_order',
      entityId: row!.id,
      entityReference: row!.docNo || row!.id,
      page: 'delivery-orders',
      newValue: { status: row!.status, confirmedAt: row!.confirmedAt },
    });
    res.json({ success: true, data: row });
  })
);

router.post(
  '/:id/cancel',
  requireDoVerb('edit', 'post'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await cancelDeliveryOrder(req.params.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'cancel',
      actionCategory: 'delivery_orders',
      entityType: 'delivery_order',
      entityId: row!.id,
      entityReference: row!.docNo || row!.id,
      page: 'delivery-orders',
      newValue: { status: row!.status },
    });
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:id',
  requireDoVerb('delete'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await deleteDeliveryOrder(req.params.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'delete',
      actionCategory: 'delivery_orders',
      entityType: 'delivery_order',
      entityId: req.params.id,
      page: 'delivery-orders',
    });
    res.json({ success: true });
  })
);

export default router;
