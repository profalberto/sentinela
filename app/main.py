"""SENTINELA — API e servidor da central de rede e ativos."""

from __future__ import annotations

import csv
import io
import ipaddress
import json
import re
import threading
import time
import uuid
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

import segno
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .backup import (
    MAX_UPLOAD_BYTES,
    BackupError,
    backup_filename,
    create_backup,
    restore_backup,
)
from .database import (
    DATA_DIR,
    audit,
    db,
    get_settings,
    init_db,
    set_setting,
    utcnow,
)
from .discovery import ScanManager, detect_interfaces
from .tools import PING_TARGETS, ToolError, ping_host, run_speedtest
from .security import (
    COOKIE_NAME,
    SESSION_TTL,
    clear_failures,
    create_token,
    hash_password,
    login_allowed,
    register_failure,
    verify_password,
    verify_token,
)
from .seed import seed

BASE_DIR = Path(__file__).resolve().parent.parent
WEB_DIR = BASE_DIR / "web"

DEVICE_TYPES = [
    "desktop", "notebook", "celular", "tablet", "cftv",
    "servidor", "impressora", "switch", "roteador", "nobreak", "outro",
]
STATUSES = ["em_uso", "estoque", "manutencao", "baixado"]
HARDWARE_TYPES = {"desktop", "notebook", "tablet", "celular"}

DEVICE_LABELS = {
    "desktop": "Desktop", "notebook": "Notebook", "celular": "Celular",
    "tablet": "Tablet", "cftv": "CFTV", "servidor": "Servidor",
    "impressora": "Impressora", "switch": "Switch", "roteador": "Roteador",
    "nobreak": "Nobreak", "outro": "Outro",
}

# Prefixo do número patrimonial por tipo de dispositivo.
PATRIMONY_PREFIXES = {
    "desktop": "PC", "notebook": "NB", "celular": "CEL", "tablet": "TAB",
    "cftv": "CFV", "servidor": "SRV", "impressora": "IMP", "switch": "SW",
    "roteador": "RT", "nobreak": "UPS", "outro": "ATV",
}
STATUS_LABELS = {
    "em_uso": "Em uso", "estoque": "Estoque",
    "manutencao": "Manutenção", "baixado": "Baixado",
}

SUPPLIER_STATUSES = ["ativo", "inativo"]
PURCHASE_KINDS = ["produto", "servico"]
PURCHASE_STATUSES = ["pago", "pendente", "cancelado"]
INVOICE_TYPES = ["nfe", "nfse", "recibo", "outro", "sem_nota"]

TICKET_PRIORITIES = ["normal", "urgente"]
TICKET_STATUSES = ["aberto", "em_andamento", "resolvido", "fechado"]
TICKET_CATEGORIES = ["suporte", "solicitacao", "compra"]
TICKET_PRIORITY_LABELS = {"normal": "Normal", "urgente": "Urgente"}
TICKET_STATUS_LABELS = {
    "aberto": "Aberto", "em_andamento": "Em andamento",
    "resolvido": "Resolvido", "fechado": "Fechado",
}
TICKET_CATEGORY_LABELS = {
    "suporte": "Suporte", "solicitacao": "Solicitação", "compra": "Compra",
}
TICKET_POSITIONINGS = ["aberto", "em_andamento", "em_aquisicao", "concluido"]
TICKET_POSITIONING_LABELS = {
    "aberto": "Aberto",
    "em_andamento": "Em andamento",
    "em_aquisicao": "Em processo de aquisição de material",
    "concluido": "Concluído",
}

SUPPLIER_STATUS_LABELS = {"ativo": "Ativo", "inativo": "Inativo"}
PURCHASE_KIND_LABELS = {"produto": "Produto", "servico": "Serviço"}
PURCHASE_STATUS_LABELS = {
    "pago": "Pago", "pendente": "Pendente", "cancelado": "Cancelado",
}
INVOICE_TYPE_LABELS = {
    "nfe": "NF-e", "nfse": "NFS-e", "recibo": "Recibo",
    "outro": "Outro", "sem_nota": "Sem nota",
}

AGENDA_KINDS = ["manutencao", "instalacao", "vistoria", "suporte", "entrega", "outro"]
AGENDA_KIND_LABELS = {
    "manutencao": "Manutenção", "instalacao": "Instalação",
    "vistoria": "Vistoria", "suporte": "Suporte",
    "entrega": "Entrega", "outro": "Outro",
}
AGENDA_STATUSES = ["planejado", "confirmado", "em_execucao", "concluido", "cancelado"]
AGENDA_STATUS_LABELS = {
    "planejado": "Planejado", "confirmado": "Confirmado",
    "em_execucao": "Em execução", "concluido": "Concluído",
    "cancelado": "Cancelado",
}
AGENDA_PRIORITIES = ["normal", "urgente"]
AGENDA_PRIORITY_LABELS = {"normal": "Normal", "urgente": "Urgente"}

manager = ScanManager()
VERSION = "1.0.0"


# ---------------------------------------------------------------------------
# Ciclo de vida
# ---------------------------------------------------------------------------

def _auto_scan_loop(stop: threading.Event) -> None:
    """Dispara varreduras periódicas quando habilitado pelo administrador."""
    while not stop.wait(30):
        try:
            with db() as conn:
                settings = get_settings(conn)
            minutes = int(settings.get("auto_scan_minutes") or 0)
            if minutes <= 0 or manager.is_running():
                continue
            last = manager.last_scan_at
            if last and (time.time() - last) < minutes * 60:
                continue
            cidr = settings.get("default_cidr") or ""
            if not cidr:
                continue
            try:
                manager.start(cidr, deep=True, user={"username": "sistema"})
            except ValueError:
                continue
        except Exception:
            continue


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    seed()
    stop = threading.Event()
    thread = threading.Thread(target=_auto_scan_loop, args=(stop,), daemon=True)
    thread.start()
    yield
    stop.set()


app = FastAPI(
    title="SENTINELA — Rede & Ativos",
    version=VERSION,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan,
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "same-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
        "script-src 'self'; font-src 'self' data:; connect-src 'self'; "
        "frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    )
    if (
        request.url.path.startswith("/api/")
        or request.url.path.startswith("/static/")
        or request.url.path == "/"
        or request.url.path.endswith(".html")
    ):
        response.headers["Cache-Control"] = "no-store"
    return response


# ---------------------------------------------------------------------------
# Autenticação
# ---------------------------------------------------------------------------

class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class ChangePasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=6, max_length=256)


def public_user(row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "username": row["username"],
        "role": row["role"],
        "active": bool(row["active"]),
        "created_at": row["created_at"],
        "last_login": row["last_login"],
    }


def current_user(request: Request) -> dict:
    token = request.cookies.get(COOKIE_NAME)
    payload = verify_token(token) if token else None
    if not payload:
        raise HTTPException(status_code=401, detail="Sessão expirada. Entre novamente.")
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE id = ?", (payload["sub"],)
        ).fetchone()
    if not row or not row["active"]:
        raise HTTPException(status_code=401, detail="Usuário inválido ou desativado.")
    return public_user(row)


def require_admin(user: dict = Depends(current_user)) -> dict:
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Ação restrita ao administrador.")
    return user


@app.post("/api/auth/login")
def login(body: LoginIn, request: Request, response: Response):
    key = f"{(request.client.host if request.client else 'local')}:{body.username.lower()}"
    if not login_allowed(key):
        raise HTTPException(
            status_code=429,
            detail="Muitas tentativas. Aguarde alguns minutos e tente novamente.",
        )
    username = body.username.strip()
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE username = ? COLLATE NOCASE", (username,)
        ).fetchone()
        if not row or not verify_password(body.password, row["password_hash"]):
            register_failure(key)
            raise HTTPException(status_code=401, detail="Usuário ou senha inválidos.")
        if not row["active"]:
            raise HTTPException(status_code=403, detail="Este usuário está desativado.")
        clear_failures(key)
        conn.execute(
            "UPDATE users SET last_login = ? WHERE id = ?", (utcnow(), row["id"])
        )
        audit(conn, dict(row), "login", "sessão", "Acesso ao painel")
        user = dict(row)
    token = create_token(user["id"], user["role"])
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=SESSION_TTL,
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https",
        path="/",
    )
    return {"user": public_user(user)}


@app.post("/api/auth/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(COOKIE_NAME)
    payload = verify_token(token) if token else None
    if payload:
        with db() as conn:
            row = conn.execute(
                "SELECT * FROM users WHERE id = ?", (payload["sub"],)
            ).fetchone()
            if row:
                audit(conn, dict(row), "logout", "sessão", "Saiu do painel")
    response.delete_cookie(
        COOKIE_NAME,
        path="/",
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https",
    )
    return {"ok": True}


@app.get("/api/auth/me")
def me(user: dict = Depends(current_user)):
    with db() as conn:
        settings = get_settings(conn)
    return {
        "user": user,
        "company": {
            "name": settings.get("company_name", "SuperMercado Dona Novinha"),
            "unit": settings.get("unit_name", "Itacoatiara · Amazonas"),
        },
        "version": VERSION,
    }


@app.post("/api/auth/password")
def change_password(
    body: ChangePasswordIn,
    user: dict = Depends(current_user),
):
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE id = ?", (user["id"],)
        ).fetchone()
        if not row or not verify_password(body.current_password, row["password_hash"]):
            raise HTTPException(status_code=400, detail="Senha atual incorreta.")
        if body.current_password == body.new_password:
            raise HTTPException(status_code=400, detail="A nova senha deve ser diferente.")
        conn.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (hash_password(body.new_password), user["id"]),
        )
        audit(conn, user, "password_change", "conta", "Senha alterada pelo próprio usuário")
    return {"ok": True}


# ---------------------------------------------------------------------------
# Utilidades de ativos
# ---------------------------------------------------------------------------

def _clean(value: str | None, limit: int = 180) -> str | None:
    if value is None:
        return None
    value = str(value).strip()
    if not value:
        return None
    return value[:limit]


def _valid_ip(value: str | None) -> str | None:
    value = _clean(value, 45)
    if not value:
        return None
    try:
        return str(ipaddress.ip_address(value))
    except ValueError:
        raise HTTPException(status_code=422, detail=f"Endereço IP inválido: {value}")


def _normalize_mac(value: str | None) -> str | None:
    value = _clean(value, 32)
    if not value:
        return None
    digits = re.sub(r"[^0-9A-Fa-f]", "", value).upper()
    if len(digits) != 12:
        raise HTTPException(status_code=422, detail="MAC inválido. Use o formato AA:BB:CC:DD:EE:FF.")
    return ":".join(digits[i:i + 2] for i in range(0, 12, 2))


def _valid_date(value: str | None) -> str | None:
    value = _clean(value, 10)
    if not value:
        return None
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        raise HTTPException(status_code=422, detail="Data inválida. Use AAAA-MM-DD.")


class AssetIn(BaseModel):
    tag: str | None = None
    hostname: str | None = None
    ip: str | None = None
    mac: str | None = None
    device_type: str = "outro"
    brand: str | None = None
    model: str | None = None
    serial: str | None = None
    sector: str | None = None
    location: str | None = None
    responsible: str | None = None
    os: str | None = None
    cpu: str | None = None
    ram: str | None = None
    storage: str | None = None
    status: str = "em_uso"
    notes: str | None = None
    warranty_until: str | None = None
    acquired_at: str | None = None


class AssetPatch(BaseModel):
    tag: str | None = None
    hostname: str | None = None
    ip: str | None = None
    mac: str | None = None
    device_type: str | None = None
    brand: str | None = None
    model: str | None = None
    serial: str | None = None
    sector: str | None = None
    location: str | None = None
    responsible: str | None = None
    os: str | None = None
    cpu: str | None = None
    ram: str | None = None
    storage: str | None = None
    status: str | None = None
    notes: str | None = None
    warranty_until: str | None = None
    acquired_at: str | None = None


class AssetBulkDelete(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=200)


ASSET_FIELDS = [
    "tag", "hostname", "ip", "mac", "device_type", "brand", "model", "serial",
    "sector", "location", "responsible", "os", "cpu", "ram", "storage", "status",
    "notes", "warranty_until", "acquired_at",
]


def normalize_asset(data: dict, partial: bool = False) -> dict:
    result: dict = {}
    text_limits = {
        "tag": 40, "hostname": 120, "brand": 80, "model": 120, "serial": 80,
        "sector": 80, "location": 120, "responsible": 120, "os": 80,
        "cpu": 80, "ram": 40, "storage": 80, "notes": 2000,
    }
    for field, limit in text_limits.items():
        if field in data:
            result[field] = _clean(data[field], limit)
    if "ip" in data:
        result["ip"] = _valid_ip(data["ip"])
    if "mac" in data:
        result["mac"] = _normalize_mac(data["mac"])
    if "device_type" in data:
        value = data["device_type"] or "outro"
        if value not in DEVICE_TYPES:
            raise HTTPException(status_code=422, detail="Tipo de dispositivo inválido.")
        result["device_type"] = value
        if value not in HARDWARE_TYPES:
            result["cpu"] = None
            result["ram"] = None
            result["storage"] = None
    if "status" in data:
        value = data["status"] or "em_uso"
        if value not in STATUSES:
            raise HTTPException(status_code=422, detail="Status de ativo inválido.")
        result["status"] = value
    if "warranty_until" in data:
        result["warranty_until"] = _valid_date(data["warranty_until"])
    if "acquired_at" in data:
        result["acquired_at"] = _valid_date(data["acquired_at"])
    return result


def _next_patrimony(conn, device_type: str | None) -> str:
    """Gera o próximo número patrimonial livre para o tipo informado."""
    prefix = PATRIMONY_PREFIXES.get(device_type or "outro", "ATV")
    rows = conn.execute(
        "SELECT tag FROM assets WHERE tag LIKE ? COLLATE NOCASE",
        (f"{prefix} %",),
    ).fetchall()
    highest = 0
    for row in rows:
        tag = (row["tag"] or "").strip()
        if not tag.upper().startswith(f"{prefix} "):
            continue
        suffix = tag[len(prefix):].strip()
        if suffix.isdigit():
            highest = max(highest, int(suffix))
    while True:
        highest += 1
        candidate = f"{prefix} {highest:07d}"
        exists = conn.execute(
            "SELECT 1 FROM assets WHERE tag = ? COLLATE NOCASE", (candidate,)
        ).fetchone()
        if not exists:
            return candidate


