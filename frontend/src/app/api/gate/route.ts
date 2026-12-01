import { NextRequest, NextResponse } from "next/server";

import { GATE_COOKIE, GATE_MAX_AGE_SECONDS, verifyGateToken } from "@/lib/gate-jwt";

// Recebe o token emitido pelo backend (POST /gate) e grava o cookie que o
// middleware usa para liberar as páginas. O token só é gravado se a assinatura
// e a validade conferirem — a rota não aceita "token" inventado.
const GATE_SECRET = process.env.GATE_SECRET ?? "";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
  const token = typeof body?.token === "string" ? body.token : "";

  if (!token || !(await verifyGateToken(token, GATE_SECRET))) {
    return NextResponse.json({ detail: "Token de acesso inválido." }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(GATE_COOKIE, token, {
    path: "/",
    maxAge: GATE_MAX_AGE_SECONDS,
    sameSite: "lax",
    httpOnly: false,
    secure: request.nextUrl.protocol === "https:",
  });
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(GATE_COOKIE, "", { path: "/", maxAge: 0 });
  return response;
}
