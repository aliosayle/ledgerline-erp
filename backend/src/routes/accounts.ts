import { Router, Response } from 'express';
import {
  listAccounts,
  createAccount,
  updateAccount,
  deleteAccount,
} from '../services/accountService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();
router.use(authenticateToken);

router.get(
  '/',
  requirePermission('accounts:read'),
  asyncHandler(async (_req, res: Response) => {
    res.json({ success: true, data: await listAccounts() });
  })
);

router.post(
  '/',
  requirePermission('accounts:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await createAccount(req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'accounts',
      entityType: 'account',
      entityId: row.id,
      entityReference: row.code,
      page: 'accounts',
      newValue: row,
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:id',
  requirePermission('accounts:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await updateAccount(req.params.id, req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'accounts',
      entityType: 'account',
      entityId: row.id,
      entityReference: row.code,
      page: 'accounts',
      newValue: req.body,
    });
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:id',
  requirePermission('accounts:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await deleteAccount(req.params.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'delete',
      actionCategory: 'accounts',
      entityType: 'account',
      entityId: req.params.id,
      page: 'accounts',
    });
    res.json({ success: true });
  })
);

export default router;
