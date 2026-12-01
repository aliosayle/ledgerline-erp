import { Router, Response } from 'express';
import { authenticateToken, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import { writeAuditLog } from '../services/auditService';
import {
  getActiveSyncJob,
  getSyncJob,
  listRecentSyncJobs,
  publicJobView,
  runMinervaAtlasSyncStatus,
  startMinervaAtlasSync,
} from '../services/minervaAtlasSyncService';

const router = Router();

router.use(authenticateToken);

/** DB-backed admin gate (EffectiveAccess.isAdmin) — never trust JWT claims. */
function requireAdmin(req: AuthRequest, res: Response, next: () => void): void {
  if (!req.access || !req.user) {
    res.status(401).json({ success: false, error: 'Authentication required' });
    return;
  }
  if (!req.access.isAdmin) {
    res.status(403).json({
      success: false,
      error: 'Admin only',
      code: 'ADMIN_REQUIRED',
    });
    return;
  }
  next();
}

router.use(requireAdmin);

router.get(
  '/status',
  asyncHandler(async (_req, res: Response) => {
    const active = getActiveSyncJob();
    const watermark = await runMinervaAtlasSyncStatus();
    res.json({
      success: true,
      data: {
        activeJob: active ? publicJobView(active) : null,
        recentJobs: listRecentSyncJobs(5),
        watermark: {
          ok: watermark.ok,
          exitCode: watermark.exitCode,
          output: watermark.output,
        },
      },
    });
  })
);

router.get(
  '/jobs/active',
  asyncHandler(async (_req, res: Response) => {
    const active = getActiveSyncJob();
    res.json({
      success: true,
      data: active ? publicJobView(active, true) : null,
    });
  })
);

router.get(
  '/jobs/:id',
  asyncHandler(async (req, res: Response) => {
    const job = getSyncJob(req.params.id);
    if (!job) {
      res.status(404).json({ success: false, error: 'Job not found' });
      return;
    }
    res.json({ success: true, data: publicJobView(job, true) });
  })
);

router.post(
  '/run',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = (req.body || {}) as {
      slice?: string;
      dryRun?: boolean;
      includeSites?: boolean;
      sinceId?: number | null;
      limit?: number | null;
    };

    try {
      const job = startMinervaAtlasSync({
        slice: typeof body.slice === 'string' ? body.slice : 'movements,docs',
        dryRun: !!body.dryRun,
        includeSites: !!body.includeSites,
        sinceId: body.sinceId == null ? null : Number(body.sinceId),
        limit: body.limit == null ? null : Number(body.limit),
        startedBy: req.user!.username,
      });

      await writeAuditLog({
        userId: req.user!.id,
        username: req.user!.username,
        action: 'minerva_atlas_sync_start',
        actionCategory: 'sync',
        entityType: 'minerva_sync',
        entityId: job.id,
        entityReference: job.slice,
        route: '/api/v1/minerva-sync/run',
        newValue: {
          slice: job.slice,
          dryRun: job.dryRun,
          includeSites: job.includeSites,
        },
        ipAddress: req.ip,
        userAgent: req.get('user-agent') || undefined,
        status: 'success',
      });

      res.status(202).json({ success: true, data: publicJobView(job, true) });
    } catch (e: any) {
      if (e?.code === 'SYNC_BUSY') {
        res.status(409).json({
          success: false,
          error: e.message,
          code: 'SYNC_BUSY',
          data: e.job ? publicJobView(e.job) : null,
        });
        return;
      }
      throw e;
    }
  })
);

export default router;
