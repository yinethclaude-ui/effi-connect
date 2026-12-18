import { exigirModulo } from "@/lib/supabase/server";
import { cuentasTablero } from "@/lib/tableros";
import { hoyBogota } from "@/lib/filtros";
import { periodoLogistica, PERIODOS_LOGISTICA } from "@/lib/periodo-tablero";
import { entero, fechaHora, haceCuanto, pct } from "@/lib/formato";
import { semaforoEfectividad } from "@/lib/paises";
import { CabeceraTablero, SinCuenta, Tarjeta, type Luz } from "@/components/tableros";
import { Chip, Panel, TablaScroll, Vacio } from "@/components/ui";
import { Duplicados, ESTADOS, GuiasPorAnular, ListaGuias, ListaRemisiones, type DatosLogistica as Datos } from "@/components/listas-logistica";

// 🚦 Tablero de logística: lo que despachos tiene que revisar. Todo sale del estado ACTUAL en Effi (las guías se releen
// cada 15 min y las remisiones cada 3 h) y las guías anuladas nunca cuentan. Las acciones (relaciones de despacho,
// anular remisiones) se hacen en Effi; aquí se ve qué toca hacer. "Anular" y "generar guía" nunca van en la misma tarjeta.
const luz = (n: number, naranja = 1, rojo = 10): Luz => (n >= rojo ? "rojo" : n >= naranja ? "naranja" : "verde");
const VISTAS = [
  { id: "rezagadas", label: "Guías rezagadas" }, { id: "sin_escaneo", label: "Despachadas sin escaneo" },
  { id: "anular", label: "Remisiones para anular" }, { id: "espera", label: "En espera" },
  { id: "revisar", label: "Revisar antes de anular" }, { id: "oficina", label: "Remisiones de oficina" },
  { id: "quietas", label: "Sin movimiento / novedad" }, { id: "duplicados", label: "Posibles duplicados" },
] as const;
const minutos = (iso: string | null) => (iso ? (Date.now() - Date.parse(iso)) / 60000 : Infinity);

