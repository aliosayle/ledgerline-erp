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

const C = {
  ink: '#111827',
  navy: '#1e3a5f',
  mute: '#6b7280',
  rule: '#9ca3af',
  ruleSoft: '#d1d5db',
  headerBg: '#f3f4f6',
};

const MARGIN = 36;
const FOOTER_H = 36;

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

function money(v: number, digits = 2) {
  return v.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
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
  while (t.length > 1 && doc.widthOfString(t + '…') > width) t = t.slice(0, -1);
  return t + '…';
}

function wrapLines(
  doc: PDFKit.PDFDocument,
  text: string,
  width: number,
  fontSize: number,
  maxLines = 4
) {
  const raw = pdfSafe(text).replace(/\s+/g, ' ').trim();
  if (!raw) return [''];
  doc.font('Helvetica').fontSize(fontSize);
  const words = raw.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (doc.widthOfString(next) <= width) {
      cur = next;
    } else {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines && words.join(' ') !== lines.join(' ')) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && doc.widthOfString(last + '…') > width) last = last.slice(0, -1);
    lines[maxLines - 1] = last + '…';
  }
  return lines.length ? lines : [''];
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

/** Prefer ATLAS gl_journals UUID; fall back to numeric ledger journal_id. */
export async function resolveJournalPrintModel(id: string): Promise<PrintModel | null> {
  const raw = String(id || '').trim();
  if (!raw) return null;
  const looksUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw);
  if (looksUuid) {
    const fromGl = await loadFromGlJournal(raw);
    if (fromGl) return fromGl;
  }
  // Look up ATLAS header by posted_journal_id, else ledger movements.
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

type CompanyLetterhead = {
  companyName: string | null;
  address1: string | null;
  address2: string | null;
  tel1: string | null;
  tel2: string | null;
  fax: string | null;
  logo: Buffer | null;
  logoMime: string | null;
};

function drawLetterhead(
  doc: PDFKit.PDFDocument,
  left: number,
  pageWidth: number,
  company: CompanyLetterhead | null
) {
  const top = doc.page.margins.top;
  let textLeft = left;
  let logoBottom = top;

  if (company?.logo && company.logoMime && /png|jpe?g/i.test(company.logoMime)) {
    try {
      const logoH = 36;
      const logoW = 36;
      doc.image(company.logo, left, top, { fit: [logoW, logoH] });
      textLeft = left + logoW + 10;
      logoBottom = top + logoH;
    } catch {
      /* text-only */
    }
  }

  const brand = (company?.companyName || '').trim() || 'ATLAS ERP';
  const addr = [company?.address1, company?.address2]
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join('  ·  ');

  doc
    .font('Helvetica-Bold')
    .fontSize(12)
    .fillColor(C.navy)
    .text(brand, textLeft, top + 4, {
      width: pageWidth - (textLeft - left),
      lineBreak: false,
    });
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor(C.mute)
    .text('Journal Entry', textLeft, top + 20, {
      width: pageWidth - (textLeft - left),
      lineBreak: false,
    });

  let y = Math.max(logoBottom, top + 34) + 6;
  if (addr) {
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(C.mute)
      .text(fitText(doc, addr, pageWidth, 8), left, y, { width: pageWidth, lineBreak: false });
    y += 12;
  }

  doc
    .moveTo(left, y)
    .lineTo(left + pageWidth, y)
    .strokeColor(C.rule)
    .lineWidth(0.8)
    .stroke();
  doc.y = y + 10;
  return doc.y;
}

