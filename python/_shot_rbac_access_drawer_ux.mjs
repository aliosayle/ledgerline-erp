import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
fs.mkdirSync(OUT_DIR, { recursive: true });
const BASE = 'http://127.0.0.1:5174';

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(1800);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
}

async function openJammalAccess(page) {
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
  const row = page.locator('tr:has-text("jammal")');
  if (!(await row.count())) throw new Error('jammal row missing');
  await row.locator('text=Edit access').click();
  await page.waitForTimeout(1000);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const failures = [];

  await login(page);
  await openJammalAccess(page);

  await page.getByText('Pages & verbs', { exact: true }).click();
  await page.waitForTimeout(500);

  const drawer = page.locator('.fixed.inset-0 .max-w-xl').first();
  const search = drawer.locator('#access-perm-search');
  if (!(await search.count())) failures.push('search input missing');

  // Footer Cancel/Save must remain visible; body fills above it
  const layout = await page.evaluate(() => {
    const panel = document.querySelector('.fixed.inset-0 .max-w-xl');
    if (!panel) return null;
    const footer = [...panel.querySelectorAll('button')].find((b) =>
      /Save access/i.test(b.textContent || '')
    );
    const body = panel.children[2]; // header, tabs, body, footer
    const cancel = [...panel.querySelectorAll('button')].find((b) =>
      /^Cancel$/i.test((b.textContent || '').trim())
    );
    const pr = panel.getBoundingClientRect();
    const br = body?.getBoundingClientRect();
    const fr = footer?.closest('div')?.getBoundingClientRect();
    return {
      panelH: Math.round(pr.height),
      bodyH: br ? Math.round(br.height) : 0,
      bodyBottom: br ? Math.round(br.bottom) : 0,
      footerTop: fr ? Math.round(fr.top) : 0,
      footerVisible: !!(cancel && footer),
      searchPlaceholder: document.querySelector('#access-perm-search')?.getAttribute('placeholder'),
    };
  });
  console.log('layout', layout);
  if (!layout?.footerVisible) failures.push('Cancel/Save not visible');
  if (!layout || layout.bodyH < 400) failures.push(`body too short: ${layout?.bodyH}`);
  if (layout && Math.abs(layout.bodyBottom - layout.footerTop) > 8) {
    failures.push(`gap body→footer: bodyBottom=${layout.bodyBottom} footerTop=${layout.footerTop}`);
  }

  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-access-drawer-fill.png'),
    fullPage: false,
  });

  await search.fill('voucher');
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => {
    const labels = [...document.querySelectorAll('.max-w-xl .text-sm.font-medium')]
      .map((el) => el.textContent?.trim())
      .filter(Boolean);
    const groups = [...document.querySelectorAll('.max-w-xl .text-xs.font-semibold.uppercase')]
      .map((el) => el.textContent?.trim())
      .filter(Boolean);
    return { labels, groups };
  });
  console.log('filtered', after);
  const hasVoucher = (after.labels || []).some((l) => /voucher/i.test(l || ''));
  const hasAccounts = (after.labels || []).some((l) => /Chart of Accounts/i.test(l || ''));
  if (!hasVoucher) failures.push('search voucher did not keep voucher rows');
  if (hasAccounts) failures.push('search voucher still shows Chart of Accounts');

  await page.screenshot({
    path: path.join(OUT_DIR, 'rbac-access-drawer-perm-search.png'),
    fullPage: false,
  });

  await browser.close();
  if (failures.length) {
    console.error('FAILURES', failures);
    process.exit(1);
  }
  console.log('ACCESS_DRAWER_UX_OK', OUT_DIR);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
