"""Portaria: senha única de acesso ao site.

Enquanto ACCESS_PASSWORD estiver preenchida, a API inteira (documentação e
simulador incluídos) só responde a quem apresentar o token assinado emitido por
POST /gate. O token é um JWT HS256 assinado com GATE_SECRET e enviado no
cabeçalho X-Gate-Token; o frontend valida o mesmo token para liberar as páginas.
"""

import datetime as dt
import hmac

import jwt
from fastapi import Header, HTTPException, Request

from app.config import get_settings

settings = get_settings()

# Rotas abertas mesmo com a portaria ligada: o healthcheck do container e a
# própria rota de desbloqueio (que não vaza nada além de "senha certa ou não").
OPEN_PATHS = {"/health", "/gate"}
GATE_CODE = "gate_required"


def gate_enabled() -> bool:
    return bool(settings.ACCESS_PASSWORD)


def password_matches(password: str) -> bool:
    """Compara em tempo constante (evita descobrir a senha medindo o tempo)."""
    return hmac.compare_digest(
        password.encode("utf-8", "surrogatepass"),
        settings.ACCESS_PASSWORD.encode("utf-8"),
    )


def create_gate_token() -> str:
    now = dt.datetime.now(dt.timezone.utc)
    payload = {
        "gate": 1,
        "iat": now,
        "exp": now + dt.timedelta(minutes=settings.GATE_TOKEN_EXPIRE_MINUTES),
    }
    return jwt.encode(payload, settings.GATE_SECRET, algorithm="HS256")


def decode_gate_token(token: str) -> bool:
    try:
        payload = jwt.decode(
            token,
            settings.GATE_SECRET,
            algorithms=["HS256"],
            options={"require": ["exp"]},
        )
    except Exception:
        return False
    return payload.get("gate") == 1


async def require_gate(
    request: Request,
    x_gate_token: str | None = Header(default=None, alias="X-Gate-Token"),
) -> None:
    """Dependency global: barra tudo que não estiver liberado pela portaria."""
    if not gate_enabled():
        return
    if request.url.path in OPEN_PATHS:
        return
    if x_gate_token and decode_gate_token(x_gate_token):
        return
    raise HTTPException(
        status_code=403,
        detail={"code": GATE_CODE, "message": "Informe a senha de acesso para continuar."},
    )
