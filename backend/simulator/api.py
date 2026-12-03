"""Admin game API — /admin/simulator.

Mounted optionally (see mount.py). Requires the same Bearer auth as the
rest of the app, but never touches user data: sessions live in memory.
"""

import asyncio
import datetime as dt

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.database import SessionLocal
from app.routers.dep import get_current_user
from app.services.categorizer import get_categories, keyword_categorize, llm_categorize
from app.services.clock import today_local
from app.services.ml import rate_model
from app.services.seed_data import DEFAULT_CATEGORY_NAME
from app.services import weekly_model as wm
from simulator import store
from simulator.brain import SimRecommender
from simulator.engine import SimulationEngine
from simulator.lab import LAB_PRODUCTS, LAB_VR_DAY, LabEngine, normalized
from simulator.llm import coach_report
from simulator.metrics import full_report
from simulator.scenarios import CUSTOM_MAX_PRODUCTS, SCENARIOS

router = APIRouter(prefix="/admin/simulator", tags=["simulator"])


class CustomProductIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    quantity: float = Field(ge=0, le=100_000)
    price: float | None = Field(default=None, gt=0, le=100_000)


class CreateIn(BaseModel):
    scenario: str = "bairro"
    days: int = Field(default=90, ge=7, le=1095)
    cycle_days: int = Field(default=7, ge=1, le=30)
    seed: int | None = None
    products: list[CustomProductIn] | None = Field(default=None, max_length=CUSTOM_MAX_PRODUCTS)


async def _categorize_custom(products: list[CustomProductIn]) -> list[dict]:
    """Same flow as the real app (keywords -> LLM -> default), but read-only:
    a category the LLM invents here is NOT saved — the game never touches
    user data."""
    async with SessionLocal() as session:
        categories = await get_categories(session)

    async def one(p: CustomProductIn) -> dict:
        name = p.name.strip()
        cat = keyword_categorize(name, categories) or await llm_categorize(name, categories)
        return {
            "name": name,
            "quantity": p.quantity,
            "price": p.price,
            "category": cat.name if cat else DEFAULT_CATEGORY_NAME,
        }

    return await asyncio.gather(*(one(p) for p in products))


class StepIn(BaseModel):
    days: int = Field(default=1, ge=1, le=90)


def _engine_or_404(sid: str) -> SimulationEngine:
    engine = store.get(sid)
    if engine is None:
        raise HTTPException(status_code=404, detail="Partida não encontrada (expirada?)")
    return engine


@router.get("/scenarios")
async def list_scenarios(user=Depends(get_current_user)):
    return [
        {
            "key": s.key,
            "name": s.name,
            "description": s.description,
            "customers_per_day": s.customers_per_day,
            "products": len(s.product_keys),
        }
        for s in SCENARIOS.values()
    ]


