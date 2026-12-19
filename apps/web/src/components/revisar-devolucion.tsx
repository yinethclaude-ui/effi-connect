"use client";

import { useActionState } from "react";
import { revisarDevolucion } from "@/app/(panel)/tablero/logistica/acciones";

// Logística marca qué pasó con una devolución recibida. De baja o a reproceso pide nota.
export function RevisarDevolucion({ cuenta, clave }: { cuenta: string; clave: string }) {
  const [estado, accion, enviando] = useActionState(revisarDevolucion, null);
  if (estado?.ok) return <span className="text-xs text-green">Revisada ✓</span>;
  return (
    <form action={accion} className="flex flex-wrap items-center gap-1.5 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <input type="hidden" name="clave" value={clave} />
      <select name="resultado" defaultValue="inventario" className="rounded-md border border-line bg-transparent px-1.5 py-1">
        <option value="inventario">De vuelta al inventario</option>
        <option value="reproceso">A reproceso</option>
        <option value="baja">De baja</option>
      </select>
      <input name="nota" placeholder="Nota (obligatoria si no vuelve al inventario)" className="w-56 rounded-md border border-line bg-transparent px-2 py-1" />
      <button disabled={enviando} className="rounded-full border border-line px-2.5 py-1 font-semibold hover:bg-tint/5 disabled:opacity-40">{enviando ? "…" : "Guardar"}</button>
      {estado?.error && <span className="text-red">{estado.error}</span>}
    </form>
  );
}
