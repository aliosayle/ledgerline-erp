import { Router, Response } from 'express';
import {
  listMasters,
  createMaster,
  updateMaster,
  deleteMaster,
  isKind,
} from '../services/voucherMasterService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();
router.use(authenticateToken);

router.get(
  '/:kind',
  requirePermission('masters:read', 'accounts:read'),
  asyncHandler(async (req, res: Response) => {
    if (!isKind(req.params.kind)) {
      res.status(400).json({ success: false, error: 'Unknown master kind' });
      return;
    }
    res.json({ success: true, data: await listMasters(req.params.kind) });
  })
);

router.post(
  '/:kind',
  requirePermission('masters:write', 'accounts:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const kind = req.params.kind;
    if (!isKind(kind)) {
      res.status(400).json({ success: false, error: 'Unknown master kind' });
      return;
    }
    const row = await createMaster(kind, req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'masters',
      entityType: kind,
      entityId: row.id,
      entityReference: row.name,
      page: kind,
      newValue: row,
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:kind/:id',
  requirePermission('masters:write', 'accounts:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const kind = req.params.kind;
    if (!isKind(kind)) {
      res.status(400).json({ success: false, error: 'Unknown master kind' });
      return;
    }
    const row = await updateMaster(kind, req.params.id, req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'masters',
      entityType: kind,
      entityId: row.id,
      entityReference: row.name,
      page: kind,
      newValue: req.body,
    });
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:kind/:id',
  requirePermission('masters:write', 'accounts:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const kind = req.params.kind;
    if (!isKind(kind)) {
      res.status(400).json({ success: false, error: 'Unknown master kind' });
      return;
    }
    await deleteMaster(kind, req.params.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'delete',
      actionCategory: 'masters',
      entityType: kind,
      entityId: req.params.id,
      page: kind,
    });
    res.json({ success: true });
  })
);

export default router;
