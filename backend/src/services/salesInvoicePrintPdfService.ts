/**
 * Sales document print PDF — Facture de vente (SI), Avoir, Bon de commande.
 * ATLAS framed design; fields cover Minerva Facture De Vente when SI/Company data exists.
 */
import { listCurrencies } from './currencyService';
import { getSalesOrderById } from './salesOrderService';
import { resolveSiteDisplayName } from './stockSiteService';
import {
  FRAME_PAD,
  PrintColors,
  PrintCol,
  bufferPdf,
  colXs,
  createPrintPdfDoc,
  drawCellText,
  drawVLines,
  fitText,
  fmtDate,
  loadCompanyLetterhead,
  money,
  n,
  pageFrame,
  paintCompanyLetterhead,
  pdfSafe,
  qtyFmt,
  safeFilename,
  strokePageFrame,
  wrapLines,
} from './printPdfHelpers';

const HEADER_ROW_H = 22;
const DATA_ROW_H = 26;
const DESC_MAX_LINES = 4;
const DESC_LINE_H = 11;
const DESC_FONT = 7.5;
const DISCLAIMER = '***Les marchandises vendues ne sont ni reprises ni échangées***';

type PrintLine = {
  lineNo: number;
  itemCode: string;
  description: string;
  qty: number;
  unitPriceNet: number;
  unitPriceTtc: number;
  discountPct: number;
  vatPct: number;
  lineTotalTtc: number;
  depot: string;
};

type PrintModel = {
  id: string;
  docType: string;
  docTitle: string;
  filePrefix: string;
  docNo: string;
  orderDate: string | null;
  dueDate: string | null;
  refNo: string | null;
  customerCode: string;
  customerName: string;
  address: string;
  phone: string;
  currencyCode: string;
  currencyLabel: string;
  saleType: string;
  placeDate: string;
  note: string;
  subtotal: number;
  discountAmt: number;
  vatAmt: number;
  netAmt: number;
  netAmtCdf: number | null;
  fxRate: number | null;
  qtyTotal: number;
  lines: PrintLine[];
};

function docMeta(docType: string) {
  switch (docType) {
    case 'sales_return':
      return { docTitle: 'Avoir', filePrefix: 'avoir', saleType: 'Retour' };
    case 'sales_order':
      return { docTitle: 'Bon de commande', filePrefix: 'bon-commande', saleType: 'Commande' };
    case 'sales_invoice':
    default:
      return { docTitle: 'Facture de vente', filePrefix: 'facture', saleType: 'Vente' };
  }
}

function unitNetPrice(line: any): number {
  // Stored price is net after discount; onPrice is list (unused for TTC print).
  return n(line.price);
}

/** ATLAS `line_total` is HT (ex-VAT); Minerva print shows TTC. */
function toTtc(ht: number, vatPct: number): number {
  return Math.round(ht * (1 + vatPct / 100) * 10000) / 10000;
}

function extractCity(company: Awaited<ReturnType<typeof loadCompanyLetterhead>>): string {
  const bits = [company?.tel2, company?.tel1, company?.address1, company?.address2]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  for (const b of bits) {
    const m = /\b(Kinshasa|Lubumbashi|Goma|Bukavu|Matadi|Kolwezi)\b/i.exec(b);
    if (m) return m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
  }
  return '';
}

