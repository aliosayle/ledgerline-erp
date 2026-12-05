import PDFDocument from 'pdfkit';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { getJournalById } from './journalService';
import { getCompanyInfo, getCompanyLogo } from './companyInfoService';

type PrintLine = {
  accountCode: string;
  accountName: string;
  note: string;
  currencyCode: string;
  debit: number;
  credit: number;
  debitLc: number;
  creditLc: number;
};

type PrintModel = {
  docNo: string;
  journalDate: string | null;
  lines: PrintLine[];
  source: 'gl_journal' | 'ledger';
  id: string;
};

type CompanyLetterhead = {
  companyName: string | null;
  address1: string | null;
  address2: string | null;
  tel1: string | null;
  tel2: string | null;
  fax: string | null;
  email: string | null;
  logo: Buffer | null;
  logoMime: string | null;
};

type Col = { key: string; label: string; w: number; align: 'left' | 'right' | 'center' };

const C = {
  ink: '#111827',
  navy: '#1e3a5f',
  mute: '#4b5563',
  rule: '#374151',
  ruleSoft: '#9ca3af',
  headerBg: '#e5e7eb',
  band: '#f3f4f6',
};

/** Outer page margin — room for frame stroke. */
const PAGE_MARGIN = 28;
const FRAME_PAD = 10;
const HEADER_ROW_H = 18;
const DATA_ROW_H = 16;
const META_H = 22;
const FOOTER_BAND_H = 34;
const LETTERHEAD_H = 78;

