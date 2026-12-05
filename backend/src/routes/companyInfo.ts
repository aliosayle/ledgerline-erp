import { Router, Response, NextFunction } from 'express';
import { authenticateToken, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import { writeAuditLog } from '../services/auditService';
import {
  ensureCompanyInfoSeeded,
  getCompanyInfo,
  getCompanyLogo,
  importCompanyInfoFromMinerva,
  updateCompanyInfo,
} from '../services/companyInfoService';

const router = Router();

router.use(authenticateToken);

/** DB-backed admin gate — never trust JWT claims. */
function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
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
  '/',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const seed = String(req.query.seed || '1') !== '0';
    const data = seed ? await ensureCompanyInfoSeeded() : await getCompanyInfo();
    res.json({ success: true, data });
  })
);

router.get(
  '/logo',
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const logo = await getCompanyLogo();
    if (!logo) {
      res.status(404).json({ success: false, error: 'No logo' });
      return;
    }
    res.setHeader('Content-Type', logo.mime);
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.send(logo.buffer);
  })
);

router.put(
  '/',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const before = await getCompanyInfo();
    const data = await updateCompanyInfo(req.body || {});
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'company_info.update',
      actionCategory: 'settings',
      entityType: 'company_info',
      entityId: data.id,
      entityReference: data.companyName || undefined,
      page: 'Company Info',
      route: '/api/v1/company-info',
      previousValue: {
        companyName: before.companyName,
        arabicName: before.arabicName,
        hasLogo: before.hasLogo,
      },
      newValue: {
        companyName: data.companyName,
        arabicName: data.arabicName,
        hasLogo: data.hasLogo,
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent') || undefined,
    });
    res.json({ success: true, data });
  })
);

router.post(
  '/import-minerva',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const result = await importCompanyInfoFromMinerva();
    const data = await getCompanyInfo();
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'company_info.import_minerva',
      actionCategory: 'settings',
      entityType: 'company_info',
      entityId: data.id,
      entityReference: data.companyName || undefined,
      page: 'Company Info',
      route: '/api/v1/company-info/import-minerva',
      newValue: {
        ok: result.ok,
        companyName: result.companyName,
        logoBytes: result.logoBytes,
      },
      status: result.ok ? 'success' : 'failed',
      ipAddress: req.ip,
      userAgent: req.get('user-agent') || undefined,
    });
    if (!result.ok) {
      res.status(502).json({
        success: false,
        error: 'Minerva import failed',
        details: result.output,
        exitCode: result.exitCode,
      });
      return;
    }
    res.json({ success: true, data, import: result });
  })
);

export default router;
