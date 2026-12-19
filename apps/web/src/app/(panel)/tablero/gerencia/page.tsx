import type { ReactNode } from "react";
import { exigirModulo } from "@/lib/supabase/server";
import { cambio, cuentasTablero, indicadoresPeriodo, num, type Indicadores } from "@/lib/tableros";
import { PRECALCULADOS, leerPeriodo, periodoComparacion, textoRango, textosPeriodo } from "@/lib/periodo-tablero";
import { FiltroPeriodo } from "@/components/filtro-periodo";
import { hoyBogota, sumarDias } from "@/lib/filtros";
import { dinero, entero, fechaHora, haceCuanto } from "@/lib/formato";
import { luzDe, textoMeta, type Metas } from "@/lib/metas";
import { CabeceraTablero, Delta, Ranking, SinCuenta, Tarjeta, type Luz } from "@/components/tableros";
import type { DatosLogistica } from "@/components/listas-logistica";
import { VistaLogistica, leerVista, type InformeDuplicados } from "@/components/vista-logistica";
import { EditarMetas, MarcarCierre } from "@/components/config-gerencia";

// 🧑‍💼 Tablero de gerencia (documento de cambios del 19 dic, fases 1 y 2 + metas):
// - Un solo selector de periodo (por defecto este mes) para todos los bloques; cada cifra se compara con la misma
//   cantidad de días del periodo equivalente anterior y dice contra qué fechas.
// - Ventas, margen y ticket SIN IVA (subtotal de Effi, a precio HANEY). Cartera viene con IVA y lo dice.
// - Semáforos solo con metas definidas por la gerencia (tablero_metas); sin meta, gris con "Meta sin definir".
// - Prioridades: solo alertas del negocio, por valor en pesos comprometido, con área responsable y valor de ayer,
//   máximo 7. Los errores de registro en el ERP van al bloque "Calidad de la información", al final.
// Fuentes: guías y remisiones del panel (tablero_logistica / tablero_comercial) e indicadores de Effi (cada 30 min;
// "esta semana", personalizado y la comparación se traen de Effi al pedirlos con la función proveeduria).
type Alerta = { clave: string; titulo: string; cantidad: number; valor: number | null; nivel: string; enlace?: string };
type Comercial = { remisiones_cargadas: boolean; n: number; total: number; n_dropshipping: number; total_dropshipping: number; dropshippers: { nombre: string; remisiones: number; total: number }[] };
type Area = "Finanzas" | "Comercial" | "Logística" | "Producción" | "Administración";
type Prioridad = { clave: string; luz: "rojo" | "naranja"; texto: string; area: Area; valor?: number; pesos?: number; detalle?: string; href?: string };
type Caja = { nombre?: string; estado?: string; fecha_estado?: string; saldo?: number };

