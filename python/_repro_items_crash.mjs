import { chromium } from 'playwright';
import fs from 'fs';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(MEDIA, { recursive: true });

const errors = [];
const pageErrors = [];
const failed = [];

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text());
});
page.on('pageerror', (err) => pageErrors.push(String(err?.message || err)));
page.on('response', (res) => {
  if (res.status() >= 400) failed.push(`${res.status()} ${res.url()}`);
});

await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type=submit]');
await page.waitForTimeout(1000);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);

// Open Items from sidebar
const items = page.getByText('Items', { exact: true }).first();
await items.click({ timeout: 15000 }).catch(async () => {
  // try Stock parent then Items
  await page.getByText('Stock', { exact: true }).first().click().catch(() => {});
  await page.waitForTimeout(400);
  await page.getByText('Items', { exact: true }).first().click();
});
await page.waitForTimeout(2500);
await page.screenshot({ path: `${MEDIA}/items-crash-repro.png`, fullPage: false });

const bodyText = await page.evaluate(() => document.body?.innerText?.slice(0, 2000) || '');
const out = { errors, pageErrors, failed: failed.slice(0, 40), bodyText };
fs.writeFileSync(`${MEDIA}/items-crash-repro.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
await browser.close();
process.exit(pageErrors.length || errors.some((e) => /error|crash|Minified/i.test(e)) ? 1 : 0);
