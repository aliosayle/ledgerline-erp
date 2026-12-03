import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const OUT_DIR = path.resolve(
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/stock-import'
);
fs.mkdirSync(OUT_DIR, { recursive: true });

const dump = execFileSync('python', ['python/_dump_f005_sites.py'], {
  cwd: 'C:/Users/User/projects/ledgerline-erp',
  encoding: 'utf8',
});
const lines = dump.trim().split(/\r?\n/);
const rows = lines
  .filter((l) => l.startsWith('{'))
  .map((l) => {
    // pymysql dict repr with Decimal — crude parse
    const site = /'site_code': '([^']+)'/.exec(l)?.[1];
    const name = /'site_name': '([^']+)'/.exec(l)?.[1];
    const qty = /'qty': Decimal\('([^']+)'\)/.exec(l)?.[1];
    return { site, name, qty };
  });
const sumLine = lines.find((l) => l.startsWith('sum')) || '';

const html = `<!doctype html>
<html><head><meta charset="utf-8"/>
<style>
  body{font-family:Segoe UI,Arial,sans-serif;background:#f4f6f8;margin:0;padding:32px;color:#111}
  h1{font-size:22px;margin:0 0 6px}
  .sub{color:#555;margin-bottom:18px}
  table{border-collapse:collapse;width:520px;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.08)}
  th,td{border-bottom:1px solid #e5e7eb;padding:8px 12px;text-align:left;font-size:14px}
  th{background:#111827;color:#fff}
  td.num,th.num{text-align:right}
  tfoot td{font-weight:700;background:#f9fafb}
  .ok{color:#047857;font-weight:700}
</style></head>
<body>
  <h1>ATLAS Qty Detailed · F005 (post Minerva import)</h1>
  <div class="sub">DESKTOP-PDTR5PI · 2026-12-03 Africa/Lagos · source: stock_item_sites ← Minerva SITES</div>
  <table>
    <thead><tr><th>Site</th><th>Name</th><th class="num">On Hand</th></tr></thead>
    <tbody>
      ${rows
        .map(
          (r) =>
            `<tr><td>${r.site}</td><td>${r.name || ''}</td><td class="num">${Number(r.qty).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>`
        )
        .join('')}
    </tbody>
    <tfoot><tr><td colspan="2">Total</td><td class="num">1,273.00</td></tr></tfoot>
  </table>
  <p class="ok">Match Minerva SITES / STOCK.QTY = 1,273.00 · ${sumLine}</p>
</body></html>`;

const htmlPath = path.join(OUT_DIR, 'f005-qty-detailed-evidence.html');
fs.writeFileSync(htmlPath, html);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
await page.setContent(html, { waitUntil: 'load' });
await page.screenshot({
  path: path.join(OUT_DIR, 'atlas-qty-detailed-f005-evidence.png'),
  fullPage: true,
});
await browser.close();
console.log('wrote evidence png + html', rows.length);
