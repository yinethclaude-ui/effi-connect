import { exigirModulo } from "@/lib/supabase/server";
import { cuentasTablero } from "@/lib/tableros";
import { hoyBogota } from "@/lib/filtros";
import { periodoLogistica, PERIODOS_LOGISTICA } from "@/lib/periodo-tablero";
import { entero, pct } from "@/lib/formato";
import { semaforoEfectividad } from "@/lib/paises";
import { CabeceraTablero, SinCuenta, Tarjeta, type Luz } from "@/components/tableros";
import { Chip, Panel, TablaScroll, Vacio } from "@/components/ui";
import { Duplicados, ESTADOS, ListaGuias, Sueltas, type DatosLogistica as Datos } from "@/components/listas-logistica";

// 🚦 Tablero de logística: lo que la persona de despachos tiene que revisar cada día. Las acciones (descargar guías,
// relaciones de despacho, anular remisiones) se siguen haciendo en Effi; aquí se ve qué toca hacer.
const luz = (n: number, naranja = 1, rojo = 10): Luz => (n >= rojo ? "rojo" : n >= naranja ? "naranja" : "verde");
const VISTAS = [
  { id: "rezagadas", label: "Rezagadas" }, { id: "quietas", label: "Sin movimiento" },
  { id: "duplicados", label: "Posibles duplicados" }, { id: "sueltas", label: "Remisiones sin guía" },
] as const;

export default async function TableroLogisticaPage({ searchParams }: PageProps<"/tablero/logistica">) {
  await exigirModulo("tablero_logistica");
  const sp = await searchParams;
  const { supabase, cuentas, cuenta } = await cuentasTablero("tablero_logistica", sp.c);
  const rezago = Math.max(1, Math.min(15, Number(sp.r) || 1));
  const quieta = Math.max(2, Math.min(30, Number(sp.q) || 5));
  // Periodo (fecha de creación de la guía o remisión): por defecto esta semana, de lunes a hoy. Cambia los avisos de
  // arriba, el conteo por estado, las listas y las transportadoras. "Todo" = sin filtro (últimos 60 días).
  const per = periodoLogistica(sp, hoyBogota());
  const { desde, hasta } = per;
  const orden = sp.o === "desc" ? "desc" : "asc";
  const { data, error } = cuenta
    ? await supabase.rpc("tablero_logistica", { p_cuenta: cuenta, p_dias_rezago: rezago, p_dias_quieta: quieta, p_desde: desde, p_hasta: hasta, p_orden: orden })
    : { data: null, error: null };
  const d = data as Datos | null;
  const vista = VISTAS.find((v) => v.id === sp.v)?.id ?? "rezagadas";
  const base = { ...(cuenta ? { c: cuenta } : {}), r: String(rezago), q: String(quieta), o: orden };
  const conPeriodo: Record<string, string> = per.id === "rango" ? { ...(desde ? { d: desde } : {}), ...(hasta ? { h: hasta } : {}) } : { p: per.id };
  const href = (v: string) => `/tablero/logistica?${new URLSearchParams({ ...base, v, ...conPeriodo })}#listas`;
  const hrefPer = (p: string) => `/tablero/logistica?${new URLSearchParams({ ...base, v: vista, p })}`;

  return (
    <div className="space-y-4">
      <CabeceraTablero titulo="🚦 Tablero de logística" ruta="/tablero/logistica" cuentas={cuentas} cuenta={cuenta}
        detalle={`Guías sincronizadas con Effi cada minuto. Rezagada = generada hace más de ${rezago} día(s) y sin salir; sin movimiento = más de ${quieta} días sin cambio de estado.`}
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
          <p className="-mb-1 text-xs text-muted">Avisos de <b className="text-text">{per.texto}</b>{per.id === "semana" ? " (de lunes a hoy)" : ""}. Cámbialo arriba en “Ver lo creado”.</p>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Tarjeta titulo="Guías rezagadas" valor={entero(d.n_rezagadas)} luz={luz(d.n_rezagadas, 1, 10)} nota="Generadas y sin salir a despacho" href={href("rezagadas")} />
            <Tarjeta titulo="Sin movimiento" valor={entero(d.n_quietas)} luz={luz(d.n_quietas, 1, 15)} nota="En camino pero quietas" href={href("quietas")} />
            <Tarjeta titulo="Posibles duplicados" valor={entero(d.n_duplicados)} luz={luz(d.n_duplicados, 1, 5)} nota="Mismo cliente y productos, mismo dropshipper" href={href("duplicados")} />
            <Tarjeta titulo="Remisiones sin guía" valor={d.remisiones_cargadas ? entero(d.n_sueltas) : "—"} luz={d.remisiones_cargadas ? luz(d.n_sueltas, 1, 10) : "gris"}
              nota={d.remisiones_cargadas ? "Para anular o generarles guía" : "Las remisiones se empiezan a cargar en la próxima actualización"} href={href("sueltas")} />
          </div>

          <Panel titulo="Guías por estado" detalle="Por fecha de creación, con su estado actual">
            <TablaScroll>
              <thead><tr><th className="text-left">Estado</th><th className="text-right">Hoy</th><th className="text-right">{d.filtrado ? per.label : "Últimos 30 días"}</th></tr></thead>
              <tbody>
                {ESTADOS.map((e) => (
                  <tr key={e.id}><td>{e.label}</td><td className="text-right num">{entero(d.estados_hoy[e.id] ?? 0)}</td><td className="text-right num">{entero((d.filtrado ? d.estados_rango : d.estados_30d)[e.id] ?? 0)}</td></tr>
                ))}
              </tbody>
            </TablaScroll>
          </Panel>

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
              <span className="text-muted ml-auto">{d.filtrado ? `Mostrando lo creado del ${d.desde} al ${d.hasta}` : "Todo: guías de los últimos 60 días y remisiones de 90"}</span>
            </form>
            <nav className="flex gap-2 overflow-x-auto mb-4" aria-label="Listas">
              {VISTAS.map((v) => (
                <a key={v.id} href={href(v.id)} aria-current={v.id === vista ? "page" : undefined}
                  className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm ${v.id === vista ? "border-blue bg-blue/15 text-text font-medium" : "border-tint/10 text-muted hover:text-text"}`}>{v.label}</a>
              ))}
            </nav>
            {vista === "rezagadas" && <ListaGuias filas={d.rezagadas} total={d.n_rezagadas} vacio="No hay guías rezagadas. 🎉" cols="rezagada" excel={`guias-rezagadas-${cuenta}-${d.hoy}`} />}
            {vista === "quietas" && <ListaGuias filas={d.quietas} total={d.n_quietas} vacio="Todas las guías en camino se han movido." cols="quieta" excel={`guias-sin-movimiento-${cuenta}-${d.hoy}`} />}
            {vista === "duplicados" && <Duplicados filas={d.duplicados} excel={`posibles-duplicados-${cuenta}-${d.hoy}`} />}
            {vista === "sueltas" && (d.remisiones_cargadas ? <Sueltas filas={d.sueltas} total={d.n_sueltas} cuenta={cuenta} excel={`remisiones-sin-guia-${cuenta}-${d.hoy}`} /> :
              <Vacio>Las remisiones de venta de esta cuenta se empiezan a traer de Effi en la próxima actualización (cada 10 minutos).</Vacio>)}
          </section>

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

