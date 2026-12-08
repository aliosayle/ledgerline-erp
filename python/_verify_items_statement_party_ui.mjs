import { chromium } from 'playwright';
import fs from 'fs';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(MEDIA, { recursive: true });

const pageErrors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
page.on('pageerror', (e) => pageErrors.push(String(e?.message || e)));

await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type=submit]');
await page.waitForTimeout(900);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(700);
await page.getByText('Items', { exact: true }).first().click();
await page.waitForTimeout(1500);

// Double-click first data row to open Statement
const row = page.locator('.dx-datagrid-rowsview .dx-data-row').first();
await row.dblclick();
await page.waitForTimeout(2000);

// Ensure Statement tab active
await page.getByText(/Statement/i).first().click().catch(() => {});
await page.waitForTimeout(1500);

const headers = await page.evaluate(() =>
  [...document.querySelectorAll('.dx-header-row .dx-datagrid-text-content')].map((el) =>
    (el.textContent || '').trim()
  )
);
const hasClient = headers.some((h) => /client/i.test(h));
const hasParty = headers.some((h) => /^party$/i.test(h));

await page.screenshot({ path: `${MEDIA}/items-statement-client-col.png`, fullPage: false });
const report = { ok: pageErrors.length === 0 && hasClient, pageErrors, headers, hasClient, hasParty };
fs.writeFileSync(`${MEDIA}/items-statement-client-ui-verify.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.ok ? 0 : 1);
