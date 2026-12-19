"use client";

import { useActionState } from "react";
import { guardarMetas, marcarCierre } from "@/app/(panel)/tablero/gerencia/acciones";
import { INDICADORES, type Metas } from "@/lib/metas";

// Formularios de gerencia: metas de los semáforos y último mes cerrado por la contadora.
const aTexto = (v: number | null | undefined, pct: boolean) => (v == null ? "" : pct ? String(Math.round(v * 1000) / 10).replace(".", ",") : Math.round(v).toLocaleString("es-CO"));

export function EditarMetas({ cuenta, metas }: { cuenta: string; metas: Metas }) {
  const [estado, accion, enviando] = useActionState(guardarMetas, null);
  return (
    <form action={accion} className="space-y-3 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <p className="text-muted">Verde = la meta. Rojo = desde dónde hay que actuar. Lo que queda en medio sale naranja. Deja los dos vacíos para que la tarjeta quede en gris (“Meta sin definir”). Porcentajes en %, por ejemplo 88.</p>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead><tr className="text-muted"><th className="text-left py-1">Indicador</th><th className="text-left">Área</th><th className="text-left">Mejor si es</th><th className="text-left">Verde (meta)</th><th className="text-left">Rojo</th></tr></thead>
          <tbody>
            {INDICADORES.map((ind) => {
              const pct = ind.unidad === "pct", m = metas[ind.id];
              return (
                <tr key={ind.id} className="border-t border-line">
                  <td className="py-1.5 pr-2" title={ind.ayuda}>{ind.nombre}</td><td className="pr-2">{ind.area}</td><td className="pr-2">{ind.mayorMejor ? "mayor" : "menor"}</td>
                  <td className="pr-2"><input name={`${ind.id}_verde`} defaultValue={aTexto(m?.verde, pct)} inputMode="decimal" placeholder={pct ? "%" : ind.unidad === "dias" ? "días" : "$"} className="w-32 rounded-md border border-line bg-transparent px-2 py-1" /></td>
                  <td><input name={`${ind.id}_rojo`} defaultValue={aTexto(m?.rojo, pct)} inputMode="decimal" placeholder={pct ? "%" : ind.unidad === "dias" ? "días" : "$"} className="w-32 rounded-md border border-line bg-transparent px-2 py-1" /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3">
        <button disabled={enviando} className="rounded-full bg-blue px-4 py-1.5 font-semibold text-white disabled:opacity-40">{enviando ? "Guardando…" : "Guardar metas"}</button>
        {estado?.ok && <span className="text-green">Guardado.</span>}
        {estado?.error && <span className="text-red">{estado.error}</span>}
      </div>
    </form>
  );
}

export function MarcarCierre({ cuenta, mes }: { cuenta: string; mes: string | null }) {
  const [estado, accion, enviando] = useActionState(marcarCierre, null);
  return (
    <form action={accion} className="flex flex-wrap items-center gap-2 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <label className="text-muted">Último mes cerrado por la contadora</label>
      <input type="month" name="mes" defaultValue={mes ?? ""} required className="rounded-md border border-line bg-transparent px-2 py-1" />
      <button disabled={enviando} className="rounded-full border border-line px-3 py-1 font-semibold hover:bg-tint/5 disabled:opacity-40">{enviando ? "Guardando…" : "Marcar"}</button>
      {estado?.ok && <span className="text-green">Guardado.</span>}
      {estado?.error && <span className="text-red">{estado.error}</span>}
    </form>
  );
}
