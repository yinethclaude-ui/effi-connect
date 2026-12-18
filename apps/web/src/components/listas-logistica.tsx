import type { ReactNode } from "react";
import { dinero, entero, fechaHora } from "@/lib/formato";
import { TablaScroll, Vacio } from "./ui";
import { BotonExcel } from "./boton-excel";

// Listas de los tableros de logística (con Excel) y comercial (solo consulta: sin la prop excel no hay descarga).
export type Guia = { sucursal: number; id: number; guia: string | null; fecha_trans: string; nombre_destinatario?: string; destinatario?: string; ciudad?: string; transportadora?: string; dropshipper?: string | null; contenido?: string; productos?: string | null; dias?: number; est?: string; estado?: string; ultimo_cambio?: string; telefono?: string; direccion?: string; grupo?: number };
export type Remision = { sucursal: number; id: number; fecha_trans: string; total: number; cliente: string | null; dropshipper: string | null; ciudad: string | null; estado: string | null; estado_dropshipping?: string | null; productos?: string | null };
export type Transp = { transportadora: string; guias: number; entregadas: number; devoluciones: number; abiertas: number; efectividad: number | null; flete?: number; dias_entrega?: number | null };
export type DatosLogistica = {
  hoy: string; desde: string; hasta: string; filtrado: boolean; estados_rango: Record<string, number>; estados_hoy: Record<string, number>; estados_30d: Record<string, number>;
  n_rezagadas: number; rezagadas: Guia[]; n_quietas: number; quietas: Guia[];
  n_duplicados: number; duplicados: Guia[]; remisiones_cargadas: boolean; n_sueltas: number; sueltas: Remision[]; transportadoras: Transp[];
};

export const ESTADOS = [
  { id: "PENDIENTE", label: "Generadas sin salir" }, { id: "EN_TRANSITO", label: "En tránsito" }, { id: "NOVEDAD", label: "Con novedad" },
  { id: "EN_OFICINA", label: "En oficina" }, { id: "ENTREGADO", label: "Entregadas" }, { id: "DEVOLUCION", label: "Devueltas" },
  { id: "SIN_ESTADO", label: "Sin estado en Effi (transportadora propia o manual)" },
];
export const NOMBRE_ESTADO: Record<string, string> = Object.fromEntries(ESTADOS.map((e) => [e.id, e.label]));

const MOSTRAR = 100;
const Cabeza = ({ texto, excel }: { texto: ReactNode; excel?: ReactNode }) => (
  <div className="mb-2 flex flex-wrap items-center gap-2"><p className="text-xs text-muted flex-1 min-w-60">{texto}</p>{excel}</div>
);
const local = (iso: string | null | undefined) => (iso ? fechaHora(iso) : "");
// Producto con el nombre del inventario (de la remisión de la empresa); si aún no está, el texto del dropshipper en gris.
const Producto = ({ p, c }: { p?: string | null; c?: string }) =>
  p ? <span className="block truncate" title={c ? `${p}\nSegún el dropshipper: ${c}` : p}>{p}</span>
    : <span className="block truncate text-muted" title={c}>{c || "—"}</span>;

export function ListaGuias({ filas, total, vacio, cols, excel }: { filas: Guia[]; total: number; vacio: string; cols: "rezagada" | "quieta"; excel?: string }) {
  if (!filas.length) return <Vacio>{vacio}</Vacio>;
  const vista = filas.slice(0, MOSTRAR);
  const hoja = [
    ["Guía", "Creada", ...(cols === "quieta" ? ["Estado", "Último cambio", "Días quieta"] : ["Días"]), "Destinatario", "Ciudad", "Transportadora", "Dropshipper", "Producto (inventario)", "Contenido (como lo escribió el dropshipper)"],
    ...filas.map((g) => [g.guia || `#${g.id}`, local(g.fecha_trans),
      ...(cols === "quieta" ? [NOMBRE_ESTADO[g.est ?? ""] ?? g.est ?? "", local(g.ultimo_cambio), g.dias ?? null] : [g.dias ?? null]),
      g.nombre_destinatario ?? "", g.ciudad ?? "", g.transportadora ?? "", g.dropshipper ?? "", g.productos ?? "", g.contenido ?? ""]),
  ];
  return (
    <>
      <Cabeza texto={total > vista.length ? `Se muestran ${vista.length} de ${entero(total)}${excel ? `; el Excel trae ${entero(filas.length)}` : ""}.` : `${entero(total)} guías.`}
        excel={excel && <BotonExcel nombre={excel} hoja={cols === "quieta" ? "Sin movimiento" : "Rezagadas"} filas={hoja} />} />
      <TablaScroll>
        <thead><tr>
          <th className="text-left">Guía</th><th className="text-left">Creada</th>
          {cols === "quieta" && <th className="text-left">Estado</th>}
          <th className="text-right">{cols === "quieta" ? "Días quieta" : "Días"}</th>
          <th className="text-left">Destinatario</th><th className="text-left">Ciudad</th><th className="text-left">Transportadora</th>
          {cols === "rezagada" && <th className="text-left">Dropshipper</th>}
          <th className="text-left">Producto</th>
        </tr></thead>
        <tbody>
          {vista.map((g) => (
            <tr key={`${g.sucursal}-${g.id}`}>
              <td className="num">{g.guia || `#${g.id}`}</td><td>{local(g.fecha_trans)}</td>
              {cols === "quieta" && <td>{NOMBRE_ESTADO[g.est ?? ""] ?? g.est}</td>}
              <td className="text-right num">{g.dias ?? "—"}</td>
              <td className="max-w-56 truncate" title={g.nombre_destinatario}>{g.nombre_destinatario}</td><td>{g.ciudad}</td><td>{g.transportadora}</td>
              {cols === "rezagada" && <td>{g.dropshipper ?? "—"}</td>}
              <td className="max-w-72"><Producto p={g.productos} c={g.contenido} /></td>
            </tr>
          ))}
        </tbody>
      </TablaScroll>
    </>
  );
}

