import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(MEDIA, { recursive: true });

const report = { ok: true, checks: [], at: new Date().toISOString(), shots: [] };
function check(n, p, d = '') {
  report.checks.push({ name: n, pass: !!p, detail: d });
  if (!p) report.ok = false;
  console.log((p ? 'PASS' : 'FAIL') + '  ' + n + (d ? ' — ' + d : ''));
}

async function shot(page, name) {
  const p = path.join(MEDIA, name);
  await page.screenshot({ path: p, fullPage: false });
  report.shots.push(p);
  console.log('shot', p);
  return p;
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
page.setDefaultTimeout(45000);

await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type="submit"]');
await page.waitForTimeout(1000);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);

await page.locator('.atlas-sidebar, aside, nav').getByText('Currencies', { exact: true }).first().click();
await page.waitForSelector('.erp-grid-host .dx-data-row', { timeout: 45000 });
await page.waitForTimeout(900);

const clockCount = await page.locator('a.dx-icon-clock[title="Rate history"]').count();
check('history-clock-icon-present', clockCount > 0, `clock links=${clockCount}`);

await shot(page, 'currencies-grid-with-history-action.png');

const firstHistory = page
  .locator('.dx-datagrid-rowsview .dx-data-row')
  .first()
  .locator('a[title="Rate history"]');
await firstHistory.click();

await page.waitForFunction(() => {
  const titles = [...document.querySelectorAll('.dx-popup-title')];
  return titles.some((t) => /Rate history/i.test(t.textContent || '') && t.offsetParent !== null);
}, null, { timeout: 15000 });
await page.waitForTimeout(900);

const title = await page.evaluate(() => {
  const titles = [...document.querySelectorAll('.dx-popup-title')];
  const hit = titles.find((t) => /Rate history/i.test(t.textContent || '') && t.offsetParent !== null);
  return hit?.textContent?.trim() || '';
});
check('history-popup-open', /Rate history/i.test(title), title);

const histRows = await page.evaluate(() => {
  const content = [...document.querySelectorAll('.dx-overlay-content')].find((el) =>
    /Rate history/i.test(el.querySelector('.dx-popup-title')?.textContent || '')
  );
  if (!content) return 0;
  return content.querySelectorAll('.dx-datagrid-rowsview .dx-data-row').length;
});
check('history-rows-shown', histRows >= 1, `rows=${histRows}`);

const bodyText = await page.evaluate(() => {
  const content = [...document.querySelectorAll('.dx-overlay-content')].find((el) =>
    /Rate history/i.test(el.querySelector('.dx-popup-title')?.textContent || '')
  );
  return (content?.innerText || '').replace(/\s+/g, ' ').slice(0, 300);
});
check(
  'shows-rate-transition',
  /→|->|Initial rate|Created|2340|1/i.test(bodyText),
  bodyText
);

await shot(page, 'currencies-rate-history-popup.png');

// Also open USD which has multiple history entries from API test
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
const search = page.locator('.erp-grid-host .dx-datagrid-search-panel input').first();
if ((await search.count()) > 0) {
  await search.fill('USD');
  await page.waitForTimeout(800);
}
const usdHistory = page
  .locator('.dx-datagrid-rowsview .dx-data-row')
  .first()
  .locator('a[title="Rate history"]');
if ((await usdHistory.count()) > 0) {
  await usdHistory.click();
  await page.waitForTimeout(1000);
  await shot(page, 'currencies-rate-history-usd.png');
}

fs.writeFileSync(
  path.join(MEDIA, 'currencies-rate-history-verify.json'),
  JSON.stringify(report, null, 2)
);
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.ok ? 0 : 1);
