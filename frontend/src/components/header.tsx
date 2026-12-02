"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { Check, Eye, Globe, LogOut, Moon, ShoppingBasket, Sun } from "lucide-react";
import { toast } from "sonner";
import { BRAND_TOAST_MS, BrandToast } from "@/components/brand-toast";
import { Wordmark } from "@/components/logo";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LOCALES, useI18n } from "@/lib/i18n";
import { api, setToken } from "@/lib/api";
import { Switch } from "@/components/ui/switch";
import type { User } from "@/lib/types";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/dashboard", key: "nav.dashboard" },
  { href: "/markets", key: "nav.markets" },
  { href: "/sales", key: "nav.sales" },
  { href: "/categories", key: "nav.categories" },
  { href: "/validacao", key: "nav.validation" },
];

const REVEAL_KEY = "reponto_validacao_visivel";

export function Header({ active }: { active?: string }) {
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme } = useTheme();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [mounted, setMounted] = useState(false);
  const [showValidation, setShowValidation] = useState(false);

  useEffect(() => {
    setMounted(true);
    setShowValidation(sessionStorage.getItem(REVEAL_KEY) === "1");
    if (!sessionStorage.getItem("reponto_token")) {
      router.replace("/login");
      return;
    }
    api.me().then(setUser).catch(() => {});
  }, [router]);

  const toggleValidation = (visible: boolean) => {
    setShowValidation(visible);
    if (visible) sessionStorage.setItem(REVEAL_KEY, "1");
    else sessionStorage.removeItem(REVEAL_KEY);
  };

  const logout = () => {
    setToken(null);
    const firstName = (user?.name ?? "").trim().split(/\s+/)[0];
    const title = firstName ? t("toast.byeName").replace("{name}", firstName) : t("toast.bye");
    toast.custom(() => <BrandToast title={title} subtitle={t("toast.byeSub")} />, { duration: BRAND_TOAST_MS });
    router.push("/login");
  };

  return (
    <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur-lg">
      <div className="container flex h-16 items-center gap-4">
        <button
          onClick={() => router.push("/dashboard")}
          className="flex items-center gap-2 transition-opacity hover:opacity-80"
          aria-label="Reponto"
        >
          <Wordmark />
        </button>

        <nav className="ml-6 hidden items-center gap-1 md:flex">
          {NAV.filter((item) => item.href !== "/validacao" || showValidation).map((item) => (
            <button
              key={item.href}
              onClick={() => router.push(item.href)}
              className={cn(
                "relative rounded-xl px-4 py-2 font-display text-sm font-semibold transition-colors",
                active === item.href
                  ? "bg-primary/10 text-primary dark:bg-primary/20"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground dark:text-foreground/80"
              )}
            >
              {t(item.key)}
            </button>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1.5">
          <Button variant="outline" size="sm" title={t("nav.checkout")} aria-label={t("nav.checkout")} onClick={() => {
            if (process.env.NEXT_PUBLIC_CAIXA_URL) {
              window.location.assign(process.env.NEXT_PUBLIC_CAIXA_URL);
              return;
            }
            const url = new URL("/", window.location.href);
            url.port = "3301";
            window.location.assign(url.href);
          }}>
            <ShoppingBasket className="h-4 w-4" />
            <span className="hidden sm:inline">{t("nav.checkout")}</span>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" title={t("nav.language")}>
                <Globe className="h-5 w-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {LOCALES.map((l) => (
                <DropdownMenuItem
                  key={l.code}
                  onClick={() => setLocale(l.code)}
                  className={cn(locale === l.code && "bg-accent")}
                >
                  <span className="font-mono text-xs font-semibold">{l.short}</span> {l.label}
                  {locale === l.code && <Check className="ml-auto h-4 w-4 text-primary" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            variant="ghost"
            size="icon"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            title={theme === "dark" ? t("theme.light") : t("theme.dark")}
          >
            {mounted && theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="gap-2 rounded-full px-3">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary font-display text-xs font-bold text-primary-foreground">
                  {(user?.name || "?").charAt(0).toUpperCase()}
                </span>
                <span className="hidden max-w-[120px] truncate sm:inline">{user?.name}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{user?.email}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={(e) => e.preventDefault()} className="justify-between gap-6">
                <span className="flex items-center gap-2">
                  <Eye /> {t("nav.validationToggle")}
                </span>
                <Switch checked={showValidation} onCheckedChange={toggleValidation} aria-label={t("nav.validationToggle")} />
              </DropdownMenuItem>
              <DropdownMenuItem onClick={logout}>
                <LogOut /> {t("nav.logout")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
