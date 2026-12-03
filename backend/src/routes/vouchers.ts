import { Router, Response } from 'express';
import {
  createVoucher,
  deleteVoucher,
  getVoucherById,
  listVouchers,
  postVoucher,
  updateVoucher,
} from '../services/voucherService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import {
  assertEntityInScope,
  resolveAccountScopeIds,
  scopeDeniedError,
} from '../services/effectiveAccessService';
import {
  assertAccountsInScope,
  assertAccountsTransactInScope,
  assertDocMasterFieldsInScope,
  voucherAccountIds,
} from '../utils/scopeAssert';
import {
  assertCreateBackdate,
  assertUpdateMaxAge,
  assertUpdateWithOptionalNewDate,
} from '../services/timeWindowService';

const router = Router();
router.use(authenticateToken);

router.get(
  '/',
  requirePermission('vouchers:view_list', 'vouchers:view_detail', 'vouchers:read'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    // Global scopes + optional page_resource='vouchers' rows.
    const allowedPartyIds = req.access
      ? await resolveAccountScopeIds(req.access, 'vouchers')
      : new Set<string>();

    res.json({
      success: true,
      data: await listVouchers({
        partyAccountId: typeof req.query.partyAccountId === 'string' ? req.query.partyAccountId : null,
        docType: typeof req.query.docType === 'string' ? req.query.docType : null,
        limit: req.query.limit ? Number(req.query.limit) : 200,
        allowedPartyIds,
      }),
    });
  })
);

router.get(
  '/:id',
  requirePermission('vouchers:view_list', 'vouchers:view_detail', 'vouchers:read'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await getVoucherById(req.params.id);
    if (!row) {
      res.status(404).json({ success: false, error: 'Not found' });
      return;
    }
    if (req.access && row.partyAccountId) {
      const ok = await assertEntityInScope(req.access, 'account', row.partyAccountId);
      if (!ok) throw scopeDeniedError('Party account out of scope');
    }
    res.json({ success: true, data: row });
  })
);

router.post(
  '/',
  requirePermission('vouchers:create'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    // Party must be in transact scope; cash/contra use view scope (company banks).
    const party = req.body?.partyAccountId ? [String(req.body.partyAccountId)] : [];
    const all = voucherAccountIds(req.body);
    const nonParty = all.filter((id) => !party.includes(id));
    await assertAccountsTransactInScope(req.access, party);
    await assertAccountsInScope(req.access, nonParty);
    await assertDocMasterFieldsInScope(req.access, req.body);
    assertCreateBackdate(req.access, 'accounts', req.body?.voucherDate, {
      label: 'voucher date',
    });
    const row = await createVoucher(req.body, req.user?.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'vouchers',
      entityType: 'voucher',
      entityId: row!.id,
      entityReference: row!.docNo,
      page: 'vouchers',
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:id',
  requirePermission('vouchers:edit'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const party = req.body?.partyAccountId ? [String(req.body.partyAccountId)] : [];
    const all = voucherAccountIds(req.body);
    const nonParty = all.filter((id) => !party.includes(id));
    await assertAccountsTransactInScope(req.access, party);
    await assertAccountsInScope(req.access, nonParty);
    await assertDocMasterFieldsInScope(req.access, req.body);
    const existing = await getVoucherById(req.params.id);
    if (existing) {
      assertUpdateWithOptionalNewDate(
        req.access,
        'accounts',
        existing.voucherDate,
        req.body?.voucherDate
      );
    }
    const row = await updateVoucher(req.params.id, req.body);
    res.json({ success: true, data: row });
  })
);

router.post(
  '/:id/post',
  requirePermission('vouchers:post'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const existing = await getVoucherById(req.params.id);
    if (existing && req.access) {
      if (existing.partyAccountId) {
        await assertAccountsTransactInScope(req.access, [existing.partyAccountId]);
      }
      await assertAccountsInScope(
        req.access,
        [existing.cashAccountId, existing.cashAccount2Id].filter(Boolean) as string[]
      );
      assertUpdateMaxAge(req.access, 'accounts', existing.voucherDate, { label: 'voucher' });
      assertCreateBackdate(req.access, 'accounts', existing.voucherDate, {
        label: 'voucher date',
      });
    }
    const row = await postVoucher(req.params.id, req.user?.username || req.user?.id);
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:id',
  requirePermission('vouchers:delete'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await deleteVoucher(req.params.id);
    res.json({ success: true });
  })
);

export default router;
