import { dinero, entero } from "@/lib/formato";
import { horasHabiles } from "@/lib/gerencia-calculos";
import { luzDe, textoMeta, type Metas, type Parametros } from "@/lib/metas";
import { Tarjeta } from "./tableros";
import { Panel, TablaScroll, Vacio } from "./ui";
import { TablaDevoluciones } from "./revisar-devolucion";

// Lo que la fase 3 del documento de gerencia agrega al tablero de logística (igual en los tres tableros):
// flujo del día por corte, devoluciones en pesos y su revisión, productividad de empaque, peores ciudades y
// efectividad de cada transportadora por dropshipper. Sale de tablero_logistica_extra.
export type LogisticaExtra = {
  hoy: string; desde: string; hasta: string;
  flujo: { recibidos_hoy: number; cortes_hoy?: string[] | null; por_corte: Record<string, number>; despachados_hoy: number; pendientes: number; pendientes_desde: string[] };
  despachadas: number; despachadas_mes?: number; prendas_despachadas: number | null;
  devoluciones: {
    n: number; valor: number | null; sin_valor: number; recibidas: number; inventario: number; baja: number; reproceso: number; pendientes: number;
    lista: { clave: string; guia: string | null; remision: string | null; dropshipper: string; transportadora: string; recibida: string; valor: number | null; dias: number }[];
  };
  transportadoras: Record<string, { pct_devolucion: number | null; recaudo_pendiente: number | null; dias_pago: number | null }>;
  ciudades: { ciudad: string; guias: number; entregadas: number; devoluciones: number; cerradas: number; efectividad: number | null }[];
  transp_drop: { dropshipper: string; transportadora: string; cerradas: number; efectividad: number | null }[];
  dropshippers: { dropshipper: string; cerradas: number; devoluciones: number; pct_devolucion: number }[];
};

