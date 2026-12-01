import asyncio
import time
from collections import defaultdict, deque

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from app.gate import create_gate_token, gate_enabled, password_matches

router = APIRouter(prefix="/gate", tags=["gate"])

# Freio simples contra força bruta: 5 erros por IP em 5 minutos.
# Fica em memória de propósito (uma instância do uvicorn, processo único).
_WINDOW_SECONDS = 300.0
_MAX_FAILURES = 5
_MAX_TRACKED_IPS = 10_000
_failures: dict[str, deque[float]] = defaultdict(deque)


def _client_key(request: Request) -> str:
    # Atrás do Traefik/nginx o IP real vem no X-Forwarded-For. Ele é falsificável,
    # mas o limite é só um atraso extra — a comparação de senha continua forte.
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip() or "?"
    return request.client.host if request.client else "?"


def _blocked(key: str) -> bool:
    now = time.monotonic()
    failures = _failures[key]
    while failures and now - failures[0] > _WINDOW_SECONDS:
        failures.popleft()
    return len(failures) >= _MAX_FAILURES


def _register_failure(key: str) -> None:
    if len(_failures) > _MAX_TRACKED_IPS:
        _failures.clear()
    _failures[key].append(time.monotonic())


class GateIn(BaseModel):
    password: str = Field(min_length=1, max_length=256)


class GateOut(BaseModel):
    gate_token: str


@router.post("", response_model=GateOut)
async def unlock(payload: GateIn, request: Request):
    if not gate_enabled():
        raise HTTPException(status_code=409, detail="A senha de acesso está desativada.")
    key = _client_key(request)
    if _blocked(key):
        raise HTTPException(
            status_code=429,
            detail="Muitas tentativas. Espere alguns minutos e tente de novo.",
            headers={"Retry-After": str(int(_WINDOW_SECONDS))},
        )
    if not password_matches(payload.password):
        _register_failure(key)
        # Atraso fixo: encarece o teste de senhas em massa.
        await asyncio.sleep(0.25)
        raise HTTPException(status_code=401, detail="Senha incorreta.")
    _failures.pop(key, None)
    return GateOut(gate_token=create_gate_token())