def _asset_qr_payload(asset: dict) -> str:
    """Monta o conteúdo legível gravado no QR code do equipamento."""
    data = {
        "sistema": "SENTINELA",
        "patrimonio": asset.get("tag") or "",
        "hostname": asset.get("hostname") or "",
        "ip": asset.get("ip") or "",
        "mac": asset.get("mac") or "",
        "tipo": DEVICE_LABELS.get(asset.get("device_type") or "outro", "Outro"),
        "marca": asset.get("brand") or "",
        "modelo": asset.get("model") or "",
        "serie": asset.get("serial") or "",
        "setor": asset.get("sector") or "",
        "local": asset.get("location") or "",
        "responsavel": asset.get("responsible") or "",
    }
    return json.dumps(
        {key: value for key, value in data.items() if value},
        ensure_ascii=False,
        separators=(",", ":"),
    )


def _check_duplicates(
    conn,
    mac: str | None,
    tag: str | None,
    ignore_id: int | None = None,
) -> None:
    if mac:
        row = conn.execute(
            "SELECT id, hostname FROM assets WHERE mac = ? COLLATE NOCASE", (mac,)
        ).fetchone()
        if row and row["id"] != ignore_id:
            raise HTTPException(
                status_code=409,
                detail=f"Já existe um ativo com este MAC ({row['hostname'] or row['id']}).",
            )
    if tag:
        row = conn.execute(
            "SELECT id FROM assets WHERE tag = ? COLLATE NOCASE", (tag,)
        ).fetchone()
        if row and row["id"] != ignore_id:
            raise HTTPException(status_code=409, detail="Este patrimônio já está cadastrado.")


@app.get("/api/assets")
def list_assets(
    q: str = "",
    type: str = "",
    sector: str = "",
    status: str = "",
    online: str = "",
    user: dict = Depends(current_user),
):
    clauses: list[str] = []
    params: list = []
    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append(
            "(hostname LIKE ? OR ip LIKE ? OR mac LIKE ? OR tag LIKE ? OR brand LIKE ? "
            "OR model LIKE ? OR responsible LIKE ? OR location LIKE ? OR sector LIKE ?)"
        )
        params.extend([like] * 9)
    if type:
        clauses.append("device_type = ?")
        params.append(type)
    if sector:
        clauses.append("sector = ?")
        params.append(sector)
    if status:
        clauses.append("status = ?")
        params.append(status)
    if online in ("0", "1"):
        clauses.append("online = ?")
        params.append(int(online))
    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
    with db() as conn:
        rows = conn.execute(
            f"SELECT * FROM assets {where} "
            "ORDER BY online DESC, hostname COLLATE NOCASE, id",
            params,
        ).fetchall()
    items = []
    for row in rows:
        item = dict(row)
        item["online"] = bool(item["online"])
        item["type_label"] = DEVICE_LABELS.get(item["device_type"], item["device_type"])
        item["status_label"] = STATUS_LABELS.get(item["status"], item["status"])
        items.append(item)
    return {"items": items, "total": len(items)}


