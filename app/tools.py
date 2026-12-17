"""Ferramentas de diagnóstico de rede: ping ICMP e teste de velocidade.

O teste de velocidade usa os endpoints públicos da Cloudflare, pois mede a
conexão de internet do servidor. Nenhum dado da loja é enviado: apenas um
payload aleatório de teste é transferido.
"""

from __future__ import annotations

import ipaddress
import os
import re
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request

PING_TARGETS = [
    {"value": "1.1.1.1", "label": "Cloudflare DNS"},
    {"value": "8.8.8.8", "label": "Google DNS"},
    {"value": "google.com", "label": "Google"},
]

SPEED_PROVIDER = "Cloudflare"
SPEED_DOWNLOAD_URL = "https://speed.cloudflare.com/__down?bytes=20000000"
SPEED_UPLOAD_URL = "https://speed.cloudflare.com/__up"
SPEED_UPLOAD_BYTES = 8_000_000
SPEED_MAX_SECONDS = 9.0

_HOST_RE = re.compile(
    r"^(?=.{1,253}$)"
    r"(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*"
    r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$"
)

_speed_lock = threading.Lock()


class ToolError(Exception):
    """Erro controlado de uma ferramenta de diagnóstico."""

    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.message = message
        self.status = status


def _creation_flags() -> int:
    if os.name == "nt":
        return getattr(subprocess, "CREATE_NO_WINDOW", 0)
    return 0


def normalize_host(host: str | None) -> str:
    value = (host or "").strip()
    if not value:
        value = "1.1.1.1"
    if len(value) > 253 or any(ch.isspace() for ch in value):
        raise ToolError("Host inválido. Informe um IP ou domínio sem protocolo.", 422)
    try:
        parsed = ipaddress.ip_address(value)
        return str(parsed)
    except ValueError:
        pass
    if not _HOST_RE.fullmatch(value):
        raise ToolError("Host inválido. Informe um IP ou domínio sem protocolo.", 422)
    return value.lower()


def resolve_host(host: str) -> str | None:
    try:
        infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except (socket.gaierror, OSError):
        return None
    for family, _, _, _, sockaddr in infos:
        if family == socket.AF_INET:
            return sockaddr[0]
    return infos[0][4][0] if infos else None


def _ping_command(host: str, count: int) -> list[str]:
    if os.name == "nt":
        return ["ping", "-n", str(count), "-w", "1500", host]
    return ["ping", "-c", str(count), "-W", "2", host]


def ping_host(host: str | None, count: int = 4) -> dict:
    target = normalize_host(host)
    count = max(1, min(int(count), 8))
    try:
        process = subprocess.run(
            _ping_command(target, count),
            capture_output=True,
            text=True,
            errors="ignore",
            timeout=count * 2 + 8,
            creationflags=_creation_flags(),
        )
    except FileNotFoundError:
        raise ToolError("O utilitário ping não está disponível no servidor.", 503)
    except subprocess.TimeoutExpired:
        raise ToolError("O ping excedeu o tempo limite.", 504)

    output = f"{process.stdout or ''}\n{process.stderr or ''}"

    times: list[float] = []
    for match in re.finditer(r"(?:time|tempo|tiempo)[=<]\s*(\d+(?:[.,]\d+)?)\s*ms", output, re.I):
        try:
            times.append(float(match.group(1).replace(",", ".")))
        except ValueError:
            pass

    sent = count
    received = len(times)
    packets = re.search(
        r"(?:enviados|sent)\s*[=:]\s*(\d+).*?(?:recebidos|received)\s*[=:]\s*(\d+)",
        output,
        re.I | re.S,
    )
    if packets:
        sent = max(1, int(packets.group(1)))
        received = min(sent, int(packets.group(2)))

    if not times:
        average = re.search(
            r"(?:m[eé]dia|media|average|avg)\s*[=:]\s*(\d+(?:[.,]\d+)?)\s*ms",
            output,
            re.I,
        )
        if average:
            value = float(average.group(1).replace(",", "."))
            times = [value] * (received or (count if process.returncode == 0 else 0))
        elif process.returncode == 0:
            raw = re.findall(r"(\d+(?:[.,]\d+)?)\s*ms", output, re.I)
            if raw:
                times = [float(item.replace(",", ".")) for item in raw[:max(sent, count)]]

    if times:
        received = max(received, min(len(times), sent))
        avg = sum(times) / len(times)
        jitter = (
            sum(abs(times[index] - times[index - 1]) for index in range(1, len(times)))
            / (len(times) - 1)
            if len(times) > 1
            else 0.0
        )
    else:
        avg = jitter = 0.0

    loss = round((sent - received) * 100 / sent, 1) if sent else 100.0
    return {
        "host": target,
        "resolved": resolve_host(target) or target,
        "sent": sent,
        "received": received,
        "loss": loss,
        "min_ms": round(min(times), 1) if times else None,
        "avg_ms": round(avg, 1) if times else None,
        "max_ms": round(max(times), 1) if times else None,
        "jitter_ms": round(jitter, 1) if times else None,
        "times": [round(item, 1) for item in times],
        "reachable": received > 0,
    }