function n(v: unknown) {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

function pdfSafe(s: string) {
  return String(s || '')
    .replace(/\u0000/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
}

function money(v: number) {
  return v.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtDate(raw: string | null | undefined) {
  if (!raw) return '—';
  const s = String(raw).slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return s;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function fitText(
  doc: PDFKit.PDFDocument,
  text: string,
  width: number,
  fontSize: number,
  font = 'Helvetica'
) {
  const raw = pdfSafe(text);
  doc.font(font).fontSize(fontSize);
  if (doc.widthOfString(raw) <= width) return raw;
  let t = raw;
  while (t.length > 1 && doc.widthOfString(`${t}…`) > width) t = t.slice(0, -1);
  return `${t}…`;
}

function wrapLines(
  doc: PDFKit.PDFDocument,
  text: string,
  width: number,
  fontSize: number,
  maxLines: number
) {
  const raw = pdfSafe(text).replace(/\s+/g, ' ').trim();
  if (!raw) return [] as string[];
  doc.font('Helvetica').fontSize(fontSize);
  const words = raw.split(' ');
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (doc.widthOfString(next) <= width) cur = next;
    else {
      if (cur) out.push(cur);
      cur = w;
      if (out.length >= maxLines - 1) break;
    }
  }
  if (out.length < maxLines && cur) out.push(cur);
  if (out.length === maxLines) {
    const joined = out.join(' ');
    if (joined !== raw) {
      let last = out[maxLines - 1];
      while (last.length > 1 && doc.widthOfString(`${last}…`) > width) last = last.slice(0, -1);
      out[maxLines - 1] = `${last}…`;
    }
  }
  return out;
}

async function loadFromGlJournal(id: string): Promise<PrintModel | null> {
  const j = await getJournalById(id);
  if (!j) return null;
  return {
    id: j.id,
    docNo: j.docNo || j.id.slice(0, 8),
    journalDate: j.journalDate || null,
    source: 'gl_journal',
    lines: (j.lines || []).map((l: any) => ({
      accountCode: String(l.accountCode || ''),
      accountName: String(l.accountName || ''),
      note: String(l.note || ''),
      currencyCode: String(l.currencyCode || '').slice(0, 4),
      debit: n(l.debit),
      credit: n(l.credit),
      debitLc: n(l.debitLc),
      creditLc: n(l.creditLc),
    })),
  };
}

async function loadFromLedger(journalId: string): Promise<PrintModel | null> {
  const jid = Number(journalId);
  if (!Number.isFinite(jid)) return null;
  const rows = await executeQuery<any>(
    `SELECT m.trans_no, m.auto_no, m.entry_date, m.account_code, m.currency_code,
            m.debit, m.credit, m.debit_lc, m.credit_lc, m.note, m.account_id,
            a.name AS account_name
     FROM account_movements m
     LEFT JOIN accounts a ON a.id = m.account_id
     WHERE m.journal_id = ?
     ORDER BY m.id ASC`,
    [jid]
  );
  if (!rows.length) return null;
  const head = rows[0];
  return {
    id: String(journalId),
    docNo: String(head.trans_no || head.auto_no || journalId),
    journalDate: head.entry_date ? String(head.entry_date).slice(0, 10) : null,
    source: 'ledger',
    lines: rows.map((r: any) => ({
      accountCode: String(r.account_code || ''),
      accountName: String(r.account_name || ''),
      note: String(r.note || ''),
      currencyCode: String(r.currency_code || '').slice(0, 4),
      debit: n(r.debit),
      credit: n(r.credit),
      debitLc: n(r.debit_lc),
      creditLc: n(r.credit_lc),
    })),
  };
}

export async function resolveJournalPrintModel(id: string): Promise<PrintModel | null> {
  const raw = String(id || '').trim();
  if (!raw) return null;
  const looksUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw);
  if (looksUuid) {
    const fromGl = await loadFromGlJournal(raw);
    if (fromGl) return fromGl;
  }
  const row = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM gl_journals WHERE posted_journal_id = ? ORDER BY updated_at DESC LIMIT 1`,
    [raw]
  );
  if (row?.id) {
    const fromGl = await loadFromGlJournal(row.id);
    if (fromGl?.lines.length) return fromGl;
  }
  return loadFromLedger(raw);
}

/** Column widths that always sum exactly to innerW (no right-edge clip). */
function buildColumns(innerW: number): Col[] {
  // Landscape: give Account room; Note takes remaining flex (primary reason for landscape).
  // Fixed cols sized for large LC amounts (e.g. 113,629,554.50 ≈ 70pt @ 8pt bold).
  const fixed: Array<Omit<Col, 'w'> & { w: number }> = [
    { key: 'code', label: 'Acc #', w: 62, align: 'left' },
    { key: 'name', label: 'Account', w: 120, align: 'left' },
    { key: 'curr', label: 'Curr.', w: 32, align: 'center' },
    { key: 'debit', label: 'Debit', w: 64, align: 'right' },
    { key: 'credit', label: 'Credit', w: 64, align: 'right' },
    { key: 'debitLc', label: 'Debit LC', w: 78, align: 'right' },
    { key: 'creditLc', label: 'Credit LC', w: 78, align: 'right' },
  ];
  const fixedSum = fixed.reduce((s, c) => s + c.w, 0);
  const noteW = Math.max(160, innerW - fixedSum);
  // Insert Note after Account
  const cols: Col[] = [
    fixed[0],
    fixed[1],
    { key: 'note', label: 'Note', w: noteW, align: 'left' },
    fixed[2],
    fixed[3],
    fixed[4],
    fixed[5],
    fixed[6],
  ];
  // Guard: snap last column so sum === innerW (float safety)
  const sum = cols.reduce((s, c) => s + c.w, 0);
  cols[cols.length - 1].w += innerW - sum;
  return cols;
}

function colXs(left: number, cols: Col[]) {
  const xs: number[] = [];
  let x = left;
  for (const c of cols) {
    xs.push(x);
    x += c.w;
  }
  return xs;
}

function drawCellText(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  y: number,
  w: number,
  opts: { align?: 'left' | 'right' | 'center'; font?: string; size?: number; color?: string }
) {
  const size = opts.size ?? 8;
  const font = opts.font ?? 'Helvetica';
  const pad = 3;
  doc
    .font(font)
    .fontSize(size)
    .fillColor(opts.color ?? C.ink)
    .text(fitText(doc, text, w - pad * 2, size, font), x + pad, y, {
      width: w - pad * 2,
      align: opts.align || 'left',
      lineBreak: false,
    });
}

function drawVLines(
  doc: PDFKit.PDFDocument,
  xs: number[],
  right: number,
  y0: number,
  y1: number
) {
  doc.strokeColor(C.ruleSoft).lineWidth(0.45);
  for (const x of xs.slice(1)) {
    doc.moveTo(x, y0).lineTo(x, y1).stroke();
  }
  doc.moveTo(right, y0).lineTo(right, y1).stroke();
  doc.moveTo(xs[0], y0).lineTo(xs[0], y1).stroke();
}

export async function buildJournalPrintPdf(id: string): Promise<{
  buffer: Buffer;
  filename: string;
  docNo: string;
}> {
  const model = await resolveJournalPrintModel(id);
  if (!model) {
    throw Object.assign(new Error('Journal not found'), { status: 404 });
  }
  if (!model.lines.length) {
    throw Object.assign(new Error('Journal has no lines to print'), { status: 400 });
  }

  const [companyMeta, companyLogo] = await Promise.all([
    getCompanyInfo().catch(() => null),
    getCompanyLogo().catch(() => null),
  ]);
  const company: CompanyLetterhead | null = companyMeta
    ? {
        companyName: companyMeta.companyName,
        address1: companyMeta.address1,
        address2: companyMeta.address2,
        tel1: companyMeta.tel1,
        tel2: companyMeta.tel2,
        fax: companyMeta.fax,
        email: companyMeta.email,
        logo: companyLogo?.buffer || null,
        logoMime: companyLogo?.mime || companyMeta.logoMime,
      }
    : null;

  const filename = `journal-entry-${model.docNo}.pdf`.replace(/[^\w.\-]+/g, '_');

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: PAGE_MARGIN,
      bufferPages: true,
      info: {
        Title: `Journal Entry ${model.docNo}`,
        Author: company?.companyName || 'ATLAS ERP',
        Subject: 'Journal Entry',
        Creator: 'ATLAS ERP',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c as Buffer));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const frameL = PAGE_MARGIN;
    const frameT = PAGE_MARGIN;
    const frameR = pageW - PAGE_MARGIN;
    const frameB = pageH - PAGE_MARGIN;
    const frameW = frameR - frameL;
    const innerL = frameL + FRAME_PAD;
    const innerR = frameR - FRAME_PAD;
    const innerW = innerR - innerL;
    const cols = buildColumns(innerW);
    const xs = colXs(innerL, cols);
    const tableRight = innerL + cols.reduce((s, c) => s + c.w, 0);

    const totalDebitLc = model.lines.reduce((s, l) => s + l.debitLc, 0);
    const totalCreditLc = model.lines.reduce((s, l) => s + l.creditLc, 0);

    /** Draw outer page frame + letterhead + meta; returns table top Y. */
    const paintChrome = () => {
      // Outer document frame
      doc
        .rect(frameL, frameT, frameW, frameB - frameT)
        .strokeColor(C.rule)
        .lineWidth(1.1)
        .stroke();

      // —— Letterhead band ——
      const lhTop = frameT + FRAME_PAD;
      const lhBottom = lhTop + LETTERHEAD_H;
      let textX = innerL;
      let logoDrawn = false;

      if (company?.logo && company.logoMime && /png|jpe?g/i.test(company.logoMime)) {
        try {
          const logoBox = 52;
          doc.image(company.logo, innerL, lhTop + 2, { fit: [logoBox, logoBox] });
          textX = innerL + logoBox + 10;
          logoDrawn = true;
        } catch {
          /* text-only */
        }
      }

      const brand = (company?.companyName || '').trim() || 'ATLAS ERP';
      const addr1 = String(company?.address1 || '').trim();
      const addr2 = String(company?.address2 || '').trim();
      const tel = [company?.tel1, company?.tel2]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .join('  ·  ');
      const fax = String(company?.fax || '').trim();
      const email = String(company?.email || '').trim();

      doc
        .font('Helvetica-Bold')
        .fontSize(13)
        .fillColor(C.navy)
        .text(brand, textX, lhTop + 4, {
          width: innerR - textX,
          lineBreak: false,
        });
      doc
        .font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(C.ink)
        .text('Journal Entry', textX, lhTop + 22, {
          width: innerR - textX,
          lineBreak: false,
        });

      let infoY = lhTop + 38;
      doc.font('Helvetica').fontSize(8).fillColor(C.mute);
      if (addr1) {
        doc.text(fitText(doc, addr1, innerR - textX, 8), textX, infoY, {
          width: innerR - textX,
          lineBreak: false,
        });
        infoY += 11;
      }
      if (addr2) {
        doc.text(fitText(doc, addr2, innerR - textX, 8), textX, infoY, {
          width: innerR - textX,
          lineBreak: false,
        });
        infoY += 11;
      }
      const contactBits = [
        tel ? `Tel: ${tel}` : '',
        fax ? `Fax: ${fax}` : '',
        email ? `Email: ${email}` : '',
      ].filter(Boolean);
      if (contactBits.length) {
        doc.text(fitText(doc, contactBits.join('   '), innerR - textX, 8), textX, infoY, {
          width: innerR - textX,
          lineBreak: false,
        });
      }

      // Letterhead bottom rule (full inner width)
      doc
        .moveTo(innerL, lhBottom)
        .lineTo(innerR, lhBottom)
        .strokeColor(C.rule)
        .lineWidth(0.9)
        .stroke();

      // —— Date / NO# meta band ——
      const metaTop = lhBottom;
      const metaBottom = metaTop + META_H;
      doc.rect(innerL, metaTop, innerW, META_H).fill(C.band);
      doc
        .rect(innerL, metaTop, innerW, META_H)
        .strokeColor(C.ruleSoft)
        .lineWidth(0.6)
        .stroke();

      drawCellText(doc, 'Date', innerL, metaTop + 6, 36, {
        size: 8,
        color: C.mute,
        font: 'Helvetica-Bold',
      });
      drawCellText(doc, fmtDate(model.journalDate), innerL + 34, metaTop + 5, 90, {
        size: 10,
        font: 'Helvetica-Bold',
        color: C.ink,
      });

      const noBlockW = 160;
      const noX = innerR - noBlockW;
      drawCellText(doc, 'NO#', noX, metaTop + 6, 36, {
        size: 8,
        color: C.mute,
        font: 'Helvetica-Bold',
      });
      drawCellText(doc, String(model.docNo), noX + 34, metaTop + 5, noBlockW - 40, {
        size: 10,
        font: 'Helvetica-Bold',
        color: C.ink,
      });

      void logoDrawn;
      return metaBottom;
    };

    const paintFooter = (tableBottom: number) => {
      const footerTop = frameB - FRAME_PAD - FOOTER_BAND_H;
      // Ensure table frame closes at footer
      const closeY = Math.min(tableBottom, footerTop);

      doc
        .moveTo(innerL, footerTop)
        .lineTo(innerR, footerTop)
        .strokeColor(C.rule)
        .lineWidth(0.8)
        .stroke();

      const colW = innerW / 3;
      const addr = [company?.address1, company?.address2]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .join(' · ');
      const tel = [company?.tel1, company?.tel2]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .join(' · ');
      const fax = String(company?.fax || '').trim();

      const blocks = [
        { label: 'Address', value: addr },
        { label: 'Tel', value: tel },
        { label: 'Fax', value: fax },
      ];
      blocks.forEach((b, i) => {
        const x = innerL + i * colW;
        doc
          .font('Helvetica-Bold')
          .fontSize(7)
          .fillColor(C.mute)
          .text(b.label, x + 2, footerTop + 4, { width: colW - 8, lineBreak: false });
        const lines = wrapLines(doc, b.value || '—', colW - 8, 7, 2);
        lines.forEach((ln, li) => {
          doc
            .font('Helvetica')
            .fontSize(7)
            .fillColor(C.ink)
            .text(ln, x + 2, footerTop + 14 + li * 9, {
              width: colW - 8,
              lineBreak: false,
            });
        });
      });

      return closeY;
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

    const drawDataRow = (y: number, line: PrintLine | null, isTotal = false) => {
      const h = isTotal ? DATA_ROW_H + 4 : DATA_ROW_H;
      doc
        .rect(innerL, y, innerW, h)
        .strokeColor(C.ruleSoft)
        .lineWidth(0.45)
        .stroke();
      drawVLines(doc, xs, tableRight, y, y + h);

      if (!line && !isTotal) return y + h;

      if (isTotal) {
        drawCellText(doc, money(totalDebitLc), xs[6], y + 5, cols[6].w, {
          align: 'right',
          font: 'Helvetica-Bold',
          size: 8.5,
        });
        drawCellText(doc, money(totalCreditLc), xs[7], y + 5, cols[7].w, {
          align: 'right',
          font: 'Helvetica-Bold',
          size: 8.5,
        });
        // Double underline under LC totals
        for (const i of [6, 7]) {
          const x0 = xs[i] + 3;
          const x1 = xs[i] + cols[i].w - 3;
          const uy = y + h - 4;
          doc.moveTo(x0, uy).lineTo(x1, uy).strokeColor(C.ink).lineWidth(0.8).stroke();
          doc
            .moveTo(x0, uy + 2)
            .lineTo(x1, uy + 2)
            .strokeColor(C.ink)
            .lineWidth(0.55)
            .stroke();
        }
        return y + h;
      }

      const row = line!;
      const values: Array<{ text: string; align: Col['align']; bold?: boolean }> = [
        { text: row.accountCode, align: 'left' },
        { text: row.accountName, align: 'left' },
        { text: row.note, align: 'left' },
        { text: row.currencyCode, align: 'center' },
        { text: money(row.debit), align: 'right' },
        { text: money(row.credit), align: 'right' },
        { text: money(row.debitLc), align: 'right' },
        { text: money(row.creditLc), align: 'right' },
      ];

      // Multi-line note/name if needed — expand row
      const nameLines = wrapLines(doc, row.accountName, cols[1].w - 6, 7.5, 2);
      const noteLines = wrapLines(doc, row.note, cols[2].w - 6, 7.5, 4);
      const linesUsed = Math.max(1, nameLines.length, noteLines.length);
      const rowH = Math.max(DATA_ROW_H, 4 + linesUsed * 9);

      // redraw taller cell if needed
      if (rowH > DATA_ROW_H) {
        doc
          .rect(innerL, y, innerW, rowH)
          .fill('white')
          .strokeColor(C.ruleSoft)
          .lineWidth(0.45)
          .stroke();
        drawVLines(doc, xs, tableRight, y, y + rowH);
      }

      values.forEach((v, i) => {
        if (i === 1 && nameLines.length > 1) {
          nameLines.forEach((ln, li) => {
            drawCellText(doc, ln, xs[i], y + 3 + li * 9, cols[i].w, {
              align: 'left',
              size: 7.5,
            });
          });
          return;
        }
        if (i === 2 && noteLines.length > 1) {
          noteLines.forEach((ln, li) => {
            drawCellText(doc, ln, xs[i], y + 3 + li * 9, cols[i].w, {
              align: 'left',
              size: 7.5,
            });
          });
          return;
        }
        drawCellText(doc, v.text, xs[i], y + (rowH - 10) / 2, cols[i].w, {
          align: v.align,
          size: 7.5,
        });
      });
      return y + rowH;
    };

    // —— Page 1 ——
    let y = paintChrome();
    y = drawTableHeader(y);
    const footerTop = frameB - FRAME_PAD - FOOTER_BAND_H;
    const tableBottomLimit = footerTop;

    for (const line of model.lines) {
      // Peek height
      const nameLines = wrapLines(doc, line.accountName, cols[1].w - 6, 7.5, 2);
      const noteLines = wrapLines(doc, line.note, cols[2].w - 6, 7.5, 4);
      const need = Math.max(DATA_ROW_H, 4 + Math.max(1, nameLines.length, noteLines.length) * 9);
      if (y + need + DATA_ROW_H + 8 > tableBottomLimit) {
        // Close current table side borders to footer, paint footer, new page
        doc
          .moveTo(innerL, y)
          .lineTo(innerL, footerTop)
          .strokeColor(C.ruleSoft)
          .lineWidth(0.45)
          .stroke();
        doc
          .moveTo(innerR, y)
          .lineTo(innerR, footerTop)
          .strokeColor(C.ruleSoft)
          .lineWidth(0.45)
          .stroke();
        paintFooter(y);
        doc.addPage();
        y = paintChrome();
        y = drawTableHeader(y);
      }
      y = drawDataRow(y, line);
    }

    // Totals row
    if (y + DATA_ROW_H + 8 > tableBottomLimit) {
      paintFooter(y);
      doc.addPage();
      y = paintChrome();
      y = drawTableHeader(y);
    }
    y = drawDataRow(y, null, true);

    // Fill remaining table area with empty grid rows (Minerva framed look — no dead void)
    while (y + DATA_ROW_H <= tableBottomLimit) {
      y = drawDataRow(y, null, false);
    }
    // Snap last edge to footer
    if (y < tableBottomLimit) {
      doc
        .rect(innerL, y, innerW, tableBottomLimit - y)
        .strokeColor(C.ruleSoft)
        .lineWidth(0.45)
        .stroke();
      drawVLines(doc, xs, tableRight, y, tableBottomLimit);
      y = tableBottomLimit;
    }

    paintFooter(y);

    // Footers on all pages (continuation pages already painted; ensure each page has footer)
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      // Outer frame again for safety on continued pages
      doc
        .rect(frameL, frameT, frameW, frameB - frameT)
        .strokeColor(C.rule)
        .lineWidth(1.1)
        .stroke();
    }

    doc.end();
  });

  return { buffer, filename, docNo: model.docNo };
}
