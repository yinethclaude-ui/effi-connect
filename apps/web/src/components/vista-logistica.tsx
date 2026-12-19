import { entero, fechaHora, haceCuanto, pct, dinero } from "@/lib/formato";
import { semaforoEfectividad } from "@/lib/paises";
import type { Celda } from "@/lib/xlsx";
import { Tarjeta, type Luz } from "./tableros";
import { Chip, Panel, TablaScroll, Vacio } from "./ui";
import { BotonExcel } from "./boton-excel";
import { luzDe, textoMeta, type Metas, type Parametros } from "@/lib/metas";
import { DevolucionesPorRevisar, EfectividadZonas, FlujoDia, type LogisticaExtra } from "./logistica-extra";
import { Duplicados, ESTADOS, GuiasPorAnular, ListaGuias, ListaRemisiones, type DatosLogistica } from "./listas-logistica";

// El tablero de logística completo, igual en los tres tableros:
// - modo "logistica": descarga Excel y decide los posibles duplicados.
// - modo "consulta" (gerencia y comercial): lo mismo, solo para ver; sin Excel ni decisiones.
// Arriba los indicadores de entrega (solo consulta), luego las 8 tarjetas, el cuadre y las listas.
export type InformeDuplicados = {
  n_decisiones: number; n_duplicados: number;
  por_dropshipper: { dropshipper: string; duplicados: number; ya_anuladas: number; ventas_distintas: number }[];
  detalle: { id: number; creado_en: string; decision: string; usuario: string | null; nota: string; guia: string; dropshipper: string; remision: string | null; destinatario: string | null; anulada: boolean; resultado: string }[];
};
export const VISTAS_LOGISTICA = [
  { id: "rezagadas", label: "Guías rezagadas" }, { id: "sin_escaneo", label: "Despachadas sin escaneo" },
  { id: "anular", label: "Remisiones para anular" }, { id: "espera", label: "En espera" },
  { id: "revisar", label: "Revisar antes de anular" }, { id: "oficina", label: "Remisiones de oficina" },
  { id: "quietas", label: "Sin movimiento / novedad" }, { id: "duplicados", label: "Posibles duplicados" },
  { id: "informe", label: "Duplicados por dropshipper" },
] as const;
export type VistaLogistica = (typeof VISTAS_LOGISTICA)[number]["id"];
export const leerVista = (v: unknown): VistaLogistica => {
  const x = v === "sueltas" ? "anular" : v;
  return VISTAS_LOGISTICA.find((y) => y.id === x)?.id ?? "rezagadas";
};

