import { chromium } from 'playwright';
import fs from 'fs';
import http from 'http';
import path from 'path';

const STORE =
  'C:/Users/User/AppData/Local/Cursor/AgentStores/cursor_agent_stores/bc-f73a4031-ab38-4fa2-90cc-96d31cf969bb/files';
const OUT = path.join(STORE, 'media/atlas-erp/si');
fs.mkdirSync(OUT, { recursive: true });
const API = process.env.API || 'http://127.0.0.1:3010';
// SI17180451AZB — Minerva SITE 10 = DEPOT KASSIM
const SI_ID = process.env.SI_ID || 'c9454425-8d83-44a9-944c-92f7e9b9c0dd';

async function main() {
  const login = await (
    await fetch(`${API}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    })
  ).json();
  const token = login?.data?.token;
  if (!token) throw new Error('login failed ' + JSON.stringify(login));
  const headers = { Authorization: `Bearer ${token}` };

  const meta = await (await fetch(`${API}/api/v1/sales-orders/${SI_ID}`, { headers })).json();
  const doc = meta?.data;
  console.log(
    'doc',
    doc?.docNo,
    'hdrWh',
    doc?.warehouse,
    'lines',
    (doc?.lines || []).slice(0, 5).map((l) => ({ item: l.itemCode, wh: l.warehouse }))
  );

  const pdfRes = await fetch(`${API}/api/v1/sales-orders/${SI_ID}/print.pdf`, { headers });
  const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
  const pdfPath = path.join(OUT, 'atlas-si-facture-depot-proof.pdf');
  fs.writeFileSync(pdfPath, pdfBuf);
  console.log('pdf', pdfRes.status, pdfBuf.length, pdfBuf.slice(0, 4).toString());
  if (pdfBuf.slice(0, 4).toString() !== '%PDF') {
    throw new Error('not a pdf: ' + pdfBuf.slice(0, 200).toString());
  }

  const previewPng = path.join(OUT, 'atlas-si-facture-depot-proof.png');
  const html = `<!doctype html><html><head><meta charset="utf-8"/>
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
</script></body></html>`;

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
    res.end(html);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => document.title === 'ready', { timeout: 45000 });
  await page.waitForTimeout(400);
  await page.locator('#c').screenshot({ path: previewPng });
  await browser.close();
  server.close();

  let texts = [];
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const docp = await pdfjs.getDocument({ data: new Uint8Array(pdfBuf) }).promise;
    const p1 = await docp.getPage(1);
    const content = await p1.getTextContent();
    texts = content.items.map((i) => i.str).filter(Boolean);
  } catch (e) {
    console.warn('pdf text extract skip', e.message);
  }
  const joined = texts.join(' ');
  const verify = {
    siId: SI_ID,
    docNo: doc?.docNo,
    headerWarehouse: doc?.warehouse,
    lineWarehouses: [...new Set((doc?.lines || []).map((l) => l.warehouse).filter(Boolean))],
    pdfBytes: pdfBuf.length,
    hasDepotHeader: /D[eé]p[oô]t/i.test(joined),
    hasKassim: /KASSIM/i.test(joined),
    depotHits: texts.filter((t) => /depot|kassim|d[eé]p/i.test(t)),
    pdfPath,
    previewPng,
  };
  fs.writeFileSync(path.join(OUT, 'si-facture-depot-verify.json'), JSON.stringify(verify, null, 2));
  console.log(JSON.stringify(verify, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
