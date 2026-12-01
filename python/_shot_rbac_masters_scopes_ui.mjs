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

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  // Admin: scopes tab with Jobs / Contacts / Sites pickers
  await login(page, 'admin', 'admin123');
  await page.evaluate(() => {
    const side = document.querySelector('aside') || document.body;
    side.scrollTop = side.scrollHeight;
  });
  await page.waitForTimeout(200);
  if (!(await page.getByText('Users', { exact: true }).count())) {
    await page.getByText('Administration').first().click();
    await page.waitForTimeout(300);
  }
  await page.getByText('Users', { exact: true }).click({ force: true });
  await page.waitForTimeout(1200);

  const row = page.locator('tr:has-text("masters_scoped")');
  if (await row.count()) await row.locator('text=Edit access').click();
  else await page.locator('text=Edit access').first().click();
  await page.waitForTimeout(900);
  await page.getByText('Scopes', { exact: true }).click();
  await page.waitForTimeout(500);

  // Expand Departments Selected search to show picker UX
  const deptBlock = page.locator('div.border:has-text("Departments")').first();
  await deptBlock.locator('label:has-text("Selected")').click();
  await page.waitForTimeout(400);
  const search = deptBlock.locator('input[placeholder*="Search" i]');
  if (await search.count()) {
    await search.fill('AFRI');
    await page.waitForTimeout(900);
  }
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-masters-scope-picker.png'),
    fullPage: false,
  });
  await page.locator('button:has-text("Close")').first().click().catch(() => {});

  // masters_scoped: Departments page — single row, no Add if no create… (has create)
  await login(page, 'masters_scoped', 'Masters123!');
  await page.getByRole('button', { name: 'Departments', exact: true }).click({ force: true });
  await page.waitForTimeout(2000);
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-masters-scoped-departments.png'),
    fullPage: false,
  });

  // Jobs page — view only (no create verb) → no add row button
  await page.getByRole('button', { name: 'Jobs', exact: true }).click({ force: true });
  await page.waitForTimeout(1800);
  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-masters-scoped-jobs.png'),
    fullPage: false,
  });
  const addBtn = await page.locator('.dx-toolbar .dx-icon-edit-button-addrow, .dx-datagrid-addrow-button').count();
  console.log('jobs add buttons', addBtn);

  await browser.close();
  console.log('SHOTS_OK', OUT_DIR);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
