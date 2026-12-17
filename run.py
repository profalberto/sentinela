"""SENTINELA — Rede & Ativos.

Ponto de entrada da aplicação: descobre uma porta livre, exibe os endereços
de acesso e inicia o servidor Uvicorn. Pensado para rodar na máquina da loja
e ser acessado também pelos demais computadores da rede local.
"""

from __future__ import annotations

import argparse
import socket
import sys
import threading
import webbrowser
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))


def port_available(host: str, port: int) -> bool:
    """Verifica se a porta pode ser aberta no host informado."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        try:
            sock.bind((host, port))
            return True
        except OSError:
            return False


def pick_port(host: str, preferred: int) -> int:
    """Retorna a porta preferida ou a primeira livre nas proximidades."""
    if port_available(host, preferred):
        return preferred
    for port in range(preferred + 1, preferred + 41):
        if port_available(host, port):
            return port
    raise SystemExit(
        f"Nenhuma porta livre entre {preferred} e {preferred + 40}. "
        "Encerre o processo que está usando essas portas ou informe --port."
    )


def lan_ip() -> str | None:
    """Descobre o IPv4 da interface usada na rede local, sem enviar pacotes."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.settimeout(0.6)
        sock.connect(("8.8.8.8", 80))
        address = sock.getsockname()[0]
        if address and not address.startswith("127."):
            return address
    except OSError:
        pass
    finally:
        sock.close()
    try:
        address = socket.gethostbyname(socket.gethostname())
        return None if address.startswith("127.") else address
    except OSError:
        return None


def print_banner(host: str, port: int, browser_url: str) -> None:
    line = "=" * 68
    print()
    print(line)
    print("  SENTINELA · REDE & ATIVOS")
    print("  SuperMercado Dona Novinha — Itacoatiara/AM")
    print(line)
    print(f"  Painel local ....: {browser_url}")
    if host in {"0.0.0.0", "::"}:
        address = lan_ip()
        if address:
            print(f"  Na rede local ...: http://{address}:{port}")
        else:
            print("  Na rede local ...: use o IPv4 desta máquina com a porta acima")
    else:
        print(f"  Endereço ........: http://{host}:{port}")
    print()
    print("  Credenciais iniciais")
    print("    admin   / admin123    (administrador)")
    print("    tecnico / tecnico123  (usuário)")
    print("  Troque as senhas em Configurações após o primeiro acesso.")
    print()
    print("  Pressione Ctrl+C para encerrar o servidor.")
    print(line)
    print()


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Inicia a central SENTINELA de rede e ativos.",
    )
    parser.add_argument(
        "--host",
        default="0.0.0.0",
        help="Interface de escuta (padrão: 0.0.0.0, acessível na rede local).",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=8080,
        help="Porta HTTP (padrão: 8080; usa a próxima livre se estiver ocupada).",
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="Não abre o navegador automaticamente.",
    )
    parser.add_argument(
        "--no-update",
        action="store_true",
        help="Não verifica nem baixa atualizações pelo Git ao iniciar.",
    )
    args = parser.parse_args()

    if not 1 <= args.port <= 65535:
        parser.error("A porta deve estar entre 1 e 65535.")

    if not args.no_update:
        print("[SENTINELA] Verificando atualizações no repositório Git...")
        try:
            from app.updater import check_for_updates, format_result

            result = check_for_updates(BASE_DIR)
            for line in format_result(result):
                print(line)
        except Exception as exc:
            print(f"[SENTINELA] Verificação de atualizações ignorada: {exc}")

    port = pick_port(args.host, args.port)
    if port != args.port:
        print(
            f"[SENTINELA] A porta {args.port} está em uso; "
            f"iniciando na porta {port}."
        )

    browser_host = "127.0.0.1" if args.host in {"0.0.0.0", "::"} else args.host
    browser_url = f"http://{browser_host}:{port}"

    print_banner(args.host, port, browser_url)

    if not args.no_browser:
        timer = threading.Timer(1.4, lambda: webbrowser.open(browser_url))
        timer.daemon = True
        timer.start()

    try:
        import uvicorn
    except ModuleNotFoundError:
        print(
            "[SENTINELA] Dependências ausentes. Execute:\n"
            "  python -m pip install -r requirements.txt",
            file=sys.stderr,
        )
        return 1

    from app.main import app

    try:
        uvicorn.run(
            app,
            host=args.host,
            port=port,
            log_level="info",
            access_log=True,
        )
    except KeyboardInterrupt:
        pass
    finally:
        print("\n[SENTINELA] Servidor encerrado.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