export function Duplicados({ filas, excel }: { filas: Guia[]; excel?: string }) {
  if (!filas.length) return <Vacio>No se encontraron guías repetidas en los últimos 15 días.</Vacio>;
  const grupos = [...new Set(filas.map((f) => f.grupo))];
  const hoja = [
    ["Grupo", "Guía", "Creada", "Estado", "Destinatario", "Teléfono", "Dirección", "Ciudad", "Dropshipper", "Producto (inventario)", "Contenido (como lo escribió el dropshipper)"],
    ...filas.map((g) => [g.grupo ?? null, g.guia || `#${g.id}`, local(g.fecha_trans), NOMBRE_ESTADO[g.estado ?? ""] ?? g.estado ?? "",
      g.destinatario ?? "", g.telefono ?? "", g.direccion ?? "", g.ciudad ?? "", g.dropshipper ?? "", g.productos ?? "", g.contenido ?? ""]),
  ];
  return (
    <div className="space-y-3">
      <Cabeza texto="Guías del mismo dropshipper para el mismo cliente (documento, teléfono o dirección) con los mismos productos, creadas el mismo día o en días seguidos. Revísalas antes de despachar: puede ser una venta creada dos veces."
        excel={excel && <BotonExcel nombre={excel} hoja="Posibles duplicados" filas={hoja} />} />
      {grupos.map((gr) => {
        const gs = filas.filter((f) => f.grupo === gr);
        return (
          <div key={gr} className="rounded-xl border border-amber/40 p-3">
            <div className="text-sm font-semibold">{gs[0]!.destinatario} · {gs[0]!.ciudad}{gs[0]!.dropshipper ? ` · ${gs[0]!.dropshipper}` : ""}</div>
            <div className="text-xs text-muted mt-0.5">Según el dropshipper: {gs[0]!.contenido}</div>
            <ul className="mt-2 space-y-1.5 text-xs">
              {gs.map((g) => (
                <li key={`${g.sucursal}-${g.id}`}>
                  <span className="num">{g.guia || `#${g.id}`} · {local(g.fecha_trans)} · {NOMBRE_ESTADO[g.estado ?? ""] ?? g.estado}</span>
                  <div className="mt-0.5"><span className="text-muted">En inventario: </span><b className="font-semibold text-text">{g.productos ?? "aún sin cargar"}</b></div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export function Sueltas({ filas, total, cuenta, excel }: { filas: Remision[]; total: number; cuenta: string; excel?: string }) {
  if (!filas.length) return <Vacio>Todas las remisiones de los últimos 30 días tienen guía.</Vacio>;
  const vista = filas.slice(0, MOSTRAR);
  const hoja = [
    ["Remisión", "Fecha", "Cliente", "Dropshipper", "Estado dropshipping", "Ciudad", "Producto (inventario)", "Total"],
    ...filas.map((r) => [`${r.sucursal}-${r.id}`, local(r.fecha_trans), r.cliente ?? "", r.dropshipper ?? "Venta directa", r.estado_dropshipping ?? "", r.ciudad ?? "", r.productos ?? "", Number(r.total)]),
  ];
  return (
    <>
      <Cabeza texto={`Remisiones de venta vigentes, de más de un día, sin ninguna guía de transporte (${entero(total)}). Hay que anularlas en Effi si la venta no va, o generarles la guía.${total > vista.length ? ` Se muestran ${vista.length}${excel ? `; el Excel trae ${entero(filas.length)}` : ""}.` : ""}`}
        excel={excel && <BotonExcel nombre={excel} hoja="Remisiones sin guía" filas={hoja} />} />
      <TablaScroll>
        <thead><tr><th className="text-left">Remisión</th><th className="text-left">Fecha</th><th className="text-left">Cliente</th><th className="text-left">Dropshipper</th><th className="text-left">Ciudad</th><th className="text-left">Producto</th><th className="text-right">Total</th></tr></thead>
        <tbody>
          {vista.map((r) => (
            <tr key={`${r.sucursal}-${r.id}`}>
              <td className="num">{r.sucursal}-{r.id}</td><td>{local(r.fecha_trans)}</td><td>{r.cliente ?? "—"}</td>
              <td>{r.dropshipper ?? "Venta directa"}</td><td>{r.ciudad ?? "—"}</td><td className="max-w-72 truncate" title={r.productos ?? undefined}>{r.productos ?? "—"}</td><td className="text-right num">{dinero(r.total, cuenta)}</td>
            </tr>
          ))}
        </tbody>
      </TablaScroll>
    </>
  );
}