def _open_url(url: str, data: bytes | None = None, timeout: float = 20.0):
    headers = {
        "User-Agent": "SENTINELA/1.0 (diagnostico interno)",
        "Accept": "*/*",
    }
    if data is not None:
        headers["Content-Type"] = "application/octet-stream"
    request = urllib.request.Request(url, data=data, headers=headers)
    return urllib.request.urlopen(request, timeout=timeout)


def _download_probe() -> tuple[int, float]:
    started = time.perf_counter()
    total = 0
    with _open_url(SPEED_DOWNLOAD_URL, timeout=20.0) as response:
        while time.perf_counter() - started < SPEED_MAX_SECONDS:
            chunk = response.read(262144)
            if not chunk:
                break
            total += len(chunk)
    elapsed = max(time.perf_counter() - started, 0.001)
    if total <= 0:
        raise ToolError("O servidor de teste não retornou dados de download.", 502)
    return total, elapsed


def _upload_probe() -> tuple[int, float]:
    payload = b"0" * SPEED_UPLOAD_BYTES
    started = time.perf_counter()
    with _open_url(SPEED_UPLOAD_URL, data=payload, timeout=45.0) as response:
        response.read(1024)
    elapsed = max(time.perf_counter() - started, 0.001)
    return len(payload), elapsed


def run_speedtest(include_upload: bool = True) -> dict:
    if not _speed_lock.acquire(blocking=False):
        raise ToolError("Já existe um teste de velocidade em andamento. Aguarde a conclusão.", 409)
    try:
        try:
            download_bytes, download_seconds = _download_probe()
            upload_bytes = 0
            upload_seconds = 0.0
            if include_upload:
                upload_bytes, upload_seconds = _upload_probe()
        except ToolError:
            raise
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, socket.timeout,
                OSError, ValueError) as exc:
            raise ToolError(
                "Não foi possível concluir o teste. Verifique a conexão do servidor com a internet.",
                502,
            ) from exc

        download_mbps = download_bytes * 8 / download_seconds / 1_000_000
        upload_mbps = (
            upload_bytes * 8 / upload_seconds / 1_000_000
            if upload_bytes and upload_seconds
            else 0.0
        )
        return {
            "provider": SPEED_PROVIDER,
            "server": "speed.cloudflare.com",
            "download_mbps": round(download_mbps, 2),
            "upload_mbps": round(upload_mbps, 2) if include_upload else None,
            "download_bytes": download_bytes,
            "upload_bytes": upload_bytes if include_upload else 0,
            "download_seconds": round(download_seconds, 2),
            "upload_seconds": round(upload_seconds, 2) if include_upload else None,
            "tested_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
    finally:
        _speed_lock.release()
