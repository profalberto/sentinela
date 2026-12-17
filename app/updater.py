"""Atualização automática do SENTINELA via Git.

A verificação roda no início do ``run.py``, antes de importar a aplicação:
o repositório local é comparado com o remoto e, quando há uma atualização
linear e a árvore de trabalho está limpa, o Git faz um fast-forward.

Os dados da instalação (``data/``) e arquivos gerados em tempo de execução
ficam fora do controle de versão pelo ``.gitignore`` e nunca são removidos.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

REPO_URL = "https://github.com/profalberto/sentinela.git"
BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_TIMEOUT = 20


@dataclass
class UpdateResult:
    """Resultado legível de uma tentativa de atualização."""

    status: str
    message: str
    previous: str = ""
    current: str = ""
    files: list[str] = field(default_factory=list)

    @property
    def updated(self) -> bool:
        return self.status == "updated"


def _rm(text: str | bytes | None) -> str:
    if not text:
        return ""
    if isinstance(text, bytes):
        return text.decode("utf-8", errors="replace").strip()
    return str(text).strip()


def _git_env() -> dict[str, str]:
    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GCM_INTERACTIVE"] = "never"
    env.setdefault("LC_ALL", "C")
    return env


def _run_git(
    base: Path,
    args: list[str],
    *,
    timeout: float = DEFAULT_TIMEOUT,
) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", *args],
        cwd=str(base),
        env=_git_env(),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
    )


def _short(commit: str) -> str:
    return commit.strip()[:10]


def _remote_branch(base: Path) -> tuple[str, str]:
    """Retorna (branch_local, ref_remota) para acompanhar o remoto."""
    head = _run_git(base, ["symbolic-ref", "--quiet", "--short", "HEAD"], timeout=5)
    branch = _rm(head.stdout) or "main"
    if head.returncode != 0:
        branch = "main"

    upstream = _run_git(
        base,
        ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
        timeout=5,
    )
    if upstream.returncode == 0 and _rm(upstream.stdout):
        return branch, _rm(upstream.stdout)

    candidates = [f"origin/{branch}", "origin/main", "origin/master"]
    for candidate in dict.fromkeys(candidates):
        exists = _run_git(base, ["rev-parse", "--verify", "--quiet", candidate], timeout=5)
        if exists.returncode == 0:
            return branch, candidate

    origin_head = _run_git(
        base, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], timeout=5
    )
    if origin_head.returncode == 0 and _rm(origin_head.stdout):
        ref = _rm(origin_head.stdout)
        return branch, ref

    return branch, f"origin/{branch}"


def _has_remote_branch(base: Path, ref: str) -> bool:
    result = _run_git(base, ["rev-parse", "--verify", "--quiet", ref], timeout=5)
    return result.returncode == 0


def _changed_files(base: Path, previous: str, current: str) -> list[str]:
    if not previous or previous == current:
        return []
    result = _run_git(
        base, ["diff", "--name-only", f"{previous}..{current}"], timeout=10
    )
    if result.returncode != 0:
        return []
    return [line.strip() for line in result.stdout.splitlines() if line.strip()]


def _ensure_repository(base: Path, remote_url: str) -> UpdateResult | None:
    """Garante que ``base`` é um repositório Git próprio, não o repositório pai."""
    base = base.resolve()
    own_git = base / ".git"
    if not own_git.exists():
        try:
            init = _run_git(base, ["init"], timeout=10)
        except (OSError, subprocess.SubprocessError) as exc:
            return UpdateResult("error", f"Não foi possível iniciar o repositório Git: {exc}")
        if init.returncode != 0:
            return UpdateResult(
                "error",
                f"Não foi possível iniciar o repositório Git: {_rm(init.stderr)}",
            )
        _run_git(base, ["symbolic-ref", "HEAD", "refs/heads/main"], timeout=5)
        _run_git(base, ["remote", "add", "origin", remote_url], timeout=5)

    top = _run_git(base, ["rev-parse", "--show-toplevel"], timeout=5)
    if top.returncode != 0:
        return UpdateResult(
            "error",
            f"Repositório Git inválido em {base}: {_rm(top.stderr)}",
        )
    try:
        top_path = Path(_rm(top.stdout)).resolve()
    except OSError:
        top_path = None
    if top_path is not None and os.path.normcase(str(top_path)) != os.path.normcase(str(base)):
        return UpdateResult(
            "error",
            "A pasta do SENTINELA está dentro de outro repositório Git; "
            "a atualização automática precisa de um repositório próprio.",
        )

    remote = _run_git(base, ["remote", "get-url", "origin"], timeout=5)
    current_url = _rm(remote.stdout) if remote.returncode == 0 else ""
    if not current_url:
        _run_git(base, ["remote", "add", "origin", remote_url], timeout=5)
    elif current_url.rstrip("/").removesuffix(".git") != remote_url.rstrip("/").removesuffix(".git"):
        _run_git(base, ["remote", "set-url", "origin", remote_url], timeout=5)
    return None


def _bootstrap_unborn(base: Path, branch: str, target: str) -> UpdateResult | None:
    """Adota o histórico remoto quando o repositório local ainda não tem commits."""
    checkout = _run_git(base, ["checkout", "-f", "-B", branch, target], timeout=20)
    if checkout.returncode != 0:
        return UpdateResult(
            "error",
            f"Não foi possível adotar a versão remota: {_rm(checkout.stderr)}",
        )
    _run_git(base, ["branch", "--set-upstream-to", target, branch], timeout=5)
    current = _rm(_run_git(base, ["rev-parse", "HEAD"], timeout=5).stdout)
    return UpdateResult(
        "updated",
        "Versão inicial baixada do repositório remoto.",
        previous="",
        current=_short(current),
        files=["arquivos do repositório"],
    )


def check_for_updates(
    base_dir: str | Path | None = None,
    *,
    remote_url: str | None = None,
    timeout: float | None = None,
) -> UpdateResult:
    """Verifica o remoto e baixa atualizações quando possível.

    Nunca levanta exceções: falhas de rede, Git ausente ou alterações locais
    retornam um ``UpdateResult`` com o motivo, permitindo que o servidor
    continue iniciando normalmente.
    """
    base = Path(base_dir or BASE_DIR).resolve()
    remote = remote_url or os.environ.get("SENTINELA_UPDATE_REMOTE") or REPO_URL
    limit = timeout or float(os.environ.get("SENTINELA_UPDATE_TIMEOUT") or DEFAULT_TIMEOUT)

    if not shutil.which("git"):
        return UpdateResult(
            "unavailable",
            "Git não encontrado no PATH; a verificação de atualizações foi ignorada.",
        )
    if not base.is_dir():
        return UpdateResult("error", f"Pasta da aplicação não encontrada: {base}")

    try:
        setup = _ensure_repository(base, remote)
        if setup:
            return setup

        fetch = _run_git(
            base,
            ["fetch", "--prune", "--quiet", "origin"],
            timeout=limit,
        )
        if fetch.returncode != 0:
            detail = _rm(fetch.stderr) or _rm(fetch.stdout)
            if "couldn't find remote ref" in detail.lower():
                return UpdateResult(
                    "unavailable",
                    "O repositório remoto ainda não possui branches publicadas.",
                )
            detail = " ".join(detail.split())[:180]
            return UpdateResult(
                "unavailable",
                "Não foi possível consultar o repositório remoto "
                f"(sem internet ou acesso negado). {detail}".strip(),
            )

        branch, target = _remote_branch(base)
        if not _has_remote_branch(base, target):
            return UpdateResult(
                "unavailable",
                f"Branch remota '{target}' não encontrada no repositório.",
            )

        target_commit = _rm(_run_git(base, ["rev-parse", target], timeout=5).stdout)
        head_result = _run_git(base, ["rev-parse", "--verify", "HEAD"], timeout=5)
        unborn = head_result.returncode != 0
        if unborn:
            return _bootstrap_unborn(base, branch, target)

        current_commit = _rm(head_result.stdout)
        if current_commit == target_commit:
            return UpdateResult(
                "up_to_date",
                "O sistema já está na versão mais recente.",
                previous=_short(current_commit),
                current=_short(current_commit),
            )

        ancestor = _run_git(
            base, ["merge-base", "--is-ancestor", "HEAD", target], timeout=10
        )
        if ancestor.returncode != 0:
            ahead = _run_git(
                base, ["merge-base", "--is-ancestor", target, "HEAD"], timeout=10
            )
            if ahead.returncode == 0:
                return UpdateResult(
                    "ahead",
                    "A cópia local está à frente do repositório remoto; nada a baixar.",
                    previous=_short(current_commit),
                    current=_short(current_commit),
                )
            return UpdateResult(
                "diverged",
                "A cópia local e o repositório remoto possuem históricos diferentes. "
                "Resolva manualmente com 'git pull'.",
                previous=_short(current_commit),
                current=_short(target_commit),
            )

        dirty = _run_git(
            base,
            ["status", "--porcelain", "--untracked-files=no"],
            timeout=10,
        )
        if dirty.returncode == 0 and _rm(dirty.stdout):
            return UpdateResult(
                "local_changes",
                "Há alterações locais em arquivos versionados; atualização adiada "
                "para não sobrescrever seu trabalho.",
                previous=_short(current_commit),
                current=_short(target_commit),
            )

        merge = _run_git(base, ["merge", "--ff-only", target], timeout=30)
        if merge.returncode != 0:
            return UpdateResult(
                "error",
                f"Não foi possível aplicar a atualização: {_rm(merge.stderr)}",
                previous=_short(current_commit),
                current=_short(target_commit),
            )
        _run_git(base, ["branch", "--set-upstream-to", target, branch], timeout=5)
        new_commit = _rm(_run_git(base, ["rev-parse", "HEAD"], timeout=5).stdout)
        files = _changed_files(base, current_commit, new_commit)
        return UpdateResult(
            "updated",
            "Atualização baixada e aplicada com sucesso.",
            previous=_short(current_commit),
            current=_short(new_commit),
            files=files,
        )
    except subprocess.TimeoutExpired:
        return UpdateResult(
            "unavailable",
            f"Tempo esgotado ao consultar o Git ({int(limit)}s); o sistema continuará com a versão atual.",
        )
    except FileNotFoundError:
        return UpdateResult(
            "unavailable",
            "Git não encontrado no PATH; a verificação de atualizações foi ignorada.",
        )
    except Exception as exc:  # o sistema nunca deve deixar de iniciar por causa da atualização
        return UpdateResult("error", f"Falha ao verificar atualizações: {exc}")


def format_result(result: UpdateResult) -> list[str]:
    """Linhas prontas para exibição no terminal de inicialização."""
    lines = [f"[SENTINELA] {result.message}"]
    if result.status == "updated" and result.previous and result.current:
        lines.append(f"[SENTINELA] Versão: {result.previous} -> {result.current}")
    elif result.status == "updated" and result.current:
        lines.append(f"[SENTINELA] Versão: {result.current}")
    if result.status == "updated" and result.files:
        preview = ", ".join(result.files[:6])
        extra = f" (+{len(result.files) - 6})" if len(result.files) > 6 else ""
        lines.append(f"[SENTINELA] Arquivos atualizados: {preview}{extra}")
    return lines
