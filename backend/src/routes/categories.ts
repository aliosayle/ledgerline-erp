import { Router, Response } from 'express';
import {
  listCategories,
  getCategoryById,
  createCategory,
  updateCategory,
  deleteCategory,
  listSubcategories,
  getSubcategoryById,
  createSubcategory,
  updateSubcategory,
  deleteSubcategory,
  isCategoryKind,
  type CategoryKind,
} from '../services/categoryMasterService';
import { writeAuditLog } from '../services/auditService';
import { authenticateToken, requirePermission, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();
router.use(authenticateToken);

const readPerms = [
  'masters_categories:view_list',
  'masters:read',
  'stock:view_list',
  'stock:read',
  'accounts:view_list',
  'accounts:read',
  'sales_orders:view_list',
  'sales_orders:read',
] as const;

const createPerms = ['masters_categories:create', 'masters:write'] as const;
const editPerms = ['masters_categories:edit', 'masters:write'] as const;
const deletePerms = ['masters_categories:delete', 'masters:write'] as const;

router.get(
  '/',
  requirePermission(...readPerms),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const kindRaw = typeof req.query.kind === 'string' ? req.query.kind.trim().toLowerCase() : '';
    const kind = kindRaw && isCategoryKind(kindRaw) ? (kindRaw as CategoryKind) : null;
    const activeOnly = String(req.query.activeOnly || '') === '1';
    res.json({
      success: true,
      data: await listCategories({ kind, activeOnly }),
    });
  })
);

router.get(
  '/subcategories',
  requirePermission(...readPerms),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const categoryId =
      typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : null;
    const activeOnly = String(req.query.activeOnly || '') === '1';
    res.json({
      success: true,
      data: await listSubcategories({ categoryId, activeOnly }),
    });
  })
);

router.post(
  '/subcategories',
  requirePermission(...createPerms),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await createSubcategory(req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'masters',
      entityType: 'subcategories',
      entityId: row.id,
      entityReference: row.name,
      page: 'subcategories',
      newValue: row,
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/subcategories/:id',
  requirePermission(...editPerms),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await updateSubcategory(req.params.id, req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'masters',
      entityType: 'subcategories',
      entityId: row.id,
      entityReference: row.name,
      page: 'subcategories',
      newValue: req.body,
    });
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/subcategories/:id',
  requirePermission(...deletePerms),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const existing = await getSubcategoryById(req.params.id);
    if (!existing) {
      res.status(404).json({ success: false, error: 'Not found' });
      return;
    }
    await deleteSubcategory(req.params.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'delete',
      actionCategory: 'masters',
      entityType: 'subcategories',
      entityId: req.params.id,
      page: 'subcategories',
    });
    res.json({ success: true });
  })
);

router.post(
  '/',
  requirePermission(...createPerms),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await createCategory(req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'create',
      actionCategory: 'masters',
      entityType: 'categories',
      entityId: row.id,
      entityReference: row.name,
      page: 'categories',
      newValue: row,
    });
    res.status(201).json({ success: true, data: row });
  })
);

router.put(
  '/:id',
  requirePermission(...editPerms),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const row = await updateCategory(req.params.id, req.body);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'update',
      actionCategory: 'masters',
      entityType: 'categories',
      entityId: row.id,
      entityReference: row.name,
      page: 'categories',
      newValue: req.body,
    });
    res.json({ success: true, data: row });
  })
);

router.delete(
  '/:id',
  requirePermission(...deletePerms),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const existing = await getCategoryById(req.params.id);
    if (!existing) {
      res.status(404).json({ success: false, error: 'Not found' });
      return;
    }
    await deleteCategory(req.params.id);
    await writeAuditLog({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'delete',
      actionCategory: 'masters',
      entityType: 'categories',
      entityId: req.params.id,
      page: 'categories',
    });
    res.json({ success: true });
  })
);

export default router;
