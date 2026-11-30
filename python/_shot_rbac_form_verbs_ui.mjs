import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE = 'http://127.0.0.1:5174';

async function login(page, username, password) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2000);
}

async function clickNav(page, label) {
  const accounts = page.getByRole('button', { name: 'Accounts' });
  if (await accounts.count()) await accounts.click().catch(() => {});
  await page.waitForTimeout(300);
  const link = page.getByRole('button', { name: label, exact: true });
  await link.scrollIntoViewIfNeeded();
  await link.click({ force: true });
  await page.waitForTimeout(2200);
}

async function cancelToList(page) {
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
  if (await cancel.count()) {
    await cancel.click();
    await page.waitForTimeout(1400);
  }
}

async function countToolbarNew(page) {
  return page.locator('.dx-toolbar').getByText('New', { exact: true }).count();
}

async function countActionTrash(page) {
  return page.locator('.dx-datagrid-rowsview .dx-icon-trash').count();
}

async function countSave(page) {
  return page.getByRole('button', { name: 'Save', exact: true }).count();
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  // forms_ro form (startNew) — no Save; then list — no New/Delete
  await login(page, 'forms_ro', 'FormsRo123!');
  await clickNav(page, 'Sales Order');
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-forms-ro-so-form.png'),
    fullPage: false,
  });
  const roSave = await countSave(page);
  await cancelToList(page);
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-forms-ro-so-list.png'),
    fullPage: false,
  });
  const roNew = await countToolbarNew(page);
  const roTrash = await countActionTrash(page);
  console.log('forms_ro Save', roSave, 'New', roNew, 'trash', roTrash);

  // forms_create form — Save present; list — New, no Delete
  await login(page, 'forms_create', 'FormsCreate123!');
  await clickNav(page, 'Sales Order');
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-forms-create-so-form.png'),
    fullPage: false,
  });
  const crSave = await countSave(page);
  await cancelToList(page);
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-forms-create-so-list.png'),
    fullPage: false,
  });
  const crNew = await countToolbarNew(page);
  const crTrash = await countActionTrash(page);
  console.log('forms_create Save', crSave, 'New', crNew, 'trash', crTrash);

  // cashier Receipt
  await login(page, 'cashier_demo', 'Cashier123!');
  await clickNav(page, 'Receipt');
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-forms-cashier-receipt-form.png'),
    fullPage: false,
  });
  const caSave = await countSave(page);
  await cancelToList(page);
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-forms-cashier-receipt.png'),
    fullPage: false,
  });
  const caNew = await countToolbarNew(page);
  const caTrash = await countActionTrash(page);
  console.log('cashier Save', caSave, 'New', caNew, 'trash', caTrash);

  await browser.close();
  console.log('SHOTS_OK', OUT_DIR);

  let failed = false;
  if (roSave > 0 || roNew > 0 || roTrash > 0) {
    console.error('FAIL forms_ro should have no Save/New/Delete');
    failed = true;
  }
  if (crSave < 1 || crNew < 1 || crTrash > 0) {
    console.error('FAIL forms_create should have Save+New and no Delete');
    failed = true;
  }
  if (caSave < 1 || caNew < 1 || caTrash > 0) {
    console.error('FAIL cashier should have Save+New and no Delete');
    failed = true;
  }
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
