/**
 * Shared helpers for ATLAS form print PDFs (JE, Facture, future docs).
 * Keep letterhead + typography consistent across document types.
 */
import PDFDocument from 'pdfkit';
import { getCompanyInfo, getCompanyLogo } from './companyInfoService';

export const PrintColors = {
  ink: '#111827',
  navy: '#1e3a5f',
  mute: '#4b5563',
  rule: '#374151',
  ruleSoft: '#9ca3af',
  headerBg: '#e5e7eb',
  band: '#f3f4f6',
  /** Minerva-style note emphasis (not loud). */
  note: '#9f1239',
  depot: '#1d4ed8',
} as const;

export type PrintCol = {
  key: string;
  label: string;
  w: number;
  align: 'left' | 'right' | 'center';
};

export type CompanyLetterhead = {
  companyName: string | null;
  arabicName: string | null;
  address1: string | null;
  address2: string | null;
  tel1: string | null;
  tel2: string | null;
  fax: string | null;
  email: string | null;
  poBox: string | null;
  registrationNumber: string | null;
  vatNo: string | null;
  logo: Buffer | null;
  logoMime: string | null;
};

export const PAGE_MARGIN = 36;
export const FRAME_PAD = 10;

export function n(v: unknown) {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

export function pdfSafe(s: string) {
  return String(s || '')
    .replace(/\u0000/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
}

export function money(v: number, digits = 2) {
  return v.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function qtyFmt(v: number) {
  return v.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  });
}

export function fmtDate(raw: string | null | undefined) {
  if (!raw) return '—';
  const s = String(raw).slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return s;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function fitText(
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

/** Split an oversized token so it never overflows a cell width. */
function breakToken(doc: PDFKit.PDFDocument, token: string, width: number): string[] {
  if (doc.widthOfString(token) <= width) return [token];
  const parts: string[] = [];
  let rest = token;
  while (rest.length) {
    let take = rest.length;
    while (take > 1 && doc.widthOfString(rest.slice(0, take)) > width) take -= 1;
    parts.push(rest.slice(0, take));
    rest = rest.slice(take);
  }
  return parts.length ? parts : [token];
}

export function wrapLines(
  doc: PDFKit.PDFDocument,
  text: string,
  width: number,
  fontSize: number,
  maxLines: number
) {
  const raw = pdfSafe(text).replace(/\s+/g, ' ').trim();
  if (!raw) return [] as string[];
  doc.font('Helvetica').fontSize(fontSize);
  const words = raw.split(' ').flatMap((w) => breakToken(doc, w, width));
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
    if (joined !== raw || words.length > out.length) {
      let last = out[maxLines - 1];
      while (last.length > 1 && doc.widthOfString(`${last}…`) > width) last = last.slice(0, -1);
      out[maxLines - 1] = `${last}…`;
    }
  }
  return out;
}

export function colXs(left: number, cols: PrintCol[]) {
  const xs: number[] = [];
  let x = left;
  for (const c of cols) {
    xs.push(x);
    x += c.w;
  }
  return xs;
}

export function drawCellText(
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
    .fillColor(opts.color ?? PrintColors.ink)
    .text(fitText(doc, text, w - pad * 2, size, font), x + pad, y, {
      width: w - pad * 2,
      align: opts.align || 'left',
      lineBreak: false,
    });
}

export function drawVLines(
  doc: PDFKit.PDFDocument,
  xs: number[],
  right: number,
  y0: number,
  y1: number
) {
  doc.strokeColor(PrintColors.ruleSoft).lineWidth(0.45);
  for (const x of xs.slice(1)) {
    doc.moveTo(x, y0).lineTo(x, y1).stroke();
  }
  doc.moveTo(right, y0).lineTo(right, y1).stroke();
  doc.moveTo(xs[0], y0).lineTo(xs[0], y1).stroke();
}

export async function loadCompanyLetterhead(): Promise<CompanyLetterhead | null> {
  const [companyMeta, companyLogo] = await Promise.all([
    getCompanyInfo().catch(() => null),
    getCompanyLogo().catch(() => null),
  ]);
  if (!companyMeta) return null;
  return {
    companyName: companyMeta.companyName,
    arabicName: companyMeta.arabicName,
    address1: companyMeta.address1,
    address2: companyMeta.address2,
    tel1: companyMeta.tel1,
    tel2: companyMeta.tel2,
    fax: companyMeta.fax,
    email: companyMeta.email,
    poBox: companyMeta.poBox,
    registrationNumber: companyMeta.registrationNumber,
    vatNo: companyMeta.vatNo,
    logo: companyLogo?.buffer || null,
    logoMime: companyLogo?.mime || companyMeta.logoMime,
  };
}

export type LetterheadLayout = {
  frameL: number;
  frameT: number;
  frameR: number;
  frameB: number;
  frameW: number;
  innerL: number;
  innerR: number;
  innerW: number;
};

export function pageFrame(doc: PDFKit.PDFDocument, margin = PAGE_MARGIN): LetterheadLayout {
  const pageW = doc.page.width;
  const pageH = doc.page.height;
  const frameL = margin;
  const frameT = margin;
  const frameR = pageW - margin;
  const frameB = pageH - margin;
  const frameW = frameR - frameL;
  const innerL = frameL + FRAME_PAD;
  const innerR = frameR - FRAME_PAD;
  const innerW = innerR - innerL;
  return { frameL, frameT, frameR, frameB, frameW, innerL, innerR, innerW };
}

export function strokePageFrame(doc: PDFKit.PDFDocument, layout: LetterheadLayout) {
  doc
    .rect(layout.frameL, layout.frameT, layout.frameW, layout.frameB - layout.frameT)
    .strokeColor(PrintColors.rule)
    .lineWidth(1.1)
    .stroke();
}

/**
 * Draw company letterhead + document title. Returns Y below letterhead rule.
 */
export function paintCompanyLetterhead(
  doc: PDFKit.PDFDocument,
  layout: LetterheadLayout,
  company: CompanyLetterhead | null,
  docTitle: string,
  opts?: { height?: number }
): number {
  const C = PrintColors;
  const { innerL, innerR, frameT } = layout;
  const lhTop = frameT + FRAME_PAD;
  const letterheadH = opts?.height ?? 78;
  const lhBottom = lhTop + letterheadH;
  let textX = innerL;

  if (company?.logo && company.logoMime && /png|jpe?g/i.test(company.logoMime)) {
    try {
      const logoBox = 52;
      doc.image(company.logo, innerL, lhTop + 2, { fit: [logoBox, logoBox] });
      textX = innerL + logoBox + 10;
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
  const vatNo = String(company?.vatNo || '').trim();
  const reg = String(company?.registrationNumber || '').trim();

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
    .fontSize(10)
    .fillColor(C.ink)
    .text(docTitle, textX, lhTop + 22, {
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
    infoY += 11;
  }
  const legalBits = [vatNo ? `TVA: ${vatNo}` : '', reg ? `RC: ${reg}` : ''].filter(Boolean);
  if (legalBits.length && infoY < lhBottom - 2) {
    doc.text(fitText(doc, legalBits.join('   '), innerR - textX, 8), textX, infoY, {
      width: innerR - textX,
      lineBreak: false,
    });
  }

  doc
    .moveTo(innerL, lhBottom)
    .lineTo(innerR, lhBottom)
    .strokeColor(C.rule)
    .lineWidth(0.9)
    .stroke();

  return lhBottom;
}

export function createPrintPdfDoc(opts: {
  size?: 'A4';
  layout?: 'portrait' | 'landscape';
  margin?: number;
  title: string;
  author?: string;
  subject?: string;
}) {
  return new PDFDocument({
    size: opts.size || 'A4',
    layout: opts.layout || 'portrait',
    margin: opts.margin ?? PAGE_MARGIN,
    bufferPages: true,
    info: {
      Title: opts.title,
      Author: opts.author || 'ATLAS ERP',
      Subject: opts.subject || opts.title,
      Creator: 'ATLAS ERP',
    },
  });
}

export function bufferPdf(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c as Buffer));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

export function safeFilename(name: string) {
  return name.replace(/[^\w.\-]+/g, '_');
}