const luz = (n: number, naranja = 1, rojo = 10): Luz => (n >= rojo ? "rojo" : n >= naranja ? "naranja" : "verde");
const n = (x: unknown) => Number(x) || 0;
const minutos = (iso: string | null) => (iso ? (Date.now() - Date.parse(iso)) / 60000 : Infinity);
const pctTxt = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(1).replace(".", ",")} %`);

export function VistaLogistica({ d, informe, cuenta, modo, ruta, conservar, vista, orden, rezago, quieta, dd, textoPeriodo, metas = {}, extra, parametros = {} }: {
  d: DatosLogistica; informe: InformeDuplicados | null; cuenta: string; modo: "logistica" | "consulta";
  ruta: string; conservar: Record<string, string>; vista: VistaLogistica; orden: string; rezago: number; quieta: number;
  dd?: string; textoPeriodo: string; metas?: Metas; extra?: LogisticaExtra | null; parametros?: Parametros;
}) {
  const edita = modo === "logistica";
  const href = (v: string) => `${ruta}?${new URLSearchParams({ ...conservar, o: orden, v })}#listas`;
  const sufijo = `${cuenta}-${d.hoy}`;
  const xl = (nombre: string) => (edita ? `${nombre}-${sufijo}` : undefined);
  const rem = d.remisiones_cargadas;
  const remTxt = (x: number) => (rem ? entero(x) : "—");
  const viejoG = minutos(d.sync.guias) > 20;
  const viejoR = minutos(d.sync.remisiones) > 6 * 60;
  const nVista: Record<VistaLogistica, number | null> = {
    rezagadas: d.n_rezagadas, sin_escaneo: d.n_sin_escaneo, anular: d.n_sueltas, espera: d.n_espera, revisar: d.n_revisar,
    oficina: d.n_oficina, quietas: d.n_quietas, duplicados: d.n_duplicados, informe: informe?.n_duplicados ?? null,
  };
  // Indicadores de entrega del periodo (por transportadora, con su estado actual).
  const t = d.transportadoras;
  const tot = t.reduce((a, x) => ({ g: a.g + n(x.guias), e: a.e + n(x.entregadas), dv: a.dv + n(x.devoluciones), f: a.f + n(x.flete) }), { g: 0, e: 0, dv: 0, f: 0 });
  const cerradas = tot.e + tot.dv;
  const efectividad = cerradas ? tot.e / cerradas : null;
  const devol = cerradas ? tot.dv / cerradas : null;
  const conDias = t.filter((x) => x.dias_entrega != null && n(x.entregadas) > 0);
  const nDias = conDias.reduce((a, x) => a + n(x.entregadas), 0);
  const diasEntrega = nDias ? conDias.reduce((a, x) => a + n(x.dias_entrega) * n(x.entregadas), 0) / nDias : null;
  const periodo = d.filtrado ? textoPeriodo : "de los últimos 30 días";

  return (
    <div className="space-y-4">
      <div className={`rounded-xl border px-3 py-2 text-xs ${viejoG || viejoR || !d.sync.remisiones_completas ? "border-amber/60 bg-amber/[0.06]" : "border-line"}`}>
        <span className="text-muted">Última lectura de Effi · </span>
        guías <b className="font-semibold">{fechaHora(d.sync.guias)}</b> ({haceCuanto(d.sync.guias)})
        {" · "}estados <b className="font-semibold">{fechaHora(d.sync.estados)}</b>
        {" · "}relectura completa de guías <b className="font-semibold">{fechaHora(d.sync.relectura)}</b>{d.sync.relectura_en_curso ? " (en curso)" : ""}
        {" · "}remisiones <b className="font-semibold">{fechaHora(d.sync.remisiones)}</b> ({haceCuanto(d.sync.remisiones)})
        {viejoG && <span className="block mt-1 text-amber font-semibold">⚠️ Las guías no se leen de Effi hace más de 20 minutos: los números pueden estar desactualizados.</span>}
        {viejoR && <span className="block mt-1 text-amber font-semibold">⚠️ Las remisiones no se leen de Effi hace más de 6 horas: las tarjetas de remisiones pueden estar desactualizadas.</span>}
        {!d.sync.remisiones_completas && rem && <span className="block mt-1 text-amber font-semibold">⚠️ Las remisiones todavía no traen la relación de despacho ni el detalle de productos. Falta desplegar la función “proveeduria” en Supabase; hasta entonces “para anular” puede incluir remisiones que ya están en una relación.</span>}
      </div>

      <div>
        <p className="mb-2 text-xs text-muted">Indicadores de entrega de las guías creadas <b className="text-text">{periodo}</b> (solo consulta).</p>
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
          <Tarjeta titulo="Guías" valor={entero(tot.g)} luz="gris" nota={`${entero(tot.e)} entregadas · ${entero(tot.dv)} devueltas`} />
          <Tarjeta titulo="Efectividad de entrega" valor={pctTxt(efectividad)} luz={luzDe("efectividad", efectividad, metas)} meta={textoMeta("efectividad", metas, (x) => dinero(x, cuenta))} nota="Entregadas / (entregadas + devueltas)" />
          <Tarjeta titulo="Devoluciones" valor={pctTxt(devol)} luz={luzDe("devoluciones", devol, metas)} meta={textoMeta("devoluciones", metas, (x) => dinero(x, cuenta))} nota="De las guías ya cerradas" />
          <Tarjeta titulo="Días de entrega" valor={diasEntrega != null ? `${diasEntrega.toFixed(1).replace(".", ",")} días` : "—"} luz={luzDe("dias_entrega", diasEntrega, metas)} meta={textoMeta("dias_entrega", metas, (x) => dinero(x, cuenta))} nota="Promedio desde que se crea la guía" />
          <Tarjeta titulo="Flete por guía" valor={tot.g ? dinero(tot.f / tot.g, cuenta) : "—"} luz="gris" nota={`Total ${dinero(tot.f, cuenta)}`} />
        </div>
      </div>

      {extra && <FlujoDia x={extra} cuenta={cuenta} metas={metas} parametros={parametros} textoPeriodo={periodo} />}

      <div>
        <p className="mb-2 text-xs text-muted">Avisos de lo creado <b className="text-text">{textoPeriodo}</b>{d.filtrado ? ` (${d.desde} al ${d.hasta})` : ": guías de los últimos 150 días y todas las remisiones"}. Toca una tarjeta para ver el listado.</p>
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          <Tarjeta titulo="1 · Guías rezagadas" valor={entero(d.n_rezagadas)} luz={luz(d.n_rezagadas, 1, 10)} nota={`Generadas, vigentes, sin relación de despacho y de más de ${rezago} día(s)`} href={href("rezagadas")} />
          <Tarjeta titulo="2 · Despachadas sin escaneo" valor={entero(d.n_sin_escaneo)} luz={luz(d.n_sin_escaneo, 1, 10)} nota="Ya en relación de despacho pero la transportadora no las ha escaneado" href={href("sin_escaneo")} />
          <Tarjeta titulo="3 · Remisiones para anular" valor={remTxt(d.n_sueltas)} luz={rem ? luz(d.n_sueltas, 1, 10) : "gris"} nota="Sin guía vigente ni relación: rechazadas o pendientes de más de 2 días" href={href("anular")} />
          <Tarjeta titulo="4 · Remisiones en espera" valor={remTxt(d.n_espera)} luz={rem ? (d.n_espera ? "naranja" : "verde") : "gris"} nota="Pendientes de aprobación de 2 días o menos" href={href("espera")} />
          <Tarjeta titulo="5 · Revisar antes de anular" valor={remTxt(d.n_revisar)} luz={rem ? luz(d.n_revisar, 1, 10) : "gris"} nota="En relación sin guía vigente, o aprobadas sin guía" href={href("revisar")} />
          <Tarjeta titulo="6 · Remisiones de oficina" valor={remTxt(d.n_oficina)} luz="gris" nota="Sin dropshipping; nunca se anulan en automático" href={href("oficina")} />
          <Tarjeta titulo="7 · Sin movimiento / novedad" valor={entero(d.n_quietas)} luz={luz(d.n_quietas, 1, 15)} nota={`${entero(d.n_novedad)} con novedad · ${quieta}+ días sin cambio`} href={href("quietas")} />
          <Tarjeta titulo="8 · Posibles duplicados" valor={entero(d.n_duplicados)} luz={luz(d.n_duplicados, 1, 5)} nota="Mismo destinatario, 2+ guías vigentes en 3 días" href={href("duplicados")} />
        </div>
      </div>

      {rem && (
        <div className={`rounded-xl border px-3 py-2 text-xs ${d.cuadre.cuadra ? "border-line" : "border-red/60 bg-red/[0.05]"}`}>
          <b className="font-semibold">Cuadre de remisiones de dropshipping vigentes{d.filtrado ? ` (${textoPeriodo})` : ""}: </b>
          <span className="num">{entero(d.cuadre.total)} = {entero(d.cuadre.con_guia)} con guía vigente + {entero(d.cuadre.en_relacion)} en relación de despacho + {entero(d.cuadre.anular)} para anular + {entero(d.cuadre.espera)} en espera + {entero(d.cuadre.revisar)} revisar</span>
          {d.cuadre.cuadra ? <span className="text-green font-semibold"> ✓ cuadra</span> : <span className="text-red font-semibold"> ✗ no cuadra: avisar a soporte</span>}
        </div>
      )}

      <section id="listas" className="card p-4 sm:p-5 min-w-0 scroll-mt-4">
        <form method="get" action={`${ruta}#listas`} className="mb-4 flex flex-wrap items-end gap-3 text-xs">
          {Object.entries({ ...conservar, v: vista }).map(([k, val]) => <input key={k} type="hidden" name={k} value={val} />)}
          <label className="flex flex-col gap-1 text-muted">Orden por fecha de creación
            <select name="o" defaultValue={orden} className="rounded-lg border border-line bg-transparent px-2 py-1.5 text-text">
              <option value="asc">Más antiguas primero</option>
              <option value="desc">Más recientes primero</option>
            </select>
          </label>
          <button type="submit" className="rounded-full bg-blue px-4 py-1.5 font-semibold text-white">Aplicar</button>
          {!edita && <span className="ml-auto text-muted">Solo consulta: los Excel y las decisiones de duplicados están en el tablero de logística.</span>}
        </form>
        <nav className="flex gap-2 overflow-x-auto mb-4" aria-label="Listas">
          {VISTAS_LOGISTICA.map((v) => (
            <a key={v.id} href={href(v.id)} aria-current={v.id === vista ? "page" : undefined}
              className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm ${v.id === vista ? "border-blue bg-blue/15 text-text font-medium" : "border-tint/10 text-muted hover:text-text"}`}>
              {v.label}{nVista[v.id] != null && <span className="num text-xs text-muted"> {entero(nVista[v.id])}</span>}</a>
          ))}
        </nav>
        {vista === "rezagadas" && <ListaGuias filas={d.rezagadas} total={d.n_rezagadas} vacio="No hay guías rezagadas. 🎉" cols="rezagada" excel={xl("guias-rezagadas")} />}
        {vista === "sin_escaneo" && <ListaGuias filas={d.sin_escaneo} total={d.n_sin_escaneo} vacio="Todas las guías en relación de despacho ya fueron escaneadas." cols="sin_escaneo" excel={xl("despachadas-sin-escaneo")} />}
        {vista === "quietas" && <ListaGuias filas={d.quietas} total={d.n_quietas} vacio="Todas las guías en camino se han movido." cols="quieta" excel={xl("guias-sin-movimiento")} />}
        {vista === "duplicados" && <>
          <Duplicados grupos={d.duplicados} cuenta={cuenta} decidir={edita} excel={xl("posibles-duplicados")} />
          <GuiasPorAnular filas={d.guias_por_anular} />
        </>}
        {vista === "informe" && <InformeDropshippers informe={informe} d={d} excel={xl("duplicados-por-dropshipper")} ruta={ruta} conservar={{ ...conservar, o: orden }} dd={dd} textoPeriodo={textoPeriodo} />}
        {(vista === "anular" || vista === "espera" || vista === "revisar" || vista === "oficina") && (!rem
          ? <Vacio>Las remisiones de venta de esta cuenta se empiezan a traer de Effi en la próxima actualización.</Vacio>
          : vista === "anular" ? <ListaRemisiones filas={d.sueltas} total={d.n_sueltas} tipo="anular" cuenta={cuenta} excel={xl("remisiones-para-anular")}
              extra={d.n_anular_fuera ? <> Además hay <b>{entero(d.n_anular_fuera)}</b> para anular creadas fuera de este periodo.</> : null} />
          : vista === "espera" ? <ListaRemisiones filas={d.espera} total={d.n_espera} tipo="espera" cuenta={cuenta} excel={xl("remisiones-en-espera")} />
          : vista === "revisar" ? <ListaRemisiones filas={d.revisar} total={d.n_revisar} tipo="revisar" cuenta={cuenta} excel={xl("remisiones-revisar")} />
          : <ListaRemisiones filas={d.oficina} total={d.n_oficina} tipo="oficina" cuenta={cuenta} excel={xl("remisiones-oficina")} />)}
      </section>

      <Panel titulo="Guías vigentes por estado" detalle="Por fecha de creación, con su estado actual en Effi (sin anuladas)">
        <TablaScroll>
          <thead><tr><th className="text-left">Estado</th><th className="text-right">Hoy</th><th className="text-right">{d.filtrado ? `Creadas ${textoPeriodo}` : "Últimos 30 días"}</th></tr></thead>
          <tbody>
            {ESTADOS.map((e) => (
              <tr key={e.id}><td>{e.label}</td><td className="text-right num">{entero(d.estados_hoy[e.id] ?? 0)}</td><td className="text-right num">{entero((d.filtrado ? d.estados_rango : d.estados_30d)[e.id] ?? 0)}</td></tr>
            ))}
          </tbody>
        </TablaScroll>
      </Panel>

      <Panel titulo="Entregas por transportadora" detalle={`Guías creadas ${periodo}. Efectividad = entregadas / (entregadas + devueltas)`}>
        {t.length ? (
          <TablaScroll>
            <thead><tr><th className="text-left">Transportadora</th><th className="text-right">Guías</th><th className="text-right">Entregadas</th><th className="text-right">Devueltas</th><th className="text-right">Abiertas</th><th className="text-right">Efectividad</th><th className="text-right">% devolución</th><th className="text-right">Días entrega</th><th className="text-right">Flete por guía</th>{extra && <><th className="text-right">Recaudo pendiente</th><th className="text-right">Días en pagar</th></>}</tr></thead>
            <tbody>
              {t.map((x) => (
                <tr key={x.transportadora}>
                  <td>{x.transportadora}</td><td className="text-right num">{entero(x.guias)}</td><td className="text-right num">{entero(x.entregadas)}</td>
                  <td className="text-right num">{entero(x.devoluciones)}</td><td className="text-right num">{entero(x.abiertas)}</td>
                  <td className="text-right">{x.efectividad == null ? <span className="text-xs text-muted">Sin datos de estado</span> : <Chip s={semaforoEfectividad(x.efectividad)}>{pct(x.efectividad)}</Chip>}</td>
                  <td className="text-right num">{n(x.entregadas) + n(x.devoluciones) ? pctTxt(n(x.devoluciones) / (n(x.entregadas) + n(x.devoluciones))) : "—"}</td>
                  <td className="text-right num">{x.dias_entrega != null ? n(x.dias_entrega).toFixed(1).replace(".", ",") : "—"}</td>
                  <td className="text-right num">{n(x.guias) ? dinero(n(x.flete) / n(x.guias), cuenta) : "—"}</td>
                  {extra && <>
                    <td className="text-right num">{extra.transportadoras[x.transportadora]?.recaudo_pendiente ? dinero(extra.transportadoras[x.transportadora]!.recaudo_pendiente, cuenta) : "—"}</td>
                    <td className="text-right num">{extra.transportadoras[x.transportadora]?.dias_pago != null ? n(extra.transportadoras[x.transportadora]!.dias_pago).toFixed(1).replace(".", ",") : "—"}</td>
                  </>}
                </tr>
              ))}
            </tbody>
          </TablaScroll>
        ) : <Vacio>Sin guías {periodo}.</Vacio>}
        {extra && <p className="mt-2 text-xs text-muted">Recaudo pendiente = recaudo contraentrega de guías entregadas que Effi todavía no acredita. Días en pagar = promedio entre la entrega y el recaudo acreditado.</p>}
      </Panel>
      {extra && <EfectividadZonas x={extra} textoPeriodo={periodo} />}
      {extra && <DevolucionesPorRevisar x={extra} cuenta={cuenta} edita={edita} />}
    </div>
  );
}

// Duplicados por dropshipper: decisiones tomadas en el periodo (fecha de la decisión) más los posibles abiertos.
function InformeDropshippers({ informe, d, excel, ruta, conservar, dd, textoPeriodo }: {
  informe: InformeDuplicados | null; d: DatosLogistica; excel?: string; ruta: string; conservar: Record<string, string>; dd?: string; textoPeriodo: string;
}) {
  if (!informe) return <Vacio>No se pudo cargar el informe de duplicados.</Vacio>;
  const abiertos = new Map<string, number>();
  for (const g of d.duplicados) for (const x of g.guias) abiertos.set(x.dropshipper ?? "Sin dropshipper", (abiertos.get(x.dropshipper ?? "Sin dropshipper") ?? 0) + 1);
  const filas = new Map(informe.por_dropshipper.map((p) => [p.dropshipper, { ...p, abiertos: 0 }]));
  for (const [k, v] of abiertos) filas.set(k, { ...(filas.get(k) ?? { dropshipper: k, duplicados: 0, ya_anuladas: 0, ventas_distintas: 0 }), abiertos: v });
  const lista = [...filas.values()].sort((a, b) => b.duplicados - a.duplicados || b.abiertos - a.abiertos || a.dropshipper.localeCompare(b.dropshipper));
  const detalle = informe.detalle.filter((x) => !dd || x.dropshipper === dd);
  const vista = lista.filter((x) => !dd || x.dropshipper === dd);
  const hoja: Celda[][] = [
    ["Dropshipper", "Duplicados confirmados", "Ya anuladas en Effi", "Decisiones de ventas distintas", "Guías en posibles duplicados abiertos"],
    ...vista.map((x) => [x.dropshipper, x.duplicados, x.ya_anuladas, x.ventas_distintas, x.abiertos]),
  ];
  const hojaDet: Celda[][] = [
    ["Fecha decisión", "Decisión", "Guía", "Resultado", "Dropshipper", "Remisión", "Destinatario", "Anulada en Effi", "Usuario", "Nota"],
    ...detalle.map((x) => [fechaHora(x.creado_en), x.decision === "duplicado" ? "Es duplicado" : "Ventas distintas", x.guia, x.resultado, x.dropshipper, x.remision ?? "", x.destinatario ?? "", x.anulada ? "Sí" : "No", x.usuario ?? "", x.nota]),
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3 text-xs">
        <p className="text-muted flex-1 min-w-60">Duplicados confirmados por dropshipper con decisiones tomadas <b className="text-text">{textoPeriodo}</b> (por fecha de la decisión): cada guía descartada cuenta un duplicado para su dropshipper. “Posibles abiertos” son guías en alertas aún sin decidir.</p>
        <form method="get" action={`${ruta}#listas`} className="flex items-end gap-2">
          {Object.entries({ ...conservar, v: "informe" }).map(([k, val]) => <input key={k} type="hidden" name={k} value={val} />)}
          <label className="flex flex-col gap-1 text-muted">Dropshipper
            <select name="dd" defaultValue={dd ?? ""} className="rounded-lg border border-line bg-transparent px-2 py-1.5 text-text max-w-56">
              <option value="">Todos</option>
              {lista.map((x) => <option key={x.dropshipper} value={x.dropshipper}>{x.dropshipper}</option>)}
            </select>
          </label>
          <button type="submit" className="rounded-full bg-blue px-4 py-1.5 font-semibold text-white">Filtrar</button>
        </form>
        {excel && <BotonExcel nombre={excel} hojas={[{ nombre: "Por dropshipper", filas: hoja }, { nombre: "Detalle decisiones", filas: hojaDet }]} />}
      </div>
      {vista.length ? (
        <TablaScroll>
          <thead><tr><th className="text-left">Dropshipper</th><th className="text-right">Duplicados confirmados</th><th className="text-right">Ya anuladas en Effi</th><th className="text-right">Ventas distintas</th><th className="text-right">Posibles abiertos</th></tr></thead>
          <tbody>
            {vista.map((x) => (
              <tr key={x.dropshipper}><td>{x.dropshipper}</td><td className="text-right num font-semibold">{entero(x.duplicados)}</td><td className="text-right num">{entero(x.ya_anuladas)}</td>
                <td className="text-right num">{entero(x.ventas_distintas)}</td><td className="text-right num">{entero(x.abiertos)}</td></tr>
            ))}
          </tbody>
        </TablaScroll>
      ) : <Vacio>No hay duplicados {dd ? `de ${dd} ` : ""}en este periodo.</Vacio>}
      {detalle.length > 0 && (
        <>
          <p className="text-xs font-semibold pt-2">Detalle de decisiones</p>
          <TablaScroll>
            <thead><tr><th className="text-left">Fecha</th><th className="text-left">Decisión</th><th className="text-left">Guía</th><th className="text-left">Resultado</th><th className="text-left">Dropshipper</th><th className="text-left">Remisión</th><th className="text-left">Usuario</th><th className="text-left">Nota</th></tr></thead>
            <tbody>
              {detalle.slice(0, 200).map((x) => (
                <tr key={`${x.id}-${x.guia}`}>
                  <td>{fechaHora(x.creado_en)}</td><td>{x.decision === "duplicado" ? "Es duplicado" : "Ventas distintas"}</td><td className="num">{x.guia}</td>
                  <td>{x.resultado}{x.resultado === "por anular" && x.anulada ? " · ya anulada" : ""}</td><td>{x.dropshipper}</td><td className="num">{x.remision ?? "—"}</td>
                  <td>{x.usuario ?? "—"}</td><td className="max-w-80 truncate" title={x.nota}>{x.nota}</td>
                </tr>
              ))}
            </tbody>
          </TablaScroll>
        </>
      )}
    </div>
  );
}
