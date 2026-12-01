import { GateForm } from "@/components/gate-form";

// A portaria decide se libera as páginas; esta página precisa ser renderizada
// a cada visita para respeitar o ?next=.
export const dynamic = "force-dynamic";

function safeNext(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/dashboard";
  if (raw.startsWith("/senha") || raw.includes("\\") || raw.length > 512) return "/dashboard";
  return raw;
}

export default function GatePage({ searchParams }: { searchParams?: { next?: string | string[] } }) {
  return <GateForm next={safeNext(searchParams?.next)} />;
}
