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

function money(n: number) {
  const v = Number.isFinite(n) ? n : 0;
  return v.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function ymd(d: string | null | undefined) {
  if (!d) return '—';
  return String(d).slice(0, 10);
}

function todayYmd() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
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

export async function buildAccountStatementPdf(
  filters: AccountStatementFilters
): Promise<{ buffer: Buffer; filename: string; accountCode: string }> {
  const from = filters.from || null;
  const to = filters.to || null;
  const includeChildren = Boolean(filters.includeChildren);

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
      is_active: number | boolean;
    }>(
      `SELECT a.code, a.name, a.contact, a.phone, a.address, a.category, a.is_active,
              c.code AS currency_code
       FROM accounts a
       LEFT JOIN currencies c ON c.id = a.currency_id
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
  const filename = `account-statement-${code}-${todayYmd()}.pdf`;

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 40,
      info: {
        Title: `Account statement ${code}`,
        Author: 'ATLAS ERP',
        Subject: 'Account statement',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c as Buffer));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

    doc.fontSize(16).fillColor('#0f172a').text('Account Statement', { align: 'left' });
    doc.moveDown(0.25);
    doc.fontSize(9).fillColor('#64748b').text(`Generated ${todayYmd()}`, { align: 'left' });
    doc.moveDown(0.75);

    doc.fontSize(11).fillColor('#0f172a').text(`${code} — ${name}`, { width: pageWidth });
    doc.moveDown(0.35);
    doc.fontSize(9).fillColor('#334155');
    const meta: string[] = [];
    if (acctDetail?.currency_code) meta.push(`Currency: ${acctDetail.currency_code}`);
    if (acctDetail?.category) meta.push(`Category: ${acctDetail.category}`);
    meta.push(`Status: ${acctDetail && !acctDetail.is_active ? 'Inactive' : 'Active'}`);
    if (includeChildren) meta.push('Includes child accounts');
    doc.text(meta.join('   ·   '), { width: pageWidth });
    if (acctDetail?.contact || acctDetail?.phone || acctDetail?.address) {
      doc.text(
        [
          acctDetail.contact ? `Contact: ${acctDetail.contact}` : null,
          acctDetail.phone ? `Tel: ${acctDetail.phone}` : null,
          acctDetail.address ? `Address: ${acctDetail.address}` : null,
        ]
          .filter(Boolean)
          .join('   ·   '),
        { width: pageWidth }
      );
    }
    doc.moveDown(0.35);
    doc.text(
      `Period: ${ymd(from)}  →  ${ymd(to)}${filters.q ? `   ·   Filter: ${filters.q}` : ''}`,
      { width: pageWidth }
    );
    doc.moveDown(0.6);

    const boxY = doc.y;
    doc
      .roundedRect(doc.page.margins.left, boxY, pageWidth, 42, 4)
      .fillAndStroke('#f8fafc', '#e2e8f0');
    doc.fillColor('#0f172a').fontSize(8);
    const colW = pageWidth / 4;
    const vals = [
      ['Opening', money(opening)],
      ['Debit', money(periodDebit)],
      ['Credit', money(periodCredit)],
      ['Closing', money(closing)],
    ];
    vals.forEach(([label, val], i) => {
      const x = doc.page.margins.left + i * colW + 8;
      doc.text(label, x, boxY + 8, { width: colW - 16 });
      doc.fontSize(11).text(val, x, boxY + 20, { width: colW - 16 });
      doc.fontSize(8);
    });
    doc.y = boxY + 52;
    doc.moveDown(0.3);

    const cols = [
      { key: 'date', label: 'Date', w: 58 },
      { key: 'doc', label: 'Type / Doc', w: 90 },
      { key: 'ref', label: 'Ref', w: 70 },
      { key: 'note', label: 'Note', w: 140 },
      { key: 'debit', label: 'Debit', w: 58, align: 'right' as const },
      { key: 'credit', label: 'Credit', w: 58, align: 'right' as const },
      { key: 'balance', label: 'Balance', w: 62, align: 'right' as const },
    ];

    const drawHeader = () => {
      const y = doc.y;
      doc.rect(doc.page.margins.left, y, pageWidth, 18).fill('#0f172a');
      doc.fillColor('#ffffff').fontSize(8);
      let x = doc.page.margins.left + 4;
      for (const c of cols) {
        doc.text(c.label, x, y + 5, { width: c.w - 6, align: c.align || 'left' });
        x += c.w;
      }
      doc.y = y + 22;
      doc.fillColor('#0f172a');
    };

    const ensureSpace = (need: number) => {
      if (doc.y + need > doc.page.height - doc.page.margins.bottom) {
        doc.addPage();
        drawHeader();
      }
    };

    drawHeader();

    ensureSpace(16);
    {
      const y = doc.y;
      doc.fillColor('#475569').fontSize(8);
      let x = doc.page.margins.left + 4;
      doc.text(ymd(from) === '—' ? '' : ymd(from), x, y, { width: cols[0].w - 6 });
      x += cols[0].w;
      doc.text('Opening balance', x, y, {
        width: cols[1].w + cols[2].w + cols[3].w - 6,
      });
      x += cols[1].w + cols[2].w + cols[3].w;
      x += cols[4].w + cols[5].w;
      doc.text(money(opening), x, y, { width: cols[6].w - 6, align: 'right' });
      doc.y = y + 14;
      doc
        .moveTo(doc.page.margins.left, doc.y)
        .lineTo(doc.page.margins.left + pageWidth, doc.y)
        .strokeColor('#e2e8f0')
        .stroke();
      doc.y += 3;
    }

    doc.fillColor('#0f172a');
    for (const line of lines) {
      ensureSpace(16);
      const y = doc.y;
      let x = doc.page.margins.left + 4;
      const cells = [
        line.date,
        line.doc.slice(0, 28),
        line.ref.slice(0, 18),
        line.note.slice(0, 42),
        line.debit ? money(line.debit) : '',
        line.credit ? money(line.credit) : '',
        money(line.balance),
      ];
      cols.forEach((c, i) => {
        doc.fontSize(7.5).text(cells[i], x, y, {
          width: c.w - 6,
          align: c.align || 'left',
          lineBreak: false,
        });
        x += c.w;
      });
      doc.y = y + 13;
    }

    ensureSpace(28);
    doc.moveDown(0.4);
    doc.fontSize(9).fillColor('#0f172a');
    doc.text(
      `Lines: ${lines.length.toLocaleString()}   ·   Period debit ${money(periodDebit)}   ·   Period credit ${money(periodCredit)}   ·   Closing ${money(closing)}`,
      { width: pageWidth }
    );

    if (movements.totalCount > lines.length) {
      doc.moveDown(0.2);
      doc
        .fontSize(8)
        .fillColor('#b45309')
        .text(
          `Note: statement capped at ${lines.length.toLocaleString()} of ${movements.totalCount.toLocaleString()} lines — narrow the date range.`,
          { width: pageWidth }
        );
    }

    doc.end();
  });

  return { buffer, filename, accountCode: code };
}
