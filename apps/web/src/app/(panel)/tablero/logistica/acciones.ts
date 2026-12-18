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
