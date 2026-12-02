import { Router, Response } from 'express';
import {
  listCurrencies,
  createCurrency,
  updateCurrency,
  deleteCurrency,
  listCurrencyRateHistory,
} from '../services/currencyService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();
router.use(authenticateToken);

function actorFrom(req: AuthRequest) {
  return {
    userId: req.user?.id || null,
    username: req.user?.username || req.tokenPayload?.username || null,
  };
}

router.get(
  '/',
  requirePermission('currencies:view_list', 'currencies:read'),
  asyncHandler(async (_req, res: Response) => {
    res.json({ success: true, data: await listCurrencies() });
  })
);

router.get(
  '/:id/history',
  requirePermission('currencies:view_list', 'currencies:read'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const rows = await listCurrencyRateHistory(req.params.id);
    res.json({ success: true, data: rows });
  })
);

router.post(
  '/',
  requirePermission('currencies:create', 'currencies:edit', 'currencies:delete', 'currencies:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await createCurrency(req.body, actorFrom(req));
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'currencies',
      entityType: 'currency',
      entityId: row.id,
      entityReference: row.code,
      page: 'currencies',
      newValue: row,
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:id',
  requirePermission('currencies:create', 'currencies:edit', 'currencies:delete', 'currencies:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await updateCurrency(req.params.id, req.body, actorFrom(req));
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'currencies',
      entityType: 'currency',
      entityId: row.id,
      entityReference: row.code,
      page: 'currencies',
      newValue: req.body,
    });
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:id',
  requirePermission('currencies:create', 'currencies:edit', 'currencies:delete', 'currencies:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await deleteCurrency(req.params.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'delete',
      actionCategory: 'currencies',
      entityType: 'currency',
      entityId: req.params.id,
      page: 'currencies',
    });
    res.json({ success: true });
  })
);

export default router;
