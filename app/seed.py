"""Dados iniciais: usuários padrão e configurações da loja.

O sistema nasce sem ativos cadastrados. O inventário é criado pelo operador,
manualmente ou pela importação de uma varredura de rede.
"""

from __future__ import annotations

from .database import db, get_settings, utcnow
from .security import hash_password

USERS = [
    {
        "name": "Administrador",
        "username": "admin",
        "password": "admin123",
        "role": "admin",
    },
    {
        "name": "Equipe de TI",
        "username": "tecnico",
        "password": "tecnico123",
        "role": "user",
    },
]


def seed() -> None:
    with db() as conn:
        user_count = conn.execute("SELECT COUNT(*) AS total FROM users").fetchone()["total"]
        if user_count == 0:
            now = utcnow()
            for user in USERS:
                conn.execute(
                    "INSERT INTO users (name, username, password_hash, role, active, created_at) "
                    "VALUES (?, ?, ?, ?, 1, ?)",
                    (
                        user["name"],
                        user["username"],
                        hash_password(user["password"]),
                        user["role"],
                        now,
                    ),
                )

        settings = get_settings(conn)
        if not settings.get("sectors"):
            conn.execute(
                "UPDATE settings SET value = ? WHERE key = 'sectors'",
                ('["Administrativo","Frente de Loja","Depósito","Açougue","Hortifruti",'
                 '"Padaria","TI","CFTV","Estacionamento"]',),
            )
