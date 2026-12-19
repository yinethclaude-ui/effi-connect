"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// Decisión sobre un posible duplicado. La base valida el permiso (tablero de logística), la nota y la guía a despachar,
// y guarda quién lo decidió.
export type EstadoDecision = { ok: boolean; error?: string } | null;

export async function decidirDuplicado(_prev: EstadoDecision, fd: FormData): Promise<EstadoDecision> {
  const cuenta = String(fd.get("cuenta") ?? "");
  const guias = String(fd.get("guias") ?? "").split(",").filter(Boolean);
  const decision = String(fd.get("decision") ?? "");
  const despachar = String(fd.get("despachar") ?? "") || null;
  const nota = String(fd.get("nota") ?? "").trim();
  if (nota.length < 5) return { ok: false, error: "Escribe quién lo confirmó y cómo (mínimo 5 letras)." };
  if (decision === "duplicado" && !despachar) return { ok: false, error: "Elige cuál guía se despacha." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("logistica_decidir_duplicado", { p_cuenta: cuenta, p_guias: guias, p_decision: decision, p_despachar: despachar, p_nota: nota });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tablero/logistica");
  revalidatePath("/tablero/gerencia");
  return { ok: true };
}

// Estado actual de una lista de guías (la que logística sube en un archivo). Solo el tablero de logística.
export type FilaConsulta = {
  buscada: string; guia: string | null; vigencia: string; est: string | null; estado_effi: string | null; fecha_trans: string | null; fecha_anular: string | null;
  ultimo_cambio: string | null; transportadora: string | null; dropshipper: string | null; destinatario: string | null; ciudad: string | null;
  valor_recaudo: number | null; contenido: string | null; remision: string | null; relacion: string | null;
};
export type ResultadoConsulta = { ok: true; leida: string | null; n_buscadas: number; n_encontradas: number; filas: FilaConsulta[] } | { ok: false; error: string };

export async function consultarGuias(cuenta: string, guias: string[]): Promise<ResultadoConsulta> {
  if (!guias.length) return { ok: false, error: "No se encontraron números de guía en el archivo." };
  if (guias.length > 5000) return { ok: false, error: "Máximo 5.000 guías por consulta." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("logistica_consultar_guias", { p_cuenta: cuenta, p_guias: guias });
  if (error) return { ok: false, error: error.message };
  return { ok: true, ...(data as Omit<Extract<ResultadoConsulta, { ok: true }>, "ok">) };
}

// Revisión de una devolución recibida: vuelve al inventario, se da de baja o va a reproceso (con nota).
export async function revisarDevolucion(_prev: EstadoDecision, fd: FormData): Promise<EstadoDecision> {
  const cuenta = String(fd.get("cuenta") ?? "");
  const clave = String(fd.get("clave") ?? "");
  const resultado = String(fd.get("resultado") ?? "");
  const nota = String(fd.get("nota") ?? "").trim();
  if (resultado !== "inventario" && nota.length < 5) return { ok: false, error: "Escribe qué tenía la prenda." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("logistica_revisar_devolucion", { p_cuenta: cuenta, p_clave: clave, p_resultado: resultado, p_nota: nota || null });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tablero", "layout");
  return { ok: true };
}

// Varias devoluciones a la vez, con el mismo resultado y la misma nota.
export async function revisarDevoluciones(_prev: EstadoDecision, fd: FormData): Promise<EstadoDecision & { n?: number }> {
  const cuenta = String(fd.get("cuenta") ?? "");
  const claves = String(fd.get("claves") ?? "").split(",").filter(Boolean);
  const resultado = String(fd.get("resultado") ?? "");
  const nota = String(fd.get("nota") ?? "").trim();
  if (!claves.length) return { ok: false, error: "Selecciona al menos una devolución." };
  if (resultado !== "inventario" && nota.length < 5) return { ok: false, error: "Escribe qué tenían las prendas." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("logistica_revisar_devoluciones", { p_cuenta: cuenta, p_claves: claves, p_resultado: resultado, p_nota: nota || null });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tablero", "layout");
  return { ok: true, n: Number(data) || 0 };
}
