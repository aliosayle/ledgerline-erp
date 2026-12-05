import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { executeQuery, executeQuerySingle } from '../database/connection';

/** Fixed singleton row id for company profile. */
export const COMPANY_INFO_ID = '00000000-0000-4000-8000-000000000001';

export type CompanyInfo = {
  id: string;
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
  note: string | null;
  dollyReg: string | null;
  hasLogo: boolean;
  logoMime: string | null;
  sourceSystem: string | null;
  importedAt: string | null;
  updatedAt: string | null;
  createdAt: string | null;
};

export type CompanyInfoUpdate = {
  companyName?: string | null;
  arabicName?: string | null;
  address1?: string | null;
  address2?: string | null;
  tel1?: string | null;
  tel2?: string | null;
  fax?: string | null;
  email?: string | null;
  poBox?: string | null;
  registrationNumber?: string | null;
  vatNo?: string | null;
  note?: string | null;
  dollyReg?: string | null;
  /** data URL or raw base64; omit to keep; null/empty clears */
  logoDataUrl?: string | null;
  clearLogo?: boolean;
};

let ensured = false;

function nz(v: unknown, max: number): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.slice(0, max);
}

function mapRow(row: any): CompanyInfo {
  return {
    id: String(row.id),
    companyName: row.company_name || null,
    arabicName: row.arabic_name || null,
    address1: row.address1 || null,
    address2: row.address2 || null,
    tel1: row.tel1 || null,
    tel2: row.tel2 || null,
    fax: row.fax || null,
    email: row.email || null,
    poBox: row.po_box || null,
    registrationNumber: row.registration_number || null,
    vatNo: row.vat_no || null,
    note: row.note || null,
    dollyReg: row.dolly_reg || null,
    hasLogo: !!(row.has_logo === 1 || row.has_logo === true || row.logo),
    logoMime: row.logo_mime || null,
    sourceSystem: row.source_system || null,
    importedAt: row.imported_at || null,
    updatedAt: row.updated_at || null,
    createdAt: row.created_at || null,
  };
}

export async function ensureCompanyInfoSchema(): Promise<void> {
  if (ensured) return;
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS company_info (
      id CHAR(36) NOT NULL PRIMARY KEY,
      company_name VARCHAR(200) NULL,
      arabic_name VARCHAR(200) NULL,
      address1 VARCHAR(200) NULL,
      address2 VARCHAR(200) NULL,
      tel1 VARCHAR(64) NULL,
      tel2 VARCHAR(64) NULL,
      fax VARCHAR(64) NULL,
      email VARCHAR(200) NULL,
      po_box VARCHAR(64) NULL,
      registration_number VARCHAR(64) NULL,
      vat_no VARCHAR(64) NULL,
      note VARCHAR(255) NULL,
      dolly_reg VARCHAR(64) NULL,
      logo LONGBLOB NULL,
      logo_mime VARCHAR(64) NULL,
      source_system VARCHAR(32) NULL,
      imported_at DATETIME NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  ensured = true;
}

function emptyCompany(): CompanyInfo {
  return {
    id: COMPANY_INFO_ID,
    companyName: null,
    arabicName: null,
    address1: null,
    address2: null,
    tel1: null,
    tel2: null,
    fax: null,
    email: null,
    poBox: null,
    registrationNumber: null,
    vatNo: null,
    note: null,
    dollyReg: null,
    hasLogo: false,
    logoMime: null,
    sourceSystem: null,
    importedAt: null,
    updatedAt: null,
    createdAt: null,
  };
}

export async function getCompanyInfo(): Promise<CompanyInfo> {
  await ensureCompanyInfoSchema();
  const row = await executeQuerySingle<any>(
    `SELECT id, company_name, arabic_name, address1, address2, tel1, tel2, fax, email,
            po_box, registration_number, vat_no, note, dolly_reg, logo_mime, source_system,
            imported_at, updated_at, created_at,
            (logo IS NOT NULL AND LENGTH(logo) > 0) AS has_logo
     FROM company_info WHERE id = ? LIMIT 1`,
    [COMPANY_INFO_ID]
  );
  if (!row) return emptyCompany();
  return mapRow(row);
}

export async function getCompanyLogo(): Promise<{ buffer: Buffer; mime: string } | null> {
  await ensureCompanyInfoSchema();
  const row = await executeQuerySingle<any>(
    `SELECT logo, logo_mime FROM company_info WHERE id = ? LIMIT 1`,
    [COMPANY_INFO_ID]
  );
  if (!row?.logo) return null;
  const buf = Buffer.isBuffer(row.logo) ? row.logo : Buffer.from(row.logo);
  if (!buf.length) return null;
  return { buffer: buf, mime: row.logo_mime || 'application/octet-stream' };
}

function parseLogoDataUrl(raw: string): { buffer: Buffer; mime: string } | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const m = /^data:([^;]+);base64,(.+)$/i.exec(s);
  if (m) {
    return { mime: m[1], buffer: Buffer.from(m[2], 'base64') };
  }
  // bare base64
  try {
    const buffer = Buffer.from(s, 'base64');
    if (!buffer.length) return null;
    let mime = 'application/octet-stream';
    if (buffer[0] === 0x89 && buffer[1] === 0x50) mime = 'image/png';
    else if (buffer[0] === 0xff && buffer[1] === 0xd8) mime = 'image/jpeg';
    else if (buffer[0] === 0x42 && buffer[1] === 0x4d) mime = 'image/bmp';
    return { buffer, mime };
  } catch {
    return null;
  }
}

