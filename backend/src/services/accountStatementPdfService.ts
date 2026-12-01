import PDFDocument from 'pdfkit';
import { executeQuerySingle } from '../database/connection';
import {
  listAccountMovements,
  resolveAccountScope,
} from './accountMovementService';

export type AccountStatementFilters = {
  accountId: string;
  from?: string | null;
  to?: string | null;
  includeChildren?: boolean;
  q?: string | null;
  allowedAccountIds?: Set<string> | null;
};

/** Corporate palette — charcoal / navy on white, print-safe. */
const C = {
  ink: '#0f172a',
  navy: '#1e293b',
  slate: '#334155',
  mute: '#64748b',
  rule: '#cbd5e1',
  ruleSoft: '#e2e8f0',
  band: '#0f172a',
  bandText: '#f8fafc',
  tint: '#f1f5f9',
  white: '#ffffff',
  headerRow: '#1e293b',
};

const MARGIN = 48; // ~0.67"
const FOOTER_H = 36;
const HEADER_BAND_H = 52;

function money(n: number) {
  const v = Number.isFinite(n) ? n : 0;
  return v.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** PDFKit Helvetica is WinAnsi — strip glyphs that render as garbage. */
function pdfSafe(s: string) {
  return String(s || '')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\u2192|\u2190|\u00bb|\u00ab/g, '->')
    .replace(/\u00b7|\u2022|\u2219/g, '|')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '?');
}

function ymd(d: string | null | undefined) {
  if (!d) return '-';
  return String(d).slice(0, 10);
}

function todayStamp() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return {
    ymd: `${y}-${m}-${day}`,
    display: `${y}-${m}-${day} ${hh}:${mm}`,
  };
}

type Col = {
  key: string;
  label: string;
  w: number;
  align?: 'left' | 'right';
};

function buildColumns(pageWidth: number): Col[] {
  const specs: Array<Omit<Col, 'w'> & { weight: number }> = [
    { key: 'date', label: 'Date', weight: 52 },
    { key: 'doc', label: 'Document', weight: 88 },
    { key: 'ref', label: 'Reference', weight: 62 },
    { key: 'note', label: 'Description', weight: 150 },
    { key: 'debit', label: 'Debit', weight: 68, align: 'right' },
    { key: 'credit', label: 'Credit', weight: 68, align: 'right' },
    { key: 'balance', label: 'Balance', weight: 72, align: 'right' },
  ];
  const total = specs.reduce((s, c) => s + c.weight, 0);
  let used = 0;
  return specs.map((c, i) => {
    const w =
      i === specs.length - 1
        ? Math.max(48, Math.round((pageWidth - used) * 1000) / 1000)
        : Math.max(40, Math.floor((c.weight / total) * pageWidth));
    used += w;
    return { key: c.key, label: c.label, w, align: c.align };
  });
}

function cellText(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  y: number,
  opts: { width: number; align?: 'left' | 'right'; height?: number; fontSize?: number }
) {
  if (opts.fontSize) doc.fontSize(opts.fontSize);
  doc.text(pdfSafe(text), x, y, {
    width: opts.width,
    align: opts.align || 'left',
    height: opts.height ?? 11,
    ellipsis: true,
    lineBreak: true,
  });
}

async function openingBalanceBefore(
  accountIds: string[],
  from: string | null | undefined
): Promise<number> {
  if (!from || !accountIds.length) return 0;
  const ph = accountIds.map(() => '?').join(',');
  const row = await executeQuerySingle<{ bal: number }>(
    `SELECT COALESCE(SUM(debit - credit), 0) AS bal
     FROM account_movements
     WHERE account_id IN (${ph}) AND entry_date < ?`,
    [...accountIds, from]
  );
  return Number(row?.bal || 0);
}

