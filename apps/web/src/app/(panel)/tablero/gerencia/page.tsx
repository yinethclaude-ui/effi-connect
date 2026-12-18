import type { ReactNode } from "react";
import Link from "next/link";
import { exigirModulo } from "@/lib/supabase/server";
import { cambio, cuentasTablero, indicadoresPeriodo, num } from "@/lib/tableros";
import { PERIODOS, leerPeriodo, textoRango } from "@/lib/periodo-tablero";
import { hoyBogota } from "@/lib/filtros";
import { dinero, entero, haceCuanto } from "@/lib/formato";
import { CabeceraTablero, Delta, Ranking, SinCuenta, Tarjeta, type Luz } from "@/components/tableros";
import { TablaScroll } from "@/components/ui";
import type { DatosLogistica } from "@/components/listas-logistica";

// 🧑‍💼 Tablero de gerencia. Arriba, siempre abiertas, las prioridades del día (lo que está en rojo o naranja, en una
// línea cada una). Debajo, plegadas para no saturar: financiero, logística y comercial con sus indicadores de gestión.
// Fuentes: guías del panel (tablero_logistica, al minuto), remisiones (tablero_comercial) e indicadores de Effi
// (tablero_indicadores, cada 30 min; un rango personalizado se trae de Effi al pedirlo).
// Periodo: hoy, ayer, 7 días, este mes, mes anterior o fechas a elección (?d=&h=). Ventas, gastos, compras, guías y
// remisiones siguen el periodo; cartera, bancos, inventario, nómina y las prioridades de despacho son siempre de hoy.
type Alerta = { clave: string; titulo: string; cantidad: number; valor: number | null; nivel: string; enlace?: string };
type Comercial = { remisiones_cargadas: boolean; n: number; total: number; n_dropshipping: number; total_dropshipping: number; dropshippers: { nombre: string; remisiones: number; total: number }[] };
type Prioridad = { luz: "rojo" | "naranja"; texto: string; detalle?: string; href?: string };

