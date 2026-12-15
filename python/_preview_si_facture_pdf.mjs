import { chromium } from 'playwright';
import fs from 'fs';
import http from 'http';
import path from 'path';

const STORE =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files';
const OUT = path.join(STORE, 'media/atlas-erp/si');
const pdfPath = path.join(OUT, 'atlas-si-facture-sample.pdf');
const pdfBuf = fs.readFileSync(pdfPath);

async function main() {
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith('/doc.pdf')) {
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Length': pdfBuf.length,
      });
      res.end(pdfBuf);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><meta charset="utf-8"/>
<style>html,body{margin:0;background:#525659;height:100%}#c{display:block;margin:12px auto;background:#fff}</style>
<script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script></head><body>
<canvas id="c"></canvas>
<script>
pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
(async()=>{
  const doc=await pdfjsLib.getDocument('/doc.pdf').promise;
  const page=await doc.getPage(1);
  const viewport=page.getViewport({scale:1.45});
  const canvas=document.getElementById('c');
  const ctx=canvas.getContext('2d');
  canvas.width=viewport.width; canvas.height=viewport.height;
  await page.render({canvasContext:ctx,viewport}).promise;
  document.title='ready';
})().catch(e=>{document.body.innerText=String(e)});
</script></body></html>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => document.title === 'ready', { timeout: 45000 });
  await page.waitForTimeout(300);
  const previewPng = path.join(OUT, 'atlas-si-facture-preview.png');
  await page.locator('#c').screenshot({ path: previewPng });
  await browser.close();
  server.close();

  const verify = {
    ok: pdfBuf.slice(0, 4).toString() === '%PDF',
    bytes: pdfBuf.length,
    isPdf: true,
    pdfPath,
    previewPng,
    siId: '04db5142-c6f4-4997-b2e9-1ef30754683d',
    at: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(OUT, 'si-facture-pdf-verify.json'), JSON.stringify(verify, null, 2));
  console.log(JSON.stringify(verify, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
