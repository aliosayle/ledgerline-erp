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
import { authenticateToken, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import { requirePurchaseDocVerb } from '../utils/formPermissions';
import {
  assertAccountsTransactInScope,
  assertDocMasterFieldsInScope,
} from '../utils/scopeAssert';

const router = Router();
router.use(authenticateToken);

router.get(
  '/',
  requirePurchaseDocVerb('view_list', 'query'),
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
  requirePurchaseDocVerb('view_detail', 'existing'),
  asyncHandler(async (req, res: Response) => {
    const row = (req as any).purchaseDoc || (await getPurchaseOrderById(req.params.id));
    if (!row) {
      res.status(404).json({ success: false, error: 'Not found' });
      return;
    }
    res.json({ success: true, data: row });
  })
);

router.post(
  '/',
  requirePurchaseDocVerb('create', 'body'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (req.body?.supplierAccountId) {
      await assertAccountsTransactInScope(req.access, [String(req.body.supplierAccountId)]);
    }
    await assertDocMasterFieldsInScope(req.access, req.body);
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
  requirePurchaseDocVerb('edit', 'existing'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (req.body?.supplierAccountId) {
      await assertAccountsTransactInScope(req.access, [String(req.body.supplierAccountId)]);
    }
    await assertDocMasterFieldsInScope(req.access, req.body);
    res.json({ success: true, data: await updatePurchaseOrder(req.params.id, req.body) });
  })
);

router.post(
  '/:id/post',
  requirePurchaseDocVerb('post', 'existing'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    res.json({
      success: true,
      data: await postPurchaseOrder(req.params.id, req.user?.username || req.user?.id),
    });
  })
);

router.post(
  '/:id/cancel',
  requirePurchaseDocVerb('edit', 'existing'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    res.json({
      success: true,
      data: await cancelPurchaseOrder(req.params.id, req.user?.username || req.user?.id),
    });
  })
);

router.delete(
  '/:id',
  requirePurchaseDocVerb('delete', 'existing'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await deletePurchaseOrder(req.params.id);
    res.json({ success: true });
  })
);

export default router;