export default async function TableroLogisticaPage({ searchParams }: PageProps<"/tablero/logistica">) {
  await exigirModulo("tablero_logistica");
  const sp = await searchParams;
  const { supabase, cuentas, cuenta } = await cuentasTablero("tablero_logistica", sp.c);
  const rezago = Math.max(1, Math.min(15, Number(sp.r) || 1));
  const quieta = Math.max(2, Math.min(30, Number(sp.q) || 5));
  // Periodo (fecha de creación de la guía o remisión): por defecto esta semana, de lunes a hoy. "Todo" = sin filtro
  // (guías de los últimos 150 días y todas las remisiones).
  const per = periodoLogistica(sp, hoyBogota());
  const { desde, hasta } = per;
  const orden = sp.o === "desc" ? "desc" : "asc";
  const { data, error } = cuenta
    ? await supabase.rpc("tablero_logistica", { p_cuenta: cuenta, p_dias_rezago: rezago, p_dias_quieta: quieta, p_desde: desde, p_hasta: hasta, p_orden: orden })
    : { data: null, error: null };
  const d = data as Datos | null;
  const v0 = sp.v === "sueltas" ? "anular" : sp.v;
  const vista = VISTAS.find((v) => v.id === v0)?.id ?? "rezagadas";
  const base = { ...(cuenta ? { c: cuenta } : {}), r: String(rezago), q: String(quieta), o: orden };
  const conPeriodo: Record<string, string> = per.id === "rango" ? { ...(desde ? { d: desde } : {}), ...(hasta ? { h: hasta } : {}) } : { p: per.id };
  const href = (v: string) => `/tablero/logistica?${new URLSearchParams({ ...base, v, ...conPeriodo })}#listas`;
  const hrefPer = (p: string) => `/tablero/logistica?${new URLSearchParams({ ...base, v: vista, p })}`;
  const sufijo = `${cuenta}-${d?.hoy ?? ""}`;
  const rem = d?.remisiones_cargadas ?? false;
  const remTxt = (n: number) => (rem ? entero(n) : "—");
  const viejoG = d ? minutos(d.sync.guias) > 20 : false;
  const viejoR = d ? minutos(d.sync.remisiones) > 6 * 60 : false;
  const nRegistros = (v: (typeof VISTAS)[number]["id"]) => !d ? 0 : ({
    rezagadas: d.n_rezagadas, sin_escaneo: d.n_sin_escaneo, anular: d.n_sueltas, espera: d.n_espera, revisar: d.n_revisar,
    oficina: d.n_oficina, quietas: d.n_quietas, duplicados: d.n_duplicados,
  })[v];

  return (
    <div className="space-y-4">
      <CabeceraTablero titulo="🚦 Tablero de logística" ruta="/tablero/logistica" cuentas={cuentas} cuenta={cuenta}
        detalle={`Estado actual en Effi. Las guías anuladas no cuentan. Rezagada = generada hace más de ${rezago} día(s) y sin relación de despacho; sin movimiento = más de ${quieta} días sin cambio de estado.`}
        extra={
          <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted">Ver lo creado:</span>
            <div className="inline-flex flex-wrap rounded-xl border border-line bg-tint/[0.02] p-0.5">
              {PERIODOS_LOGISTICA.map((p) => (
                <a key={p.id} href={hrefPer(p.id)} aria-current={p.id === per.id ? "page" : undefined}
                  className={`rounded-lg px-3 py-1 font-semibold transition-colors ${p.id === per.id ? "bg-blue/25 text-text" : "text-muted hover:text-text"}`}>{p.label}</a>
              ))}
              {per.id === "rango" && <span className="rounded-lg bg-blue/25 px-3 py-1 font-semibold text-text">{per.label}</span>}
            </div>
          </div>
        } />
      {!cuenta ? <SinCuenta /> : error || !d ? (
        <div className="card p-6 text-sm text-red">No se pudo cargar el tablero{error ? `: ${error.message}` : ""}.</div>
      ) : (
        <>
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

          <p className="-mb-1 text-xs text-muted">Avisos de <b className="text-text">{per.texto}</b>{per.id === "semana" ? " (de lunes a hoy)" : ""}, por fecha de creación. Cámbialo arriba en “Ver lo creado”.</p>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Tarjeta titulo="1 · Guías rezagadas" valor={entero(d.n_rezagadas)} luz={luz(d.n_rezagadas, 1, 10)} nota="Generadas, vigentes y sin relación de despacho: generar relación o despachar" href={href("rezagadas")} />
            <Tarjeta titulo="2 · Despachadas sin escaneo" valor={entero(d.n_sin_escaneo)} luz={luz(d.n_sin_escaneo, 1, 10)} nota="Ya en relación de despacho pero la transportadora no las ha escaneado" href={href("sin_escaneo")} />
            <Tarjeta titulo="3 · Remisiones para anular" valor={remTxt(d.n_sueltas)} luz={rem ? luz(d.n_sueltas, 1, 10) : "gris"} nota="Sin guía vigente ni relación: rechazadas o pendientes de más de 2 días" href={href("anular")} />
            <Tarjeta titulo="4 · Remisiones en espera" valor={remTxt(d.n_espera)} luz={rem ? (d.n_espera ? "naranja" : "verde") : "gris"} nota="Pendientes de aprobación de 2 días o menos" href={href("espera")} />
            <Tarjeta titulo="5 · Revisar antes de anular" valor={remTxt(d.n_revisar)} luz={rem ? luz(d.n_revisar, 1, 10) : "gris"} nota="En relación sin guía vigente, o aprobadas sin guía" href={href("revisar")} />
            <Tarjeta titulo="6 · Remisiones de oficina" valor={remTxt(d.n_oficina)} luz="gris" nota="Sin dropshipping; nunca se anulan en automático" href={href("oficina")} />
            <Tarjeta titulo="7 · Sin movimiento / novedad" valor={entero(d.n_quietas)} luz={luz(d.n_quietas, 1, 15)} nota={`${entero(d.n_novedad)} con novedad · ${quieta}+ días sin cambio`} href={href("quietas")} />
            <Tarjeta titulo="8 · Posibles duplicados" valor={entero(d.n_duplicados)} luz={luz(d.n_duplicados, 1, 5)} nota="Mismo destinatario, 2+ guías vigentes en 3 días" href={href("duplicados")} />
          </div>

          {rem && (
            <div className={`rounded-xl border px-3 py-2 text-xs ${d.cuadre.cuadra ? "border-line" : "border-red/60 bg-red/[0.05]"}`}>
              <b className="font-semibold">Cuadre de remisiones de dropshipping vigentes{d.filtrado ? ` (${per.texto})` : ""}: </b>
              <span className="num">{entero(d.cuadre.total)} = {entero(d.cuadre.con_guia)} con guía vigente + {entero(d.cuadre.en_relacion)} en relación de despacho + {entero(d.cuadre.anular)} para anular + {entero(d.cuadre.espera)} en espera + {entero(d.cuadre.revisar)} revisar</span>
              {d.cuadre.cuadra ? <span className="text-green font-semibold"> ✓ cuadra</span> : <span className="text-red font-semibold"> ✗ no cuadra: avisar a soporte</span>}
            </div>
          )}

          <section id="listas" className="card p-4 sm:p-5 min-w-0">
            <form method="get" action="/tablero/logistica#listas" className="mb-4 flex flex-wrap items-end gap-3 text-xs">
              {cuenta && <input type="hidden" name="c" value={cuenta} />}
              <input type="hidden" name="v" value={vista} /><input type="hidden" name="r" value={rezago} /><input type="hidden" name="q" value={quieta} />
              {per.id !== "rango" && <input type="hidden" name="p" value={per.id} />}
              <label className="flex flex-col gap-1 text-muted">Creadas desde
                <input type="date" name="d" defaultValue={desde ?? ""} max={d.hoy} className="rounded-lg border border-line bg-transparent px-2 py-1.5 text-text" />
              </label>
              <label className="flex flex-col gap-1 text-muted">Hasta
                <input type="date" name="h" defaultValue={hasta ?? ""} max={d.hoy} className="rounded-lg border border-line bg-transparent px-2 py-1.5 text-text" />
              </label>
              <label className="flex flex-col gap-1 text-muted">Orden por fecha de creación
                <select name="o" defaultValue={orden} className="rounded-lg border border-line bg-transparent px-2 py-1.5 text-text">
                  <option value="asc">Más antiguas primero</option>
                  <option value="desc">Más recientes primero</option>
                </select>
              </label>
              <button type="submit" className="rounded-full bg-blue px-4 py-1.5 font-semibold text-white">Aplicar</button>
              {per.id !== "semana" && <a href={`${hrefPer("semana")}#listas`} className="text-muted hover:text-text underline">Volver a esta semana</a>}
              <span className="text-muted ml-auto">{d.filtrado ? `Mostrando lo creado del ${d.desde} al ${d.hasta}` : "Todo: guías de los últimos 150 días y todas las remisiones"}</span>
            </form>
            <nav className="flex gap-2 overflow-x-auto mb-4" aria-label="Listas">
              {VISTAS.map((v) => (
                <a key={v.id} href={href(v.id)} aria-current={v.id === vista ? "page" : undefined}
                  className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm ${v.id === vista ? "border-blue bg-blue/15 text-text font-medium" : "border-tint/10 text-muted hover:text-text"}`}>
                  {v.label} <span className="num text-xs text-muted">{entero(nRegistros(v.id))}</span></a>
              ))}
            </nav>
            {vista === "rezagadas" && <ListaGuias filas={d.rezagadas} total={d.n_rezagadas} vacio="No hay guías rezagadas. 🎉" cols="rezagada" excel={`guias-rezagadas-${sufijo}`} />}
            {vista === "sin_escaneo" && <ListaGuias filas={d.sin_escaneo} total={d.n_sin_escaneo} vacio="Todas las guías en relación de despacho ya fueron escaneadas." cols="sin_escaneo" excel={`despachadas-sin-escaneo-${sufijo}`} />}
            {vista === "quietas" && <ListaGuias filas={d.quietas} total={d.n_quietas} vacio="Todas las guías en camino se han movido." cols="quieta" excel={`guias-sin-movimiento-${sufijo}`} />}
            {vista === "duplicados" && <>
              <Duplicados grupos={d.duplicados} cuenta={cuenta} decidir excel={`posibles-duplicados-${sufijo}`} />
              <GuiasPorAnular filas={d.guias_por_anular} />
            </>}
            {(vista === "anular" || vista === "espera" || vista === "revisar" || vista === "oficina") && (!rem
              ? <Vacio>Las remisiones de venta de esta cuenta se empiezan a traer de Effi en la próxima actualización.</Vacio>
              : vista === "anular" ? <ListaRemisiones filas={d.sueltas} total={d.n_sueltas} tipo="anular" cuenta={cuenta} excel={`remisiones-para-anular-${sufijo}`}
                  extra={d.n_anular_fuera ? <> Además hay <b>{entero(d.n_anular_fuera)}</b> para anular creadas fuera de este periodo (míralas con “Todo”).</> : null} />
              : vista === "espera" ? <ListaRemisiones filas={d.espera} total={d.n_espera} tipo="espera" cuenta={cuenta} excel={`remisiones-en-espera-${sufijo}`} />
              : vista === "revisar" ? <ListaRemisiones filas={d.revisar} total={d.n_revisar} tipo="revisar" cuenta={cuenta} excel={`remisiones-revisar-${sufijo}`} />
              : <ListaRemisiones filas={d.oficina} total={d.n_oficina} tipo="oficina" cuenta={cuenta} excel={`remisiones-oficina-${sufijo}`} />)}
          </section>

          <Panel titulo="Guías vigentes por estado" detalle="Por fecha de creación, con su estado actual en Effi (sin anuladas)">
            <TablaScroll>
              <thead><tr><th className="text-left">Estado</th><th className="text-right">Hoy</th><th className="text-right">{d.filtrado ? per.label : "Últimos 30 días"}</th></tr></thead>
              <tbody>
                {ESTADOS.map((e) => (
                  <tr key={e.id}><td>{e.label}</td><td className="text-right num">{entero(d.estados_hoy[e.id] ?? 0)}</td><td className="text-right num">{entero((d.filtrado ? d.estados_rango : d.estados_30d)[e.id] ?? 0)}</td></tr>
                ))}
              </tbody>
            </TablaScroll>
          </Panel>

          <Panel titulo="Entregas por transportadora" detalle={`Guías creadas ${d.filtrado ? per.texto : "en los últimos 30 días"}. Efectividad = entregadas / (entregadas + devueltas)`}>
            {d.transportadoras.length ? (
              <TablaScroll>
                <thead><tr><th className="text-left">Transportadora</th><th className="text-right">Guías</th><th className="text-right">Entregadas</th><th className="text-right">Devueltas</th><th className="text-right">Abiertas</th><th className="text-right">Efectividad</th></tr></thead>
                <tbody>
                  {d.transportadoras.map((t) => (
                    <tr key={t.transportadora}>
                      <td>{t.transportadora}</td><td className="text-right num">{entero(t.guias)}</td><td className="text-right num">{entero(t.entregadas)}</td>
                      <td className="text-right num">{entero(t.devoluciones)}</td><td className="text-right num">{entero(t.abiertas)}</td>
                      <td className="text-right"><Chip s={semaforoEfectividad(t.efectividad)}>{pct(t.efectividad)}</Chip></td>
                    </tr>
                  ))}
                </tbody>
              </TablaScroll>
            ) : <Vacio>Sin guías {d.filtrado ? per.texto : "en los últimos 30 días"}.</Vacio>}
          </Panel>
        </>
      )}
    </div>
  );
}