@router.post("/sessions")
async def create_session(payload: CreateIn, user=Depends(get_current_user)):
    custom = await _categorize_custom(payload.products) if payload.products else None
    try:
        engine = SimulationEngine(
            scenario_key=payload.scenario,
            days=payload.days,
            cycle_days=payload.cycle_days,
            seed=payload.seed,
            custom_products=custom,
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    sid = store.create(engine)
    return {"sid": sid, "snapshot": engine.snapshot()}


@router.post("/sessions/{sid}/step")
async def step(sid: str, payload: StepIn, user=Depends(get_current_user)):
    engine = _engine_or_404(sid)
    reports = []
    for _ in range(payload.days):
        if engine.done:
            break
        reports.append(engine.step())
    return {"reports": reports, "snapshot": engine.snapshot()}


@router.get("/sessions/{sid}")
async def get_session(sid: str, user=Depends(get_current_user)):
    engine = _engine_or_404(sid)
    return {"sid": sid, "snapshot": engine.snapshot()}


@router.get("/sessions/{sid}/report")
async def get_report(sid: str, user=Depends(get_current_user)):
    engine = _engine_or_404(sid)
    if not engine.done and engine.day_index == 0:
        raise HTTPException(status_code=400, detail="Jogue alguns dias antes de pedir o relatório")
    report = full_report(engine)
    report["config"] = {
        "scenario": engine.scenario_name,
        "customers_per_day": engine.customers_per_day,
        "days": engine.day_index,
        "cycle_days": engine.cycle_days,
        "seed": engine.seed,
    }
    coach = await coach_report(report)
    return {"report": report, "coach": coach}


@router.delete("/sessions/{sid}")
async def delete_session(sid: str, user=Depends(get_current_user)):
    return {"ok": store.delete(sid)}




class LabCreateIn(BaseModel):
    seed: int | None = None
    days: int = Field(default=91, ge=28, le=365)


class LabShiftIn(BaseModel):
    kind: str


class WhatIfIn(BaseModel):
    product: str
    customers_per_day: int = Field(default=150, ge=10, le=5000)
    observed_per_day: float = Field(default=0, ge=0, le=100_000)
    n_sales: int = Field(default=0, ge=0, le=180)


LAB_WHATIF = {p["key"]: p for p in LAB_PRODUCTS}


def _lab_or_404(sid: str) -> LabEngine:
    engine = store.get(sid)
    if not isinstance(engine, LabEngine):
        raise HTTPException(status_code=404, detail="Demonstração não encontrada (expirada?)")
    return engine


@router.post("/lab/what-if")
async def lab_what_if(payload: WhatIfIn, user=Depends(get_current_user)):
    product = LAB_WHATIF.get(payload.product)
    if product is None:
        raise HTTPException(status_code=422, detail="produto desconhecido")

    today = today_local()
    cycle = int(product["cycle_days"])
    observed = float(payload.observed_per_day)
    n = int(payload.n_sales)

    recommender = SimRecommender(payload.customers_per_day, cycle, vr_day=LAB_VR_DAY)
    history: dict[dt.date, tuple[float, int]] = {}
    pattern = normalized(product["pattern"])
    if n > 0 and observed > 0:
        raw = {
            today - dt.timedelta(days=i + 1): (observed * pattern[(today - dt.timedelta(days=i + 1)).weekday()], 1)
            for i in range(n)
        }
        raw_rate, _, _ = recommender.observed_rate(raw, today, 0.0)
        scale = observed / raw_rate if raw_rate > 0 else 1.0
        history = {day: (qty * scale, n_tx) for day, (qty, n_tx) in raw.items()}

    stock = observed * cycle if n == 0 else 0.0

    rec = recommender.recommend(
        product,
        history,
        today,
        stock,
        store_history=None,
        sold_out=set(),
    )
    weekday_sales = [rec["final_rate"] * index for index in rec["weekday_index"]]

    return {
        "product": product["key"],
        "name": product["name"],
        "category": product["category"],
        "cycle_days": cycle,
        "perishable": bool(product["perishable"]),
        "customers_per_day": payload.customers_per_day,
        "observed_per_day": round(observed, 2),
        "n_sales": rec["n_sales"],
        "today": today.isoformat(),
        "weekday": today.weekday(),
        "prior_rate": round(rec["prior_rate"], 3),
        "prior_source": rec["prior_source"],
        "observed_rate": round(rec["observed_rate"], 3),
        "observed_source": "vendas" if rec["n_sales"] > 0 else "estoque/ciclo",
        "alpha": round(rec["alpha"], 3),
        "final_rate": round(rec["final_rate"], 3),
        "seasonal_factor": rec["seasonal_factor"],
        "forecast_source": rec["forecast_source"],
        "model_weeks": rec["model_weeks"],
        "confidence": rec["confidence"],
        "safety_method": rec["safety_method"],
        "safety_stock": round(rec["safety_stock"], 2),
        "service_level": rec["service_level"],
        "weekday_index": [round(v, 3) for v in rec["weekday_index"]],
        "weekday_sales": [round(v, 2) for v in weekday_sales],
        "min": round(rec["min_stock"], 1),
        "buy": round(rec["recommended_quantity"], 1),
        "max": round(rec["max_stock"], 1),
        "model_ready": rate_model.ready,
        "weekly_ready": wm.weekly_model.ready,
    }


@router.post("/lab")
async def create_lab(payload: LabCreateIn, user=Depends(get_current_user)):
    engine = LabEngine(seed=payload.seed, days=payload.days)
    sid = store.create(engine)
    return {"sid": sid, "snapshot": engine.snapshot()}


@router.post("/lab/{sid}/step")
async def step_lab(sid: str, payload: StepIn, user=Depends(get_current_user)):
    engine = _lab_or_404(sid)
    for _ in range(payload.days):
        if engine.done:
            break
        engine.step()
    return {"snapshot": engine.snapshot()}


@router.post("/lab/{sid}/shift")
async def shift_lab(sid: str, payload: LabShiftIn, user=Depends(get_current_user)):
    engine = _lab_or_404(sid)
    try:
        event = engine.apply_shift(payload.kind)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"event": event, "snapshot": engine.snapshot()}


@router.delete("/lab/{sid}")
async def delete_lab(sid: str, user=Depends(get_current_user)):
    return {"ok": store.delete(sid)}
