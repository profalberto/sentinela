"""Descoberta automática de dispositivos na rede local.

Estratégia (sem dependências externas e sem necessidade de privilégios de
administrador na maioria dos casos):

1. Varredura ICMP (ping) concorrente de todo o range CIDR;
2. Leitura da tabela ARP para descobrir endereços MAC;
3. Resolução reversa de nomes (DNS);
4. Varredura de portas comuns para identificar câmeras, impressoras etc.;
5. Identificação de fabricante pelo OUI do MAC e classificação do ativo.

O resultado nunca é gravado automaticamente: o operador escolhe o que
importar para o inventário.
"""

from __future__ import annotations

import ipaddress
import json
import os
import re
import secrets
import socket
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from copy import deepcopy
from datetime import datetime, timezone

from .database import db, get_settings, utcnow

# ---------------------------------------------------------------------------
# Constantes
# ---------------------------------------------------------------------------

COMMON_PORTS = [
    21, 22, 23, 53, 80, 139, 443, 445, 515, 554, 631, 1883,
    3389, 8000, 8080, 8443, 9100, 37777, 34567, 62078,
]

PORT_SERVICES = {
    21: "FTP",
    22: "SSH",
    23: "Telnet",
    53: "DNS",
    80: "HTTP",
    139: "NetBIOS",
    443: "HTTPS",
    445: "SMB",
    515: "LPD (impressão)",
    554: "RTSP (vídeo)",
    631: "IPP (impressão)",
    1883: "MQTT",
    3389: "RDP",
    8000: "HTTP alternativo",
    8080: "HTTP alternativo",
    8443: "HTTPS alternativo",
    9100: "RAW (impressão)",
    37777: "Dahua (CFTV)",
    34567: "XMEye (CFTV)",
    62078: "Serviço Apple",
}

