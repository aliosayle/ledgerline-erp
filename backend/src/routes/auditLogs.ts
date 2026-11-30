import { Router, Response } from 'express';
import { listAuditLogs } from '../services/auditService';
import { authenticateToken, requirePermission } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();

router.get(
  '/',
  authenticateToken,
  requirePermission('audit:view_list', 'audit:read'),
  asyncHandler(async (req, res: Response) => {
    const limit = Math.min(Number(req.query.limit) || 200, 1000);
    const logs = await listAuditLogs(limit);
    res.json({ success: true, data: logs });
  })
);

export default router;
