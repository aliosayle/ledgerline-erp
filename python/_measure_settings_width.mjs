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

  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  // bust any stale module by hard navigation with cache disable
  await page.goto(BASE + '/login?cb=' + Date.now(), { waitUntil: 'networkidle' });
  await page.waitForSelector('#username');
  await page.fill('#username', 'admin');
  await page.fill('#password', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);

  await page.locator('header button[title="Account menu"]').click();
  await page.waitForTimeout(200);
  await page.locator('[role="menu"] button').filter({ hasText: /^Settings$/i }).click();
  await page.waitForTimeout(2000);
  await page.getByText('Forms & documents', { exact: false }).first().waitFor({ state: 'visible' });

  const info = await page.evaluate(() => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        tag: el.tagName,
        w: Math.round(r.width),
        l: Math.round(r.left),
        r: Math.round(r.right),
        maxW: cs.maxWidth,
        margin: `${cs.marginLeft}/${cs.marginRight}`,
        padding: `${cs.paddingLeft}/${cs.paddingRight}`,
        bg: cs.backgroundColor,
        cls: String(el.className || '').slice(0, 160),
      };
    };
    const main = document.querySelector('main');
    const pane = document.querySelector('[data-tab-active="1"]');
    const h2 = [...document.querySelectorAll('h2, [class*="uppercase"]')].find((h) =>
      /Forms\s*&\s*documents/i.test((h.textContent || '').trim())
    );
    const section = h2?.closest('section') || h2?.parentElement;
    const host = section?.parentElement;
    const root = pane?.querySelector(':scope > div > div, :scope > div') || pane?.firstElementChild;
    const dx = section?.querySelector('.dx-selectbox, .dx-texteditor');
    const mainR = main?.getBoundingClientRect();
    const secR = section?.getBoundingClientRect();
    return {
      main: box(main),
      pane: box(pane),
      root: box(root),
      host: box(host),
      section: box(section),
      dx: box(dx),
      gapLeft: mainR && secR ? Math.round(secR.left - mainR.left) : null,
      gapRight: mainR && secR ? Math.round(mainR.right - secR.right) : null,
      sectionVsMain: mainR && secR ? Math.round(secR.width / mainR.width * 1000) / 10 : null,
      hasMaxW2xl: !!document.querySelector('.max-w-2xl, .max-w-3xl, .max-w-xl'),
      hasMxAuto: [...document.querySelectorAll('[data-tab-active="1"] *')].some((el) =>
        /\bmx-auto\b/.test(String(el.className || ''))
      ),
    };
  });

  const shot = path.join(OUT_DIR, 'atlas-user-settings.png');
  await page.screenshot({ path: shot, fullPage: false });
  const verify = path.join(OUT_DIR, 'atlas-settings-fullbleed-verify.json');
  fs.writeFileSync(verify, JSON.stringify({ shot, info }, null, 2));
  console.log(JSON.stringify({ shot, info }, null, 2));
  await browser.close();

  if (info.gapLeft != null && info.gapLeft > 20) process.exitCode = 2;
  if (info.gapRight != null && info.gapRight > 20) process.exitCode = 2;
  if (info.sectionVsMain != null && info.sectionVsMain < 90) process.exitCode = 2;
  if (info.hasMaxW2xl || info.hasMxAuto) process.exitCode = 2;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
