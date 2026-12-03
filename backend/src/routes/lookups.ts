import { Router, Response } from 'express';
import { listLookupValues, KINDS, type LookupKind } from '../services/lookupService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import { resolveMasterScopeNames } from '../services/effectiveAccessService';

const router = Router();
router.use(authenticateToken);

const LOOKUP_ENTITY: Partial<Record<LookupKind, 'department' | 'job' | 'contact'>> = {
  jobs: 'job',
  departments: 'department',
  contacts: 'contact',
};

router.get(
  '/:kind',
  requirePermission(
    'accounts:view_list',
    'accounts:read',
    'vouchers:view_list',
    'vouchers:read',
    'sales_orders:view_list',
    'sales_orders:read',
    'journals:view_list',
    'journals:read',
    'masters_jobs:view_list',
    'masters_departments:view_list',
    'masters_contacts:view_list',
    'masters_scopes:view_list',
    'masters:read',
    // Stock Transaction modal (Depart / Contact / Job lookups)
    'stock_ops:view_list',
    'stock_ops:transfer',
    'stock_ops:adjust',
    'stock_ops:opening',
    'stock:view_list',
    'stock:read'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const kind = req.params.kind;
    if (!(KINDS as readonly string[]).includes(kind)) {
      res.status(400).json({ success: false, error: 'Unknown lookup kind' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q : null;
    const entity = LOOKUP_ENTITY[kind as LookupKind];
    let allowedNames: Set<string> | null | undefined;
    if (entity && req.access) {
      allowedNames = await resolveMasterScopeNames(req.access, entity);
    }
    res.json({
      success: true,
      data: await listLookupValues(kind, q, { allowedNames }),
    });
  })
);

export default router;
