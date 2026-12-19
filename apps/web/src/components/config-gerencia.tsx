"use client";

import { useActionState } from "react";
import { guardarGastosFijos, guardarMetas, guardarParametros, marcarCierre } from "@/app/(panel)/tablero/gerencia/acciones";
import { INDICADORES, PARAMETROS, type Metas, type Parametros } from "@/lib/metas";
import type { GastoFijo } from "@/lib/gerencia-calculos";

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
                  <td className="pr-2"><input name={`${ind.id}_verde`} defaultValue={aTexto(m?.verde, pct)} inputMode="decimal" placeholder={pct ? "%" : ind.unidad === "dias" ? "días" : ind.unidad === "horas" ? "horas" : "$"} className="w-32 rounded-md border border-line bg-transparent px-2 py-1" /></td>
                  <td><input name={`${ind.id}_rojo`} defaultValue={aTexto(m?.rojo, pct)} inputMode="decimal" placeholder={pct ? "%" : ind.unidad === "dias" ? "días" : ind.unidad === "horas" ? "horas" : "$"} className="w-32 rounded-md border border-line bg-transparent px-2 py-1" /></td>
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

function Resultado({ estado, enviando, texto }: { estado: { ok: boolean; error?: string } | null; enviando: boolean; texto: string }) {
  return (
    <div className="flex items-center gap-3">
      <button disabled={enviando} className="rounded-full bg-blue px-4 py-1.5 font-semibold text-white disabled:opacity-40">{enviando ? "Guardando…" : texto}</button>
      {estado?.ok && <span className="text-green">Guardado.</span>}
      {estado?.error && <span className="text-red">{estado.error}</span>}
    </div>
  );
}

// Valores de operación que no son semáforos (empaque, revisión de devoluciones).
export function EditarParametros({ cuenta, parametros }: { cuenta: string; parametros: Parametros }) {
  const [estado, accion, enviando] = useActionState(guardarParametros, null);
  return (
    <form action={accion} className="space-y-3 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <div className="grid gap-2 sm:grid-cols-2">
        {PARAMETROS.map((p) => (
          <label key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-2.5 py-1.5">
            <span>{p.nombre}</span>
            <input name={p.id} defaultValue={parametros[p.id] != null ? Math.round(parametros[p.id]!).toLocaleString("es-CO") : ""} inputMode="decimal"
              placeholder={p.unidad === "pesos" ? "$" : "número"} className="w-32 rounded-md border border-line bg-transparent px-2 py-1" />
          </label>
        ))}
      </div>
      <Resultado estado={estado} enviando={enviando} texto="Guardar valores" />
    </form>
  );
}

// Gastos fijos del mes: una línea por gasto, "Concepto; monto; días de pago". Se guardan en la base, no en el código.
export function EditarGastosFijos({ cuenta, gastos }: { cuenta: string; gastos: GastoFijo[] }) {
  const [estado, accion, enviando] = useActionState(guardarGastosFijos, null);
  const texto = gastos.map((g) => `${g.concepto}; ${Math.round(g.monto).toLocaleString("es-CO")}${g.dias.length ? `; ${g.dias.join(", ")}` : ""}`).join("\n");
  return (
    <form action={accion} className="space-y-2 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <p className="text-muted">Una línea por gasto: <b>concepto; valor del mes; días de pago</b>. Ejemplo: “Nómina; 1.000.000; 15, 30”. Los días de pago sirven para la caja proyectada; sin días, el gasto cuenta en el punto de equilibrio pero no en la caja. Un gasto en dólares se escribe ya convertido a pesos.</p>
      <textarea name="gastos" defaultValue={texto} rows={Math.max(6, gastos.length + 2)} className="w-full rounded-md border border-line bg-transparent px-2 py-1.5 font-mono" />
      <Resultado estado={estado} enviando={enviando} texto="Guardar gastos fijos" />
    </form>
  );
}
