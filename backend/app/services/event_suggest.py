"""Sugestão de efeito para as datas comemorativas do mercado, a partir das vendas
das ocorrências passadas dessa mesma data (ex.: como foi o Natal do ano passado)."""

import datetime as dt
import statistics

MAX_EFFECT = 3.0
MIN_BASE_DAYS = 2
LOOKBACK_DAYS = 1825


def suggest(day_totals: dict[dt.date, float], month: int, day: int, start: dt.date, end: dt.date) -> dict | None:
    """Efeito sugerido = venda do dia ÷ média do mesmo dia da semana nas 4 semanas anteriores."""
    ratios = []
    d = start
    while d <= end:
        if d.month == month and d.day == day:
            base = [day_totals.get(d - dt.timedelta(weeks=w)) for w in range(1, 5)]
            base = [v for v in base if v is not None]
            expected = statistics.mean(base) if len(base) >= MIN_BASE_DAYS else 0.0
            if expected > 0 and d in day_totals:
                ratios.append(day_totals[d] / expected)
        d += dt.timedelta(days=1)
    if not ratios:
        return None
    effect = min(MAX_EFFECT, max(0.0, statistics.median(ratios)))
    return {"effect": round(effect, 3), "n": len(ratios)}


if __name__ == "__main__":
    import sys

    start, end = dt.date(2020, 1, 1), dt.date(2025, 6, 30)
    totals = {}
    d = start
    while d <= end:
        totals[d] = 100.0
        d += dt.timedelta(days=1)

    assert suggest(totals, 6, 12, start, end)["effect"] == 1.0
    assert suggest({}, 6, 12, start, end) is None

    totals[dt.date(2021, 6, 12)] = 300.0
    assert suggest(totals, 6, 12, start, end) == {"effect": 1.0, "n": 6}

    totals = {d: 100.0 for d in totals}
    for y in (2023, 2024, 2025):
        totals[dt.date(y, 6, 12)] = 200.0
    assert suggest(totals, 6, 12, dt.date(2023, 1, 1), dt.date(2025, 6, 30)) == {"effect": 2.0, "n": 3}
    print("ok", file=sys.stderr)
