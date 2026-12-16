import "server-only";
import { createClient } from "@/lib/supabase/server";
import { ordenCuenta } from "@/lib/paises";

// Cuentas que el usuario ve en un tablero (y la elegida con ?c=). Una cuenta a la vez: nunca se suman.
export async function cuentasTablero(modulo: "tablero_logistica" | "tablero_comercial" | "tablero_gerencia", c: unknown) {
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
