import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const OUT_DIR =
  process.argv[2] ||
  path.resolve(
    'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp'
  );
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE = 'http://127.0.0.1:5174';

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
  page.setDefaultTimeout(60000);
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForSelector('#username', { timeout: 20000 });
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);

  const side = page.locator('aside').first();
  const settingsBtn = side.locator('button').filter({ hasText: /^Settings$/i }).first();
  await settingsBtn.waitFor({ state: 'visible', timeout: 15000 });
  await settingsBtn.click();
  await page.waitForTimeout(1800);
  await page.getByText('Forms & documents', { exact: false }).first().waitFor({ state: 'visible', timeout: 15000 });

  const settingsShot = path.join(OUT_DIR, 'atlas-user-settings.png');
  await page.screenshot({ path: settingsShot, fullPage: false });

  // Open Journal Entry via sidebar
  let accounts = side.locator('button').filter({ hasText: /^Accounts$/i }).first();
  if (await accounts.isVisible().catch(() => false)) {
    const jeVisible = await side
      .locator('button')
      .filter({ hasText: /^Journal Entry$/i })
      .first()
      .isVisible()
      .catch(() => false);
    if (!jeVisible) {
      await accounts.click();
      await page.waitForTimeout(600);
    }
  }
  const jeBtn = side.locator('button').filter({ hasText: /^Journal Entry$/i }).first();
  await jeBtn.waitFor({ state: 'visible', timeout: 10000 });
  await jeBtn.click();
  await page.waitForTimeout(3000);

  const formVisible = await page
    .locator('.atlas-so-form, .atlas-so-host')
    .first()
    .isVisible()
    .catch(() => false);

  let curr2Text = null;
  if (formVisible) {
    // Prefer the Curr 2 field label in the JE form chrome
    const currLabel = page.locator('.atlas-so-form, .atlas-so-host').getByText(/^Curr\s*2$/i).first();
    await currLabel.waitFor({ state: 'visible', timeout: 15000 }).catch(() => null);
    curr2Text = await page.evaluate(() => {
      const host = document.querySelector('.atlas-so-form, .atlas-so-host');
      if (!host) return null;
      const labels = [...host.querySelectorAll('*')].filter((el) =>
        /^Curr\s*2$/i.test((el.textContent || '').trim())
      );
      for (const lab of labels) {
        const wrap = lab.closest('label, .atlas-so-field, div');
        const input = wrap?.querySelector?.('.dx-texteditor-input, input');
        if (input && input.value) return String(input.value);
        // sibling editor
        const sib = lab.parentElement?.querySelector?.('.dx-texteditor-input, input');
        if (sib && sib.value) return String(sib.value);
      }
      // fallback: any input near "USD"
      const inputs = [...host.querySelectorAll('.dx-texteditor-input')].map((i) => i.value);
      return inputs.find((v) => /USD|EUR|CDF|AED|OMR/i.test(v || '')) || inputs.slice(0, 8);
    });
  }

  const jeShot = path.join(OUT_DIR, 'atlas-user-settings-je-curr2.png');
  await page.screenshot({ path: jeShot, fullPage: false });

  const summary = {
    settingsShot,
    jeShot,
    formVisible,
    curr2Text,
    consoleErrors: consoleErrors.slice(0, 20),
  };
  fs.writeFileSync(path.join(OUT_DIR, 'atlas-user-settings-verify.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  await browser.close();
  if (!formVisible) process.exit(2);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
