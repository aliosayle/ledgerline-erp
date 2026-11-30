import { Router, Response, NextFunction } from 'express';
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

const KIND_RESOURCE: Record<string, string> = {
  jobs: 'masters_jobs',
  departments: 'masters_departments',
  contacts: 'masters_contacts',
  transaction_scopes: 'masters_scopes',
};

function requireMasterRead(req: AuthRequest, res: Response, next: NextFunction): void {
  const kind = String(req.params.kind || '');
  const resource = KIND_RESOURCE[kind] || 'masters';
  return requirePermission(`${resource}:view_list`, 'masters:read')(req, res, next);
}

function requireMasterWrite(req: AuthRequest, res: Response, next: NextFunction): void {
  const kind = String(req.params.kind || '');
  const resource = KIND_RESOURCE[kind] || 'masters';
  return requirePermission(
    `${resource}:create`,
    `${resource}:edit`,
    `${resource}:delete`,
    'masters:write'
  )(req, res, next);
}

router.get(
  '/:kind',
  requireMasterRead,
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
  requireMasterWrite,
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
      entityReference: row.code || row.name,
      page: 'masters',
      newValue: row,
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:kind/:id',
  requireMasterWrite,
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
      entityReference: row.code || row.name,
      page: 'masters',
      newValue: req.body,
    });
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:kind/:id',
  requireMasterWrite,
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
      page: 'masters',
    });
    res.json({ success: true });
  })
);

export default router;
