import { chromium } from 'playwright';
import fs from 'fs';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(MEDIA, { recursive: true });

const pageErrors = [];
const errors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
page.on('pageerror', (err) => pageErrors.push(String(err?.message || err)));
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text());
});

await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type=submit]');
await page.waitForTimeout(900);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(700);

await page.getByText('Items', { exact: true }).first().click({ timeout: 15000 });
await page.waitForTimeout(2500);

const ok = await page.evaluate(() => {
  const text = document.body?.innerText || '';
  const hasGrid = !!document.querySelector('.dx-datagrid');
  const blank = !text.trim();
  return {
    hasGrid,
    blank,
    hasItemHeader: /ITEM|Items|Description/i.test(text),
    snippet: text.replace(/\s+/g, ' ').slice(0, 240),
  };
});

await page.screenshot({ path: `${MEDIA}/items-page-fixed.png`, fullPage: false });
const report = {
  ok: pageErrors.length === 0 && ok.hasGrid && !ok.blank,
  pageErrors,
  errors: errors.filter((e) => !/Download the React DevTools/i.test(e)).slice(0, 20),
  okUi: ok,
};
fs.writeFileSync(`${MEDIA}/items-page-verify.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.ok ? 0 : 1);
