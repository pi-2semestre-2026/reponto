"""Calendário comercial brasileiro e efeito por categoria. A referência vem do Favorita; cada produto aprende o próprio efeito com as vendas da loja, encolhido para a referência enquanto há poucas ocorrências."""

import datetime as dt
import logging
import math
import os
import statistics
from functools import lru_cache
from pathlib import Path

logger = logging.getLogger("calendario")

K_PRIOR = 6.0
MAX_DAY_MULT = 3.0
LEARN_LOOKBACK_DAYS = 400

EVENTS: dict[str, tuple[str, str | None, bool]] = {
    "salario": ("Salário (5º dia útil)", "pagamento", False),
    "adiantamento": ("Adiantamento (dia 20)", "pagamento", False),
    "vale": ("VR/VA na conta", "pagamento", False),
    "semana_natal": ("Semana do Natal", "semana_natal", True),
    "vespera_natal": ("Véspera de Natal", "vespera_natal", True),
    "reveillon": ("Réveillon", "reveillon", True),
    "carnaval": ("Carnaval", "carnaval", True),
    "black_friday": ("Black Friday", "black_friday", False),
    "feriado": ("Feriado", "feriado", True),
    "vespera_feriado": ("Véspera de feriado", "vespera_feriado", False),
}


def _holidays(year: int) -> frozenset:
    from app.services.weekly_model import br_national_holidays

    return br_national_holidays(year)


def is_business_day(d: dt.date) -> bool:
    """Dia útil para salário (CLT): segunda a sábado, sem feriado nacional."""
    return d.weekday() < 6 and d not in _holidays(d.year)


def fifth_business_day(year: int, month: int) -> dt.date:
    d, count = dt.date(year, month, 1), 0
    while True:
        if is_business_day(d):
            count += 1
            if count == 5:
                return d
        d += dt.timedelta(days=1)


def _previous_business(d: dt.date) -> dt.date:
    while not is_business_day(d):
        d -= dt.timedelta(days=1)
    return d


def _next_business(d: dt.date) -> dt.date:
    while not is_business_day(d):
        d += dt.timedelta(days=1)
    return d


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> dt.date:
    d = dt.date(year, month, 1)
    d += dt.timedelta(days=(weekday - d.weekday()) % 7)
    return d + dt.timedelta(weeks=n - 1)


@lru_cache(maxsize=128)
def _month_events(year: int, month: int, vr_day: int) -> dict:
    out: dict[dt.date, set] = {}

    def add(day: dt.date, key: str, span: int = 1):
        for i in range(span):
            out.setdefault(day + dt.timedelta(days=i), set()).add(key)

    add(fifth_business_day(year, month), "salario", 3)
    add(_previous_business(dt.date(year, month, 20)), "adiantamento", 2)
    if vr_day:
        last = (dt.date(year + (month == 12), month % 12 + 1, 1) - dt.timedelta(days=1)).day
        add(_next_business(dt.date(year, month, min(vr_day, last))), "vale", 3)
    if month == 12:
        for day in range(18, 24):
            add(dt.date(year, 12, day), "semana_natal")
        add(dt.date(year, 12, 24), "vespera_natal")
        add(dt.date(year, 12, 31), "reveillon")
    from app.services.weekly_model import easter

    e = easter(year)
    if month == 2 or month == 3:
        for i in range(4):
            day = e - dt.timedelta(days=50) + dt.timedelta(days=i)
            if day.month == month:
                add(day, "carnaval")
    if month == 11:
        add(_nth_weekday(year, 11, 4, 4), "black_friday")
    skip = {dt.date(year, 1, 1), dt.date(year, 12, 25),
            easter(year) - dt.timedelta(days=3), easter(year) - dt.timedelta(days=2),
            easter(year) - dt.timedelta(days=1)}
    for h in _holidays(year):
        if h.month == month and h not in skip and not (out.get(h, set()) & {"vespera_natal", "reveillon", "carnaval"}):
            add(h, "feriado")
        before = h - dt.timedelta(days=1)
        if (before.year == year and before.month == month and before not in _holidays(year)
                and before not in skip and not (out.get(before, set()) & {"vespera_natal", "reveillon", "carnaval"})):
            add(before, "vespera_feriado")
    return out


def events_on(day: dt.date, vr_day: int = 0) -> set[str]:
    return set(_month_events(day.year, day.month, int(vr_day or 0)).get(day, set()))


def custom_effect(e: dict) -> float:
    """Efeito da data do mercado; 0 = loja fechada, ausente = 1 (neutro)."""
    return float(e["effect"]) if e.get("effect") is not None else 1.0


def custom_on(day: dt.date, custom: list[dict] | None) -> list[dict]:
    """Datas comemorativas cadastradas pela loja que caem neste dia."""
    return [e for e in (custom or []) if int(e["month"]) == day.month and int(e["day"]) == day.day]


@lru_cache(maxsize=1)
def _reference_table() -> dict:
    path = Path(os.environ.get("DATASET_DIR", "/datasets")) / "favorita" / "eventos.csv"
    table: dict[tuple[str, str], tuple[float, bool]] = {}
    if not path.exists():
        logger.info("eventos.csv ausente: datas comerciais começam neutras")
        return table
    import csv

    with open(path, encoding="utf8") as f:
        for row in csv.DictReader(f):
            table[(row["event"], row["category"])] = (float(row["effect"]), row.get("adopted", "True") == "True")
    return table


def reference_effect(key: str, category: str | None) -> float:
    ref = EVENTS[key][1]
    if ref is None:
        return 1.0
    t = _reference_table()
    for cat in (category, "__all__"):
        hit = t.get((ref, cat))
        if hit is not None:
            return hit[0] if hit[1] else 1.0
    return 1.0


