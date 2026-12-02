import { NextRequest, NextResponse } from "next/server";

import { GATE_COOKIE, GATE_MAX_AGE_SECONDS, verifyGateToken } from "@/lib/gate-jwt";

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
