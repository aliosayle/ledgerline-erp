import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(MEDIA, { recursive: true });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
page.setDefaultTimeout(30000);

await page.goto('http://127.0.0.1:5174/login', { waitUntil: 'domcontentloaded' });
await page.fill('#username', 'admin');
await page.fill('#password', 'admin123');
await page.click('button[type="submit"]');
await page.waitForTimeout(1000);
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(800);

const shots = {};

async function openNav(label) {
  const btn = page.locator('.atlas-sidebar, aside, nav').getByText(label, { exact: true }).first();
  await btn.click();
  await page.waitForTimeout(1200);
  await page.waitForFunction(
    () => {
      const grids = [...document.querySelectorAll('.erp-grid-host .dx-datagrid')];
      return grids.some((g) => {
        const r = g.getBoundingClientRect();
        return r.width > 200 && r.height > 100;
      });
    },
    { timeout: 20000 }
  );
}

// Jobs grid
await openNav('Jobs');
shots.jobs = path.join(MEDIA, 'voucher-masters-jobs.png');
await page.screenshot({ path: shots.jobs, fullPage: false });

await openNav('Departments');
shots.departments = path.join(MEDIA, 'voucher-masters-departments.png');
await page.screenshot({ path: shots.departments, fullPage: false });

await openNav('Contacts');
shots.contacts = path.join(MEDIA, 'voucher-masters-contacts.png');
await page.screenshot({ path: shots.contacts, fullPage: false });

await openNav('Transaction');
shots.scopes = path.join(MEDIA, 'voucher-masters-transaction-scopes.png');
await page.screenshot({ path: shots.scopes, fullPage: false });

// Receipt voucher — open Job / Depart / Transaction dropdowns
await page.getByText('Receipt', { exact: true }).first().click();
await page.waitForSelector('.atlas-voucher-dense, .atlas-so-form', { timeout: 20000 });
await page.waitForTimeout(700);

async function openLookupNear(labelText) {
  const field = page.locator('.atlas-so-field', { hasText: labelText }).first();
  const box = field.locator('.dx-selectbox, .dx-dropdowneditor').first();
  await box.click();
  await page.waitForTimeout(500);
  // type to filter if needed
  return page.locator('.dx-overlay-wrapper .dx-list-item');
}

const jobItems = await openLookupNear('Job');
await page.keyboard.type('KIN', { delay: 30 });
await page.waitForTimeout(600);
const jobTexts = await jobItems.allTextContents();
shots.jobDrop = path.join(MEDIA, 'voucher-masters-job-dropdown.png');
await page.screenshot({ path: shots.jobDrop, fullPage: false });
await page.keyboard.press('Escape');
await page.waitForTimeout(300);

const depItems = await openLookupNear('Depart');
await page.keyboard.type('COMM', { delay: 30 });
await page.waitForTimeout(600);
const depTexts = await depItems.allTextContents();
shots.depDrop = path.join(MEDIA, 'voucher-masters-depart-dropdown.png');
await page.screenshot({ path: shots.depDrop, fullPage: false });
await page.keyboard.press('Escape');
await page.waitForTimeout(300);

const txnItems = await openLookupNear('Transaction');
await page.waitForTimeout(400);
const txnTexts = await txnItems.allTextContents();
shots.txnDrop = path.join(MEDIA, 'voucher-masters-transaction-dropdown.png');
await page.screenshot({ path: shots.txnDrop, fullPage: false });

const verify = {
  shots,
  jobHasKinshasa: jobTexts.some((t) => /KINSHASA/i.test(t)),
  depHasCommercial: depTexts.some((t) => /COMMERCIAL/i.test(t)),
  txnHasAll: txnTexts.some((t) => /\bALL\b/i.test(t)),
  jobTexts: jobTexts.slice(0, 15),
  depTexts: depTexts.slice(0, 15),
  txnTexts: txnTexts.slice(0, 15),
  navHasJobs: await page.getByText('Jobs', { exact: true }).count(),
};
fs.writeFileSync(path.join(MEDIA, 'voucher-masters-verify.json'), JSON.stringify(verify, null, 2));
console.log(JSON.stringify(verify, null, 2));
await browser.close();
