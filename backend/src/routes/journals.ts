import { Router, Response } from 'express';
import {
  createJournal,
  deleteJournal,
  getJournalById,
  listJournals,
  postGlJournal,
  updateJournal,
} from '../services/journalService';
import { buildJournalPrintPdf } from '../services/journalPrintPdfService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import { assertAccountsTransactInScope, journalAccountIds } from '../utils/scopeAssert';
import {
  assertCreateBackdate,
  assertUpdateMaxAge,
  assertUpdateWithOptionalNewDate,
} from '../services/timeWindowService';

const router = Router();
router.use(authenticateToken);

router.get(
  '/',
  requirePermission('journals:view_list', 'journals:view_detail', 'journals:read'),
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
  '/:id/print.pdf',
  requirePermission('journals:view_list', 'journals:view_detail', 'journals:read'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      const result = await buildJournalPrintPdf(req.params.id);
      await writeAuditLog({
        userId: req.user?.id,
        username: req.user?.username,
        action: 'export',
        actionCategory: 'journals',
        entityType: 'gl_journal',
        entityId: req.params.id,
        entityReference: result.docNo,
        page: 'journals',
        newValue: { kind: 'journal_entry_pdf' },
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
        error: err?.message || 'Failed to generate journal PDF',
        code: err?.code,
      });
    }
  })
);

router.get(
  '/:id',
  requirePermission('journals:view_list', 'journals:view_detail', 'journals:read'),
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
  requirePermission('journals:create'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await assertAccountsTransactInScope(req.access, journalAccountIds(req.body));
    assertCreateBackdate(req.access, 'accounts', req.body?.journalDate, {
      label: 'journal date',
    });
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
  requirePermission('journals:edit'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await assertAccountsTransactInScope(req.access, journalAccountIds(req.body));
    const existing = await getJournalById(req.params.id);
    if (existing) {
      assertUpdateWithOptionalNewDate(
        req.access,
        'accounts',
        existing.journalDate,
        req.body?.journalDate
      );
    }
    res.json({ success: true, data: await updateJournal(req.params.id, req.body) });
  })
);

router.post(
  '/:id/post',
  requirePermission('journals:post'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const existing = await getJournalById(req.params.id);
    if (existing) {
      assertUpdateMaxAge(req.access, 'accounts', existing.journalDate, { label: 'journal' });
      assertCreateBackdate(req.access, 'accounts', existing.journalDate, {
        label: 'journal date',
      });
    }
    res.json({
      success: true,
      data: await postGlJournal(req.params.id, req.user?.username || req.user?.id),
    });
  })
);

router.delete(
  '/:id',
  requirePermission('journals:delete'),
  asyncHandler(async (req, res: Response) => {
    await deleteJournal(req.params.id);
    res.json({ success: true });
  })
);

export default router;
