"""Mercado de exemplo: um ano de vendas de um mercadinho brasileiro + validação do modelo.

Gera o histórico diário de 13 produtos com padrão de dia da semana, sazonalidade de mês,
calendário comercial (as mesmas datas e efeitos que o app usa), ruído e dias de ruptura.
Depois valida o mesmo cérebro do app (`simulator.brain`, caminho regra + modelo semanal)
contra a planilha (média móvel de 4 semanas), semana a semana, no formato walk-forward.

Uso (raiz do repo, com o backend de pé):
  podman exec -i reponto_backend_1 python - --out /tmp/mercado < scripts/mercado_exemplo.py
  # ou, fora do container, se houver modelo e datasets locais:
  PYTHONPATH=backend DATASET_DIR=$PWD/datasets python scripts/mercado_exemplo.py --out /tmp/mercado
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import math
import random
from pathlib import Path

import os

from app.services import calendario as cal
from app.services import weekly_model as wm
from app.services.ml import rate_model
from simulator.brain import SimRecommender

CUSTOMERS = 220
NOISE = 0.22
STOCKOUT_SHARE = 0.06
WARMUP_WEEKS = 8
YEAR_END = dt.date(2026, 11, 30)

PRODUCTS = [
    ("pao", "Pão Francês", "Padaria", 240.0, 0.90, 0.45, 1, True, [1.00, 0.95, 0.95, 0.96, 1.00, 1.05, 1.20]),
    ("leite", "Leite Integral 1L", "Laticínios e Ovos", 26.0, 5.49, 4.30, 7, False, [1.00, 1.00, 1.02, 1.02, 1.00, 1.06, 0.95]),
    ("cerveja", "Cerveja Lata 350ml", "Bebidas", 42.0, 3.99, 2.80, 2, False, [0.80, 0.50, 0.70, 0.90, 1.35, 1.95, 1.60]),
    ("refri", "Refrigerante 2L", "Bebidas", 22.0, 8.99, 6.20, 7, False, [0.90, 0.80, 0.85, 0.95, 1.15, 1.45, 1.25]),
    ("arroz", "Arroz Tipo 1 5kg", "Mercearia", 6.0, 28.90, 24.00, 15, False, [1.05, 1.00, 0.98, 1.00, 1.05, 1.10, 0.85]),
    ("feijao", "Feijão Carioca 1kg", "Mercearia", 8.0, 8.49, 6.50, 15, False, [1.05, 1.00, 0.98, 1.00, 1.05, 1.10, 0.85]),
    ("oleo", "Óleo de Soja 900ml", "Mercearia", 9.0, 7.99, 6.20, 15, False, [1.05, 1.00, 0.98, 1.00, 1.05, 1.10, 0.85]),
    ("acucar", "Açúcar Refinado 1kg", "Mercearia", 7.0, 4.49, 3.40, 15, False, [1.05, 1.00, 0.98, 1.00, 1.05, 1.10, 0.85]),
    ("banana", "Banana Prata (kg)", "Hortifrúti", 34.0, 6.99, 4.50, 3, True, [1.05, 1.10, 0.95, 1.10, 0.95, 1.00, 0.85]),
    ("tomate", "Tomate (kg)", "Hortifrúti", 21.0, 8.99, 6.00, 3, True, [1.05, 1.10, 0.95, 1.10, 0.95, 1.00, 0.85]),
    ("frango", "Frango Inteiro (kg)", "Carnes e Aves", 17.0, 19.90, 15.50, 2, True, [0.90, 0.90, 0.95, 1.00, 1.10, 1.25, 1.15]),
    ("sabao", "Sabão em Pó 1kg", "Limpeza", 4.0, 15.90, 12.50, 30, False, [1.00, 1.00, 1.00, 1.00, 1.05, 1.10, 0.85]),
    ("papel", "Papel Higiênico 12un", "Higiene e Beleza", 5.0, 22.90, 18.00, 30, False, [1.00, 1.00, 1.00, 1.00, 1.05, 1.10, 0.85]),
]

SEASON = {1: 0.92, 2: 0.95, 3: 0.98, 4: 1.00, 5: 1.00, 6: 1.02,
          7: 0.97, 8: 1.00, 9: 1.00, 10: 1.02, 11: 1.03, 12: 1.12}


def normalized(pattern: list[float]) -> list[float]:
    mean = sum(pattern) / 7
    return [v / mean for v in pattern]


def poisson(rng: random.Random, lam: float) -> int:
    if lam <= 0:
        return 0
    return max(0, int(round(rng.gauss(lam, math.sqrt(lam)))))


def calendar_mult(category: str, day: dt.date, vr_day: int = 10) -> float:
    """Mesmo calendário do app: só as datas adotadas na validação têm efeito ≠ 1."""
    mult = 1.0
    for key in cal.events_on(day, vr_day):
        mult *= cal.reference_effect(key, category)
    return mult


def generate(seed: int = 7, days: int = 365) -> tuple[dict[str, dict[dt.date, float]], list[dt.date]]:
    rng = random.Random(seed)
    end = YEAR_END
    start = end - dt.timedelta(days=days - 1)
    dates = [start + dt.timedelta(days=i) for i in range(days)]
    series: dict[str, dict[dt.date, float]] = {}
    for key, _name, category, base, _price, _cost, _cycle, perishable, pattern in PRODUCTS:
        idx = normalized(pattern)
        stockout_days = {d for d in dates if rng.random() < (STOCKOUT_SHARE * (1.5 if perishable else 1.0))}
        level, level_by_day = 1.0, {}
        for i, d in enumerate(dates):
            if i % 30 == 0 and i:
                level = min(1.35, max(0.75, level * rng.gauss(1.0, 0.035)))
            level_by_day[d] = level
        shocks: dict[dt.date, float] = {}
        for w in rng.sample(range(len(dates) // 7), 5):
            mult = rng.choice([1.6, 1.8, 0.6, 0.7, 1.4])
            for d in dates[w * 7:(w + 1) * 7]:
                shocks[d] = mult
        out: dict[dt.date, float] = {}
        for d in dates:
            lam = (base * idx[d.weekday()] * SEASON[d.month] * level_by_day[d] * shocks.get(d, 1.0)
                   * calendar_mult(category, d) * math.exp(rng.gauss(0.0, NOISE)))
            demand = poisson(rng, lam)
            sold = demand if d not in stockout_days else int(round(demand * 0.8))
            out[d] = float(sold) if not perishable else round(sold * 1.0, 1)
        series[key] = out
    return series, dates


def write_csvs(out: Path, series: dict[str, dict[dt.date, float]], dates: list[dt.date]) -> tuple[Path, Path]:
    out.mkdir(parents=True, exist_ok=True)
    sales = out / "vendas_pdv_mercado_exemplo.csv"
    with sales.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(["Data", "Hora", "Cupom", "Código", "Descrição", "Un", "Qtde", "Vlr. Unit.", "Vlr. Total"])
        coupon = 10000
        rng = random.Random(42)
        for d in dates:
            for key, name, _cat, _base, price, _cost, _cycle, _per, _pat in PRODUCTS:
                qty = series[key][d]
                if qty <= 0:
                    continue
                parts = min(4, max(1, int(round(qty / 6)))) if qty >= 2 else 1
                cuts = sorted(rng.uniform(0.15, 0.85) for _ in range(parts - 1))
                shares = [b - a for a, b in zip([0.0] + cuts, cuts + [1.0])]
                for share in shares:
                    piece = round(qty * share, 1)
                    if piece <= 0:
                        continue
                    coupon += 1
                    hour = rng.randint(7, 20)
                    total = round(piece * price, 2)
                    w.writerow([d.strftime("%d/%m/%Y"), f"{hour:02d}:{rng.randint(0, 59):02d}:00", coupon,
                                key.upper(), name, "UN", f"{piece:.1f}".replace(".", ","),
                                f"{price:.2f}".replace(".", ","), f"{total:.2f}".replace(".", ",")])
    catalog = out / "cadastro_mercado_exemplo.csv"
    with catalog.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(["Código", "Descrição", "Un", "Preço Venda", "Preço Custo", "Estoque Atual", "Grupo"])
        for key, name, cat, base, price, cost, cycle, _per, _pat in PRODUCTS:
            stock = round(base * cycle * 1.5, 1)
            w.writerow([key.upper(), name, "UN", f"{price:.2f}".replace(".", ","),
                        f"{cost:.2f}".replace(".", ","), f"{stock:.1f}".replace(".", ","), cat])
    return sales, catalog


def prepare_models() -> None:
    """Carrega os modelos como o boot do backend faz; sem eles a validação cai no caminho regra."""
    import csv

    path = Path(os.environ.get("DATASET_DIR", "/datasets")) / "favorita" / "perfil_diario.csv"
    rows = []
    if path.exists():
        with path.open(encoding="utf8") as f:
            rows = [{"family": r["category"], "month": int(r["month"]), "weekday": int(r["weekday"]),
                     "size_bucket": int(r["size_bucket"]), "avg_sales_per_tx": float(r["index"])}
                    for r in csv.DictReader(f)]
    from app.config import get_settings

    rate_model.ensure(get_settings().ML_MODEL_PATH, rows)
    print("modelo semanal carregado:", wm.weekly_model.load(), "| sazonal:", rate_model.booster is not None)


def validate(series: dict[str, dict[dt.date, float]], dates: list[dt.date], val_weeks: int = 0) -> None:
    """Walk-forward semanal: previsão de segunda a domingo, refeita a cada segunda."""
    brains = {
        key: SimRecommender(CUSTOMERS, cycle_days=7, vr_day=10)
        for key, *_ in PRODUCTS
    }
    specs = {p[0]: p for p in PRODUCTS}
    store_total = {d: sum(series[k][d] for k, *_ in PRODUCTS) for d in dates}

    stats = {k: {"n": 0, "abs_ai": 0.0, "abs_ma": 0.0, "err_ai": 0.0, "err_ma": 0.0, "act": 0.0, "wins": 0}
             for k, *_ in PRODUCTS}
    sources: dict[str, dict[str, int]] = {k: {} for k, *_ in PRODUCTS}
    first = WARMUP_WEEKS * 7
    if val_weeks:
        first = max(first, len(dates) - val_weeks * 7 - 7)
    for i in range(first, len(dates) - 7, 7):
        week_start, week = dates[i], dates[i:i + 7]
        for key, name, category, _base, price, cost, cycle, _per, _pat in PRODUCTS:
            hist = {d: (series[key][d], max(1, round(series[key][d] / 2))) for d in dates[:i] if series[key][d] > 0}
            product = {"category": category, "price": price, "cost": cost, "name": name}
            rec = brains[key].recommend(product, hist, week_start, stock=0.0, store_history=store_total, sold_out=None)
            sources[key][rec.get("forecast_source", "regra")] = sources[key].get(rec.get("forecast_source", "regra"), 0) + 1
            ai = rec["final_rate"] * 7
            past = [series[key][d] for d in dates[max(0, i - 28):i]]
            ma = (sum(past) / len(past)) * 7 if past else 0.0
            actual = sum(series[key][d] for d in week)
            s = stats[key]
            s["n"] += 1
            s["abs_ai"] += abs(ai - actual)
            s["abs_ma"] += abs(ma - actual)
            s["err_ai"] += ai - actual
            s["err_ma"] += ma - actual
            s["act"] += actual
            s["wins"] += 1 if abs(ai - actual) < abs(ma - actual) else 0

    def wape(a, b):
        return 100 * a / b if b else 0.0

    total = {k: sum(v[k] for v in stats.values()) for k in ("abs_ai", "abs_ma", "err_ai", "err_ma", "act", "wins", "n")}
    print(f"\nValidação walk-forward, {total['n'] // len(PRODUCTS)} semanas por produto, horizonte de 1 semana")
    print(f"{'produto':<24}{'WAPE Reponto':>14}{'WAPE planilha':>15}{'viés Reponto':>15}")
    for key, _name, *_ in PRODUCTS:
        s = stats[key]
        print(f"{key:<24}{wape(s['abs_ai'], s['act']):>13.1f}%{wape(s['abs_ma'], s['act']):>14.1f}%{100 * s['err_ai'] / s['act']:>14.1f}%")
    print("-" * 68)
    print(f"{'TOTAL':<24}{wape(total['abs_ai'], total['act']):>13.1f}%{wape(total['abs_ma'], total['act']):>14.1f}%"
          f"{100 * total['err_ai'] / total['act']:>14.1f}%")
    print(f"vence a planilha em {100 * total['wins'] / (total['n']):.0f}% dos produtos/semana")
    model_weeks = sum(v.get("modelo", 0) for v in sources.values())
    print(f"semanas previstas pelo modelo semanal: {model_weeks} de {total['n']}")

    assert total["act"] > 0, "série vazia"
    assert all(v >= 0 for k, *_ in PRODUCTS for v in series[k].values()), "venda negativa"
    assert set(series) == {p[0] for p in PRODUCTS}, "produto faltando na série"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="datasets/mercado_exemplo")
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--days", type=int, default=365)
    ap.add_argument("--val-weeks", type=int, default=0)
    args = ap.parse_args()
    prepare_models()
    series, dates = generate(args.seed, args.days)
    sales, catalog = write_csvs(Path(args.out), series, dates)
    print(f"{len(dates)} dias · {len(PRODUCTS)} produtos · {sum(1 for _ in open(sales)) - 1} linhas de venda")
    print(f"arquivos: {sales} e {catalog}")
    validate(series, dates, args.val_weeks)


if __name__ == "__main__":
    main()
