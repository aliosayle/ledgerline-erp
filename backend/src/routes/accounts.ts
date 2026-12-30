import { Router, Response } from 'express';
import {
  listAccounts,
  getAccountById,
  searchAccounts,
  createAccount,
  updateAccount,
  deleteAccount,
  setAccountActive,
} from '../services/accountService';
import {
  getMovementStats,
  listAccountMovements,
} from '../services/accountMovementService';
import { getCoaAccountView } from '../services/coaAccountViewService';
import { buildAccountStatementPdf } from '../services/accountStatementPdfService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import {
  assertEntityInScope,
  resolveAccountScopeIds,
  resolveAccountScopeIdsForPurpose,
  scopeDeniedError,
  type AccountScopePurpose,
} from '../services/effectiveAccessService';
import { clampViewFrom } from '../services/timeWindowService';

const router = Router();
router.use(authenticateToken);

function purposeFromQuery(req: AuthRequest): AccountScopePurpose {
  const raw = typeof req.query.scope === 'string' ? req.query.scope : 'view';
  return raw === 'transact' ? 'transact' : 'view';
}

router.get(
  '/',
  requirePermission('accounts:view_list', 'accounts:view_detail', 'accounts:read'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const purpose = purposeFromQuery(req);
    const allowed = req.access
      ? await resolveAccountScopeIdsForPurpose(req.access, purpose)
      : new Set<string>();
    res.json({ success: true, data: await listAccounts({ allowedAccountIds: allowed }) });
  })
);

router.get(
  '/search',
  requirePermission('accounts:view_list', 'accounts:view_detail', 'accounts:read'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const purpose = purposeFromQuery(req);
    const allowed = req.access
      ? await resolveAccountScopeIdsForPurpose(req.access, purpose)
      : new Set<string>();
    const postableOnly =
      req.query.postableOnly === '1' ||
      req.query.postableOnly === 'true' ||
      req.query.postable === '1' ||
      req.query.postable === 'true';
    const activeOnlyExplicit =
      req.query.activeOnly === '1' ||
      req.query.activeOnly === 'true' ||
      req.query.activeOnly === '0' ||
      req.query.activeOnly === 'false'
        ? req.query.activeOnly === '1' || req.query.activeOnly === 'true'
        : undefined;
    const data = await searchAccounts({
      q: typeof req.query.q === 'string' ? req.query.q : '',
      limit: req.query.limit ? Number(req.query.limit) : 40,
      excludeId: typeof req.query.excludeId === 'string' ? req.query.excludeId : null,
      postableOnly,
      activeOnly: activeOnlyExplicit,
      allowedAccountIds: allowed,
    });
    res.json({ success: true, data });
  })
);

router.get(
  '/movements/stats',
  // Orthogonal: movement stats need history verb, not mere CoA view.
  requirePermission(
    'account_movements:view_list',
    'account_movements:view_history',
    'accounts:view_balance'
  ),
  asyncHandler(async (_req, res: Response) => {
    res.json({ success: true, data: await getMovementStats() });
  })
);

router.get(
  '/:id/movements',
  requirePermission(
    'account_movements:view_list',
    'account_movements:view_detail',
    'account_movements:view_history'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!req.access) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }
    const inScope = await assertEntityInScope(req.access, 'account', req.params.id);
    if (!inScope) {
      res.status(403).json({
        success: false,
        error: 'Account out of scope',
        code: 'SCOPE_DENIED',
      });
      return;
    }

    const sort = typeof req.query.sort === 'string' ? req.query.sort : '';
    const [sortField, sortDir] = sort.includes(':') ? sort.split(':') : [sort, 'asc'];
    const clamped = clampViewFrom(
      req.access,
      'accounts',
      typeof req.query.from === 'string' ? req.query.from : null
    );
    const data = await listAccountMovements({
      accountId: req.params.id,
      includeChildren:
        req.query.includeChildren === '1' || req.query.includeChildren === 'true',
      from: clamped.from,
      to: typeof req.query.to === 'string' ? req.query.to : null,
      q: typeof req.query.q === 'string' ? req.query.q : null,
      skip: req.query.skip ? Number(req.query.skip) : 0,
      take: req.query.take ? Number(req.query.take) : 100,
      sortField: sortField || 'entryDate',
      sortOrder: sortDir === 'desc' ? 'desc' : 'asc',
      // Intersect includeChildren expansion with user allowlist inside service when provided
      allowedAccountIds: await resolveAccountScopeIds(req.access),
      openingFromFullHistory: true,
    });
    if (!data.account) {
      res.status(404).json({ success: false, error: 'Account not found' });
      return;
    }
    res.json({
      success: true,
      ...data,
      meta: {
        viewFrom: clamped.viewFrom,
        viewHistoryDays: clamped.viewHistoryDays,
      },
    });
  })
);

router.get(
  '/:id/coa-view',
  requirePermission(
    'account_movements:view_list',
    'account_movements:view_detail',
    'account_movements:view_history'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!req.access) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }
    const inScope = await assertEntityInScope(req.access, 'account', req.params.id);
    if (!inScope) {
      res.status(403).json({
        success: false,
        error: 'Account out of scope',
        code: 'SCOPE_DENIED',
      });
      return;
    }
    const view = typeof req.query.view === 'string' ? req.query.view : '';
    try {
      const data = await getCoaAccountView(req.params.id, view);
      if (!data) {
        res.status(404).json({ success: false, error: 'Account not found' });
        return;
      }
      res.json({ success: true, ...data });
    } catch (err: any) {
      const status = Number(err?.status) || 500;
      res.status(status).json({ success: false, error: err?.message || 'Failed to load view' });
    }
  })
);

