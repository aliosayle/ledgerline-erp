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
import { buildSalesInvoicePrintPdf } from '../services/salesInvoicePrintPdfService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import { requireSalesDocVerb } from '../utils/formPermissions';
import {
  assertAccountsTransactInScope,
  assertDocMasterFieldsInScope,
} from '../utils/scopeAssert';

const router = Router();
router.use(authenticateToken);

router.get(
  '/',
  requireSalesDocVerb('view_list', 'query'),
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
  '/:id/print.pdf',
  requireSalesDocVerb('view_detail', 'existing'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const result = await buildSalesInvoicePrintPdf(req.params.id);
      await writeAuditLog({
        userId: req.user?.id,
        username: req.user?.username,
        action: 'export',
        actionCategory: 'sales_orders',
        entityType: 'sales_order',
        entityId: req.params.id,
        entityReference: result.docNo,
        page: 'sales-orders',
        newValue: { kind: 'sales_doc_pdf', docTitle: result.docTitle },
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${result.filename.replace(/"/g, '')}"`
      );
      res.send(result.buffer);
    } catch (err: any) {
      const status = Number(err?.status) || 500;
      res.status(status).json({
        success: false,
        error: err?.message || 'Failed to generate sales PDF',
        code: err?.code,
      });
    }
  })
);

router.get(
  '/:id',
  requireSalesDocVerb('view_detail', 'existing'),
  asyncHandler(async (req, res: Response) => {
    const row = (req as any).salesDoc || (await getSalesOrderById(req.params.id));
    if (!row) {
      res.status(404).json({ success: false, error: 'Sales order not found' });
      return;
    }
    res.json({ success: true, data: row });
  })
);

router.post(
  '/',
  requireSalesDocVerb('create', 'body'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (req.body?.customerAccountId) {
      await assertAccountsTransactInScope(req.access, [String(req.body.customerAccountId)]);
    }
    await assertDocMasterFieldsInScope(req.access, req.body);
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
  requireSalesDocVerb('edit', 'existing'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (req.body?.customerAccountId) {
      await assertAccountsTransactInScope(req.access, [String(req.body.customerAccountId)]);
    }
    await assertDocMasterFieldsInScope(req.access, req.body);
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
  requireSalesDocVerb('post', 'existing'),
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
  requireSalesDocVerb('edit', 'existing'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await cancelSalesOrder(req.params.id, req.user?.username || req.user?.id);
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:id',
  requireSalesDocVerb('delete', 'existing'),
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
