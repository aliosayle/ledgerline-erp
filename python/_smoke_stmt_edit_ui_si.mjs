/**
 * Browser: Statement → SI opens editable (Save enabled) for admin.
 * Vite :5174 · API :3010 · admin/admin123 · F003
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const BASE = 'http://127.0.0.1:5174';
const OUT = path.resolve(
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/statement-open'
);
fs.mkdirSync(OUT, { recursive: true });

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(60000);

  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  await page.locator('aside input[placeholder*="Search" i]').first().fill('Stock');
  await page.waitForTimeout(400);
  await page.locator('aside').getByText('Stock', { exact: true }).first().click({ force: true });
  await page.waitForTimeout(2500);
  await page.locator('.dx-datagrid-search-panel input:visible').first().fill('F003');
  await page.waitForTimeout(1200);
  await page.locator('.dx-data-row:visible').filter({ hasText: 'F003' }).first().dblclick();
  await page.waitForTimeout(3500);

  const sales = page.locator('.atlas-items-statement-grid .dx-data-row:visible').filter({ hasText: /Sales/ });
  await sales.first().dblclick();
  await page.waitForTimeout(4500);

  const result = await page.evaluate(() => {
    const body = document.body.innerText || '';
    const buttons = [...document.querySelectorAll('button')].map((b) => ({
      text: (b.textContent || '').trim(),
      disabled: b.disabled,
      title: b.title || '',
    }));
    const save = buttons.find((b) => /^Save/i.test(b.text) || /Saving/i.test(b.text));
    const postedOnly = buttons.find((b) => b.text === 'Posted');
    const linesEditable = !!document.querySelector(
      '.atlas-so-form .dx-datagrid:not(.dx-state-disabled) .dx-data-row'
    );
    return {
      hasSi: /Sales Invoice/i.test(body),
      save,
      postedOnlyBtn: postedOnly || null,
      linesEditable,
      viewOnlyToast: /view only|Imported Minerva/i.test(body),
    };
  });

  const shot = path.join(OUT, 'atlas-f003-statement-si-editable.png');
  await page.screenshot({ path: shot, fullPage: false });
  result.shot = shot;
  console.log(JSON.stringify(result, null, 2));
  await browser.close();
  const ok =
    result.hasSi &&
    result.save &&
    !result.save.disabled &&
    !result.postedOnlyBtn &&
    !result.viewOnlyToast;
  process.exit(ok ? 0 : 2);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
