/**
 * Sales document print PDF — Facture (SI), Avoir (return), Bon de commande (SO).
 * Reuses printPdfHelpers letterhead/typography so other forms can follow the same pattern.
 */
import { getSalesOrderById } from './salesOrderService';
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
const META_H = 62;
/** Description wrap: more lines + taller line pitch so long text never overlaps. */
const DESC_MAX_LINES = 5;
const DESC_LINE_H = 12;
const DESC_FONT = 7.5;

type PrintLine = {
  lineNo: number;
  itemCode: string;
  description: string;
  qty: number;
  unitPrice: number;
  discountPct: number;
  vatPct: number;
  lineTotal: number;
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
  note: string;
  subtotal: number;
  discountAmt: number;
  vatAmt: number;
  netAmt: number;
  lines: PrintLine[];
};

function docMeta(docType: string) {
  switch (docType) {
    case 'sales_return':
      return { docTitle: 'Avoir', filePrefix: 'avoir' };
    case 'sales_order':
      return { docTitle: 'Bon de commande', filePrefix: 'bon-commande' };
    case 'sales_invoice':
    default:
      return { docTitle: 'Facture', filePrefix: 'facture' };
  }
}

function unitListPrice(line: any): number {
  const onPrice = n(line.onPrice);
  if (onPrice > 0) return onPrice;
  return n(line.price);
}

async function resolveSalesPrintModel(id: string): Promise<PrintModel | null> {
  const row = await getSalesOrderById(id);
  if (!row) return null;
  const meta = docMeta(String(row.docType || 'sales_invoice'));
  const lines = (row.lines || [])
    .filter((l: any) => String(l.itemCode || '').trim())
    .map((l: any) => ({
      lineNo: Number(l.lineNo) || 0,
      itemCode: String(l.itemCode || ''),
      description: String(l.description || ''),
      qty: n(l.totalQty != null ? l.totalQty : l.qty),
      unitPrice: unitListPrice(l),
      discountPct: n(l.discountPct),
      vatPct: n(l.vatPct),
      lineTotal: n(l.lineTotal),
    }));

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
    currencyCode: String(row.currencyCode || '').slice(0, 8) || '—',
    note: String(row.note || ''),
    subtotal: n(row.subtotal),
    discountAmt: n(row.discountAmt),
    vatAmt: n(row.vatAmt),
    netAmt: n(row.netAmt),
    lines,
  };
}

