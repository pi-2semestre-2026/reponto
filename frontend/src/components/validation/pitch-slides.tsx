"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Expand, Info, Minimize2, Play, RotateCcw, TrendingDown, TrendingUp } from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip as ReTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Header } from "@/components/header";
import { PontoDot } from "@/components/ponto-dot";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { chartTooltipProps } from "@/lib/chart-tooltip";
import { fmtMoney, fmtNum } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { labApi, type LabSnapshot } from "@/lib/simulator-api";
import type { Evaluation } from "@/lib/types";
import { cn } from "@/lib/utils";

const TOTAL = 17;
const pct = (v: number | undefined | null, digits = 1) =>
  v === undefined || v === null ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: digits })}%`;

const PRODUCTS = {
  cerveja: { base: 42, pattern: [0.8, 0.5, 0.7, 0.9, 1.35, 1.95, 1.6], cycle: 2, perishable: false },
  pao: { base: 260, pattern: [1, 0.95, 0.95, 0.95, 1, 1.05, 1.2], cycle: 1, perishable: true },
  leite: { base: 28, pattern: [1, 1, 1, 1, 1, 1.05, 0.95], cycle: 7, perishable: false },
} as const;
type ProductKey = keyof typeof PRODUCTS;

const WEEK = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];

function calculate(key: ProductKey, customers: number, observed: number, n: number) {
  const p = PRODUCTS[key];
  const prior = p.base * (customers / 150);
  const alpha = Math.max(0.3, n / (n + 10));
  const rate = alpha * observed + (1 - alpha) * prior;
  const projection = p.pattern.map((i) => rate * i);
  const demand = projection.slice(0, p.cycle).reduce((a, b) => a + b, 0);
  const margin = demand * 0.3;
  const reorder = projection.slice(0, Math.max(1, Math.round(p.cycle * 0.4))).reduce((a, b) => a + b, 0);
  return {
    rate, alpha, projection,
    min: reorder + margin,
    buy: (p.perishable ? 1 : 1.2) * demand + margin,
    max: 2 * demand + margin,
  };
}

function FormulaCard({ label, expr, hint, wide, onOpen }: { label: string; expr: string; hint: string; wide?: boolean; onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      className={cn(
        "group relative rounded-2xl border bg-card px-4 py-3 text-left transition hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        wide && "md:col-span-2"
      )}
    >
      <Info className="absolute right-3 top-3 h-4 w-4 text-muted-foreground/50 transition group-hover:text-primary" />
      <p className="pr-7 text-sm font-semibold transition group-hover:text-primary">{label}</p>
      <pre className="mt-1 overflow-hidden font-mono text-[11px] leading-snug text-muted-foreground">{expr.split("\n")[0]}</pre>
      <span className="mt-1 block text-[10px] uppercase tracking-wide text-muted-foreground/60 group-hover:text-primary/70">{hint}</span>
    </button>
  );
}

const FORMULAS = [
  {
    key: "taxa",
    wide: true,
    expr: "venda por dia = peso da loja × venda da loja + (1 − peso da loja) × venda típica",
    terms: [["venda da loja", "obs"], ["venda típica", "baseline"], ["peso da loja", "alpha"]],
  },
  {
    key: "dia",
    expr: "venda do dia = venda por dia × ritmo do dia × efeito da data",
    terms: [["ritmo do dia", "indice"], ["efeito da data", "efeito"]],
  },
  {
    key: "compra",
    expr: "compra = venda do ciclo + margem",
    terms: [["venda do ciclo", "demanda"], ["margem", "margem"]],
  },
] as const;

function Slide({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[calc(100vh-9rem)] max-w-6xl flex-col justify-center px-6 py-10">
      <h2 className="max-w-5xl font-display text-4xl font-bold leading-tight tracking-tight sm:text-6xl">{title}</h2>
      <div className="mt-10">{children}</div>
    </div>
  );
}

function Big({ value, label, color }: { value: string; label: string; color?: "primary" | "ponto" }) {
  return (
    <div>
      <p className={`font-display text-6xl font-bold leading-none sm:text-8xl ${color === "ponto" ? "text-ponto-ink" : "text-primary"}`}>{value}</p>
      <p className="mt-3 max-w-xs text-sm text-muted-foreground">{label}</p>
    </div>
  );
}

function Compare({ ours, sheet, t }: { ours?: number; sheet?: number; t: (k: string) => string }) {
  const max = Math.max(ours ?? 1, sheet ?? 1);
  return (
    <div className="max-w-2xl space-y-5">
      {[
        { label: t("story.baseline.label"), value: sheet, color: "bg-muted-foreground/50" },
        { label: t("pitch2.model.label"), value: ours, color: "bg-primary" },
      ].map((row) => (
        <div key={row.label}>
          <div className="mb-1 flex justify-between text-sm font-semibold">
            <span>{row.label}</span><span className="font-mono text-2xl">{pct(row.value)}</span>
          </div>
          <div className="h-6 overflow-hidden rounded-full bg-muted">
            <div className={`h-6 rounded-full ${row.color}`} style={{ width: `${((row.value ?? 0) / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Details({ children, t }: { children: ReactNode; t: (k: string) => string }) {
  return (
    <details className="mt-8 max-w-3xl rounded-xl border bg-card p-4">
      <summary className="cursor-pointer text-sm font-semibold">{t("pitch2.details")}</summary>
      <div className="mt-4 overflow-x-auto text-xs">{children}</div>
    </details>
  );
}

function MiniTable({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <Table>
      <TableHeader><TableRow>{head.map((h) => <TableHead key={h} className="text-right first:text-left">{h}</TableHead>)}</TableRow></TableHeader>
      <TableBody>
        {rows.map((r) => <TableRow key={r[0]}>{r.map((c, i) => <TableCell key={i} className={i === 0 ? "text-left" : "text-right font-mono"}>{c}</TableCell>)}</TableRow>)}
      </TableBody>
    </Table>
  );
}

function WalkForward({ t }: { t: (k: string) => string }) {
  return (
    <div className="max-w-3xl space-y-2">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-3">
          <span className="w-24 shrink-0 text-right text-xs text-muted-foreground">
            {t("story.test.round")} {i + 1}
          </span>
          <div className="flex flex-1 gap-1">
            <div className="h-6 rounded bg-muted" style={{ width: `${40 + i * 14}%` }} />
            <div className="h-6 rounded bg-primary" style={{ width: "15%" }} />
          </div>
        </div>
      ))}
      <div className="flex gap-3">
        <span className="w-24 shrink-0" />
        <div className="flex gap-4 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1"><span className="h-3 w-3 rounded bg-muted" /> {t("story.test.train")}</span>
          <span className="flex items-center gap-1"><span className="h-3 w-3 rounded bg-primary" /> {t("story.test.predict")}</span>
        </div>
      </div>
    </div>
  );
}

