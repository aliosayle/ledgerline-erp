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
import {
  listStockMovements,
  resolveStockMovementDocument,
} from '../services/stockLedgerService';
import {
  listDistinctSiteCodes,
  listItemSites,
  listPendingTransfers,
} from '../services/stockSiteService';
import {
  listIntpriceSites,
  listItemSitePriceHistory,
  listItemSitePrices,
  upsertIntpriceSite,
  upsertItemSitePrice,
} from '../services/stockSitePriceService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import {
  resolveSiteScopeCodes,
  resolveStockItemScopeCodes,
  resolveStockItemScopeIds,
} from '../services/effectiveAccessService';
import {
  assertStockItemCodeInScope,
  assertStockItemIdInScope,
} from '../utils/scopeAssert';
import { clampViewFrom } from '../services/timeWindowService';

const router = Router();
router.use(authenticateToken);

const STOCK_VIEW = [
  'stock:view_list',
  'stock:view_detail',
  'stock:read',
  'sales_orders:read',
] as const;

const STOCK_WRITE = [
  'stock:create',
  'stock:edit',
  'stock:delete',
  'stock:write',
] as const;

const STOCK_HISTORY = [
  'stock_movements:view_list',
  'stock_movements:view_history',
] as const;

router.get(
  '/movements/resolve-document',
  requirePermission(...STOCK_HISTORY),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const doc = await resolveStockMovementDocument({
      docId: typeof req.query.docId === 'string' ? req.query.docId : null,
      docNo: typeof req.query.docNo === 'string' ? req.query.docNo : null,
      docFamily: typeof req.query.docFamily === 'string' ? req.query.docFamily : null,
      docType: typeof req.query.docType === 'string' ? req.query.docType : null,
    });
    res.json({ success: true, data: doc });
  })
);

router.get(
  '/movements',
  // Orthogonal: stock master view alone must not open movement history.
  requirePermission(...STOCK_HISTORY),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const allowedItemCodes = req.access
      ? await resolveStockItemScopeCodes(req.access)
      : new Set<string>();
    const { from: viewFrom, viewHistoryDays } = clampViewFrom(req.access, 'stock', null);
    const result = await listStockMovements({
      itemCode: typeof req.query.itemCode === 'string' ? req.query.itemCode : null,
      docId: typeof req.query.docId === 'string' ? req.query.docId : null,
      limit: req.query.limit ? Number(req.query.limit) : 200,
      allowedItemCodes,
      viewFrom,
      withRunningBalance: true,
      siteCode: typeof req.query.siteCode === 'string' ? req.query.siteCode : null,
    });
    res.json({
      success: true,
      data: result.rows,
      meta: { ...result.meta, viewHistoryDays },
    });
  })
);

router.get(
  '/by-code/:code/movements',
  requirePermission(...STOCK_HISTORY),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const code = decodeURIComponent(req.params.code);
    await assertStockItemCodeInScope(req.access, code);
    const allowedItemCodes = req.access
      ? await resolveStockItemScopeCodes(req.access)
      : new Set<string>();
    const { from: viewFrom, viewHistoryDays } = clampViewFrom(req.access, 'stock', null);
    // Product Statement: no artificial cap — omit limit (or limit=0) for full history.
    // Explicit positive ?limit= still honored (no 2000 ceiling in listStockMovements).
    const limitRaw = req.query.limit;
    const limit =
      limitRaw === undefined || limitRaw === null || limitRaw === ''
        ? null
        : Number(limitRaw);
    const result = await listStockMovements({
      itemCode: code,
      limit,
      allowedItemCodes,
      viewFrom,
      withRunningBalance: true,
      siteCode: typeof req.query.siteCode === 'string' ? req.query.siteCode : null,
    });
    res.json({
      success: true,
      data: result.rows,
      meta: { ...result.meta, viewHistoryDays },
    });
  })
);

router.get(
  '/sites/search',
  requirePermission(...STOCK_VIEW, 'stock_ops:view_list', 'stock_ops:transfer'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : null;
    const limit = req.query.limit ? Number(req.query.limit) : 80;
    let rows = await listDistinctSiteCodes(q, limit);
    if (req.access) {
      const allowed = await resolveSiteScopeCodes(req.access);
      if (allowed !== null) {
        rows = allowed.size ? rows.filter((r) => allowed.has(r.code)) : [];
      }
    }
    res.json({ success: true, data: rows });
  })
);

router.get(
  '/by-code/:code/sites',
  requirePermission(...STOCK_VIEW),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const code = decodeURIComponent(req.params.code);
    await assertStockItemCodeInScope(req.access, code);
    const allowedSiteCodes = req.access ? await resolveSiteScopeCodes(req.access) : null;
    const all = String(req.query.all || '').trim() === '1' || String(req.query.all || '').toLowerCase() === 'true';
    const data = await listItemSites(code, {
      allowedSiteCodes,
      nonzeroOnly: !all,
    });
    const totalOnHand = data.reduce((s, r) => s + (Number(r.qty) || 0), 0);
    res.json({
      success: true,
      data,
      meta: { totalOnHand, rowCount: data.length },
    });
  })
);

