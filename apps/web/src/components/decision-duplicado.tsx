"use client";

import { useActionState, useState } from "react";
import { decidirDuplicado, type EstadoDecision } from "@/app/(panel)/tablero/logistica/acciones";

// "Es duplicado" (se elige cuál guía se despacha) o "Son ventas distintas", siempre con nota de quién lo confirmó y cómo.
export function DecisionDuplicado({ cuenta, guias }: { cuenta: string; guias: { clave: string; texto: string }[] }) {
  const [estado, accion, enviando] = useActionState<EstadoDecision, FormData>(decidirDuplicado, null);
  const [decision, setDecision] = useState<"duplicado" | "distintas" | null>(null);
  if (estado?.ok) return <p className="text-xs text-green">✓ Decisión guardada.</p>;
  return (
    <form action={accion} className="mt-3 space-y-2 rounded-lg border border-line p-3 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <input type="hidden" name="guias" value={guias.map((g) => g.clave).join(",")} />
      <input type="hidden" name="decision" value={decision ?? ""} />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setDecision("duplicado")}
          className={`rounded-full border px-3 py-1 font-semibold ${decision === "duplicado" ? "border-red bg-red/15 text-text" : "border-line text-muted hover:text-text"}`}>Es duplicado</button>
        <button type="button" onClick={() => setDecision("distintas")}
          className={`rounded-full border px-3 py-1 font-semibold ${decision === "distintas" ? "border-green bg-green/15 text-text" : "border-line text-muted hover:text-text"}`}>Son ventas distintas</button>
      </div>
      {decision === "duplicado" && (
        <fieldset className="space-y-1">
          <legend className="text-muted">¿Cuál guía se despacha? Las demás pasan a guías por anular y su remisión a remisiones para anular.</legend>
          {guias.map((g) => (
            <label key={g.clave} className="flex items-center gap-2"><input type="radio" name="despachar" value={g.clave} required /> {g.texto}</label>
          ))}
        </fieldset>
      )}
      {decision && (
        <>
          <textarea name="nota" required minLength={5} rows={2} placeholder="Nota obligatoria: quién lo confirmó y cómo (p. ej. llamada al cliente, WhatsApp con el dropshipper)"
            className="w-full rounded-lg border border-line bg-transparent px-2 py-1.5 text-text" />
          <button disabled={enviando} className="rounded-full bg-blue px-4 py-1.5 font-semibold text-white disabled:opacity-50">{enviando ? "Guardando…" : "Guardar decisión"}</button>
        </>
      )}
      {estado?.error && <p className="text-red">{estado.error}</p>}
    </form>
  );
}