function drawLetterhead(
  doc: PDFKit.PDFDocument,
  left: number,
  pageWidth: number,
  generated: string
) {
  const y0 = doc.page.margins.top - 8;
  doc.rect(0, 0, doc.page.width, HEADER_BAND_H + 12).fill(C.band);
  doc
    .fillColor(C.bandText)
    .font('Helvetica-Bold')
    .fontSize(11)
    .text('ATLAS ERP', left, y0 + 10, { width: pageWidth * 0.45, lineBreak: false });
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor('#94a3b8')
    .text('Financial statements', left, y0 + 26, {
      width: pageWidth * 0.45,
      lineBreak: false,
    });

  doc
    .font('Helvetica-Bold')
    .fontSize(14)
    .fillColor(C.bandText)
    .text('Account Statement', left, y0 + 12, {
      width: pageWidth,
      align: 'right',
      lineBreak: false,
    });
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor('#94a3b8')
    .text(`Generated ${generated}`, left, y0 + 30, {
      width: pageWidth,
      align: 'right',
      lineBreak: false,
    });

  doc.y = HEADER_BAND_H + 22;
}

function drawFooter(
  doc: PDFKit.PDFDocument,
  pageIndex: number,
  pageCount: number,
  meta: { code: string; period: string }
) {
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const pageWidth = right - left;
  const y = doc.page.height - doc.page.margins.bottom + 10;

  doc
    .moveTo(left, y - 8)
    .lineTo(right, y - 8)
    .strokeColor(C.rule)
    .lineWidth(0.6)
    .stroke();

  doc
    .font('Helvetica')
    .fontSize(7.5)
    .fillColor(C.mute)
    .text(pdfSafe(`Confidential  |  Account ${meta.code}  |  ${meta.period}`), left, y, {
      width: pageWidth * 0.72,
      lineBreak: false,
    });
  doc.text(`Page ${pageIndex} of ${pageCount}`, left, y, {
    width: pageWidth,
    align: 'right',
    lineBreak: false,
  });
}

function labelValue(
  doc: PDFKit.PDFDocument,
  label: string,
  value: string,
  x: number,
  y: number,
  labelW: number,
  valueW: number
) {
  doc.font('Helvetica').fontSize(8).fillColor(C.mute).text(label, x, y, {
    width: labelW,
    lineBreak: false,
  });
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(C.ink)
    .text(pdfSafe(value || '-'), x + labelW, y, {
      width: valueW,
      lineBreak: false,
    });
}

