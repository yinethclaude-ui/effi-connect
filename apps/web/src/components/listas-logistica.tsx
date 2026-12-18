import type { ReactNode } from "react";
import { dinero, entero, fechaHora } from "@/lib/formato";
import type { Celda, Hoja } from "@/lib/xlsx";
import { TablaScroll, Vacio } from "./ui";
import { BotonExcel } from "./boton-excel";
import { DecisionDuplicado } from "./decision-duplicado";

// Listas de los tableros de logística (con Excel) y comercial (solo consulta: sin la prop excel no hay descarga ni
// acciones). Todo sale de tablero_logistica, con el estado actual en Effi.
export type Guia = {
  sucursal: number; id: number; clave?: string; guia: string | null; fecha_trans: string; nombre_destinatario?: string; ciudad?: string;
  transportadora?: string; dropshipper?: string | null; contenido?: string; productos?: string | null; remision?: string | null;
  relacion?: string | null; est?: string; estado_effi?: string | null; ultimo_cambio?: string; dias?: number; dias_quieta?: number; valor_recaudo?: number | null;
};
export type Detalle = { referencia: string | null; descripcion: string; cantidad: number; subtotal: number; iva: number };
export type Remision = {
  sucursal: number; id: number; remision?: string; fecha_trans: string; dias?: number; total: number; subtotal?: number | null; impuestos?: number | null;
  cliente: string | null; dropshipper: string | null; ciudad: string | null; estado: string | null; estado_dropshipping?: string | null;
  relacion?: string | null; situacion?: string; guias_anuladas?: string | null; productos?: string | null; detalles?: Detalle[] | null;
};
export type GuiaDup = {
  clave: string; guia: string | null; transportadora: string | null; dropshipper: string | null; contacto: string | null; remision: string | null;
  fecha_trans: string; productos: string | null; contenido: string | null; valor_recaudo: number | null; estado: string; estado_effi: string | null; relacion: string | null;
  documento: string | null; telefono: string | null; direccion: string | null; ciudad: string | null; destinatario: string | null;
};
export type GrupoDup = {
  grupo: string; prioridad: "urgente" | "alta" | "media"; tipo: "mismo_dropshipper" | "distintos_dropshippers" | "productos_distintos"; ninguna_salio: boolean;
  destinatario: { nombre: string | null; documento: string | null; telefono: string | null; ciudad: string | null; direccion: string | null } | null;
  guias: GuiaDup[]; antes: { decision: string; nota: string; usuario: string | null; creado_en: string }[] | null;
};
export type Transp = { transportadora: string; guias: number; entregadas: number; devoluciones: number; abiertas: number; efectividad: number | null; flete?: number; dias_entrega?: number | null };
export type DatosLogistica = {
  hoy: string; desde: string | null; hasta: string; filtrado: boolean;
  sync: { guias: string | null; estados: string | null; relectura: string | null; relectura_en_curso: boolean; remisiones: string | null; remisiones_completas: boolean };
  estados_rango: Record<string, number>; estados_hoy: Record<string, number>; estados_30d: Record<string, number>;
  n_rezagadas: number; rezagadas: Guia[]; n_sin_escaneo: number; sin_escaneo: Guia[]; n_quietas: number; n_novedad: number; quietas: Guia[];
  remisiones_cargadas: boolean; n_sueltas: number; sueltas: Remision[]; n_anular_fuera: number;
  n_espera: number; espera: Remision[]; n_revisar: number; revisar: Remision[]; n_oficina: number; oficina: Remision[];
  cuadre: { total: number; con_guia: number; en_relacion: number; anular: number; espera: number; revisar: number; cuadra: boolean };
  n_duplicados: number; duplicados: GrupoDup[]; guias_por_anular: { clave: string; guia: string | null; fecha_trans: string; dropshipper: string | null; remision: string | null; est: string; transportadora: string | null; nota: string | null }[];
  duplicados_confirmados: { dropshipper: string; n: number }[]; transportadoras: Transp[];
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
const estadoGuia = (g: { est?: string; estado_effi?: string | null }) => g.estado_effi || NOMBRE_ESTADO[g.est ?? ""] || g.est || "—";
const remTxt = (r: Remision) => r.remision ?? `${r.sucursal}-${r.id}`;
// Producto con el nombre del inventario (de la remisión de la empresa); si aún no está, el texto del dropshipper en gris.
const Producto = ({ p, c }: { p?: string | null; c?: string | null }) =>
  p ? <span className="block truncate" title={c ? `${p}\nSegún el dropshipper: ${c}` : p}>{p}</span>
    : <span className="block truncate text-muted" title={c ?? undefined}>{c || "—"}</span>;

// ───────── Guías: rezagadas, despachadas sin escaneo, sin movimiento ─────────
export function ListaGuias({ filas, total, vacio, cols, excel }: { filas: Guia[]; total: number; vacio: string; cols: "rezagada" | "sin_escaneo" | "quieta"; excel?: string }) {
  if (!filas.length) return <Vacio>{vacio}</Vacio>;
  const vista = filas.slice(0, MOSTRAR);
  const quieta = cols === "quieta";
  const hoja: Celda[][] = [
    ["Guía", "Creada", quieta ? "Días sin cambio" : "Días", "Estado en Effi", "Último cambio de estado", "Remisión", "Relación de despacho", "Dropshipper", "Destinatario", "Ciudad", "Transportadora", "Producto (inventario)", "Contenido (como lo escribió el dropshipper)", "Recaudo"],
    ...filas.map((g) => [g.guia || `#${g.id}`, local(g.fecha_trans), (quieta ? g.dias_quieta : g.dias) ?? null, estadoGuia(g), local(g.ultimo_cambio), g.remision ?? "", g.relacion ?? "",
      g.dropshipper ?? "", g.nombre_destinatario ?? "", g.ciudad ?? "", g.transportadora ?? "", g.productos ?? "", g.contenido ?? "", g.valor_recaudo != null ? Number(g.valor_recaudo) : null]),
  ];
  const nombreHoja = cols === "quieta" ? "Sin movimiento" : cols === "sin_escaneo" ? "Despachadas sin escaneo" : "Rezagadas";
  return (
    <>
      <Cabeza texto={total > vista.length ? `Se muestran ${vista.length} de ${entero(total)}${excel ? `; el Excel trae ${entero(filas.length)}` : ""}.` : `${entero(total)} guías.`}
        excel={excel && <BotonExcel nombre={excel} hoja={nombreHoja} filas={hoja} />} />
      <TablaScroll>
        <thead><tr>
          <th className="text-left">Guía</th><th className="text-left">Creada</th><th className="text-right">{quieta ? "Días sin cambio" : "Días"}</th>
          <th className="text-left">Estado en Effi</th><th className="text-left">Último cambio</th><th className="text-left">Remisión</th>
          {cols === "sin_escaneo" && <th className="text-left">Relación</th>}
          <th className="text-left">Dropshipper</th><th className="text-left">Destinatario</th><th className="text-left">Producto</th>
        </tr></thead>
        <tbody>
          {vista.map((g) => (
            <tr key={g.clave ?? `${g.sucursal}-${g.id}`}>
              <td className="num">{g.guia || `#${g.id}`}</td><td>{local(g.fecha_trans)}</td>
              <td className="text-right num">{(quieta ? g.dias_quieta : g.dias) ?? "—"}</td>
              <td>{estadoGuia(g)}</td><td>{local(g.ultimo_cambio)}</td><td className="num">{g.remision ?? "—"}</td>
              {cols === "sin_escaneo" && <td className="num">{g.relacion ?? "—"}</td>}
              <td>{g.dropshipper ?? "—"}</td>
              <td className="max-w-56 truncate" title={`${g.nombre_destinatario ?? ""} · ${g.ciudad ?? ""}`}>{g.nombre_destinatario}{g.ciudad ? ` · ${g.ciudad}` : ""}</td>
              <td className="max-w-72"><Producto p={g.productos} c={g.contenido} /></td>
            </tr>
          ))}
        </tbody>
      </TablaScroll>
    </>
  );
}

// ───────── Remisiones: para anular, en espera, revisar antes de anular, oficina ─────────
type TipoRem = "anular" | "espera" | "revisar" | "oficina";
const TEXTO_REM: Record<TipoRem, string> = {
  anular: "Remisiones de dropshipping vigentes, sin ninguna guía vigente y sin relación de despacho: rechazadas (de cualquier fecha) o pendientes de aprobación con más de 2 días. Se anulan en Effi; el Excel trae el consolidado de productos para el ajuste de inventario.",
  espera: "Pendientes de aprobación sin guía, con 2 días o menos. Si no reciben guía pasan solas a “para anular”.",
  revisar: "No anular en bloque: están en una relación de despacho sin guía vigente (guía anulada o nunca tuvo), o están aprobadas sin guía vigente. Revisar una por una.",
  oficina: "Remisiones sin transacción dropshipping (ventas de oficina o punto de venta) que no tienen guía. Van aparte y nunca entran en anulaciones automáticas.",
};
const HOJA_REM: Record<TipoRem, string> = { anular: "Remisiones a anular", espera: "En espera", revisar: "Revisar antes de anular", oficina: "Remisiones de oficina" };

export function libroRemisiones(filas: Remision[], tipo: TipoRem): Hoja[] {
  const principal: Celda[][] = [
    ["Remisión", "Fecha creación", "Días", "Dropshipper", "Estado dropshipping", "Situación guía", "Guía(s) anulada(s)", "Relación de despacho", "Cliente", "Ciudad", "Productos", "Subtotal sin IVA", "IVA", "Total con IVA"],
    ...filas.map((r) => [remTxt(r), local(r.fecha_trans), r.dias ?? null, r.dropshipper ?? "", r.estado_dropshipping ?? "", r.situacion ?? "", r.guias_anuladas ?? "", r.relacion ?? "",
      r.cliente ?? "", r.ciudad ?? "", r.productos ?? "", r.subtotal != null ? Number(r.subtotal) : null, r.impuestos != null ? Number(r.impuestos) : null, Number(r.total)]),
  ];
  if (tipo !== "anular") return [{ nombre: HOJA_REM[tipo], filas: principal }];
  const cons = new Map<string, { ref: string; desc: string; u: number; n: Set<string>; sub: number; iva: number }>();
  const detalle: Celda[][] = [["Remisión", "Fecha creación", "Referencia", "Descripción", "Cantidad", "Subtotal sin IVA", "IVA", "Total con IVA"]];
  let sinDetalle = 0;
  for (const r of filas) {
    if (!r.detalles?.length) { sinDetalle++; continue; }
    for (const d of r.detalles) {
      const k = `${d.referencia ?? ""}|${d.descripcion}`;
      const c = cons.get(k) ?? { ref: d.referencia ?? "", desc: d.descripcion, u: 0, n: new Set<string>(), sub: 0, iva: 0 };
      c.u += Number(d.cantidad); c.n.add(remTxt(r)); c.sub += Number(d.subtotal); c.iva += Number(d.iva);
      cons.set(k, c);
      detalle.push([remTxt(r), local(r.fecha_trans), d.referencia ?? "", d.descripcion, Number(d.cantidad), Number(d.subtotal), Number(d.iva), Number(d.subtotal) + Number(d.iva)]);
    }
  }
  const filasCons = [...cons.values()].sort((a, b) => a.desc.localeCompare(b.desc));
  const consolidado: Celda[][] = [
    ["Referencia", "Descripción", "Unidades", "N.º remisiones", "Subtotal sin IVA", "Total con IVA"],
    ...filasCons.map((c) => [c.ref, c.desc, c.u, c.n.size, Math.round(c.sub), Math.round(c.sub + c.iva)]),
    ["", "TOTAL", filasCons.reduce((a, c) => a + c.u, 0), filas.length - sinDetalle, Math.round(filasCons.reduce((a, c) => a + c.sub, 0)), Math.round(filasCons.reduce((a, c) => a + c.sub + c.iva, 0))],
    ...(sinDetalle ? [["", `${sinDetalle} remisiones aún sin detalle de productos (se completa en la próxima lectura de Effi)`]] : []),
  ];
  return [{ nombre: HOJA_REM.anular, filas: principal }, { nombre: "Consolidado productos", filas: consolidado }, { nombre: "Detalle por remisión", filas: detalle }];
}

export function ListaRemisiones({ filas, total, tipo, cuenta, excel, extra }: { filas: Remision[]; total: number; tipo: TipoRem; cuenta: string; excel?: string; extra?: ReactNode }) {
  if (!filas.length) return <Vacio>{tipo === "anular" ? "No hay remisiones para anular en este periodo." : tipo === "espera" ? "No hay remisiones en espera." : tipo === "revisar" ? "No hay remisiones por revisar." : "No hay remisiones de oficina sin guía."}</Vacio>;
  const vista = filas.slice(0, MOSTRAR);
  return (
    <>
      <Cabeza texto={<>{TEXTO_REM[tipo]} {entero(total)} remisiones{total > vista.length ? `; se muestran ${vista.length}${excel ? `, el Excel trae ${entero(filas.length)}` : ""}` : ""}.{extra}</>}
        excel={excel && <BotonExcel nombre={excel} hojas={libroRemisiones(filas, tipo)} />} />
      <TablaScroll>
        <thead><tr>
          <th className="text-left">Remisión</th><th className="text-left">Creada</th><th className="text-right">Días</th>
          {tipo !== "oficina" && <><th className="text-left">Dropshipper</th><th className="text-left">Estado dropshipping</th></>}
          <th className="text-left">Situación</th><th className="text-left">Cliente</th><th className="text-left">Producto</th><th className="text-right">Total</th>
        </tr></thead>
        <tbody>
          {vista.map((r) => (
            <tr key={`${r.sucursal}-${r.id}`}>
              <td className="num">{remTxt(r)}</td><td>{local(r.fecha_trans)}</td><td className="text-right num">{r.dias ?? "—"}</td>
              {tipo !== "oficina" && <><td>{r.dropshipper ?? "—"}</td><td>{r.estado_dropshipping ?? "—"}</td></>}
              <td className="max-w-64">{r.situacion ?? "—"}{r.guias_anuladas && !r.situacion?.includes(r.guias_anuladas) ? <span className="block text-xs text-muted num">Anulada: {r.guias_anuladas}</span> : null}</td>
              <td className="max-w-48 truncate" title={r.cliente ?? undefined}>{r.cliente ?? "—"}</td>
              <td className="max-w-72 truncate" title={r.productos ?? undefined}>{r.productos ?? "—"}</td>
              <td className="text-right num">{dinero(r.total, cuenta)}</td>
            </tr>
          ))}
        </tbody>
      </TablaScroll>
    </>
  );
}

// Comercial (solo consulta) usa la lista de "para anular" sin Excel.
export function Sueltas({ filas, total, cuenta, excel }: { filas: Remision[]; total: number; cuenta: string; excel?: string }) {
  return <ListaRemisiones filas={filas} total={total} tipo="anular" cuenta={cuenta} excel={excel} />;
}

// ───────── Posibles duplicados ─────────
const PRIORIDAD: Record<GrupoDup["prioridad"], { texto: string; clase: string }> = {
  urgente: { texto: "Prioridad muy alta · ninguna ha salido", clase: "border-red/60 bg-red/[0.04]" },
  alta: { texto: "Prioridad alta", clase: "border-amber/60" },
  media: { texto: "Prioridad media · confirmar", clase: "border-line" },
};
const TIPO: Record<GrupoDup["tipo"], string> = {
  mismo_dropshipper: "Mismo dropshipper y mismos productos",
  distintos_dropshippers: "Distintos dropshippers y mismos productos (pueden trabajar en conjunto)",
  productos_distintos: "Productos distintos: confirmar si es otra venta",
};

export function Duplicados({ grupos, cuenta, decidir, excel }: { grupos: GrupoDup[]; cuenta: string; decidir?: boolean; excel?: string }) {
  if (!grupos.length) return <Vacio>No hay posibles duplicados abiertos en este periodo.</Vacio>;
  const hoja: Celda[][] = [
    ["Grupo", "Prioridad", "Tipo", "Destinatario", "Cédula", "Teléfono", "Ciudad", "Dirección", "Guía", "Dropshipper", "Contacto dropshipper", "Transportadora", "Remisión", "Creada", "Producto (inventario)", "Contenido (dropshipper)", "Recaudo", "Estado", "Relación de despacho"],
    ...grupos.flatMap((gr, i) => gr.guias.map((g) => [i + 1, gr.prioridad, TIPO[gr.tipo], gr.destinatario?.nombre ?? "", gr.destinatario?.documento ?? "", gr.destinatario?.telefono ?? "", gr.destinatario?.ciudad ?? "", gr.destinatario?.direccion ?? "",
      g.guia ?? "", g.dropshipper ?? "", g.contacto ?? "", g.transportadora ?? "", g.remision ?? "", local(g.fecha_trans), g.productos ?? "", g.contenido ?? "",
      g.valor_recaudo != null ? Number(g.valor_recaudo) : null, g.estado_effi ?? NOMBRE_ESTADO[g.estado] ?? g.estado, g.relacion ?? ""])),
  ];
  return (
    <div className="space-y-3">
      <Cabeza texto="Dos o más guías vigentes para el mismo destinatario (cédula, teléfono, o nombre y dirección) creadas en 3 días, de cualquier dropshipper. Una decisión cerrada no vuelve a salir para esas guías; si llega otra guía para la misma persona, sale una alerta nueva."
        excel={excel && <BotonExcel nombre={excel} hoja="Posibles duplicados" filas={hoja} />} />
      {grupos.map((gr) => {
        const p = PRIORIDAD[gr.prioridad];
        const d = gr.destinatario;
        return (
          <div key={gr.grupo} className={`rounded-xl border p-3 ${p.clase}`}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-sm font-semibold">{d?.nombre ?? "—"}</span>
              <span className="text-xs text-muted">{[d?.documento && `CC ${d.documento}`, d?.telefono && `Tel. ${d.telefono}`, d?.ciudad, d?.direccion].filter(Boolean).join(" · ")}</span>
              <span className="ml-auto text-xs font-semibold">{p.texto}</span>
            </div>
            <p className="text-xs text-muted mt-0.5">{TIPO[gr.tipo]}</p>
            <div className="mt-2 grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(gr.guias.length, 3)}, minmax(0, 1fr))` }}>
              {gr.guias.map((g) => (
                <div key={g.clave} className="rounded-lg border border-line p-2 text-xs space-y-0.5 min-w-0">
                  <div className="font-semibold text-sm">{g.dropshipper ?? "Sin dropshipper"}</div>
                  {g.contacto && <div className="text-muted">{g.contacto}</div>}
                  <div className="num">Guía {g.guia ?? "sin número"} · {g.transportadora ?? "—"}</div>
                  <div className="num">Remisión {g.remision ?? "—"} · {local(g.fecha_trans)}</div>
                  <div><span className="text-muted">En inventario: </span><b className="font-semibold text-text">{g.productos ?? "aún sin cargar"}</b></div>
                  <div className="text-muted">Según el dropshipper: {g.contenido ?? "—"}</div>
                  <div>Recaudo {g.valor_recaudo != null ? dinero(g.valor_recaudo, cuenta) : "—"} · {g.estado_effi ?? NOMBRE_ESTADO[g.estado] ?? g.estado}</div>
                  <div className={g.relacion ? "text-amber" : "text-muted"}>{g.relacion ? `En relación de despacho ${g.relacion}` : "Sin relación de despacho"}</div>
                  {(g.documento !== d?.documento || g.telefono !== d?.telefono) && <div className="text-muted">Destinatario: {g.destinatario} · {g.documento ?? ""} {g.telefono ?? ""}</div>}
                </div>
              ))}
            </div>
            {gr.antes?.length ? <p className="mt-2 text-xs text-muted">Antes: {gr.antes.map((a) => `${a.decision === "duplicado" ? "duplicado" : "ventas distintas"} (${a.usuario ?? "—"}, ${local(a.creado_en)}): ${a.nota}`).join(" · ")}</p> : null}
            {decidir && <DecisionDuplicado cuenta={cuenta} guias={gr.guias.map((g) => ({ clave: g.clave, texto: `${g.guia ?? "Sin número"} · ${g.dropshipper ?? "—"} · ${local(g.fecha_trans)}` }))} />}
          </div>
        );
      })}
    </div>
  );
}

export function GuiasPorAnular({ filas }: { filas: DatosLogistica["guias_por_anular"] }) {
  if (!filas.length) return null;
  return (
    <div className="mt-4">
      <p className="text-xs font-semibold mb-1">Guías por anular (duplicados confirmados que siguen vigentes en Effi)</p>
      <TablaScroll>
        <thead><tr><th className="text-left">Guía</th><th className="text-left">Creada</th><th className="text-left">Dropshipper</th><th className="text-left">Remisión</th><th className="text-left">Estado</th><th className="text-left">Nota</th></tr></thead>
        <tbody>
          {filas.map((g) => (
            <tr key={g.clave}><td className="num">{g.guia ?? "—"}</td><td>{local(g.fecha_trans)}</td><td>{g.dropshipper ?? "—"}</td><td className="num">{g.remision ?? "—"}</td>
              <td>{NOMBRE_ESTADO[g.est] ?? g.est}</td><td className="max-w-80 truncate" title={g.nota ?? undefined}>{g.nota ?? "—"}</td></tr>
          ))}
        </tbody>
      </TablaScroll>
    </div>
  );
}