function drawMeta(
  doc: PDFKit.PDFDocument,
  left: number,
  pageWidth: number,
  model: PrintModel
) {
  const y = doc.y;
  doc.font('Helvetica').fontSize(9).fillColor(C.mute).text('Date', left, y, { lineBreak: false });
  doc
    .font('Helvetica-Bold')
    .fontSize(10)
    .fillColor(C.ink)
    .text(fmtDate(model.journalDate), left + 32, y - 1, { lineBreak: false });

  const noLabel = 'NO#';
  const noX = left + pageWidth * 0.55;
  doc.font('Helvetica').fontSize(9).fillColor(C.mute).text(noLabel, noX, y, { lineBreak: false });
  doc
    .font('Helvetica-Bold')
    .fontSize(10)
    .fillColor(C.ink)
    .text(String(model.docNo), noX + 28, y - 1, { lineBreak: false });

  doc.y = y + 16;
  doc
    .moveTo(left, doc.y)
    .lineTo(left + pageWidth, doc.y)
    .strokeColor(C.ruleSoft)
    .lineWidth(0.5)
    .stroke();
  doc.y += 8;
}

type Col = { key: string; label: string; w: number; align?: 'left' | 'right' | 'center' };

function buildColumns(pageWidth: number): Col[] {
  // Acc# Account Note Curr Debit Credit DebitLC CreditLC
  const units = [72, 118, 0, 36, 62, 62, 72, 72]; // Note flexes
  const fixed = units.reduce((s, w, i) => (i === 2 ? s : s + w), 0);
  units[2] = Math.max(90, pageWidth - fixed);
  const labels = ['Acc #', 'Account', 'Note', 'Curr', 'Debit', 'Credit', 'Debit LC', 'Credit LC'];
  const keys = ['code', 'name', 'note', 'curr', 'debit', 'credit', 'debitLc', 'creditLc'];
  const aligns: Array<'left' | 'right' | 'center'> = [
    'left',
    'left',
    'left',
    'center',
    'right',
    'right',
    'right',
    'right',
  ];
  return keys.map((key, i) => ({
    key,
    label: labels[i],
    w: units[i],
    align: aligns[i],
  }));
}

function drawTableHeader(doc: PDFKit.PDFDocument, left: number, cols: Col[], y: number) {
  const h = 16;
  doc.rect(left, y, cols.reduce((s, c) => s + c.w, 0), h).fill(C.headerBg);
  let x = left + 3;
  for (const c of cols) {
    doc
      .font('Helvetica-Bold')
      .fontSize(7.5)
      .fillColor(C.ink)
      .text(c.label, x, y + 4, {
        width: c.w - 6,
        align: c.align || 'left',
        lineBreak: false,
      });
    x += c.w;
  }
  doc
    .moveTo(left, y + h)
    .lineTo(left + cols.reduce((s, c) => s + c.w, 0), y + h)
    .strokeColor(C.rule)
    .lineWidth(0.6)
    .stroke();
  return y + h + 2;
}

