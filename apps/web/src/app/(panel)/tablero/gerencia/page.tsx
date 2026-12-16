import { exigirModulo } from "@/lib/supabase/server";
import { cambio, cuentasTablero, num, type Indicadores } from "@/lib/tableros";
import { hoyBogota } from "@/lib/filtros";
import { dinero, entero, haceCuanto } from "@/lib/formato";
import { CabeceraTablero, Delta, SinCuenta, Tarjeta, type Luz } from "@/components/tableros";
import { Panel, TablaScroll, Vacio } from "@/components/ui";

// 🧑‍💼 Tablero de gerencia: el estado de la empresa en una pantalla, con semáforo. Junta las guías del panel
// (tablero_logistica) con los indicadores de Effi (alertas, ventas, compras, cartera, tesorería y nómina) del mes.
type Alerta = { clave: string; titulo: string; cantidad: number; valor: number | null; nivel: string; enlace?: string };
type Logistica = { n_rezagadas: number; n_quietas: number; n_duplicados: number; n_sueltas: number; remisiones_cargadas: boolean; estados_30d: Record<string, number> };

const luzN = (n: number, naranja = 1, rojo = 10): Luz => (n >= rojo ? "rojo" : n >= naranja ? "naranja" : "verde");
const luzPct = (p: number | null | undefined, naranja: number, rojo: number): Luz => (p == null ? "gris" : p >= rojo ? "rojo" : p >= naranja ? "naranja" : "verde");
const NIVEL: Record<string, Luz> = { bueno: "verde", alerta: "naranja", critico: "rojo", critica: "rojo" };

