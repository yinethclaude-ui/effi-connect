import type { ReactNode } from "react";
import { entero } from "@/lib/formato";
import { agruparReferencias, type FilaArticulo } from "@/lib/gerencia-calculos";
import { Panel, Vacio } from "./ui";

// Detalle comercial (tablero comercial y sección comercial de gerencia), solo consulta:
// - qué productos vende más cada dropshipper (por referencia; talla y color al abrir),
// - qué dropshippers venden más en cada ciudad,
// - productos menos vendidos que tienen inventario.
export type DetalleComercial = {
  dropshippers: { nombre: string; remisiones: number; valor: number; con_detalle: number; productos: { producto: string; cantidad: number; valor: number }[] }[];
  ciudades: { nombre: string; provincia: string | null; remisiones: number; valor: number; dropshippers: { nombre: string; remisiones: number; valor: number }[] }[];
};

const Barra = ({ v, tope, color }: { v: number; tope: number; color: string }) => (
  <span className="hidden sm:block h-1.5 w-24 shrink-0 rounded-full bg-tint/10 overflow-hidden"><span className="block h-full rounded-full" style={{ width: `${Math.max(2, (v / Math.max(1, tope)) * 100)}%`, background: color }} /></span>
);

function Fila({ nombre, derecha, children, v, tope, color }: { nombre: string; derecha: string; children: ReactNode; v: number; tope: number; color: string }) {
  return (
    <li>
      <details>
        <summary className="flex cursor-pointer items-center gap-2 py-1.5 text-sm">
          <span className="text-muted text-xs" aria-hidden>▸</span>
          <span className="flex-1 min-w-0 truncate">{nombre}</span>
          <Barra v={v} tope={tope} color={color} />
          <span className="num text-xs text-muted shrink-0">{derecha}</span>
        </summary>
        <div className="mb-2 ml-5 text-xs">{children}</div>
      </details>
    </li>
  );
}

export function DropshippersProductos({ d, $, textoPeriodo }: { d: DetalleComercial; $: (x: number) => string; textoPeriodo: string }) {
  const tope = Math.max(0, ...d.dropshippers.map((x) => x.valor));
  return (
    <Panel titulo="Dropshippers y lo que más vende cada uno" detalle={`Remisiones ${textoPeriodo}, sin IVA. Toca un dropshipper para ver sus productos.`}>
      {d.dropshippers.length ? (
        <ul className="divide-y divide-line">
          {d.dropshippers.map((x) => {
            const refs = agruparReferencias(x.productos.map((p) => ({ nombre: p.producto, cantidad: p.cantidad, valor_vendido: p.valor })), 1)
              .sort((a, b) => b.vendidas - a.vendidas || b.valor - a.valor).slice(0, 10);
            return (
              <Fila key={x.nombre} nombre={x.nombre} derecha={`${entero(x.remisiones)} rem. · ${$(x.valor)}`} v={x.valor} tope={tope} color="var(--green)">
                {refs.length ? (
                  <ol className="space-y-1">
                    {refs.map((r, k) => (
                      <li key={r.clave}>
                        <div className="flex justify-between gap-2"><span>{k + 1}. {r.nombre}</span><span className="num text-muted">{entero(r.vendidas)} und · {$(r.valor)}</span></div>
                        {r.variantes.length > 1 && <div className="text-muted pl-4">{r.variantes.sort((a, b) => Number(b.cantidad) - Number(a.cantidad)).map((v) => `${v.variante} ${entero(v.cantidad)}`).join(" · ")}</div>}
                      </li>
                    ))}
                  </ol>
                ) : <p className="text-muted">Sus remisiones todavía no traen el detalle de artículos.</p>}
                {x.con_detalle < x.remisiones && refs.length > 0 && <p className="mt-1 text-muted">{entero(x.remisiones - x.con_detalle)} remisiones sin detalle de artículos no se cuentan aquí.</p>}
              </Fila>
            );
          })}
        </ul>
      ) : <Vacio>Sin remisiones {textoPeriodo}.</Vacio>}
    </Panel>
  );
}

export function CiudadesDropshippers({ d, $, textoPeriodo }: { d: DetalleComercial; $: (x: number) => string; textoPeriodo: string }) {
  const tope = Math.max(0, ...d.ciudades.map((x) => x.valor));
  return (
    <Panel titulo="Ventas por ciudad y quién vende en cada una" detalle={`Remisiones ${textoPeriodo}, sin IVA. Toca una ciudad para ver sus dropshippers.`}>
      {d.ciudades.length ? (
        <ul className="divide-y divide-line">
          {d.ciudades.map((c) => (
            <Fila key={c.nombre} nombre={c.provincia ? `${c.nombre} · ${c.provincia}` : c.nombre} derecha={`${entero(c.remisiones)} rem. · ${$(c.valor)}`} v={c.valor} tope={tope} color="var(--cyan)">
              <ol className="space-y-0.5">
                {c.dropshippers.map((x, k) => (
                  <li key={x.nombre} className="flex justify-between gap-2"><span>{k + 1}. {x.nombre}</span><span className="num text-muted">{entero(x.remisiones)} rem. · {$(x.valor)} · {c.valor ? Math.round((x.valor / c.valor) * 100) : 0} %</span></li>
                ))}
              </ol>
            </Fila>
          ))}
        </ul>
      ) : <Vacio>Sin remisiones {textoPeriodo}.</Vacio>}
    </Panel>
  );
}

// Menos vendidos con inventario: lista "menor rotación" de Effi (artículos con stock, de menor a mayor venta del mes).
export function MenosVendidos({ filas, total, $ }: { filas: FilaArticulo[]; total?: number | null; $: (x: number) => string }) {
  const refs = agruparReferencias(filas.filter((f) => Number(f.stock_actual) > 0), 1)
    .sort((a, b) => a.valor - b.valor || b.valor_stock - a.valor_stock).slice(0, 25);
  const ultima = (r: (typeof refs)[number]) => r.variantes.map((v) => v.ultima_venta).filter(Boolean).sort().pop() ?? null;
  return (
    <Panel titulo="Productos menos vendidos que tienen inventario" detalle={`Ventas del mes en curso, stock de hoy a costo. Toca una referencia para ver talla y color.${total && total > filas.length ? ` Effi entrega los ${entero(filas.length)} con menos venta de ${entero(total)} artículos con stock.` : ""}`}>
      {refs.length ? (
        <ul className="divide-y divide-line">
          {refs.map((r) => (
            <Fila key={r.clave} nombre={r.nombre} derecha={`vendió ${$(r.valor)} · stock ${entero(r.stock)} und · ${$(r.valor_stock)}`} v={r.valor_stock} tope={refs[0] ? Math.max(...refs.map((x) => x.valor_stock)) : 1} color="var(--amber)">
              <p className="text-muted mb-1">Última venta: {ultima(r) ?? "sin ventas registradas"}</p>
              <ul className="space-y-0.5">
                {r.variantes.map((v) => <li key={v.nombre} className="flex justify-between gap-2"><span>{v.variante}</span><span className="num text-muted">stock {entero(v.stock_actual)} · {$(Number(v.valor_stock) || 0)} · vendió {$(Number(v.valor_vendido) || 0)}</span></li>)}
              </ul>
            </Fila>
          ))}
        </ul>
      ) : <Vacio>Sin datos de inventario de Effi todavía.</Vacio>}
    </Panel>
  );
}
