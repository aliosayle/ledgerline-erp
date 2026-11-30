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

const router = Router();
router.use(authenticateToken);

router.get(
  '/',
  requirePermission(
    'vouchers:view_list',
    'vouchers:view_detail',
    'vouchers:read',
    'sales_orders:read',
    'accounts:read'
  ),
  asyncHandler(async (req, res: Response) => {
    res.json({
      success: true,
      data: await listVouchers({
        partyAccountId: typeof req.query.partyAccountId === 'string' ? req.query.partyAccountId : null,
        docType: typeof req.query.docType === 'string' ? req.query.docType : null,
        limit: req.query.limit ? Number(req.query.limit) : 200,
      }),
    });
  })
);

router.get(
  '/:id',
  requirePermission(
    'vouchers:view_list',
    'vouchers:view_detail',
    'vouchers:read',
    'sales_orders:read',
    'accounts:read'
  ),
  asyncHandler(async (req, res: Response) => {
    const row = await getVoucherById(req.params.id);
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
    'vouchers:create',
    'vouchers:edit',
    'vouchers:delete',
    'vouchers:post',
    'vouchers:write',
    'sales_orders:write'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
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
  requirePermission(
    'vouchers:create',
    'vouchers:edit',
    'vouchers:delete',
    'vouchers:post',
    'vouchers:write',
    'sales_orders:write'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await updateVoucher(req.params.id, req.body);
    res.json({ success: true, data: row });
  })
);

router.post(
  '/:id/post',
  requirePermission(
    'vouchers:create',
    'vouchers:edit',
    'vouchers:delete',
    'vouchers:post',
    'vouchers:write',
    'sales_orders:write'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await postVoucher(req.params.id, req.user?.username || req.user?.id);
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:id',
  requirePermission(
    'vouchers:create',
    'vouchers:edit',
    'vouchers:delete',
    'vouchers:post',
    'vouchers:write',
    'sales_orders:write'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await deleteVoucher(req.params.id);
    res.json({ success: true });
  })
);

export default router;
