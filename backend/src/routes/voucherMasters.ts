import { Router, Response, NextFunction } from 'express';
import {
  listMasters,
  getMasterById,
  createMaster,
  updateMaster,
  deleteMaster,
  isKind,
} from '../services/voucherMasterService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import { resolveMasterScopeIds, scopeDeniedError } from '../services/effectiveAccessService';

const router = Router();
router.use(authenticateToken);

const KIND_RESOURCE: Record<string, string> = {
  jobs: 'masters_jobs',
  departments: 'masters_departments',
  contacts: 'masters_contacts',
  transaction_scopes: 'masters_scopes',
};

const KIND_ENTITY: Partial<Record<string, 'department' | 'job' | 'contact'>> = {
  jobs: 'job',
  departments: 'department',
  contacts: 'contact',
};

function requireMasterRead(req: AuthRequest, res: Response, next: NextFunction): void {
  const kind = String(req.params.kind || '');
  const resource = KIND_RESOURCE[kind] || 'masters';
  return requirePermission(`${resource}:view_list`, 'masters:read')(req, res, next);
}

function requireMasterCreate(req: AuthRequest, res: Response, next: NextFunction): void {
  const kind = String(req.params.kind || '');
  const resource = KIND_RESOURCE[kind] || 'masters';
  return requirePermission(`${resource}:create`, 'masters:write')(req, res, next);
}

function requireMasterEdit(req: AuthRequest, res: Response, next: NextFunction): void {
  const kind = String(req.params.kind || '');
  const resource = KIND_RESOURCE[kind] || 'masters';
  return requirePermission(`${resource}:edit`, 'masters:write')(req, res, next);
}

function requireMasterDelete(req: AuthRequest, res: Response, next: NextFunction): void {
  const kind = String(req.params.kind || '');
  const resource = KIND_RESOURCE[kind] || 'masters';
  return requirePermission(`${resource}:delete`, 'masters:write')(req, res, next);
}

async function resolveKindAllowedIds(req: AuthRequest, kind: string) {
  const entity = KIND_ENTITY[kind];
  if (!entity || !req.access) return undefined;
  return resolveMasterScopeIds(req.access, entity);
}

async function assertMasterIdInScope(req: AuthRequest, kind: string, id: string) {
  const entity = KIND_ENTITY[kind];
  if (!entity || !req.access) return;
  const allowed = await resolveMasterScopeIds(req.access, entity);
  if (allowed === null) return;
  if (!allowed.has(id)) throw scopeDeniedError(`${entity} out of scope`);
}

router.get(
  '/:kind',
  requireMasterRead,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!isKind(req.params.kind)) {
      res.status(400).json({ success: false, error: 'Unknown master kind' });
      return;
    }
    const allowedIds = await resolveKindAllowedIds(req, req.params.kind);
    res.json({
      success: true,
      data: await listMasters(req.params.kind, { allowedIds }),
    });
  })
);

router.post(
  '/:kind',
  requireMasterCreate,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const kind = req.params.kind;
    if (!isKind(kind)) {
      res.status(400).json({ success: false, error: 'Unknown master kind' });
      return;
    }
    // Creating a new master row is allowed with create verb; scope applies to existing picks.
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
  requireMasterEdit,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const kind = req.params.kind;
    if (!isKind(kind)) {
      res.status(400).json({ success: false, error: 'Unknown master kind' });
      return;
    }
    await assertMasterIdInScope(req, kind, req.params.id);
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
  requireMasterDelete,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const kind = req.params.kind;
    if (!isKind(kind)) {
      res.status(400).json({ success: false, error: 'Unknown master kind' });
      return;
    }
    await assertMasterIdInScope(req, kind, req.params.id);
    const existing = await getMasterById(kind, req.params.id);
    if (!existing) {
      res.status(404).json({ success: false, error: 'Not found' });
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
