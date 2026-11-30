"""Shared read-only Minerva InterBase (COFU) connection helpers.

Preferred user: ALIOSS (SELECT-only). DOLLYSOFT only for rare grant/admin.
Never commit real passwords — load from env / local .env.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

# Ensure this directory is importable when scripts are run as python/foo.py
_HERE = Path(__file__).resolve().parent
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))

import pyodbc

# Load local env files if present (repo root + backend); do not override existing env.
_ROOT = Path(__file__).resolve().parents[1]
for _env_path in (_ROOT / ".env", _ROOT / "backend" / ".env", _ROOT / "python" / ".env.minerva"):
    if not _env_path.is_file():
        continue
    for line in _env_path.read_text(encoding="utf-8", errors="replace").splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v

CLIENT = os.environ.get("MINERVA_IB_CLIENT") or os.environ.get(
    "MINERVA_CLIENT_LIBRARY", r"C:\Windows\System32\ibclient64.dll"
)
DRIVER = "{Devart ODBC Driver for InterBase}"
HOST = os.environ.get("MINERVA_DATA_SOURCE", "100.200.10.1")
DB = os.environ.get("MINERVA_DATABASE", r"D:\dolly2008\COFU2026.DOL")

# Preferred read-only account
RO_USER = os.environ.get("MINERVA_USER") or os.environ.get("MINERVA_RO_USER", "ALIOSS")
RO_PASSWORD = os.environ.get("MINERVA_PASSWORD") or os.environ.get("MINERVA_RO_PASSWORD", "")

# Elevated — grants / admin only
ADMIN_USER = os.environ.get("MINERVA_IB_ADMIN_USER", "DOLLYSOFT")
ADMIN_PASSWORD = os.environ.get("MINERVA_IB_ADMIN_PASSWORD", "")


def _dsn(user: str, password: str, host: str | None = None, database: str | None = None) -> str:
    return (
        f"DRIVER={DRIVER};Data Source={host or HOST};Database={database or DB};"
        f"User ID={user};Password={password};Client Library={CLIENT};"
    )


def connect_readonly(timeout: int = 30, autocommit: bool = True):
    """Connect as ALIOSS (or MINERVA_USER). Raises if password missing."""
    if not RO_PASSWORD:
        raise RuntimeError(
            "MINERVA_PASSWORD / MINERVA_RO_PASSWORD not set. "
            "Put ALIOSS password in python/.env.minerva (gitignored) or process env."
        )
    return pyodbc.connect(
        _dsn(RO_USER, RO_PASSWORD), timeout=timeout, autocommit=autocommit
    )


def connect_admin(timeout: int = 30, autocommit: bool = True):
    """Connect as DOLLYSOFT for GRANT/admin only — never for routine reads."""
    if not ADMIN_PASSWORD:
        raise RuntimeError(
            "MINERVA_IB_ADMIN_PASSWORD not set (Project store preferences.md / local env)."
        )
    return pyodbc.connect(
        _dsn(ADMIN_USER, ADMIN_PASSWORD), timeout=timeout, autocommit=autocommit
    )