export async function buildAccountStatementPdf(
  filters: AccountStatementFilters
): Promise<{ buffer: Buffer; filename: string; accountCode: string }> {
  const from = filters.from || null;
  const to = filters.to || null;
  const includeChildren = Boolean(filters.includeChildren);
  const stamp = todayStamp();

  const scope = await resolveAccountScope(filters.accountId, includeChildren);
  if (!scope.account || !scope.accountIds?.length) {
    throw Object.assign(new Error('Account not found'), { status: 404 });
  }

  let accountIds = scope.accountIds;
  if (filters.allowedAccountIds) {
    accountIds = accountIds.filter((id) => filters.allowedAccountIds!.has(id));
    if (!accountIds.length) {
      throw Object.assign(new Error('Account out of scope'), {
        status: 403,
        code: 'SCOPE_DENIED',
      });
    }
  }

  const [movements, opening, acctDetail] = await Promise.all([
    listAccountMovements({
      accountId: filters.accountId,
      includeChildren,
      from,
      to,
      q: filters.q || null,
      skip: 0,
      take: 50_000,
      sortField: 'entryDate',
      sortOrder: 'asc',
      allowedAccountIds: filters.allowedAccountIds ?? null,
    }),
    openingBalanceBefore(accountIds, from),
    executeQuerySingle<{
      code: string;
      name: string;
      currency_code: string | null;
      contact: string | null;
      phone: string | null;
      address: string | null;
      category: string | null;
      control_type: string | null;
      is_header: number | boolean;
      is_active: number | boolean;
      parent_code: string | null;
      parent_name: string | null;
    }>(
      `SELECT a.code, a.name, a.contact, a.phone, a.address, a.category,
              a.control_type, a.is_header, a.is_active,
              c.code AS currency_code,
              p.code AS parent_code, p.name AS parent_name
       FROM accounts a
       LEFT JOIN currencies c ON c.id = a.currency_id
       LEFT JOIN accounts p ON p.id = a.parent_id
       WHERE a.id = ?
       LIMIT 1`,
      [filters.accountId]
    ),
  ]);

  if (!movements.account) {
    throw Object.assign(new Error('Account not found'), { status: 404 });
  }

  const rows = movements.rows || [];
  let running = opening;
  const lines = rows.map((r) => {
    running =
      Math.round((running + Number(r.debit || 0) - Number(r.credit || 0)) * 10000) / 10000;
    return {
      date: ymd(r.entryDate),
      doc: String(r.docTypeLabel || r.transNo || ''),
      ref: String(r.refNo || r.transNo || ''),
      note: String(r.note || ''),
      debit: Number(r.debit || 0),
      credit: Number(r.credit || 0),
      balance: running,
    };
  });

  const periodDebit = Number(movements.summary?.debit || 0);
  const periodCredit = Number(movements.summary?.credit || 0);
  const closing = Math.round((opening + periodDebit - periodCredit) * 10000) / 10000;

  const code = acctDetail?.code || movements.account.code;
  const name = acctDetail?.name || movements.account.name;
  const filename = `account-statement-${code}-${stamp.ymd}.pdf`;
  const periodLabel = `Period ${ymd(from)} to ${ymd(to)}`;
  const accountType = acctDetail?.is_header
    ? 'Main / header'
    : acctDetail?.control_type
      ? String(acctDetail.control_type)
      : 'Postable';

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: MARGIN,
      bufferPages: true,
      info: {
        Title: `Account Statement ${code}`,
        Author: 'ATLAS ERP',
        Subject: 'Account statement',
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
    const rowH = 15;
    const headerRowH = 18;

    const drawTableHeader = () => {
      const y = doc.y;
      doc.rect(left, y, pageWidth, headerRowH).fill(C.headerRow);
      doc.fillColor(C.white).font('Helvetica-Bold').fontSize(8);
      let x = left + 4;
      for (const c of cols) {
        cellText(doc, c.label, x, y + 5, {
          width: c.w - 8,
          align: c.align || 'left',
          height: 10,
          fontSize: 8,
        });
        x += c.w;
      }
      doc.y = y + headerRowH + 1;
      doc.fillColor(C.ink).font('Helvetica');
    };

    const ensureSpace = (need: number) => {
      if (doc.y + need > contentBottom()) {
        doc.addPage();
        drawLetterhead(doc, left, pageWidth, stamp.display);
        // Compact continuation banner
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(C.mute)
          .text(pdfSafe(`${code} - ${name}  |  ${periodLabel}  (continued)`), left, doc.y, {
            width: pageWidth,
          });
        doc.moveDown(0.45);
        drawTableHeader();
      }
    };

    // ---- Page 1 header + identity ----
    drawLetterhead(doc, left, pageWidth, stamp.display);

    // Account identity block
    doc
      .font('Helvetica-Bold')
      .fontSize(12)
      .fillColor(C.ink)
      .text(pdfSafe(`${code}  -  ${name}`), left, doc.y, { width: pageWidth });
    doc.moveDown(0.35);

    const idTop = doc.y;
    const colGap = 18;
    const half = (pageWidth - colGap) / 2;
    const labelW = 72;
    const valueW = half - labelW;

    labelValue(doc, 'Account code', code, left, idTop, labelW, valueW);
    labelValue(doc, 'Currency', acctDetail?.currency_code || '-', left + half + colGap, idTop, labelW, valueW);
    labelValue(doc, 'Account name', name, left, idTop + 14, labelW, valueW);
    labelValue(
      doc,
      'Status',
      acctDetail && !acctDetail.is_active ? 'Inactive' : 'Active',
      left + half + colGap,
      idTop + 14,
      labelW,
      valueW
    );
    labelValue(doc, 'Type', accountType, left, idTop + 28, labelW, valueW);
    labelValue(
      doc,
      'Category',
      acctDetail?.category || '-',
      left + half + colGap,
      idTop + 28,
      labelW,
      valueW
    );
    if (acctDetail?.parent_code) {
      labelValue(
        doc,
        'Parent',
        `${acctDetail.parent_code}${acctDetail.parent_name ? ` - ${acctDetail.parent_name}` : ''}`,
        left,
        idTop + 42,
        labelW,
        pageWidth - labelW
      );
      doc.y = idTop + 56;
    } else {
      doc.y = idTop + 44;
    }

    if (acctDetail?.contact || acctDetail?.phone || acctDetail?.address) {
      const bits = [
        acctDetail.contact ? `Contact: ${acctDetail.contact}` : null,
        acctDetail.phone ? `Tel: ${acctDetail.phone}` : null,
        acctDetail.address ? `Address: ${acctDetail.address}` : null,
      ].filter(Boolean);
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(C.slate)
        .text(pdfSafe(bits.join('   |   ')), left, doc.y, { width: pageWidth });
      doc.moveDown(0.35);
    }

    // Filter strip
    doc.moveDown(0.25);
    const filterY = doc.y;
    const filterH = filters.q ? 36 : 28;
    doc.rect(left, filterY, pageWidth, filterH).fillAndStroke(C.tint, C.ruleSoft);
    doc
      .font('Helvetica-Bold')
      .fontSize(7.5)
      .fillColor(C.mute)
      .text('STATEMENT FILTERS', left + 8, filterY + 6, { lineBreak: false });
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(C.ink)
      .text(
        pdfSafe(
          `From  ${ymd(from)}     To  ${ymd(to)}     |     Include children: ${
            includeChildren ? 'Yes' : 'No'
          }`
        ),
        left + 8,
        filterY + 16,
        { width: pageWidth - 16, lineBreak: false }
      );
    if (filters.q) {
      doc
        .fontSize(8)
        .fillColor(C.slate)
        .text(pdfSafe(`Text filter: ${filters.q}`), left + 8, filterY + 26, {
          width: pageWidth - 16,
          lineBreak: false,
        });
    }
    doc.y = filterY + filterH + 12;

    // Summary table
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor(C.navy)
      .text('Balance summary', left, doc.y, { width: pageWidth });
    doc.moveDown(0.3);

    const sumY = doc.y;
    const sumCols = [
      { label: 'Opening balance', value: money(opening) },
      { label: 'Period debit', value: money(periodDebit) },
      { label: 'Period credit', value: money(periodCredit) },
      { label: 'Closing balance', value: money(closing) },
    ];
    const sumW = pageWidth / 4;
    // header
    doc.rect(left, sumY, pageWidth, 16).fill(C.headerRow);
    sumCols.forEach((s, i) => {
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(C.white)
        .text(s.label, left + i * sumW + 6, sumY + 4, {
          width: sumW - 12,
          align: 'right',
          lineBreak: false,
        });
    });
    // values
    doc.rect(left, sumY + 16, pageWidth, 20).fillAndStroke(C.white, C.ruleSoft);
    sumCols.forEach((s, i) => {
      if (i > 0) {
        doc
          .moveTo(left + i * sumW, sumY + 16)
          .lineTo(left + i * sumW, sumY + 36)
          .strokeColor(C.ruleSoft)
          .lineWidth(0.5)
          .stroke();
      }
      doc
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor(C.ink)
        .text(s.value, left + i * sumW + 6, sumY + 21, {
          width: sumW - 12,
          align: 'right',
          lineBreak: false,
        });
    });
    doc.y = sumY + 46;

    // Ledger section title
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor(C.navy)
      .text('Statement lines', left, doc.y, { width: pageWidth });
    doc
      .font('Helvetica')
      .fontSize(7.5)
      .fillColor(C.mute)
      .text(
        pdfSafe(
          `Running balance = opening + cumulative (debit - credit).  Lines: ${lines.length.toLocaleString()}`
        ),
        left,
        doc.y + 2,
        { width: pageWidth }
      );
    doc.moveDown(0.55);

    drawTableHeader();

    // Opening row
    ensureSpace(rowH + 2);
    {
      const y = doc.y;
      doc.rect(left, y, pageWidth, rowH).fill(C.tint);
      doc.fillColor(C.slate).font('Helvetica-Oblique').fontSize(8);
      let x = left + 4;
      cellText(doc, ymd(from) === '-' ? '' : ymd(from), x, y + 3, {
        width: cols[0].w - 8,
        height: 11,
        fontSize: 8,
      });
      x += cols[0].w;
      cellText(doc, 'Opening balance', x, y + 3, {
        width: cols[1].w + cols[2].w + cols[3].w - 8,
        height: 11,
        fontSize: 8,
      });
      x += cols[1].w + cols[2].w + cols[3].w + cols[4].w + cols[5].w;
      doc.font('Helvetica-Bold');
      cellText(doc, money(opening), x, y + 3, {
        width: cols[6].w - 8,
        align: 'right',
        height: 11,
        fontSize: 8,
      });
      doc.y = y + rowH;
      doc
        .moveTo(left, doc.y)
        .lineTo(left + pageWidth, doc.y)
        .strokeColor(C.rule)
        .lineWidth(0.5)
        .stroke();
    }

    if (!lines.length) {
      ensureSpace(48);
      const y = doc.y;
      doc.rect(left, y, pageWidth, 40).strokeColor(C.ruleSoft).lineWidth(0.6).stroke();
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor(C.mute)
        .text('No movements in the selected period.', left, y + 14, {
          width: pageWidth,
          align: 'center',
        });
      doc.y = y + 44;
    } else {
      let rowIdx = 0;
      for (const line of lines) {
        ensureSpace(rowH + 1);
        const y = doc.y;
        if (rowIdx % 2 === 1) {
          doc.rect(left, y, pageWidth, rowH).fill(C.tint);
        }
        doc.fillColor(C.ink).font('Helvetica').fontSize(7.5);
        let x = left + 4;
        const cells = [
          line.date,
          line.doc,
          line.ref,
          line.note,
          line.debit ? money(line.debit) : '',
          line.credit ? money(line.credit) : '',
          money(line.balance),
        ];
        cols.forEach((c, i) => {
          const bold = i === 6;
          if (bold) doc.font('Helvetica-Bold');
          else doc.font('Helvetica');
          cellText(doc, cells[i], x, y + 3, {
            width: c.w - 8,
            align: c.align || 'left',
            height: 11,
            fontSize: 7.5,
          });
          x += c.w;
        });
        doc.y = y + rowH;
        doc
          .moveTo(left, doc.y)
          .lineTo(left + pageWidth, doc.y)
          .strokeColor(C.ruleSoft)
          .lineWidth(0.4)
          .stroke();
        rowIdx += 1;
      }
    }

    // Closing totals row
    ensureSpace(rowH + 8);
    {
      const y = doc.y + 2;
      doc.rect(left, y, pageWidth, rowH + 2).fill(C.navy);
      doc.fillColor(C.white).font('Helvetica-Bold').fontSize(8);
      let x = left + 4;
      cellText(doc, 'Period totals / closing', x, y + 4, {
        width: cols[0].w + cols[1].w + cols[2].w + cols[3].w - 8,
        height: 11,
        fontSize: 8,
      });
      x += cols[0].w + cols[1].w + cols[2].w + cols[3].w;
      cellText(doc, money(periodDebit), x, y + 4, {
        width: cols[4].w - 8,
        align: 'right',
        height: 11,
        fontSize: 8,
      });
      x += cols[4].w;
      cellText(doc, money(periodCredit), x, y + 4, {
        width: cols[5].w - 8,
        align: 'right',
        height: 11,
        fontSize: 8,
      });
      x += cols[5].w;
      cellText(doc, money(closing), x, y + 4, {
        width: cols[6].w - 8,
        align: 'right',
        height: 11,
        fontSize: 8,
      });
      doc.y = y + rowH + 6;
    }

    if (movements.totalCount > lines.length) {
      doc.moveDown(0.3);
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor('#92400e')
        .text(
          pdfSafe(
            `Note: statement capped at ${lines.length.toLocaleString()} of ${movements.totalCount.toLocaleString()} lines - narrow the date range.`
          ),
          left,
          doc.y,
          { width: pageWidth }
        );
    }

    // Footers on all pages
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      drawFooter(doc, i + 1, range.count, { code, period: periodLabel });
    }

    doc.end();
  });

  return { buffer, filename, accountCode: code };
}
