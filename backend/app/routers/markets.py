import datetime as dt
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy import bindparam, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import Market, MarketEvent, Sale, SaleItem
from app.routers.dep import get_current_user, get_owned_market
from app.schemas import MarketEventIn, MarketEventOut, MarketIn, MarketOut
from app.services import calendario as cal
from app.services import event_suggest
from app.services.clock import LOCAL_TZ_NAME, day_bounds, today_local
from app.services.recommender import recalc_market_products

router = APIRouter(prefix="/markets", tags=["markets"])

CYCLE_DAYS = {"diario": 1, "semanal": 7, "quinzenal": 15, "mensal": 30}


def seed_default_events(db: AsyncSession, market: Market) -> None:
    """Datas comemorativas padrão de um mercado novo (Natal, Ano Novo, Páscoa, Mães, Pais)."""
    for e in cal.default_events(today_local().year):
        db.add(MarketEvent(market_id=market.id, **e))
    market.events_seeded = True


@router.get("", response_model=list[MarketOut])
async def list_markets(user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(Market).where(Market.owner_id == user.id).order_by(Market.created_at.desc())
    )
    return result.scalars().all()


@router.post("", response_model=MarketOut, status_code=201)
async def create_market(payload: MarketIn, user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    unit = payload.cycle_unit.lower().strip()
    days = CYCLE_DAYS.get(unit, payload.replenishment_cycle_days)
    market = Market(
        owner_id=user.id,
        name=payload.name.strip(),
        location=payload.location.strip(),
        customers_per_day=payload.customers_per_day,
        vr_day=payload.vr_day,
        replenishment_cycle_days=days,
        cycle_unit=unit,
    )
    db.add(market)
    await db.flush()
    seed_default_events(db, market)
    await db.commit()
    await db.refresh(market)
    return market


@router.get("/{market_id}", response_model=MarketOut)
async def get_market(market: Market = Depends(get_owned_market)):
    return market


@router.patch("/{market_id}", response_model=MarketOut)
async def update_market(
    payload: MarketIn,
    background: BackgroundTasks,
    market: Market = Depends(get_owned_market),
    db: AsyncSession = Depends(get_db),
):
    unit = payload.cycle_unit.lower().strip()
    days = CYCLE_DAYS.get(unit, payload.replenishment_cycle_days)
    rate_relevant = (
        market.customers_per_day != payload.customers_per_day
        or market.replenishment_cycle_days != days
        or (market.vr_day or 0) != payload.vr_day
    )
    market.name = payload.name.strip()
    market.location = payload.location.strip()
    market.customers_per_day = payload.customers_per_day
    market.vr_day = payload.vr_day
    market.cycle_unit = unit
    market.replenishment_cycle_days = days
    db.add(market)
    await db.commit()
    await db.refresh(market)
    if rate_relevant:
        background.add_task(recalc_market_products, "market_updated", market.id)
    return market


@router.delete("/{market_id}", status_code=204)
async def delete_market(market: Market = Depends(get_owned_market), db: AsyncSession = Depends(get_db)):
    await db.delete(market)
    await db.commit()

@router.get("/{market_id}/events", response_model=list[MarketEventOut])
async def list_market_events(market: Market = Depends(get_owned_market)):
    return sorted(market.events, key=lambda e: (e.month, e.day))


@router.post("/{market_id}/events", response_model=MarketEventOut, status_code=201)
async def create_market_event(
    payload: MarketEventIn,
    background: BackgroundTasks,
    market: Market = Depends(get_owned_market),
    db: AsyncSession = Depends(get_db),
):
    try:
        dt.date(2000, payload.month, payload.day)
    except ValueError:
        raise HTTPException(status_code=400, detail="Data inválida")
    event = MarketEvent(market_id=market.id, name=payload.name.strip(), month=payload.month,
                        day=payload.day, effect=payload.effect)
    db.add(event)
    await db.commit()
    await db.refresh(event)
    background.add_task(recalc_market_products, "market_events", market.id)
    return event


@router.patch("/{market_id}/events/{event_id}", response_model=MarketEventOut)
async def update_market_event(
    event_id: uuid.UUID,
    payload: MarketEventIn,
    background: BackgroundTasks,
    market: Market = Depends(get_owned_market),
    db: AsyncSession = Depends(get_db),
):
    event = await db.get(MarketEvent, event_id)
    if event is None or event.market_id != market.id:
        raise HTTPException(status_code=404, detail="Data comemorativa não encontrada")
    try:
        dt.date(2000, payload.month, payload.day)
    except ValueError:
        raise HTTPException(status_code=400, detail="Data inválida")
    event.name = payload.name.strip()
    event.month = payload.month
    event.day = payload.day
    event.effect = payload.effect
    db.add(event)
    await db.commit()
    await db.refresh(event)
    background.add_task(recalc_market_products, "market_events", market.id)
    return event


@router.delete("/{market_id}/events/{event_id}", status_code=204)
async def delete_market_event(
    event_id: uuid.UUID,
    background: BackgroundTasks,
    market: Market = Depends(get_owned_market),
    db: AsyncSession = Depends(get_db),
):
    event = await db.get(MarketEvent, event_id)
    if event is None or event.market_id != market.id:
        raise HTTPException(status_code=404, detail="Data comemorativa não encontrada")
    await db.delete(event)
    await db.commit()
    background.add_task(recalc_market_products, "market_events", market.id)


@router.get("/{market_id}/event-suggestions")
async def market_event_suggestions(
    market: Market = Depends(get_owned_market),
    db: AsyncSession = Depends(get_db),
):
    """% sugerido para cada data comemorativa, medido nas ocorrências passadas dessa data."""
    today = today_local()
    start = today - dt.timedelta(days=event_suggest.LOOKBACK_DAYS)
    day = func.date(func.timezone(bindparam("app_tz_sug", LOCAL_TZ_NAME, literal_execute=True), Sale.sold_at))
    rows = (
        await db.execute(
            select(day, func.sum(SaleItem.quantity))
            .join(SaleItem, SaleItem.sale_id == Sale.id)
            .where(Sale.market_id == market.id, Sale.status == "completed", Sale.sold_at >= day_bounds(start, start)[0])
            .group_by(day)
        )
    ).all()
    totals = {(d if isinstance(d, dt.date) else dt.date.fromisoformat(str(d))): float(q or 0) for d, q in rows}
    return {
        str(e.id): event_suggest.suggest(totals, e.month, e.day, start, today - dt.timedelta(days=1))
        for e in market.events
    }
