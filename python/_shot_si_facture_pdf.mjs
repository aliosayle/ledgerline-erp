import { chromium } from 'playwright';
import fs from 'fs';
import http from 'http';
import path from 'path';

const STORE =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files';
const OUT = path.join(STORE, 'media/atlas-erp/si');
fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:5174';
const API = 'http://127.0.0.1:3010';
const SI_ID = '04db5142-c6f4-4997-b2e9-1ef30754683d';

async function main() {
  const login = await (
    await fetch(`${API}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    })
  ).json();
  const token = login?.data?.token;
  if (!token) throw new Error('login failed');
  const headers = { Authorization: `Bearer ${token}` };

  const pdfRes = await fetch(`${API}/api/v1/sales-orders/${SI_ID}/print.pdf`, { headers });
  const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
  const pdfPath = path.join(OUT, 'atlas-si-facture-sample.pdf');
  fs.writeFileSync(pdfPath, pdfBuf);
  const isPdf = pdfBuf.slice(0, 4).toString() === '%PDF';
  const disposition = pdfRes.headers.get('Content-Disposition') || '';

  const previewPng = path.join(OUT, 'atlas-si-facture-preview.png');
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith('/doc.pdf')) {
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Length': pdfBuf.length,
      });
      res.end(pdfBuf);
      return;
    }
    if (req.url === '/' || req.url === '/view') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><meta charset="utf-8"/>
<style>html,body{margin:0;background:#525659;height:100%}#c{display:block;margin:12px auto;box-shadow:0 4px 24px rgba(0,0,0,.35);background:#fff}</style>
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
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  const browser = await chromium.launch({ headless: true });
  const previewPage = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  await previewPage.goto(`http://127.0.0.1:${port}/view`, {
    waitUntil: 'networkidle',
    timeout: 60000,
  });
  await previewPage.waitForFunction(() => document.title === 'ready', { timeout: 45000 });
  await previewPage.waitForTimeout(400);
  await previewPage.locator('#c').screenshot({ path: previewPng });
  server.close();

  // UI: open SI form → Print PDF button
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  // App may already route via hash/SPA — set token and open SI
  await page.evaluate((t) => {
    localStorage.setItem('token', t);
    localStorage.setItem('authToken', t);
  }, token);
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 60000 });
  // Navigate via account ops / sales invoice if deep link available
  await page.waitForTimeout(800);

  // Try open SI from API-driven route patterns used in ATLAS
  const candidates = [
    `${BASE}/#/sales-invoice?id=${SI_ID}`,
    `${BASE}/?op=sales_invoice&id=${SI_ID}`,
  ];
  let formPrintVisible = false;
  let formShot = null;
  for (const url of candidates) {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(1200);
    const btn = page.locator('button').filter({ hasText: /^Print PDF$|^PDF…$/i }).first();
    if (await btn.count()) {
      formPrintVisible = await btn.isVisible().catch(() => false);
      if (formPrintVisible) {
        formShot = path.join(OUT, 'atlas-si-facture-form-button.png');
        await page.screenshot({ path: formShot, fullPage: false });
        break;
      }
    }
  }

  await browser.close();

  const verify = {
    ok: isPdf && pdfRes.status === 200,
    pdfStatus: pdfRes.status,
    isPdf,
    bytes: pdfBuf.length,
    disposition,
    pdfPath,
    previewPng,
    formPrintVisible,
    formShot,
    siId: SI_ID,
    at: new Date().toISOString(),
  };
  const verifyPath = path.join(OUT, 'si-facture-pdf-verify.json');
  fs.writeFileSync(verifyPath, JSON.stringify(verify, null, 2));
  console.log(JSON.stringify(verify, null, 2));
  if (!verify.ok) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