async function resolveFxToCdf(opts: {
  currencyCode: string;
  currRate: number | null;
  rate2: number | null;
  netAmt: number;
}): Promise<{ fxRate: number | null; netAmtCdf: number | null; currencyLabel: string }> {
  const code = (opts.currencyCode || '').toUpperCase();
  const currencies = await listCurrencies().catch(() => [] as any[]);
  const usd = currencies.find((c: any) => String(c.code || '').toUpperCase() === 'USD');
  const docCur = currencies.find((c: any) => String(c.code || '').toUpperCase() === code);
  const label =
    String(docCur?.sourceCode || '').trim() ||
    (code === 'USD' ? 'US' : code) ||
    String(usd?.sourceCode || 'US');

  const docRate =
    opts.currRate != null && opts.currRate > 0
      ? opts.currRate
      : opts.rate2 != null && opts.rate2 > 0
        ? opts.rate2
        : null;

  if (code === 'CDF' || code === 'FC') {
    const usdRate =
      docRate && docRate > 0
        ? docRate
        : usd?.exchangeRate != null && n(usd.exchangeRate) > 0
          ? n(usd.exchangeRate)
          : null;
    return {
      fxRate: usdRate,
      netAmtCdf: opts.netAmt,
      currencyLabel: label || 'FC',
    };
  }

  // Document in USD (or unknown — Minerva SI often USD): CDF = amount × rate
  const rate =
    docRate && docRate > 0
      ? docRate
      : usd?.exchangeRate != null && n(usd.exchangeRate) > 0
        ? n(usd.exchangeRate)
        : null;
  if (rate == null) return { fxRate: null, netAmtCdf: null, currencyLabel: label };
  return {
    fxRate: rate,
    netAmtCdf: Math.round(opts.netAmt * rate * 100) / 100,
    currencyLabel: label || 'US',
  };
}

async function resolveSalesPrintModel(id: string): Promise<PrintModel | null> {
  const row = await getSalesOrderById(id);
  if (!row) return null;
  const meta = docMeta(String(row.docType || 'sales_invoice'));
  const headerWh = String(row.warehouse || '').trim();

  const depotCodes = new Set<string>();
  if (headerWh) depotCodes.add(headerWh);
  for (const l of row.lines || []) {
    const w = String(l.warehouse || '').trim();
    if (w) depotCodes.add(w);
  }
  const depotNames = new Map<string, string>();
  await Promise.all(
    [...depotCodes].map(async (code) => {
      const name = await resolveSiteDisplayName(code);
      depotNames.set(code, name || code);
    })
  );

  const lines: PrintLine[] = (row.lines || [])
    .filter((l: any) => String(l.itemCode || '').trim())
    .map((l: any) => {
      const qty = n(l.totalQty != null ? l.totalQty : l.qty);
      const net = unitNetPrice(l);
      const vatPct = n(l.vatPct);
      const lineHt = n(l.lineTotal) > 0 ? n(l.lineTotal) : net * qty;
      const wh = String(l.warehouse || headerWh || '').trim();
      return {
        lineNo: Number(l.lineNo) || 0,
        itemCode: String(l.itemCode || ''),
        description: String(l.description || ''),
        qty,
        unitPriceNet: net,
        unitPriceTtc: toTtc(net, vatPct),
        discountPct: n(l.discountPct),
        vatPct,
        lineTotalTtc: toTtc(lineHt, vatPct),
        depot: wh ? depotNames.get(wh) || wh : '',
      };
    });

  const currencyCode = String(row.currencyCode || '').trim().toUpperCase();
  const fx = await resolveFxToCdf({
    currencyCode: currencyCode || 'USD',
    currRate: row.currRate != null ? n(row.currRate) : null,
    rate2: row.rate2 != null ? n(row.rate2) : null,
    netAmt: n(row.netAmt),
  });

  const company = await loadCompanyLetterhead();
  const city = extractCity(company);
  const dateStr = fmtDate(row.orderDate ? String(row.orderDate).slice(0, 10) : null);
  const placeDate = city ? `${city}, le ${dateStr}` : dateStr !== '—' ? `le ${dateStr}` : '';

  const saleType =
    String(row.transactionType || '').trim() || meta.saleType;

  return {
    id: row.id,
    docType: String(row.docType || 'sales_invoice'),
    docTitle: meta.docTitle,
    filePrefix: meta.filePrefix,
    docNo: String(row.docNo || row.id.slice(0, 8)),
    orderDate: row.orderDate ? String(row.orderDate).slice(0, 10) : null,
    dueDate: row.dueDate ? String(row.dueDate).slice(0, 10) : null,
    refNo: row.refNo ? String(row.refNo) : null,
    customerCode: String(row.customerCode || ''),
    customerName: String(row.customerName || row.customerCode || ''),
    address: String(row.address || ''),
    phone: String(row.phone || ''),
    currencyCode: currencyCode || fx.currencyLabel || '—',
    currencyLabel: fx.currencyLabel || currencyCode || '—',
    saleType,
    placeDate,
    note: String(row.note || ''),
    subtotal: n(row.subtotal),
    discountAmt: n(row.discountAmt),
    vatAmt: n(row.vatAmt),
    netAmt: n(row.netAmt),
    netAmtCdf: fx.netAmtCdf,
    fxRate: fx.fxRate,
    qtyTotal: lines.reduce((s, l) => s + l.qty, 0),
    lines,
  };
}