export async function updateCompanyInfo(patch: CompanyInfoUpdate): Promise<CompanyInfo> {
  await ensureCompanyInfoSchema();
  const existing = await getCompanyInfo();
  const rowExists = !!(
    await executeQuerySingle<{ id: string }>(`SELECT id FROM company_info WHERE id = ? LIMIT 1`, [
      COMPANY_INFO_ID,
    ])
  );

  const next = {
    companyName: patch.companyName !== undefined ? nz(patch.companyName, 200) : existing.companyName,
    arabicName: patch.arabicName !== undefined ? nz(patch.arabicName, 200) : existing.arabicName,
    address1: patch.address1 !== undefined ? nz(patch.address1, 200) : existing.address1,
    address2: patch.address2 !== undefined ? nz(patch.address2, 200) : existing.address2,
    tel1: patch.tel1 !== undefined ? nz(patch.tel1, 64) : existing.tel1,
    tel2: patch.tel2 !== undefined ? nz(patch.tel2, 64) : existing.tel2,
    fax: patch.fax !== undefined ? nz(patch.fax, 64) : existing.fax,
    email: patch.email !== undefined ? nz(patch.email, 200) : existing.email,
    poBox: patch.poBox !== undefined ? nz(patch.poBox, 64) : existing.poBox,
    registrationNumber:
      patch.registrationNumber !== undefined
        ? nz(patch.registrationNumber, 64)
        : existing.registrationNumber,
    vatNo: patch.vatNo !== undefined ? nz(patch.vatNo, 64) : existing.vatNo,
    note: patch.note !== undefined ? nz(patch.note, 255) : existing.note,
    dollyReg: patch.dollyReg !== undefined ? nz(patch.dollyReg, 64) : existing.dollyReg,
  };

  let logoBuffer: Buffer | null | undefined;
  let logoMime: string | null | undefined;
  if (patch.clearLogo) {
    logoBuffer = null;
    logoMime = null;
  } else if (patch.logoDataUrl !== undefined && patch.logoDataUrl !== null) {
    const parsed = parseLogoDataUrl(String(patch.logoDataUrl));
    if (parsed) {
      logoBuffer = parsed.buffer;
      logoMime = parsed.mime.slice(0, 64);
    }
  }

  if (!rowExists) {
    await executeQuery(
      `INSERT INTO company_info (
         id, company_name, arabic_name, address1, address2, tel1, tel2, fax, email,
         po_box, registration_number, vat_no, note, dolly_reg, logo, logo_mime, source_system
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual')`,
      [
        COMPANY_INFO_ID,
        next.companyName,
        next.arabicName,
        next.address1,
        next.address2,
        next.tel1,
        next.tel2,
        next.fax,
        next.email,
        next.poBox,
        next.registrationNumber,
        next.vatNo,
        next.note,
        next.dollyReg,
        logoBuffer === undefined ? null : logoBuffer,
        logoMime === undefined ? null : logoMime,
      ]
    );
  } else if (logoBuffer !== undefined) {
    await executeQuery(
      `UPDATE company_info SET
         company_name = ?, arabic_name = ?, address1 = ?, address2 = ?,
         tel1 = ?, tel2 = ?, fax = ?, email = ?, po_box = ?,
         registration_number = ?, vat_no = ?, note = ?, dolly_reg = ?,
         logo = ?, logo_mime = ?
       WHERE id = ?`,
      [
        next.companyName,
        next.arabicName,
        next.address1,
        next.address2,
        next.tel1,
        next.tel2,
        next.fax,
        next.email,
        next.poBox,
        next.registrationNumber,
        next.vatNo,
        next.note,
        next.dollyReg,
        logoBuffer,
        logoMime,
        COMPANY_INFO_ID,
      ]
    );
  } else {
    await executeQuery(
      `UPDATE company_info SET
         company_name = ?, arabic_name = ?, address1 = ?, address2 = ?,
         tel1 = ?, tel2 = ?, fax = ?, email = ?, po_box = ?,
         registration_number = ?, vat_no = ?, note = ?, dolly_reg = ?
       WHERE id = ?`,
      [
        next.companyName,
        next.arabicName,
        next.address1,
        next.address2,
        next.tel1,
        next.tel2,
        next.fax,
        next.email,
        next.poBox,
        next.registrationNumber,
        next.vatNo,
        next.note,
        next.dollyReg,
        COMPANY_INFO_ID,
      ]
    );
  }

  return getCompanyInfo();
}

