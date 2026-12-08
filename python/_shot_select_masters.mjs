/** Screenshots: warehouse manage page + SO selects + add value appears in select. */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/masters'
  );
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE = process.env.ATLAS_FE || 'http://127.0.0.1:5174';
const API = process.env.ATLAS_API || 'http://127.0.0.1:3010/api/v1';

async function apiJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${url} ${JSON.stringify(body)}`);
  return body;
}

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);
}

async function openNav(page, label) {
  const btn = page
    .locator('aside button, aside a')
    .filter({ hasText: new RegExp(`^${label}$`, 'i') })
    .first();
  await btn.scrollIntoViewIfNeeded();
  await btn.click();
  await page.waitForTimeout(2000);
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(OUT_DIR, name), fullPage: false });
}

async function openSelectNearLabel(page, label) {
  const count = await page.locator('.dx-selectbox:visible').count();
  const labelEl = page.getByText(label, { exact: true }).first();
  if (!(await labelEl.count())) return false;
  const box = await labelEl.boundingBox();
  if (!box) return false;
  for (let i = 0; i < count; i++) {
    const el = page.locator('.dx-selectbox:visible').nth(i);
    const b = await el.boundingBox();
    if (b && Math.abs(b.y - box.y) < 20) {
      await el.click({ force: true });
      await page.waitForTimeout(700);
      return true;
    }
  }
  return false;
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(45000);
  await login(page);

  const loginRes = await apiJson(`${API}/auth/login`, {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  });
  const token =
    loginRes.token || loginRes.data?.token || loginRes.data?.accessToken || loginRes.accessToken;
  const auth = { Authorization: `Bearer ${token}` };
  const code = `S${Date.now().toString().slice(-6)}`;
  const name = `SHOT WH ${code}`;
  const created = await apiJson(`${API}/masters/warehouses`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ code, name, isActive: true, sortOrder: 9998 }),
  });

  for (const [label, file] of [
    ['Warehouses', 'warehouses-manage-page.png'],
    ['Jobs', 'jobs-manage-page.png'],
    ['Contacts', 'contacts-manage-page.png'],
    ['Departments', 'departments-manage-page.png'],
  ]) {
    await openNav(page, label);
    await page.waitForSelector('.dx-datagrid:visible', { timeout: 30000 });
    await page.waitForTimeout(800);
    await shot(page, file);
  }

  await openNav(page, 'Warehouses');
  await page.waitForTimeout(800);
  const refreshBtn = page
    .locator('.dx-datagrid:visible .dx-toolbar .dx-button')
    .filter({ has: page.locator('.dx-icon-refresh') })
    .first();
  if (await refreshBtn.count()) {
    await refreshBtn.click();
    await page.waitForTimeout(1000);
  }
  const search = page.locator('.dx-datagrid:visible .dx-datagrid-search-panel input').first();
  if (await search.count()) {
    await search.fill(code);
    await page.waitForTimeout(900);
  }
  await shot(page, 'warehouses-manage-added.png');

  await openNav(page, 'Sales Order');
  await page.waitForTimeout(2500);
  await shot(page, 'so-form-overview.png');

  if (await openSelectNearLabel(page, 'Ware House')) {
    const listSearch = page
      .locator('.dx-overlay-wrapper .dx-texteditor-input, .dx-list-search .dx-texteditor-input')
      .last();
    if (await listSearch.count()) {
      await listSearch.fill(code);
      await page.waitForTimeout(900);
    }
  }
  await shot(page, 'so-warehouse-select-new-value.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  await openSelectNearLabel(page, 'Job');
  await shot(page, 'so-job-select.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  await openSelectNearLabel(page, 'Contact');
  await shot(page, 'so-contact-select.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  await openSelectNearLabel(page, 'Depart.');
  await shot(page, 'so-depart-select.png');
  await page.keyboard.press('Escape');

  if (created?.data?.id) {
    await apiJson(`${API}/masters/warehouses/${created.data.id}`, {
      method: 'DELETE',
      headers: auth,
    }).catch(() => {});
  }

  await browser.close();
  const shots = fs.readdirSync(OUT_DIR).filter((f) => f.endsWith('.png'));
  fs.writeFileSync(
    path.join(OUT_DIR, 'select-masters-verify.json'),
    JSON.stringify({ outDir: OUT_DIR, testWarehouse: { code, name }, shots }, null, 2)
  );
  console.log('DONE', shots.join(', '));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