def learn_effects(day_totals: dict, start: dt.date, end: dt.date, category: str | None, vr_day: int = 0,
                  custom: list[dict] | None = None) -> dict:
    """Efeito de cada data para ESTE produto nesta loja, encolhido para a referência.

    1ª passada: só dias com uma data (efeito puro). 2ª passada: dias com duas ou mais datas
    (ex.: feriado que cai no dia do salário) entram com a razão dividida pelo efeito já
    estimado das outras datas. Sem isso, um terço dos feriados do ano se perderia.
    Datas comemorativas da loja ficam fora do aprendizado: o efeito delas é o informado."""
    days = [start + dt.timedelta(days=i) for i in range((end - start).days + 1)]
    custom_days = {d for d in days if custom_on(d, custom)}
    flagged = {d: events_on(d, vr_day) for d in days}
    observations = []
    for d in days:
        evs = flagged[d]
        if not evs or d in custom_days:
            continue
        base = [day_totals.get(d - dt.timedelta(weeks=w), 0.0) for w in range(1, 5)
                if not flagged.get(d - dt.timedelta(weeks=w)) and d - dt.timedelta(weeks=w) >= start
                and d - dt.timedelta(weeks=w) not in custom_days]
        if len(base) < 2:
            continue
        expected = statistics.mean(base)
        if expected <= 0:
            continue
        observations.append((evs, min(5.0, day_totals.get(d, 0.0) / expected)))

    def combine(ratios: dict) -> dict:
        out = {}
        for key in EVENTS:
            ref = reference_effect(key, category)
            obs = ratios.get(key, [])
            n = len(obs)
            effect = (n * statistics.mean(obs) + K_PRIOR * ref) / (n + K_PRIOR) if n else ref
            out[key] = {
                "effect": effect,
                "reference": ref,
                "observed": statistics.mean(obs) if n else None,
                "n": n,
                "source": "loja" if n >= 3 or (n > 0 and ref == 1.0) else ("referencia" if ref != 1.0 else "neutro"),
            }
        return out

    single: dict[str, list[float]] = {}
    for evs, ratio in observations:
        if len(evs) == 1:
            single.setdefault(next(iter(evs)), []).append(ratio)
    first = combine(single)
    ratios: dict[str, list[float]] = {k: list(v) for k, v in single.items()}
    for evs, ratio in observations:
        if len(evs) < 2:
            continue
        for key in evs:
            others = math.prod(first[o]["effect"] for o in evs if o != key)
            if others > 0:
                ratios.setdefault(key, []).append(min(5.0, ratio / others))
    return combine(ratios)


def day_multipliers(start: dt.date, days: int, effects: dict, vr_day: int = 0, model_path: bool = False,
                    custom: list[dict] | None = None) -> list[float]:
    """Multiplicador de cada dia da projeção.

    model_path=True: datas que o modelo semanal já enxerga só redistribuem dentro da semana
    (média 1 na semana seg-dom); as outras multiplicam. Datas da própria loja multiplicam
    sempre, porque o modelo não as conhece."""

    def parts(d):
        known = extra = 1.0
        for key in events_on(d, vr_day):
            eff = effects.get(key, {}).get("effect", 1.0)
            if EVENTS[key][2]:
                known *= eff
            else:
                extra *= eff
        for e in custom_on(d, custom):
            extra *= custom_effect(e)
        return known, extra

    out = []
    for i in range(days):
        d = start + dt.timedelta(days=i)
        known, extra = parts(d)
        if model_path:
            monday = d - dt.timedelta(days=d.weekday())
            week_known = [parts(monday + dt.timedelta(days=j))[0] for j in range(7)]
            mean_known = sum(week_known) / 7
            known = known / mean_known if mean_known > 0 else 1.0
        out.append(max(0.0, min(MAX_DAY_MULT, known * extra)))
    return out


def upcoming(start: dt.date, days: int, effects: dict, vr_day: int = 0,
             custom: list[dict] | None = None) -> list[dict]:
    """Próximas datas (uma linha por data e evento), para a tela."""
    rows = []
    for i in range(days):
        d = start + dt.timedelta(days=i)
        for key in sorted(events_on(d, vr_day)):
            e = effects.get(key, {"effect": 1.0, "source": "neutro", "n": 0})
            rows.append({"date": d.isoformat(), "event": key, "label": EVENTS[key][0], "effect": round(e["effect"], 3),
                         "source": e["source"], "n": e["n"]})
        for e in custom_on(d, custom):
            rows.append({"date": d.isoformat(), "event": f"custom:{e['name']}", "label": e["name"],
                         "effect": round(custom_effect(e), 3), "source": "personalizado", "n": 0})
    return rows


# shortcut: datas móveis não se ajustam sozinhas, reajustar quando virar o ano.
def default_events(year: int) -> list[dict]:
    from app.services.weekly_model import easter

    pascoa = easter(year) - dt.timedelta(days=2)
    maes = _nth_weekday(year, 5, 6, 2)
    pais = _nth_weekday(year, 8, 6, 2)
    return [
        {"name": "Natal", "month": 12, "day": 25, "effect": 0.0},
        {"name": "Ano Novo", "month": 1, "day": 1, "effect": 0.0},
        {"name": "Páscoa", "month": pascoa.month, "day": pascoa.day, "effect": 1.0},
        {"name": "Dia das Mães", "month": maes.month, "day": maes.day, "effect": 1.0},
        {"name": "Dia dos Pais", "month": pais.month, "day": pais.day, "effect": 1.0},
    ]
