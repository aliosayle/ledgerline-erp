import { Router, Response } from 'express';
import { gzip } from 'zlib';
import { promisify } from 'util';
import {
  getJournalLedgerByJournalId,
  listJournalLedger,
  listJournalLedgerTypes,
  resolveJournalDocument,
} from '../services/journalLedgerService';
import { authenticateToken, requirePermission } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const gzipAsync = promisify(gzip);
const router = Router();
router.use(authenticateToken);

router.get(
  '/',
  requirePermission('accounts:read', 'journals:read'),
  asyncHandler(async (req, res: Response) => {
    const sort = typeof req.query.sort === 'string' ? req.query.sort : '';
    const [sortField, sortDir] = sort.includes(':') ? sort.split(':') : [sort, 'desc'];
    const docTypeRaw = typeof req.query.docType === 'string' ? req.query.docType : '';
    const docType =
      docTypeRaw !== '' && !Number.isNaN(Number(docTypeRaw)) ? Number(docTypeRaw) : null;
    const data = await listJournalLedger({
      from: typeof req.query.from === 'string' ? req.query.from : null,
      to: typeof req.query.to === 'string' ? req.query.to : null,
      docType,
      q: typeof req.query.q === 'string' ? req.query.q : null,
      skip: req.query.skip ? Number(req.query.skip) : 0,
      // Default 100 for legacy callers; Journals grid requests full window (≤250k).
      take: req.query.take ? Number(req.query.take) : 100,
      sortField: sortField || 'entryDate',
      sortOrder: sortDir === 'asc' ? 'asc' : 'desc',
    });
    const body = JSON.stringify({ success: true, ...data });
    const accept = String(req.headers['accept-encoding'] || '');
    if (body.length > 256_000 && /\bgzip\b/.test(accept)) {
      const buf = await gzipAsync(Buffer.from(body, 'utf8'));
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.send(buf);
      return;
    }
    res.type('json').send(body);
  })
);

router.get(
  '/types',
  requirePermission('accounts:read', 'journals:read'),
  asyncHandler(async (_req, res: Response) => {
    res.json({ success: true, data: await listJournalLedgerTypes() });
  })
);

router.get(
  '/:journalId/document',
  requirePermission('accounts:read', 'journals:read'),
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
  requirePermission('accounts:read', 'journals:read'),
  asyncHandler(async (req, res: Response) => {
    const data = await getJournalLedgerByJournalId(req.params.journalId);
    res.json({ success: true, ...data });
  })
);

export default router;