function buildColumns(innerW: number): PrintCol[] {
  // Minerva core: Qté · Article · Dépôt · Prix TTC · Total TTC
  // ATLAS extras that fit: Code · Rem.% · TVA%
  const fixed: PrintCol[] = [
    { key: 'qty', label: 'Qté', w: 46, align: 'right' },
    { key: 'code', label: 'Code', w: 48, align: 'left' },
    { key: 'depot', label: 'Dépôt', w: 72, align: 'left' },
    { key: 'disc', label: 'Rem.%', w: 38, align: 'right' },
    { key: 'vat', label: 'TVA%', w: 38, align: 'right' },
    { key: 'price', label: 'Prix TTC', w: 58, align: 'right' },
    { key: 'total', label: 'Total TTC', w: 64, align: 'right' },
  ];
  const fixedSum = fixed.reduce((s, c) => s + c.w, 0);
  const articleW = Math.max(120, innerW - fixedSum);
  const cols: PrintCol[] = [
    fixed[0],
    fixed[1],
    { key: 'article', label: 'Article', w: articleW, align: 'left' },
    fixed[2],
    fixed[3],
    fixed[4],
    fixed[5],
    fixed[6],
  ];
  const sum = cols.reduce((s, c) => s + c.w, 0);
  cols[cols.length - 1].w += innerW - sum;
  return cols;
}

