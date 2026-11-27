import { Router, Response } from 'express';
import { listLookupValues } from '../services/lookupService';
import { authenticateToken, requirePermission } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();
router.use(authenticateToken);

router.get(
  '/:kind',
  requirePermission('accounts:read', 'vouchers:read', 'sales_orders:read'),
  asyncHandler(async (req, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : null;
    res.json({
      success: true,
      data: await listLookupValues(req.params.kind, q),
    });
  })
);

export default router;