function drawFooter(
  doc: PDFKit.PDFDocument,
  left: number,
  pageWidth: number,
  company: CompanyLetterhead | null
) {
  const bottom = doc.page.height - doc.page.margins.bottom;
  const y = bottom - FOOTER_H + 4;
  doc
    .moveTo(left, y)
    .lineTo(left + pageWidth, y)
    .strokeColor(C.ruleSoft)
    .lineWidth(0.5)
    .stroke();

  const address = [company?.address1, company?.address2]
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join(' · ');
  const tel = [company?.tel1, company?.tel2]
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join(' · ');
  const fax = String(company?.fax || '').trim();

  const parts = [
    address ? `Address: ${address}` : '',
    tel ? `Tel: ${tel}` : '',
    fax ? `Fax: ${fax}` : '',
  ].filter(Boolean);

  doc
    .font('Helvetica')
    .fontSize(7)
    .fillColor(C.mute)
    .text(parts.join('    ') || 'ATLAS ERP', left, y + 8, {
      width: pageWidth,
      lineBreak: false,
    });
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
        logo: companyLogo?.buffer || null,
        logoMime: companyLogo?.mime || companyMeta.logoMime,
      }
    : null;

  const filename = `journal-entry-${model.docNo}.pdf`.replace(/[^\w.\-]+/g, '_');

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: MARGIN,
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

    const left = doc.page.margins.left;
    const pageWidth = doc.page.width - left - doc.page.margins.right;
    const contentBottom = () => doc.page.height - doc.page.margins.bottom - FOOTER_H;
    const cols = buildColumns(pageWidth);
    const bodyPt = 8;
    const bodyLh = 10;
    const rowPad = 3;

    const startPageChrome = () => {
      drawLetterhead(doc, left, pageWidth, company);
      drawMeta(doc, left, pageWidth, model);
      doc.y = drawTableHeader(doc, left, cols, doc.y);
    };

    startPageChrome();

    let totalDebitLc = 0;
    let totalCreditLc = 0;

    for (const line of model.lines) {
      totalDebitLc += line.debitLc;
      totalCreditLc += line.creditLc;

      const noteLines = wrapLines(doc, line.note, cols[2].w - 6, bodyPt, 3);
      const nameLines = wrapLines(doc, line.accountName, cols[1].w - 6, bodyPt, 2);
      const rowH =
        rowPad * 2 + Math.max(1, noteLines.length, nameLines.length, 1) * bodyLh;

      if (doc.y + rowH > contentBottom()) {
        doc.addPage();
        startPageChrome();
      }

      const y0 = doc.y;
      const cells: Array<{ text: string | string[]; align?: string }> = [
        { text: line.accountCode },
        { text: nameLines },
        { text: noteLines },
        { text: line.currencyCode, align: 'center' },
        { text: line.debit ? money(line.debit) : '', align: 'right' },
        { text: line.credit ? money(line.credit) : '', align: 'right' },
        { text: line.debitLc ? money(line.debitLc) : '', align: 'right' },
        { text: line.creditLc ? money(line.creditLc) : '', align: 'right' },
      ];

      let x = left + 3;
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i];
        const cell = cells[i];
        const lines = Array.isArray(cell.text) ? cell.text : [String(cell.text || '')];
        let ty = y0 + rowPad;
        for (const ln of lines) {
          doc
            .font('Helvetica')
            .fontSize(bodyPt)
            .fillColor(C.ink)
            .text(fitText(doc, ln, c.w - 6, bodyPt), x, ty, {
              width: c.w - 6,
              align: (cell.align as any) || c.align || 'left',
              lineBreak: false,
            });
          ty += bodyLh;
        }
        x += c.w;
      }

      doc.y = y0 + rowH;
      doc
        .moveTo(left, doc.y)
        .lineTo(left + pageWidth, doc.y)
        .strokeColor(C.ruleSoft)
        .lineWidth(0.35)
        .stroke();
      doc.y += 1;
    }

    // Totals — LC only (Minerva-style)
    if (doc.y + 22 > contentBottom()) {
      doc.addPage();
      startPageChrome();
    }
    doc.y += 4;
    const totY = doc.y;
    const debitLcX =
      left + cols.slice(0, 6).reduce((s, c) => s + c.w, 0) + 3;
    const creditLcX = debitLcX + cols[6].w;
    doc.font('Helvetica-Bold').fontSize(8).fillColor(C.ink);
    doc.text(money(totalDebitLc), debitLcX, totY, {
      width: cols[6].w - 6,
      align: 'right',
      lineBreak: false,
    });
    doc.text(money(totalCreditLc), creditLcX, totY, {
      width: cols[7].w - 6,
      align: 'right',
      lineBreak: false,
    });
    // Double underline under LC totals
    const uY = totY + 11;
    for (const [x0, w] of [
      [debitLcX, cols[6].w - 6],
      [creditLcX, cols[7].w - 6],
    ] as const) {
      doc
        .moveTo(x0, uY)
        .lineTo(x0 + w, uY)
        .strokeColor(C.ink)
        .lineWidth(0.7)
        .stroke();
      doc
        .moveTo(x0, uY + 2)
        .lineTo(x0 + w, uY + 2)
        .strokeColor(C.ink)
        .lineWidth(0.5)
        .stroke();
    }

    const pageCount = doc.bufferedPageRange().count;
    for (let i = 0; i < pageCount; i++) {
      doc.switchToPage(i);
      drawFooter(doc, left, pageWidth, company);
    }

    doc.end();
  });

  return { buffer, filename, docNo: model.docNo };
}