router.get(
  '/by-code/:code/pending-transfers',
  requirePermission(...STOCK_VIEW, 'stock_ops:view_list', 'stock_ops:transfer'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const code = decodeURIComponent(req.params.code);
    await assertStockItemCodeInScope(req.access, code);
    const data = await listPendingTransfers(code, req.query.limit ? Number(req.query.limit) : 200);
    res.json({ success: true, data });
  })
);

router.get(
  '/intprice-sites',
  requirePermission(...STOCK_VIEW),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const activeOnly = String(req.query.activeOnly ?? '1') !== '0';
    let rows = await listIntpriceSites({ activeOnly });
    if (req.access) {
      const allowed = await resolveSiteScopeCodes(req.access);
      if (allowed !== null) {
        rows = allowed.size ? rows.filter((r) => allowed.has(r.siteCode)) : [];
      }
    }
    res.json({ success: true, data: rows });
  })
);

router.post(
  '/intprice-sites',
  requirePermission(...STOCK_WRITE),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const id = await upsertIntpriceSite({
      siteCode: req.body?.siteCode,
      siteName: req.body?.siteName,
      isActive: req.body?.isActive,
      sortOrder: req.body?.sortOrder,
      source: req.body?.source || 'atlas',
    });
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'upsert',
      actionCategory: 'stock',
      entityType: 'stock_intprice_site',
      entityId: id,
      entityReference: req.body?.siteCode,
      page: 'stock',
      newValue: req.body,
    });
    res.status(201).json({ success: true, data: { id } });
  })
);

router.get(
  '/by-code/:code/site-prices',
  requirePermission(...STOCK_VIEW),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const code = decodeURIComponent(req.params.code);
    await assertStockItemCodeInScope(req.access, code);
    const allowedSiteCodes = req.access ? await resolveSiteScopeCodes(req.access) : null;
    res.json({
      success: true,
      data: await listItemSitePrices(code, { allowedSiteCodes }),
    });
  })
);

router.put(
  '/by-code/:code/site-prices/:siteCode',
  requirePermission(...STOCK_WRITE),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const code = decodeURIComponent(req.params.code);
    const siteCode = decodeURIComponent(req.params.siteCode);
    await assertStockItemCodeInScope(req.access, code);
    if (req.access) {
      const allowed = await resolveSiteScopeCodes(req.access);
      if (allowed !== null && !allowed.has(siteCode)) {
        res.status(403).json({ success: false, error: 'Site out of scope' });
        return;
      }
    }
    const row = await upsertItemSitePrice(
      {
        itemCode: code,
        siteCode,
        price: Number(req.body?.price),
        note: req.body?.note ?? null,
        historyNote: req.body?.historyNote ?? null,
      },
      { userId: req.user?.id, username: req.user?.username }
    );
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'stock',
      entityType: 'stock_site_price',
      entityId: row?.id,
      entityReference: `${code}@${siteCode}`,
      page: 'stock',
      newValue: { price: req.body?.price, note: req.body?.note },
    });
    res.json({ success: true, data: row });
  })
);

router.get(
  '/by-code/:code/site-price-history',
  requirePermission(...STOCK_VIEW),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const code = decodeURIComponent(req.params.code);
    await assertStockItemCodeInScope(req.access, code);
    const allowedSiteCodes = req.access ? await resolveSiteScopeCodes(req.access) : null;
    const siteCode = typeof req.query.siteCode === 'string' ? req.query.siteCode : null;
    const limit = req.query.limit ? Number(req.query.limit) : 500;
    res.json({
      success: true,
      data: await listItemSitePriceHistory(code, { siteCode, limit, allowedSiteCodes }),
    });
  })
);

router.get(
  '/',
  requirePermission(...STOCK_VIEW),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const allowedItemIds = req.access
      ? await resolveStockItemScopeIds(req.access)
      : new Set<string>();
    res.json({ success: true, data: await listStockItems({ allowedItemIds }) });
  })
);

router.get(
  '/search',
  requirePermission(...STOCK_VIEW),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const q = String(req.query.q ?? '');
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 40));
    const allowedItemIds = req.access
      ? await resolveStockItemScopeIds(req.access)
      : new Set<string>();
    res.json({
      success: true,
      data: await searchStockItems(q, limit, { allowedItemIds }),
    });
  })
);

router.get(
  '/by-code/:code',
  requirePermission(...STOCK_VIEW),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const code = decodeURIComponent(req.params.code);
    await assertStockItemCodeInScope(req.access, code);
    const row = await getStockItemByCode(code);
    if (!row) {
      res.status(404).json({ success: false, error: 'Stock item not found' });
      return;
    }
    res.json({ success: true, data: row });
  })
);

router.get(
  '/:id',
  requirePermission(...STOCK_VIEW),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await assertStockItemIdInScope(req.access, req.params.id);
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
  requirePermission(...STOCK_WRITE),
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
  requirePermission(...STOCK_WRITE),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await assertStockItemIdInScope(req.access, req.params.id);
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
  requirePermission(...STOCK_WRITE),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await assertStockItemIdInScope(req.access, req.params.id);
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
