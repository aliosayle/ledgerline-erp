import { Router, Response } from 'express';
import {
  deleteGridLayout,
  getGridLayout,
  saveGridLayout,
} from '../services/gridLayoutService';
import { authenticateToken, AuthRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();
router.use(authenticateToken);

/** Only known app grids may store layouts (prevents arbitrary key spam). */
const ALLOWED_GRID_KEYS = new Set([
  'ledgerline-accounts-grid-v5',
  'ledgerline-accounts-grid-v6',
  'ledgerline-accounts-grid-v7',
  'ledgerline-accounts-grid-v8',
  'ledgerline-sales-orders-grid-v1',
  'ledgerline-sales-docs-sales_order-grid-v1',
  'ledgerline-sales-docs-sales_invoice-grid-v1',
  'ledgerline-sales-docs-sales_return-grid-v1',
  'ledgerline-stock-items-grid-v1',
  'ledgerline-account-movements-grid-v1',
  'ledgerline-vouchers-grid-v1',
  'ledgerline-vouchers-receipt-grid-v1',
  'ledgerline-vouchers-receipt_cheque-grid-v1',
  'ledgerline-vouchers-payment-grid-v1',
  'ledgerline-vouchers-payment_cheque-grid-v1',
  'ledgerline-vouchers-credit_note-grid-v1',
  'ledgerline-vouchers-debit_note-grid-v1',
  'ledgerline-purchases-grid-v1',
  'ledgerline-purchases-purchase_order-grid-v1',
  'ledgerline-purchases-purchase_invoice-grid-v1',
  'ledgerline-purchases-purchase_return-grid-v1',
  'ledgerline-journals-grid-v1',
  'ledgerline-journals-list-grid-v1',
  'ledgerline-journals-journal_entry-grid-v1',
  'ledgerline-journals-opening_entry-grid-v1',
  'ledgerline-journals-multi_credit-grid-v1',
  'ledgerline-journals-multi_debit-grid-v1',
  'ledgerline-journal-details-grid-v1',
  'ledgerline-currencies-grid-v2',
  'ledgerline-users-grid',
  'ledgerline-permissions-grid',
  'ledgerline-audit-logs-grid',
]);

function normalizeKey(raw: string): string {
  return String(raw || '')
    .trim()
    .slice(0, 120);
}

router.get(
  '/:gridKey',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const gridKey = normalizeKey(req.params.gridKey);
    if (!gridKey || !req.user?.id) {
      res.status(400).json({ success: false, error: 'Invalid grid key' });
      return;
    }
    if (!ALLOWED_GRID_KEYS.has(gridKey)) {
      res.status(400).json({ success: false, error: 'Unknown grid key' });
      return;
    }
    // Always scoped to authenticated user — never cross-user.
    const data = await getGridLayout(req.user.id, gridKey);
    res.json({ success: true, data });
  })
);

router.put(
  '/:gridKey',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const gridKey = normalizeKey(req.params.gridKey);
    if (!gridKey || !req.user?.id) {
      res.status(400).json({ success: false, error: 'Invalid grid key' });
      return;
    }
    if (!ALLOWED_GRID_KEYS.has(gridKey)) {
      res.status(400).json({ success: false, error: 'Unknown grid key' });
      return;
    }
    const layout = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    // Persist only layout fields; service strips UUID columns from dxState.
    const data = await saveGridLayout(req.user.id, gridKey, {
      dxState: layout.dxState ?? null,
      actionsPinned: Boolean(layout.actionsPinned),
    });
    res.json({ success: true, data });
  })
);

router.delete(
  '/:gridKey',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const gridKey = normalizeKey(req.params.gridKey);
    if (!gridKey || !req.user?.id) {
      res.status(400).json({ success: false, error: 'Invalid grid key' });
      return;
    }
    if (!ALLOWED_GRID_KEYS.has(gridKey)) {
      res.status(400).json({ success: false, error: 'Unknown grid key' });
      return;
    }
    await deleteGridLayout(req.user.id, gridKey);
    res.json({ success: true });
  })
);

export default router;
