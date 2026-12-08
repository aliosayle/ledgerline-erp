import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';

const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) dotenv.config({ path: envPath });
else dotenv.config();

import { testConnection } from './database/connection';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import authRoutes from './routes/auth';
import userRoutes from './routes/users';
import auditLogRoutes from './routes/auditLogs';
import currencyRoutes from './routes/currencies';
import accountRoutes from './routes/accounts';
import salesOrderRoutes from './routes/salesOrders';
import deliveryOrderRoutes from './routes/deliveryOrders';
import stockItemRoutes from './routes/stockItems';
import stockDocumentRoutes from './routes/stockDocuments';
import voucherRoutes from './routes/vouchers';
import lookupRoutes from './routes/lookups';
import voucherMasterRoutes from './routes/voucherMasters';
import warehouseRoutes from './routes/warehouses';
import categoryRoutes from './routes/categories';
import purchaseOrderRoutes from './routes/purchaseOrders';
import journalRoutes from './routes/journals';
import journalLedgerRoutes from './routes/journalLedger';
import gridLayoutRoutes from './routes/gridLayouts';
import userPreferenceRoutes from './routes/userPreferences';
import roleRoutes from './routes/roles';
import minervaSyncRoutes from './routes/minervaSync';
import companyInfoRoutes from './routes/companyInfo';
import { ensureGridLayoutsTable } from './services/gridLayoutService';
import { ensureCompanyInfoSchema } from './services/companyInfoService';
import { ensureUserPreferencesTable } from './services/userPreferenceService';
import { ensureRbacSchema } from './services/rbacBootstrapService';
import { ensureAccountMovementsTable } from './services/accountMovementService';
import { ensureJournalLedgerIndexes } from './services/journalLedgerService';
import { ensureSalesOrdersSchema } from './services/salesOrderService';
import { ensureDeliveryOrdersSchema } from './services/deliveryOrderService';
import { ensureStockItemsSchema } from './services/stockItemService';
import { ensureStockSitesSchema } from './services/stockSiteService';
import { ensureStockSitePricesSchema } from './services/stockSitePriceService';
import { ensureStockLedgerSchema } from './services/stockLedgerService';
import { ensureStockDocumentsSchema } from './services/stockDocumentService';
import { ensureVouchersSchema } from './services/voucherService';
import { ensurePurchaseOrdersSchema } from './services/purchaseOrderService';
import { ensureJournalsSchema } from './services/journalService';
import { ensureMinervaOpsImportSchema } from './services/minervaOpsImportService';
import { ensureVoucherMastersSchema } from './services/voucherMasterService';
import { ensureCategoryMastersSchema } from './services/categoryMasterService';

const app = express();
const PORT = Number(process.env.PORT || 3010);
const API_PREFIX = process.env.API_PREFIX || '/api/v1';

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      try {
        const host = new URL(origin).hostname;
        if (
          host === 'localhost' ||
          host === '127.0.0.1' ||
          /^192\.168\.\d+\.\d+$/.test(host) ||
          /^10\.\d+\.\d+\.\d+$/.test(host)
        ) {
          return cb(null, true);
        }
      } catch {
        /* ignore */
      }
      const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim());
      cb(null, allowed.includes(origin));
    },
    credentials: true,
    exposedHeaders: ['Content-Disposition'],
  })
);
app.use(morgan('dev'));
app.use(express.json({ limit: '4mb' }));

app.get('/health', (_req, res) => {
  res.json({ ok: true, app: 'atlas-erp', product: 'ATLAS ERP', time: new Date().toISOString() });
});

app.use(`${API_PREFIX}/auth`, authRoutes);
app.use(`${API_PREFIX}/users`, userRoutes);
app.use(`${API_PREFIX}/roles`, roleRoutes);
app.use(`${API_PREFIX}/audit-logs`, auditLogRoutes);
app.use(`${API_PREFIX}/currencies`, currencyRoutes);
app.use(`${API_PREFIX}/accounts`, accountRoutes);
app.use(`${API_PREFIX}/sales-orders`, salesOrderRoutes);
app.use(`${API_PREFIX}/delivery-orders`, deliveryOrderRoutes);
app.use(`${API_PREFIX}/stock-items`, stockItemRoutes);
app.use(`${API_PREFIX}/stock-documents`, stockDocumentRoutes);
app.use(`${API_PREFIX}/vouchers`, voucherRoutes);
app.use(`${API_PREFIX}/lookups`, lookupRoutes);
app.use(`${API_PREFIX}/masters/warehouses`, warehouseRoutes);
app.use(`${API_PREFIX}/masters`, voucherMasterRoutes);
app.use(`${API_PREFIX}/categories`, categoryRoutes);
app.use(`${API_PREFIX}/purchase-orders`, purchaseOrderRoutes);
app.use(`${API_PREFIX}/journals`, journalRoutes);
app.use(`${API_PREFIX}/journal-ledger`, journalLedgerRoutes);
app.use(`${API_PREFIX}/grid-layouts`, gridLayoutRoutes);
app.use(`${API_PREFIX}/user-preferences`, userPreferenceRoutes);
app.use(`${API_PREFIX}/minerva-sync`, minervaSyncRoutes);
app.use(`${API_PREFIX}/company-info`, companyInfoRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

async function start() {
  await testConnection();
  await ensureRbacSchema();
  await ensureGridLayoutsTable();
  await ensureUserPreferencesTable();
  await ensureAccountMovementsTable();
  await ensureJournalLedgerIndexes();
  await ensureSalesOrdersSchema();
  await ensureDeliveryOrdersSchema();
  await ensureStockItemsSchema();
  await ensureStockSitesSchema();
  await ensureStockSitePricesSchema();
  await ensureStockLedgerSchema();
  await ensureStockDocumentsSchema();
  await ensureVouchersSchema();
  await ensureVoucherMastersSchema();
  await ensureCategoryMastersSchema();
  await ensurePurchaseOrdersSchema();
  await ensureJournalsSchema();
  await ensureMinervaOpsImportSchema();
  await ensureCompanyInfoSchema();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ATLAS ERP API listening on 0.0.0.0:${PORT}${API_PREFIX}`);
  });
}

start().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
