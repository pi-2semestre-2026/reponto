"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarDays, Loader2, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { MarketEvent } from "@/lib/types";

const pct = (e: number) => {
  const v = Math.round((e - 1) * 100);
  return v === 0 ? "0%" : `${v > 0 ? "+" : ""}${v}%`;
};

const daysIn = (month: number) => new Date(2024, month, 0).getDate();

export function MarketEventsDialog({
  marketId,
  open,
  onOpenChange,
  onChanged,
}: {
  marketId: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onChanged: () => void;
}) {
  const { t, locale } = useI18n();
  const [events, setEvents] = useState<MarketEvent[] | null>(null);
  const [name, setName] = useState("");
  const [month, setMonth] = useState("1");
  const [day, setDay] = useState("1");
  const [impact, setImpact] = useState("15");
  const [suggestions, setSuggestions] = useState<Record<string, { effect: number; n: number } | null>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const monthName = (m: number) =>
    new Intl.DateTimeFormat(locale === "en" ? "en-US" : "pt-BR", { month: "long" }).format(new Date(2024, m - 1, 1));

  const load = useCallback(() => {
    if (!open) return;
    api.marketEvents(marketId).then(setEvents).catch(() => setEvents([]));
    api.marketEventSuggestions(marketId).then(setSuggestions).catch(() => setSuggestions({}));
  }, [marketId, open]);
  useEffect(() => {
    if (open) {
      setEvents(null);
      load();
    }
  }, [open, load]);

  const dayNumber = Math.min(daysIn(Number(month)), Math.max(1, parseInt(day, 10) || 1));

  const reset = () => {
    setEditingId(null);
    setName("");
    setMonth("1");
    setDay("1");
    setImpact("15");
  };

  const edit = (e: MarketEvent) => {
    setEditingId(e.id);
    setName(e.name);
    setMonth(String(e.month));
    setDay(String(e.day));
    setImpact(String(Math.round((e.effect - 1) * 100)));
  };

  const save = async () => {
    if (!name.trim()) return;
    setSaving(true);
    const body = {
      name: name.trim(),
      month: Number(month),
      day: dayNumber,
      effect: Math.max(0, 1 + (parseFloat(impact.replace(",", ".")) || 0) / 100),
    };
    try {
      if (editingId) await api.updateMarketEvent(marketId, editingId, body);
      else await api.createMarketEvent(marketId, body);
      reset();
      load();
      onChanged();
      toast.success(editingId ? t("toast.updated") : t("market.eventsAdded"));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const applySuggestion = async (e: MarketEvent, effect: number, n: number) => {
    try {
      await api.updateMarketEvent(marketId, e.id, { name: e.name, month: e.month, day: e.day, effect });
      load();
      onChanged();
      toast.success(t("market.eventsSuggested").replace("{pct}", pct(effect)).replace("{n}", String(n)));
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const remove = async (id: string) => {
    try {
      await api.deleteMarketEvent(marketId, id);
      load();
      onChanged();
      toast.success(t("toast.deleted"));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-primary" /> {t("market.eventsTitle")}
          </DialogTitle>
          <DialogDescription>{t("market.eventsHint")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-40 flex-1 space-y-1">
            <Label className="text-xs">{t("market.eventsName")}</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("market.eventsNamePlaceholder")} className="h-9" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t("market.eventsDate")}</Label>
            <div className="flex gap-1">
              <Input
                type="number"
                min={1}
                max={31}
                value={day}
                onChange={(e) => setDay(e.target.value)}
                onBlur={() => setDay(String(dayNumber))}
                className="h-9 w-16"
                aria-label={t("market.eventsDay")}
              />
              <Select value={month} onValueChange={setMonth}>
                <SelectTrigger className="h-9 w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <SelectItem key={m} value={String(m)}>
                      {monthName(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t("market.eventsImpact")}</Label>
            <div className="flex items-center gap-1">
              <Input type="number" value={impact} onChange={(e) => setImpact(e.target.value)} className="h-9 w-20" />
              <span className="text-xs text-muted-foreground">%</span>
            </div>
          </div>
          <Button variant="press" className="h-9" onClick={save} disabled={saving || !name.trim()}>
            {saving ? <Loader2 className="animate-spin" /> : editingId ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {editingId ? t("common.save") : t("market.eventsAdd")}
          </Button>
          {editingId && (
            <Button variant="outline" className="h-9" onClick={reset}>
              <X className="h-4 w-4" /> {t("common.cancel")}
            </Button>
          )}
        </div>

        {events === null ? (
          <Skeleton className="h-32" />
        ) : events.length === 0 ? (
          <p className="rounded-xl bg-muted/50 p-3 text-sm text-muted-foreground">{t("market.eventsEmpty")}</p>
        ) : (
          <div className="rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-28">{t("market.eventsDate")}</TableHead>
                  <TableHead>{t("common.name")}</TableHead>
                  <TableHead className="text-right">{t("market.eventsImpact")}</TableHead>
                  <TableHead className="w-20" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {events.map((e) => (
                  <TableRow key={e.id} className={`group ${editingId === e.id ? "bg-primary/5" : ""}`}>
                    <TableCell className="font-mono text-sm">
                      {String(e.day).padStart(2, "0")}/{String(e.month).padStart(2, "0")}
                    </TableCell>
                    <TableCell className="font-medium">{e.name}</TableCell>
                    <TableCell
                      className={`text-right font-mono text-sm ${
                        e.effect > 1.005 ? "text-emerald-600" : e.effect < 0.995 ? "text-rose-600" : ""
                      }`}
                    >
                      {pct(e.effect)}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1 opacity-60 transition-opacity group-hover:opacity-100">
                        {suggestions[e.id] && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-primary"
                                onClick={() => applySuggestion(e, suggestions[e.id]!.effect, suggestions[e.id]!.n)}
                              >
                                <Sparkles className="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                              {t("market.eventsSuggest")
                                .replace("{pct}", pct(suggestions[e.id]!.effect))
                                .replace("{n}", String(suggestions[e.id]!.n))}
                            </TooltipContent>
                          </Tooltip>
                        )}
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => edit(e)} title={t("common.edit")}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive"
                          onClick={() => remove(e.id)}
                          title={t("market.eventsRemove")}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        <p className="text-xs text-muted-foreground">{t("market.eventsNote")}</p>
      </DialogContent>
    </Dialog>
  );
}