# Prefixos OUI (6 primeiros dígitos hex do MAC) -> fabricante.
# Tabela offline resumida dos fabricantes mais comuns em redes corporativas.
OUI_VENDORS = {
    # Apple
    "001B63": "Apple", "001EC2": "Apple", "0023DF": "Apple", "002500": "Apple",
    "3C0754": "Apple", "60FB42": "Apple", "7CD1C3": "Apple", "A483E7": "Apple",
    "D0817A": "Apple", "F01898": "Apple", "68AB1E": "Apple", "90B0ED": "Apple",
    "F0766F": "Apple", "ACBC32": "Apple",
    # Samsung
    "0012FB": "Samsung", "001599": "Samsung", "001D25": "Samsung", "002119": "Samsung",
    "3423BA": "Samsung", "5C0A5B": "Samsung", "781DFA": "Samsung", "8C71F8": "Samsung",
    "C0BDD1": "Samsung", "E8508B": "Samsung",
    # Xiaomi
    "009EC8": "Xiaomi", "04CF8C": "Xiaomi", "286C07": "Xiaomi", "34CE00": "Xiaomi",
    "508F4C": "Xiaomi", "640980": "Xiaomi", "7811DC": "Xiaomi", "8CBEBE": "Xiaomi",
    "A086C6": "Xiaomi", "C40BCB": "Xiaomi", "F0B429": "Xiaomi",
    # Motorola / Lenovo Mobile
    "000456": "Motorola", "000A28": "Motorola", "40786A": "Motorola", "64DB8B": "Motorola",
    "F8E079": "Motorola",
    # Huawei
    "00E0FC": "Huawei", "04BD70": "Huawei", "0C37DC": "Huawei", "185936": "Huawei",
    "246968": "Huawei", "4846FB": "Huawei", "5C7D5E": "Huawei", "70723C": "Huawei",
    "84A8E4": "Huawei", "B05B67": "Huawei",
    # Intel (placas de rede)
    "001B21": "Intel", "001E64": "Intel", "0024D7": "Intel", "3413E8": "Intel",
    "3C970E": "Intel", "4851B7": "Intel", "58946B": "Intel", "7C5CF8": "Intel",
    "8C1645": "Intel", "A0369F": "Intel", "B46BFC": "Intel", "E4A471": "Intel",
    # Dell
    "001422": "Dell", "001C23": "Dell", "00219B": "Dell", "0024E8": "Dell",
    "180373": "Dell", "24B6FD": "Dell", "44A842": "Dell", "5CF9DD": "Dell",
    "782BCB": "Dell", "B82A72": "Dell", "D4BED9": "Dell", "F8BC12": "Dell",
    # HP
    "001F29": "HP", "00215A": "HP", "00237D": "HP", "3CD92B": "HP",
    "40A8F0": "HP", "6C3BE5": "HP", "9457A5": "HP", "A0481C": "HP",
    "B499BA": "HP", "D89D67": "HP", "ECB1D7": "HP",
    # Lenovo
    "0012FE": "Lenovo", "001E37": "Lenovo", "28D244": "Lenovo", "54EE75": "Lenovo",
    "68F728": "Lenovo", "70F1A1": "Lenovo", "C85B76": "Lenovo", "E86A64": "Lenovo",
    # Acer / Asus
    "001B24": "Acer", "206A8A": "Acer", "406C8F": "Acer",
    "001BFC": "Asus", "001FC6": "Asus", "04D4C4": "Asus", "107B44": "Asus",
    "2C56DC": "Asus", "38D547": "Asus", "40167E": "Asus", "50465D": "Asus",
    "74D02B": "Asus", "AC220B": "Asus", "D017C2": "Asus", "F832E4": "Asus",
    # Redes
    "14CC20": "TP-Link", "18A6F7": "TP-Link", "30B5C2": "TP-Link", "50C7BF": "TP-Link",
    "54C80F": "TP-Link", "60E327": "TP-Link", "7C8BCA": "TP-Link", "98DAC4": "TP-Link",
    "A42BB0": "TP-Link", "B04E26": "TP-Link", "C04A00": "TP-Link", "EC086B": "TP-Link",
    "00000C": "Cisco", "001AA1": "Cisco", "001E13": "Cisco", "002497": "Cisco",
    "2C3F38": "Cisco", "5897BD": "Cisco", "70695A": "Cisco", "A46C2A": "Cisco",
    "D4AD71": "Cisco", "F872EA": "Cisco",
    "00156D": "Ubiquiti", "0418D6": "Ubiquiti", "245A4C": "Ubiquiti", "44D9E7": "Ubiquiti",
    "68D79A": "Ubiquiti", "788A20": "Ubiquiti", "802AA8": "Ubiquiti", "B4FBE4": "Ubiquiti",
    "DC9FDB": "Ubiquiti", "F09FC2": "Ubiquiti",
    "000C42": "MikroTik", "085531": "MikroTik", "2CC81B": "MikroTik", "488F5A": "MikroTik",
    "64D154": "MikroTik", "744D28": "MikroTik", "CC2DE0": "MikroTik", "E48D8C": "MikroTik",
    "001B11": "D-Link", "001E58": "D-Link", "0022B0": "D-Link", "1C7EE5": "D-Link",
    "28107B": "D-Link", "78321B": "D-Link", "B8A386": "D-Link", "C8BE19": "D-Link",
    "00095B": "Netgear", "00146C": "Netgear", "001B2F": "Netgear", "0024B2": "Netgear",
    "204E7F": "Netgear", "28C68E": "Netgear", "4494FC": "Netgear", "9C3DCF": "Netgear",
    "C03F0E": "Netgear", "E0469A": "Netgear",
    "000B86": "Aruba", "6CF37F": "Aruba", "94B40F": "Aruba", "B45D50": "Aruba",
    "00090F": "Fortinet", "085B0E": "Fortinet", "906CAC": "Fortinet",
    # CFTV
    "4419B6": "Hikvision", "4CBD8F": "Hikvision", "54C415": "Hikvision",
    "5803FB": "Hikvision", "8CE748": "Hikvision", "A41437": "Hikvision",
    "B0C554": "Hikvision", "C056E3": "Hikvision", "D46E5C": "Hikvision",
    "3CEF8C": "Dahua", "4C11BF": "Dahua", "9002A9": "Dahua", "A0BD1D": "Dahua",
    "E0508B": "Dahua",
    "00408C": "Axis", "48EA63": "Uniview", "0C1105": "Intelbras",
    # Impressoras
    "000048": "Epson", "080037": "Epson", "44D244": "Epson", "64EB8C": "Epson",
    "000085": "Canon", "001E8F": "Canon", "2C9EFC": "Canon", "888717": "Canon",
    "008077": "Brother", "30055C": "Brother", "001BA9": "Brother",
    "0000AA": "Xerox", "9C934E": "Xerox",
    # Outros
    "000569": "VMware", "000C29": "VMware", "001C14": "VMware", "005056": "VMware",
    "000D3A": "Microsoft", "00125A": "Microsoft", "00155D": "Microsoft",
    "0017FA": "Microsoft", "001DD8": "Microsoft", "281878": "Microsoft",
    "501AC5": "Microsoft", "C83F26": "Microsoft",
    "B827EB": "Raspberry Pi", "DCA632": "Raspberry Pi", "E45F01": "Raspberry Pi",
    "240AC4": "Espressif", "246F28": "Espressif", "3C6105": "Espressif",
    "5CCF7F": "Espressif", "84CCA8": "Espressif", "A4CF12": "Espressif",
    "B4E62D": "Espressif", "C44F33": "Espressif", "D8A01D": "Espressif",
    "ECFABC": "Espressif",
    "001788": "Philips", "3C5AB4": "Google", "546009": "Google", "94EB2C": "Google",
    "F4F5D8": "Google", "A47733": "Google",
    "44650D": "Amazon", "6837E9": "Amazon", "74C246": "Amazon", "AC63BE": "Amazon",
    "F0272D": "Amazon",
    "000E58": "Sonos", "48A6B8": "Sonos", "5CAAFD": "Sonos", "7828CA": "Sonos",
    "949F3E": "Sonos", "B8E937": "Sonos",
    "000D4B": "Roku", "AC3A7A": "Roku", "B0A737": "Roku", "D83134": "Roku",
    "001C62": "LG", "001E75": "LG", "0022A9": "LG", "10F96F": "LG",
    "2C54CF": "LG", "58A2B5": "LG", "6C4008": "LG", "A816B2": "LG",
    "C4366C": "LG", "E85B5B": "LG",
    "0013A9": "Sony", "001A80": "Sony", "0024BE": "Sony", "30F9ED": "Sony",
    "544249": "Sony", "78843C": "Sony", "FC0FE6": "Sony",
}

