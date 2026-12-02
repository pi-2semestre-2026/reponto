import { GATE_COOKIE } from "./gate-jwt";

export function gateToken(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${GATE_COOKIE}=([^;]*)`));
  if (!match) return null;
  try {
    const value = decodeURIComponent(match[1]);
    return value ? value : null;
  } catch {
    return null;
  }
}

export function clearGateToken(): void {
  if (typeof document === "undefined") return;
  document.cookie = `${GATE_COOKIE}=; Max-Age=0; path=/`;
}