const pctTxt = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1).replace(".", ",")} %`);
const horasTxt = (h: number) => (h < 48 ? `${Math.round(h)} h` : `${(h / 24).toFixed(1).replace(".", ",")} días`);

// Pendientes por empacar: la guía más vieja en horas hábiles (sin sábados, domingos ni festivos) y cuántas pasan la meta.
export function pendientesHabiles(x: LogisticaExtra, metas: Metas) {
  const mas = x.flujo.pendientes_desde[0] ?? null;
  const horas = mas ? horasHabiles(mas) : null;
  const verde = metas.pendientes_horas?.verde;
  const fuera = verde != null ? x.flujo.pendientes_desde.filter((f) => horasHabiles(f) > verde).length : null;
  return { mas, horas, fuera, luz: luzDe("pendientes_horas", horas ?? (x.flujo.pendientes ? null : 0), metas) };
}

const hora12 = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return `${((h! + 11) % 12) + 1}:${String(m).padStart(2, "0")}`; };

// Empaque (L6): paquetes despachados en el mes ÷ (turnos pagados × personas por turno); costo por unidad = valor de
// los turnos ÷ paquetes despachados en el mes.
export function productividadEmpaque(x: LogisticaExtra, parametros: Parametros, metas: Metas) {
  const turnos = parametros.turnos_mes, personas = parametros.personas_turno, costoTurno = parametros.costo_turno_empaque;
  const paquetes = x.despachadas_mes ?? null;
  const porPersona = paquetes != null && turnos && personas ? paquetes / (turnos * personas) : null;
  const porTurno = paquetes != null && turnos ? paquetes / turnos : null;
  const costoUnidad = paquetes && turnos != null && costoTurno != null ? (turnos * costoTurno) / paquetes : null;
  return { paquetes, porPersona, porTurno, costoUnidad, luz: luzDe("empaque_persona", porPersona, metas) };
}

export function FlujoDia({ x, cuenta, metas, parametros, textoPeriodo }: { x: LogisticaExtra; cuenta: string; metas: Metas; parametros: Parametros; textoPeriodo: string }) {
  const p = pendientesHabiles(x, metas);
  const c = x.flujo.por_corte;
  const d = x.devoluciones;
  const $ = (v: unknown) => dinero(v, cuenta);
  const e = productividadEmpaque(x, parametros, metas);
  const cortes = x.flujo.cortes_hoy ?? [];
  const textoCortes = cortes.length ? cortes.map((k) => `${hora12(k)}: ${entero(c[k])}`).join(" · ") : "Hoy no hay cortes";
  return (
    <>
      <div>
        <p className="mb-2 text-xs text-muted">Flujo de <b className="text-text">hoy</b>. Cortes de pedidos: lunes a viernes 7:30 a. m. y 1:30 p. m.; sábados 7:30 a. m. y 10:30 a. m. Cada pedido cuenta en el primer corte después de que llegó; lo que llega después del último corte va al de las 7:30 del siguiente día con cortes (lo del sábado después de las 10:30 y el domingo, al lunes).</p>
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          <Tarjeta titulo="Pedidos recibidos hoy" valor={entero(x.flujo.recibidos_hoy)} luz="gris"
            nota={`Corte ${textoCortes} · para el siguiente corte: ${entero(c.siguiente)}`}
            info="Remisiones de dropshipping creadas hoy en Effi. El primer corte del día también suma lo que llegó después del último corte del día anterior con cortes." />
          <Tarjeta titulo="Despachados hoy" valor={entero(x.flujo.despachados_hoy)} luz="gris" nota="Guías que hoy pasaron de pendiente a en camino"
            info="Primer cambio de estado de la guía fuera de “pendiente”, según el historial de Effi (o el último cambio, si el historial no llegó)." />
          <Tarjeta titulo="Pendientes por empacar" valor={entero(x.flujo.pendientes)} luz={p.luz} meta={textoMeta("pendientes_horas", metas, $)}
            nota={p.horas != null ? `El más viejo lleva ${horasTxt(p.horas)} hábiles${p.fuera != null ? ` · ${entero(p.fuera)} pasan la meta` : ""}` : "No hay pendientes"}
            info="Guías vigentes en estado pendiente y sin relación de despacho, de los últimos 30 días. La antigüedad no cuenta sábados, domingos ni festivos de Colombia." />
          <Tarjeta titulo="Empaque del mes · por persona y turno" valor={e.porPersona != null ? `${entero(Math.round(e.porPersona))} paquetes` : "—"}
            luz={e.luz} meta={textoMeta("empaque_persona", metas, $)} sinDatos={e.paquetes == null}
            nota={e.porPersona != null
              ? `${entero(Math.round(e.porTurno ?? 0))} por turno · ${entero(e.paquetes)} paquetes en ${entero(parametros.turnos_mes)} turnos${e.costoUnidad != null ? ` · ${$(e.costoUnidad)} por paquete` : ""}`
              : `${entero(e.paquetes)} paquetes despachados este mes. Incompleto: falta registrar ${[!parametros.turnos_mes ? "los turnos pagados" : "", !parametros.personas_turno ? "las personas por turno" : ""].filter(Boolean).join(" y ")}`}
            info="Paquetes despachados en el mes (guías creadas este mes que ya salieron) ÷ (turnos pagados × personas por turno). Costo por paquete = turnos × valor del turno ÷ paquetes. Los turnos, las personas y el valor del turno los registra gerencia en “Valores de operación”." />
        </div>
      </div>
      <div>
        <p className="mb-2 text-xs text-muted">Devoluciones de las guías creadas <b className="text-text">{textoPeriodo}</b>. El flete de las devueltas lo paga el dropshipper: no se cuenta como pérdida.</p>
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          <Tarjeta titulo="Devoluciones en pesos · sin IVA" valor={$(d.valor ?? 0)} luz="gris" nota={`${entero(d.n)} guías devueltas${d.sin_valor ? ` · ${entero(d.sin_valor)} sin remisión para valorar` : ""}`}
            info="Subtotal sin IVA de la remisión de cada guía devuelta (precio de venta de la empresa)." />
          <Tarjeta titulo="Recibidas" valor={entero(d.recibidas)} luz="gris" nota={`${entero(d.inventario)} de vuelta al inventario · ${entero(d.reproceso)} a reproceso · ${entero(d.baja)} de baja`}
            info="Guías que quedaron en devolución en el periodo, y lo que logística registró al revisarlas." />
          <Tarjeta titulo="Pendientes por revisar" valor={entero(d.pendientes)} luz={d.pendientes ? (d.lista.some((z) => z.dias > (parametros.dias_revision_devolucion ?? Infinity)) ? "rojo" : "naranja") : "verde"}
            nota={d.lista[0] ? `La más vieja hace ${d.lista[0].dias.toLocaleString("es-CO")} días${parametros.dias_revision_devolucion != null ? ` · plazo ${parametros.dias_revision_devolucion} días` : " · plazo sin definir"}` : "Al día"}
            href="#devoluciones" info="Devoluciones de los últimos 90 días que logística todavía no ha marcado como revisadas." />
        </div>
      </div>
    </>
  );
}

export function DevolucionesPorRevisar({ x, cuenta, edita }: { x: LogisticaExtra; cuenta: string; edita: boolean }) {
  const l = x.devoluciones.lista;
  return (
    <Panel titulo="Devoluciones por revisar" detalle={edita ? "Marca cada devolución cuando la revises en la oficina: una por una o varias a la vez" : "Solo consulta: las marca la persona de logística"}>
      <div id="devoluciones" className="scroll-mt-4" />
      {l.length ? (
        <TablaDevoluciones filas={l} cuenta={cuenta} edita={edita} />
      ) : <Vacio>No hay devoluciones pendientes por revisar.</Vacio>}
    </Panel>
  );
}

export function EfectividadZonas({ x, textoPeriodo }: { x: LogisticaExtra; textoPeriodo: string }) {
  return (
    <details className="card p-4 sm:p-5">
      <summary className="cursor-pointer font-display font-semibold">Efectividad por ciudad y por dropshipper</summary>
      <p className="mt-2 text-xs text-muted">Guías creadas {textoPeriodo}. Es información para hablar con los dropshippers: ellos escogen la transportadora.</p>
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <div>
          <p className="mb-1 text-xs font-semibold">Las 10 ciudades con peor efectividad (mínimo 10 guías cerradas)</p>
          {x.ciudades.length ? (
            <TablaScroll>
              <thead><tr><th className="text-left">Ciudad</th><th className="text-right">Cerradas</th><th className="text-right">Devueltas</th><th className="text-right">Efectividad</th></tr></thead>
              <tbody>{x.ciudades.map((c) => <tr key={c.ciudad}><td>{c.ciudad}</td><td className="text-right num">{entero(c.cerradas)}</td><td className="text-right num">{entero(c.devoluciones)}</td><td className="text-right num">{pctTxt(c.efectividad)}</td></tr>)}</tbody>
            </TablaScroll>
          ) : <Vacio>Ninguna ciudad tiene 10 guías cerradas en el periodo.</Vacio>}
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold">Transportadora por dropshipper, de peor a mejor (mínimo 5 cerradas)</p>
          {x.transp_drop.length ? (
            <TablaScroll>
              <thead><tr><th className="text-left">Dropshipper</th><th className="text-left">Transportadora</th><th className="text-right">Cerradas</th><th className="text-right">Efectividad</th></tr></thead>
              <tbody>{x.transp_drop.map((c) => <tr key={`${c.dropshipper}|${c.transportadora}`}><td>{c.dropshipper}</td><td>{c.transportadora}</td><td className="text-right num">{entero(c.cerradas)}</td><td className="text-right num">{pctTxt(c.efectividad)}</td></tr>)}</tbody>
            </TablaScroll>
          ) : <Vacio>Sin suficientes guías cerradas.</Vacio>}
        </div>
      </div>
    </details>
  );
}