MOBILE_VENDORS = {
    "samsung", "xiaomi", "motorola", "huawei", "apple", "oppo", "vivo",
    "oneplus", "realme", "google", "lg", "sony", "nokia", "asus",
}
CAMERA_VENDORS = {
    "hikvision", "dahua", "axis", "uniview", "intelbras", "hilook", "ezviz",
    "reolink", "amcrest", "foscam",
}
PRINTER_VENDORS = {"epson", "canon", "brother", "xerox", "hp", "lexmark", "zebra", "ricoh"}
NETWORK_VENDORS = {
    "tp-link", "cisco", "ubiquiti", "mikrotik", "d-link", "netgear", "aruba",
    "fortinet", "intelbras", "huawei", "juniper", "ruckus", "zyxel",
}
SERVER_VENDORS = {"dell", "hp", "lenovo", "supermicro", "ibm", "oracle", "fujitsu"}


# ---------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------

def _creation_flags() -> int:
    if os.name == "nt":
        return getattr(subprocess, "CREATE_NO_WINDOW", 0)
    return 0


def mac_normalize(value: str | None) -> str | None:
    """Retorna MAC no formato AA:BB:CC:DD:EE:FF (ou None)."""
    if not value:
        return None
    hexdigits = re.sub(r"[^0-9A-Fa-f]", "", value).upper()
    if len(hexdigits) != 12:
        return None
    return ":".join(hexdigits[i:i + 2] for i in range(0, 12, 2))


