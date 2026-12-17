"""Backup completo do SENTINELA (banco + anexos dos chamados).

O backup é um arquivo ZIP com:

    manifest.json          metadados legíveis (versão, data, contagens)
    sentinela.db           cópia consistente do banco SQLite
    ticket_attachments/    anexos enviados pelos solicitantes

A chave de sessão (``secret.key``) **não** é incluída, por segurança. Ao
restaurar em outra máquina uma nova chave é gerada e as sessões antigas
deixam de valer.

A restauração usa a API de backup do SQLite (``Connection.backup``) em vez de
substituir o arquivo, o que evita conflito com conexões abertas e com o modo
WAL. Antes de qualquer alteração é criada uma cópia de segurança automática
do estado atual em ``data/backups/``.
"""

from __future__ import annotations

import io
import json
import re
import shutil
import sqlite3
import tempfile
import threading
import zipfile
from datetime import datetime
from pathlib import Path, PurePosixPath

from .database import DATA_DIR, DB_PATH, init_db, utcnow

BACKUP_FORMAT = 1
MANIFEST_NAME = "manifest.json"
DB_ENTRY = "sentinela.db"
ATTACH_DIR_NAME = "ticket_attachments"
BACKUP_DIR = DATA_DIR / "backups"
TICKETS_DIR = DATA_DIR / "tickets"

MAX_UPLOAD_BYTES = 200 * 1024 * 1024          # 200 MB (arquivo enviado)
MAX_UNCOMPRESSED_BYTES = 600 * 1024 * 1024    # 600 MB (conteúdo expandido)
MAX_ENTRIES = 5000
KEEP_SAFETY_BACKUPS = 5

REQUIRED_TABLES = {
    "users", "assets", "audit", "suppliers", "purchases",
    "tickets", "ticket_comments", "settings",
}
REQUIRED_USER_COLUMNS = {"id", "username", "password_hash", "role", "active"}

ATTACH_RE = re.compile(r"^[a-f0-9]{32}\.(?:png|jpg|jpeg|webp)$", re.IGNORECASE)
SAFE_ENTRY_RE = re.compile(r"^[A-Za-z0-9._/-]+$")

_RESTORE_LOCK = threading.Lock()


class BackupError(Exception):
    """Erro de validação ou de restauração de backup (mensagem ao usuário)."""


# ---------------------------------------------------------------------------
# Criação
# ---------------------------------------------------------------------------

def _snapshot_database(destination: Path) -> None:
    """Copia o banco atual para ``destination`` de forma consistente."""
    source = sqlite3.connect(str(DB_PATH), timeout=15)
    target = sqlite3.connect(str(destination))
    try:
        source.backup(target)
        target.commit()
    finally:
        target.close()
        source.close()


def _database_summary(path: Path) -> dict:
    conn = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        return {
            "assets": conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0],
            "tickets": conn.execute("SELECT COUNT(*) FROM tickets").fetchone()[0],
            "ticket_comments": conn.execute(
                "SELECT COUNT(*) FROM ticket_comments"
            ).fetchone()[0],
            "users": conn.execute("SELECT COUNT(*) FROM users").fetchone()[0],
            "suppliers": conn.execute("SELECT COUNT(*) FROM suppliers").fetchone()[0],
            "purchases": conn.execute("SELECT COUNT(*) FROM purchases").fetchone()[0],
        }
    finally:
        conn.close()


