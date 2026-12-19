"use client";

import { useActionState, useMemo, useState } from "react";
import { revisarDevolucion, revisarDevoluciones } from "@/app/(panel)/tablero/logistica/acciones";
import { dinero, entero } from "@/lib/formato";

export type FilaDevolucion = { clave: string; guia: string | null; remision: string | null; dropshipper: string; transportadora: string; recibida: string; valor: number | null; dias: number };

// La fecha de recibida llega de Effi sin hora (medianoche UTC): se muestra solo el día, sin pasarla a hora local.
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const dia = (iso: string) => iso.slice(0, 10);
const diaTxt = (iso: string) => `${Number(iso.slice(8, 10))} ${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

const RESULTADOS = (
  <>
    <option value="inventario">De vuelta al inventario</option>
    <option value="reproceso">A reproceso</option>
    <option value="baja">De baja</option>
  </>
);

// Una sola devolución (la fila). De baja o a reproceso pide nota.
function RevisarUna({ cuenta, clave }: { cuenta: string; clave: string }) {
  const [estado, accion, enviando] = useActionState(revisarDevolucion, null);
  if (estado?.ok) return <span className="text-xs text-green">Revisada ✓</span>;
  return (
    <form action={accion} className="flex flex-wrap items-center gap-1.5 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <input type="hidden" name="clave" value={clave} />
      <select name="resultado" defaultValue="inventario" className="rounded-md border border-line bg-transparent px-1.5 py-1">{RESULTADOS}</select>
      <input name="nota" placeholder="Nota (obligatoria si no vuelve al inventario)" className="w-56 rounded-md border border-line bg-transparent px-2 py-1" />
      <button disabled={enviando} className="rounded-full border border-line px-2.5 py-1 font-semibold hover:bg-tint/5 disabled:opacity-40">{enviando ? "…" : "Guardar"}</button>
      {estado?.error && <span className="text-red">{estado.error}</span>}
    </form>
  );
}

// Tabla de devoluciones por revisar. Logística puede guardar una por una o seleccionar varias (con check, todas, o
// las recibidas hasta una fecha) y marcarlas juntas con el mismo resultado y la misma nota.
export function TablaDevoluciones({ filas, cuenta, edita }: { filas: FilaDevolucion[]; cuenta: string; edita: boolean }) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [hasta, setHasta] = useState("");
  const [estado, accion, enviando] = useActionState(revisarDevoluciones, null);
  const visibles = useMemo(() => new Set(filas.map((f) => f.clave)), [filas]);
  const elegidas = [...sel].filter((c) => visibles.has(c));
  const todas = filas.length > 0 && elegidas.length === filas.length;
  const cambiar = (c: string) => setSel((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n; });
  const valor = filas.filter((f) => sel.has(f.clave)).reduce((a, f) => a + (Number(f.valor) || 0), 0);
  const primera = filas[0] ? dia(filas[0].recibida) : "";

  return (
    <div className="space-y-3">
      {edita && (
        <div className="rounded-xl border border-line p-3 text-xs space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">Seleccionar:</span>
            <button type="button" onClick={() => setSel(new Set(filas.map((f) => f.clave)))} className="rounded-full border border-line px-2.5 py-1 hover:bg-tint/5">Todas ({entero(filas.length)})</button>
            <label className="flex items-center gap-1.5">recibidas hasta el
              <input type="date" value={hasta} min={primera} onChange={(e) => setHasta(e.target.value)} className="rounded-md border border-line bg-transparent px-1.5 py-0.5" />
            </label>
            <button type="button" disabled={!hasta} onClick={() => setSel(new Set(filas.filter((f) => dia(f.recibida) <= hasta).map((f) => f.clave)))}
              className="rounded-full border border-line px-2.5 py-1 hover:bg-tint/5 disabled:opacity-40">Seleccionar esas</button>
            {elegidas.length > 0 && <button type="button" onClick={() => setSel(new Set())} className="text-muted underline">Quitar selección</button>}
          </div>
          <form action={(fd) => { accion(fd); setSel(new Set()); }} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="cuenta" value={cuenta} />
            <input type="hidden" name="claves" value={elegidas.join(",")} />
            <span className="font-semibold">{entero(elegidas.length)} seleccionadas{elegidas.length ? ` · ${dinero(valor, cuenta)} sin IVA` : ""}:</span>
            <select name="resultado" defaultValue="inventario" className="rounded-md border border-line bg-transparent px-1.5 py-1">{RESULTADOS}</select>
            <input name="nota" placeholder="Nota para todas (obligatoria si no vuelven al inventario)" className="w-80 max-w-full rounded-md border border-line bg-transparent px-2 py-1" />
            <button disabled={enviando || !elegidas.length} className="rounded-full bg-blue px-3.5 py-1 font-semibold text-white disabled:opacity-40">{enviando ? "Guardando…" : "Guardar seleccionadas"}</button>
            {estado?.ok && <span className="text-green">{entero(estado.n)} devoluciones guardadas ✓</span>}
            {estado?.error && <span className="text-red">{estado.error}</span>}
          </form>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-xs text-muted">
            {edita && <th className="py-1.5 pr-2 text-left"><input type="checkbox" aria-label="Seleccionar todas" checked={todas} onChange={() => setSel(todas ? new Set() : new Set(filas.map((f) => f.clave)))} /></th>}
            <th className="text-left">Guía</th><th className="text-left">Remisión</th><th className="text-left">Dropshipper</th><th className="text-left">Transportadora</th><th className="text-left">Recibida</th><th className="text-right">Días</th><th className="text-right">Valor sin IVA</th>{edita && <th className="text-left pl-3">Revisar solo esta</th>}
          </tr></thead>
          <tbody>
            {filas.map((z) => (
              <tr key={z.clave} className={`border-t border-line ${sel.has(z.clave) ? "bg-blue/[0.06]" : ""}`}>
                {edita && <td className="py-1.5 pr-2"><input type="checkbox" aria-label={`Seleccionar ${z.guia ?? z.clave}`} checked={sel.has(z.clave)} onChange={() => cambiar(z.clave)} /></td>}
                <td className="num py-1.5">{z.guia ?? z.clave}</td><td className="num">{z.remision ?? "—"}</td><td>{z.dropshipper}</td><td>{z.transportadora}</td>
                <td>{diaTxt(z.recibida)}</td><td className="text-right num">{Math.floor(z.dias).toLocaleString("es-CO")}</td>
                <td className="text-right num">{z.valor != null ? dinero(z.valor, cuenta) : "—"}</td>
                {edita && <td className="pl-3"><RevisarUna cuenta={cuenta} clave={z.clave} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