def _mac_key(value: str | None) -> str | None:
    if not value:
        return None
    key = re.sub(r"[^0-9A-Fa-f]", "", value).upper()
    return key if len(key) == 12 else None


def lookup_vendor(mac: str | None) -> str | None:
    key = _mac_key(mac)
    if not key:
        return None
    return OUI_VENDORS.get(key[:6])


def _ip_key(ip: str) -> int | None:
    try:
        return int(ipaddress.IPv4Address(ip))
    except ipaddress.AddressValueError:
        return None


def _ping(ip: str, timeout_ms: int = 400) -> bool:
    if os.name == "nt":
        cmd = ["ping", "-n", "1", "-w", str(timeout_ms), "-4", ip]
    else:
        cmd = ["ping", "-c", "1", "-W", str(max(1, timeout_ms // 1000)), ip]
    try:
        result = subprocess.run(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=max(2.0, timeout_ms / 1000 + 1.5),
            creationflags=_creation_flags(),
        )
        return result.returncode == 0
    except (subprocess.SubprocessError, OSError):
        return False


def _arp_table() -> dict[str, str]:
    """Lê a tabela ARP do sistema e devolve {ip: mac}."""
    table: dict[str, str] = {}
    try:
        result = subprocess.run(
            ["arp", "-a"],
            capture_output=True,
            text=True,
            errors="ignore",
            timeout=10,
            creationflags=_creation_flags(),
        )
        output = result.stdout or ""
    except (subprocess.SubprocessError, OSError):
        return table
    pattern = re.compile(
        r"(\d{1,3}(?:\.\d{1,3}){3})\s+([0-9a-fA-F]{2}(?:[-:][0-9a-fA-F]{2}){5})"
    )
    for ip, raw_mac in pattern.findall(output):
        mac = mac_normalize(raw_mac)
        if not mac or mac == "FF:FF:FF:FF:FF:FF" or mac == "00:00:00:00:00:00":
            continue
        first_octet = int(mac[:2], 16)
        if first_octet & 1:  # multicast
            continue
        table[ip] = mac
    return table


def _resolve_hostname(ip: str) -> str | None:
    try:
        hostname = socket.gethostbyaddr(ip)[0]
        if hostname and hostname != ip:
            return hostname.split(".")[0][:120]
    except (OSError, socket.herror, socket.gaierror):
        pass
    return None


def _scan_ports(ip: str, timeout: float = 0.32) -> list[int]:
    found: list[int] = []

    def probe(port: int) -> int | None:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.settimeout(timeout)
        try:
            code = sock.connect_ex((ip, port))
            if code == 0:
                return port
        except OSError:
            return None
        finally:
            sock.close()
        return None

    with ThreadPoolExecutor(max_workers=len(COMMON_PORTS)) as pool:
        futures = [pool.submit(probe, port) for port in COMMON_PORTS]
        for future in as_completed(futures):
            try:
                port = future.result()
            except Exception:
                port = None
            if port:
                found.append(port)
    return sorted(found)


def classify_device(
    hostname: str | None,
    vendor: str | None,
    ports: list[int] | None,
) -> tuple[str, str]:
    """Retorna (tipo, motivo) a partir dos indícios coletados."""
    host = (hostname or "").lower()
    vend = (vendor or "").lower()
    open_ports = set(ports or [])
    reasons: list[str] = []

    if open_ports & {554, 37777, 34567}:
        reasons.append("portas de vídeo/CFTV")
        return "cftv", "Identificado por " + ", ".join(reasons)
    if vend in CAMERA_VENDORS:
        return "cftv", f"Fabricante de CFTV ({vendor})"
    if re.search(r"(^|[-_])(cam|camera|cftv|dvr|nvr|ipcam|vigia)([-_]|$)", host):
        return "cftv", "Nome do host indica câmera/gravador"

    if open_ports & {9100, 515, 631}:
        return "impressora", "Portas de impressão abertas"
    if vend in PRINTER_VENDORS and open_ports & {80, 443, 9100, 515, 631}:
        return "impressora", f"Fabricante de impressoras ({vendor})"
    if re.search(r"(^|[-_])(imp|print|printer|scanner)([-_]|$)", host):
        return "impressora", "Nome do host indica impressora"

    if re.search(r"(ipad|tablet|tab[-_]|galaxy.?tab)", host):
        return "tablet", "Nome do host indica tablet"
    if vend in MOBILE_VENDORS:
        return "celular", f"Fabricante móvel ({vendor})"

    if re.search(r"(notebook|note[-_]|laptop|macbook|nb[-_])", host):
        return "notebook", "Nome do host indica notebook"
    if 3389 in open_ports or 445 in open_ports or 139 in open_ports:
        return "desktop", "Portas de estação Windows abertas"

    if 22 in open_ports and (80 in open_ports or 443 in open_ports):
        if vend in SERVER_VENDORS:
            return "servidor", f"Servidor {vendor} com SSH/HTTP"
        if vend in NETWORK_VENDORS:
            return "switch", f"Equipamento de rede ({vendor})"
    if vend in NETWORK_VENDORS and open_ports & {23, 22, 80, 443}:
        return "switch", f"Equipamento de rede ({vendor})"
    if 62078 in open_ports:
        return "celular", "Serviço de sincronização Apple"

    if vend in {"dell", "hp", "lenovo", "acer", "asus"}:
        return "desktop", f"Fabricante de computadores ({vendor})"
    if vend:
        return "outro", f"Fabricante identificado ({vendor})"
    return "outro", "Sem indícios suficientes"


def _private_ipv4(ip: str) -> bool:
    try:
        return ipaddress.IPv4Address(ip).is_private
    except ipaddress.AddressValueError:
        return False


def detect_interfaces() -> list[dict]:
    """Lista as interfaces IPv4 ativas da máquina com rede/gateway."""
    interfaces: list[dict] = []
    if os.name == "nt":
        script = (
            "$ErrorActionPreference='SilentlyContinue';"
            "Get-NetIPConfiguration | Where-Object { $_.NetAdapter.Status -eq 'Up' -and $_.IPv4Address } | "
            "ForEach-Object { $v=@($_.IPv4Address)[0]; "
            "[pscustomobject]@{name=$_.InterfaceAlias; ip=$v.IPAddress; prefix=$v.PrefixLength; "
            "gateway=@($_.IPv4DefaultGateway)[0].NextHop; mac=$_.NetAdapter.MacAddress} } | "
            "ConvertTo-Json -Compress"
        )
        try:
            result = subprocess.run(
                ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
                capture_output=True,
                text=True,
                errors="ignore",
                timeout=12,
                creationflags=_creation_flags(),
            )
            raw = (result.stdout or "").strip()
            if raw:
                data = json.loads(raw)
                if isinstance(data, dict):
                    data = [data]
                for item in data:
                    ip = item.get("ip")
                    prefix = item.get("prefix")
                    if not ip or prefix is None:
                        continue
                    try:
                        network = ipaddress.ip_network(f"{ip}/{int(prefix)}", strict=False)
                    except ValueError:
                        continue
                    if not _private_ipv4(ip) or network.version != 4:
                        continue
                    interfaces.append({
                        "name": item.get("name") or "Interface",
                        "ip": ip,
                        "prefix": int(prefix),
                        "netmask": str(network.netmask),
                        "cidr": str(network),
                        "gateway": item.get("gateway") or "",
                        "mac": mac_normalize(item.get("mac")),
                        "is_primary": bool(item.get("gateway")),
                    })
        except (subprocess.SubprocessError, OSError, ValueError, json.JSONDecodeError):
            pass

    if not interfaces:
        # Fallback multiplataforma: resolve o próprio host e assume /24.
        candidates: set[str] = set()
        try:
            for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
                candidates.add(ip)
        except OSError:
            pass
        try:
            probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            probe.connect(("8.8.8.8", 80))
            candidates.add(probe.getsockname()[0])
            probe.close()
        except OSError:
            pass
        for ip in candidates:
            if not _private_ipv4(ip) or ip.startswith("127.") or ip.startswith("169.254."):
                continue
            network = ipaddress.ip_network(f"{ip}/24", strict=False)
            interfaces.append({
                "name": "Rede local",
                "ip": ip,
                "prefix": 24,
                "netmask": str(network.netmask),
                "cidr": str(network),
                "gateway": str(next(network.hosts())),
                "mac": None,
                "is_primary": True,
            })
            break

    # Remove duplicatas preservando a ordem (gateway primeiro)
    seen: set[str] = set()
    unique: list[dict] = []
    for item in sorted(interfaces, key=lambda x: not x["is_primary"]):
        if item["cidr"] in seen:
            continue
        seen.add(item["cidr"])
        unique.append(item)
    return unique


class ScanManager:
    """Executa varreduras em segundo plano e expõe o progresso."""

    def __init__(self) -> None:
        self._scans: dict[str, dict] = {}
        self._lock = threading.Lock()
        self._active: str | None = None
        self.last_scan_at: float | None = None

    # -- API interna ------------------------------------------------------
    def start(self, cidr: str, deep: bool = True, user: dict | None = None) -> dict:
        network = ipaddress.ip_network(cidr, strict=False)
        if network.version != 4:
            raise ValueError("Apenas IPv4 é suportado.")
        host_count = max(network.num_addresses - 2, 1)
        if host_count > 1024:
            raise ValueError("Range muito grande. Use no máximo /22 (1.024 hosts).")

        with self._lock:
            if self._active:
                active = self._scans.get(self._active)
                if active and active["status"] == "running":
                    raise ValueError("Já existe uma varredura em andamento.")
            scan_id = "sc_" + secrets.token_hex(6)
            session = {
                "id": scan_id,
                "cidr": str(network),
                "deep": deep,
                "status": "running",
                "phase": "Preparando varredura",
                "progress": 2,
                "total": host_count,
                "scanned": 0,
                "started_at": utcnow(),
                "finished_at": None,
                "error": None,
                "results": [],
                "stats": {"found": 0, "known": 0, "new": 0, "online_assets": 0,
                          "offline_assets": 0, "updated": 0},
            }
            self._scans[scan_id] = session
            self._active = scan_id
            self.last_scan_at = time.time()
            # mantém apenas as 6 varreduras mais recentes
            if len(self._scans) > 6:
                oldest = sorted(
                    self._scans,
                    key=lambda key: self._scans[key]["started_at"],
                )[: len(self._scans) - 6]
                for key in oldest:
                    if key != scan_id:
                        self._scans.pop(key, None)

        thread = threading.Thread(
            target=self._run,
            args=(scan_id, network, deep, user),
            name=f"scan-{scan_id}",
            daemon=True,
        )
        thread.start()
        return deepcopy(session)

    def get(self, scan_id: str) -> dict | None:
        with self._lock:
            session = self._scans.get(scan_id)
            return deepcopy(session) if session else None

    def latest(self) -> dict | None:
        with self._lock:
            if not self._scans:
                return None
            latest_id = max(self._scans, key=lambda k: self._scans[k]["started_at"])
            return deepcopy(self._scans[latest_id])

    def is_running(self) -> bool:
        with self._lock:
            if not self._active:
                return False
            session = self._scans.get(self._active)
            return bool(session and session["status"] == "running")

    def _update(self, scan_id: str, **fields) -> None:
        with self._lock:
            session = self._scans.get(scan_id)
            if session:
                session.update(fields)

    def _progress(self, scan_id: str, progress: int, phase: str | None = None,
                  scanned: int | None = None) -> None:
        with self._lock:
            session = self._scans.get(scan_id)
            if not session:
                return
            session["progress"] = progress
            if phase is not None:
                session["phase"] = phase
            if scanned is not None:
                session["scanned"] = scanned

    # -- Execução ---------------------------------------------------------
    def _run(
        self,
        scan_id: str,
        network: ipaddress.IPv4Network,
        deep: bool,
        user: dict | None = None,
    ) -> None:
        try:
            hosts = [str(ip) for ip in network.hosts()][:1024]
            total = len(hosts)
            alive: dict[str, dict] = {}

            # Referência do inventário para marcar dispositivos já cadastrados
            with db() as conn:
                known_rows = conn.execute(
                    "SELECT id, hostname, ip, mac, device_type, sector FROM assets"
                ).fetchall()
            known_by_mac: dict[str, dict] = {}
            known_by_ip: dict[str, dict] = {}
            for row in known_rows:
                item = dict(row)
                key = _mac_key(item.get("mac"))
                if key:
                    known_by_mac[key] = item
                if item.get("ip"):
                    known_by_ip[item["ip"]] = item

            # Fase 1 - ICMP concorrente
            self._progress(scan_id, 4, "Sondando dispositivos (ICMP)", 0)
            done = 0
            with ThreadPoolExecutor(max_workers=128) as pool:
                futures = {pool.submit(_ping, ip): ip for ip in hosts}
                for future in as_completed(futures):
                    ip = futures[future]
                    done += 1
                    try:
                        ok = future.result()
                    except Exception:
                        ok = False
                    if ok:
                        alive[ip] = {"via": "icmp"}
                    if done % 8 == 0 or done == total:
                        self._progress(
                            scan_id,
                            4 + int(48 * done / max(total, 1)),
                            "Sondando dispositivos (ICMP)",
                            done,
                        )

            # Fase 2 - ARP (inclui equipamentos que bloqueiam ICMP)
            self._progress(scan_id, 54, "Lendo tabela ARP e endereços MAC", total)
            arp = _arp_table()
            for ip, mac in arp.items():
                try:
                    if ipaddress.IPv4Address(ip) in network:
                        alive.setdefault(ip, {"via": "arp"})
                        alive[ip]["mac"] = mac
                except ipaddress.AddressValueError:
                    continue
            for ip in alive:
                if "mac" not in alive[ip]:
                    alive[ip]["mac"] = arp.get(ip)

            # Fase 3 - nomes
            self._progress(scan_id, 58, "Resolvendo nomes dos dispositivos", total)
            ips = sorted(alive, key=lambda ip: _ip_key(ip) or 0)
            hostnames: dict[str, str | None] = {}
            with ThreadPoolExecutor(max_workers=32) as pool:
                futures = {pool.submit(_resolve_hostname, ip): ip for ip in ips}
                for future in as_completed(futures):
                    ip = futures[future]
                    try:
                        hostnames[ip] = future.result()
                    except Exception:
                        hostnames[ip] = None

            # Fase 4 - portas
            ports_by_ip: dict[str, list[int]] = {ip: [] for ip in ips}
            if deep:
                self._progress(scan_id, 68, "Identificando serviços e portas", total)
                with ThreadPoolExecutor(max_workers=48) as pool:
                    futures = {pool.submit(_scan_ports, ip): ip for ip in ips}
                    completed = 0
                    for future in as_completed(futures):
                        ip = futures[future]
                        completed += 1
                        try:
                            ports_by_ip[ip] = future.result()
                        except Exception:
                            ports_by_ip[ip] = []
                        self._progress(
                            scan_id,
                            68 + int(18 * completed / max(len(ips), 1)),
                            "Identificando serviços e portas",
                            total,
                        )

            # Fase 5 - classificação
            self._progress(scan_id, 89, "Classificando dispositivos", total)
            results: list[dict] = []
            for ip in ips:
                info = alive[ip]
                mac = info.get("mac")
                vendor = lookup_vendor(mac)
                hostname = hostnames.get(ip)
                ports = ports_by_ip.get(ip, [])
                known = None
                key = _mac_key(mac)
                if key:
                    known = known_by_mac.get(key)
                if not known:
                    known = known_by_ip.get(ip)
                device_type, reason = classify_device(hostname, vendor, ports)
                if known and known.get("device_type"):
                    device_type = known["device_type"]
                results.append({
                    "ip": ip,
                    "mac": mac,
                    "vendor": vendor,
                    "hostname": hostname,
                    "ports": ports,
                    "services": [PORT_SERVICES.get(p, str(p)) for p in ports],
                    "device_type": device_type,
                    "reason": reason,
                    "known": bool(known),
                    "asset_id": known["id"] if known else None,
                    "asset_name": known.get("hostname") if known else None,
                    "asset_sector": known.get("sector") if known else None,
                    "sector": (known or {}).get("sector"),
                })

            # Fase 6 - atualiza status online/offline no inventário
            self._progress(scan_id, 94, "Atualizando status do inventário", total)
            found_ips = set(alive.keys())
            found_macs = {_mac_key(info.get("mac")) for info in alive.values()}
            found_macs.discard(None)
            updated = online = offline = 0
            now = utcnow()
            with db() as conn:
                rows = conn.execute(
                    "SELECT id, ip, mac, status FROM assets WHERE ip IS NOT NULL AND ip <> ''"
                ).fetchall()
                for row in rows:
                    try:
                        if ipaddress.IPv4Address(row["ip"]) not in network:
                            continue
                    except (ipaddress.AddressValueError, ValueError):
                        continue
                    if row["status"] == "baixado":
                        continue
                    mac_key = _mac_key(row["mac"])
                    is_online = row["ip"] in found_ips or (mac_key in found_macs if mac_key else False)
                    if is_online:
                        conn.execute(
                            "UPDATE assets SET online = 1, last_seen = ?, updated_at = ? WHERE id = ?",
                            (now, now, row["id"]),
                        )
                        online += 1
                    else:
                        conn.execute(
                            "UPDATE assets SET online = 0, updated_at = ? WHERE id = ?",
                            (now, row["id"]),
                        )
                        offline += 1
                    updated += 1

            stats = {
                "found": len(results),
                "known": sum(1 for item in results if item["known"]),
                "new": sum(1 for item in results if not item["known"]),
                "online_assets": online,
                "offline_assets": offline,
                "updated": updated,
            }
            with self._lock:
                session = self._scans.get(scan_id)
                if session:
                    session.update({
                        "status": "done",
                        "phase": "Varredura concluída",
                        "progress": 100,
                        "scanned": total,
                        "finished_at": utcnow(),
                        "results": results,
                        "stats": stats,
                    })
                    self._active = None
            self.last_scan_at = time.time()
            record_scan_audit(user, str(network), stats)
        except Exception as exc:  # pragma: no cover - proteção de thread
            with self._lock:
                session = self._scans.get(scan_id)
                if session:
                    session.update({
                        "status": "error",
                        "phase": "Falha na varredura",
                        "error": str(exc),
                        "finished_at": utcnow(),
                    })
                self._active = None


def record_scan_audit(user: dict | None, cidr: str, stats: dict) -> None:
    try:
        with db() as conn:
            conn.execute(
                "INSERT INTO audit (user_id, username, action, target, details, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (
                    (user or {}).get("id"),
                    (user or {}).get("username", "sistema"),
                    "scan",
                    cidr,
                    f"{stats.get('found', 0)} dispositivos encontrados; "
                    f"{stats.get('new', 0)} novos",
                    utcnow(),
                ),
            )
    except Exception:
        pass


def utc_stamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")
