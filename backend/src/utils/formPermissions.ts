import { Response, NextFunction } from 'express';
import { AuthRequest } from '../middleware/auth';
import { hasEffectivePermission } from '../services/effectiveAccessService';
import { getSalesOrderById } from '../services/salesOrderService';
import { getPurchaseOrderById } from '../services/purchaseOrderService';

export type FormVerb = 'view_list' | 'view_detail' | 'create' | 'edit' | 'delete' | 'post';

export function salesResourceForDocType(
  docType?: string | null
): 'sales_orders' | 'sales_invoices' {
  if (docType === 'sales_invoice' || docType === 'sales_return') return 'sales_invoices';
  return 'sales_orders';
}

export function purchaseResourceForDocType(
  docType?: string | null
): 'purchase_orders' | 'purchase_invoices' {
  if (docType === 'purchase_invoice' || docType === 'purchase_return') return 'purchase_invoices';
  return 'purchase_orders';
}

function deny(res: Response): void {
  res.status(403).json({
    success: false,
    error: 'Insufficient permissions',
    code: 'PERMISSION_DENIED',
  });
}

function salesCandidates(verb: FormVerb, docType?: string | null): string[] {
  const resource = salesResourceForDocType(docType);
  const candidates = [`${resource}:${verb}`];
  // Legacy read covers list/detail. Do not OR *:write for mutate — that expands to create.
  if (verb === 'view_list' || verb === 'view_detail') {
    candidates.push('sales_orders:read');
  }
  return candidates;
}

function purchaseCandidates(verb: FormVerb, docType?: string | null): string[] {
  const resource = purchaseResourceForDocType(docType);
  const candidates = [`${resource}:${verb}`];
  if (verb === 'view_list' || verb === 'view_detail') {
    candidates.push('purchase_orders:read', 'sales_orders:read', 'accounts:read');
  }
  return candidates;
}

/**
 * Broad gate when docType unknown (missing id / before load).
 * Do NOT list legacy *:write here — expandPermissionAliases treats required
 * `write` as satisfied by create/edit/post, which would let create-only users
 * through edit/delete gates.
 */
function salesAnyCandidates(verb: FormVerb): string[] {
  if (verb === 'view_list' || verb === 'view_detail') {
    return [`sales_orders:${verb}`, `sales_invoices:${verb}`, 'sales_orders:read'];
  }
  // Require the exact verb; holders of legacy write still pass via alias expand on edit/create/post.
  return [`sales_orders:${verb}`, `sales_invoices:${verb}`];
}

function purchaseAnyCandidates(verb: FormVerb): string[] {
  if (verb === 'view_list' || verb === 'view_detail') {
    return [
      `purchase_orders:${verb}`,
      `purchase_invoices:${verb}`,
      'purchase_orders:read',
      'sales_orders:read',
      'accounts:read',
    ];
  }
  return [`purchase_orders:${verb}`, `purchase_invoices:${verb}`];
}

/** Require a specific verb on the sales resource implied by query/body/existing doc. */
export function requireSalesDocVerb(
  verb: FormVerb,
  source: 'query' | 'body' | 'existing'
) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.access || !req.user) {
        res.status(401).json({ success: false, error: 'Authentication required' });
        return;
      }

      if (source === 'query') {
        const docType = typeof req.query.docType === 'string' ? req.query.docType : 'sales_order';
        if (!hasEffectivePermission(req.access, ...salesCandidates(verb, docType))) {
          deny(res);
          return;
        }
        next();
        return;
      }

      if (source === 'body') {
        const docType = typeof req.body?.docType === 'string' ? req.body.docType : 'sales_order';
        if (!hasEffectivePermission(req.access, ...salesCandidates(verb, docType))) {
          deny(res);
          return;
        }
        next();
        return;
      }

      // existing — perm check before 404 so missing ids still enforce verbs
      if (!hasEffectivePermission(req.access, ...salesAnyCandidates(verb))) {
        deny(res);
        return;
      }
      const row = await getSalesOrderById(req.params.id);
      if (!row) {
        res.status(404).json({ success: false, error: 'Sales order not found' });
        return;
      }
      (req as any).salesDoc = row;
      if (!hasEffectivePermission(req.access, ...salesCandidates(verb, row.docType))) {
        deny(res);
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Require a specific verb on the purchase resource implied by query/body/existing doc. */
export function requirePurchaseDocVerb(
  verb: FormVerb,
  source: 'query' | 'body' | 'existing'
) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.access || !req.user) {
        res.status(401).json({ success: false, error: 'Authentication required' });
        return;
      }

      if (source === 'query') {
        const docType =
          typeof req.query.docType === 'string' ? req.query.docType : 'purchase_order';
        if (!hasEffectivePermission(req.access, ...purchaseCandidates(verb, docType))) {
          deny(res);
          return;
        }
        next();
        return;
      }

      if (source === 'body') {
        const docType =
          typeof req.body?.docType === 'string' ? req.body.docType : 'purchase_order';
        if (!hasEffectivePermission(req.access, ...purchaseCandidates(verb, docType))) {
          deny(res);
          return;
        }
        next();
        return;
      }

      if (!hasEffectivePermission(req.access, ...purchaseAnyCandidates(verb))) {
        deny(res);
        return;
      }
      const row = await getPurchaseOrderById(req.params.id);
      if (!row) {
        res.status(404).json({ success: false, error: 'Not found' });
        return;
      }
      (req as any).purchaseDoc = row;
      if (!hasEffectivePermission(req.access, ...purchaseCandidates(verb, row.docType))) {
        deny(res);
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
