import { PRECALCULADOS } from "./periodo-tablero";
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { ordenCuenta } from "@/lib/paises";
import { hoyBogota } from "@/lib/filtros";

// Cuentas que el usuario ve en un tablero (y la elegida con ?c=). Una cuenta a la vez: nunca se suman.
export async function cuentasTablero(modulo: "tablero_logistica" | "tablero_comercial" | "tablero_gerencia" | "tablero_contable", c: unknown) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("app_cuentas_visibles_en", { p_modulos: [modulo] });
  const cuentas = ((data ?? []) as string[]).slice().sort((a, b) => ordenCuenta(a) - ordenCuenta(b));
  const cuenta = typeof c === "string" && cuentas.includes(c) ? c : cuentas[0] ?? null;
  return { supabase, cuentas, cuenta };
}

// Bloques de indicadores de Effi guardados para la cuenta (función "proveeduria", cada 30 min).
type Lista = { ids?: number[]; categorias: string[]; valores: number[] };
export type BloqueEffi = {
  kpis?: Record<string, number | null>;
  kpis_anterior?: Record<string, number | null>;
  graficos?: Record<string, Lista & { series?: { nombre: string; datos: number[] }[] }>;
  _actualizado?: string;
  [k: string]: unknown;
};
export type Indicadores = Partial<Record<"ventas" | "compras" | "inventario" | "cartera" | "tesoreria" | "wallets" | "clientes" | "alertas" | "nomina", BloqueEffi>>;

export const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v));
export const cambio = (act?: number | null, ant?: number | null) => (act == null || !ant ? null : (act - ant) / Math.abs(ant));

// Indicadores de Effi de un periodo. Los fijos ya están guardados; para un rango personalizado, si aún no está, se le
// pide a la función proveeduria que lo traiga de Effi con la sesión de la persona (tarda unos segundos) y se relee.
// Si Effi no responde, vuelve lo que haya (las fotos de hoy) y error con el motivo.
export async function indicadoresPeriodo(
  supabase: Awaited<ReturnType<typeof createClient>>, cuenta: string, p: { id: string; desde: string; hasta: string },
  ranura: "rango" | "comparar" = "rango",
): Promise<{ ind: Indicadores; error?: string }> {
  if (ranura === "rango" && PRECALCULADOS.includes(p.id)) {
    const { data } = await supabase.rpc("tablero_indicadores", { p_cuenta: cuenta, p_periodo: p.id });
    return { ind: (data ?? {}) as Indicadores };
  }
  const leer = async () => ((await supabase.rpc("tablero_indicadores_rango", { p_cuenta: cuenta, p_desde: p.desde, p_hasta: p.hasta })).data ?? {}) as Indicadores;
  const ind = await leer();
  const viejo = !ind.ventas?._actualizado || (p.hasta >= hoyBogota() && Date.now() - Date.parse(ind.ventas._actualizado) > 30 * 60_000);
  if (!viejo) return { ind };
  const { data: s } = await supabase.auth.getSession();
  if (!s.session) return { ind, error: "Sin sesión" };
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/proveeduria?rango=1`, {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(45_000),
      headers: { Authorization: `Bearer ${s.session.access_token}`, apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, "Content-Type": "application/json" },
      body: JSON.stringify({ cuenta, desde: p.desde, hasta: p.hasta, periodo: ranura }),
    });
    const j = (await res.json().catch(() => null)) as { ok?: boolean; mensaje?: string; errores?: string[] } | null;
    if (!res.ok || !j?.ok) return { ind, error: j?.mensaje ?? `HTTP ${res.status}` };
    return { ind: await leer(), error: j.errores?.length ? j.errores.join(" · ") : undefined };
  } catch (e) {
    return { ind, error: (e as Error).message };
  }
}