function resolvePythonBin(): string {
  const candidates = [
    process.env.MINERVA_SYNC_PYTHON,
    process.env.PYTHON,
    process.platform === 'win32' ? 'C:\\Python313\\python.exe' : null,
    'python',
    'py',
  ].filter((v): v is string => !!v && v.trim().length > 0);

  for (const raw of candidates) {
    const trimmed = raw.trim().replace(/^"|"$/g, '');
    if (fs.existsSync(trimmed) && fs.statSync(trimmed).isDirectory()) {
      const exe = path.join(trimmed, process.platform === 'win32' ? 'python.exe' : 'python');
      if (fs.existsSync(exe)) return exe;
      continue;
    }
    if (path.isAbsolute(trimmed)) {
      if (fs.existsSync(trimmed)) return trimmed;
      continue;
    }
    return trimmed;
  }
  return 'python';
}

function resolveImportScript(): string {
  const root = path.resolve(__dirname, '..', '..', '..');
  const script = path.join(root, 'python', 'import_minerva_company.py');
  if (!fs.existsSync(script)) throw new Error(`Import script missing: ${script}`);
  return script;
}

export async function importCompanyInfoFromMinerva(): Promise<{
  ok: boolean;
  companyName?: string | null;
  logoBytes?: number;
  logoMime?: string | null;
  output: string;
  exitCode: number | null;
}> {
  await ensureCompanyInfoSchema();
  const script = resolveImportScript();
  const bin = resolvePythonBin();
  const root = path.resolve(__dirname, '..', '..', '..');

  return new Promise((resolve) => {
    const child = spawn(bin, [script], {
      cwd: root,
      env: { ...process.env },
      windowsHide: true,
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (b) => {
      out += String(b);
    });
    child.stderr.on('data', (b) => {
      err += String(b);
    });
    child.on('error', (e) => {
      resolve({
        ok: false,
        output: String(e.message || e),
        exitCode: null,
      });
    });
    child.on('close', (code) => {
      const text = (out || err || '').trim();
      let parsed: any = null;
      try {
        const line = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .reverse()
          .find((l) => l.startsWith('{'));
        if (line) parsed = JSON.parse(line);
      } catch {
        /* ignore */
      }
      resolve({
        ok: code === 0 && !!parsed?.ok,
        companyName: parsed?.companyName ?? null,
        logoBytes: parsed?.logoBytes,
        logoMime: parsed?.logoMime ?? null,
        output: text.slice(0, 4000),
        exitCode: code,
      });
    });
  });
}

/** Seed from Minerva when the singleton is empty. */
export async function ensureCompanyInfoSeeded(): Promise<CompanyInfo> {
  const current = await getCompanyInfo();
  const empty =
    !current.companyName &&
    !current.address1 &&
    !current.tel1 &&
    !current.hasLogo &&
    !current.importedAt;
  if (!empty) return current;
  const result = await importCompanyInfoFromMinerva();
  if (!result.ok) {
    // Leave empty; UI can still edit / retry import
    return getCompanyInfo();
  }
  return getCompanyInfo();
}
