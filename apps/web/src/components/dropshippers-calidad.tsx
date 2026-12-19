"use client";

import { useMemo, useState } from "react";
import { dinero } from "@/lib/formato";
import { CalificarDropshipper } from "./config-gerencia";

// C3: dropshippers con calidad. Ordenable por cada columna; por defecto, en el orden de importancia que definió la
// gerencia: volumen, devoluciones, honestidad de la publicación y precios. Los dos últimos los califica la gerente.
export type FilaDropshipper = {
  nombre: string; pedidos: number; valor: number; venta_neta: number; pct_devolucion: number | null; efectividad: number | null;
  saldo: number | null; margen: number | null; honestidad: string | null; cumple_precios: boolean | null;
};
type Col = "importancia" | "nombre" | "valor" | "venta_neta" | "pct_devolucion" | "efectividad" | "saldo" | "margen";

const pct = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(1).replace(".", ",")} %`);
const HON: Record<string, number> = { verde: 0, amarillo: 1, rojo: 2 };

export function TablaDropshippers({ filas, cuenta, rojoDevolucion }: { filas: FilaDropshipper[]; cuenta: string; rojoDevolucion: number | null }) {
  const [col, setCol] = useState<Col>("importancia");
  const [asc, setAsc] = useState(false);
  const $ = (v: number | null) => (v == null ? "—" : dinero(v, cuenta));
  const orden = useMemo(() => {
    const l = [...filas];
    if (col === "importancia") {
      // Volumen primero (de mayor a menor), luego menos devolución, mejor honestidad y quien cumple los precios.
      return l.sort((a, b) => b.valor - a.valor || (a.pct_devolucion ?? 1) - (b.pct_devolucion ?? 1)
        || (HON[a.honestidad ?? ""] ?? 3) - (HON[b.honestidad ?? ""] ?? 3) || Number(b.cumple_precios ?? false) - Number(a.cumple_precios ?? false));
    }
    const s = asc ? 1 : -1;
    return l.sort((a, b) => {
      if (col === "nombre") return s * a.nombre.localeCompare(b.nombre);
      const x = a[col], y = b[col];
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return s * (x - y);
    });
  }, [filas, col, asc]);
  const th = (c: Col, t: string, der = true) => (
    <th className={der ? "text-right" : "text-left"}>
      <button type="button" onClick={() => (c === col ? setAsc(!asc) : (setCol(c), setAsc(c === "nombre" || c === "pct_devolucion")))} className="font-semibold hover:underline">
        {t}{col === c ? (asc ? " ▲" : " ▼") : ""}
      </button>
    </th>
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-muted">
          <tr className="[&>th]:py-1 [&>th]:pr-2 [&>th]:whitespace-nowrap">
            {th("nombre", "Dropshipper", false)}{th("valor", "Venta")}{th("venta_neta", "Venta neta")}{th("pct_devolucion", "% devolución")}{th("efectividad", "Efectividad")}
            {th("saldo", "Saldo que debe")}{th("margen", "Margen contrib.")}
            <th className="text-left">Honestidad · precios</th>
          </tr>
        </thead>
        <tbody>
          {orden.map((f) => (
            <tr key={f.nombre} className="border-t border-line [&>td]:py-1.5 [&>td]:pr-2">
              <td className="max-w-48 truncate" title={f.nombre}>{f.nombre}<span className="text-muted"> · {f.pedidos} ped.</span></td>
              <td className="text-right num">{$(f.valor)}</td>
              <td className="text-right num">{$(f.venta_neta)}</td>
              <td className={`text-right num ${rojoDevolucion != null && f.pct_devolucion != null && f.pct_devolucion > rojoDevolucion ? "text-red font-semibold" : ""}`}>{pct(f.pct_devolucion)}</td>
              <td className="text-right num">{pct(f.efectividad)}</td>
              <td className="text-right num">{$(f.saldo)}</td>
              <td className="text-right num">{pct(f.margen)}</td>
              <td><CalificarDropshipper cuenta={cuenta} dropshipper={f.nombre} honestidad={f.honestidad} cumple={f.cumple_precios} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={() => setCol("importancia")} className={`mt-1 text-xs ${col === "importancia" ? "text-muted" : "font-semibold text-blue-2 hover:underline"}`}>
        {col === "importancia" ? "Ordenado por importancia: volumen, devoluciones, honestidad y precios." : "Volver al orden por importancia"}
      </button>
    </div>
  );
}
