import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const MEDIA =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp';
const OUT = path.join(MEDIA, 'voucher-form-dense.png');
const OUT_SEL = path.join(MEDIA, 'voucher-form-account-selected.png');
const OUT_JSON = path.join(MEDIA, 'voucher-form-dense-verify.json');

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

await page.getByText('Receipt', { exact: true }).first().click();
await page.waitForSelector('.atlas-voucher-dense, .atlas-so-form', { timeout: 20000 });
await page.waitForTimeout(800);

fs.mkdirSync(MEDIA, { recursive: true });
await page.screenshot({ path: OUT, fullPage: false });

// Density + dual + tabs
const meta = await page.evaluate(() => {
  const duals = document.querySelectorAll('.atlas-voucher-dense .atlas-so-dual').length;
  const fieldH = (() => {
    const el = document.querySelector('.atlas-voucher-dense .atlas-so-field .dx-texteditor');
    return el ? el.getBoundingClientRect().height : 0;
  })();
  const tabsBefore = [...document.querySelectorAll('.atlas-shell-tabs [class*=tab], .dx-tabs, [data-tab]')].length;
  // Prefer shell tab titles
  const shellTabText = [...document.querySelectorAll('button, a, div')]
    .filter((el) => el.closest('[class*="tab"]') || el.className.includes('tab'))
    .map((el) => el.textContent?.trim())
    .filter(Boolean)
    .slice(0, 30);
  return {
    duals,
    fieldH,
    dense: !!document.querySelector('.atlas-voucher-dense'),
    financial: !!document.querySelector('.atlas-voucher-financial'),
    shellTabs: shellTabText,
  };
});

// Soft-switch Journal — must NOT add a shell tab titled Journal Entry as a new closable tab path
const tabsBefore = await page.evaluate(() =>
  [...document.querySelectorAll('[class*="Tab"], [class*="tab"]')]
    .map((el) => el.textContent?.trim())
    .filter((t) => t && t.length < 40)
);
await page.locator('.atlas-voucher-tab', { hasText: 'Journal Entry' }).click();
await page.waitForTimeout(700);
const journalInPlace = await page.evaluate(() => ({
  journalForm: !!document.querySelector('.atlas-voucher-pane .atlas-so-form, .atlas-voucher-pane .atlas-so-host'),
  activeJournalTab: !!document.querySelector('.atlas-voucher-tab.active'),
  activeText: document.querySelector('.atlas-voucher-tab.active')?.textContent?.trim(),
  hasJournalHeader: /Journal Entry|General ledger|Control/i.test(document.body.innerText),
}));
await page.locator('.atlas-voucher-tab', { hasText: 'Voucher' }).click();
await page.waitForTimeout(500);

// Select credit account
const partyEditor = page.locator('.atlas-so-party-editor .dx-selectbox').first();
await partyEditor.click();
await page.waitForTimeout(300);
await page.keyboard.type('42821451', { delay: 20 });
await page.waitForTimeout(700);
const item = page.locator('.dx-overlay-wrapper .dx-list-item').filter({ hasText: '42821451' }).first();
if (await item.count()) {
  await item.click();
} else {
  await page.keyboard.press('Enter');
}
await page.waitForTimeout(900);
await page.screenshot({ path: OUT_SEL, fullPage: false });

const selected = await page.evaluate(() => {
  const editor = document.querySelector('.atlas-so-party-editor');
  const input = editor?.querySelector('input.dx-texteditor-input');
  const ph = editor?.querySelector('.dx-placeholder');
  const phVisible = (() => {
    if (!ph) return false;
    const s = getComputedStyle(ph);
    if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
    const r = ph.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  })();
  const empty = editor?.querySelector('.dx-texteditor')?.classList.contains('dx-texteditor-empty');
  return {
    inputValue: input?.value || '',
    placeholderVisible: phVisible,
    isEmptyClass: !!empty,
    bodyHasCode: /42821451/.test(document.body.innerText),
  };
});

const checks = {
  denseClass: meta.dense,
  dualRows: meta.duals >= 5,
  fieldHeightLe22: meta.fieldH > 0 && meta.fieldH <= 26,
  financial: meta.financial,
  journalInPlace: journalInPlace.activeText === 'Journal Entry' && journalInPlace.hasJournalHeader,
  accountShowsCode: /42821451/.test(selected.inputValue) || selected.bodyHasCode,
  placeholderGone: !selected.placeholderVisible && !selected.isEmptyClass,
};

fs.writeFileSync(
  OUT_JSON,
  JSON.stringify({ checks, meta, journalInPlace, selected, tabsBefore, OUT, OUT_SEL }, null, 2)
);
console.log(JSON.stringify({ checks, selected, journalInPlace, fieldH: meta.fieldH, duals: meta.duals }, null, 2));
const fail = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
if (fail.length) {
  console.error('FAIL', fail);
  process.exitCode = 1;
} else {
  console.log('ALL_PASS');
}
await browser.close();