const statementPdfPerms = requirePermission(
  'reports:account_statement',
  'account_movements:view_history',
  'account_movements:view_list',
  'accounts:view_balance'
);

function parseIdsParam(raw: unknown): string[] | null {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v || '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return null;
}

async function handleStatementPdf(req: AuthRequest, res: Response) {
  if (!req.access) {
    res.status(401).json({ success: false, error: 'Authentication required' });
    return;
  }
  const inScope = await assertEntityInScope(req.access, 'account', req.params.id);
  if (!inScope) {
    res.status(403).json({
      success: false,
      error: 'Account out of scope',
      code: 'SCOPE_DENIED',
    });
    return;
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
    string,
    unknown
  >;
  const includeChildren =
    body.includeChildren === true ||
    body.includeChildren === 1 ||
    body.includeChildren === '1' ||
    body.includeChildren === 'true' ||
    req.query.includeChildren === '1' ||
    req.query.includeChildren === 'true';
  const rawFrom =
    typeof body.from === 'string'
      ? body.from
      : typeof req.query.from === 'string'
        ? req.query.from
        : null;
  const clamped = clampViewFrom(req.access, 'accounts', rawFrom);
  const from = clamped.from;
  const to =
    typeof body.to === 'string'
      ? body.to
      : typeof req.query.to === 'string'
        ? req.query.to
        : null;
  const q =
    typeof body.q === 'string'
      ? body.q
      : typeof req.query.q === 'string'
        ? req.query.q
        : null;
  const ids = parseIdsParam(body.ids) || parseIdsParam(req.query.ids);
  const filterNote =
    typeof body.filterNote === 'string'
      ? body.filterNote
      : typeof req.query.filterNote === 'string'
        ? req.query.filterNote
        : null;

  try {
    const result = await buildAccountStatementPdf({
      accountId: req.params.id,
      includeChildren,
      from,
      to,
      q,
      ids,
      filterNote,
      allowedAccountIds: await resolveAccountScopeIds(req.access),
    });
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'export',
      actionCategory: 'accounts',
      entityType: 'account',
      entityId: req.params.id,
      entityReference: result.accountCode,
      page: 'accounts',
      newValue: {
        kind: 'account_statement_pdf',
        from: from || null,
        to: to || null,
        includeChildren: includeChildren || null,
        gridFiltered: Boolean(ids?.length),
        idCount: ids?.length || 0,
      },
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.filename.replace(/"/g, '')}"`
    );
    res.send(result.buffer);
  } catch (err: any) {
    const status = Number(err?.status) || 500;
    res.status(status).json({
      success: false,
      error: err?.message || 'Failed to generate statement',
      code: err?.code,
    });
  }
}

router.get('/:id/statement.pdf', statementPdfPerms, asyncHandler(handleStatementPdf));
router.post('/:id/statement.pdf', statementPdfPerms, asyncHandler(handleStatementPdf));

router.post(
  '/:id/deactivate',
  requirePermission('accounts:edit', 'accounts:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (req.access) {
      const ok = await assertEntityInScope(req.access, 'account', req.params.id);
      if (!ok) throw scopeDeniedError('Account out of scope');
    }
    const row = await setAccountActive(req.params.id, false);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'accounts',
      entityType: 'account',
      entityId: row.id,
      entityReference: row.code,
      page: 'accounts',
      newValue: { isActive: false },
    });
    res.json({ success: true, data: row });
  })
);

router.post(
  '/:id/activate',
  requirePermission('accounts:edit', 'accounts:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (req.access) {
      const ok = await assertEntityInScope(req.access, 'account', req.params.id);
      if (!ok) throw scopeDeniedError('Account out of scope');
    }
    const row = await setAccountActive(req.params.id, true);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'accounts',
      entityType: 'account',
      entityId: row.id,
      entityReference: row.code,
      page: 'accounts',
      newValue: { isActive: true },
    });
    res.json({ success: true, data: row });
  })
);

router.get(
  '/:id',
  requirePermission('accounts:view_list', 'accounts:view_detail', 'accounts:read'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (req.access) {
      const purpose = purposeFromQuery(req);
      const entityType = purpose === 'transact' ? 'account_transact' : 'account';
      const ok = await assertEntityInScope(req.access, entityType, req.params.id);
      if (!ok) {
        res.status(403).json({
          success: false,
          error:
            purpose === 'transact'
              ? 'Account not allowed for create/post'
              : 'Account out of scope',
          code: 'SCOPE_DENIED',
        });
        return;
      }
    }
    const row = await getAccountById(req.params.id);
    if (!row) {
      res.status(404).json({ success: false, error: 'Account not found' });
      return;
    }
    res.json({ success: true, data: row });
  })
);

router.post(
  '/',
  requirePermission('accounts:create', 'accounts:edit', 'accounts:delete', 'accounts:write'),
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
  requirePermission('accounts:create', 'accounts:edit', 'accounts:delete', 'accounts:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (req.access) {
      const ok = await assertEntityInScope(req.access, 'account', req.params.id);
      if (!ok) throw scopeDeniedError('Account out of scope');
    }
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
  requirePermission('accounts:create', 'accounts:edit', 'accounts:delete', 'accounts:write'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (req.access) {
      const ok = await assertEntityInScope(req.access, 'account', req.params.id);
      if (!ok) throw scopeDeniedError('Account out of scope');
    }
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
