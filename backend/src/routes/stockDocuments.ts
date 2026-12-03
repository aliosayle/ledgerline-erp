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
import {
  assertSiteCodesInScope,
  assertStockItemCodesInScope,
  stockDocumentItemCodes,
  stockDocumentSiteCodes,
} from '../utils/scopeAssert';
import {
  assertCreateBackdate,
  assertUpdateMaxAge,
  assertUpdateWithOptionalNewDate,
} from '../services/timeWindowService';

const router = Router();
router.use(authenticateToken);

const STOCK_OPS_VIEW = [
  'stock_ops:view_list',
  'stock:view_list',
  'stock:read',
] as const;

const STOCK_OPS_WRITE = [
  'stock_ops:create',
  'stock_ops:edit',
  'stock_ops:transfer',
  'stock_ops:adjust',
  'stock_ops:opening',
  'stock_ops:post',
  'stock:write',
] as const;

async function assertDocLinesInScope(req: AuthRequest, body: any, existing?: any) {
  const codes = [
    ...stockDocumentItemCodes(body),
    ...((existing?.lines || []).map((l: any) => String(l.itemCode || '').trim()).filter(Boolean) as string[]),
  ];
  await assertStockItemCodesInScope(req.access, [...new Set(codes)]);
  await assertSiteCodesInScope(req.access, stockDocumentSiteCodes(body, existing));
}

router.get(
  '/',
  requirePermission(...STOCK_OPS_VIEW),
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
  requirePermission(...STOCK_OPS_VIEW),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await getStockDocumentById(req.params.id);
    if (!row) {
      res.status(404).json({ success: false, error: 'Not found' });
      return;
    }
    await assertDocLinesInScope(req, {}, row);
    res.json({ success: true, data: row });
  })
);

router.post(
  '/',
  requirePermission(...STOCK_OPS_WRITE),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    assertCreateBackdate(req.access, 'stock', req.body?.docDate, { label: 'document date' });
    await assertDocLinesInScope(req, req.body);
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
  requirePermission(...STOCK_OPS_WRITE),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await assertDocLinesInScope(req, req.body);
    const existing = await getStockDocumentById(req.params.id);
    if (existing) {
      assertUpdateWithOptionalNewDate(req.access, 'stock', existing.docDate, req.body?.docDate);
    }
    const row = await updateStockDocument(req.params.id, req.body, {
      postedBy: req.user?.username || req.user?.id,
    });
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'stock',
      entityType: 'stock_document',
      entityId: row!.id,
      entityReference: row!.docNo || row!.id,
      page: 'stock',
    });
    res.json({ success: true, data: row });
  })
);

router.post(
  '/:id/post',
  requirePermission(...STOCK_OPS_WRITE),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const existing = await getStockDocumentById(req.params.id);
    if (existing) {
      await assertDocLinesInScope(req, {}, existing);
      assertUpdateMaxAge(req.access, 'stock', existing.docDate, { label: 'document' });
      assertCreateBackdate(req.access, 'stock', existing.docDate, { label: 'document date' });
    }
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
  requirePermission(...STOCK_OPS_WRITE),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const existing = await getStockDocumentById(req.params.id);
    if (existing) await assertDocLinesInScope(req, {}, existing);
    await deleteStockDocument(req.params.id);
    res.json({ success: true });
  })
);

export default router;
