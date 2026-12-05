import PDFDocument from 'pdfkit';
import { executeQuerySingle } from '../database/connection';
import {
  listAccountMovements,
  resolveAccountScope,
} from './accountMovementService';
import { getCompanyInfo, getCompanyLogo } from './companyInfoService';

export type AccountStatementFilters = {
  accountId: string;
  from?: string | null;
  to?: string | null;
  includeChildren?: boolean;
  q?: string | null;
  /** Restrict PDF lines to these movement ids (grid-filtered export). */
  ids?: string[] | null;
  /** Extra label printed under statement filters (e.g. "Grid filters applied"). */
  filterNote?: string | null;
  allowedAccountIds?: Set<string> | null;
};

/** Print-first — white page, thin charcoal rules, light gray headers (no solid black fills). */
const C = {
  ink: '#111827',
  navy: '#1e3a5f',
  slate: '#374151',
  mute: '#6b7280',
  rule: '#9ca3af',
  ruleSoft: '#d1d5db',
  tint: '#f9fafb',
  headerBg: '#f3f4f6', // light gray only — not ink-heavy
};

/** ~0.45" margins → A4 content width ≈ 530.28pt (595.28 - 65). */
const MARGIN = 32;
const FOOTER_H = 24;

function money(n: number) {
  const v = Number.isFinite(n) ? n : 0;
  return v.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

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

/** Body ledger type — compact for print density; amounts stay readable. */
const BODY_PT = 7.5;
const BODY_LH = 8.5; // line box for wrapped text
const ROW_PAD_Y = 1.5;

/**
 * Date | Doc/Ref | Description | Debit | Credit | Balance
 * Columns always sum exactly to pageWidth (full margin-to-margin).
 * Description is leftover after tight fixed mins — widest by far.
 */
function buildColumns(pageWidth: number): Col[] {
  // Tight floors at BODY_PT Helvetica (never truncate dates/amounts):
  // "2026-02-01"≈41, "Payment"≈31, money≈63, bold "-1,399,413,184.52"≈65.
  const dateW = 46;
  const docRefW = 72; // fits typical "Payment / 11106800" on one line at BODY_PT
  const debitW = 62;
  const creditW = 62;
  const balanceW = 64;
  const fixed = dateW + docRefW + debitW + creditW + balanceW;
  // Exact leftover — no Math.max that could overflow pageWidth.
  const noteW = Math.max(1, pageWidth - fixed);
  const cols: Col[] = [
    { key: 'date', label: 'Date', w: dateW },
    { key: 'docRef', label: 'Doc / Ref', w: docRefW },
    { key: 'note', label: 'Description', w: noteW },
    { key: 'debit', label: 'Debit', w: debitW, align: 'right' },
    { key: 'credit', label: 'Credit', w: creditW, align: 'right' },
    { key: 'balance', label: 'Balance', w: balanceW, align: 'right' },
  ];
  // Absorb float rounding into Description so edges stay flush with letterhead/filter.
  const sum = cols.reduce((s, c) => s + c.w, 0);
  if (Math.abs(sum - pageWidth) > 0.01) {
    cols[2].w = Math.max(1, cols[2].w + (pageWidth - sum));
  }
  return cols;
}

/** Soft clip for identity/header chrome only — never used on Description. */
function fitText(
  doc: PDFKit.PDFDocument,
  text: string,
  maxWidth: number,
  fontSize: number,
  font = 'Helvetica'
) {
  const raw = pdfSafe(text);
  doc.font(font).fontSize(fontSize);
  if (doc.widthOfString(raw) <= maxWidth) return raw;
  const ell = '...';
  let lo = 0;
  let hi = raw.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const trial = raw.slice(0, mid) + ell;
    if (doc.widthOfString(trial) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo <= 0 ? ell : raw.slice(0, lo) + ell;
}

/** Hard-split an unbreakable token across lines — no ellipsis. */
function splitToken(
  doc: PDFKit.PDFDocument,
  token: string,
  maxWidth: number
): string[] {
  const out: string[] = [];
  let cur = '';
  for (const ch of token) {
    const trial = cur + ch;
    if (doc.widthOfString(trial) <= maxWidth) {
      cur = trial;
    } else {
      if (cur) out.push(cur);
      cur = ch;
    }
  }
  if (cur) out.push(cur);
  return out.length ? out : [token];
}

/**
 * Unlimited word-wrap for ledger Description — no line cap, no ellipsis.
 * Oversized tokens are character-split so the full note still prints.
 */
function wrapLinesFull(
  doc: PDFKit.PDFDocument,
  text: string,
  maxWidth: number,
  fontSize: number,
  font = 'Helvetica'
): string[] {
  const raw = pdfSafe(text).replace(/\s+/g, ' ').trim();
  if (!raw) return [''];
  doc.font(font).fontSize(fontSize);
  if (doc.widthOfString(raw) <= maxWidth) return [raw];

  const words = raw.split(' ');
  const lines: string[] = [];
  let cur = '';
  const pushCur = () => {
    if (cur) {
      lines.push(cur);
      cur = '';
    }
  };

  for (const w of words) {
    if (doc.widthOfString(w) > maxWidth) {
      pushCur();
      lines.push(...splitToken(doc, w, maxWidth));
      continue;
    }
    const trial = cur ? `${cur} ${w}` : w;
    if (doc.widthOfString(trial) <= maxWidth) {
      cur = trial;
    } else {
      pushCur();
      cur = w;
    }
  }
  pushCur();
  return lines.length ? lines : [raw];
}

function formatDocRef(
  docType: string,
  ref: string,
  opts?: { doc?: PDFKit.PDFDocument; width?: number; fontSize?: number }
): string[] {
  const d = pdfSafe(docType).trim();
  const r = pdfSafe(ref).trim();
  if (d && r) {
    // Prefer one line when it fits the Doc/Ref column — halves row height for typical Payment/ref pairs.
    const one = `${d} / ${r}`;
    if (opts?.doc && opts.width && opts.width > 0) {
      const fontSize = opts.fontSize ?? BODY_PT;
      opts.doc.font('Helvetica').fontSize(fontSize);
      if (opts.doc.widthOfString(one) <= opts.width) return [one];
    }
    return [d, r];
  }
  if (d) return [d];
  if (r) return [r];
  return [''];
}

function cellText(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  y: number,
  opts: {
    width: number;
    align?: 'left' | 'right';
    fontSize?: number;
    font?: string;
    color?: string;
  }
) {
  const fontSize = opts.fontSize ?? BODY_PT;
  const font = opts.font ?? 'Helvetica';
  // Always re-set fill color — PDFKit keeps the last rect fill (zebra tint) otherwise.
  const fitted = fitText(doc, text, opts.width, fontSize, font);
  doc
    .fillColor(opts.color || C.ink)
    .font(font)
    .fontSize(fontSize)
    .text(fitted, x, y, {
      width: opts.width,
      align: opts.align || 'left',
      lineBreak: false,
    });
}

/** Draw fully wrapped lines (no cap); returns height used. */
function cellWrapFull(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  y: number,
  opts: {
    width: number;
    fontSize?: number;
    font?: string;
    color?: string;
  }
) {
  const fontSize = opts.fontSize ?? BODY_PT;
  const font = opts.font ?? 'Helvetica';
  const lines = wrapLinesFull(doc, text, opts.width, fontSize, font);
  doc.fillColor(opts.color || C.ink).font(font).fontSize(fontSize);
  lines.forEach((ln, i) => {
    doc.text(ln, x, y + i * BODY_LH, {
      width: opts.width,
      align: 'left',
      lineBreak: false,
    });
  });
  return Math.max(1, lines.length) * BODY_LH;
}

/** Draw Doc / Ref (single line when it fits; otherwise stacked / wrapped). */
function cellDocRef(
  doc: PDFKit.PDFDocument,
  docType: string,
  ref: string,
  x: number,
  y: number,
  width: number
) {
  const parts = formatDocRef(docType, ref, { doc, width, fontSize: BODY_PT });
  let yCursor = y;
  let totalH = 0;
  for (const part of parts) {
    const h = cellWrapFull(doc, part, x, yCursor, { width, fontSize: BODY_PT });
    yCursor += h;
    totalH += h;
  }
  return Math.max(BODY_LH, totalH);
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

type LetterheadCompany = {
  companyName?: string | null;
  address1?: string | null;
  address2?: string | null;
  logo?: Buffer | null;
  logoMime?: string | null;
};

function drawLetterhead(
  doc: PDFKit.PDFDocument,
  left: number,
  pageWidth: number,
  generated: string,
  continued?: { code: string; name: string; period: string },
  company?: LetterheadCompany | null
) {
  const top = doc.page.margins.top;

  doc
    .moveTo(left, top)
    .lineTo(left + pageWidth, top)
    .strokeColor(C.rule)
    .lineWidth(1)
    .stroke();

  let textLeft = left;
  if (company?.logo && company.logoMime && /png|jpe?g/i.test(company.logoMime)) {
    try {
      const logoH = 28;
      const logoW = 28;
      doc.image(company.logo, left, top + 6, { fit: [logoW, logoH] });
      textLeft = left + logoW + 8;
    } catch {
      /* keep text-only letterhead */
    }
  }

  const brand = (company?.companyName || '').trim() || 'ATLAS ERP';
  const sub =
    [company?.address1, company?.address2].filter((s) => !!String(s || '').trim()).join(' · ') ||
    'Financial statements';

  const row1 = top + 10;
  doc
    .font('Helvetica-Bold')
    .fontSize(10)
    .fillColor(C.navy)
    .text(brand, textLeft, row1, { width: pageWidth * 0.42 - (textLeft - left), lineBreak: false });
  doc
    .font('Helvetica-Bold')
    .fontSize(12)
    .fillColor(C.ink)
    .text('Account Statement', left + pageWidth * 0.42, row1, {
      width: pageWidth * 0.58,
      align: 'right',
      lineBreak: false,
    });

  const row2 = row1 + 16;
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor(C.mute)
    .text(sub, textLeft, row2, {
      width: pageWidth * 0.42 - (textLeft - left),
      lineBreak: false,
    });
  doc.text(`Generated ${generated}`, left + pageWidth * 0.42, row2, {
    width: pageWidth * 0.58,
    align: 'right',
    lineBreak: false,
  });

  const ruleY = row2 + 14;
  doc
    .moveTo(left, ruleY)
    .lineTo(left + pageWidth, ruleY)
    .strokeColor(C.ruleSoft)
    .lineWidth(0.6)
    .stroke();

  let nextY = ruleY + 14;
  if (continued) {
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(C.mute)
      .text(
        fitText(
          doc,
          `${continued.code} - ${continued.name}  |  ${continued.period}  (continued)`,
          pageWidth,
          8
        ),
        left,
        nextY,
        { width: pageWidth, lineBreak: false }
      );
    nextY += 14;
  }

  doc.y = nextY;
  return nextY;
}

function drawFooter(
  doc: PDFKit.PDFDocument,
  pageIndex: number,
  pageCount: number,
  meta: { code: string; period: string }
) {
  // PDFKit auto-paginates when text is written past bottom margin — zero margins
  // while drawing the footer so we never spawn empty trailing pages.
  const saved = { ...doc.page.margins };
  doc.page.margins = { top: 0, bottom: 0, left: 0, right: 0 };

  const left = saved.left;
  const right = doc.page.width - saved.right;
  const pageWidth = right - left;
  const y = doc.page.height - saved.bottom + 6;

  doc
    .moveTo(left, y - 6)
    .lineTo(right, y - 6)
    .strokeColor(C.ruleSoft)
    .lineWidth(0.6)
    .stroke();

  doc
    .font('Helvetica')
    .fontSize(7)
    .fillColor(C.mute)
    .text(
      fitText(doc, `Confidential  |  Account ${meta.code}  |  ${meta.period}`, pageWidth * 0.7, 7),
      left,
      y,
      { width: pageWidth * 0.7, lineBreak: false }
    );
  doc.text(`Page ${pageIndex} of ${pageCount}`, left, y, {
    width: pageWidth,
    align: 'right',
    lineBreak: false,
  });

  doc.page.margins = saved;
}

/** Two-column meta rows with guaranteed vertical clearance (no overlap). */
function drawIdentityBlock(
  doc: PDFKit.PDFDocument,
  left: number,
  startY: number,
  pageWidth: number,
  fields: {
    code: string;
    name: string;
    currency: string;
    status: string;
    type: string;
    category: string;
    parent: string | null;
  }
) {
  const labelW = 72;
  const colW = pageWidth / 2;
  const rowH = 12;
  let y = startY;

  const drawPair = (label: string, value: string, col: 0 | 1, rowY: number) => {
    const x = left + col * colW;
    doc.font('Helvetica').fontSize(8).fillColor(C.mute).text(label, x, rowY, {
      width: labelW,
      lineBreak: false,
    });
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(C.ink)
      .text(fitText(doc, value, colW - labelW - 10, 9), x + labelW, rowY, {
        width: colW - labelW - 10,
        lineBreak: false,
      });
  };

  // Full-width name first (avoids long-name collisions in the 2-col grid)
  doc.font('Helvetica').fontSize(8).fillColor(C.mute).text('Account name', left, y, {
    width: labelW,
    lineBreak: false,
  });
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(C.ink)
    .text(fitText(doc, fields.name, pageWidth - labelW - 4, 9), left + labelW, y, {
      width: pageWidth - labelW - 4,
      lineBreak: false,
    });
  y += rowH;

  drawPair('Account code', fields.code, 0, y);
  drawPair('Currency', fields.currency, 1, y);
  y += rowH;
  drawPair('Type', fields.type, 0, y);
  drawPair('Status', fields.status, 1, y);
  y += rowH;
  drawPair('Category', fields.category, 0, y);
  y += rowH;

  if (fields.parent) {
    doc.font('Helvetica').fontSize(8).fillColor(C.mute).text('Parent', left, y, {
      width: labelW,
      lineBreak: false,
    });
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(C.ink)
      .text(fitText(doc, fields.parent, pageWidth - labelW - 4, 9), left + labelW, y, {
        width: pageWidth - labelW - 4,
        lineBreak: false,
      });
    y += rowH;
  }

  return y;
}

export async function buildAccountStatementPdf(
  filters: AccountStatementFilters
): Promise<{ buffer: Buffer; filename: string; accountCode: string }> {
  const ids = Array.isArray(filters.ids)
    ? filters.ids.map((id) => String(id || '').trim()).filter(Boolean)
    : [];
  const gridFiltered = ids.length > 0;
  const from = gridFiltered ? null : filters.from || null;
  const to = gridFiltered ? null : filters.to || null;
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

  const [movements, openingRaw, acctDetail, companyMeta, companyLogo] = await Promise.all([
    listAccountMovements({
      accountId: filters.accountId,
      includeChildren,
      from,
      to,
      q: gridFiltered ? null : filters.q || null,
      ids: gridFiltered ? ids : null,
      skip: 0,
      take: 50_000,
      sortField: 'entryDate',
      sortOrder: 'asc',
      allowedAccountIds: filters.allowedAccountIds ?? null,
    }),
    // Grid-filtered exports recalculate on the filtered subset (opening = 0).
    gridFiltered ? Promise.resolve(0) : openingBalanceBefore(accountIds, from),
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
    getCompanyInfo().catch(() => null),
    getCompanyLogo().catch(() => null),
  ]);
  const letterheadCompany: LetterheadCompany | null = companyMeta
    ? {
        companyName: companyMeta.companyName,
        address1: companyMeta.address1,
        address2: companyMeta.address2,
        logo: companyLogo?.buffer || null,
        logoMime: companyLogo?.mime || companyMeta.logoMime,
      }
    : null;

  if (!movements.account) {
    throw Object.assign(new Error('Account not found'), { status: 404 });
  }

  const opening = Number(openingRaw) || 0;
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
  const rowFrom = rows.length ? ymd(rows[0].entryDate) : ymd(from);
  const rowTo = rows.length ? ymd(rows[rows.length - 1].entryDate) : ymd(to);
  const periodLabel = gridFiltered
    ? `Filtered lines ${rowFrom} to ${rowTo}`
    : `Period ${ymd(from)} to ${ymd(to)}`;
  // Prefer the client-supplied query-builder / filter-panel description.
  const filterNote = filters.filterNote ? String(filters.filterNote).trim() : null;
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
    // Full printable content width (letterhead rule, filter strip, summary, ledger share this).
    const pageWidth = doc.page.width - left - doc.page.margins.right;
    const contentBottom = () => doc.page.height - doc.page.margins.bottom - FOOTER_H;
    const cols = buildColumns(pageWidth);
    // Sanity: table columns must fill pageWidth with no internal horizontal gutter.
    const colSum = cols.reduce((s, c) => s + c.w, 0);
    if (Math.abs(colSum - pageWidth) > 0.5) {
      throw new Error(
        `Statement column width mismatch: sum=${colSum} contentWidth=${pageWidth}`
      );
    }
    const singleRowH = ROW_PAD_Y * 2 + BODY_LH;
    const headerRowH = 14;
    const contMeta = { code, name, period: periodLabel };
    const noteIdx = cols.findIndex((c) => c.key === 'note');
    const docRefIdx = cols.findIndex((c) => c.key === 'docRef');

    const measureNoteH = (text: string, colW: number) => {
      const lines = wrapLinesFull(doc, text, colW - 6, BODY_PT, 'Helvetica');
      return ROW_PAD_Y * 2 + Math.max(1, lines.length) * BODY_LH;
    };

    const measureDocRefH = (docType: string, ref: string, colW: number) => {
      const parts = formatDocRef(docType, ref, {
        doc,
        width: colW - 6,
        fontSize: BODY_PT,
      });
      let lines = 0;
      for (const p of parts) {
        lines += Math.max(1, wrapLinesFull(doc, p, colW - 6, BODY_PT, 'Helvetica').length);
      }
      return ROW_PAD_Y * 2 + Math.max(1, lines) * BODY_LH;
    };

    const drawTableHeader = () => {
      const y = doc.y;
      doc.rect(left, y, pageWidth, headerRowH).fill(C.headerBg);
      // Outer frame flush with letterhead rule / filter strip (full content width).
      doc.rect(left, y, pageWidth, headerRowH).strokeColor(C.rule).lineWidth(0.7).stroke();
      let xCol = left;
      for (let i = 0; i < cols.length; i++) {
        if (i > 0) {
          doc
            .moveTo(xCol, y)
            .lineTo(xCol, y + headerRowH)
            .strokeColor(C.ruleSoft)
            .lineWidth(0.35)
            .stroke();
        }
        xCol += cols[i].w;
      }
      let x = left + 3;
      for (const c of cols) {
        cellText(doc, c.label, x, y + 4, {
          width: c.w - 6,
          align: c.align || 'left',
          fontSize: 7.5,
          font: 'Helvetica-Bold',
        });
        x += c.w;
      }
      doc.y = y + headerRowH + 1;
      doc.fillColor(C.ink).font('Helvetica');
    };

    const ensureSpace = (need: number) => {
      if (doc.y + need > contentBottom()) {
        doc.addPage();
        drawLetterhead(doc, left, pageWidth, stamp.display, contMeta, letterheadCompany);
        drawTableHeader();
      }
    };

    // ---- Page 1 ----
    drawLetterhead(doc, left, pageWidth, stamp.display, undefined, letterheadCompany);

    // Title — exclusive row, then gap
    doc
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor(C.ink)
      .text(fitText(doc, `${code}  -  ${name}`, pageWidth, 11, 'Helvetica-Bold'), left, doc.y, {
        width: pageWidth,
        lineBreak: false,
      });
    doc.y += 12;

    doc.y = drawIdentityBlock(doc, left, doc.y, pageWidth, {
      code,
      name,
      currency: acctDetail?.currency_code || '-',
      status: acctDetail && !acctDetail.is_active ? 'Inactive' : 'Active',
      type: accountType,
      category: acctDetail?.category || '-',
      parent: acctDetail?.parent_code
        ? `${acctDetail.parent_code}${acctDetail.parent_name ? ` - ${acctDetail.parent_name}` : ''}`
        : null,
    });
    doc.y += 6;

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
        .text(fitText(doc, bits.join('   |   '), pageWidth, 8), left, doc.y, {
          width: pageWidth,
          lineBreak: false,
        });
      doc.y += 12;
    }

    // Filters — period/scope row + wrapped query-builder / text filters (no vague "grid" label).
    const scopeLine = gridFiltered
      ? `Export mode: matching grid rows (${rows.length.toLocaleString()})     |     Include children: ${
          includeChildren ? 'Yes' : 'No'
        }`
      : `From  ${ymd(from)}     To  ${ymd(to)}     |     Include children: ${
          includeChildren ? 'Yes' : 'No'
        }`;
    const detailRaw =
      (filterNote && String(filterNote).trim()) ||
      (filters.q ? `Text filter: ${filters.q}` : '');
    const detailLines = detailRaw
      ? wrapLinesFull(doc, detailRaw, pageWidth - 12, 8, 'Helvetica')
      : [];
    const filterPadTop = 4;
    const filterTitleH = 11;
    const filterScopeH = 11;
    const filterDetailH = detailLines.length ? detailLines.length * 10 + 2 : 0;
    const filterH = filterPadTop + filterTitleH + filterScopeH + filterDetailH + 4;
    const filterY = doc.y;
    doc.rect(left, filterY, pageWidth, filterH).fillAndStroke(C.tint, C.ruleSoft);
    doc
      .font('Helvetica-Bold')
      .fontSize(7)
      .fillColor(C.mute)
      .text('STATEMENT FILTERS', left + 6, filterY + filterPadTop, { lineBreak: false });
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(C.ink)
      .text(pdfSafe(scopeLine), left + 6, filterY + filterPadTop + filterTitleH, {
        width: pageWidth - 12,
        lineBreak: false,
      });
    if (detailLines.length) {
      let dy = filterY + filterPadTop + filterTitleH + filterScopeH;
      doc.font('Helvetica').fontSize(8).fillColor(C.slate);
      for (const ln of detailLines) {
        doc.text(ln, left + 6, dy, {
          width: pageWidth - 12,
          lineBreak: false,
        });
        dy += 10;
      }
    }
    doc.y = filterY + filterH + 6;

    // Summary
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor(C.navy)
      .text('Balance summary', left, doc.y, { width: pageWidth, lineBreak: false });
    doc.y += 12;

    const sumY = doc.y;
    const sumCols = [
      { label: 'Opening balance', value: money(opening) },
      { label: 'Period debit', value: money(periodDebit) },
      { label: 'Period credit', value: money(periodCredit) },
      { label: 'Closing balance', value: money(closing) },
    ];
    const sumW = pageWidth / 4;
    const sumH = 28;
    doc.rect(left, sumY, pageWidth, 14).fill(C.headerBg);
    sumCols.forEach((s, i) => {
      doc
        .font('Helvetica')
        .fontSize(7)
        .fillColor(C.slate)
        .text(s.label, left + i * sumW + 4, sumY + 3, {
          width: sumW - 8,
          align: 'right',
          lineBreak: false,
        });
    });
    sumCols.forEach((s, i) => {
      if (i > 0) {
        doc
          .moveTo(left + i * sumW, sumY)
          .lineTo(left + i * sumW, sumY + sumH)
          .strokeColor(C.ruleSoft)
          .lineWidth(0.4)
          .stroke();
      }
      doc
        .font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(C.ink)
        .text(s.value, left + i * sumW + 4, sumY + 18, {
          width: sumW - 8,
          align: 'right',
          lineBreak: false,
        });
    });
    // Outer frame — same L/R x as letterhead rule + filter strip (full content width).
    doc.rect(left, sumY, pageWidth, sumH).strokeColor(C.rule).lineWidth(0.6).stroke();
    doc.y = sumY + sumH + 8;

    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor(C.navy)
      .text('Statement lines', left, doc.y, { width: pageWidth, lineBreak: false });
    doc.y += 11;
    doc
      .font('Helvetica')
      .fontSize(7)
      .fillColor(C.mute)
      .text(
        pdfSafe(
          `Running balance = opening + cumulative (debit - credit).  Lines: ${lines.length.toLocaleString()}`
        ),
        left,
        doc.y,
        { width: pageWidth, lineBreak: false }
      );
    doc.y += 9;

    drawTableHeader();

    // Opening
    ensureSpace(singleRowH + 2);
    {
      const y = doc.y;
      doc.rect(left, y, pageWidth, singleRowH).fill(C.tint);
      let x = left + 3;
      doc
        .fillColor(C.slate)
        .font('Helvetica-Oblique')
        .fontSize(BODY_PT)
        .text(ymd(from) === '-' ? '' : ymd(from), x, y + ROW_PAD_Y, {
          width: cols[0].w - 6,
          lineBreak: false,
        });
      x += cols[0].w;
      doc.text('Opening balance', x, y + ROW_PAD_Y, {
        width: cols[1].w + cols[2].w - 6,
        lineBreak: false,
      });
      x += cols[1].w + cols[2].w + cols[3].w + cols[4].w;
      doc
        .fillColor(C.ink)
        .font('Helvetica-Bold')
        .fontSize(BODY_PT)
        .text(money(opening), x, y + ROW_PAD_Y, {
          width: cols[5].w - 6,
          align: 'right',
          lineBreak: false,
        });
      doc.y = y + singleRowH;
      doc
        .moveTo(left, doc.y)
        .lineTo(left + pageWidth, doc.y)
        .strokeColor(C.ruleSoft)
        .lineWidth(0.5)
        .stroke();
    }

    if (!lines.length) {
      ensureSpace(40);
      const y = doc.y;
      doc.rect(left, y, pageWidth, 36).strokeColor(C.ruleSoft).lineWidth(0.6).stroke();
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor(C.mute)
        .text('No movements in the selected period.', left, y + 12, {
          width: pageWidth,
          align: 'center',
          lineBreak: false,
        });
      doc.y = y + 40;
    } else {
      let rowIdx = 0;
      for (const line of lines) {
        const hNote = measureNoteH(line.note, cols[noteIdx].w);
        const hDocRef = measureDocRefH(line.doc, line.ref, cols[docRefIdx].w);
        const rowH = Math.max(singleRowH, hNote, hDocRef);
        ensureSpace(rowH + 1);
        const y = doc.y;
        if (rowIdx % 2 === 1) {
          doc.rect(left, y, pageWidth, rowH).fill(C.tint);
        }
        let x = left + 3;
        // Date — never ellipsize
        doc
          .fillColor(C.ink)
          .font('Helvetica')
          .fontSize(BODY_PT)
          .text(line.date, x, y + ROW_PAD_Y, {
            width: cols[0].w - 6,
            lineBreak: false,
          });
        x += cols[0].w;
        // Doc / Ref — stacked, full wrap
        cellDocRef(doc, line.doc, line.ref, x, y + ROW_PAD_Y, cols[1].w - 6);
        x += cols[1].w;
        // Description — unlimited wrap, no ellipsis
        cellWrapFull(doc, line.note, x, y + ROW_PAD_Y, {
          width: cols[2].w - 6,
          fontSize: BODY_PT,
        });
        x += cols[2].w;
        // Amounts — full strings, never truncated
        const amtY = y + ROW_PAD_Y;
        doc
          .fillColor(C.ink)
          .font('Helvetica')
          .fontSize(BODY_PT)
          .text(line.debit ? money(line.debit) : '', x, amtY, {
            width: cols[3].w - 6,
            align: 'right',
            lineBreak: false,
          });
        x += cols[3].w;
        doc.text(line.credit ? money(line.credit) : '', x, amtY, {
          width: cols[4].w - 6,
          align: 'right',
          lineBreak: false,
        });
        x += cols[4].w;
        doc.font('Helvetica-Bold').text(money(line.balance), x, amtY, {
          width: cols[5].w - 6,
          align: 'right',
          lineBreak: false,
        });
        doc.y = y + rowH;
        doc
          .moveTo(left, doc.y)
          .lineTo(left + pageWidth, doc.y)
          .strokeColor(C.ruleSoft)
          .lineWidth(0.35)
          .stroke();
        // Keep table L/R edges visible down the body (same x as letterhead/filter).
        doc
          .moveTo(left, y)
          .lineTo(left, doc.y)
          .moveTo(left + pageWidth, y)
          .lineTo(left + pageWidth, doc.y)
          .strokeColor(C.ruleSoft)
          .lineWidth(0.45)
          .stroke();
        rowIdx += 1;
      }
    }

    ensureSpace(singleRowH + 6);
    {
      const y = doc.y + 2;
      doc.rect(left, y, pageWidth, singleRowH).fill(C.headerBg);
      doc
        .moveTo(left, y + singleRowH)
        .lineTo(left + pageWidth, y + singleRowH)
        .strokeColor(C.rule)
        .lineWidth(0.7)
        .stroke();
      let x = left + 3;
      doc
        .fillColor(C.ink)
        .font('Helvetica-Bold')
        .fontSize(BODY_PT)
        .text('Period totals / closing', x, y + ROW_PAD_Y, {
          width: cols[0].w + cols[1].w + cols[2].w - 6,
          lineBreak: false,
        });
      x += cols[0].w + cols[1].w + cols[2].w;
      doc.text(money(periodDebit), x, y + ROW_PAD_Y, {
        width: cols[3].w - 6,
        align: 'right',
        lineBreak: false,
      });
      x += cols[3].w;
      doc.text(money(periodCredit), x, y + ROW_PAD_Y, {
        width: cols[4].w - 6,
        align: 'right',
        lineBreak: false,
      });
      x += cols[4].w;
      doc.text(money(closing), x, y + ROW_PAD_Y, {
        width: cols[5].w - 6,
        align: 'right',
        lineBreak: false,
      });
      doc.y = y + singleRowH + 4;
    }

    if (movements.totalCount > lines.length) {
      doc.y += 4;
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

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      drawFooter(doc, i + 1, range.count, { code, period: periodLabel });
    }

    doc.end();
  });

  return { buffer, filename, accountCode: code };
}
