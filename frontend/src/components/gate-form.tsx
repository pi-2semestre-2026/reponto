"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Lock } from "lucide-react";
import { Wordmark } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

export function GateForm({ next }: { next: string }) {
  const router = useRouter();
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const { gate_token } = await api.unlockGate(password);
      const stored = await fetch("/api/gate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: gate_token }),
        cache: "no-store",
      });
      if (!stored.ok) throw new Error(t("gate.error"));
      setPassword("");
      router.replace(next);
      router.refresh();
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : t("gate.error");
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-md animate-fade-in-up">
        <div className="mb-8 flex flex-col items-center gap-3">
          <Wordmark markClassName="h-10 w-10" className="[&>span:last-child]:text-2xl" />
        </div>

        <Card>
          <CardHeader className="text-center">
            <span className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Lock className="h-6 w-6" strokeWidth={2.25} />
            </span>
            <CardTitle className="text-2xl">{t("gate.title")}</CardTitle>
            <CardDescription>{t("gate.subtitle")}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="gate-password">{t("gate.password")}</Label>
                <Input
                  id="gate-password"
                  type="password"
                  autoComplete="current-password"
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              {error && (
                <p role="alert" className="text-sm font-semibold text-destructive">
                  {error}
                </p>
              )}
              <Button variant="press" size="lg" className="w-full" type="submit" disabled={loading}>
                {loading && <Loader2 className="animate-spin" />}
                {t("gate.submit")}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