function buildColumns(innerW: number): PrintCol[] {
  const fixed: PrintCol[] = [
    { key: 'no', label: '#', w: 22, align: 'center' },
    { key: 'code', label: 'Code', w: 58, align: 'left' },
    { key: 'qty', label: 'Qté', w: 48, align: 'right' },
    { key: 'price', label: 'P.U.', w: 58, align: 'right' },
    { key: 'disc', label: 'Rem.%', w: 42, align: 'right' },
    { key: 'vat', label: 'TVA%', w: 42, align: 'right' },
    { key: 'total', label: 'Montant', w: 72, align: 'right' },
  ];
  const fixedSum = fixed.reduce((s, c) => s + c.w, 0);
  const descW = Math.max(140, innerW - fixedSum);
  const cols: PrintCol[] = [
    fixed[0],
    fixed[1],
    { key: 'desc', label: 'Désignation', w: descW, align: 'left' },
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
  const { innerL, innerR, innerW, frameB } = layout;
  const cols = buildColumns(innerW);
  const xs = colXs(innerL, cols);
  const tableRight = innerL + cols.reduce((s, c) => s + c.w, 0);

  const paintChrome = () => {
    strokePageFrame(doc, layout);
    let y = paintCompanyLetterhead(doc, layout, company, model.docTitle, { height: 84 });

    // Customer + meta band
    const bandTop = y + 6;
    const bandH = META_H;
    doc.rect(innerL, bandTop, innerW, bandH).fill(C.band);
    doc
      .rect(innerL, bandTop, innerW, bandH)
      .strokeColor(C.ruleSoft)
      .lineWidth(0.6)
      .stroke();

    const midX = innerL + innerW * 0.55;
    doc
      .font('Helvetica-Bold')
      .fontSize(8)
      .fillColor(C.mute)
      .text('Client', innerL + 6, bandTop + 5, { lineBreak: false });
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor(C.ink)
      .text(
        fitText(doc, model.customerName || model.customerCode || '—', midX - innerL - 16, 10, 'Helvetica-Bold'),
        innerL + 6,
        bandTop + 16,
        { width: midX - innerL - 16, lineBreak: false }
      );
    const custBits = [
      model.customerCode ? `Code: ${model.customerCode}` : '',
      model.phone ? `Tél: ${model.phone}` : '',
    ]
      .filter(Boolean)
      .join('   ');
    if (custBits) {
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(C.mute)
        .text(fitText(doc, custBits, midX - innerL - 16, 8), innerL + 6, bandTop + 30, {
          width: midX - innerL - 16,
          lineBreak: false,
        });
    }
    if (model.address) {
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(C.mute)
        .text(fitText(doc, model.address, midX - innerL - 16, 7.5), innerL + 6, bandTop + 40, {
          width: midX - innerL - 16,
          lineBreak: false,
        });
    }

    const metaRows: Array<[string, string]> = [
      ['N°', model.docNo],
      ['Date', fmtDate(model.orderDate)],
      ['Échéance', fmtDate(model.dueDate)],
      ['Devise', model.currencyCode],
    ];
    if (model.refNo) metaRows.push(['Réf', model.refNo]);
    let metaY = bandTop + 6;
    for (const [k, v] of metaRows) {
      drawCellText(doc, k, midX, metaY, 56, {
        size: 8,
        color: C.mute,
        font: 'Helvetica-Bold',
      });
      drawCellText(doc, v, midX + 52, metaY, innerR - midX - 58, {
        size: 9,
        font: 'Helvetica-Bold',
        color: C.ink,
      });
      metaY += 12;
    }

    return bandTop + bandH + 8;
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
      drawCellText(doc, c.label, xs[i], y + 5, c.w, {
        align: c.align,
        font: 'Helvetica-Bold',
        size: 8,
        color: C.ink,
      });
    });
    return y + HEADER_ROW_H;
  };

  const descPad = 6;
  const wrapDesc = (text: string) =>
    wrapLines(doc, text, cols[2].w - descPad, DESC_FONT, DESC_MAX_LINES);

  const estimateRowH = (line: PrintLine) => {
    const descLines = wrapDesc(line.description);
    const linesUsed = Math.max(1, descLines.length);
    return Math.max(DATA_ROW_H, 8 + linesUsed * DESC_LINE_H);
  };

  const drawDataRow = (y: number, line: PrintLine) => {
    const descLines = wrapDesc(line.description);
    const linesUsed = Math.max(1, descLines.length);
    const rowH = Math.max(DATA_ROW_H, 8 + linesUsed * DESC_LINE_H);
    doc
      .rect(innerL, y, innerW, rowH)
      .fill('white')
      .strokeColor(C.ruleSoft)
      .lineWidth(0.45)
      .stroke();
    drawVLines(doc, xs, tableRight, y, y + rowH);

    const values: Array<{ text: string; align: PrintCol['align'] }> = [
      { text: String(line.lineNo || ''), align: 'center' },
      { text: line.itemCode, align: 'left' },
      { text: '', align: 'left' }, // description drawn via wrapDesc below
      { text: qtyFmt(line.qty), align: 'right' },
      { text: money(line.unitPrice, 3), align: 'right' },
      { text: line.discountPct ? money(line.discountPct, 2) : '—', align: 'right' },
      { text: line.vatPct ? money(line.vatPct, 2) : '—', align: 'right' },
      { text: money(line.lineTotal, 3), align: 'right' },
    ];

    const textTop = y + Math.max(4, (rowH - linesUsed * DESC_LINE_H) / 2);

    values.forEach((v, i) => {
      if (i === 2) {
        const lines = descLines.length ? descLines : [''];
        lines.forEach((ln, li) => {
          drawCellText(doc, ln, xs[i], textTop + li * DESC_LINE_H, cols[i].w, {
            align: 'left',
            size: DESC_FONT,
          });
        });
        return;
      }
      drawCellText(doc, v.text, xs[i], y + (rowH - 10) / 2, cols[i].w, {
        align: v.align,
        size: DESC_FONT,
      });
    });
    return y + rowH;
  };

  const drawTotals = (y: number) => {
    const boxW = 210;
    const boxX = innerR - boxW;
    const rows: Array<{ label: string; value: string; bold?: boolean; net?: boolean }> = [
      { label: 'Sous-total', value: money(model.subtotal, 3) },
      { label: 'Remise', value: money(model.discountAmt, 3) },
      { label: 'TVA', value: money(model.vatAmt, 3) },
      {
        label: `Total (${model.currencyCode})`,
        value: money(model.netAmt, 3),
        bold: true,
        net: true,
      },
    ];
    let ty = y + 8;
    for (const r of rows) {
      const h = r.net ? 20 : 16;
      if (r.net) {
        doc.rect(boxX, ty, boxW, h).fill(C.headerBg);
      }
      doc
        .rect(boxX, ty, boxW, h)
        .strokeColor(C.ruleSoft)
        .lineWidth(0.5)
        .stroke();
      drawCellText(doc, r.label, boxX, ty + (r.net ? 5 : 3), 110, {
        font: r.bold ? 'Helvetica-Bold' : 'Helvetica',
        size: r.net ? 9 : 8,
        color: C.ink,
      });
      drawCellText(doc, r.value, boxX + 100, ty + (r.net ? 5 : 3), boxW - 106, {
        align: 'right',
        font: r.bold ? 'Helvetica-Bold' : 'Helvetica',
        size: r.net ? 9 : 8,
        color: C.ink,
      });
      ty += h;
    }
    return ty;
  };

  // —— Page 1 ——
  let y = paintChrome();
  y = drawTableHeader(y);
  const tableBottomLimit = frameB - FRAME_PAD - 110;

  for (const line of model.lines) {
    const need = estimateRowH(line);
    if (y + need > tableBottomLimit) {
      doc.addPage();
      y = paintChrome();
      y = drawTableHeader(y);
    }
    y = drawDataRow(y, line);
  }

  if (y + 90 > frameB - FRAME_PAD) {
    doc.addPage();
    y = paintChrome();
  }
  y = drawTotals(y);

  if (model.note.trim()) {
    const noteY = Math.max(y + 16, frameB - FRAME_PAD - 48);
    doc
      .font('Helvetica-Bold')
      .fontSize(8)
      .fillColor(C.mute)
      .text('Note', innerL, noteY, { lineBreak: false });
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(C.ink)
      .text(pdfSafe(model.note).slice(0, 500), innerL, noteY + 12, {
        width: innerW * 0.55,
        height: 36,
      });
  }

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    strokePageFrame(doc, layout);
  }

  doc.end();
  const buffer = await done;
  return { buffer, filename, docNo: model.docNo, docTitle: model.docTitle };
}