type LabPoint = {
  day: number;
  demand: number;
  aiForecast: number;
  noaiForecast: number;
  fillAi: number;
  fillSheet: number;
  outAi: boolean;
  outSheet: boolean;
};

const WINDOW = 30;
const LEARNING_DAYS = 7;
const MIN_SPAN = 14;

function labSeries(snap: LabSnapshot | null): LabPoint[] {
  const days = snap?.days ?? [];
  return days.map((d, i) => {
    let demand = 0;
    let ai = 0;
    let noai = 0;
    for (let j = Math.max(0, i - WINDOW + 1); j <= i; j++) {
      demand += days[j].demand;
      ai += days[j].ai_sold;
      noai += days[j].noai_sold;
    }
    return {
      day: d.day + 1,
      demand: d.demand,
      aiForecast: d.ai_forecast,
      noaiForecast: d.noai_forecast,
      fillAi: demand ? (100 * ai) / demand : 0,
      fillSheet: demand ? (100 * noai) / demand : 0,
      outAi: d.ai_sold < d.demand,
      outSheet: d.noai_sold < d.demand,
    };
  });
}

function LabTooltip({
  t,
  active,
  payload,
}: {
  t: (k: string) => string;
  active?: boolean;
  payload?: { payload: LabPoint }[];
}) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-lg border bg-background px-3 py-2 text-xs shadow-md">
      <p className="font-semibold">
        {t("story.sim.tooltipDay")} {p.day}
      </p>
      <p className="mt-1 text-muted-foreground">
        {t("story.sim.bars")}: <span className="font-mono text-foreground">{fmtNum(p.demand)}</span>
      </p>
      {[
        { label: "Reponto", value: p.aiForecast, tone: "text-ponto-ink" },
        { label: t("story.sim.sheet"), value: p.noaiForecast, tone: "text-muted-foreground" },
      ].map((c) => (
        <p key={c.label} className={c.tone}>
          {c.label} {t("story.sim.tooltipForecast")} <span className="font-mono text-foreground">{fmtNum(c.value)}</span> (
          {t("story.sim.tooltipError")} {pct(p.demand ? (100 * Math.abs(c.value - p.demand)) / p.demand : 0, 0)})
        </p>
      ))}
    </div>
  );
}

