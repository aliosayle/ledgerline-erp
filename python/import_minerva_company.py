"""Import Minerva COMPANY → ATLAS company_info (ALIOSS read-only; never writes Minerva).

Usage:
  python python/import_minerva_company.py
  python python/import_minerva_company.py --dry-run
"""
from __future__ import annotations

import argparse
import io
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly  # noqa: E402

try:
    import mysql.connector
except ImportError:
    print("ERROR mysql.connector missing", file=sys.stderr)
    sys.exit(2)

try:
    from PIL import Image
except ImportError:
    Image = None  # type: ignore


SINGLETON_ID = "00000000-0000-4000-8000-000000000001"


def nz(v, n: int = 200) -> str | None:
    if v is None:
        return None
    s = str(v).strip()
    if not s:
        return None
    return s[:n]


def atlas_connect():
    import os

    return mysql.connector.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        port=int(os.environ.get("DB_PORT", "3306")),
        user=os.environ.get("DB_USER", "root"),
        password=os.environ.get("DB_PASSWORD", "goldfish"),
        database=os.environ.get("DB_NAME", "ledgerline_erp"),
        charset="utf8mb4",
    )


def ensure_table(cur) -> None:
    cur.execute(
        """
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
        """
    )


def convert_logo(raw: bytes | None) -> tuple[bytes | None, str | None]:
    if not raw:
        return None, None
    data = bytes(raw)
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return data, "image/png"
    if data[:2] == b"\xff\xd8":
        return data, "image/jpeg"
    if Image is None:
        # Keep BMP as-is if Pillow missing
        if data[:2] == b"BM":
            return data, "image/bmp"
        return data, "application/octet-stream"
    try:
        img = Image.open(io.BytesIO(data))
        if img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        return buf.getvalue(), "image/png"
    except Exception as e:
        print(f"WARN logo convert failed: {e}", file=sys.stderr)
        if data[:2] == b"BM":
            return data, "image/bmp"
        return data, "application/octet-stream"


def fetch_minerva() -> dict:
    conn = connect_readonly()
    cur = conn.cursor()
    cur.execute(
        """
        SELECT NAME1, NAME2, ADDRESS1, ADDRESS2, TEL1, TEL2, FAX, EMAIL,
               POBOX, REGNO, VATNO, NOTE, DOLLYREG, LOGO
        FROM COMPANY
        """
    )
    row = cur.fetchone()
    conn.close()
    if not row:
        raise RuntimeError("Minerva COMPANY has no rows")
    logo_bytes, logo_mime = convert_logo(row[13])
    return {
        "company_name": nz(row[0], 200),
        "arabic_name": nz(row[1], 200),
        "address1": nz(row[2], 200),
        "address2": nz(row[3], 200),
        "tel1": nz(row[4], 64),
        "tel2": nz(row[5], 64),
        "fax": nz(row[6], 64),
        "email": nz(row[7], 200),
        "po_box": nz(row[8], 64),
        "registration_number": nz(row[9], 64),
        "vat_no": nz(row[10], 64),
        "note": nz(row[11], 255),
        "dolly_reg": nz(row[12], 64),
        "logo": logo_bytes,
        "logo_mime": logo_mime,
        "logo_bytes": len(logo_bytes) if logo_bytes else 0,
    }


def upsert(data: dict, dry_run: bool) -> dict:
    if dry_run:
        return {
            "ok": True,
            "dryRun": True,
            "companyName": data["company_name"],
            "logoBytes": data["logo_bytes"],
            "logoMime": data["logo_mime"],
        }

    # Load ATLAS DB env from backend/.env if present (same as minerva_ib_ro pattern)
    root = Path(__file__).resolve().parents[1]
    for env_path in (root / "backend" / ".env", root / ".env"):
        if not env_path.is_file():
            continue
        for line in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
            s = line.strip()
            if not s or s.startswith("#") or "=" not in s:
                continue
            k, v = s.split("=", 1)
            k, v = k.strip(), v.strip().strip('"').strip("'")
            import os

            if k and k not in os.environ:
                os.environ[k] = v

    conn = atlas_connect()
    cur = conn.cursor()
    ensure_table(cur)
    cur.execute(
        """
        INSERT INTO company_info (
          id, company_name, arabic_name, address1, address2, tel1, tel2, fax, email,
          po_box, registration_number, vat_no, note, dolly_reg, logo, logo_mime,
          source_system, imported_at
        ) VALUES (
          %s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'minerva',NOW()
        )
        ON DUPLICATE KEY UPDATE
          company_name=VALUES(company_name),
          arabic_name=VALUES(arabic_name),
          address1=VALUES(address1),
          address2=VALUES(address2),
          tel1=VALUES(tel1),
          tel2=VALUES(tel2),
          fax=VALUES(fax),
          email=VALUES(email),
          po_box=VALUES(po_box),
          registration_number=VALUES(registration_number),
          vat_no=VALUES(vat_no),
          note=VALUES(note),
          dolly_reg=VALUES(dolly_reg),
          logo=VALUES(logo),
          logo_mime=VALUES(logo_mime),
          source_system='minerva',
          imported_at=NOW()
        """,
        (
            SINGLETON_ID,
            data["company_name"],
            data["arabic_name"],
            data["address1"],
            data["address2"],
            data["tel1"],
            data["tel2"],
            data["fax"],
            data["email"],
            data["po_box"],
            data["registration_number"],
            data["vat_no"],
            data["note"],
            data["dolly_reg"],
            data["logo"],
            data["logo_mime"],
        ),
    )
    conn.commit()
    conn.close()
    return {
        "ok": True,
        "dryRun": False,
        "id": SINGLETON_ID,
        "companyName": data["company_name"],
        "logoBytes": data["logo_bytes"],
        "logoMime": data["logo_mime"],
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    data = fetch_minerva()
    result = upsert(data, args.dry_run)
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