@app.get("/api/assets/export.csv")
def export_assets(user: dict = Depends(current_user)):
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM assets ORDER BY hostname COLLATE NOCASE, id"
        ).fetchall()
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter=";", lineterminator="\r\n")
    writer.writerow([
        "Patrimônio", "Hostname", "IP", "MAC", "Tipo", "Marca", "Modelo",
        "Número de série", "Setor", "Local", "Responsável", "Sistema",
        "Processador", "Memória RAM", "Armazenamento",
        "Situação", "Online", "Último contato", "Portas", "Garantia",
        "Adquirido em", "Observações",
    ])
    for row in rows:
        writer.writerow([
            row["tag"] or "", row["hostname"] or "", row["ip"] or "",
            row["mac"] or "", DEVICE_LABELS.get(row["device_type"], row["device_type"]),
            row["brand"] or "", row["model"] or "", row["serial"] or "",
            row["sector"] or "", row["location"] or "", row["responsible"] or "",
            row["os"] or "", row["cpu"] or "", row["ram"] or "",
            row["storage"] or "", STATUS_LABELS.get(row["status"], row["status"]),
            "Sim" if row["online"] else "Não", row["last_seen"] or "",
            row["ports"] or "", row["warranty_until"] or "",
            row["acquired_at"] or "", row["notes"] or "",
        ])
    content = "\ufeff" + buffer.getvalue()
    filename = f"ativos-dona-novinha-{date.today().isoformat()}.csv"
    return StreamingResponse(
        iter([content]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/api/assets/next-tag")
def next_asset_tag(type: str = "outro", user: dict = Depends(current_user)):
    if type not in DEVICE_TYPES:
        raise HTTPException(status_code=422, detail="Tipo de dispositivo inválido.")
    with db() as conn:
        tag = _next_patrimony(conn, type)
    return {
        "tag": tag,
        "device_type": type,
        "prefix": PATRIMONY_PREFIXES.get(type, "ATV"),
    }


@app.get("/api/assets/{asset_id}/qrcode.svg")
def asset_qrcode(asset_id: int, user: dict = Depends(current_user)):
    with db() as conn:
        row = conn.execute("SELECT * FROM assets WHERE id = ?", (asset_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Ativo não encontrado.")
    qr = segno.make(_asset_qr_payload(dict(row)), error="m")
    buffer = io.BytesIO()
    qr.save(
        buffer, kind="svg", scale=1, border=0, dark="#111827", light="#ffffff",
        xmldecl=False, svgns=True, nl=False,
    )
    svg = buffer.getvalue().decode("utf-8")
    return Response(
        content=svg,
        media_type="image/svg+xml",
        headers={"Cache-Control": "no-store"},
    )


@app.post("/api/assets/bulk-delete")
def bulk_delete_assets(body: AssetBulkDelete, user: dict = Depends(require_admin)):
    ids = sorted({int(value) for value in body.ids})
    with db() as conn:
        placeholders = ", ".join("?" for _ in ids)
        rows = conn.execute(
            f"SELECT id, hostname, tag FROM assets WHERE id IN ({placeholders})",
            ids,
        ).fetchall()
        if not rows:
            raise HTTPException(status_code=404, detail="Nenhum ativo encontrado para excluir.")
        found_ids = [row["id"] for row in rows]
        found_placeholders = ", ".join("?" for _ in found_ids)
        conn.execute(
            f"DELETE FROM assets WHERE id IN ({found_placeholders})",
            found_ids,
        )
        names = [row["hostname"] or row["tag"] or str(row["id"]) for row in rows]
        listed = ", ".join(names[:8]) + (f" e mais {len(names) - 8}" if len(names) > 8 else "")
        audit(
            conn, user, "asset_delete",
            f"{len(found_ids)} ativo(s)",
            f"Exclusão em lote: {listed}"[:400],
        )
    return {"ok": True, "deleted": len(found_ids)}


@app.get("/api/assets/{asset_id}")
def get_asset(asset_id: int, user: dict = Depends(current_user)):
    with db() as conn:
        row = conn.execute("SELECT * FROM assets WHERE id = ?", (asset_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Ativo não encontrado.")
    item = dict(row)
    item["online"] = bool(item["online"])
    item["type_label"] = DEVICE_LABELS.get(item["device_type"], item["device_type"])
    item["status_label"] = STATUS_LABELS.get(item["status"], item["status"])
    return item


@app.post("/api/assets", status_code=201)
def create_asset(body: AssetIn, user: dict = Depends(current_user)):
    payload = normalize_asset(body.model_dump())
    now = utcnow()
    with db() as conn:
        if not payload.get("tag"):
            payload["tag"] = _next_patrimony(conn, payload.get("device_type"))
        _check_duplicates(conn, payload.get("mac"), payload.get("tag"))
        columns = ASSET_FIELDS + ["online", "source", "created_at", "updated_at"]
        values = [payload.get(field) for field in ASSET_FIELDS] + [0, "manual", now, now]
        placeholders = ", ".join("?" for _ in columns)
        cursor = conn.execute(
            f"INSERT INTO assets ({', '.join(columns)}) VALUES ({placeholders})",
            values,
        )
        asset_id = cursor.lastrowid
        audit(
            conn, user, "asset_create",
            payload.get("hostname") or payload.get("tag") or str(asset_id),
            f"Cadastro manual · {DEVICE_LABELS.get(payload.get('device_type', 'outro'))}",
        )
        row = conn.execute("SELECT * FROM assets WHERE id = ?", (asset_id,)).fetchone()
    item = dict(row)
    item["online"] = bool(item["online"])
    item["type_label"] = DEVICE_LABELS.get(item["device_type"], item["device_type"])
    item["status_label"] = STATUS_LABELS.get(item["status"], item["status"])
    return item


@app.patch("/api/assets/{asset_id}")
def update_asset(
    asset_id: int,
    body: AssetPatch,
    user: dict = Depends(current_user),
):
    data = body.model_dump(exclude_unset=True)
    payload = normalize_asset(data, partial=True)
    with db() as conn:
        existing = conn.execute("SELECT * FROM assets WHERE id = ?", (asset_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Ativo não encontrado.")
        _check_duplicates(
            conn, payload.get("mac"), payload.get("tag"), ignore_id=asset_id
        )
        if payload:
            payload["updated_at"] = utcnow()
            assignments = ", ".join(f"{field} = ?" for field in payload)
            conn.execute(
                f"UPDATE assets SET {assignments} WHERE id = ?",
                list(payload.values()) + [asset_id],
            )
        changes = ", ".join(
            f"{field}: {data.get(field)!r}" for field in data if field in payload
        )
        audit(
            conn, user, "asset_update",
            existing["hostname"] or existing["tag"] or str(asset_id),
            f"Campos alterados: {changes[:400] or 'nenhum'}",
        )
        row = conn.execute("SELECT * FROM assets WHERE id = ?", (asset_id,)).fetchone()
    item = dict(row)
    item["online"] = bool(item["online"])
    item["type_label"] = DEVICE_LABELS.get(item["device_type"], item["device_type"])
    item["status_label"] = STATUS_LABELS.get(item["status"], item["status"])
    return item


@app.delete("/api/assets/{asset_id}")
def delete_asset(asset_id: int, user: dict = Depends(require_admin)):
    with db() as conn:
        row = conn.execute("SELECT * FROM assets WHERE id = ?", (asset_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Ativo não encontrado.")
        conn.execute("DELETE FROM assets WHERE id = ?", (asset_id,))
        audit(
            conn, user, "asset_delete",
            row["hostname"] or row["tag"] or str(asset_id),
            "Ativo removido do inventário",
        )
    return {"ok": True}


# ---------------------------------------------------------------------------
# Painel e mapa
# ---------------------------------------------------------------------------

@app.get("/api/dashboard")
def dashboard(user: dict = Depends(current_user)):
    with db() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM assets").fetchall()]
        activity = [dict(r) for r in conn.execute(
            "SELECT username, action, target, details, created_at FROM audit "
            "ORDER BY created_at DESC LIMIT 8"
        ).fetchall()]

    today = date.today()
    by_type: dict[str, int] = {}
    by_sector: dict[str, int] = {}
    for item in rows:
        by_type[item["device_type"]] = by_type.get(item["device_type"], 0) + 1
        sector = item["sector"] or "Sem setor"
        by_sector[sector] = by_sector.get(sector, 0) + 1

    cftv = [item for item in rows if item["device_type"] == "cftv"]
    online = [item for item in rows if item["online"]]
    alerts: list[dict] = []

    for item in cftv:
        if not item["online"] and item["status"] != "baixado":
            alerts.append({
                "kind": "cftv",
                "severity": "high",
                "title": "Câmera/gravador offline",
                "detail": f"{item['hostname'] or item['ip'] or 'CFTV'} · {item['sector'] or 'Sem setor'}",
                "asset_id": item["id"],
                "when": item["last_seen"],
            })
    for item in rows:
        if item["status"] == "manutencao":
            alerts.append({
                "kind": "maintenance",
                "severity": "medium",
                "title": "Ativo em manutenção",
                "detail": f"{item['hostname'] or item['ip']} · {item['sector'] or 'Sem setor'}",
                "asset_id": item["id"],
                "when": item["updated_at"],
            })
    for item in rows:
        raw = item.get("warranty_until")
        if not raw:
            continue
        try:
            days = (date.fromisoformat(raw) - today).days
        except ValueError:
            continue
        if days < 0:
            alerts.append({
                "kind": "warranty",
                "severity": "low",
                "title": "Garantia vencida",
                "detail": f"{item['hostname'] or item['ip']} · venceu em {raw}",
                "asset_id": item["id"],
                "when": raw,
            })
        elif days <= 30:
            alerts.append({
                "kind": "warranty",
                "severity": "medium",
                "title": "Garantia próxima do fim",
                "detail": f"{item['hostname'] or item['ip']} · {days} dia(s) restante(s)",
                "asset_id": item["id"],
                "when": raw,
            })
    offline = [item for item in rows if not item["online"] and item["status"] != "baixado"]
    for item in offline:
        if item["device_type"] == "cftv":
            continue
        alerts.append({
            "kind": "offline",
            "severity": "medium",
            "title": "Dispositivo offline",
            "detail": f"{item['hostname'] or item['ip']} · {DEVICE_LABELS.get(item['device_type'], item['device_type'])}",
            "asset_id": item["id"],
            "when": item["last_seen"],
        })

    # Chamados de TI abertos
    with db() as conn:
        open_tickets = [dict(r) for r in conn.execute(
            "SELECT id, code, subject, priority, status, positioning, due_at, created_at "
            "FROM tickets WHERE status IN ('aberto','em_andamento') ORDER BY created_at DESC"
        ).fetchall()]
    for tk in open_tickets:
        overdue = bool(tk.get("due_at") and tk["due_at"] < utcnow())
        alerts.append({
            "kind": "ticket",
            "severity": "high" if (tk["priority"] == "urgente" or overdue) else "medium",
            "title": f"Chamado {tk['code']} aberto",
            "detail": f"{tk['subject']} · {TICKET_PRIORITY_LABELS.get(tk['priority'], tk['priority'])}" +
                      (" · ATRASADO" if overdue else ""),
            "asset_id": None,
            "ticket_id": tk["id"],
            "ticket_code": tk["code"],
            "when": tk["created_at"],
        })
    with db() as conn:
        ticket_total = conn.execute("SELECT COUNT(*) FROM tickets").fetchone()[0]
        ticket_resolved = conn.execute(
            "SELECT COUNT(*) FROM tickets WHERE status IN ('resolvido','fechado')"
        ).fetchone()[0]

    severity_order = {"high": 0, "medium": 1, "low": 2}
    alerts.sort(key=lambda a: (severity_order.get(a["severity"], 3), a["title"]))
    alerts = alerts[:14]

    for entry in activity:
        entry["action_label"] = {
            "login": "Acesso", "logout": "Saída", "scan": "Varredura",
            "asset_create": "Ativo cadastrado", "asset_update": "Ativo atualizado",
            "asset_delete": "Ativo removido", "asset_import": "Importação",
            "user_create": "Usuário criado", "user_update": "Usuário atualizado",
            "user_delete": "Usuário removido", "password_change": "Senha alterada",
            "settings_update": "Configuração alterada",
        }.get(entry["action"], entry["action"])

    total = len(rows)
    online_count = len(online)
    return {
        "totals": {
            "assets": total,
            "online": online_count,
            "offline": total - online_count,
            "cftv": len(cftv),
            "cftv_online": sum(1 for item in cftv if item["online"]),
            "maintenance": sum(1 for item in rows if item["status"] == "manutencao"),
            "stock": sum(1 for item in rows if item["status"] == "estoque"),
            "health": round((online_count / total) * 100) if total else 0,
        },
        "by_type": [
            {"type": key, "label": DEVICE_LABELS.get(key, key), "count": value}
            for key, value in sorted(by_type.items(), key=lambda kv: -kv[1])
        ],
        "by_sector": [
            {"sector": key, "count": value}
            for key, value in sorted(by_sector.items(), key=lambda kv: -kv[1])
        ],
        "alerts": alerts,
        "activity": activity,
        "tickets": {
            "total": ticket_total,
            "open": sum(1 for t in open_tickets if t["status"] == "aberto"),
            "in_progress": sum(1 for t in open_tickets if t["status"] == "em_andamento"),
            "resolved": ticket_resolved,
            "overdue": sum(1 for t in open_tickets if t.get("due_at") and t["due_at"] < utcnow()),
            "urgent": sum(1 for t in open_tickets if t["priority"] == "urgente"),
        },
        "generated_at": utcnow(),
    }


@app.get("/api/map")
def network_map(user: dict = Depends(current_user)):
    with db() as conn:
        rows = conn.execute(
            "SELECT id, hostname, ip, mac, device_type, brand, model, sector, location, "
            "responsible, status, online, last_seen FROM assets ORDER BY id"
        ).fetchall()
        settings = get_settings(conn)
    nodes = []
    for row in rows:
        item = dict(row)
        item["online"] = bool(item["online"])
        item["label"] = item["hostname"] or item["ip"] or f"Ativo {item['id']}"
        item["type_label"] = DEVICE_LABELS.get(item["device_type"], item["device_type"])
        item["status_label"] = STATUS_LABELS.get(item["status"], item["status"])
        nodes.append(item)
    return {
        "nodes": nodes,
        "gateway": settings.get("gateway") or "",
        "company": settings.get("company_name"),
        "generated_at": utcnow(),
    }


# ---------------------------------------------------------------------------
# Descoberta
# ---------------------------------------------------------------------------

class ScanIn(BaseModel):
    cidr: str = ""
    deep: bool = True


class ImportDevice(BaseModel):
    ip: str | None = None
    mac: str | None = None
    hostname: str | None = None
    vendor: str | None = None
    device_type: str = "outro"
    sector: str | None = None
    ports: list[int] = []
    reason: str | None = None


class ImportIn(BaseModel):
    devices: list[ImportDevice]
    sector: str = ""


@app.get("/api/discovery/interfaces")
def discovery_interfaces(user: dict = Depends(current_user)):
    with db() as conn:
        settings = get_settings(conn)
    return {
        "interfaces": detect_interfaces(),
        "default_cidr": settings.get("default_cidr", ""),
        "gateway": settings.get("gateway", ""),
        "scan": manager.latest(),
        "running": manager.is_running(),
    }


@app.post("/api/discovery/scan", status_code=202)
def start_scan(body: ScanIn, user: dict = Depends(current_user)):
    cidr = (body.cidr or "").strip()
    if not cidr:
        with db() as conn:
            cidr = get_settings(conn).get("default_cidr", "")
    if not cidr:
        raise HTTPException(status_code=422, detail="Informe o range da rede (ex.: 192.168.0.0/24).")
    try:
        network = ipaddress.ip_network(cidr, strict=False)
        if network.version != 4:
            raise ValueError
    except ValueError:
        raise HTTPException(status_code=422, detail="Range inválido. Exemplo: 192.168.0.0/24.")
    try:
        scan = manager.start(str(network), deep=body.deep, user=user)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    return {"scan": scan}


@app.get("/api/discovery/scan/{scan_id}")
def scan_status(scan_id: str, user: dict = Depends(current_user)):
    scan = manager.get(scan_id)
    if not scan:
        raise HTTPException(status_code=404, detail="Varredura não encontrada.")
    return scan


@app.post("/api/discovery/import")
def import_devices(body: ImportIn, user: dict = Depends(current_user)):
    if not body.devices:
        raise HTTPException(status_code=422, detail="Selecione ao menos um dispositivo.")
    now = utcnow()
    created = 0
    updated = 0
    skipped = 0
    created_ids: list[int] = []
    with db() as conn:
        rows = conn.execute("SELECT * FROM assets").fetchall()
        by_mac = {}
        by_ip = {}
        for row in rows:
            mac_key = re.sub(r"[^0-9A-Fa-f]", "", row["mac"] or "").upper()
            if len(mac_key) == 12:
                by_mac[mac_key] = dict(row)
            if row["ip"]:
                by_ip[row["ip"]] = dict(row)

        tags = []
        for row in rows:
            match = re.match(r"DN-(\d+)$", row["tag"] or "")
            if match:
                tags.append(int(match.group(1)))
        next_tag = max(tags, default=0) + 1

        for device in body.devices:
            ip = _valid_ip(device.ip)
            mac = _normalize_mac(device.mac)
            if not ip and not mac:
                skipped += 1
                continue
            device_type = device.device_type if device.device_type in DEVICE_TYPES else "outro"
            mac_key = re.sub(r"[^0-9A-Fa-f]", "", mac or "").upper()
            existing = by_mac.get(mac_key) if len(mac_key) == 12 else None
            if not existing and ip:
                existing = by_ip.get(ip)

            if existing:
                fields: dict = {
                    "online": 1,
                    "last_seen": now,
                    "updated_at": now,
                }
                if ip and ip != existing["ip"]:
                    fields["ip"] = ip
                if mac and not existing["mac"]:
                    fields["mac"] = mac
                if device.hostname and not existing["hostname"]:
                    fields["hostname"] = _clean(device.hostname, 120)
                if device.vendor and not existing["brand"]:
                    fields["brand"] = _clean(device.vendor, 80)
                if device.ports:
                    merged = sorted(
                        set(device.ports)
                        | {int(p) for p in (existing["ports"] or "").split(",") if p.strip().isdigit()}
                    )
                    fields["ports"] = ",".join(str(p) for p in merged)
                if not existing["sector"] and (device.sector or body.sector):
                    fields["sector"] = _clean(device.sector or body.sector, 80)
                assignments = ", ".join(f"{key} = ?" for key in fields)
                conn.execute(
                    f"UPDATE assets SET {assignments} WHERE id = ?",
                    list(fields.values()) + [existing["id"]],
                )
                if ip:
                    by_ip[ip] = existing
                if len(mac_key) == 12:
                    by_mac[mac_key] = existing
                updated += 1
                continue

            tag = f"DN-{next_tag:04d}"
            next_tag += 1
            cursor = conn.execute(
                """INSERT INTO assets
                   (tag, hostname, ip, mac, device_type, brand, sector, status, online,
                    last_seen, ports, notes, source, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, 'em_uso', 1, ?, ?, ?, 'scan', ?, ?)""",
                (
                    tag,
                    _clean(device.hostname, 120) or (f"DISPOSITIVO-{ip.split('.')[-1]}" if ip else None),
                    ip, mac, device_type, _clean(device.vendor, 80),
                    _clean(device.sector or body.sector, 80) or "Não definido",
                    now,
                    ",".join(str(p) for p in sorted(set(device.ports or []))),
                    "Cadastrado automaticamente pela varredura de rede."
                    + (f" {device.reason}" if device.reason else ""),
                    now, now,
                ),
            )
            asset_id = cursor.lastrowid
            created_ids.append(asset_id)
            if ip:
                by_ip[ip] = {"id": asset_id, "ip": ip, "mac": mac, "hostname": device.hostname,
                             "sector": device.sector or body.sector, "brand": device.vendor,
                             "ports": ",".join(str(p) for p in device.ports or [])}
            if len(mac_key) == 12:
                by_mac[mac_key] = {"id": asset_id, "ip": ip, "mac": mac}
            created += 1

        audit(
            conn, user, "asset_import", body.sector or "varredura",
            f"{created} novo(s), {updated} sincronizado(s), {skipped} ignorado(s)",
        )
    return {
        "created": created,
        "updated": updated,
        "skipped": skipped,
        "created_ids": created_ids,
    }


# ---------------------------------------------------------------------------
# Fornecedores e histórico de compras
# ---------------------------------------------------------------------------

def _clean_list(values, limit: int = 40, max_items: int = 30) -> list[str]:
    result: list[str] = []
    for value in values or []:
        text = _clean(value, limit)
        if text and text.casefold() not in {item.casefold() for item in result}:
            result.append(text)
        if len(result) >= max_items:
            break
    return result


def _email(value: str | None) -> str | None:
    text = _clean(value, 120)
    if text and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", text):
        raise HTTPException(status_code=422, detail="E-mail do fornecedor inválido.")
    return text


def _money(value, field: str = "valor", default: float = 0.0) -> float:
    if value is None or value == "":
        return default
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=422, detail=f"{field.capitalize()} inválido.")
    if number < 0 or number > 1_000_000_000:
        raise HTTPException(status_code=422, detail=f"{field.capitalize()} fora do limite permitido.")
    return round(number, 2)


def _supplier_out(row) -> dict:
    try:
        types = json.loads(row["product_types"] or "[]")
    except (json.JSONDecodeError, TypeError):
        types = []
    data = dict(row)
    data["product_types"] = types if isinstance(types, list) else []
    return data


def _normalize_supplier(data: dict, partial: bool = False) -> dict:
    result: dict = {}
    text_fields = {
        "name": 120, "document": 40, "category": 60, "contact_name": 120,
        "phone": 40, "website": 160, "notes": 2000,
    }
    for field, limit in text_fields.items():
        if field in data:
            result[field] = _clean(data[field], limit)
    if "email" in data:
        result["email"] = _email(data["email"])
    if "product_types" in data:
        result["product_types"] = json.dumps(
            _clean_list(data["product_types"]), ensure_ascii=False
        )
    if "status" in data:
        status = data["status"] or "ativo"
        if status not in SUPPLIER_STATUSES:
            raise HTTPException(status_code=422, detail="Status de fornecedor inválido.")
        result["status"] = status
    return result


class SupplierIn(BaseModel):
    name: str | None = None
    document: str | None = None
    category: str | None = None
    contact_name: str | None = None
    phone: str | None = None
    email: str | None = None
    website: str | None = None
    product_types: list[str] | None = None
    status: Literal["ativo", "inativo"] = "ativo"
    notes: str | None = None


class SupplierPatch(BaseModel):
    name: str | None = None
    document: str | None = None
    category: str | None = None
    contact_name: str | None = None
    phone: str | None = None
    email: str | None = None
    website: str | None = None
    product_types: list[str] | None = None
    status: Literal["ativo", "inativo"] | None = None
    notes: str | None = None


@app.get("/api/suppliers")
def list_suppliers(
    q: str = "",
    status: str = "",
    user: dict = Depends(current_user),
):
    clauses: list[str] = []
    params: list = []
    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append(
            "(s.name LIKE ? COLLATE NOCASE OR s.document LIKE ? COLLATE NOCASE "
            "OR s.category LIKE ? COLLATE NOCASE OR s.contact_name LIKE ? COLLATE NOCASE "
            "OR s.product_types LIKE ? COLLATE NOCASE)"
        )
        params.extend([like] * 5)
    if status in SUPPLIER_STATUSES:
        clauses.append("s.status = ?")
        params.append(status)
    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    with db() as conn:
        rows = conn.execute(
            f"""SELECT s.*,
                       COUNT(p.id) AS purchase_count,
                       COALESCE(SUM(CASE WHEN p.status <> 'cancelado' THEN p.total_value ELSE 0 END), 0)
                           AS purchase_total
                FROM suppliers s
                LEFT JOIN purchases p ON p.supplier_id = s.id
                {where}
                GROUP BY s.id
                ORDER BY CASE WHEN s.status = 'ativo' THEN 0 ELSE 1 END,
                         s.name COLLATE NOCASE""",
            params,
        ).fetchall()
    items = [_supplier_out(row) for row in rows]
    return {
        "items": items,
        "totals": {
            "suppliers": len(items),
            "active": sum(1 for item in items if item["status"] == "ativo"),
            "inactive": sum(1 for item in items if item["status"] == "inativo"),
            "product_types": len({
                product_type
                for item in items
                for product_type in item["product_types"]
            }),
        },
    }


@app.post("/api/suppliers", status_code=201)
def create_supplier(body: SupplierIn, user: dict = Depends(current_user)):
    data = _normalize_supplier(body.model_dump(exclude_unset=True))
    name = data.get("name")
    if not name:
        raise HTTPException(status_code=422, detail="Informe o nome do fornecedor.")
    now = utcnow()
    with db() as conn:
        row = conn.execute(
            "SELECT id FROM suppliers WHERE name = ? COLLATE NOCASE", (name,)
        ).fetchone()
        if row:
            raise HTTPException(status_code=409, detail="Já existe um fornecedor com este nome.")
        data.setdefault("status", "ativo")
        data.setdefault("product_types", "[]")
        columns = [*data.keys(), "created_at", "updated_at"]
        values = [*data.values(), now, now]
        placeholders = ", ".join("?" for _ in columns)
        cursor = conn.execute(
            f"INSERT INTO suppliers ({', '.join(columns)}) VALUES ({placeholders})",
            values,
        )
        new_id = cursor.lastrowid
        audit(conn, user, "supplier_create", name, data.get("category") or "Fornecedor cadastrado")
        row = conn.execute("SELECT * FROM suppliers WHERE id = ?", (new_id,)).fetchone()
    return _supplier_out(row)


@app.patch("/api/suppliers/{supplier_id}")
def update_supplier(
    supplier_id: int,
    body: SupplierPatch,
    user: dict = Depends(current_user),
):
    data = _normalize_supplier(body.model_dump(exclude_unset=True), partial=True)
    if "name" in data and not data["name"]:
        raise HTTPException(status_code=422, detail="Informe o nome do fornecedor.")
    if not data:
        raise HTTPException(status_code=422, detail="Nenhuma alteração informada.")
    with db() as conn:
        current = conn.execute("SELECT * FROM suppliers WHERE id = ?", (supplier_id,)).fetchone()
        if not current:
            raise HTTPException(status_code=404, detail="Fornecedor não encontrado.")
        if data.get("name"):
            duplicate = conn.execute(
                "SELECT id FROM suppliers WHERE name = ? COLLATE NOCASE AND id != ?",
                (data["name"], supplier_id),
            ).fetchone()
            if duplicate:
                raise HTTPException(status_code=409, detail="Já existe um fornecedor com este nome.")
        data["updated_at"] = utcnow()
        assignments = ", ".join(f"{key} = ?" for key in data)
        conn.execute(
            f"UPDATE suppliers SET {assignments} WHERE id = ?",
            [*data.values(), supplier_id],
        )
        if data.get("name"):
            conn.execute(
                "UPDATE purchases SET supplier_name = ? WHERE supplier_id = ?",
                (data["name"], supplier_id),
            )
        audit(conn, user, "supplier_update", data.get("name") or current["name"],
              "Cadastro do fornecedor atualizado")
        row = conn.execute("SELECT * FROM suppliers WHERE id = ?", (supplier_id,)).fetchone()
    return _supplier_out(row)


@app.delete("/api/suppliers/{supplier_id}")
def delete_supplier(supplier_id: int, user: dict = Depends(current_user)):
    with db() as conn:
        row = conn.execute("SELECT * FROM suppliers WHERE id = ?", (supplier_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Fornecedor não encontrado.")
        linked = conn.execute(
            "SELECT COUNT(*) AS total FROM purchases WHERE supplier_id = ?", (supplier_id,)
        ).fetchone()["total"]
        if linked:
            conn.execute(
                "UPDATE purchases SET supplier_id = NULL, supplier_name = COALESCE(supplier_name, ?) "
                "WHERE supplier_id = ?",
                (row["name"], supplier_id),
            )
        conn.execute("DELETE FROM suppliers WHERE id = ?", (supplier_id,))
        audit(
            conn, user, "supplier_delete", row["name"],
            f"Fornecedor removido; {linked} compra(s) preservada(s) no histórico",
        )
    return {"ok": True, "purchases_preserved": linked}


PURCHASE_TEXT_FIELDS = {
    "description": 200,
    "invoice_number": 60,
    "payment_method": 40,
    "notes": 2000,
}


def _purchase_out(row) -> dict:
    data = dict(row)
    data["total_value"] = round(float(data.get("total_value") or 0), 2)
    data["unit_value"] = round(float(data.get("unit_value") or 0), 2)
    data["quantity"] = float(data.get("quantity") or 0)
    data["supplier_display"] = data.get("supplier_display") or data.get("supplier_name") or "—"
    return data


def _normalize_purchase(data: dict, conn, partial: bool = False) -> dict:
    result: dict = {}
    for field, limit in PURCHASE_TEXT_FIELDS.items():
        if field in data:
            result[field] = _clean(data[field], limit)
    if "kind" in data:
        kind = data["kind"] or "produto"
        if kind not in PURCHASE_KINDS:
            raise HTTPException(status_code=422, detail="Tipo de compra inválido.")
        result["kind"] = kind
    if "status" in data:
        status = data["status"] or "pago"
        if status not in PURCHASE_STATUSES:
            raise HTTPException(status_code=422, detail="Status da compra inválido.")
        result["status"] = status
    if "invoice_type" in data:
        invoice_type = data["invoice_type"] or "sem_nota"
        if invoice_type not in INVOICE_TYPES:
            raise HTTPException(status_code=422, detail="Tipo de nota fiscal inválido.")
        result["invoice_type"] = invoice_type
    if "invoice_date" in data:
        result["invoice_date"] = _valid_date(data["invoice_date"])
    if "quantity" in data:
        quantity = _money(data["quantity"], "quantidade", 1)
        if quantity <= 0:
            raise HTTPException(status_code=422, detail="A quantidade deve ser maior que zero.")
        result["quantity"] = quantity
    if "unit_value" in data:
        result["unit_value"] = _money(data["unit_value"], "valor unitário")
    if "total_value" in data:
        result["total_value"] = _money(data["total_value"], "valor total")

    if "asset_id" in data:
        asset_id = data["asset_id"]
        if asset_id in (None, "", 0):
            result["asset_id"] = None
        else:
            try:
                asset_id = int(asset_id)
            except (TypeError, ValueError):
                raise HTTPException(status_code=422, detail="Ativo vinculado inválido.")
            asset = conn.execute("SELECT id FROM assets WHERE id = ?", (asset_id,)).fetchone()
            if not asset:
                raise HTTPException(status_code=422, detail="Ativo vinculado não encontrado.")
            result["asset_id"] = asset_id

    if "supplier_id" in data:
        supplier_id = data["supplier_id"]
        if supplier_id in (None, "", 0):
            result["supplier_id"] = None
        else:
            try:
                supplier_id = int(supplier_id)
            except (TypeError, ValueError):
                raise HTTPException(status_code=422, detail="Fornecedor inválido.")
            supplier = conn.execute(
                "SELECT id, name FROM suppliers WHERE id = ?", (supplier_id,)
            ).fetchone()
            if not supplier:
                raise HTTPException(status_code=422, detail="Fornecedor não encontrado.")
            result["supplier_id"] = supplier_id
            result["supplier_name"] = supplier["name"]

    return result


class PurchaseIn(BaseModel):
    supplier_id: int | None = None
    supplier_name: str | None = None
    kind: Literal["produto", "servico"] = "produto"
    description: str | None = None
    quantity: float | None = 1
    unit_value: float | None = 0
    total_value: float | None = None
    invoice_number: str | None = None
    invoice_type: Literal["nfe", "nfse", "recibo", "outro", "sem_nota"] = "nfe"
    invoice_date: str | None = None
    status: Literal["pago", "pendente", "cancelado"] = "pago"
    payment_method: str | None = None
    asset_id: int | None = None
    notes: str | None = None


class PurchasePatch(BaseModel):
    supplier_id: int | None = None
    supplier_name: str | None = None
    kind: Literal["produto", "servico"] | None = None
    description: str | None = None
    quantity: float | None = None
    unit_value: float | None = None
    total_value: float | None = None
    invoice_number: str | None = None
    invoice_type: Literal["nfe", "nfse", "recibo", "outro", "sem_nota"] | None = None
    invoice_date: str | None = None
    status: Literal["pago", "pendente", "cancelado"] | None = None
    payment_method: str | None = None
    asset_id: int | None = None
    notes: str | None = None


PURCHASE_SELECT = """
    SELECT p.*,
           COALESCE(NULLIF(p.supplier_name, ''), s.name) AS supplier_display,
           a.hostname AS asset_hostname
    FROM purchases p
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    LEFT JOIN assets a ON a.id = p.asset_id
"""


@app.get("/api/purchases")
def list_purchases(
    q: str = "",
    supplier: str = "",
    kind: str = "",
    status: str = "",
    date_from: str = "",
    date_to: str = "",
    user: dict = Depends(current_user),
):
    clauses: list[str] = []
    params: list = []
    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append(
            "(p.description LIKE ? COLLATE NOCASE OR p.invoice_number LIKE ? COLLATE NOCASE "
            "OR p.supplier_name LIKE ? COLLATE NOCASE OR s.name LIKE ? COLLATE NOCASE "
            "OR p.notes LIKE ? COLLATE NOCASE)"
        )
        params.extend([like] * 5)
    if supplier.isdigit():
        clauses.append("p.supplier_id = ?")
        params.append(int(supplier))
    if kind in PURCHASE_KINDS:
        clauses.append("p.kind = ?")
        params.append(kind)
    if status in PURCHASE_STATUSES:
        clauses.append("p.status = ?")
        params.append(status)
    date_expr = "COALESCE(NULLIF(p.invoice_date, ''), substr(p.created_at, 1, 10))"
    if date_from:
        clauses.append(f"{date_expr} >= ?")
        params.append(date_from)
    if date_to:
        clauses.append(f"{date_expr} <= ?")
        params.append(date_to)
    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    with db() as conn:
        rows = conn.execute(
            PURCHASE_SELECT + where + f" ORDER BY {date_expr} DESC, p.id DESC",
            params,
        ).fetchall()
        suppliers = conn.execute(
            "SELECT id, name, product_types, status FROM suppliers ORDER BY name COLLATE NOCASE"
        ).fetchall()
    items = [_purchase_out(row) for row in rows]
    valid = [item for item in items if item["status"] != "cancelado"]
    totals = {
        "count": len(items),
        "products": round(sum(i["total_value"] for i in valid if i["kind"] == "produto"), 2),
        "services": round(sum(i["total_value"] for i in valid if i["kind"] == "servico"), 2),
        "total": round(sum(i["total_value"] for i in valid), 2),
        "invoices": sum(1 for item in items if item.get("invoice_number")),
        "pending": round(sum(i["total_value"] for i in items if i["status"] == "pendente"), 2),
        "pending_count": sum(1 for item in items if item["status"] == "pendente"),
    }
    return {
        "items": items,
        "totals": totals,
        "suppliers": [_supplier_out(row) for row in suppliers],
    }


@app.post("/api/purchases", status_code=201)
def create_purchase(body: PurchaseIn, user: dict = Depends(current_user)):
    payload = body.model_dump(exclude_unset=True)
    with db() as conn:
        data = _normalize_purchase(payload, conn)
        description = data.get("description")
        if not description:
            raise HTTPException(status_code=422, detail="Descreva o produto ou serviço comprado.")
        data.setdefault("kind", "produto")
        data.setdefault("status", "pago")
        data.setdefault("invoice_type", "nfe")
        data.setdefault("quantity", 1.0)
        data.setdefault("unit_value", 0.0)
        if "total_value" not in data:
            data["total_value"] = round(data["quantity"] * data["unit_value"], 2)
        supplier_name = _clean(payload.get("supplier_name"), 120)
        if not data.get("supplier_id") and supplier_name:
            data["supplier_name"] = supplier_name
        now = utcnow()
        columns = [*data.keys(), "created_at", "updated_at"]
        values = [*data.values(), now, now]
        placeholders = ", ".join("?" for _ in columns)
        cursor = conn.execute(
            f"INSERT INTO purchases ({', '.join(columns)}) VALUES ({placeholders})",
            values,
        )
        new_id = cursor.lastrowid
        audit(
            conn, user, "purchase_create", description,
            f"{data['kind']} · R$ {data['total_value']:.2f}",
        )
        row = conn.execute(PURCHASE_SELECT + " WHERE p.id = ?", (new_id,)).fetchone()
    return _purchase_out(row)


@app.patch("/api/purchases/{purchase_id}")
def update_purchase(
    purchase_id: int,
    body: PurchasePatch,
    user: dict = Depends(current_user),
):
    payload = body.model_dump(exclude_unset=True)
    with db() as conn:
        current = conn.execute("SELECT * FROM purchases WHERE id = ?", (purchase_id,)).fetchone()
        if not current:
            raise HTTPException(status_code=404, detail="Compra não encontrada.")
        data = _normalize_purchase(payload, conn, partial=True)
        if "description" in data and not data["description"]:
            raise HTTPException(status_code=422, detail="Descreva o produto ou serviço comprado.")
        if "total_value" not in data and ("quantity" in data or "unit_value" in data):
            quantity = data.get("quantity", current["quantity"])
            unit_value = data.get("unit_value", current["unit_value"])
            data["total_value"] = round(float(quantity) * float(unit_value), 2)
        if "supplier_id" in data and data["supplier_id"] is None:
            data["supplier_name"] = _clean(payload.get("supplier_name"), 120) or current["supplier_name"]
        if not data:
            raise HTTPException(status_code=422, detail="Nenhuma alteração informada.")
        data["updated_at"] = utcnow()
        assignments = ", ".join(f"{key} = ?" for key in data)
        conn.execute(
            f"UPDATE purchases SET {assignments} WHERE id = ?",
            [*data.values(), purchase_id],
        )
        audit(
            conn, user, "purchase_update", data.get("description") or current["description"],
            f"Compra #{purchase_id} atualizada",
        )
        row = conn.execute(PURCHASE_SELECT + " WHERE p.id = ?", (purchase_id,)).fetchone()
    return _purchase_out(row)


@app.delete("/api/purchases/{purchase_id}")
def delete_purchase(purchase_id: int, user: dict = Depends(current_user)):
    with db() as conn:
        row = conn.execute("SELECT * FROM purchases WHERE id = ?", (purchase_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Compra não encontrada.")
        conn.execute("DELETE FROM purchases WHERE id = ?", (purchase_id,))
        audit(
            conn, user, "purchase_delete", row["description"],
            f"Compra #{purchase_id} removida do histórico",
        )
    return {"ok": True}


# ---------------------------------------------------------------------------
# Helpdesk — chamados de TI
# ---------------------------------------------------------------------------

def _ticket_code(conn: sqlite3.Connection) -> str:
    year = datetime.now(timezone.utc).year
    count = conn.execute(
        "SELECT COUNT(*) AS total FROM tickets WHERE code LIKE ?", (f"CH-{year}-%",)
    ).fetchone()["total"]
    return f"CH-{year}-{count + 1:05d}"


def _ticket_out(row) -> dict:
    return {
        "id": row["id"],
        "code": row["code"],
        "requester_name": row["requester_name"],
        "requester_email": row["requester_email"],
        "requester_phone": row["requester_phone"],
        "requester_sector": row["requester_sector"],
        "subject": row["subject"],
        "description": row["description"],
        "priority": row["priority"],
        "status": row["status"],
        "category": row["category"],
        "positioning": row["positioning"],
        "due_at": row["due_at"],
        "positioned_at": row["positioned_at"],
        "purchase_requested": bool(row["purchase_requested"]),
        "purchase_details": row["purchase_details"],
        "assigned_to": row["assigned_to"],
        "resolution": row["resolution"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "resolved_at": row["resolved_at"],
    }


def _pdf_datetime(value: str | None) -> str:
    """Converte ISO-8601 em data legível (dd/mm/aaaa, hh:mm) para o PDF."""
    if not value:
        return "-"
    try:
        moment = datetime.fromisoformat(value)
        if moment.tzinfo is not None:
            moment = moment.astimezone()
        return moment.strftime("%d/%m/%Y, %H:%M")
    except ValueError:
        return value


def _pdf_text(value) -> str:
    """Normaliza o texto para as fontes core do PDF (latin-1)."""
    if value is None:
        return ""
    text = str(value).replace("\r\n", "\n").replace("\r", "\n")
    try:
        text.encode("latin-1")
        return text
    except UnicodeEncodeError:
        # Substitui emojis/caracteres fora do latin-1 em vez de quebrar o PDF.
        return text.encode("latin-1", "replace").decode("latin-1")


def _generate_ticket_pdf(ticket: dict, company_name: str) -> bytes:
    """Comprovante de chamado em PDF com layout em blocos e status dinâmico."""
    from fpdf import FPDF

    BRAND = (225, 29, 46)
    INK = (23, 26, 32)
    MUTED = (108, 115, 127)
    LINE = (226, 229, 234)
    SOFT = (247, 248, 250)
    GOLD = (242, 196, 106)
    GREEN = (21, 128, 61)
    AMBER = (180, 83, 9)
    BLUE = (29, 78, 216)

    status_key = ticket.get("status") or "aberto"
    priority_key = ticket.get("priority") or "normal"
    positioning_key = ticket.get("positioning") or "aberto"

    status_label = TICKET_STATUS_LABELS.get(status_key, status_key.replace("_", " ").title())
    priority_label = TICKET_PRIORITY_LABELS.get(priority_key, priority_key.title())
    category_label = TICKET_CATEGORY_LABELS.get(
        ticket.get("category") or "", ticket.get("category") or "-"
    )
    positioning_label = TICKET_POSITIONING_LABELS.get(positioning_key, positioning_key)

    status_color = {
        "aberto": BLUE,
        "em_andamento": AMBER,
        "resolvido": GREEN,
        "fechado": MUTED,
    }.get(status_key, BLUE)
    priority_color = BRAND if priority_key == "urgente" else MUTED

    due_at = (ticket.get("due_at") or "").split("T")[0]
    if due_at:
        try:
            due_at = datetime.fromisoformat(due_at).strftime("%d/%m/%Y")
        except ValueError:
            pass
    else:
        due_at = "-"

    code = ticket.get("code") or "-"

    class TicketReceipt(FPDF):
        def header(self):
            self.set_fill_color(*INK)
            self.rect(0, 0, self.w, 36, style="F")
            self.set_fill_color(*BRAND)
            self.rect(0, 33.5, self.w, 2.5, style="F")

            left = self.l_margin
            right = self.w - self.r_margin

            self.set_text_color(255, 255, 255)
            self.set_font("Helvetica", "B", 17)
            self.set_xy(left, 10)
            self.cell(max(60, right - left - 62), 8, _pdf_text(company_name)[:56])

            self.set_text_color(198, 203, 213)
            self.set_font("Helvetica", "", 8)
            self.set_xy(left, 19.5)
            self.cell(0, 5, "Comprovante de abertura de chamado de TI")

            self.set_text_color(148, 154, 166)
            self.set_font("Helvetica", "", 7)
            self.set_xy(left, 25)
            self.cell(0, 4, "SENTINELA - Central de Rede e Ativos - InforSegNetwork")

            self.set_text_color(*GOLD)
            self.set_font("Helvetica", "", 6.5)
            self.set_xy(right - 62, 8.5)
            self.cell(62, 4, "CHAMADO", align="R")

            self.set_font("Helvetica", "B", 14)
            self.set_xy(right - 62, 12.5)
            self.cell(62, 7, _pdf_text(code), align="R")

            self.set_text_color(186, 192, 203)
            self.set_font("Helvetica", "", 7)
            self.set_xy(right - 62, 21)
            self.cell(62, 4, _pdf_text(_pdf_datetime(ticket.get("created_at"))), align="R")

            self.set_y(41)

        def footer(self):
            self.set_y(-17)
            self.set_draw_color(*LINE)
            self.set_line_width(0.3)
            self.line(self.l_margin, self.get_y(), self.w - self.r_margin, self.get_y())
            self.set_font("Helvetica", "", 7)
            self.set_text_color(*MUTED)
            self.set_xy(self.l_margin, -13)
            self.cell(
                0, 4,
                _pdf_text(f"Emitido em {_pdf_datetime(utcnow())} - {company_name}"),
                align="L",
            )
            self.set_xy(self.l_margin, -13)
            self.cell(0, 4, f"Página {self.page_no()}", align="R")
            self.set_font("Helvetica", "", 6.2)
            self.set_text_color(148, 154, 166)
            self.set_xy(self.l_margin, -9)
            self.cell(
                0, 4,
                _pdf_text(
                    "Desenvolvido por InforSegNetwork - CNPJ 27.065.914/0001-97 "
                    "- inforsegnetwork@gmail.com"
                ),
                align="C",
            )

    pdf = TicketReceipt(unit="mm", format="A4")
    pdf.set_margins(14, 14, 14)
    pdf.set_auto_page_break(auto=True, margin=22)
    pdf.set_title(_pdf_text(f"Chamado {code}"))
    pdf.set_author(_pdf_text(f"{company_name} - InforSegNetwork"))
    pdf.set_creator("SENTINELA - InforSegNetwork")
    pdf.set_subject("Comprovante de abertura de chamado de TI")
    pdf.add_page()

    content = pdf.w - pdf.l_margin - pdf.r_margin

    def ensure_space(needed: float) -> None:
        if pdf.get_y() + needed > pdf.h - 26:
            pdf.add_page()

    def section(title: str, right_text: str | None = None) -> None:
        ensure_space(14)
        pdf.ln(5)
        y = pdf.get_y()
        pdf.set_fill_color(*BRAND)
        pdf.rect(pdf.l_margin, y + 0.8, 1.8, 4.4, style="F")
        pdf.set_font("Helvetica", "B", 9.5)
        pdf.set_text_color(*INK)
        pdf.set_xy(pdf.l_margin + 4.5, y)
        pdf.cell(0, 6, _pdf_text(title))
        if right_text:
            pdf.set_font("Helvetica", "", 7.5)
            pdf.set_text_color(*MUTED)
            pdf.set_xy(pdf.l_margin, y)
            pdf.cell(content, 6, _pdf_text(right_text), align="R")
        pdf.set_y(y + 7)

    def field_label(text: str) -> None:
        pdf.set_font("Helvetica", "B", 6.8)
        pdf.set_text_color(*MUTED)
        pdf.cell(0, 4, _pdf_text(text).upper(), new_x="LMARGIN", new_y="NEXT")

    def paragraph(text, size: float = 9.3, color=INK, line_height: float = 4.7) -> None:
        pdf.set_font("Helvetica", "", size)
        pdf.set_text_color(*color)
        pdf.set_x(pdf.l_margin)
        pdf.multi_cell(
            content,
            line_height,
            _pdf_text(text) or "-",
            new_x="LMARGIN",
            new_y="NEXT",
        )

    # --- cartões de resumo -------------------------------------------------
    y = pdf.get_y()
    gap = 3.5
    box = (content - gap * 3) / 4
    kpis = [
        ("STATUS", status_label, status_color),
        ("PRIORIDADE", priority_label, priority_color),
        ("CATEGORIA", category_label, INK),
        ("PRAZO ESTIMADO", due_at, INK),
    ]
    for index, (title, value, color) in enumerate(kpis):
        x = pdf.l_margin + index * (box + gap)
        pdf.set_fill_color(*SOFT)
        pdf.rect(x, y, box, 16, style="F")
        pdf.set_fill_color(*color)
        pdf.rect(x, y, box, 1.6, style="F")

        pdf.set_font("Helvetica", "B", 6.3)
        pdf.set_text_color(*MUTED)
        pdf.set_xy(x + 3, y + 3.8)
        pdf.cell(box - 6, 3.2, title)

        pdf.set_font("Helvetica", "B", 9.4)
        pdf.set_text_color(*color)
        pdf.set_xy(x + 3, y + 7.8)
        pdf.cell(box - 6, 5, _pdf_text(value))
    pdf.set_y(y + 18)

    # --- solicitante -------------------------------------------------------
    section("Solicitante")
    pdf.set_font("Helvetica", "B", 11.5)
    pdf.set_text_color(*INK)
    pdf.multi_cell(
        content, 5.4, _pdf_text(ticket.get("requester_name")) or "-",
        new_x="LMARGIN", new_y="NEXT",
    )
    meta = "  ·  ".join(
        part for part in (
            _pdf_text(ticket.get("requester_sector")),
            _pdf_text(ticket.get("requester_email")),
            _pdf_text(ticket.get("requester_phone")),
        ) if part
    )
    if meta:
        pdf.set_font("Helvetica", "", 8.5)
        pdf.set_text_color(*MUTED)
        pdf.multi_cell(content, 4.6, meta, new_x="LMARGIN", new_y="NEXT")

    # --- chamado -----------------------------------------------------------
    section("Chamado")
    field_label("Assunto")
    pdf.set_font("Helvetica", "B", 10.5)
    pdf.set_text_color(*INK)
    pdf.multi_cell(
        content, 5, _pdf_text(ticket.get("subject")) or "-",
        new_x="LMARGIN", new_y="NEXT",
    )

    if ticket.get("description"):
        pdf.ln(1.5)
        field_label("Descrição")
        paragraph(ticket["description"])

    pdf.ln(3)
    pdf.set_font("Helvetica", "", 7.5)
    pdf.set_text_color(*MUTED)
    pdf.cell(content / 2, 4, _pdf_text(
        f"Aberto em {_pdf_datetime(ticket.get('created_at'))}"
    ))
    pdf.cell(content / 2, 4, _pdf_text(
        f"Atualizado em {_pdf_datetime(ticket.get('updated_at'))}"
    ), align="R")
    pdf.ln(5)

    # --- resolução ---------------------------------------------------------
    if status_key in ("resolvido", "fechado") and ticket.get("resolution"):
        ensure_space(20)
        pdf.ln(2)
        y = pdf.get_y()
        pdf.set_fill_color(*GREEN)
        pdf.rect(pdf.l_margin, y, 1.8, 6.5, style="F")
        pdf.set_xy(pdf.l_margin + 5, y)
        pdf.set_font("Helvetica", "B", 9)
        pdf.set_text_color(*GREEN)
        pdf.cell(0, 5, "Resolução aplicada")
        if ticket.get("resolved_at"):
            pdf.set_font("Helvetica", "", 7.5)
            pdf.set_text_color(*MUTED)
            pdf.set_xy(pdf.l_margin, y)
            pdf.cell(
                content, 5,
                _pdf_text(_pdf_datetime(ticket.get("resolved_at"))),
                align="R",
            )
        pdf.set_y(y + 6)
        paragraph(ticket["resolution"], 8.8, INK, 4.5)
        pdf.ln(2)

    # --- compra ------------------------------------------------------------
    if ticket.get("purchase_requested"):
        ensure_space(20)
        y = pdf.get_y()
        pdf.set_fill_color(*AMBER)
        pdf.rect(pdf.l_margin, y, 1.8, 6.5, style="F")
        pdf.set_xy(pdf.l_margin + 5, y)
        pdf.set_font("Helvetica", "B", 9)
        pdf.set_text_color(*AMBER)
        pdf.cell(0, 5, "Solicitação de compra de equipamento")
        pdf.set_y(y + 6)
        if ticket.get("purchase_details"):
            paragraph(ticket["purchase_details"], 8.8, INK, 4.5)
        pdf.ln(2)

    # --- acompanhamento ----------------------------------------------------
    tracking_note = positioning_label if positioning_key == "em_aquisicao" else None
    section("Acompanhamento", right_text=tracking_note)
    steps = ["Aberto", "Em andamento", "Resolvido", "Fechado"]
    keys = ["aberto", "em_andamento", "resolvido", "fechado"]
    current = keys.index(status_key) if status_key in keys else 0

    ensure_space(22)
    y = pdf.get_y() + 5
    left = pdf.l_margin + 14
    right = pdf.w - pdf.r_margin - 14
    step = (right - left) / (len(keys) - 1)

    pdf.set_draw_color(*LINE)
    pdf.set_line_width(0.9)
    pdf.line(left, y, right, y)

    for index, name in enumerate(steps):
        cx = left + index * step
        reached = index <= current
        pdf.set_line_width(0.5)
        pdf.set_fill_color(*(BRAND if reached else (255, 255, 255)))
        pdf.set_draw_color(*(BRAND if reached else (204, 209, 217)))
        pdf.ellipse(cx - 2.6, y - 2.6, 5.2, 5.2, style="DF")
        if index == current:
            pdf.set_fill_color(255, 255, 255)
            pdf.ellipse(cx - 0.9, y - 0.9, 1.8, 1.8, style="F")
        pdf.set_font("Helvetica", "B" if reached else "", 6.4)
        pdf.set_text_color(*(INK if reached else MUTED))
        pdf.set_xy(cx - 16, y + 4)
        pdf.cell(32, 3.6, name, align="C")
    pdf.set_y(y + 10)

    # --- como acompanhar ---------------------------------------------------
    ensure_space(26)
    y = pdf.get_y()
    height = 22
    pdf.set_fill_color(*SOFT)
    pdf.rect(pdf.l_margin, y, content, height, style="F")
    pdf.set_xy(pdf.l_margin + 5, y + 3.5)
    pdf.set_font("Helvetica", "B", 8.5)
    pdf.set_text_color(*INK)
    pdf.cell(0, 4, "Como acompanhar")
    pdf.set_xy(pdf.l_margin + 5, y + 8)
    pdf.set_font("Helvetica", "", 8)
    pdf.set_text_color(*MUTED)
    pdf.multi_cell(
        content - 10, 4.2,
        _pdf_text(
            f"Guarde este comprovante. Consulte o andamento em /chamado.html "
            f"informando o código {code} ou seu e-mail. A equipe de TI também "
            "entrará em contato pelos dados informados."
        ),
    )
    pdf.set_y(y + height + 2)

    return bytes(pdf.output())


def _store_ticket_pdf(ticket: dict) -> str | None:
    """Grava o comprovante em PDF e devolve a URL pública (ou None em falha)."""
    try:
        with db() as conn:
            settings = get_settings(conn)
        pdf_bytes = _generate_ticket_pdf(
            ticket, settings.get("company_name", "SuperMercado Dona Novinha")
        )
        ticket_dir = DATA_DIR / "tickets"
        ticket_dir.mkdir(parents=True, exist_ok=True)
        (ticket_dir / f"{ticket['code']}.pdf").write_bytes(pdf_bytes)
    except Exception:
        return None
    return f"/api/public/tickets/{ticket['code']}/pdf"


class TicketIn(BaseModel):
    requester_name: str = Field(min_length=2, max_length=120)
    requester_email: str | None = Field(default=None, max_length=160)
    requester_phone: str | None = Field(default=None, max_length=40)
    requester_sector: str | None = Field(default=None, max_length=80)
    subject: str = Field(min_length=3, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    priority: Literal["normal", "urgente"] = "normal"
    category: Literal["suporte", "solicitacao", "compra"] = "suporte"
    purchase_requested: bool = False
    purchase_details: str | None = Field(default=None, max_length=2000)


class TicketPatch(BaseModel):
    status: Literal["aberto", "em_andamento", "resolvido", "fechado"] | None = None
    priority: Literal["normal", "urgente"] | None = None
    category: Literal["suporte", "solicitacao", "compra"] | None = None
    positioning: Literal["aberto", "em_andamento", "em_aquisicao", "concluido"] | None = None
    assigned_to: int | None = None
    resolution: str | None = Field(default=None, max_length=4000)
    purchase_requested: bool | None = None
    purchase_details: str | None = Field(default=None, max_length=2000)


def _normalize_ticket(data: dict, partial: bool = False) -> dict:
    result: dict = {}
    if "requester_name" in data:
        value = (data["requester_name"] or "").strip()
        if value:
            result["requester_name"] = value
        elif not partial:
            raise HTTPException(status_code=422, detail="Informe o nome do solicitante.")
    for field in ("requester_email", "requester_phone", "requester_sector",
                  "subject", "description", "resolution", "purchase_details"):
        if field in data:
            value = data[field]
            if isinstance(value, str):
                value = value.strip() or None
            result[field] = value
    if "subject" in result and not result["subject"]:
        raise HTTPException(status_code=422, detail="Informe o assunto do chamado.")
    if "priority" in data and data["priority"] is not None:
        if data["priority"] not in TICKET_PRIORITIES:
            raise HTTPException(status_code=422, detail="Prioridade inválida.")
        result["priority"] = data["priority"]
    if "status" in data and data["status"] is not None:
        if data["status"] not in TICKET_STATUSES:
            raise HTTPException(status_code=422, detail="Status inválido.")
        result["status"] = data["status"]
    if "category" in data and data["category"] is not None:
        if data["category"] not in TICKET_CATEGORIES:
            raise HTTPException(status_code=422, detail="Categoria inválida.")
        result["category"] = data["category"]
    if "positioning" in data and data["positioning"] is not None:
        if data["positioning"] not in TICKET_POSITIONINGS:
            raise HTTPException(status_code=422, detail="Posicionamento inválido.")
        result["positioning"] = data["positioning"]
    if "purchase_requested" in data and data["purchase_requested"] is not None:
        result["purchase_requested"] = 1 if data["purchase_requested"] else 0
    return result


@app.get("/api/public/tickets")
def public_lookup_tickets(email: str = "", code: str = ""):
    email = (email or "").strip()
    code = (code or "").strip()
    if not email and not code:
        raise HTTPException(status_code=422, detail="Informe o e-mail ou o código do chamado.")
    clauses: list[str] = []
    params: list = []
    if code:
        clauses.append("code = ? COLLATE NOCASE")
        params.append(code)
    if email:
        clauses.append("requester_email = ? COLLATE NOCASE")
        params.append(email)
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    with db() as conn:
        rows = conn.execute(
            f"""SELECT code, requester_name, requester_sector, requester_email, requester_phone,
                       subject, description, priority, status, category, positioning, due_at,
                       positioned_at, purchase_requested, purchase_details, created_at,
                       updated_at, resolved_at, resolution
                FROM tickets {where}
                ORDER BY created_at DESC LIMIT 50""",
            params,
        ).fetchall()
    return {"items": [dict(row) for row in rows]}


@app.get("/api/public/tickets/{code}/pdf")
def public_ticket_pdf(code: str):
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM tickets WHERE code = ? COLLATE NOCASE", (code.strip(),)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Chamado não encontrado.")
        settings = get_settings(conn)
        ticket = _ticket_out(row)

    # O código vem do banco: evita qualquer caminho construído a partir da URL.
    safe_code = row["code"]
    ticket_dir = DATA_DIR / "tickets"
    path = ticket_dir / f"{safe_code}.pdf"

    try:
        pdf_bytes = _generate_ticket_pdf(
            ticket, settings.get("company_name", "SuperMercado Dona Novinha")
        )
    except ModuleNotFoundError:
        raise HTTPException(
            status_code=503,
            detail="Geração de PDF indisponível neste servidor. "
                   "Instale as dependências com: pip install -r requirements.txt",
        )
    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Não foi possível gerar o comprovante em PDF.",
        )

    ticket_dir.mkdir(parents=True, exist_ok=True)
    try:
        path.write_bytes(pdf_bytes)
    except OSError:
        pass
    return FileResponse(path, media_type="application/pdf", filename=f"{safe_code}.pdf")


@app.get("/api/public/sectors")
def public_sectors():
    with db() as conn:
        settings = get_settings(conn)
    try:
        sectors = json.loads(settings.get("sectors") or "[]")
    except json.JSONDecodeError:
        sectors = []
    return {"sectors": sectors, "company_name": settings.get("company_name", "SuperMercado Dona Novinha")}


@app.post("/api/public/tickets", status_code=201)
def create_public_ticket(body: TicketIn):
    data = _normalize_ticket(body.model_dump(exclude_unset=True))
    if not data.get("requester_name"):
        raise HTTPException(status_code=422, detail="Informe o nome do solicitante.")
    if not data.get("subject"):
        raise HTTPException(status_code=422, detail="Informe o assunto do chamado.")
    now = utcnow()
    due_at = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(timespec="seconds")
    with db() as conn:
        code = _ticket_code(conn)
        columns = ["code", "created_at", "updated_at", "due_at", *data.keys()]
        values = [code, now, now, due_at, *data.values()]
        placeholders = ", ".join("?" for _ in columns)
        cursor = conn.execute(
            f"INSERT INTO tickets ({', '.join(columns)}) VALUES ({placeholders})",
            values,
        )
        new_id = cursor.lastrowid
        audit(conn, None, "ticket_create", code,
              f"Chamado aberto por {data.get('requester_name')} ({data.get('priority', 'normal')})")
        row = conn.execute("SELECT * FROM tickets WHERE id = ?", (new_id,)).fetchone()
    ticket = _ticket_out(row)
    ticket["pdf_url"] = _store_ticket_pdf(ticket)
    return ticket


@app.post("/api/tickets", status_code=201)
def create_ticket(body: TicketIn, user: dict = Depends(current_user)):
    data = _normalize_ticket(body.model_dump(exclude_unset=True))
    if not data.get("requester_name"):
        raise HTTPException(status_code=422, detail="Informe o nome do solicitante.")
    if not data.get("subject"):
        raise HTTPException(status_code=422, detail="Informe o assunto do chamado.")
    now = utcnow()
    due_at = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(timespec="seconds")
    with db() as conn:
        code = _ticket_code(conn)
        columns = ["code", "created_at", "updated_at", "due_at", *data.keys()]
        values = [code, now, now, due_at, *data.values()]
        placeholders = ", ".join("?" for _ in columns)
        cursor = conn.execute(
            f"INSERT INTO tickets ({', '.join(columns)}) VALUES ({placeholders})",
            values,
        )
        new_id = cursor.lastrowid
        audit(conn, user, "ticket_create", code,
              f"Chamado aberto por {data.get('requester_name')} ({data.get('priority', 'normal')})")
        row = conn.execute("SELECT * FROM tickets WHERE id = ?", (new_id,)).fetchone()
    ticket = _ticket_out(row)
    ticket["pdf_url"] = _store_ticket_pdf(ticket)
    return ticket


@app.get("/api/tickets")
def list_tickets(
    q: str = "",
    status: str = "",
    priority: str = "",
    category: str = "",
    user: dict = Depends(current_user),
):
    clauses: list[str] = []
    params: list = []
    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append(
            "(t.code LIKE ? COLLATE NOCASE OR t.requester_name LIKE ? COLLATE NOCASE "
            "OR t.subject LIKE ? COLLATE NOCASE OR t.description LIKE ? COLLATE NOCASE "
            "OR t.requester_sector LIKE ? COLLATE NOCASE)"
        )
        params.extend([like] * 6)
    if status in TICKET_STATUSES:
        clauses.append("t.status = ?")
        params.append(status)
    if priority in TICKET_PRIORITIES:
        clauses.append("t.priority = ?")
        params.append(priority)
    if category in TICKET_CATEGORIES:
        clauses.append("t.category = ?")
        params.append(category)
    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    with db() as conn:
        rows = conn.execute(
            f"""SELECT t.*, u.name AS assigned_name
                FROM tickets t
                LEFT JOIN users u ON u.id = t.assigned_to
                {where}
                ORDER BY CASE t.priority WHEN 'urgente' THEN 0 ELSE 1 END,
                         CASE t.status WHEN 'aberto' THEN 0 WHEN 'em_andamento' THEN 1
                                      WHEN 'resolvido' THEN 2 ELSE 3 END,
                         t.created_at DESC""",
            params,
        ).fetchall()
        items = [_ticket_out(row) for row in rows]
        for item, row in zip(items, rows):
            item["assigned_name"] = row["assigned_name"]
        counts = {
            "total": len(items),
            "aberto": sum(1 for i in items if i["status"] == "aberto"),
            "em_andamento": sum(1 for i in items if i["status"] == "em_andamento"),
            "resolvido": sum(1 for i in items if i["status"] == "resolvido"),
            "fechado": sum(1 for i in items if i["status"] == "fechado"),
            "urgente": sum(1 for i in items if i["priority"] == "urgente"),
            "compra": sum(1 for i in items if i["purchase_requested"]),
        }
        users = conn.execute(
            "SELECT id, name, role FROM users WHERE active = 1 ORDER BY name COLLATE NOCASE"
        ).fetchall()
        return {
            "items": items,
            "counts": counts,
            "users": [{"id": r["id"], "name": r["name"], "role": r["role"]} for r in users],
        }


@app.get("/api/tickets/{ticket_id}")
def read_ticket(ticket_id: int, user: dict = Depends(current_user)):
    with db() as conn:
        row = conn.execute(
            """SELECT t.*, u.name AS assigned_name
               FROM tickets t LEFT JOIN users u ON u.id = t.assigned_to
               WHERE t.id = ?""",
            (ticket_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Chamado não encontrado.")
        item = _ticket_out(row)
        item["assigned_name"] = row["assigned_name"]
    return item


@app.patch("/api/tickets/{ticket_id}")
def update_ticket(ticket_id: int, body: TicketPatch, user: dict = Depends(current_user)):
    data = _normalize_ticket(body.model_dump(exclude_unset=True), partial=True)
    with db() as conn:
        current = conn.execute("SELECT * FROM tickets WHERE id = ?", (ticket_id,)).fetchone()
        if not current:
            raise HTTPException(status_code=404, detail="Chamado não encontrado.")
        if "assigned_to" in body.model_dump(exclude_unset=True):
            assigned = body.assigned_to
            if assigned is not None:
                exists = conn.execute("SELECT id FROM users WHERE id = ?", (assigned,)).fetchone()
                if not exists:
                    raise HTTPException(status_code=422, detail="Usuário responsável não encontrado.")
            data["assigned_to"] = assigned
        if data.get("status") in ("resolvido", "fechado"):
            data["resolved_at"] = utcnow()
        if "positioning" in data:
            data["positioned_at"] = utcnow()
        data["updated_at"] = utcnow()
        assignments = ", ".join(f"{key} = ?" for key in data)
        conn.execute(
            f"UPDATE tickets SET {assignments} WHERE id = ?",
            [*data.values(), ticket_id],
        )
        audit(conn, user, "ticket_update", current["code"],
              f"Status: {data.get('status', current['status'])}")
        row = conn.execute(
            """SELECT t.*, u.name AS assigned_name
               FROM tickets t LEFT JOIN users u ON u.id = t.assigned_to
               WHERE t.id = ?""",
            (ticket_id,),
        ).fetchone()
        item = _ticket_out(row)
        item["assigned_name"] = row["assigned_name"]
    return item


@app.delete("/api/tickets/{ticket_id}")
def delete_ticket(ticket_id: int, user: dict = Depends(require_admin)):
    with db() as conn:
        row = conn.execute("SELECT * FROM tickets WHERE id = ?", (ticket_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Chamado não encontrado.")
        conn.execute("DELETE FROM tickets WHERE id = ?", (ticket_id,))
        audit(conn, user, "ticket_delete", row["code"], "Chamado removido")
    return {"ok": True}


# ---------------------------------------------------------------------------
# Agenda de serviços planejados
# ---------------------------------------------------------------------------

AgendaKind = Literal["manutencao", "instalacao", "vistoria", "suporte", "entrega", "outro"]
AgendaStatus = Literal["planejado", "confirmado", "em_execucao", "concluido", "cancelado"]
AgendaPriority = Literal["normal", "urgente"]


class AgendaIn(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    kind: AgendaKind = "manutencao"
    status: AgendaStatus = "planejado"
    priority: AgendaPriority = "normal"
    scheduled_date: str = Field(min_length=10, max_length=10)
    start_time: str = Field(min_length=4, max_length=5)
    end_time: str | None = Field(default=None, max_length=5)
    sector: str | None = Field(default=None, max_length=80)
    location: str | None = Field(default=None, max_length=120)
    assigned_to: int | None = None
    requester_name: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=2000)


class AgendaPatch(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=160)
    kind: AgendaKind | None = None
    status: AgendaStatus | None = None
    priority: AgendaPriority | None = None
    scheduled_date: str | None = Field(default=None, min_length=10, max_length=10)
    start_time: str | None = Field(default=None, min_length=4, max_length=5)
    end_time: str | None = Field(default=None, max_length=5)
    sector: str | None = Field(default=None, max_length=80)
    location: str | None = Field(default=None, max_length=120)
    assigned_to: int | None = None
    requester_name: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=2000)


def _agenda_time(value: str, label: str) -> str:
    match = re.match(r"^(\d{1,2}):(\d{2})$", (value or "").strip())
    if not match:
        raise HTTPException(status_code=422, detail=f"{label} inválido. Use HH:MM.")
    hours, minutes = int(match.group(1)), int(match.group(2))
    if hours > 23 or minutes > 59:
        raise HTTPException(status_code=422, detail=f"{label} inválido. Use HH:MM.")
    return f"{hours:02d}:{minutes:02d}"


def _agenda_date(value: str) -> str:
    try:
        return date.fromisoformat((value or "").strip()).isoformat()
    except ValueError:
        raise HTTPException(status_code=422, detail="Data inválida. Use AAAA-MM-DD.")


def _normalize_agenda(data: dict, partial: bool = False) -> dict:
    result: dict = {}
    if "title" in data:
        value = (data["title"] or "").strip()
        if not value and not partial:
            raise HTTPException(status_code=422, detail="Informe o título do agendamento.")
        if value:
            result["title"] = value
    for field in ("sector", "location", "requester_name", "notes"):
        if field in data:
            value = data[field]
            if isinstance(value, str):
                value = value.strip() or None
            result[field] = value
    for field in ("kind", "status", "priority"):
        if data.get(field) is not None:
            allowed = {
                "kind": AGENDA_KINDS,
                "status": AGENDA_STATUSES,
                "priority": AGENDA_PRIORITIES,
            }[field]
            if data[field] not in allowed:
                raise HTTPException(status_code=422, detail=f"Valor inválido para {field}.")
            result[field] = data[field]
    if data.get("scheduled_date") is not None:
        result["scheduled_date"] = _agenda_date(data["scheduled_date"])
    if data.get("start_time") is not None:
        result["start_time"] = _agenda_time(data["start_time"], "Horário inicial")
    if "end_time" in data:
        if data["end_time"]:
            result["end_time"] = _agenda_time(data["end_time"], "Horário final")
        else:
            result["end_time"] = None
    start = result.get("start_time") or data.get("start_time")
    end = result.get("end_time") if "end_time" in result else data.get("end_time")
    if start and end and end <= start:
        raise HTTPException(status_code=422, detail="O horário final deve ser posterior ao inicial.")
    return result


def _agenda_out(row) -> dict:
    item = dict(row)
    item["assigned_name"] = row["assigned_name"] if "assigned_name" in row.keys() else None
    return item


@app.get("/api/agenda")
def list_agenda(
    day: str = "",
    status: str = "",
    kind: str = "",
    assigned_to: int | None = None,
    user: dict = Depends(current_user),
):
    selected = _agenda_date(day) if day else date.today().isoformat()
    clauses = ["a.scheduled_date = ?"]
    params: list = [selected]
    if status in AGENDA_STATUSES:
        clauses.append("a.status = ?")
        params.append(status)
    if kind in AGENDA_KINDS:
        clauses.append("a.kind = ?")
        params.append(kind)
    if assigned_to:
        clauses.append("a.assigned_to = ?")
        params.append(assigned_to)
    where = " AND ".join(clauses)

    selected_day = date.fromisoformat(selected)
    week_start = selected_day - timedelta(days=selected_day.weekday())
    week_end = week_start + timedelta(days=6)

    with db() as conn:
        rows = conn.execute(
            f"""SELECT a.*, u.name AS assigned_name
                FROM agenda a
                LEFT JOIN users u ON u.id = a.assigned_to
                WHERE {where}
                ORDER BY a.start_time, CASE a.priority WHEN 'urgente' THEN 0 ELSE 1 END,
                         a.title COLLATE NOCASE""",
            params,
        ).fetchall()
        items = [_agenda_out(row) for row in rows]
        counts = {
            "total": len(items),
            "planejado": sum(1 for i in items if i["status"] == "planejado"),
            "confirmado": sum(1 for i in items if i["status"] == "confirmado"),
            "em_execucao": sum(1 for i in items if i["status"] == "em_execucao"),
            "concluido": sum(1 for i in items if i["status"] == "concluido"),
            "cancelado": sum(1 for i in items if i["status"] == "cancelado"),
            "urgente": sum(1 for i in items if i["priority"] == "urgente"),
        }
        week_rows = conn.execute(
            """SELECT scheduled_date, COUNT(*) AS total
               FROM agenda
               WHERE scheduled_date BETWEEN ? AND ?
               GROUP BY scheduled_date""",
            (week_start.isoformat(), week_end.isoformat()),
        ).fetchall()
        day_counts = {row["scheduled_date"]: row["total"] for row in week_rows}
        users = conn.execute(
            "SELECT id, name, role FROM users WHERE active = 1 ORDER BY name COLLATE NOCASE"
        ).fetchall()
    return {
        "items": items,
        "counts": counts,
        "date": selected,
        "week_start": week_start.isoformat(),
        "day_counts": day_counts,
        "users": [{"id": r["id"], "name": r["name"], "role": r["role"]} for r in users],
    }


@app.post("/api/agenda", status_code=201)
def create_agenda(body: AgendaIn, user: dict = Depends(current_user)):
    data = _normalize_agenda(body.model_dump(exclude_unset=True))
    if not data.get("title"):
        raise HTTPException(status_code=422, detail="Informe o título do agendamento.")
    if not data.get("scheduled_date") or not data.get("start_time"):
        raise HTTPException(status_code=422, detail="Informe a data e o horário do agendamento.")
    now = utcnow()
    with db() as conn:
        if body.assigned_to is not None:
            exists = conn.execute("SELECT id FROM users WHERE id = ?", (body.assigned_to,)).fetchone()
            if not exists:
                raise HTTPException(status_code=422, detail="Responsável não encontrado.")
            data["assigned_to"] = body.assigned_to
        data.setdefault("kind", "manutencao")
        data.setdefault("status", "planejado")
        data.setdefault("priority", "normal")
        columns = ["created_at", "updated_at", *data.keys()]
        values = [now, now, *data.values()]
        placeholders = ", ".join("?" for _ in columns)
        cursor = conn.execute(
            f"INSERT INTO agenda ({', '.join(columns)}) VALUES ({placeholders})",
            values,
        )
        new_id = cursor.lastrowid
        audit(conn, user, "agenda_create", data["title"],
              f"{data['scheduled_date']} {data['start_time']} · {AGENDA_KIND_LABELS.get(data['kind'], data['kind'])}")
        row = conn.execute(
            """SELECT a.*, u.name AS assigned_name FROM agenda a
               LEFT JOIN users u ON u.id = a.assigned_to WHERE a.id = ?""",
            (new_id,),
        ).fetchone()
    return _agenda_out(row)


@app.patch("/api/agenda/{item_id}")
def update_agenda(item_id: int, body: AgendaPatch, user: dict = Depends(current_user)):
    data = _normalize_agenda(body.model_dump(exclude_unset=True), partial=True)
    with db() as conn:
        current = conn.execute("SELECT * FROM agenda WHERE id = ?", (item_id,)).fetchone()
        if not current:
            raise HTTPException(status_code=404, detail="Agendamento não encontrado.")
        if "assigned_to" in body.model_dump(exclude_unset=True):
            assigned = body.assigned_to
            if assigned is not None:
                exists = conn.execute("SELECT id FROM users WHERE id = ?", (assigned,)).fetchone()
                if not exists:
                    raise HTTPException(status_code=422, detail="Responsável não encontrado.")
            data["assigned_to"] = assigned
        # Revalida a janela quando só um dos horários foi alterado.
        start = data.get("start_time", current["start_time"])
        end = data.get("end_time", current["end_time"]) if "end_time" in data else current["end_time"]
        if start and end and end <= start:
            raise HTTPException(status_code=422, detail="O horário final deve ser posterior ao inicial.")
        if not data:
            raise HTTPException(status_code=422, detail="Nenhuma alteração informada.")
        data["updated_at"] = utcnow()
        assignments = ", ".join(f"{key} = ?" for key in data)
        conn.execute(
            f"UPDATE agenda SET {assignments} WHERE id = ?",
            [*data.values(), item_id],
        )
        audit(conn, user, "agenda_update", current["title"],
              f"Status: {data.get('status', current['status'])}")
        row = conn.execute(
            """SELECT a.*, u.name AS assigned_name FROM agenda a
               LEFT JOIN users u ON u.id = a.assigned_to WHERE a.id = ?""",
            (item_id,),
        ).fetchone()
    return _agenda_out(row)


@app.delete("/api/agenda/{item_id}")
def delete_agenda(item_id: int, user: dict = Depends(require_admin)):
    with db() as conn:
        row = conn.execute("SELECT * FROM agenda WHERE id = ?", (item_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Agendamento não encontrado.")
        conn.execute("DELETE FROM agenda WHERE id = ?", (item_id,))
        audit(conn, user, "agenda_delete", row["title"], "Agendamento removido")
    return {"ok": True}



# ---------------------------------------------------------------------------
# Comentários / interações de chamados
# ---------------------------------------------------------------------------

def _save_attachment(data_b64: str | None) -> str | None:
    if not data_b64:
        return None
    import base64
    import re
    match = re.match(r"^data:image/[a-zA-Z]+;base64,(.+)$", data_b64.strip())
    payload = match.group(1) if match else data_b64.strip()
    try:
        raw = base64.b64decode(payload, validate=True)
    except Exception:
        return None
    if len(raw) > 5 * 1024 * 1024:
        return None
    attach_dir = DATA_DIR / "ticket_attachments"
    attach_dir.mkdir(parents=True, exist_ok=True)
    name = f"{uuid.uuid4().hex}.png"
    (attach_dir / name).write_bytes(raw)
    return f"/api/public/tickets/attachments/{name}"


@app.get("/api/public/tickets/{code}/comments")
def public_list_comments(code: str):
    with db() as conn:
        ticket = conn.execute("SELECT id FROM tickets WHERE code = ? COLLATE NOCASE", (code,)).fetchone()
        if not ticket:
            raise HTTPException(status_code=404, detail="Chamado não encontrado.")
        rows = conn.execute(
            "SELECT author_type, author_name, message, attachment, created_at FROM ticket_comments "
            "WHERE ticket_id = ? ORDER BY created_at ASC",
            (ticket["id"],),
        ).fetchall()
    return {"items": [dict(r) for r in rows]}


class PublicCommentIn(BaseModel):
    author_name: str | None = None
    author_email: str | None = None
    message: str | None = None
    image_base64: str | None = None


@app.post("/api/public/tickets/{code}/comments", status_code=201)
def public_add_comment(code: str, body: PublicCommentIn):
    with db() as conn:
        ticket = conn.execute("SELECT id FROM tickets WHERE code = ? COLLATE NOCASE", (code,)).fetchone()
        if not ticket:
            raise HTTPException(status_code=404, detail="Chamado não encontrado.")
        message = (body.message or "").strip() or None
        attachment = _save_attachment(body.image_base64)
        if not message and not attachment:
            raise HTTPException(status_code=422, detail="Informe uma mensagem ou uma imagem.")
        now = utcnow()
        conn.execute(
            "INSERT INTO ticket_comments (ticket_id, author_type, author_name, author_email, message, attachment, created_at) "
            "VALUES (?, 'requester', ?, ?, ?, ?, ?)",
            (ticket["id"], body.author_name, body.author_email, message, attachment, now),
        )
        conn.execute("UPDATE tickets SET updated_at = ? WHERE id = ?", (now, ticket["id"]))
        audit(conn, None, "ticket_update", code, "Comentário do solicitante")
    return {"ok": True}


@app.get("/api/tickets/{ticket_id}/comments")
def list_ticket_comments(ticket_id: int, user: dict = Depends(current_user)):
    with db() as conn:
        ticket = conn.execute("SELECT id FROM tickets WHERE id = ?", (ticket_id,)).fetchone()
        if not ticket:
            raise HTTPException(status_code=404, detail="Chamado não encontrado.")
        rows = conn.execute(
            "SELECT author_type, author_name, author_email, message, attachment, created_at FROM ticket_comments "
            "WHERE ticket_id = ? ORDER BY created_at ASC",
            (ticket_id,),
        ).fetchall()
    return {"items": [dict(r) for r in rows]}


class CommentIn(BaseModel):
    message: str | None = None
    image_base64: str | None = None
    author_name: str | None = None


@app.post("/api/tickets/{ticket_id}/comments", status_code=201)
def add_ticket_comment(ticket_id: int, body: CommentIn, user: dict = Depends(current_user)):
    with db() as conn:
        ticket = conn.execute("SELECT code FROM tickets WHERE id = ?", (ticket_id,)).fetchone()
        if not ticket:
            raise HTTPException(status_code=404, detail="Chamado não encontrado.")
        message = (body.message or "").strip() or None
        attachment = _save_attachment(body.image_base64)
        if not message and not attachment:
            raise HTTPException(status_code=422, detail="Informe uma mensagem ou uma imagem.")
        now = utcnow()
        conn.execute(
            "INSERT INTO ticket_comments (ticket_id, author_type, author_name, author_email, message, attachment, created_at) "
            "VALUES (?, 'support', ?, ?, ?, ?, ?)",
            (ticket_id, body.author_name or user.get("name"), user.get("username"), message, attachment, now),
        )
        conn.execute("UPDATE tickets SET updated_at = ? WHERE id = ?", (now, ticket_id))
        audit(conn, user, "ticket_update", ticket["code"], "Comentário do suporte")
    return {"ok": True}


@app.get("/api/public/tickets/attachments/{filename}")
def ticket_attachment(filename: str):
    attach_dir = DATA_DIR / "ticket_attachments"
    path = attach_dir / filename
    if not path.exists() or not path.is_file():
        raise HTTPException(status_code=404, detail="Anexo não encontrado.")
    return FileResponse(path)


# ---------------------------------------------------------------------------
# Usuários
# ---------------------------------------------------------------------------

class UserIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    username: str = Field(min_length=3, max_length=32)
    password: str = Field(min_length=6, max_length=256)
    role: Literal["admin", "user"] = "user"


class UserPatch(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    role: Literal["admin", "user"] | None = None
    active: bool | None = None
    password: str | None = Field(default=None, max_length=256)


def _validate_username(value: str) -> str:
    username = value.strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,31}", username):
        raise HTTPException(
            status_code=422,
            detail="Usuário deve ter 3–32 caracteres: letras, números, ponto, hífen ou _.",
        )
    return username


def _other_admins(conn, exclude_id: int) -> int:
    return conn.execute(
        "SELECT COUNT(*) AS total FROM users WHERE role = 'admin' AND active = 1 AND id != ?",
        (exclude_id,),
    ).fetchone()["total"]


@app.get("/api/users")
def list_users(user: dict = Depends(require_admin)):
    with db() as conn:
        rows = conn.execute(
            "SELECT id, name, username, role, active, created_at, last_login "
            "FROM users ORDER BY role, name COLLATE NOCASE"
        ).fetchall()
    return {"items": [dict(row) for row in rows]}


@app.post("/api/users", status_code=201)
def create_user(body: UserIn, user: dict = Depends(require_admin)):
    username = _validate_username(body.username)
    name = body.name.strip()
    if len(body.password) < 6:
        raise HTTPException(status_code=422, detail="A senha deve ter ao menos 6 caracteres.")
    with db() as conn:
        exists = conn.execute(
            "SELECT id FROM users WHERE username = ? COLLATE NOCASE", (username,)
        ).fetchone()
        if exists:
            raise HTTPException(status_code=409, detail="Este nome de usuário já existe.")
        cursor = conn.execute(
            "INSERT INTO users (name, username, password_hash, role, active, created_at) "
            "VALUES (?, ?, ?, ?, 1, ?)",
            (name, username, hash_password(body.password), body.role, utcnow()),
        )
        audit(conn, user, "user_create", username, f"Perfil: {body.role}")
        row = conn.execute(
            "SELECT id, name, username, role, active, created_at, last_login "
            "FROM users WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()
    return dict(row)


@app.patch("/api/users/{user_id}")
def update_user(user_id: int, body: UserPatch, user: dict = Depends(require_admin)):
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Usuário não encontrado.")
        if row["role"] == "admin" and (
            body.role == "user" or body.active is False
        ) and _other_admins(conn, user_id) == 0:
            raise HTTPException(
                status_code=400,
                detail="O sistema precisa de pelo menos um administrador ativo.",
            )
        fields: dict = {}
        if body.name is not None:
            fields["name"] = body.name.strip()
        if body.role is not None:
            fields["role"] = body.role
        if body.active is not None:
            if user_id == user["id"] and not body.active:
                raise HTTPException(status_code=400, detail="Você não pode desativar a própria conta.")
            fields["active"] = 1 if body.active else 0
        if body.password:
            if len(body.password) < 6:
                raise HTTPException(status_code=422, detail="A senha deve ter ao menos 6 caracteres.")
            fields["password_hash"] = hash_password(body.password)
        if fields:
            assignments = ", ".join(f"{key} = ?" for key in fields)
            conn.execute(
                f"UPDATE users SET {assignments} WHERE id = ?",
                list(fields.values()) + [user_id],
            )
            audit(
                conn, user, "user_update", row["username"],
                "Alteração de " + ", ".join(fields.keys()),
            )
        updated = conn.execute(
            "SELECT id, name, username, role, active, created_at, last_login "
            "FROM users WHERE id = ?", (user_id,)
        ).fetchone()
    return dict(updated)


@app.delete("/api/users/{user_id}")
def delete_user(user_id: int, user: dict = Depends(require_admin)):
    if user_id == user["id"]:
        raise HTTPException(status_code=400, detail="Você não pode excluir a própria conta.")
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Usuário não encontrado.")
        if row["role"] == "admin" and _other_admins(conn, user_id) == 0:
            raise HTTPException(
                status_code=400,
                detail="Não é possível excluir o último administrador.",
            )
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        audit(conn, user, "user_delete", row["username"], "Usuário excluído")
    return {"ok": True}


# ---------------------------------------------------------------------------
# Configurações, metadados e auditoria
# ---------------------------------------------------------------------------

class SettingsIn(BaseModel):
    company_name: str | None = None
    unit_name: str | None = None
    default_cidr: str | None = None
    gateway: str | None = None
    auto_scan_minutes: int | None = None
    sectors: list[str] | None = None
    product_types: list[str] | None = None


@app.get("/api/settings")
def read_settings(user: dict = Depends(current_user)):
    with db() as conn:
        settings = get_settings(conn)
    try:
        sectors = json.loads(settings.get("sectors") or "[]")
    except json.JSONDecodeError:
        sectors = []
    try:
        product_types = json.loads(settings.get("product_types") or "[]")
    except json.JSONDecodeError:
        product_types = []
    return {
        "company_name": settings.get("company_name", ""),
        "unit_name": settings.get("unit_name", ""),
        "default_cidr": settings.get("default_cidr", ""),
        "gateway": settings.get("gateway", ""),
        "auto_scan_minutes": int(settings.get("auto_scan_minutes") or 0),
        "sectors": sectors,
        "product_types": product_types,
    }


@app.put("/api/settings")
def update_settings(body: SettingsIn, user: dict = Depends(require_admin)):
    updates: dict[str, str] = {}
    if body.company_name is not None:
        updates["company_name"] = body.company_name.strip()[:120] or "SuperMercado Dona Novinha"
    if body.unit_name is not None:
        updates["unit_name"] = body.unit_name.strip()[:120]
    if body.default_cidr is not None:
        cidr = body.default_cidr.strip()
        try:
            network = ipaddress.ip_network(cidr, strict=False)
            if network.version != 4:
                raise ValueError
        except ValueError:
            raise HTTPException(status_code=422, detail="Range padrão inválido (ex.: 192.168.0.0/24).")
        if network.num_addresses > 1024:
            raise HTTPException(status_code=422, detail="O range deve ter no máximo 1.024 endereços.")
        updates["default_cidr"] = str(network)
    if body.gateway is not None:
        updates["gateway"] = _valid_ip(body.gateway) or ""
    if body.auto_scan_minutes is not None:
        if not 0 <= body.auto_scan_minutes <= 1440:
            raise HTTPException(status_code=422, detail="Intervalo deve estar entre 0 e 1440 minutos.")
        updates["auto_scan_minutes"] = str(body.auto_scan_minutes)
    if body.sectors is not None:
        cleaned: list[str] = []
        for sector in body.sectors:
            value = sector.strip()[:80]
            if value and value not in cleaned:
                cleaned.append(value)
        updates["sectors"] = json.dumps(cleaned, ensure_ascii=False)
    if body.product_types is not None:
        updates["product_types"] = json.dumps(
            _clean_list(body.product_types, 60, 40), ensure_ascii=False
        )

    with db() as conn:
        for key, value in updates.items():
            set_setting(conn, key, value)
        audit(
            conn, user, "settings_update", "configurações",
            "Chaves: " + ", ".join(updates.keys()),
        )
        settings = get_settings(conn)
    return {
        "ok": True,
        "settings": {
            "company_name": settings.get("company_name"),
            "unit_name": settings.get("unit_name"),
            "default_cidr": settings.get("default_cidr"),
            "gateway": settings.get("gateway"),
            "auto_scan_minutes": int(settings.get("auto_scan_minutes") or 0),
            "sectors": json.loads(settings.get("sectors") or "[]"),
            "product_types": json.loads(settings.get("product_types") or "[]"),
        },
    }


# ---------------------------------------------------------------------------
# Backup do sistema (exportar / importar)
# ---------------------------------------------------------------------------

@app.get("/api/backup/export")
def export_backup(user: dict = Depends(require_admin)):
    """Gera e devolve um ZIP com o banco e os anexos dos chamados."""
    try:
        payload = create_backup(VERSION)
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Não foi possível gerar o backup: {exc}",
        )
    filename = backup_filename()
    with db() as conn:
        audit(
            conn, user, "backup_export", "backup",
            f"{len(payload)} bytes · {filename}",
        )
    return Response(
        content=payload,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Content-Length": str(len(payload)),
            "Cache-Control": "no-store",
        },
    )


@app.post("/api/backup/import")
async def import_backup(request: Request, user: dict = Depends(require_admin)):
    """Substitui os dados atuais pelo conteúdo de um backup validado."""
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail="O arquivo excede o limite de 200 MB.",
        )
    payload = await request.body()
    if not payload:
        raise HTTPException(status_code=422, detail="Selecione um arquivo de backup.")
    try:
        result = await run_in_threadpool(restore_backup, payload)
    except BackupError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    with db() as conn:
        audit(
            conn,
            {"id": None, "username": user.get("username", "sistema")},
            "backup_import",
            "backup",
            f"{result['counts']['assets']} ativos · {result['counts']['tickets']} chamados"
            + (f" · cópia de segurança: {result['safety_backup']}" if result["safety_backup"] else ""),
        )
    return {"ok": True, **result}


@app.get("/api/meta")
def meta(user: dict = Depends(current_user)):
    with db() as conn:
        settings = get_settings(conn)
        rows = conn.execute(
            "SELECT DISTINCT sector FROM assets WHERE sector IS NOT NULL AND sector <> '' "
            "ORDER BY sector COLLATE NOCASE"
        ).fetchall()
    try:
        configured = json.loads(settings.get("sectors") or "[]")
    except json.JSONDecodeError:
        configured = []
    try:
        product_types = json.loads(settings.get("product_types") or "[]")
    except json.JSONDecodeError:
        product_types = []
    sectors = list(dict.fromkeys(configured + [row["sector"] for row in rows]))
    return {
        "device_types": DEVICE_TYPES,
        "device_labels": DEVICE_LABELS,
        "statuses": STATUSES,
        "status_labels": STATUS_LABELS,
        "sectors": sectors,
        "product_types": product_types,
        "supplier_statuses": SUPPLIER_STATUSES,
        "supplier_status_labels": SUPPLIER_STATUS_LABELS,
        "purchase_kinds": PURCHASE_KINDS,
        "purchase_kind_labels": PURCHASE_KIND_LABELS,
        "purchase_statuses": PURCHASE_STATUSES,
        "purchase_status_labels": PURCHASE_STATUS_LABELS,
        "invoice_types": INVOICE_TYPES,
        "invoice_type_labels": INVOICE_TYPE_LABELS,
        "ping_targets": PING_TARGETS,
        "ticket_priorities": TICKET_PRIORITIES,
        "ticket_priority_labels": TICKET_PRIORITY_LABELS,
        "ticket_statuses": TICKET_STATUSES,
        "ticket_status_labels": TICKET_STATUS_LABELS,
        "ticket_categories": TICKET_CATEGORIES,
        "ticket_category_labels": TICKET_CATEGORY_LABELS,
        "ticket_positionings": TICKET_POSITIONINGS,
        "ticket_positioning_labels": TICKET_POSITIONING_LABELS,
        "agenda_kinds": AGENDA_KINDS,
        "agenda_kind_labels": AGENDA_KIND_LABELS,
        "agenda_statuses": AGENDA_STATUSES,
        "agenda_status_labels": AGENDA_STATUS_LABELS,
        "agenda_priorities": AGENDA_PRIORITIES,
        "agenda_priority_labels": AGENDA_PRIORITY_LABELS,
    }


@app.get("/api/audit")
def read_audit(limit: int = 120, user: dict = Depends(require_admin)):
    limit = max(1, min(limit, 500))
    with db() as conn:
        rows = conn.execute(
            "SELECT id, username, action, target, details, created_at FROM audit "
            "ORDER BY created_at DESC LIMIT ?", (limit,)
        ).fetchall()
    return {"items": [dict(row) for row in rows]}


# ---------------------------------------------------------------------------
# Ferramentas de diagnóstico
# ---------------------------------------------------------------------------

class PingIn(BaseModel):
    host: str = Field(default="1.1.1.1", max_length=253)


class SpeedTestIn(BaseModel):
    include_upload: bool = True


@app.post("/api/tools/ping")
def tools_ping(body: PingIn, user: dict = Depends(current_user)):
    try:
        result = ping_host(body.host)
    except ToolError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message)
    with db() as conn:
        audit(
            conn, user, "tool_ping", result["host"],
            f"{result['received']}/{result['sent']} pacotes; média "
            f"{result['avg_ms'] if result['avg_ms'] is not None else '—'} ms",
        )
    return result


@app.post("/api/tools/speedtest")
def tools_speedtest(body: SpeedTestIn | None = None, user: dict = Depends(current_user)):
    include_upload = True if body is None else body.include_upload
    try:
        result = run_speedtest(include_upload=include_upload)
    except ToolError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message)
    upload = (
        f"{result['upload_mbps']} Mbps" if result["upload_mbps"] is not None else "não medido"
    )
    with db() as conn:
        audit(
            conn, user, "tool_speedtest", result["server"],
            f"Download {result['download_mbps']} Mbps; upload {upload}",
        )
    return result


@app.get("/api/health")
def health():
    return {"status": "ok", "version": VERSION, "time": utcnow()}


# ---------------------------------------------------------------------------
# Arquivos estáticos (interface)
# ---------------------------------------------------------------------------

@app.get("/")
def index():
    return FileResponse(WEB_DIR / "index.html")


@app.get("/favicon.ico")
def favicon():
    return FileResponse(WEB_DIR / "assets" / "logo.svg", media_type="image/svg+xml")


@app.get("/chamado.html")
def chamado_page():
    return FileResponse(WEB_DIR / "chamado.html")


app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")


@app.exception_handler(404)
async def not_found(request: Request, exc):
    if request.url.path.startswith("/api/"):
        return JSONResponse(status_code=404, content={"detail": "Recurso não encontrado."})
    return FileResponse(WEB_DIR / "index.html")
