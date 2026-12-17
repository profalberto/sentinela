"""Camada de dados do SENTINELA.

SQLite puro (biblioteca padrão) para manter o sistema leve e fácil de
implantar em qualquer máquina da loja, sem servidor de banco de dados.
"""

from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("SENTINELA_DATA", BASE_DIR / "data"))
DB_PATH = DATA_DIR / "sentinela.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT    NOT NULL,
    username      TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT    NOT NULL,
    role          TEXT    NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
    active        INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT    NOT NULL,
    last_login    TEXT
);

CREATE TABLE IF NOT EXISTS assets (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    tag           TEXT,
    hostname      TEXT,
    ip            TEXT,
    mac           TEXT,
    device_type   TEXT    NOT NULL DEFAULT 'outro',
    brand         TEXT,
    model         TEXT,
    serial        TEXT,
    sector        TEXT,
    location      TEXT,
    responsible   TEXT,
    os            TEXT,
    cpu           TEXT,
    ram           TEXT,
    storage       TEXT,
    status        TEXT    NOT NULL DEFAULT 'em_uso',
    online        INTEGER NOT NULL DEFAULT 0,
    last_seen     TEXT,
    ports         TEXT,
    notes         TEXT,
    source        TEXT    NOT NULL DEFAULT 'manual',
    warranty_until TEXT,
    acquired_at   TEXT,
    created_at    TEXT    NOT NULL,
    updated_at    TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_assets_mac  ON assets(mac COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_assets_ip   ON assets(ip);
CREATE INDEX IF NOT EXISTS idx_assets_type ON assets(device_type);
CREATE INDEX IF NOT EXISTS idx_assets_sector ON assets(sector);

CREATE TABLE IF NOT EXISTS audit (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER,
    username   TEXT,
    action     TEXT NOT NULL,
    target     TEXT,
    details    TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit(created_at);

CREATE TABLE IF NOT EXISTS suppliers (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT    NOT NULL,
    document      TEXT,
    category      TEXT,
    contact_name  TEXT,
    phone         TEXT,
    email         TEXT,
    website       TEXT,
    product_types TEXT    NOT NULL DEFAULT '[]',
    status        TEXT    NOT NULL DEFAULT 'ativo',
    notes         TEXT,
    created_at    TEXT    NOT NULL,
    updated_at    TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_suppliers_name   ON suppliers(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_suppliers_status ON suppliers(status);

CREATE TABLE IF NOT EXISTS purchases (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_id    INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
    supplier_name  TEXT,
    kind           TEXT    NOT NULL DEFAULT 'produto',
    description    TEXT    NOT NULL,
    quantity       REAL    NOT NULL DEFAULT 1,
    unit_value     REAL    NOT NULL DEFAULT 0,
    total_value    REAL    NOT NULL DEFAULT 0,
    invoice_number TEXT,
    invoice_type   TEXT    NOT NULL DEFAULT 'nfe',
    invoice_date   TEXT,
    status         TEXT    NOT NULL DEFAULT 'pago',
    payment_method TEXT,
    asset_id       INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    notes          TEXT,
    created_at     TEXT    NOT NULL,
    updated_at     TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases(supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchases_date     ON purchases(invoice_date);
CREATE INDEX IF NOT EXISTS idx_purchases_kind     ON purchases(kind);
CREATE INDEX IF NOT EXISTS idx_purchases_status   ON purchases(status);

CREATE TABLE IF NOT EXISTS tickets (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    code              TEXT    NOT NULL UNIQUE,
    requester_name    TEXT    NOT NULL,
    requester_email   TEXT,
    requester_phone   TEXT,
    requester_sector  TEXT,
    subject           TEXT    NOT NULL,
    description       TEXT,
    priority          TEXT    NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'urgente')),
    status            TEXT    NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'em_andamento', 'resolvido', 'fechado')),
    category          TEXT    NOT NULL DEFAULT 'suporte' CHECK (category IN ('suporte', 'solicitacao', 'compra')),
    purchase_requested INTEGER NOT NULL DEFAULT 0,
    purchase_details  TEXT,
    assigned_to       INTEGER REFERENCES users(id) ON DELETE SET NULL,
    resolution        TEXT,
    positioning       TEXT    NOT NULL DEFAULT 'aberto',
    due_at            TEXT,
    positioned_at     TEXT,
    created_at        TEXT    NOT NULL,
    updated_at        TEXT    NOT NULL,
    resolved_at       TEXT
);

CREATE INDEX IF NOT EXISTS idx_tickets_status   ON tickets(status);
CREATE INDEX IF NOT EXISTS idx_tickets_priority ON tickets(priority);
CREATE INDEX IF NOT EXISTS idx_tickets_created  ON tickets(created_at);
CREATE INDEX IF NOT EXISTS idx_tickets_code     ON tickets(code);

CREATE TABLE IF NOT EXISTS ticket_comments (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id     INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    author_type   TEXT    NOT NULL DEFAULT 'requester' CHECK (author_type IN ('requester', 'support', 'system')),
    author_name   TEXT,
    author_email  TEXT,
    message       TEXT,
    attachment    TEXT,
    created_at    TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ticket_comments_ticket ON ticket_comments(ticket_id);

CREATE TABLE IF NOT EXISTS agenda (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    title          TEXT    NOT NULL,
    kind           TEXT    NOT NULL DEFAULT 'manutencao',
    status         TEXT    NOT NULL DEFAULT 'planejado',
    priority       TEXT    NOT NULL DEFAULT 'normal',
    scheduled_date TEXT    NOT NULL,
    start_time     TEXT    NOT NULL,
    end_time       TEXT,
    sector         TEXT,
    location       TEXT,
    assigned_to    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    requester_name TEXT,
    notes          TEXT,
    created_at     TEXT    NOT NULL,
    updated_at     TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agenda_date     ON agenda(scheduled_date);
CREATE INDEX IF NOT EXISTS idx_agenda_status   ON agenda(status);
CREATE INDEX IF NOT EXISTS idx_agenda_assigned ON agenda(assigned_to);

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT
);
"""

DEFAULT_SETTINGS = {
    "company_name": "SuperMercado Dona Novinha",
    "unit_name": "Itacoatiara · Amazonas",
    "default_cidr": "192.168.0.0/24",
    "gateway": "192.168.0.1",
    "auto_scan_minutes": "0",
    "sectors": (
        '["Administrativo","Frente de Loja","Depósito","Açougue","Hortifruti",'
        '"Padaria","TI","CFTV","Estacionamento"]'
    ),
    "product_types": (
        '["Computadores","Notebooks","Monitores","Impressoras","Redes e switches",'
        '"Cabeamento estruturado","CFTV","Nobreaks","Licenças de software",'
        '"Serviços de TI","Periféricos","Suprimentos"]'
    ),
}


def utcnow() -> str:
    """Data/hora atual em UTC, ISO-8601 (segundos)."""
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def connect() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=20)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 10000")
    return conn


@contextmanager
def db() -> Iterator[sqlite3.Connection]:
    conn = connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with db() as conn:
        conn.executescript(SCHEMA)
        for key, value in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                (key, value),
            )
        # migração: novas colunas em tickets
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(tickets)").fetchall()}
        for col, ddl in (
            ("positioning", "ALTER TABLE tickets ADD COLUMN positioning TEXT NOT NULL DEFAULT 'aberto'"),
            ("due_at", "ALTER TABLE tickets ADD COLUMN due_at TEXT"),
            ("positioned_at", "ALTER TABLE tickets ADD COLUMN positioned_at TEXT"),
        ):
            if col not in cols:
                conn.execute(ddl)
        # migração: hardware em ativos (desktop, notebook, tablet e celular)
        asset_cols = {r["name"] for r in conn.execute("PRAGMA table_info(assets)").fetchall()}
        for col, ddl in (
            ("cpu", "ALTER TABLE assets ADD COLUMN cpu TEXT"),
            ("ram", "ALTER TABLE assets ADD COLUMN ram TEXT"),
            ("storage", "ALTER TABLE assets ADD COLUMN storage TEXT"),
        ):
            if col not in asset_cols:
                conn.execute(ddl)
        # preenche due_at para chamados antigos
        conn.execute(
            "UPDATE tickets SET due_at = datetime(created_at, '+2 days') WHERE due_at IS NULL"
        )


def get_settings(conn: sqlite3.Connection) -> dict[str, str]:
    rows = conn.execute("SELECT key, value FROM settings").fetchall()
    return {row["key"]: row["value"] for row in rows}


def set_setting(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )


def audit(
    conn: sqlite3.Connection,
    user: dict | None,
    action: str,
    target: str | None = None,
    details: str | None = None,
) -> None:
    conn.execute(
        "INSERT INTO audit (user_id, username, action, target, details, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (
            (user or {}).get("id"),
            (user or {}).get("username", "sistema"),
            action,
            target,
            details,
            utcnow(),
        ),
    )
