"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { INDICADORES, PARAMETROS, claveMetaVenta } from "@/lib/metas";
import { leerGastosFijos, leerMetasVenta } from "@/lib/gerencia-calculos";
import { leerInsumos, leerTalleres, leerTarifas } from "@/lib/produccion";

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

// Meta de venta de cada mes ("AAAA-MM; valor"). Los meses que se quitan de la lista se borran.
export async function guardarMetasVenta(_prev: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const cuenta = String(fd.get("cuenta") ?? "");
  const { metas, error: e } = leerMetasVenta(String(fd.get("metas") ?? ""));
  if (e) return { ok: false, error: e };
  const antes = String(fd.get("antes") ?? "").split(",").filter(Boolean);
  const valores: Record<string, number | null> = Object.fromEntries(antes.map((m) => [claveMetaVenta(m), null]));
  for (const [mes, v] of Object.entries(metas)) valores[claveMetaVenta(mes)] = v;
  const supabase = await createClient();
  const { error } = await supabase.rpc("tablero_parametros_guardar", { p_cuenta: cuenta, p_valores: valores });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tablero", "layout");
  return { ok: true };
}

// Calificación manual de un dropshipper: honestidad de la publicación y si cumple los rangos de precio.
export async function calificarDropshipper(_prev: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const cuenta = String(fd.get("cuenta") ?? ""), dropshipper = String(fd.get("dropshipper") ?? "");
  const h = String(fd.get("honestidad") ?? ""), c = String(fd.get("cumple") ?? "");
  const supabase = await createClient();
  const { error } = await supabase.rpc("gerencia_dropshipper_calidad_guardar", {
    p_cuenta: cuenta, p_dropshipper: dropshipper, p_honestidad: ["verde", "amarillo", "rojo"].includes(h) ? h : null, p_cumple_precios: c === "si" ? true : c === "no" ? false : null,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tablero/gerencia");
  return { ok: true };
}

// Talleres, tarifas de confección e insumos: cada lista se reemplaza completa.
export async function guardarProduccion(_prev: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const cuenta = String(fd.get("cuenta") ?? ""), tipo = String(fd.get("tipo") ?? ""), texto = String(fd.get("texto") ?? "");
  const r = tipo === "talleres" ? leerTalleres(texto) : tipo === "tarifas" ? leerTarifas(texto) : tipo === "insumos" ? leerInsumos(texto) : { filas: [], error: "Tipo no válido." };
  if (r.error) return { ok: false, error: r.error };
  const supabase = await createClient();
  const { error } = await supabase.rpc("produccion_config_guardar", { p_cuenta: cuenta, p_tipo: tipo, p_filas: r.filas });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tablero/gerencia");
  return { ok: true };
}

const entero = (x: FormDataEntryValue | null) => { const n = leer(x, false); return n == null || Number.isNaN(n) || !Number.isInteger(n) || n < 0 ? null : n; };
const fecha = (x: FormDataEntryValue | null) => { const t = String(x ?? ""); return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null; };

// Corte enviado a un taller. Sin fecha prometida, se usa la fecha de envío + el plazo del taller.
export async function registrarCorte(_prev: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const cuenta = String(fd.get("cuenta") ?? "");
  const taller = String(fd.get("taller") ?? "").trim(), referencia = String(fd.get("referencia") ?? "").trim();
  const unidades = entero(fd.get("unidades")), enviado = fecha(fd.get("enviado"));
  const plazo = entero(fd.get("plazo"));
  const prometido = fecha(fd.get("prometido")) ?? (enviado && plazo != null ? new Date(Date.parse(`${enviado}T12:00:00Z`) + plazo * 86_400_000).toISOString().slice(0, 10) : null);
  if (!taller || !referencia || !unidades || !enviado) return { ok: false, error: "Escribe taller, referencia, unidades y fecha de envío." };
  if (!prometido) return { ok: false, error: "Escribe la fecha prometida (o registra el plazo del taller en Valores de operación)." };
  if (prometido < enviado) return { ok: false, error: "La fecha prometida no puede ser antes del envío." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("produccion_corte_guardar", { p_cuenta: cuenta, p_corte: { taller, referencia, unidades, enviado, prometido, nota: String(fd.get("nota") ?? "") } });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tablero/gerencia");
  return { ok: true };
}

// Recepción de un corte (prendas recibidas y rechazadas en la visita de calidad) o borrar uno registrado por error.
export async function recibirCorte(_prev: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const cuenta = String(fd.get("cuenta") ?? ""), id = Number(fd.get("id"));
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "Corte no válido." };
  const supabase = await createClient();
  if (fd.get("borrar") === "1") {
    const { error } = await supabase.rpc("produccion_corte_guardar", { p_cuenta: cuenta, p_corte: { id, borrar: true } });
    if (error) return { ok: false, error: error.message };
    revalidatePath("/tablero/gerencia");
    return { ok: true };
  }
  const recibidas = entero(fd.get("recibidas")), rechazadas = entero(fd.get("rechazadas")) ?? 0, recibido = fecha(fd.get("recibido"));
  if (recibidas == null || !recibido) return { ok: false, error: "Escribe las prendas recibidas y la fecha." };
  if (rechazadas > recibidas) return { ok: false, error: "Las rechazadas no pueden ser más que las recibidas." };
  const { error } = await supabase.rpc("produccion_corte_guardar", { p_cuenta: cuenta, p_corte: { id, recibidas, rechazadas, recibido, nota: String(fd.get("nota") ?? "") } });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tablero/gerencia");
  return { ok: true };
}
