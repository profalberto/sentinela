"""Senhas, sessões assinadas e limitação de tentativas de login."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import threading
import time
from pathlib import Path

from .database import DATA_DIR

COOKIE_NAME = "sentinela_session"
SESSION_TTL = 12 * 60 * 60  # 12 horas
PBKDF2_ITERATIONS = 260_000

_SECRET_LOCK = threading.Lock()
_SECRET: bytes | None = None


def _b64encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64decode(text: str) -> bytes:
    padding = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(text + padding)


def _secret() -> bytes:
    """Chave HMAC persistida em data/secret.key (gerada no primeiro uso)."""
    global _SECRET
    if _SECRET is not None:
        return _SECRET
    with _SECRET_LOCK:
        if _SECRET is not None:
            return _SECRET
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        path = Path(DATA_DIR) / "secret.key"
        if path.exists():
            key = path.read_bytes().strip()
            if len(key) >= 32:
                _SECRET = key
                return key
        key = secrets.token_bytes(48).hex().encode("ascii")
        path.write_bytes(key)
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass
        _SECRET = key
        return key


# ---------------------------------------------------------------------------
# Senhas
# ---------------------------------------------------------------------------

def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${_b64encode(salt)}${_b64encode(digest)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algorithm, iterations, salt_b64, digest_b64 = stored.split("$", 3)
        if algorithm != "pbkdf2_sha256":
            return False
        salt = _b64decode(salt_b64)
        expected = _b64decode(digest_b64)
        candidate = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), salt, int(iterations)
        )
        return hmac.compare_digest(candidate, expected)
    except (ValueError, TypeError):
        return False


# ---------------------------------------------------------------------------
# Tokens de sessão (HMAC-SHA256, sem dependências externas)
# ---------------------------------------------------------------------------

def create_token(user_id: int, role: str, ttl: int = SESSION_TTL) -> str:
    now = int(time.time())
    payload = {
        "sub": user_id,
        "role": role,
        "iat": now,
        "exp": now + ttl,
        "jti": secrets.token_hex(8),
    }
    body = _b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signature = hmac.new(_secret(), body.encode("ascii"), hashlib.sha256).digest()
    return f"{body}.{_b64encode(signature)}"


def verify_token(token: str) -> dict | None:
    try:
        body, signature = token.split(".", 1)
        expected = hmac.new(_secret(), body.encode("ascii"), hashlib.sha256).digest()
        if not hmac.compare_digest(expected, _b64decode(signature)):
            return None
        payload = json.loads(_b64decode(body))
        if int(payload.get("exp", 0)) < time.time():
            return None
        if not isinstance(payload.get("sub"), int):
            return None
        return payload
    except (ValueError, TypeError, json.JSONDecodeError):
        return None


# ---------------------------------------------------------------------------
# Limitação de tentativas de login (memória do processo)
# ---------------------------------------------------------------------------

_ATTEMPTS: dict[str, list[float]] = {}
_ATTEMPTS_LOCK = threading.Lock()
WINDOW = 10 * 60
MAX_ATTEMPTS = 10


def login_allowed(key: str) -> bool:
    now = time.time()
    with _ATTEMPTS_LOCK:
        attempts = [t for t in _ATTEMPTS.get(key, []) if now - t < WINDOW]
        _ATTEMPTS[key] = attempts
        return len(attempts) < MAX_ATTEMPTS


def register_failure(key: str) -> None:
    with _ATTEMPTS_LOCK:
        _ATTEMPTS.setdefault(key, []).append(time.time())


def clear_failures(key: str) -> None:
    with _ATTEMPTS_LOCK:
        _ATTEMPTS.pop(key, None)