def create_backup(app_version: str = "") -> bytes:
    """Gera o ZIP de backup e devolve os bytes prontos para download."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="sentinela-backup-") as tmp:
        snapshot = Path(tmp) / DB_ENTRY
        _snapshot_database(snapshot)
        summary = _database_summary(snapshot)

        manifest = {
            "app": "SENTINELA",
            "format": BACKUP_FORMAT,
            "created_at": utcnow(),
            "app_version": app_version,
            "counts": summary,
            "includes_attachments": True,
        }

        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr(
                MANIFEST_NAME,
                json.dumps(manifest, ensure_ascii=False, indent=2),
            )
            zf.write(snapshot, DB_ENTRY)
            attach_dir = DATA_DIR / ATTACH_DIR_NAME
            if attach_dir.is_dir():
                for item in sorted(attach_dir.iterdir()):
                    if item.is_file() and ATTACH_RE.fullmatch(item.name):
                        zf.write(item, f"{ATTACH_DIR_NAME}/{item.name}")
        return buffer.getvalue()


def backup_filename() -> str:
    return f"sentinela-backup-{datetime.now().strftime('%Y%m%d-%H%M%S')}.zip"


# ---------------------------------------------------------------------------
# Leitura e validação do arquivo enviado
# ---------------------------------------------------------------------------

def _is_sqlite(payload: bytes) -> bool:
    return payload[:16] == b"SQLite format 3\x00"


def _safe_entry(name: str) -> bool:
    """Aceita apenas caminhos relativos e simples (sem ``..`` nem absolutos)."""
    if not name or name.startswith("/") or "\\" in name or ":" in name:
        return False
    if not SAFE_ENTRY_RE.fullmatch(name):
        return False
    parts = PurePosixPath(name).parts
    return all(part not in ("", ".", "..") for part in parts)


def _read_entry(archive: zipfile.ZipFile, info: zipfile.ZipInfo, limit: int) -> bytes:
    """Lê uma entrada com limite real de tamanho (proteção contra zip bomb)."""
    with archive.open(info) as handle:
        data = handle.read(limit + 1)
    if len(data) > limit:
        raise BackupError("O conteúdo do backup excede o limite permitido.")
    return data


def _unpack(payload: bytes, workdir: Path) -> tuple[Path, Path | None, dict]:
    """Extrai o backup para ``workdir`` e devolve (banco, anexos, manifest)."""
    if not payload:
        raise BackupError("Arquivo vazio. Selecione um backup gerado pelo SENTINELA.")

    if _is_sqlite(payload):
        # Compatibilidade: aceita uma cópia avulsa do sentinela.db.
        database = workdir / DB_ENTRY
        database.write_bytes(payload)
        return database, None, {}

    try:
        archive = zipfile.ZipFile(io.BytesIO(payload))
    except zipfile.BadZipFile:
        raise BackupError(
            "Arquivo inválido. Envie um backup .zip gerado pelo SENTINELA."
        )

    with archive:
        infos = archive.infolist()
        if len(infos) > MAX_ENTRIES:
            raise BackupError("O backup contém arquivos demais para ser importado.")
        if sum(info.file_size for info in infos) > MAX_UNCOMPRESSED_BYTES:
            raise BackupError("O conteúdo do backup excede o limite permitido.")
        for info in infos:
            if not _safe_entry(info.filename.rstrip("/")):
                raise BackupError("O backup contém um caminho de arquivo inválido.")

        names = {info.filename for info in infos}
        if DB_ENTRY not in names:
            raise BackupError("O backup não contém o banco de dados (sentinela.db).")

        manifest: dict = {}
        if MANIFEST_NAME in names:
            try:
                manifest = json.loads(
                    _read_entry(archive, archive.getinfo(MANIFEST_NAME), 1024 * 1024)
                    .decode("utf-8")
                )
            except (ValueError, UnicodeDecodeError):
                manifest = {}
            fmt = manifest.get("format")
            if isinstance(fmt, int) and fmt > BACKUP_FORMAT:
                raise BackupError(
                    "Este backup foi criado por uma versão mais nova do SENTINELA."
                )

        database = workdir / DB_ENTRY
        database.write_bytes(
            _read_entry(archive, archive.getinfo(DB_ENTRY), MAX_UNCOMPRESSED_BYTES)
        )

        # No ZIP a pasta de anexos sempre existe (mesmo vazia): restaurar um
        # backup devolve exatamente o estado salvo.
        attachments = workdir / ATTACH_DIR_NAME
        attachments.mkdir(parents=True, exist_ok=True)
        prefix = f"{ATTACH_DIR_NAME}/"
        for info in infos:
            if not info.filename.startswith(prefix) or info.filename.endswith("/"):
                continue
            name = PurePosixPath(info.filename).name
            if not ATTACH_RE.fullmatch(name):
                continue
            (attachments / name).write_bytes(
                _read_entry(archive, info, MAX_UNCOMPRESSED_BYTES)
            )

    return database, attachments, manifest


def _inspect_database(path: Path) -> dict:
    """Valida integridade e estrutura mínima; devolve um resumo legível."""
    if not path.is_file() or path.stat().st_size < 512:
        raise BackupError("O banco de dados do backup está vazio ou corrompido.")

    try:
        conn = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
    except sqlite3.Error as exc:
        raise BackupError(f"Não foi possível abrir o banco do backup: {exc}")
    conn.row_factory = sqlite3.Row
    try:
        check = conn.execute("PRAGMA integrity_check").fetchone()
        if not check or check[0] != "ok":
            raise BackupError("O banco de dados do backup está corrompido.")

        tables = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            ).fetchall()
        }
        missing = REQUIRED_TABLES - tables
        if missing:
            raise BackupError(
                "O arquivo não parece ser um backup do SENTINELA "
                f"(tabelas ausentes: {', '.join(sorted(missing))})."
            )

        user_columns = {
            row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()
        }
        if not REQUIRED_USER_COLUMNS.issubset(user_columns):
            raise BackupError("A tabela de usuários do backup é incompatível.")

        admins = conn.execute(
            "SELECT COUNT(*) FROM users WHERE role = 'admin' AND active = 1"
        ).fetchone()[0]
        if admins < 1:
            raise BackupError(
                "O backup não possui administrador ativo; a importação "
                "deixaria o sistema sem acesso."
            )

        company = conn.execute(
            "SELECT value FROM settings WHERE key = 'company_name'"
        ).fetchone()
        summary = {
            "assets": conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0],
            "tickets": conn.execute("SELECT COUNT(*) FROM tickets").fetchone()[0],
            "users": conn.execute("SELECT COUNT(*) FROM users").fetchone()[0],
            "suppliers": conn.execute("SELECT COUNT(*) FROM suppliers").fetchone()[0],
            "purchases": conn.execute("SELECT COUNT(*) FROM purchases").fetchone()[0],
        }
        summary["company_name"] = company[0] if company else ""
        return summary
    except sqlite3.DatabaseError as exc:
        raise BackupError(f"Banco de dados inválido: {exc}")
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Restauração
# ---------------------------------------------------------------------------

def _create_safety_backup() -> str | None:
    """Guarda o estado atual antes de sobrescrever. Nunca impede a restauração."""
    try:
        BACKUP_DIR.mkdir(parents=True, exist_ok=True)
        name = f"pre-import-{datetime.now().strftime('%Y%m%d-%H%M%S')}.zip"
        (BACKUP_DIR / name).write_bytes(create_backup())
        _prune_safety_backups()
        return name
    except Exception:
        return None


def _prune_safety_backups() -> None:
    files = sorted(
        BACKUP_DIR.glob("pre-import-*.zip"),
        key=lambda item: item.stat().st_mtime,
        reverse=True,
    )
    for extra in files[KEEP_SAFETY_BACKUPS:]:
        try:
            extra.unlink()
        except OSError:
            pass


def _prune_attachment_archives(keep: int = 3) -> None:
    folders = sorted(
        (item for item in BACKUP_DIR.glob("attachments-*") if item.is_dir()),
        key=lambda item: item.stat().st_mtime,
        reverse=True,
    )
    for extra in folders[keep:]:
        try:
            shutil.rmtree(extra, ignore_errors=True)
        except OSError:
            pass


def _restore_database(source: Path) -> None:
    src = sqlite3.connect(f"file:{source.as_posix()}?mode=ro", uri=True)
    dst = sqlite3.connect(str(DB_PATH), timeout=30)
    try:
        src.backup(dst)
        dst.commit()
    finally:
        dst.close()
        src.close()


def _replace_attachments(source: Path) -> int:
    destination = DATA_DIR / ATTACH_DIR_NAME
    if destination.exists():
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        archived = BACKUP_DIR / f"attachments-{stamp}"
        BACKUP_DIR.mkdir(parents=True, exist_ok=True)
        shutil.move(str(destination), str(archived))
        _prune_attachment_archives()
    destination.mkdir(parents=True, exist_ok=True)

    restored = 0
    for item in source.iterdir():
        if item.is_file() and ATTACH_RE.fullmatch(item.name):
            shutil.copy2(item, destination / item.name)
            restored += 1
    return restored


def _clear_cached_pdfs() -> None:
    """Os comprovantes em PDF são regenerados a partir do banco restaurado."""
    if not TICKETS_DIR.is_dir():
        return
    for item in TICKETS_DIR.glob("*.pdf"):
        try:
            item.unlink()
        except OSError:
            pass


def restore_backup(payload: bytes) -> dict:
    """Valida e aplica o backup. Devolve um resumo da operação."""
    if len(payload) > MAX_UPLOAD_BYTES:
        raise BackupError("O arquivo excede o limite de 200 MB.")

    with _RESTORE_LOCK, tempfile.TemporaryDirectory(prefix="sentinela-restore-") as tmp:
        workdir = Path(tmp)
        try:
            database, attachments, manifest = _unpack(payload, workdir)
        except BackupError:
            raise
        except Exception as exc:
            raise BackupError(f"Não foi possível ler o arquivo de backup: {exc}")

        summary = _inspect_database(database)
        safety = _create_safety_backup()

        _restore_database(database)
        try:
            init_db()
        except Exception as exc:  # banco restaurado, mas migração falhou
            raise BackupError(
                "O backup foi copiado, mas a atualização do esquema falhou: "
                f"{exc}. Use o backup automático em data/backups/ se necessário."
            )

        attachments_restored = _replace_attachments(attachments) if attachments else 0
        _clear_cached_pdfs()

        return {
            "message": "Backup restaurado com sucesso.",
            "company_name": summary.get("company_name", ""),
            "counts": {
                "assets": summary["assets"],
                "tickets": summary["tickets"],
                "users": summary["users"],
                "suppliers": summary["suppliers"],
                "purchases": summary["purchases"],
            },
            "attachments_restored": attachments_restored,
            "manifest_created_at": manifest.get("created_at"),
            "safety_backup": safety,
        }
