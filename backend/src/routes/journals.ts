import { Router, Response } from 'express';
import {
  createJournal,
  deleteJournal,
  getJournalById,
  listJournals,
  postGlJournal,
  updateJournal,
} from '../services/journalService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import { assertAccountsInScope, journalAccountIds } from '../utils/scopeAssert';

const router = Router();
router.use(authenticateToken);

router.get(
  '/',
  requirePermission(
    'journals:view_list',
    'journals:view_detail',
    'journals:read',
    'accounts:read'
  ),
  asyncHandler(async (req, res: Response) => {
    res.json({
      success: true,
      data: await listJournals({
        docType: typeof req.query.docType === 'string' ? req.query.docType : null,
        limit: req.query.limit ? Number(req.query.limit) : 200,
      }),
    });
  })
);

router.get(
  '/:id',
  requirePermission(
    'journals:view_list',
    'journals:view_detail',
    'journals:read',
    'accounts:read'
  ),
  asyncHandler(async (req, res: Response) => {
    const row = await getJournalById(req.params.id);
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
    'journals:create',
    'journals:edit',
    'journals:delete',
    'journals:post',
    'journals:write',
    'sales_orders:write'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await assertAccountsInScope(req.access, journalAccountIds(req.body));
    const row = await createJournal(req.body, req.user?.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'journals',
      entityType: 'gl_journal',
      entityId: row!.id,
      entityReference: row!.docNo,
      page: 'journals',
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:id',
  requirePermission(
    'journals:create',
    'journals:edit',
    'journals:delete',
    'journals:post',
    'journals:write',
    'sales_orders:write'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await assertAccountsInScope(req.access, journalAccountIds(req.body));
    res.json({ success: true, data: await updateJournal(req.params.id, req.body) });
  })
);

router.post(
  '/:id/post',
  requirePermission(
    'journals:create',
    'journals:edit',
    'journals:delete',
    'journals:post',
    'journals:write',
    'sales_orders:write'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    res.json({
      success: true,
      data: await postGlJournal(req.params.id, req.user?.username || req.user?.id),
    });
  })
);

router.delete(
  '/:id',
  requirePermission(
    'journals:create',
    'journals:edit',
    'journals:delete',
    'journals:post',
    'journals:write',
    'sales_orders:write'
  ),
  asyncHandler(async (req, res: Response) => {
    await deleteJournal(req.params.id);
    res.json({ success: true });
  })
);

export default router;