const NIVEL: Record<string, Luz> = { bueno: "verde", alerta: "naranja", critico: "rojo", critica: "rojo" };
const pctTxt = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1).replace(".", ",")} %`);
const luzSi = (malo: boolean, regular = false): Luz => (malo ? "rojo" : regular ? "naranja" : "verde");

function Seccion({ titulo, resumen, children }: { titulo: string; resumen?: ReactNode; children: ReactNode }) {
  return (
    <details className="card group overflow-hidden">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 sm:px-5 py-3.5 select-none">
        <span className="font-display text-lg font-semibold">{titulo}</span>
        {resumen && <span className="text-xs text-muted truncate">{resumen}</span>}
        <span className="ml-auto text-muted transition-transform group-open:rotate-180" aria-hidden>▾</span>
      </summary>
      <div className="border-t border-line p-4 sm:p-5 space-y-3">{children}</div>
    </details>
  );
}
const Grilla = ({ children }: { children: ReactNode }) => <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">{children}</div>;

export default async function TableroGerenciaPage({ searchParams }: PageProps<"/tablero/gerencia">) {
  await exigirModulo("tablero_gerencia");
  const sp = await searchParams;
  const { supabase, cuentas, cuenta } = await cuentasTablero("tablero_gerencia", sp.c);
  const hoy = hoyBogota();
  const per = leerPeriodo(sp, hoy);
  const [{ ind: i, error: errorEffi }, { data: log }, { data: logPer }, { data: com }] = cuenta
    ? await Promise.all([
      indicadoresPeriodo(supabase, cuenta, per),
      supabase.rpc("tablero_logistica", { p_cuenta: cuenta }),
      supabase.rpc("tablero_logistica", { p_cuenta: cuenta, p_desde: per.desde, p_hasta: per.hasta }),
      supabase.rpc("tablero_comercial", { p_cuenta: cuenta, p_desde: per.desde, p_hasta: per.hasta }),
    ])
    : [{ ind: {} }, { data: null }, { data: null }, { data: null }];
  const l = log as DatosLogistica | null; // de hoy: rezagadas, sueltas, duplicados, sin movimiento
  const lp = logPer as DatosLogistica | null; // del periodo: guías por transportadora
  const enPeriodo = per.id === "hoy" || per.id === "ayer" ? per.label.toLowerCase() : per.id === "mes" ? "este mes" : per.id === "mes_ant" ? "el mes anterior" : per.id === "7d" ? "los últimos 7 días" : `del ${textoRango(per.desde, per.hasta)}`;
  const delPer = per.id === "hoy" || per.id === "ayer" ? `de ${per.label.toLowerCase()}` : per.id === "mes" ? "del mes" : per.id === "mes_ant" ? "del mes anterior" : per.id === "7d" ? "de 7 días" : "del periodo";
  const qs = (extra: Record<string, string>) => `/tablero/gerencia?${new URLSearchParams({ ...(cuenta ? { c: cuenta } : {}), ...extra })}`;
  const c = com as Comercial | null;
  const $ = (x: unknown) => (cuenta ? dinero(x, cuenta) : String(x));
  const v = i.ventas?.kpis ?? {}, va = i.ventas?.kpis_anterior ?? {};
  const co = i.compras?.kpis ?? {};
  const car = i.cartera?.kpis ?? {};
  const te = i.tesoreria?.kpis ?? {};
  const no = i.nomina?.kpis ?? {};
  const inv = i.inventario?.kpis ?? {};
  const cl = i.clientes?.kpis ?? {};
  const alertas = ((i.alertas?.alertas ?? []) as Alerta[]).filter((a) => num(a.cantidad) > 0);

  // ── Indicadores calculados ──
  const ventas = num(v.ventas);
  const margenBruto = ventas ? (ventas - num(v.costo)) / ventas : null;
  const gastos = num(co.egresos);
  const resultado = ventas - num(v.costo) - gastos;
  const cambioVentas = cambio(v.ventas, va.ventas);
  const pctVencido = car.pct_cxc_vencida != null ? num(car.pct_cxc_vencida) / 100 : null;
  const cajaNegativa = num(te.saldo_cajas) < 0 || num(te.saldo_bancos) < 0;
  const dia = Number(hoy.slice(8, 10));
  const nominas = num(no.nominas);
  const usaNomina = !!i.nomina && (nominas > 0 || num(i.nomina?.kpis_anterior?.nominas) > 0 || num(no.empleados) > 0);
  const t30 = lp?.transportadoras ?? [];
  const tot = t30.reduce((a, t) => ({ g: a.g + num(t.guias), e: a.e + num(t.entregadas), d: a.d + num(t.devoluciones), f: a.f + num(t.flete) }), { g: 0, e: 0, d: 0, f: 0 });
  const efectividad = tot.e + tot.d ? tot.e / (tot.e + tot.d) : null;
  const pctDevol = tot.e + tot.d ? tot.d / (tot.e + tot.d) : null;
  const diasEntrega = (() => {
    const xs = t30.filter((t) => t.dias_entrega != null && num(t.entregadas) > 0);
    const n = xs.reduce((a, t) => a + num(t.entregadas), 0);
    return n ? xs.reduce((a, t) => a + num(t.dias_entrega) * num(t.entregadas), 0) / n : null;
  })();
  const top3 = c?.remisiones_cargadas && c.total ? c.dropshippers.filter((d) => d.nombre !== "Venta directa").slice(0, 3).reduce((a, d) => a + num(d.total), 0) / c.total : null;

  // ── Prioridades: solo lo que está mal, lo más grave primero ──
  const pr: Prioridad[] = [];
  for (const a of alertas) pr.push({ luz: NIVEL[a.nivel] === "rojo" ? "rojo" : "naranja", texto: `${a.titulo}: ${entero(a.cantidad)}`, href: a.enlace ? `https://effi.com.co/${a.enlace}` : undefined });
  if (l && l.n_rezagadas > 0) pr.push({ luz: l.n_rezagadas >= 20 ? "rojo" : "naranja", texto: `${entero(l.n_rezagadas)} guías rezagadas sin relación de despacho`, href: "/tablero/logistica?p=todo&v=rezagadas#listas" });
  if (l && l.n_sin_escaneo > 0) pr.push({ luz: l.n_sin_escaneo >= 20 ? "rojo" : "naranja", texto: `${entero(l.n_sin_escaneo)} guías despachadas sin escaneo de la transportadora`, href: "/tablero/logistica?p=todo&v=sin_escaneo#listas" });
  if (l && l.remisiones_cargadas && l.n_sueltas > 0) pr.push({ luz: l.n_sueltas >= 20 ? "rojo" : "naranja", texto: `${entero(l.n_sueltas)} remisiones para anular (sin guía vigente)`, href: "/tablero/logistica?p=todo&v=anular#listas" });
  if (l && l.remisiones_cargadas && l.n_revisar > 0) pr.push({ luz: "naranja", texto: `${entero(l.n_revisar)} remisiones por revisar antes de anular`, href: "/tablero/logistica?p=todo&v=revisar#listas" });
  if (l && l.n_duplicados > 0) pr.push({ luz: "naranja", texto: `${entero(l.n_duplicados)} posibles ventas duplicadas por revisar`, href: "/tablero/logistica?p=todo&v=duplicados#listas" });
  if (l && l.n_quietas > 0) pr.push({ luz: l.n_quietas >= 30 ? "rojo" : "naranja", texto: `${entero(l.n_quietas)} guías en camino sin movimiento hace más de 5 días`, href: "/tablero/logistica?p=todo&v=quietas#listas" });
  if (cajaNegativa) pr.push({ luz: "rojo", texto: `Saldo negativo en ${num(te.saldo_cajas) < 0 ? "cajas" : "bancos"}: ${$(num(te.saldo_cajas) < 0 ? te.saldo_cajas : te.saldo_bancos)}`, detalle: "Suele ser un pago registrado sin su ingreso" });
  if (pctVencido != null && pctVencido >= 0.4) pr.push({ luz: "rojo", texto: `Cartera vencida: ${$(car.cxc_vencida)} (${pctTxt(pctVencido)} de lo que nos deben)` });
  if (efectividad != null && efectividad < 0.7) pr.push({ luz: efectividad < 0.6 ? "rojo" : "naranja", texto: `Efectividad de entrega en ${pctTxt(efectividad)} (meta 70 %)` });
  if (cambioVentas != null && cambioVentas <= -0.15) pr.push({ luz: "naranja", texto: `Ventas ${delPer} ${pctTxt(-cambioVentas)} por debajo del periodo anterior` });
  if (usaNomina && nominas === 0 && dia >= 28) pr.push({ luz: "rojo", texto: "La nómina del mes no se ha liquidado" });
  if (num(inv.bajo_minimo) > 0) pr.push({ luz: "naranja", texto: `${entero(inv.bajo_minimo)} artículos por debajo del stock mínimo` });
  pr.sort((a, b) => (a.luz === b.luz ? 0 : a.luz === "rojo" ? -1 : 1));

  const actualizado = i.ventas?._actualizado ?? i.alertas?._actualizado;

  return (
    <div className="space-y-4">
      <CabeceraTablero titulo="🧑‍💼 Tablero de gerencia" ruta="/tablero/gerencia" cuentas={cuentas} cuenta={cuenta}
        detalle={<>Viendo <b className="text-text">{per.label}</b>{per.id !== "rango" ? ` (${textoRango(per.desde, per.hasta)})` : ""}. Guías al minuto; cifras de Effi {per.id === "rango" ? "traídas al pedir el rango" : "cada 30 min"}{actualizado ? ` (última ${haceCuanto(actualizado)})` : ""}. Toca una sección para abrirla.</>}
        extra={
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap rounded-xl border border-line bg-tint/[0.02] p-0.5 text-xs">
              {PERIODOS.map((p) => (
                <Link key={p.id} href={qs({ p: p.id })} className={`rounded-lg px-3 py-1 font-semibold transition-colors ${p.id === per.id ? "bg-blue/25 text-text" : "text-muted hover:text-text"}`}>{p.label}</Link>
              ))}
            </div>
            <form method="get" action="/tablero/gerencia" className={`inline-flex flex-wrap items-center gap-1.5 rounded-xl border p-0.5 pl-2 text-xs ${per.id === "rango" ? "border-blue/50 bg-blue/10" : "border-line"}`}>
              {cuenta && <input type="hidden" name="c" value={cuenta} />}
              <span className="text-muted">Personalizado</span>
              <input type="date" name="d" required defaultValue={per.desde} max={hoy} aria-label="Desde" className="rounded-lg border border-line bg-transparent px-1.5 py-1 text-text" />
              <span className="text-muted">a</span>
              <input type="date" name="h" required defaultValue={per.hasta} max={hoy} aria-label="Hasta" className="rounded-lg border border-line bg-transparent px-1.5 py-1 text-text" />
              <button className="rounded-lg bg-blue/25 px-3 py-1 font-semibold text-text hover:bg-blue/35">Ver</button>
            </form>
          </div>
        } />
      {cuenta && errorEffi && (
        <div className="card border-l-4 border-l-amber p-3 text-xs text-muted">No se pudieron traer de Effi las ventas, compras y clientes de estas fechas ({errorEffi}). Las guías y remisiones sí están al día; vuelve a intentar en un momento.</div>
      )}
      {!cuenta ? <SinCuenta /> : (
        <>
          {/* Prioridades: siempre abiertas y en poco espacio */}
          <section className={`card p-4 sm:p-5 border-l-4 ${pr.some((p) => p.luz === "rojo") ? "border-l-red" : pr.length ? "border-l-amber" : "border-l-green"}`}>
            <h2 className="font-display text-lg font-semibold">🎯 Prioridades de hoy</h2>
            {pr.length ? (
              <ul className="mt-2 divide-y divide-line">
                {pr.slice(0, 8).map((p, k) => (
                  <li key={k} className="flex items-center gap-2.5 py-2 text-sm">
                    <span className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: p.luz === "rojo" ? "var(--red)" : "var(--amber)" }} aria-hidden />
                    <span className="flex-1 min-w-0">{p.texto}{p.detalle && <span className="text-xs text-muted"> · {p.detalle}</span>}</span>
                    {p.href && <a href={p.href} target={p.href.startsWith("http") ? "_blank" : undefined} rel="noreferrer" className="shrink-0 text-xs font-semibold text-blue-2 hover:underline">Ver →</a>}
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-sm text-green">✓ Todo al día: no hay nada en rojo ni en naranja.</p>}
            {pr.length > 8 && <p className="mt-1 text-xs text-muted">Y {pr.length - 8} más en las secciones de abajo.</p>}
          </section>

          <Seccion titulo="💰 Financiero y contable" resumen={i.ventas ? `Ventas ${$(ventas)} · margen ${pctTxt(margenBruto)} · caja ${$(te.saldo_total)}` : "Llega en la próxima actualización"}>
            <Grilla>
              <Tarjeta titulo={`Ventas ${delPer}`} valor={$(ventas)} luz={cambioVentas == null ? "gris" : luzSi(cambioVentas <= -0.15, cambioVentas < 0)} nota={<Delta v={cambioVentas} />} />
              <Tarjeta titulo="Margen bruto" valor={pctTxt(margenBruto)} luz={margenBruto == null ? "gris" : luzSi(margenBruto < 0.25, margenBruto < 0.35)} nota={`Ventas − costo de lo vendido (${$(v.costo)})`} />
              <Tarjeta titulo="Resultado aproximado" valor={$(resultado)} luz={!i.ventas ? "gris" : luzSi(resultado < 0)} nota={gastos ? `Margen − gastos (${$(gastos)})` : `Sin gastos registrados en Effi ${enPeriodo}`} />
              <Tarjeta titulo={`Gastos ${delPer}`} valor={$(gastos)} luz="gris" nota={ventas && gastos ? `${pctTxt(gastos / ventas)} de las ventas` : "Comprobantes de egreso en Effi"} />
              <Tarjeta titulo="Nos deben (hoy)" valor={$(car.cxc_total)} luz={pctVencido == null ? "gris" : luzSi(pctVencido >= 0.4, pctVencido >= 0.2)} nota={`Vencido ${$(car.cxc_vencida)} (${pctTxt(pctVencido)})`} />
              <Tarjeta titulo="Días para cobrar" valor={car.dso != null ? `${entero(Math.round(num(car.dso)))} días` : "—"} luz={car.dso == null ? "gris" : luzSi(num(car.dso) > 30, num(car.dso) > 15)} nota="Promedio (DSO)" />
              <Tarjeta titulo="Debemos (hoy)" valor={$(car.cxp_total)} luz={car.pct_cxp_vencida == null ? "gris" : luzSi(num(car.pct_cxp_vencida) >= 40, num(car.pct_cxp_vencida) >= 20)} nota={`Vencido ${$(car.cxp_vencida)}`} />
              <Tarjeta titulo="Bancos y cajas (hoy)" valor={$(te.saldo_total)} luz={!i.tesoreria ? "gris" : luzSi(cajaNegativa || num(te.saldo_total) < 0)} nota={`Bancos ${$(te.saldo_bancos)} · Cajas ${$(te.saldo_cajas)}`} />
              <Tarjeta titulo="Flujo del mes" valor={$(te.flujo_neto)} luz={!i.tesoreria ? "gris" : luzSi(false, num(te.flujo_neto) < 0)} nota={`Entró ${$(te.ingresos)} · Salió ${$(te.egresos)}`} />
              <Tarjeta titulo={`Compras ${delPer}`} valor={$(co.compras)} luz="gris" nota={`${entero(co.documentos)} documentos`} />
              <Tarjeta titulo="Inventario (hoy)" valor={$(inv.valor_inventario)} luz={luzSi(false, num(inv.bajo_minimo) > 0)} nota={`${entero(inv.bajo_minimo)} bajo mínimo · ${entero(inv.sin_rotacion_90)} sin rotar 90 días`} />
              <Tarjeta titulo="Nómina del mes" valor={!usaNomina ? "No se usa" : nominas > 0 ? "Liquidada" : "Sin liquidar"}
                luz={!usaNomina ? "gris" : nominas > 0 ? "verde" : dia >= 28 ? "rojo" : dia >= 15 ? "naranja" : "verde"}
                nota={!usaNomina ? "No hay nóminas registradas en Effi" : nominas > 0 ? `${entero(no.empleados)} empleados · ${$(no.total_pagado)} pagado` : "Aún no hay nómina liquidada este mes"} />
            </Grilla>
            <p className="text-xs text-muted">Contabilidad: Effi no lleva un registro de asientos pendientes. Para saber si el mes está cerrado, revisa con la contadora el Balance de prueba en Effi.</p>
          </Seccion>

          <Seccion titulo="🚚 Logística" resumen={l ? `${entero(tot.g)} guías ${delPer} · efectividad ${pctTxt(efectividad)} · ${entero(l.n_rezagadas)} rezagadas` : undefined}>
            {l && (
              <>
                <Grilla>
                  <Tarjeta titulo={`Guías ${delPer}`} valor={entero(tot.g)} luz="gris" nota={`${entero(tot.e)} entregadas · ${entero(tot.d)} devueltas`} />
                  <Tarjeta titulo="Efectividad de entrega" valor={pctTxt(efectividad)} luz={efectividad == null ? "gris" : luzSi(efectividad < 0.6, efectividad < 0.7)} nota="Entregadas / (entregadas + devueltas)" />
                  <Tarjeta titulo="Devoluciones" valor={pctTxt(pctDevol)} luz={pctDevol == null ? "gris" : luzSi(pctDevol > 0.25, pctDevol > 0.15)} nota="De las guías ya cerradas" />
                  <Tarjeta titulo="Días de entrega" valor={diasEntrega != null ? `${diasEntrega.toFixed(1).replace(".", ",")} días` : "—"} luz={diasEntrega == null ? "gris" : luzSi(diasEntrega > 6, diasEntrega > 4)} nota="Promedio desde que se crea la guía" />
                  <Tarjeta titulo="Flete por guía" valor={tot.g ? $(tot.f / tot.g) : "—"} luz="gris" nota={`Total ${$(tot.f)} ${enPeriodo}`} />
                  <Tarjeta titulo="Rezagadas (hoy)" valor={entero(l.n_rezagadas)} luz={luzSi(l.n_rezagadas >= 20, l.n_rezagadas > 0)} nota={`Sin relación de despacho · ${entero(l.n_sin_escaneo)} despachadas sin escaneo`} href="/tablero/logistica?p=todo&v=rezagadas#listas" />
                  <Tarjeta titulo="Para anular (hoy)" valor={l.remisiones_cargadas ? entero(l.n_sueltas) : "—"} luz={l.remisiones_cargadas ? luzSi(l.n_sueltas >= 20, l.n_sueltas > 0) : "gris"} nota={l.remisiones_cargadas ? `${entero(l.n_espera)} en espera · ${entero(l.n_revisar)} por revisar` : "Remisiones aún sin cargar"} href="/tablero/logistica?p=todo&v=anular#listas" />
                  <Tarjeta titulo="Sin movimiento (hoy)" valor={entero(l.n_quietas)} luz={luzSi(l.n_quietas >= 30, l.n_quietas > 0)} nota={`${entero(l.n_novedad)} con novedad`} href="/tablero/logistica?p=todo&v=quietas#listas" />
                  <Tarjeta titulo="Posibles duplicados" valor={entero(l.n_duplicados)} luz={luzSi(l.n_duplicados >= 5, l.n_duplicados > 0)} nota={l.duplicados_confirmados.length ? `Confirmados: ${l.duplicados_confirmados.map((x) => `${x.dropshipper} ${x.n}`).join(" · ")}` : "Ningún duplicado confirmado"} href="/tablero/logistica?p=todo&v=duplicados#listas" />
                </Grilla>
                {t30.length > 0 && (
                  <TablaScroll>
                    <thead><tr><th className="text-left">Transportadora</th><th className="text-right">Guías</th><th className="text-right">Efectividad</th><th className="text-right">Días entrega</th><th className="text-right">Flete por guía</th></tr></thead>
                    <tbody>
                      {t30.map((t) => (
                        <tr key={t.transportadora}>
                          <td>{t.transportadora}</td><td className="text-right num">{entero(t.guias)}</td><td className="text-right num">{pctTxt(t.efectividad)}</td>
                          <td className="text-right num">{t.dias_entrega != null ? num(t.dias_entrega).toFixed(1).replace(".", ",") : "—"}</td>
                          <td className="text-right num">{num(t.guias) ? $(num(t.flete) / num(t.guias)) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </TablaScroll>
                )}
              </>
            )}
          </Seccion>

          <Seccion titulo="📊 Comercial" resumen={i.ventas ? `${entero(v.documentos)} ventas · ticket ${$(v.ticket_promedio)}${top3 != null ? ` · top 3 dropshippers ${pctTxt(top3)}` : ""}` : undefined}>
            <Grilla>
              <Tarjeta titulo="Documentos de venta" valor={entero(v.documentos)} luz="gris" nota={<Delta v={cambio(v.documentos, va.documentos)} />} />
              <Tarjeta titulo="Ticket promedio" valor={$(v.ticket_promedio)} luz="gris" nota={<Delta v={cambio(v.ticket_promedio, va.ticket_promedio)} />} />
              <Tarjeta titulo="Clientes activos" valor={entero(cl.activos ?? cl.clientes_activos ?? v.clientes)} luz="gris" nota={cl.nuevos != null ? `${entero(cl.nuevos)} nuevos ${enPeriodo}` : undefined} />
              <Tarjeta titulo="Concentración" valor={pctTxt(top3)} luz={top3 == null ? "gris" : luzSi(top3 > 0.7, top3 > 0.5)} nota="Ventas de los 3 dropshippers más grandes" />
            </Grilla>
            <div className="grid gap-3 lg:grid-cols-2">
              {c?.remisiones_cargadas && <Ranking titulo={`Dropshippers ${delPer}`} filas={c.dropshippers.slice(0, 5).map((d) => ({ nombre: d.nombre, valor: num(d.total), nota: `${entero(d.remisiones)} rem.` }))} fmt={$} color="var(--green)" />}
              <Ranking titulo="Productos más vendidos" filas={(i.ventas?.graficos?.articulos?.categorias ?? []).slice(0, 5).map((n, k) => ({ nombre: n, valor: num(i.ventas?.graficos?.articulos?.valores?.[k]) }))} fmt={$} />
            </div>
          </Seccion>
        </>
      )}
    </div>
  );
}