export default async function TableroGerenciaPage({ searchParams }: PageProps<"/tablero/gerencia">) {
  await exigirModulo("tablero_gerencia");
  const sp = await searchParams;
  const { supabase, cuentas, cuenta } = await cuentasTablero("tablero_gerencia", sp.c);
  const [{ data: ind }, { data: log }] = cuenta
    ? await Promise.all([
      supabase.rpc("tablero_indicadores", { p_cuenta: cuenta, p_periodo: "mes" }),
      supabase.rpc("tablero_logistica", { p_cuenta: cuenta }),
    ])
    : [{ data: null }, { data: null }];
  const i = (ind ?? {}) as Indicadores;
  const l = log as Logistica | null;
  const $ = (x: unknown) => (cuenta ? dinero(x, cuenta) : String(x));
  const v = i.ventas?.kpis ?? {}, va = i.ventas?.kpis_anterior ?? {};
  const co = i.compras?.kpis ?? {};
  const car = i.cartera?.kpis ?? {};
  const te = i.tesoreria?.kpis ?? {};
  const no = i.nomina?.kpis ?? {};
  const alertas = ((i.alertas?.alertas ?? []) as Alerta[]).slice().sort((a, b) => num(b.cantidad) - num(a.cantidad));
  const pendientes = alertas.filter((a) => num(a.cantidad) > 0);
  const criticas = pendientes.filter((a) => NIVEL[a.nivel] === "rojo").length;
  const dia = Number(hoyBogota().slice(8, 10));
  // Nómina: verde si ya hay nómina liquidada en el mes; naranja desde el 15 si no; rojo desde el 28.
  const nominas = num(no.nominas);
  const luzNomina: Luz = !i.nomina ? "gris" : nominas > 0 ? "verde" : dia >= 28 ? "rojo" : dia >= 15 ? "naranja" : "verde";
  const utilidadBruta = num(v.ventas) - num(v.costo);
  const resultado = utilidadBruta - num(co.egresos);
  const cambioVentas = cambio(v.ventas, va.ventas);
  const actualizado = i.ventas?._actualizado ?? i.alertas?._actualizado;

  return (
    <div className="space-y-4">
      <CabeceraTablero titulo="🧑‍💼 Tablero de gerencia" ruta="/tablero/gerencia" cuentas={cuentas} cuenta={cuenta}
        detalle={<>El estado de la empresa de un vistazo. Verde = al día, naranja = revisar, rojo = atender ya. Guías al minuto; cifras de Effi cada 30 min{actualizado ? ` (última ${haceCuanto(actualizado)})` : ""}.</>} />
      {!cuenta ? <SinCuenta /> : (
        <>
          <h2 className="font-display text-lg font-semibold mt-2">Operación</h2>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Tarjeta titulo="Pendientes del ERP" valor={i.alertas ? entero(pendientes.length) : "—"} luz={!i.alertas ? "gris" : criticas ? "rojo" : pendientes.length ? "naranja" : "verde"}
              nota={i.alertas ? (pendientes.length ? pendientes.map((a) => a.titulo).slice(0, 2).join(" · ") : "Nada pendiente") : "Llega en la próxima actualización"} href="#pendientes" />
            <Tarjeta titulo="Guías rezagadas" valor={l ? entero(l.n_rezagadas) : "—"} luz={l ? luzN(l.n_rezagadas, 1, 10) : "gris"} nota="Generadas y sin salir a despacho" />
            <Tarjeta titulo="Por entregar" valor={l ? entero(num(l.estados_30d.PENDIENTE) + num(l.estados_30d.EN_TRANSITO) + num(l.estados_30d.NOVEDAD) + num(l.estados_30d.EN_OFICINA)) : "—"}
              luz={l ? luzN(l.n_quietas, 1, 15) : "gris"} nota={l ? `${entero(l.n_quietas)} sin movimiento · ${entero(l.estados_30d.NOVEDAD ?? 0)} con novedad` : undefined} />
            <Tarjeta titulo="Posibles duplicados" valor={l ? entero(l.n_duplicados) : "—"} luz={l ? luzN(l.n_duplicados, 1, 5) : "gris"}
              nota={l?.remisiones_cargadas ? `${entero(l.n_sueltas)} remisiones sin guía` : "Ventas repetidas del mismo dropshipper"} />
          </div>

          <h2 className="font-display text-lg font-semibold mt-2">Dinero (este mes)</h2>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Tarjeta titulo="Ventas del mes" valor={i.ventas ? $(v.ventas) : "—"} luz={cambioVentas == null ? "gris" : cambioVentas >= 0 ? "verde" : cambioVentas > -0.15 ? "naranja" : "rojo"}
              nota={<Delta v={cambioVentas} />} />
            <Tarjeta titulo="Resultado aproximado" valor={i.ventas ? $(resultado) : "—"} luz={!i.ventas ? "gris" : resultado >= 0 ? "verde" : "rojo"}
              nota={i.ventas ? `Ventas − costo de lo vendido (${$(v.costo)}) − gastos (${$(co.egresos)})` : undefined} />
            <Tarjeta titulo="Nos deben" valor={i.cartera ? $(car.cxc_total) : "—"} luz={luzPct(car.pct_cxc_vencida, 20, 40)}
              nota={i.cartera ? `Vencido ${$(car.cxc_vencida)}${car.pct_cxc_vencida != null ? ` (${Math.round(num(car.pct_cxc_vencida))} %)` : ""}` : undefined} />
            <Tarjeta titulo="Debemos" valor={i.cartera ? $(car.cxp_total) : "—"} luz={luzPct(car.pct_cxp_vencida, 20, 40)}
              nota={i.cartera ? `Vencido ${$(car.cxp_vencida)}${car.pct_cxp_vencida != null ? ` (${Math.round(num(car.pct_cxp_vencida))} %)` : ""}` : undefined} />
            <Tarjeta titulo="Bancos y cajas" valor={i.tesoreria ? $(te.saldo_total) : "—"} luz={!i.tesoreria ? "gris" : num(te.saldo_total) > 0 ? "verde" : "rojo"}
              nota={i.tesoreria ? `Bancos ${$(te.saldo_bancos)} · Cajas ${$(te.saldo_cajas)}` : undefined} />
            <Tarjeta titulo="Flujo del mes" valor={i.tesoreria ? $(te.flujo_neto) : "—"} luz={!i.tesoreria ? "gris" : num(te.flujo_neto) >= 0 ? "verde" : "naranja"}
              nota={i.tesoreria ? `Entró ${$(te.ingresos)} · Salió ${$(te.egresos)}` : undefined} />
            <Tarjeta titulo="Nómina del mes" valor={!i.nomina ? "—" : nominas > 0 ? "Liquidada" : "Sin liquidar"} luz={luzNomina}
              nota={i.nomina ? (nominas > 0 ? `${entero(nominas)} nómina(s) · ${entero(no.empleados)} empleados · ${$(no.total_pagado)} pagado` : "Aún no hay nómina liquidada este mes") : "Llega en la próxima actualización"} />
            <Tarjeta titulo="Compras del mes" valor={i.compras ? $(co.compras) : "—"} nota={i.compras ? `${entero(co.documentos)} documentos` : undefined} />
          </div>

          <div id="pendientes">
            <Panel titulo="Pendientes que marca Effi" detalle="Lo que el ERP señala para atender hoy. Toca uno para abrirlo en Effi.">
              {alertas.length ? (
                <TablaScroll>
                  <thead><tr><th className="text-left">Pendiente</th><th className="text-right">Cantidad</th><th className="text-right">Valor</th></tr></thead>
                  <tbody>
                    {alertas.map((a) => (
                      <tr key={a.clave}>
                        <td>
                          <span className="inline-block size-2 rounded-full mr-2" style={{ background: `var(--${NIVEL[a.nivel] === "rojo" ? "red" : NIVEL[a.nivel] === "naranja" ? "amber" : "green"})` }} aria-hidden />
                          {a.enlace ? <a href={`https://effi.com.co/${a.enlace}`} target="_blank" rel="noreferrer" className="hover:underline">{a.titulo}</a> : a.titulo}
                        </td>
                        <td className="text-right num">{entero(a.cantidad)}</td>
                        <td className="text-right num">{a.valor == null ? "—" : $(a.valor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </TablaScroll>
              ) : <Vacio>Los pendientes de Effi llegan en la próxima actualización (cada 30 minutos).</Vacio>}
            </Panel>
          </div>
          <p className="text-xs text-muted">Contabilidad: Effi no lleva un registro de asientos pendientes. Para saber si el mes está cerrado, revísalo con la contadora en Effi (Contabilidad → Balance de prueba).</p>
        </>
      )}
    </div>
  );
}