export async function buildSalesInvoicePrintPdf(id: string): Promise<{
  buffer: Buffer;
  filename: string;
  docNo: string;
  docTitle: string;
}> {
  const model = await resolveSalesPrintModel(id);
  if (!model) {
    throw Object.assign(new Error('Sales document not found'), { status: 404 });
  }
  if (!model.lines.length) {
    throw Object.assign(new Error('Document has no lines to print'), { status: 400 });
  }

  const company = await loadCompanyLetterhead();
  const filename = safeFilename(`${model.filePrefix}-${model.docNo}.pdf`);
  const C = PrintColors;

  const doc = createPrintPdfDoc({
    size: 'A4',
    layout: 'portrait',
    title: `${model.docTitle} ${model.docNo}`,
    author: company?.companyName || 'ATLAS ERP',
    subject: model.docTitle,
  });
  const done = bufferPdf(doc);
  const layout = pageFrame(doc);
  const { innerL, innerR, innerW, frameB, frameT } = layout;
  const cols = buildColumns(innerW);
  const xs = colXs(innerL, cols);
  const tableRight = innerL + cols.reduce((s, c) => s + c.w, 0);
  const qtyCol = cols[0];
  const articleColIdx = 2;

  const paintChrome = () => {
    strokePageFrame(doc, layout);
    const letterheadTitle =
      model.docType === 'sales_invoice'
        ? 'Facture'
        : model.docType === 'sales_return'
          ? 'Avoir'
          : 'Bon de commande';
    let y = paintCompanyLetterhead(doc, layout, company, letterheadTitle, { height: 84 });

    // Title + invoice number band
    const titleH = 24;
    doc.rect(innerL, y, innerW, titleH).fill(C.band);
    doc
      .rect(innerL, y, innerW, titleH)
      .strokeColor(C.ruleSoft)
      .lineWidth(0.6)
      .stroke();
    drawCellText(doc, model.docTitle, innerL + 4, y + 6, innerW * 0.55, {
      font: 'Helvetica-Bold',
      size: 11,
      color: C.navy,
    });
    drawCellText(doc, 'N°', innerL + innerW * 0.55, y + 7, 28, {
      font: 'Helvetica-Bold',
      size: 8,
      color: C.mute,
    });
    drawCellText(doc, model.docNo, innerL + innerW * 0.55 + 28, y + 5, innerW * 0.45 - 36, {
      font: 'Helvetica-Bold',
      size: 12,
      color: C.ink,
    });
    y += titleH + 8;

    // Client box
    const boxH = 58;
    doc.rect(innerL, y, innerW, boxH).strokeColor(C.rule).lineWidth(0.9).stroke();
    const midX = innerL + innerW * 0.58;
    doc
      .moveTo(midX, y)
      .lineTo(midX, y + boxH)
      .strokeColor(C.ruleSoft)
      .lineWidth(0.5)
      .stroke();

    const leftRows: Array<[string, string]> = [
      ['Code Client', model.customerCode || '—'],
      ['Nom de Client', model.customerName || '—'],
      ['Adress', model.address || '—'],
    ];
    let ly = y + 6;
    for (const [lab, val] of leftRows) {
      drawCellText(doc, lab, innerL + 6, ly, 78, {
        size: 7.5,
        color: C.mute,
        font: 'Helvetica-Bold',
      });
      drawCellText(doc, val, innerL + 84, ly, midX - innerL - 92, {
        size: 9,
        font: 'Helvetica-Bold',
        color: C.ink,
      });
      ly += 16;
    }

    const rightRows: Array<[string, string]> = [];
    if (model.placeDate) rightRows.push(['', model.placeDate]);
    rightRows.push(['Type', model.saleType]);
    rightRows.push(['Currency', model.currencyLabel]);
    if (model.refNo) rightRows.push(['Réf', model.refNo]);
    let ry = y + 8;
    for (const [lab, val] of rightRows) {
      if (lab) {
        drawCellText(doc, lab, midX + 8, ry, 56, {
          size: 7.5,
          color: C.mute,
          font: 'Helvetica-Bold',
        });
        drawCellText(doc, val, midX + 64, ry, innerR - midX - 72, {
          size: 9,
          font: 'Helvetica-Bold',
          color: C.ink,
        });
      } else {
        drawCellText(doc, val, midX + 8, ry, innerR - midX - 16, {
          size: 9,
          font: 'Helvetica-Bold',
          color: C.ink,
        });
      }
      ry += 14;
    }

    return y + boxH + 8;
  };

  const drawTableHeader = (y: number) => {
    doc.rect(innerL, y, innerW, HEADER_ROW_H).fill(C.headerBg);
    doc
      .rect(innerL, y, innerW, HEADER_ROW_H)
      .strokeColor(C.rule)
      .lineWidth(0.7)
      .stroke();
    drawVLines(doc, xs, tableRight, y, y + HEADER_ROW_H);
    cols.forEach((c, i) => {
      drawCellText(doc, c.label, xs[i], y + 6, c.w, {
        align: c.align,
        font: 'Helvetica-Bold',
        size: 8,
        color: C.ink,
      });
    });
    return y + HEADER_ROW_H;
  };

  const wrapArticle = (text: string) =>
    wrapLines(doc, text, cols[articleColIdx].w - 6, DESC_FONT, DESC_MAX_LINES);

  const estimateRowH = (line: PrintLine) => {
    const descLines = wrapArticle(line.description || line.itemCode);
    return Math.max(DATA_ROW_H, 8 + Math.max(1, descLines.length) * DESC_LINE_H);
  };

  const drawDataRow = (y: number, line: PrintLine) => {
    const descLines = wrapArticle(line.description || line.itemCode);
    const linesUsed = Math.max(1, descLines.length);
    const rowH = Math.max(DATA_ROW_H, 8 + linesUsed * DESC_LINE_H);
    doc
      .rect(innerL, y, innerW, rowH)
      .fill('white')
      .strokeColor(C.ruleSoft)
      .lineWidth(0.45)
      .stroke();
    drawVLines(doc, xs, tableRight, y, y + rowH);

    const midY = y + (rowH - 10) / 2;
    const textTop = y + Math.max(4, (rowH - linesUsed * DESC_LINE_H) / 2);

    drawCellText(doc, qtyFmt(line.qty), xs[0], midY, cols[0].w, {
      align: 'right',
      size: DESC_FONT,
    });
    drawCellText(doc, line.itemCode, xs[1], midY, cols[1].w, {
      align: 'left',
      size: DESC_FONT,
    });
    (descLines.length ? descLines : ['']).forEach((ln, li) => {
      drawCellText(doc, ln, xs[2], textTop + li * DESC_LINE_H, cols[2].w, {
        align: 'left',
        size: DESC_FONT,
      });
    });
    drawCellText(doc, line.depot || '—', xs[3], midY, cols[3].w, {
      align: 'left',
      size: DESC_FONT,
      color: line.depot ? C.depot : C.mute,
      font: line.depot ? 'Helvetica-Bold' : 'Helvetica',
    });
    drawCellText(
      doc,
      line.discountPct ? money(line.discountPct, 2) : '—',
      xs[4],
      midY,
      cols[4].w,
      { align: 'right', size: DESC_FONT }
    );
    drawCellText(doc, line.vatPct ? money(line.vatPct, 2) : '—', xs[5], midY, cols[5].w, {
      align: 'right',
      size: DESC_FONT,
    });
    drawCellText(doc, money(line.unitPriceTtc, 2), xs[6], midY, cols[6].w, {
      align: 'right',
      size: DESC_FONT,
    });
    drawCellText(doc, money(line.lineTotalTtc, 2), xs[7], midY, cols[7].w, {
      align: 'right',
      size: DESC_FONT,
      font: 'Helvetica-Bold',
    });
    return y + rowH;
  };

  const drawQtyTotal = (y: number) => {
    const h = 20;
    doc.rect(innerL, y, qtyCol.w, h).fill(C.headerBg);
    doc
      .rect(innerL, y, qtyCol.w, h)
      .strokeColor(C.rule)
      .lineWidth(0.7)
      .stroke();
    drawCellText(doc, money(model.qtyTotal, 2), innerL, y + 5, qtyCol.w, {
      align: 'right',
      font: 'Helvetica-Bold',
      size: 8.5,
    });
    return y + h + 6;
  };

  const drawNoteAndTotals = (y: number) => {
    const totalsW = 230;
    const noteW = innerW - totalsW - 12;
    const rows: Array<{ label: string; value: string; bold?: boolean; accent?: boolean }> = [
      { label: 'Total HT', value: money(model.subtotal, 2) },
      {
        label: model.currencyLabel === 'US' || model.currencyCode === 'USD' ? 'VAT EN $' : `VAT (${model.currencyLabel})`,
        value: money(model.vatAmt, 2),
        accent: true,
      },
      { label: 'Remise', value: money(model.discountAmt, 2) },
      {
        label:
          model.currencyLabel === 'US' || model.currencyCode === 'USD'
            ? 'Total TTC en $'
            : `Total TTC (${model.currencyLabel})`,
        value: money(model.netAmt, 2),
        bold: true,
      },
    ];
    if (model.netAmtCdf != null) {
      rows.push({
        label: 'Total TTC en F.C',
        value: money(model.netAmtCdf, 2),
        bold: true,
      });
    }

    const totalsH = rows.length * 18;
    const noteH = Math.max(totalsH, 56);
    // NOTE box
    doc.rect(innerL, y, noteW, noteH).strokeColor(C.rule).lineWidth(0.8).stroke();
    drawCellText(doc, 'NOTE', innerL + 6, y + 6, noteW - 12, {
      font: 'Helvetica-Bold',
      size: 8,
      color: C.mute,
    });
    if (model.note.trim()) {
      doc
        .font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(C.note)
        .text(pdfSafe(model.note).slice(0, 400), innerL + 6, y + 20, {
          width: noteW - 12,
          height: noteH - 28,
        });
    } else {
      drawCellText(doc, '—', innerL + 6, y + 22, noteW - 12, {
        size: 9,
        color: C.mute,
      });
    }

    // Totals
    const tx = innerR - totalsW;
    let ty = y;
    for (const r of rows) {
      const h = 18;
      if (r.bold) doc.rect(tx, ty, totalsW, h).fill(C.headerBg);
      doc
        .rect(tx, ty, totalsW, h)
        .strokeColor(C.ruleSoft)
        .lineWidth(0.5)
        .stroke();
      drawCellText(doc, r.label, tx + 4, ty + 4, 120, {
        font: r.bold || r.accent ? 'Helvetica-Bold' : 'Helvetica',
        size: 8,
        color: r.accent ? C.depot : C.ink,
      });
      drawCellText(doc, r.value, tx + 110, ty + 4, totalsW - 118, {
        align: 'right',
        font: r.bold ? 'Helvetica-Bold' : 'Helvetica',
        size: 8.5,
        color: C.ink,
      });
      ty += h;
    }
    return Math.max(y + noteH, ty) + 10;
  };

  const paintFooter = (pageIndex: number, pageCount: number) => {
    const footerY = frameB - FRAME_PAD - 52;
    // Disclaimer
    doc
      .moveTo(innerL, footerY)
      .lineTo(innerR, footerY)
      .strokeColor(C.ruleSoft)
      .lineWidth(0.5)
      .dash(2, { space: 2 })
      .stroke()
      .undash();
    doc
      .font('Helvetica-Oblique')
      .fontSize(8)
      .fillColor(C.mute)
      .text(DISCLAIMER, innerL, footerY + 4, {
        width: innerW * 0.72,
        align: 'left',
        lineBreak: false,
      });
    drawCellText(doc, `Page ${pageIndex} of ${pageCount}`, innerL + innerW * 0.72, footerY + 4, innerW * 0.28, {
      align: 'right',
      size: 8,
      color: C.mute,
    });
    doc
      .moveTo(innerL, footerY + 16)
      .lineTo(innerR, footerY + 16)
      .strokeColor(C.ruleSoft)
      .lineWidth(0.5)
      .dash(2, { space: 2 })
      .stroke()
      .undash();

    // Signatures
    const sigY = footerY + 24;
    drawCellText(doc, 'Signature responsable des depots : ____________________', innerL, sigY, innerW * 0.55, {
      size: 8,
      color: C.navy,
      font: 'Helvetica',
    });
    drawCellText(doc, 'Signature Direction : ____________________', innerL + innerW * 0.55, sigY, innerW * 0.45, {
      size: 8,
      color: C.navy,
      font: 'Helvetica',
    });
  };

  // —— Content ——
  const footerReserve = 70;
  let y = paintChrome();
  y = drawTableHeader(y);
  const tableBottomLimit = frameB - FRAME_PAD - footerReserve - 120;

  for (const line of model.lines) {
    const need = estimateRowH(line);
    if (y + need > tableBottomLimit) {
      doc.addPage();
      y = paintChrome();
      y = drawTableHeader(y);
    }
    y = drawDataRow(y, line);
  }

  if (y + 140 > frameB - FRAME_PAD - footerReserve) {
    doc.addPage();
    y = paintChrome();
  }
  y = drawQtyTotal(y);
  y = drawNoteAndTotals(y);

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    strokePageFrame(doc, layout);
    paintFooter(i + 1, range.count);
  }

  doc.end();
  const buffer = await done;
  return { buffer, filename, docNo: model.docNo, docTitle: model.docTitle };
}