function LabChart({
  t,
  points,
  height,
}: {
  t: (k: string) => string;
  points: LabPoint[];
  height: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [span, setSpan] = useState<number | null>(null);
  const [end, setEnd] = useState<number | null>(null);
  const total = points.length;
  const viewEnd = Math.min(total, end ?? total);
  const viewStart = span === null ? 0 : Math.max(0, viewEnd - span);
  const view = points.slice(viewStart, Math.min(total, viewStart + (span ?? total)));

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (total < MIN_SPAN) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      const curSpan = span ?? total;
      const anchor = viewStart + ratio * curSpan;
      const next = Math.round(Math.min(total, Math.max(MIN_SPAN, curSpan * (e.deltaY > 0 ? 1.3 : 0.77))));
      const start = Math.min(Math.max(0, anchor - ratio * next), total - next);
      if (next >= total) {
        setSpan(null);
        setEnd(null);
      } else {
        setSpan(next);
        setEnd(start + next);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [span, viewStart, total]);

  return (
    <div ref={box} className={height}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={view} margin={{ top: 22, right: 10, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="day" tick={{ fontSize: 10 }} interval={Math.max(0, Math.floor(view.length / 10))} />
          <YAxis tick={{ fontSize: 10 }} width={40} />
          <ReTooltip content={<LabTooltip t={t} />} />
          <Bar dataKey="demand" name={t("story.sim.bars")} fill="hsl(var(--muted-foreground))" fillOpacity={0.22} />
          <Line dataKey="noaiForecast" name={t("story.sim.forecastSheet")} stroke="hsl(var(--ponto))" strokeDasharray="5 4" strokeWidth={2} dot={false} />
          <Line dataKey="aiForecast" name={t("story.sim.forecastReponto")} stroke="hsl(var(--primary))" strokeWidth={2} dot={false} />
          {span === null && (
            <ReferenceArea x1={1} x2={Math.min(LEARNING_DAYS, view.length)} fill="hsl(var(--muted-foreground))" fillOpacity={0.08} />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function LiveLab({ t }: { t: (k: string) => string }) {
  const [snap, setSnap] = useState<LabSnapshot | null>(null);
  const [days, setDays] = useState(91);
  const [running, setRunning] = useState(false);
  const [zoom, setZoom] = useState(false);
  const sid = useRef<string | null>(null);

  useEffect(() => () => {
    if (sid.current) labApi.remove(sid.current).catch(() => {});
  }, []);

  const run = async () => {
    if (running) return;
    setRunning(true);
    try {
      if (sid.current) await labApi.remove(sid.current).catch(() => {});
      const res = await labApi.create(days);
      sid.current = res.sid;
      let cur = res.snapshot;
      setSnap(cur);
      const chunk = Math.max(1, Math.ceil(days / 60));
      while (!cur.done) {
        cur = (await labApi.step(res.sid, chunk)).snapshot;
        setSnap(cur);
        await new Promise((r) => setTimeout(r, 60));
      }
    } catch {
      setSnap(null);
    } finally {
      setRunning(false);
    }
  };

  const day = snap?.day_index ?? 0;
  const total = snap?.total_days ?? days;
  const points = labSeries(snap);
  const tail = points.slice(-Math.min(WINDOW, points.length));
  const fillAi = tail.reduce((s, p) => s + p.fillAi, 0) / Math.max(1, tail.length);
  const fillSheet = tail.reduce((s, p) => s + p.fillSheet, 0) / Math.max(1, tail.length);
  const outAi = tail.filter((p) => p.outAi).length;
  const outSheet = tail.filter((p) => p.outSheet).length;

  const legend = (
    <div className="flex flex-wrap items-center gap-3 text-[10px] text-muted-foreground">
      <span className="flex items-center gap-1"><span className="h-2.5 w-3 rounded-sm bg-muted-foreground/40" /> {t("story.sim.bars")}</span>
      <span className="flex items-center gap-1"><span className="h-0.5 w-4 rounded bg-primary" /> {t("story.sim.forecastReponto")}</span>
      <span className="flex items-center gap-1"><span className="h-0.5 w-4 border-t border-dashed border-ponto" /> {t("story.sim.forecastSheet")}</span>
      <span className="flex items-center gap-1"><span className="h-2.5 w-3 rounded-sm bg-muted-foreground/15" /> {t("story.sim.learning")}</span>
    </div>
  );

  return (
    <div className="max-w-4xl space-y-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="press" onClick={run} disabled={running}>
          {snap && !running ? <RotateCcw className="mr-2 h-4 w-4" /> : <Play className="mr-2 h-4 w-4" />}
          {running ? `${t("story.sim.running")}...` : t("story.sim.run")}
        </Button>
        <div className="flex items-center gap-1">
          <span className="text-xs text-muted-foreground">{t("story.sim.daysLabel")}</span>
          {[91, 182, 365].map((d) => (
            <button key={d} onClick={() => setDays(d)} disabled={running}
              className={`rounded-lg px-2 py-1 font-mono text-xs font-semibold ${
                d === days ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-accent"
              }`}>
              {d}
            </button>
          ))}
        </div>
        <span className="font-mono text-xs text-muted-foreground">
          {t("story.sim.day").replace("{d}", String(day)).replace("{n}", String(total))}
        </span>
      </div>
      <Progress value={(day / total) * 100} className="h-2" />

      <div className="space-y-2">
        {snap?.products.map((p) => {
          const last = p.history[p.history.length - 1];
          return (
            <div key={p.key} className="grid grid-cols-[8rem_1fr_1fr] items-center gap-3 rounded-xl border bg-card px-4 py-1.5 text-sm">
              <div>
                <p className="font-semibold">{p.name}</p>
                {last && <p className="text-[11px] text-muted-foreground">{t("story.sim.demand")} {fmtNum(last.demand)}</p>}
              </div>
              {[
                { label: "Reponto", sold: last?.ai_sold, stock: last?.ai_stock, out: last?.ai_stockout, tone: "text-ponto-ink" },
                { label: t("story.sim.sheet"), sold: last?.noai_sold, stock: last?.noai_stock, out: last?.noai_stockout, tone: "text-muted-foreground" },
              ].map((c) => (
                <div key={c.label} className="flex items-baseline gap-2">
                  <span className={`w-20 shrink-0 text-xs ${c.tone}`}>{c.label}</span>
                  <span className="font-mono">
                    {c.sold == null ? "—" : fmtNum(c.sold)}
                    <span className="text-muted-foreground">/{last ? fmtNum(last.demand) : "—"}</span>
                  </span>
                  {c.out ? (
                    <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-[10px] font-bold uppercase text-destructive">
                      {t("story.sim.out")}
                    </span>
                  ) : (
                    <span className="text-[10px] text-muted-foreground">{t("story.sim.stock")} {c.stock == null ? "—" : fmtNum(c.stock)}</span>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </div>

      <p className="text-[11px] text-muted-foreground">{t("story.sim.servedInfo")}</p>
      <div className="grid gap-1 text-xs sm:grid-cols-2">
        {[
          { label: t("story.sim.sheet"), fill: fillSheet, out: outSheet, waste: snap?.stores.noai.waste_r, tone: "text-muted-foreground" },
          { label: "Reponto", fill: fillAi, out: outAi, waste: snap?.stores.ai.waste_r, tone: "text-ponto-ink" },
        ].map((c) => (
          <div key={c.label} className="flex items-baseline gap-2 rounded-lg border bg-card px-3 py-1">
            <span className={`w-16 shrink-0 text-[11px] ${c.tone}`}>{c.label}</span>
            <span className="font-mono text-base">{snap ? pct(c.fill) : "—"}</span>
            <span className="text-[11px] text-muted-foreground">
              {snap
                ? `${fmtNum(c.out)} ${t("story.sim.days")} · ${t("story.sim.waste")} ${fmtMoney(c.waste ?? 0)}`
                : t("story.sim.pick")}
            </span>
          </div>
        ))}
      </div>

      {points.length > 1 && (
        <div>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">{t("story.sim.chart")}</p>
              {legend}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-muted-foreground">{t("story.sim.zoomHint")}</span>
              <Button variant="ghost" size="sm" onClick={() => setZoom(true)}>
                <Expand className="mr-1 h-3.5 w-3.5" /> {t("story.sim.expand")}
              </Button>
            </div>
          </div>
          <LabChart t={t} points={points} height="h-24" />
        </div>
      )}

      <Dialog open={zoom} onOpenChange={setZoom}>
        <DialogContent className="max-w-6xl">
          <DialogTitle className="text-sm uppercase tracking-wide text-muted-foreground">{t("story.sim.chart")}</DialogTitle>
          {legend}
          <LabChart t={t} points={points} height="h-[65vh]" />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Live({ t }: { t: (k: string) => string }) {
  const [key, setKey] = useState<ProductKey>("cerveja");
  const [customers, setCustomers] = useState(150);
  const [observed, setObserved] = useState(40);
  const [n, setN] = useState(12);
  const r = calculate(key, customers, observed, n);
  const top = Math.max(...r.projection, 1);

  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <div className="space-y-6">
        <label className="block text-sm font-semibold">{t("pitch.live.product")}
          <select value={key} onChange={(e) => setKey(e.target.value as ProductKey)} className="mt-2 w-full rounded-lg border bg-background px-3 py-3 text-base">
            {(Object.keys(PRODUCTS) as ProductKey[]).map((k) => <option key={k} value={k}>{t(`pitch.live.${k}`)}</option>)}
          </select>
        </label>
        {[
          [t("pitch.live.customers"), customers, 50, 400, 10, setCustomers, ""],
          [t("pitch.live.sales"), observed, 0, 300, 1, setObserved, "/dia"],
          [t("pitch.live.n"), n, 0, 40, 1, setN, ""],
        ].map(([label, value, min, max, step, fn, suffix]) => (
          <label key={label as string} className="block text-sm font-semibold">
            <span className="flex justify-between"><span>{label as string}</span><span className="font-mono text-primary">{(value as number)}{(suffix as string)}</span></span>
            <input type="range" min={min as number} max={max as number} step={step as number} value={value as number}
              onChange={(e) => (fn as (v: number) => void)(Number(e.target.value))} className="mt-2 w-full accent-[hsl(var(--primary))]" />
          </label>
        ))}
        <p className="text-xs text-muted-foreground">{t("pitch2.live.tip")}</p>
      </div>

      <div className="rounded-2xl border bg-card p-6">
        <div className="grid grid-cols-3 gap-4 text-center">
          <div><p className="font-display text-4xl font-bold text-primary">{fmtNum(Math.round(r.min))}</p><p className="text-[11px] uppercase text-muted-foreground">{t("pitch.live.min")}</p></div>
          <div><p className="font-display text-5xl font-bold text-ponto-ink">{fmtNum(Math.round(r.buy))}</p><p className="text-[11px] uppercase text-muted-foreground">{t("pitch.live.buy")}</p></div>
          <div><p className="font-display text-4xl font-bold text-primary">{fmtNum(Math.round(r.max))}</p><p className="text-[11px] uppercase text-muted-foreground">{t("pitch.live.max")}</p></div>
        </div>
        <p className="mt-6 text-center text-sm text-muted-foreground">{t("pitch2.live.alpha")} <strong>{pct(r.alpha * 100, 0)}</strong></p>
        <div className="mt-6 flex h-24 items-end gap-1.5">
          {r.projection.map((v, i) => (
            <div key={i} className="flex flex-1 flex-col items-center gap-1">
              <div className="w-full rounded-t bg-primary" style={{ height: `${Math.max(3, Math.round((v / top) * 80))}px` }} />
              <span className="text-[10px] text-muted-foreground">{WEEK[i]}</span>
            </div>
          ))}
        </div>
        <ul className="mt-6 space-y-2 text-xs text-muted-foreground">
          <li><strong className="text-foreground">{t("pitch.live.min")}:</strong> {t("story.live.min.b")}</li>
          <li><strong className="text-foreground">{t("pitch.live.buy")}:</strong> {t("story.live.buy.b")}</li>
          <li><strong className="text-foreground">{t("pitch.live.max")}:</strong> {t("story.live.max.b")}</li>
        </ul>
      </div>
    </div>
  );
}

export function PitchSlideshow() {
  const { t } = useI18n();
  const [slide, setSlide] = useState(0);
  const [data, setData] = useState<Evaluation | null>(null);
  const [full, setFull] = useState(false);
  const [formula, setFormula] = useState<string | null>(null);
  const selectedFormula = FORMULAS.find((f) => f.key === formula);
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    const poll = async () => {
      try {
        const d = await api.evaluation();
        if (!alive) return;
        setData(d);
        if (d.status === "running" || d.status === "idle") timer = setTimeout(poll, 5000);
      } catch {
        if (alive) timer = setTimeout(poll, 8000);
      }
    };
    poll();
    return () => { alive = false; clearTimeout(timer); };
  }, []);

  const next = useCallback(() => setSlide((s) => Math.min(TOTAL - 1, s + 1)), []);
  const prev = useCallback(() => setSlide((s) => Math.max(0, s - 1)), []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "ArrowRight") next(); if (e.key === "ArrowLeft") prev(); };
    const fs = () => setFull(Boolean(document.fullscreenElement));
    window.addEventListener("keydown", key);
    document.addEventListener("fullscreenchange", fs);
    return () => { window.removeEventListener("keydown", key); document.removeEventListener("fullscreenchange", fs); };
  }, [next, prev]);

  const lg = data?.models?.find((m) => m.key === "lgbm");
  const ma = data?.models?.find((m) => m.key === "ma4");
  const wapeLg = lg?.wape ?? 20.3;
  const wapeMa = ma?.wape ?? 23.3;
  const improvement = data?.improvement_vs_ma4_pct ?? ((wapeMa - wapeLg) / wapeMa) * 100;

  const slides: ReactNode[] = [
    <div key="cover" className="mx-auto flex min-h-[calc(100vh-9rem)] max-w-5xl flex-col justify-center px-6 py-10">
      <PontoDot className="h-14 w-14" />
      <p className="mt-8 text-xs font-bold uppercase tracking-[0.4em] text-ponto-ink">{t("pitch.kicker")}</p>
      <h1 className="mt-6 bg-gradient-to-br from-primary via-primary-deep to-ponto-ink bg-clip-text font-display text-6xl font-bold leading-tight text-transparent sm:text-8xl">
        {t("pitch.cover.title")}
      </h1>
      <p className="mt-8 max-w-2xl text-xl text-muted-foreground">{t("story.cover.sub")}</p>
      <Button className="mt-10 w-fit rounded-full px-8" onClick={next}>{t("pitch.next")} <ArrowRight className="ml-2 h-4 w-4" /></Button>
    </div>,

    <Slide key="problem" title={t("story.problem.title")}>
      <p className="max-w-2xl text-xl text-muted-foreground">{t("story.problem.text")}</p>
      <div className="mt-10 grid gap-6 md:grid-cols-2">
        <div className="rounded-2xl border bg-card p-8">
          <TrendingDown className="h-9 w-9 text-destructive" />
          <p className="mt-4 font-display text-3xl font-bold">{t("story.problem.low.t")}</p>
          <p className="mt-2 text-muted-foreground">{t("story.problem.low.b")}</p>
        </div>
        <div className="rounded-2xl border bg-card p-8">
          <TrendingUp className="h-9 w-9 text-ponto-ink" />
          <p className="mt-4 font-display text-3xl font-bold">{t("story.problem.high.t")}</p>
          <p className="mt-2 text-muted-foreground">{t("story.problem.high.b")}</p>
        </div>
      </div>
    </Slide>,

    <Slide key="solution" title={t("story.solution.title")}>
      <p className="max-w-3xl text-xl text-muted-foreground">{t("story.solution.text")}</p>
      <div className="mt-10 grid gap-6 md:grid-cols-3">
        {[1, 2, 3].map((i) => (
          <div key={i}>
            <p className="font-display text-6xl font-bold text-ponto-ink">{i}</p>
            <p className="mt-2 font-semibold">{t(`story.solution.s${i}`)}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t(`story.solution.s${i}b`)}</p>
          </div>
        ))}
      </div>
    </Slide>,

    <Slide key="how" title={t("story.how.title")}>
      <div className="grid gap-8 md:grid-cols-2">
        {[1, 2, 3, 4].map((i) => (
          <div key={i}>
            <p className="font-display text-5xl font-bold text-ponto-ink">{i}</p>
            <p className="mt-2 text-lg font-semibold">{t(`story.how.${i}t`)}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t(`story.how.${i}b`)}</p>
          </div>
        ))}
      </div>
    </Slide>,

    <Slide key="question" title={t("story.question.title")}>
      <p className="max-w-3xl text-2xl text-muted-foreground">{t("story.question.text")}</p>
    </Slide>,

    <Slide key="baseline" title={t("story.baseline.title")}>
      <p className="max-w-3xl text-xl">{t("story.baseline.text")}</p>
      <div className="mt-10 flex flex-wrap items-end gap-4">
        {[8, 12, 9, 11].map((v, i) => (
          <div key={i} className="flex flex-col items-center gap-2">
            <div className="w-14 rounded-t-lg bg-muted-foreground/40" style={{ height: `${v * 10}px` }} />
            <span className="text-xs text-muted-foreground">sem. {i + 1}</span>
          </div>
        ))}
        <div className="mx-4 text-3xl text-muted-foreground">=</div>
        <div>
          <p className="font-display text-6xl font-bold text-primary">10</p>
          <p className="text-xs uppercase tracking-wide text-muted-foreground">{t("story.baseline.buy")}</p>
        </div>
      </div>
      <p className="mt-10 max-w-3xl text-sm text-muted-foreground">{t("story.baseline.same")}</p>
    </Slide>,

    <Slide key="data" title={t("story.data.title")}>
      <p className="max-w-3xl text-xl text-muted-foreground">{t("story.data.text")}</p>
      <div className="mt-10 flex flex-wrap gap-16">
        <Big value="4.000" label={t("model.m.series")} />
        <Big value="135.383" label={t("model.tier.predictions")} color="ponto" />
      </div>
      <p className="mt-10 max-w-3xl text-sm text-muted-foreground">{t("story.data.note")}</p>
    </Slide>,

    <Slide key="result" title={t("story.result.title")}>
      <Compare ours={wapeLg} sheet={wapeMa} t={t} />
      <div className="mt-8 flex flex-wrap items-end gap-16">
        <Big value="3 p.p." label={t("story.result.abs")} color="ponto" />
        <div>
          <p className="font-display text-4xl font-bold text-primary">−{pct(improvement, 0)}</p>
          <p className="mt-2 max-w-[16rem] text-xs text-muted-foreground">{t("story.result.rel")}</p>
        </div>
      </div>
      <p className="mt-6 max-w-2xl text-sm text-muted-foreground">{t("story.result.pp")}</p>
      <Details t={t}>
        <MiniTable
          head={[t("model.table.model"), "MAE", "MAPE", "WAPE", t("model.table.bias")]}
          rows={[...(data?.models ?? [])].sort((a, b) => a.wape - b.wape).map((m) => [m.name, fmtNum(m.mae), pct(m.mape, 2), pct(m.wape, 2), pct(m.bias, 2)])}
        />
      </Details>
    </Slide>,

    <Slide key="metrics" title={t("story.metrics.title")}>
      <p className="max-w-3xl text-xl text-muted-foreground">{t("story.metrics.intro")}</p>
      <div className="mt-10 grid gap-6 md:grid-cols-2">
        {[
          ["wape", true],
          ["mae", false],
          ["mape", false],
          ["bias", false],
        ].map(([k, main]) => (
          <div key={k as string} className={`rounded-2xl border p-6 ${main ? "border-primary bg-primary/5" : "bg-card"}`}>
            <p className={`font-display text-2xl font-bold ${main ? "text-ponto-ink" : ""}`}>{t(`story.metrics.${k}.t`)}</p>
            <p className="mt-2 text-sm text-muted-foreground">{t(`story.metrics.${k}.b`)}</p>
          </div>
        ))}
      </div>
    </Slide>,

    <Slide key="test" title={t("story.test.title")}>
      <WalkForward t={t} />
      <p className="mt-4 max-w-3xl text-sm text-muted-foreground">{t("story.test.walkflow")}</p>
      <div className="mt-10 grid gap-6 md:grid-cols-3">
        {[
          ["walk", "1"],
          ["tree", "2"],
          ["fair", "3"],
        ].map(([k, n]) => (
          <div key={k}>
            <p className="font-display text-3xl font-bold text-ponto-ink">{n}</p>
            <p className="mt-1 font-semibold">{t(`story.test.${k}.t`)}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t(`story.test.${k}.b`)}</p>
          </div>
        ))}
      </div>
    </Slide>,

    <Slide key="rhythm" title={t("story.rhythm.title")}>
      <p className="max-w-2xl text-xl text-muted-foreground">{t("story.rhythm.text")}</p>
      <div className="mt-10 flex h-40 items-end gap-3">
        {PRODUCTS.cerveja.pattern.map((v, i) => (
          <div key={i} className="flex flex-1 flex-col items-center gap-2">
            <div className="w-full rounded-t-lg bg-primary" style={{ height: `${v * 65}px` }} />
            <span className="text-xs text-muted-foreground">{WEEK[i]}</span>
          </div>
        ))}
      </div>
      <Details t={t}><MiniTable head={[t("model.table.model"), t("model.kpi.wape")]} rows={[
        [t("art.profile.equal"), "22,3%"], [t("art.profile.single"), "16,6%"], [t("art.profile.store"), "12,2%"],
      ]} /></Details>
    </Slide>,

    <Slide key="live" title={t("story.live.title")}>
      <p className="mb-6 max-w-3xl text-lg text-muted-foreground">{t("story.live.text")}</p>
      <Live t={t} />
    </Slide>,

    <Slide key="sim" title={t("story.sim.title")}>
      <p className="max-w-3xl text-lg text-muted-foreground">{t("story.sim.live")}</p>
      <p className="max-w-3xl text-xs text-muted-foreground">{t("story.sim.note")}</p>
      <div className="mt-6"><LiveLab t={t} /></div>
    </Slide>,

    <Slide key="formulas" title={t("story.formulas.title")}>
      <p className="max-w-4xl text-base text-muted-foreground">{t("story.formulas.text")}</p>
      <div className="mt-5 grid gap-2 md:grid-cols-2">
        {FORMULAS.map((f) => (
          <FormulaCard
            key={f.key}
            label={t(`story.formulas.${f.key}`)}
            expr={f.expr}
            hint={t("story.formulas.open")}
            wide={"wide" in f && f.wide}
            onOpen={() => setFormula(f.key)}
          />
        ))}
      </div>
      <Dialog open={!!selectedFormula} onOpenChange={(open) => !open && setFormula(null)}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogTitle>{selectedFormula && t(`story.formulas.${selectedFormula.key}`)}</DialogTitle>
          {selectedFormula && (
            <>
              <DialogDescription>{t(`story.formulas.d.${selectedFormula.key}`)}</DialogDescription>
              <pre className="overflow-x-auto rounded-xl bg-muted/50 p-3 font-mono text-xs leading-relaxed text-ponto-ink">{selectedFormula.expr}</pre>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("story.formulas.col.var")}</TableHead>
                    <TableHead>{t("story.formulas.col.what")}</TableHead>
                    <TableHead>{t("story.formulas.col.source")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {selectedFormula.terms.map(([symbol, term]) => (
                    <TableRow key={term}>
                      <TableCell className="whitespace-nowrap font-mono text-xs text-ponto-ink">{symbol}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{t(`story.formulas.g.${term}`)}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{t(`story.formulas.src.${term}`)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </DialogContent>
      </Dialog>
    </Slide>,

    <Slide key="science" title={t("story.science.title")}>
      <p className="max-w-3xl text-base text-muted-foreground">{t("story.science.text")}</p>
      <div className="mt-6 grid gap-3 md:grid-cols-2">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="rounded-2xl border bg-card p-4">
            <p className="font-mono text-[11px] uppercase tracking-wide text-ponto-ink">{t(`story.science.s${i}.where`)}</p>
            <p className="mt-1.5 font-display text-sm font-bold leading-snug">{t(`story.science.s${i}.what`)}</p>
            <p className="mt-2 text-xs text-muted-foreground">{t(`story.science.s${i}.use`)}</p>
          </div>
        ))}
      </div>
    </Slide>,

    <Slide key="limits" title={t("story.limits.title")}>
      <p className="max-w-3xl text-2xl">{t("story.limits.text")}</p>
      <ul className="mt-8 max-w-3xl list-disc space-y-3 pl-5 text-lg text-muted-foreground">
        <li>{t("story.limits.1")}</li>
        <li>{t("story.limits.2")}</li>
        <li>{t("story.limits.3")}</li>
      </ul>
    </Slide>,

    <Slide key="end" title={t("story.end.title")}>
      <p className="max-w-2xl font-display text-3xl font-semibold">{t("story.end.text")}</p>
      <PontoDot className="mt-10 h-10 w-10" />
    </Slide>,
  ];

  return (
    <div>
      <Header active="/validacao" />
      <div ref={stage} className="min-h-screen bg-background">
        {slides[slide]}
        <div className="sticky bottom-0 border-t bg-background/95 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center gap-3 px-6 py-3">
            <Button variant="outline" size="sm" onClick={prev} disabled={slide === 0}><ArrowLeft className="h-4 w-4" /> {t("pitch.prev")}</Button>
            <Button variant="outline" size="sm" onClick={next} disabled={slide === TOTAL - 1}>{t("pitch.next")} <ArrowRight className="h-4 w-4" /></Button>
            <div className="mx-auto flex gap-1.5">
              {slides.map((_, i) => (
                <button key={i} onClick={() => setSlide(i)} aria-label={`${i + 1}`} className={`h-2 rounded-full transition-all ${i === slide ? "w-6 bg-primary" : "w-2 bg-muted"}`} />
              ))}
            </div>
            <span className="hidden text-xs text-muted-foreground sm:inline">{t("pitch.slide").replace("{n}", String(slide + 1)).replace("{total}", String(TOTAL))}</span>
            <Button variant="ghost" size="icon" onClick={() => {
              if (document.fullscreenElement) document.exitFullscreen();
              else stage.current?.requestFullscreen?.();
            }} title={full ? t("pitch.exit") : t("pitch.present")}>
              {full ? <Minimize2 className="h-4 w-4" /> : <Expand className="h-4 w-4" />}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
