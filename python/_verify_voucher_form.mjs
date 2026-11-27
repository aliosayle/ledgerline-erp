import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
const OUT = path.join(MEDIA, 'voucher-form-minerva-parity.png');
const OUT_FIN = path.join(MEDIA, 'voucher-form-financial-panel.png');
const OUT_JSON = path.join(MEDIA, 'voucher-form-verify.json');

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
page.setDefaultTimeout(25000);
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));

await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type="submit"]');
await page.waitForTimeout(900);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);
console.log('after-login', page.url());

// Sidebar Accounts is expanded by default — do not toggle it closed.
const receipt = page.getByText('Receipt', { exact: true }).first();
await receipt.scrollIntoViewIfNeeded();
await receipt.click();
await page.waitForSelector('.atlas-so-form', { timeout: 20000 });
await page.waitForTimeout(900);

const checks = await page.evaluate(() => {
  const text = document.body.innerText;
  return {
    url: location.href,
    hasVoucherTab: !!document.querySelector('.atlas-voucher-tab.active'),
    hasFinancial: !!document.querySelector('.atlas-voucher-financial'),
    hasPartyBar: !!document.querySelector('.atlas-so-party-bar'),
    hasAllocGrid: !!document.querySelector('.atlas-so-body .dx-datagrid'),
    hasCreditAccount: /Credit Account/i.test(text),
    hasRate2: /Rate 2/i.test(text),
    hasInLc: /\bIN LC\b/i.test(text),
    hasCurrValue: /Curr\. Value/i.test(text),
    hasAutoNo: /Auto No/i.test(text),
    hasAccAmount: /Acc\. Amount/i.test(text),
    hasFooterSave: !!document.querySelector('.atlas-so-footer') && /Save/i.test(text),
    hasJournalTab: /Journal Entry/i.test(text),
  };
});

fs.mkdirSync(MEDIA, { recursive: true });
await page.screenshot({ path: OUT, fullPage: false });
const fin = page.locator('.atlas-voucher-financial');
if ((await fin.count()) && (await fin.isVisible())) {
  await fin.screenshot({ path: OUT_FIN });
}
fs.writeFileSync(OUT_JSON, JSON.stringify({ checks, OUT, OUT_FIN }, null, 2));
console.log(JSON.stringify(checks, null, 2));

const required = Object.keys(checks).filter((k) => k.startsWith('has'));
const fail = required.filter((k) => !checks[k]);
if (fail.length) {
  console.error('FAIL', fail);
  process.exitCode = 1;
} else {
  console.log('ALL_PASS');
}

await browser.close();