const pctTxt = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1).replace(".", ",")} %`);
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const mesTxt = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const minutos = (iso: string | null | undefined) => (iso ? (Date.now() - Date.parse(iso)) / 60000 : Infinity);

function Seccion({ titulo, resumen, children, abierta, id }: { titulo: string; resumen?: ReactNode; children: ReactNode; abierta?: boolean; id?: string }) {
  return (
    <details id={id} className="card group overflow-hidden scroll-mt-4" open={abierta}>
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 sm:px-5 py-3.5 select-none">
        <span className="font-display text-lg font-semibold">{titulo}</span>
        {resumen && <span className="text-xs text-muted truncate">{resumen}</span>}
        <span className="ml-auto text-muted transition-transform group-open:rotate-180" aria-hidden>▾</span>
      </summary>
      <div className="border-t border-line p-4 sm:p-5 space-y-3">{children}</div>
    </details>
  );
}
const Grilla = ({ children }: { children: ReactNode }) => <div className="grid gap-3 grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4">{children}</div>;
// Definición de una tarjeta: fórmula, fuente y hora del dato.
const Def = ({ f, fuente, hora }: { f: ReactNode; fuente: string; hora?: string | null }) => (
  <div className="space-y-1"><p><b>Cómo se calcula:</b> {f}</p><p><b>Fuente:</b> {fuente}</p>{hora !== undefined && <p><b>Dato de:</b> {hora ? fechaHora(hora) : "sin lectura"}</p>}</div>
);

export default async function TableroGerenciaPage({ searchParams }: PageProps<"/tablero/gerencia">) {
  await exigirModulo("tablero_gerencia");
  const sp = await searchParams;
  const { supabase, cuentas, cuenta } = await cuentasTablero("tablero_gerencia", sp.c);
  const hoy = hoyBogota();
  const per = leerPeriodo(sp, hoy, "mes");
  const cmp = periodoComparacion(per);
  // Logística: el mismo tablero de la persona de logística, en modo consulta (sin Excel ni decisiones).
  const orden = sp.o === "desc" ? "desc" : "asc";
  const vista = leerVista(sp.v);
  const verLogistica = typeof sp.v === "string";
  const dd = typeof sp.dd === "string" && sp.dd ? sp.dd : undefined;
  const conservar: Record<string, string> = { ...(cuenta ? { c: cuenta } : {}), ...(per.id === "rango" ? { d: per.desde, h: per.hasta } : { p: per.id }) };
  const irA = (v: string) => `/tablero/gerencia?${new URLSearchParams({ ...conservar, v })}#listas`;
  const [{ ind: i, error: errorEffi }, { ind: ic, error: errorCmp }, { data: log }, { data: logPer }, { data: com }, { data: inf }, { data: met }, { data: cie }] = cuenta
    ? await Promise.all([
      indicadoresPeriodo(supabase, cuenta, per),
      indicadoresPeriodo(supabase, cuenta, { id: "rango", desde: cmp.desde, hasta: cmp.hasta }, "comparar"),
      supabase.rpc("tablero_logistica", { p_cuenta: cuenta }),
      supabase.rpc("tablero_logistica", { p_cuenta: cuenta, p_desde: per.desde, p_hasta: per.hasta, p_orden: orden }),
      supabase.rpc("tablero_comercial", { p_cuenta: cuenta, p_desde: per.desde, p_hasta: per.hasta }),
      vista === "informe" ? supabase.rpc("logistica_informe_duplicados", { p_cuenta: cuenta, p_desde: per.desde, p_hasta: per.hasta }) : Promise.resolve({ data: null }),
      supabase.rpc("tablero_metas_leer", { p_cuenta: cuenta }),
      supabase.rpc("gerencia_cierre_leer", { p_cuenta: cuenta }),
    ])
    : [{ ind: {} as Indicadores }, { ind: {} as Indicadores }, { data: null }, { data: null }, { data: null }, { data: null }, { data: null }, { data: null }];
  const l = log as (DatosLogistica & Record<string, number>) | null; // estado de hoy: avisos de logística
  const lp = logPer as DatosLogistica | null; // del periodo
  const metas = (met ?? {}) as Metas;
  const cierre = cie as { ultimo_mes: string; marcado_por: string | null; marcado_en: string } | null;
  const { en: enPeriodo, del: delPer } = textosPeriodo(per);
  const c = com as Comercial | null;
  const $ = (x: unknown) => (cuenta ? dinero(x, cuenta) : String(x));
  const v = i.ventas?.kpis ?? {}, vc = ic.ventas?.kpis ?? {};
  const co = i.compras?.kpis ?? {}, coc = ic.compras?.kpis ?? {};
  const car = i.cartera?.kpis ?? {};
  const te = i.tesoreria?.kpis ?? {};
  const no = i.nomina?.kpis ?? {};
  const inv = i.inventario?.kpis ?? {};
  const cl = i.clientes?.kpis ?? {};
  const alertas = ((i.alertas?.alertas ?? []) as Alerta[]).filter((a) => num(a.cantidad) > 0);
  const hayCmp = !!ic.ventas?.kpis;
  const vsTxt = cmp.texto;

  // ── Indicadores calculados (ventas SIN IVA: el subtotal de Effi, ya sin descuentos) ──
  const ventas = num(v.subtotal);
  const costo = num(v.costo);
  const margenBruto = ventas ? (ventas - costo) / ventas : null;
  const sinGastos = !num(co.egresos) && !(i.compras?.graficos?.egresos_categoria?.valores?.length);
  const gastos = num(co.egresos);
  const resultado = ventas - costo - gastos;
  const cambioVentas = hayCmp ? cambio(ventas, num(vc.subtotal)) : null;
  const ticket = num(v.documentos) ? ventas / num(v.documentos) : null;
  const ticketCmp = num(vc.documentos) ? num(vc.subtotal) / num(vc.documentos) : null;
  const pctVencido = car.pct_cxc_vencida != null ? num(car.pct_cxc_vencida) / 100 : null;
  const cajasNeg = num(te.saldo_cajas) < 0, bancosNeg = num(te.saldo_bancos) < 0;
  const sinBancos = !i.tesoreria || (!num(te.cuentas_vigentes) && !num(te.saldo_bancos));
  const nominas = num(no.nominas);
  const usaNomina = !!i.nomina && (nominas > 0 || num(i.nomina?.kpis_anterior?.nominas) > 0 || num(no.empleados) > 0);
  const t30 = lp?.transportadoras ?? [];
  const tot = t30.reduce((a, t) => ({ e: a.e + num(t.entregadas), d: a.d + num(t.devoluciones), g: a.g + num(t.guias) }), { e: 0, d: 0, g: 0 });
  const efectividad = tot.e + tot.d ? tot.e / (tot.e + tot.d) : null;
  const top5 = c?.remisiones_cargadas && c.total ? c.dropshippers.filter((d) => d.nombre !== "Venta directa").slice(0, 5).reduce((a, d) => a + num(d.total), 0) / c.total : null;
  const cajas = ((i.tesoreria as { saldos_cajas?: Caja[] } | undefined)?.saldos_cajas ?? []);
  const cajasViejas = cajas.filter((x) => /abiert/i.test(x.estado ?? "") && x.fecha_estado && Date.parse(x.fecha_estado.replace(" ", "T")) < Date.now() - 86_400_000);
  const actualizado = i.ventas?._actualizado ?? i.alertas?._actualizado ?? null;
  const syncGuias = lp?.sync.guias ?? null;
  // Cierre contable: la contadora cierra el día 14 del mes siguiente.
  const mesActual = `${hoy.slice(0, 8)}01`;
  const pendiente = cierre ? `${sumarDias(cierre.ultimo_mes, 40).slice(0, 8)}01` : `${sumarDias(mesActual, -1).slice(0, 8)}01`;
  const limite = `${sumarDias(pendiente, 40).slice(0, 8)}14`;
  const cierreAtrasado = pendiente < mesActual && hoy > limite;

  // ── Prioridades: solo alertas del negocio; los errores de registro van a Calidad de la información ──
  const pr: Prioridad[] = [];
  const calidad: { texto: string; detalle?: string; href?: string; luz: "rojo" | "naranja" }[] = [];
  for (const a of alertas) {
    const item = { luz: (a.nivel === "critico" || a.nivel === "critica" ? "rojo" : "naranja") as "rojo" | "naranja", texto: `${a.titulo}: ${entero(a.cantidad)}`, href: a.enlace ? `https://effi.com.co/${a.enlace}` : undefined };
    if (/caja|duplicad|sin tercero|sin referencia/i.test(a.titulo)) calidad.push(item);
    else pr.push({ ...item, clave: `effi_${a.clave}`, area: "Administración", valor: num(a.cantidad), pesos: a.valor != null ? num(a.valor) : undefined });
  }
  if (l) {
    if (l.n_rezagadas > 0) pr.push({ clave: "rezagadas", luz: l.n_rezagadas >= 20 ? "rojo" : "naranja", area: "Logística", valor: l.n_rezagadas, pesos: num(l.valor_rezagadas), texto: `${entero(l.n_rezagadas)} guías rezagadas sin relación de despacho`, href: irA("rezagadas") });
    if (l.n_sin_escaneo > 0) pr.push({ clave: "sin_escaneo", luz: l.n_sin_escaneo >= 20 ? "rojo" : "naranja", area: "Logística", valor: l.n_sin_escaneo, pesos: num(l.valor_sin_escaneo), texto: `${entero(l.n_sin_escaneo)} guías despachadas sin escaneo de la transportadora`, href: irA("sin_escaneo") });
    if (l.remisiones_cargadas && l.n_sueltas > 0) pr.push({ clave: "anular", luz: l.n_sueltas >= 20 ? "rojo" : "naranja", area: "Logística", valor: l.n_sueltas, pesos: num(l.valor_sueltas), texto: `${entero(l.n_sueltas)} remisiones para anular (sin guía vigente)`, href: irA("anular") });
    if (l.remisiones_cargadas && l.n_revisar > 0) pr.push({ clave: "revisar", luz: "naranja", area: "Logística", valor: l.n_revisar, pesos: num(l.valor_revisar), texto: `${entero(l.n_revisar)} remisiones por revisar antes de anular`, href: irA("revisar") });
    if (l.n_quietas > 0) pr.push({ clave: "quietas", luz: "rojo", area: "Logística", valor: l.n_quietas, pesos: num(l.valor_quietas), texto: `${entero(l.n_quietas)} guías en camino sin movimiento hace 5 días o más`, href: irA("quietas") });
    if (l.n_duplicados > 0) calidad.push({ luz: "naranja", texto: `${entero(l.n_duplicados)} posibles ventas duplicadas por revisar`, detalle: "Las decide la persona de logística", href: irA("duplicados") });
  }
  const luzCartera = luzDe("cartera_vencida", pctVencido, metas);
  if (luzCartera === "rojo" || luzCartera === "naranja") pr.push({ clave: "cartera_vencida", luz: luzCartera, area: "Finanzas", valor: pctVencido ?? 0, pesos: num(car.cxc_vencida), texto: `Cartera vencida: ${$(car.cxc_vencida)} (${pctTxt(pctVencido)} de lo que nos deben)` });
  const luzEfect = luzDe("efectividad", efectividad, metas);
  if (luzEfect === "rojo" || luzEfect === "naranja") pr.push({ clave: "efectividad", luz: luzEfect, area: "Logística", valor: efectividad ?? 0, texto: `Efectividad de entrega en ${pctTxt(efectividad)} ${enPeriodo} (${textoMeta("efectividad", metas, $).toLowerCase()})` });
  if (cambioVentas != null && cambioVentas <= -0.15) pr.push({ clave: "ventas_abajo", luz: "naranja", area: "Comercial", valor: cambioVentas, pesos: num(vc.subtotal) - ventas, texto: `Ventas sin IVA ${delPer} ${pctTxt(-cambioVentas)} por debajo (${vsTxt})` });
  if (usaNomina && nominas === 0 && Number(hoy.slice(8, 10)) >= 28) pr.push({ clave: "nomina", luz: "rojo", area: "Administración", texto: "La nómina del mes no se ha liquidado" });
  if (num(inv.bajo_minimo) > 0) pr.push({ clave: "bajo_minimo", luz: "naranja", area: "Producción", valor: num(inv.bajo_minimo), texto: `${entero(inv.bajo_minimo)} artículos por debajo del stock mínimo` });
  // Orden: por pesos comprometidos (de mayor a menor); las que no tienen valor en pesos van después, rojas primero.
  pr.sort((a, b) => (b.pesos ?? -1) - (a.pesos ?? -1) || (a.luz === b.luz ? 0 : a.luz === "rojo" ? -1 : 1));
  // Errores de registro: saldos negativos y cajas abiertas hace más de un día.
  if (cajasNeg) calidad.push({ luz: "rojo", texto: `Saldo negativo en cajas: ${$(te.saldo_cajas)}`, detalle: "Suele ser un pago registrado sin su ingreso" });
  if (bancosNeg) calidad.push({ luz: "rojo", texto: `Saldo negativo en bancos: ${$(te.saldo_bancos)}`, detalle: "Revisar movimientos sin registrar" });
  if (cajasViejas.length) calidad.push({ luz: "naranja", texto: `${entero(cajasViejas.length)} cajas abiertas hace más de un día`, detalle: cajasViejas.slice(0, 3).map((x) => x.nombre).filter(Boolean).join(", ") });
  if (cierreAtrasado) calidad.push({ luz: "rojo", texto: `El cierre contable de ${mesTxt(pendiente)} venció el ${Number(limite.slice(8, 10))} de ${mesTxt(limite)}`, detalle: "Contadora" });
  // Valor de ayer de cada prioridad (se guarda el de hoy al abrir el tablero).
  const { data: ayerData } = cuenta
    ? await supabase.rpc("gerencia_registrar_prioridades", { p_cuenta: cuenta, p_valores: Object.fromEntries(pr.filter((p) => p.valor != null).map((p) => [p.clave, p.valor!])) })
    : { data: null };
  const ayer = (ayerData ?? {}) as Record<string, number>;
  const fmtValor = (k: string, x: number) => (k === "cartera_vencida" || k === "efectividad" || k === "ventas_abajo" ? pctTxt(Math.abs(x)) : entero(x));
  const MAX = 7;

  const sync = (
    <div className={`rounded-xl border px-3 py-2 text-xs ${minutos(actualizado) > 60 || minutos(syncGuias) > 60 ? "border-red/60 bg-red/[0.05]" : "border-line"}`}>
      <span className="text-muted">Última sincronización · </span>
      cifras de Effi <b className={minutos(actualizado) > 60 ? "text-red" : ""}>{actualizado ? `${fechaHora(actualizado)} (${haceCuanto(actualizado)})` : "sin lectura"}</b>
      {" · "}guías <b className={minutos(syncGuias) > 60 ? "text-red" : ""}>{syncGuias ? `${fechaHora(syncGuias)} (${haceCuanto(syncGuias)})` : "sin lectura"}</b>
      {(minutos(actualizado) > 60 || minutos(syncGuias) > 60) && <span className="text-red font-semibold"> · Más de 60 minutos sin actualizar: las cifras pueden no estar al día.</span>}
    </div>
  );

  return (
    <div className="space-y-4">
      <CabeceraTablero titulo="🧑‍💼 Tablero de gerencia" ruta="/tablero/gerencia" cuentas={cuentas} cuenta={cuenta}
        detalle={<>Viendo <b className="text-text">{per.label}</b>{per.id !== "rango" ? ` (${textoRango(per.desde, per.hasta)})` : ""}, comparado {vsTxt.replace(/^vs\. /, "con ")}. Cifras de venta sin IVA, a precio HANEY. {PRECALCULADOS.includes(per.id) ? "" : "Las cifras de Effi de estas fechas se traen al pedirlas. "}Toca una sección para abrirla.</>}
        extra={<FiltroPeriodo ruta="/tablero/gerencia" id={per.id} desde={per.desde} hasta={per.hasta} hoy={hoy} conservar={cuenta ? { c: cuenta } : {}} />} />
      {cuenta && (errorEffi || errorCmp) && (
        <div className="card border-l-4 border-l-amber p-3 text-xs text-muted">
          {errorEffi ? `No se pudieron traer de Effi las ventas, compras y clientes de estas fechas (${errorEffi}). ` : ""}
          {errorCmp ? `No se pudo traer de Effi el periodo de comparación (${errorCmp}); las variaciones no se muestran. ` : ""}
          Las guías y remisiones sí están al día; vuelve a intentar en un momento.
        </div>
      )}
      {!cuenta ? <SinCuenta /> : (
        <>
          {sync}
          {/* Prioridades: solo negocio, por impacto en pesos, máximo 7 */}
          <section className={`card p-4 sm:p-5 border-l-4 ${pr.some((p) => p.luz === "rojo") ? "border-l-red" : pr.length ? "border-l-amber" : "border-l-green"}`}>
            <h2 className="font-display text-lg font-semibold">🎯 Prioridades de hoy</h2>
            {pr.length ? (
              <ul className="mt-2 divide-y divide-line">
                {pr.slice(0, MAX).map((p) => <LineaPrioridad key={p.clave} p={p} ayer={ayer[p.clave]} fmt={fmtValor} $={$} />)}
              </ul>
            ) : <p className="mt-2 text-sm text-green">✓ Todo al día: no hay nada en rojo ni en naranja.</p>}
            {pr.length > MAX && (
              <details className="mt-1">
                <summary className="cursor-pointer text-xs font-semibold text-blue-2">y {pr.length - MAX} alertas más</summary>
                <ul className="divide-y divide-line">{pr.slice(MAX).map((p) => <LineaPrioridad key={p.clave} p={p} ayer={ayer[p.clave]} fmt={fmtValor} $={$} />)}</ul>
              </details>
            )}
          </section>

          <Seccion titulo="💰 Financiero y contable" resumen={i.ventas ? `Ventas sin IVA ${$(ventas)} · margen ${pctTxt(margenBruto)} · bancos ${$(te.saldo_bancos)}` : "Llega en la próxima actualización"}>
            <Grilla>
              <Tarjeta titulo={`Ventas ${delPer} · sin IVA`} valor={$(ventas)} luz="gris" sinDatos={!i.ventas}
                nota={hayCmp ? <Delta v={cambioVentas} vs={vsTxt} /> : "Sin comparación"}
                info={<Def f="Subtotal de facturas y remisiones de venta (sin IVA, ya con descuentos), a precio de venta HANEY. La comparación usa los mismos días del periodo anterior equivalente." fuente="Effi, indicador de ventas" hora={i.ventas?._actualizado} />} />
              <Tarjeta titulo="Margen bruto" valor={pctTxt(margenBruto)} luz={luzDe("margen_bruto", margenBruto, metas)} meta={textoMeta("margen_bruto", metas, $)} sinDatos={!i.ventas}
                nota={`Costo de lo vendido ${$(costo)}`}
                info={<Def f="(Ventas sin IVA − costo de lo vendido) ÷ ventas sin IVA." fuente="Effi, indicador de ventas (subtotal y costo)" hora={i.ventas?._actualizado} />} />
              <Tarjeta titulo="Resultado aproximado" valor={$(resultado)} luz="gris" sinDatos={!i.ventas}
                nota={sinGastos ? "Incompleto: faltan los gastos en Effi" : `Margen ${$(ventas - costo)} − gastos ${$(gastos)}`}
                info={<Def f="Ventas sin IVA − costo de lo vendido − gastos (comprobantes de egreso). Todavía no descuenta comisiones (llega en la fase 3)." fuente="Effi, indicadores de ventas y de compras y gastos" hora={i.ventas?._actualizado} />} />
              <Tarjeta titulo={`Gastos ${delPer}`} valor={$(gastos)} luz="gris" sinDatos={sinGastos}
                nota={hayCmp ? <Delta v={cambio(gastos, num(coc.egresos))} inverso vs={vsTxt} /> : ventas && gastos ? `${pctTxt(gastos / ventas)} de las ventas` : undefined}
                info={<Def f="Suma de los comprobantes de egreso del periodo. No hay presupuesto todavía: se compara con el periodo anterior equivalente." fuente="Effi, indicador de compras y gastos (egresos)" hora={i.compras?._actualizado} />} />
              <Tarjeta titulo="Nos deben (hoy)" valor={$(car.cxc_total)} luz={luzCartera} meta={`Vencida ${pctTxt(pctVencido)} · ${textoMeta("cartera_vencida", metas, $)}`} sinDatos={!i.cartera}
                nota={`Vencido ${$(car.cxc_vencida)} · con IVA (Effi no separa el IVA de la cartera)`}
                info={<Def f="Saldo de cuentas por cobrar a hoy; el semáforo mira el % vencido. Incluye IVA porque Effi lleva así la cartera." fuente="Effi, indicador de cartera" hora={i.cartera?._actualizado} />} />
              <Tarjeta titulo="Días para cobrar" valor={car.dso != null ? `${entero(Math.round(num(car.dso)))} días` : "—"} luz="gris" meta="Meta sin definir" sinDatos={!i.cartera}
                nota="Promedio (DSO)" info={<Def f="Días promedio entre la venta y el cobro." fuente="Effi, indicador de cartera" hora={i.cartera?._actualizado} />} />
              <Tarjeta titulo="Debemos (hoy)" valor={$(car.cxp_total)} luz="gris" sinDatos={!i.cartera} nota={`Vencido ${$(car.cxp_vencida)}`}
                info={<Def f="Saldo de cuentas por pagar a proveedores a hoy." fuente="Effi, indicador de cartera" hora={i.cartera?._actualizado} />} />
              <Tarjeta titulo="Bancos (hoy)" valor={$(te.saldo_bancos)} luz={sinBancos ? "gris" : luzDe("caja_minima", num(te.saldo_bancos) + Math.max(0, num(te.saldo_cajas)), metas)} meta={textoMeta("caja_minima", metas, $)} sinDatos={sinBancos}
                nota={`${entero(te.cuentas_vigentes)} cuentas`}
                info={<Def f="Saldo actual de las cuentas bancarias. El semáforo compara bancos + cajas con el mínimo de caja." fuente="Effi, indicador de tesorería" hora={i.tesoreria?._actualizado} />} />
              <Tarjeta titulo="Cajas (hoy)" valor={cajasNeg ? "Revisar" : $(te.saldo_cajas)} luz="gris" sinDatos={!i.tesoreria}
                nota={cajasNeg ? "Saldo negativo: ver Calidad de la información" : `${entero(te.cajas_vigentes)} cajas · ${entero(te.cajas_abiertas)} abiertas`}
                info={<Def f="Efectivo actual en las cajas. Un saldo negativo es un error de registro y se muestra en Calidad de la información." fuente="Effi, indicador de tesorería" hora={i.tesoreria?._actualizado} />} />
              <Tarjeta titulo="Flujo del mes" valor={$(te.flujo_neto)} luz="gris" sinDatos={!i.tesoreria}
                nota={`Entró ${$(te.ingresos)} · Salió ${$(te.egresos)}`}
                info={<Def f="Entradas − salidas de dinero en bancos y cajas en el mes." fuente="Effi, indicador de tesorería" hora={i.tesoreria?._actualizado} />} />
              <Tarjeta titulo={`Compras ${delPer}`} valor={$(co.compras)} luz="gris" sinDatos={!num(co.documentos)}
                nota={hayCmp ? <Delta v={cambio(co.compras, coc.compras)} inverso vs={vsTxt} /> : `${entero(co.documentos)} documentos`}
                info={<Def f="Facturas y remisiones de compra del periodo." fuente="Effi, indicador de compras y gastos" hora={i.compras?._actualizado} />} />
              <Tarjeta titulo="Inventario (hoy)" valor={$(inv.valor_inventario)} luz="gris" sinDatos={!i.inventario}
                nota={`${entero(inv.bajo_minimo)} bajo mínimo · ${entero(inv.sin_rotacion_90)} sin rotar 90 días`}
                info={<Def f="Valor del inventario al costo, hoy." fuente="Effi, indicador de inventario" hora={i.inventario?._actualizado} />} />
              <Tarjeta titulo="Nómina del mes" valor={nominas > 0 ? "Liquidada" : "Sin liquidar"} sinDatos={!usaNomina}
                luz={nominas > 0 ? "verde" : Number(hoy.slice(8, 10)) >= 28 ? "rojo" : Number(hoy.slice(8, 10)) >= 15 ? "naranja" : "verde"}
                nota={nominas > 0 ? `${entero(no.empleados)} empleados · ${$(no.total_pagado)} pagado` : "Aún no hay nómina liquidada este mes"}
                info={<Def f="Nóminas liquidadas en el módulo de nómina de Effi este mes." fuente="Effi, indicador de nómina" hora={i.nomina?._actualizado} />} />
              <Tarjeta titulo="Último mes cerrado" valor={cierre ? mesTxt(cierre.ultimo_mes) : "Sin marcar"} luz={cierreAtrasado ? "rojo" : cierre ? "verde" : "gris"}
                nota={`Próximo: ${mesTxt(pendiente)}, a más tardar el ${Number(limite.slice(8, 10))} de ${mesTxt(limite)}`}
                info={<Def f="Lo marca a mano gerencia o administración cuando la contadora cierra el mes (día 14 del mes siguiente). Se marca en Calidad de la información." fuente="Effi Connect" hora={cierre?.marcado_en ?? null} />} />
            </Grilla>
          </Seccion>

          <Seccion id="logistica" titulo="🚚 Logística" abierta={verLogistica} resumen={l ? `${entero(tot.g)} guías ${delPer} · efectividad ${pctTxt(efectividad)} · ${entero(l.n_rezagadas)} rezagadas` : undefined}>
            {lp ? (
              <VistaLogistica d={lp} informe={inf as InformeDuplicados | null} cuenta={cuenta} modo="consulta" ruta="/tablero/gerencia"
                conservar={conservar} vista={vista} orden={orden} rezago={1} quieta={5} dd={dd} textoPeriodo={enPeriodo} metas={metas} />
            ) : <p className="text-sm text-muted">No se pudo cargar la logística.</p>}
          </Seccion>

          <Seccion titulo="📊 Comercial" resumen={i.ventas ? `${entero(v.documentos)} ventas · ticket sin IVA ${ticket != null ? $(ticket) : "—"}${top5 != null ? ` · top 5 dropshippers ${pctTxt(top5)}` : ""}` : undefined}>
            <Grilla>
              <Tarjeta titulo="Documentos de venta" valor={entero(v.documentos)} luz="gris" sinDatos={!i.ventas} nota={hayCmp ? <Delta v={cambio(v.documentos, vc.documentos)} vs={vsTxt} /> : undefined}
                info={<Def f="Cantidad de facturas y remisiones de venta del periodo." fuente="Effi, indicador de ventas" hora={i.ventas?._actualizado} />} />
              <Tarjeta titulo="Ticket promedio · sin IVA" valor={ticket != null ? $(ticket) : "—"} luz="gris" sinDatos={!i.ventas} nota={hayCmp ? <Delta v={cambio(ticket, ticketCmp)} vs={vsTxt} /> : undefined}
                info={<Def f="Ventas sin IVA ÷ documentos de venta (misma unidad que el conteo)." fuente="Effi, indicador de ventas" hora={i.ventas?._actualizado} />} />
              <Tarjeta titulo="Clientes activos" valor={entero(cl.activos ?? cl.clientes_activos ?? v.clientes)} luz="gris" sinDatos={!i.ventas} nota={cl.nuevos != null ? `${entero(cl.nuevos)} nuevos ${enPeriodo}` : undefined}
                info={<Def f="Clientes con compras en el periodo." fuente="Effi, indicador de clientes" hora={i.clientes?._actualizado} />} />
              <Tarjeta titulo="Concentración (top 5)" valor={pctTxt(top5)} luz={luzDe("concentracion", top5, metas)} meta={textoMeta("concentracion", metas, $)} sinDatos={!c?.remisiones_cargadas}
                nota="Venta de los 5 dropshippers más grandes"
                info={<Def f="Suma de las remisiones de los 5 dropshippers que más compran ÷ total de remisiones del periodo." fuente="Remisiones de Effi en el panel" />} />
            </Grilla>
            <div className="grid gap-3 lg:grid-cols-2">
              {c?.remisiones_cargadas && <Ranking titulo={`Dropshippers ${delPer}`} filas={c.dropshippers.slice(0, 5).map((d) => ({ nombre: d.nombre, valor: num(d.total), nota: `${entero(d.remisiones)} rem.` }))} fmt={$} color="var(--green)" />}
              <Ranking titulo="Productos más vendidos · sin IVA" filas={(i.ventas?.graficos?.articulos?.categorias ?? []).slice(0, 5).map((n, k) => ({ nombre: n, valor: num(i.ventas?.graficos?.articulos?.valores?.[k]) }))} fmt={$} />
            </div>
          </Seccion>

          <Seccion titulo="🧾 Calidad de la información" abierta={calidad.length > 0} resumen={calidad.length ? `${calidad.length} por corregir en Effi · Coordinadora administrativa y contadora` : "Sin errores de registro"}>
            {calidad.length ? (
              <ul className="divide-y divide-line">
                {calidad.map((p, k) => (
                  <li key={k} className="flex items-center gap-2.5 py-2 text-sm">
                    <span className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: p.luz === "rojo" ? "var(--red)" : "var(--amber)" }} aria-hidden />
                    <span className="flex-1 min-w-0">{p.texto}{p.detalle && <span className="text-xs text-muted"> · {p.detalle}</span>}</span>
                    {p.href && <a href={p.href} target={p.href.startsWith("http") ? "_blank" : undefined} rel="noreferrer" className="shrink-0 text-xs font-semibold text-blue-2 hover:underline">Ver →</a>}
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-green">✓ No hay errores de registro a la vista.</p>}
            <MarcarCierre cuenta={cuenta} mes={cierre ? cierre.ultimo_mes.slice(0, 7) : null} />
            {cierre && <p className="text-xs text-muted">Marcado por {cierre.marcado_por ?? "—"} el {fechaHora(cierre.marcado_en)}.</p>}
            <p className="text-xs text-muted">Todavía no se revisan aquí documentos sin tercero o sin referencia, remisiones sin factura ni envíos a taller sin cierre: Effi no los entrega por la integración. Se agregan cuando haya cómo leerlos.</p>
          </Seccion>

          <Seccion titulo="⚙️ Metas de los semáforos">
            <EditarMetas cuenta={cuenta} metas={metas} />
          </Seccion>
        </>
      )}
    </div>
  );
}

function LineaPrioridad({ p, ayer, fmt, $ }: { p: Prioridad; ayer: number | undefined; fmt: (k: string, x: number) => string; $: (x: unknown) => string }) {
  const flecha = ayer == null || p.valor == null || ayer === p.valor ? "" : p.valor > ayer ? " ▲" : " ▼";
  return (
    <li className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 py-2 text-sm">
      <span className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: p.luz === "rojo" ? "var(--red)" : "var(--amber)" }} aria-hidden />
      <span className="flex-1 min-w-48">
        {p.texto} <span className="text-xs text-muted">· {p.area}</span>
        {p.pesos ? <span className="text-xs text-muted"> · {$(p.pesos)} comprometidos</span> : null}
        {ayer != null && <span className="text-xs text-muted"> · ayer {fmt(p.clave, ayer)}{flecha}</span>}
        {p.detalle && <span className="text-xs text-muted"> · {p.detalle}</span>}
      </span>
      {p.href && <a href={p.href} target={p.href.startsWith("http") ? "_blank" : undefined} rel="noreferrer" className="shrink-0 text-xs font-semibold text-blue-2 hover:underline">Ver →</a>}
    </li>
  );
}
