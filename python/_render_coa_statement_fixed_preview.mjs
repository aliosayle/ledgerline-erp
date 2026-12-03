import { chromium } from 'playwright';
import fs from 'fs';
import http from 'http';
import path from 'path';

const OUT =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files/media/atlas-erp/coa-statement';
const pdfPath = path.join(OUT, 'account-statement-regenerated.pdf');
const pdf = fs.readFileSync(pdfPath);

const server = http.createServer((req, res) => {
  if (req.url?.startsWith('/statement.pdf')) {
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="statement.pdf"',
      'Content-Length': pdf.length,
    });
    res.end(pdf);
    return;
  }
  if (req.url === '/' || req.url === '/view') {
    const html = `<!doctype html>
<html><head><meta charset="utf-8"/><title>Statement preview</title>
<style>
html,body{margin:0;background:#525659;min-height:100%}
.wrap{padding:12px 0 24px}
canvas{display:block;margin:12px auto;box-shadow:0 4px 24px rgba(0,0,0,.35);background:#fff}
</style>
<script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script>
</head><body><div class="wrap" id="pages"></div>
<script>
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
(async () => {
  const doc = await pdfjsLib.getDocument('/statement.pdf').promise;
  window.__pageCount = doc.numPages;
  const host = document.getElementById('pages');
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const scale = 1.55;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.id = 'p' + i;
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    host.appendChild(canvas);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  }
  document.title = 'ready:' + doc.numPages;
})().catch(e => { document.body.innerText = String(e); });
</script>
</body></html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }
  res.writeHead(404);
  res.end();
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
console.log('serve', port, 'pdf_bytes', pdf.length);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 980, height: 1400 } });
await page.goto(`http://127.0.0.1:${port}/view`, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => String(document.title).startsWith('ready:'), { timeout: 45000 });
await page.waitForTimeout(300);
const pageCount = await page.evaluate(() => window.__pageCount);
console.log('pageCount', pageCount);

for (let i = 1; i <= pageCount; i++) {
  const out = path.join(OUT, `account-statement-regenerated-p${i}.png`);
  await page.locator(`#p${i}`).screenshot({ path: out });
  console.log('wrote', out, fs.statSync(out).size);
}

const firstOut = path.join(OUT, 'account-statement-regenerated-preview.png');
await page.locator('#p1').screenshot({ path: firstOut });
console.log('wrote', firstOut);

await browser.close();
server.close();
console.log('OK');
