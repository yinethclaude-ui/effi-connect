"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { INDICADORES, PARAMETROS } from "@/lib/metas";
import { leerGastosFijos } from "@/lib/gerencia-calculos";

// Metas de los semáforos y último mes cerrado por la contadora. La base valida que sea alguien con el tablero de gerencia.
export type EstadoForm = { ok: boolean; error?: string } | null;

// Los porcentajes llegan como "88" (por ciento) y se guardan como 0,88; los pesos llegan con puntos de miles.
const leer = (x: FormDataEntryValue | null, pct: boolean) => {
  const t = String(x ?? "").trim().replace(/\s|\$|%/g, "");
  if (!t) return null;
  const n = Number(pct ? t.replace(",", ".") : t.replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(n)) return NaN;
  return pct ? n / 100 : n;
};

export async function guardarMetas(_prev: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const cuenta = String(fd.get("cuenta") ?? "");
  const metas: Record<string, { verde: number | null; rojo: number | null }> = {};
  for (const ind of INDICADORES) {
    const pct = ind.unidad === "pct";
    const verde = leer(fd.get(`${ind.id}_verde`), pct), rojo = leer(fd.get(`${ind.id}_rojo`), pct);
    if (Number.isNaN(verde) || Number.isNaN(rojo)) return { ok: false, error: `Revisa los números de “${ind.nombre}”.` };
    if ((verde == null) !== (rojo == null)) return { ok: false, error: `“${ind.nombre}” necesita verde y rojo, o ninguno.` };
    if (verde != null && rojo != null && (ind.mayorMejor ? rojo > verde : rojo < verde)) return { ok: false, error: `En “${ind.nombre}” el rojo debe quedar ${ind.mayorMejor ? "por debajo" : "por encima"} del verde.` };
    metas[ind.id] = { verde, rojo };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("tablero_metas_guardar", { p_cuenta: cuenta, p_metas: metas });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tablero", "layout");
  return { ok: true };
}

export async function marcarCierre(_prev: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const cuenta = String(fd.get("cuenta") ?? "");
  const mes = String(fd.get("mes") ?? "");
  if (!/^\d{4}-\d{2}$/.test(mes)) return { ok: false, error: "Elige el mes." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("gerencia_marcar_cierre", { p_cuenta: cuenta, p_mes: `${mes}-01` });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tablero/gerencia");
  return { ok: true };
}

// Parámetros de operación (empaque, revisión de devoluciones). Vacío = sin definir.
export async function guardarParametros(_prev: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const cuenta = String(fd.get("cuenta") ?? "");
  const valores: Record<string, number | null> = {};
  for (const p of PARAMETROS) {
    const v = leer(fd.get(p.id), false);
    if (Number.isNaN(v) || (v != null && v < 0)) return { ok: false, error: `Revisa el número de “${p.nombre}”.` };
    valores[p.id] = v;
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("tablero_parametros_guardar", { p_cuenta: cuenta, p_valores: valores });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tablero", "layout");
  return { ok: true };
}

export async function guardarGastosFijos(_prev: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const cuenta = String(fd.get("cuenta") ?? "");
  const { gastos, error: e } = leerGastosFijos(String(fd.get("gastos") ?? ""));
  if (e) return { ok: false, error: e };
  const supabase = await createClient();
  const { error } = await supabase.rpc("gerencia_gastos_fijos_guardar", { p_cuenta: cuenta, p_gastos: gastos });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tablero/gerencia");
  return { ok: true };
}
