import { NextRequest, NextResponse } from "next/server";

import { GATE_COOKIE, verifyGateToken } from "@/lib/gate-jwt";

// Portaria do site: sem cookie de acesso válido, nenhuma página é entregue.
// A senha é conferida pelo backend (POST /gate); o cookie guarda o token
// assinado por ele — o middleware só valida a assinatura e a validade.
const GATE_SECRET = process.env.GATE_SECRET ?? "";
const GATE_ENABLED = (process.env.ACCESS_PASSWORD ?? "") !== "";

export async function middleware(request: NextRequest) {
  if (!GATE_ENABLED) return NextResponse.next();

  const token = request.cookies.get(GATE_COOKIE)?.value;
  if (token && (await verifyGateToken(token, GATE_SECRET))) {
    return NextResponse.next();
  }

  // Só aceita caminhos internos no ?next= (evita open redirect).
  const target = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  const url = request.nextUrl.clone();
  url.pathname = "/senha";
  url.search = "";
  if (target !== "/" && !target.startsWith("/senha")) {
    url.searchParams.set("next", target.slice(0, 512));
  }

  const response = NextResponse.redirect(url);
  if (token) response.cookies.set(GATE_COOKIE, "", { path: "/", maxAge: 0 });
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|senha|api/gate|favicon.ico|icon.svg).*)"],
};
