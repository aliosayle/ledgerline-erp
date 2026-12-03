import { Router, Response, Request } from 'express';
import { createGzip } from 'zlib';
import { Readable } from 'stream';
import {
  getJournalLedgerByJournalId,
  listJournalLedger,
  listJournalLedgerTypes,
  resolveJournalDocument,
} from '../services/journalLedgerService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import { resolveAccountScopeIds } from '../services/effectiveAccessService';
import { clampViewFrom } from '../services/timeWindowService';

const router = Router();
router.use(authenticateToken);

/** Stream JSON so large Journals payloads never hit V8 max-string on stringify. */
function sendJournalLedgerPayload(
  req: Request,
  res: Response,
  data: { rows: unknown[]; totalCount: number }
) {
  const accept = String(req.headers['accept-encoding'] || '');
  const wantGzip = /\bgzip\b/.test(accept);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Vary', 'Accept-Encoding');

  const rows = data.rows;
  let i = -1;
  const readable = new Readable({
    read() {
      if (i < 0) {
        i = 0;
        this.push(`{"success":true,"totalCount":${Number(data.totalCount) || 0},"rows":[`);
        return;
      }
      if (i >= rows.length) {
        this.push(']}');
        this.push(null);
        return;
      }
      // Push in batches to keep the stream moving without tiny syscalls.
      const batchEnd = Math.min(i + 256, rows.length);
      let chunk = '';
      for (; i < batchEnd; i++) {
        if (i > 0) chunk += ',';
        chunk += JSON.stringify(rows[i]);
      }
      this.push(chunk);
    },
  });

  if (wantGzip && rows.length > 400) {
    res.setHeader('Content-Encoding', 'gzip');
    const gz = createGzip({ level: 1 });
    readable.pipe(gz).pipe(res);
    return;
  }
  readable.pipe(res);
}

router.get(
  '/',
  // Orthogonal to CoA: accounts:view_list alone must NOT open movement history.
  requirePermission(
    'account_movements:view_list',
    'account_movements:view_history',
    'journals:view_list',
    'journals:read'
  ),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const sort = typeof req.query.sort === 'string' ? req.query.sort : '';
    const [sortField, sortDir] = sort.includes(':') ? sort.split(':') : [sort, 'desc'];
    const docTypeRaw = typeof req.query.docType === 'string' ? req.query.docType : '';
    const docType =
      docTypeRaw !== '' && !Number.isNaN(Number(docTypeRaw)) ? Number(docTypeRaw) : null;
    // take=0 → full filtered window (Journals grid). Omitted → legacy default 100.
    const takeRaw = req.query.take;
    const take =
      takeRaw === undefined || takeRaw === ''
        ? 100
        : Number(takeRaw);
    const allowedAccountIds = req.access
      ? await resolveAccountScopeIds(req.access)
      : new Set<string>();
    const clamped = clampViewFrom(
      req.access,
      'accounts',
      typeof req.query.from === 'string' ? req.query.from : null
    );
    const data = await listJournalLedger({
      from: clamped.from,
      to: typeof req.query.to === 'string' ? req.query.to : null,
      docType,
      q: typeof req.query.q === 'string' ? req.query.q : null,
      skip: req.query.skip ? Number(req.query.skip) : 0,
      take,
      sortField: sortField || 'entryDate',
      sortOrder: sortDir === 'asc' ? 'asc' : 'desc',
      allowedAccountIds,
    });
    // view meta via header — body stream starts immediately for large grids
    if (clamped.viewFrom) {
      res.setHeader('X-View-From', clamped.viewFrom);
      if (clamped.viewHistoryDays != null) {
        res.setHeader('X-View-History-Days', String(clamped.viewHistoryDays));
      }
    }
    sendJournalLedgerPayload(req, res, data);
  })
);

router.get(
  '/types',
  requirePermission(
    'account_movements:view_list',
    'account_movements:view_history',
    'journals:view_list',
    'journals:read'
  ),
  asyncHandler(async (_req, res: Response) => {
    res.json({ success: true, data: await listJournalLedgerTypes() });
  })
);

router.get(
  '/:journalId/document',
  requirePermission(
    'account_movements:view_detail',
    'account_movements:view_history',
    'journals:view_detail',
    'journals:read'
  ),
  asyncHandler(async (req, res: Response) => {
    const doc = await resolveJournalDocument({
      journalId: req.params.journalId,
      transNo: typeof req.query.transNo === 'string' ? req.query.transNo : null,
      docType:
        typeof req.query.docType === 'string' && req.query.docType !== ''
          ? Number(req.query.docType)
          : null,
    });
    res.json({ success: true, data: doc });
  })
);

router.get(
  '/:journalId',
  requirePermission(
    'account_movements:view_detail',
    'account_movements:view_history',
    'journals:view_detail',
    'journals:read'
  ),
  asyncHandler(async (req, res: Response) => {
    const data = await getJournalLedgerByJournalId(req.params.journalId);
    res.json({ success: true, ...data });
  })
);

export default router;
