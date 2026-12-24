"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type EstadoClave = { ok: boolean; error?: string; guardada?: boolean } | null;

// Clave de Anthropic de la cuenta para leer las fotos. La base valida que sea el dueño y la guarda en Vault.
export async function guardarClaveIA(_prev: EstadoClave, fd: FormData): Promise<EstadoClave> {
  const cuenta = String(fd.get("cuenta") ?? "");
  const clave = String(fd.get("clave") ?? "").trim();
  const borrar = fd.get("borrar") === "1";
  if (!borrar && !clave) return { ok: false, error: "Pega la clave de Anthropic." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("contable_guardar_ia", { p_cuenta: cuenta, p_key: borrar ? null : clave });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tablero/contable");
  return { ok: true, guardada: data === true };
}
