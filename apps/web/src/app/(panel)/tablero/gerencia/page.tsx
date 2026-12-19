import type { ReactNode } from "react";
import { exigirModulo } from "@/lib/supabase/server";
import { cambio, cuentasTablero, indicadoresPeriodo, num, type Indicadores } from "@/lib/tableros";
import { PRECALCULADOS, leerPeriodo, periodoComparacion, textoRango, textosPeriodo } from "@/lib/periodo-tablero";
import { FiltroPeriodo } from "@/components/filtro-periodo";
import { hoyBogota, sumarDias } from "@/lib/filtros";
import { dinero, entero, fechaHora, haceCuanto } from "@/lib/formato";
import { luzDe, textoMeta, type Metas, type Parametros } from "@/lib/metas";
import { agruparReferencias, cajaProyectada, pagosProgramados, type FilaArticulo, type GastoFijo } from "@/lib/gerencia-calculos";
import { pendientesHabiles, type LogisticaExtra } from "@/components/logistica-extra";
import { CabeceraTablero, Delta, SinCuenta, Tarjeta } from "@/components/tableros";
import type { DatosLogistica } from "@/components/listas-logistica";
import { VistaLogistica, leerVista, type InformeDuplicados } from "@/components/vista-logistica";
import { CiudadesDropshippers, DropshippersProductos, MenosVendidos, type DetalleComercial } from "@/components/comercial-detalle";
import { EditarGastosFijos, EditarMetas, EditarParametros, MarcarCierre } from "@/components/config-gerencia";

// 🧑‍💼 Tablero de gerencia (documento de cambios del 19 dic, fases 1 y 2 + metas):
// - Un solo selector de periodo (por defecto este mes) para todos los bloques; cada cifra se compara con la misma
//   cantidad de días del periodo equivalente anterior y dice contra qué fechas.
// - Ventas, margen y ticket SIN IVA (subtotal de Effi, a precio de venta de la empresa). Cartera viene con IVA y lo dice.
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
type Finanzas = {
  recaudo_effi: { total: number; n: number; d0_30: number; d31_60: number; d60: number; en_camino: number; n_en_camino: number };
  remisiones: { cargadas: boolean; pedidos: number; subtotal: number; prendas: number | null; con_detalle: number };
  gastos_fijos: GastoFijo[];
};
type Serie = { nombre: string; datos: (number | null)[] };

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
  const [{ ind: i, error: errorEffi }, { ind: ic, error: errorCmp }, { data: log }, { data: logPer }, { data: com }, { data: inf }, { data: met }, { data: cie },
    { data: lxData }, { data: parData }, { data: finData }, { data: mesData }, { data: detData }] = cuenta
    ? await Promise.all([
      indicadoresPeriodo(supabase, cuenta, per),
      indicadoresPeriodo(supabase, cuenta, { id: "rango", desde: cmp.desde, hasta: cmp.hasta }, "comparar"),
      supabase.rpc("tablero_logistica", { p_cuenta: cuenta }),
      supabase.rpc("tablero_logistica", { p_cuenta: cuenta, p_desde: per.desde, p_hasta: per.hasta, p_orden: orden }),
      supabase.rpc("tablero_comercial", { p_cuenta: cuenta, p_desde: per.desde, p_hasta: per.hasta }),
      vista === "informe" ? supabase.rpc("logistica_informe_duplicados", { p_cuenta: cuenta, p_desde: per.desde, p_hasta: per.hasta }) : Promise.resolve({ data: null }),
      supabase.rpc("tablero_metas_leer", { p_cuenta: cuenta }),
      supabase.rpc("gerencia_cierre_leer", { p_cuenta: cuenta }),
      supabase.rpc("tablero_logistica_extra", { p_cuenta: cuenta, p_desde: per.desde, p_hasta: per.hasta }),
      supabase.rpc("tablero_parametros_leer", { p_cuenta: cuenta }),
      supabase.rpc("gerencia_finanzas", { p_cuenta: cuenta, p_desde: per.desde, p_hasta: per.hasta }),
      // Punto de equilibrio: siempre contra la venta del mes en curso.
      per.id === "mes" ? Promise.resolve({ data: null }) : supabase.rpc("tablero_indicadores", { p_cuenta: cuenta, p_periodo: "mes" }),
      supabase.rpc("comercial_detalle", { p_cuenta: cuenta, p_desde: per.desde, p_hasta: per.hasta }),
    ])
    : [{ ind: {} as Indicadores }, { ind: {} as Indicadores }, { data: null }, { data: null }, { data: null }, { data: null }, { data: null }, { data: null },
      { data: null }, { data: null }, { data: null }, { data: null }, { data: null }];
  const detalle = detData as DetalleComercial | null;
  const lx = lxData as LogisticaExtra | null;
  const parametros = (parData ?? {}) as Parametros;
  const fin = finData as Finanzas | null;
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
  const cambioVentas = hayCmp ? cambio(ventas, num(vc.subtotal)) : null;
  const ticket = num(v.documentos) ? ventas / num(v.documentos) : null;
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

  // ── Fase 3: finanzas ──
  const w = i.wallets?.kpis ?? {};
  const walletSaldo = num(w.saldo_disponible);
  const recEffi = fin?.recaudo_effi;
  const nosDebeEffi = walletSaldo + num(recEffi?.total);
  // Cartera por antigüedad (Effi: al día, 1-30, 31-60, 61-90, más de 90) en tres tramos.
  const antig = ((i.cartera?.graficos?.antiguedad?.series ?? []) as Serie[]);
  const cxcAnt = antig.find((x) => /cobrar/i.test(x.nombre))?.datos ?? [];
  const tramo = (a: number, b: number) => cxcAnt.slice(a, b).reduce<number>((t, x) => t + num(x), 0);
  const flujoEsp = ((i.cartera?.graficos?.flujo_esperado?.series ?? []) as Serie[]);
  const semanas = (nombre: RegExp, n: number) => (flujoEsp.find((x) => nombre.test(x.nombre))?.datos ?? []).slice(0, n).reduce<number>((t, x) => t + num(x), 0);
  const pagar7 = semanas(/pagar/i, 1);
  const gastosFijos = fin?.gastos_fijos ?? [];
  const fijosMes = gastosFijos.reduce((a, g) => a + num(g.monto), 0);
  const saldoHoy = num(te.saldo_bancos) + Math.max(0, num(te.saldo_cajas)) + walletSaldo;
  const proy = [7, 30].map((dd) => cajaProyectada({
    dias: dd, saldo: saldoHoy, recaudoEffi: num(recEffi?.total), enCamino: num(recEffi?.en_camino), efectividad,
    cobros: semanas(/cobrar/i, dd === 7 ? 1 : 5), pagosProveedores: semanas(/pagar/i, dd === 7 ? 1 : 5),
    pagosProgramados: pagosProgramados(gastosFijos, hoy, dd).total, hayGastosFijos: gastosFijos.some((g) => g.dias.length > 0),
  }));
  // Comisiones del periodo: líneas de comisión del wallet de Effi (débitos).
  const totalesTipo = i.wallets?.graficos?.totales_tipo as { categorias?: string[]; valores?: number[]; creditos?: number[] } | undefined;
  const comisiones = (totalesTipo?.categorias ?? []).reduce((a, n, k) => (/comisi[oó]n/i.test(n) && !totalesTipo?.creditos?.[k] ? a + num(totalesTipo?.valores?.[k]) : a), 0);
  // Gastos sin la nómina (la nómina sale del módulo de nómina de Effi y no se suma dos veces).
  const egCat = i.compras?.graficos?.egresos_categoria;
  const egNomina = (egCat?.categorias ?? []).reduce((a, n, k) => (/n[oó]mina/i.test(n) ? a + num(egCat?.valores?.[k]) : a), 0);
  const costoNomina = num(no.costo_laboral) || num(no.total_pagado);
  const gastosOp = gastos - egNomina;
  const faltan = [...(!i.wallets ? ["comisiones (wallet de Effi)"] : []), ...(sinGastos ? ["gastos de operación"] : []), ...(!costoNomina ? ["nómina en Effi"] : [])];
  const resultado3 = ventas - costo - comisiones - gastosOp - costoNomina;
  const bajas = 0; // pérdida por prendas defectuosas: llega cuando las bajas de devoluciones tengan valor en Effi
  const margenContrib = ventas ? (ventas - costo - comisiones - bajas) / ventas : null;
  const ventasMes = per.id === "mes" ? ventas : num(((mesData ?? {}) as Indicadores).ventas?.kpis?.subtotal);
  const equilibrio = margenContrib && margenContrib > 0 && fijosMes ? fijosMes / margenContrib : null;
  // ── Fase 3: comercial e inventario ──
  const rm = fin?.remisiones;
  const ticketRem = rm?.pedidos ? rm.subtotal / rm.pedidos : null;
  const diaMes = Number(hoy.slice(8, 10));
  const masVendidos = ((i.inventario as { mas_vendidos?: { filas?: FilaArticulo[] } } | undefined)?.mas_vendidos?.filas ?? []);
  const refs = agruparReferencias(masVendidos, diaMes);
  const refsTop = refs.slice(0, 10);
  const luzCob = (c: number | null) => luzDe("cobertura", c, metas);
  const refsBajas = refsTop.filter((r) => r.stock <= 0 || luzCob(r.cobertura) === "rojo");
  const sinRot = ((i.inventario as { sin_rotacion?: { total?: number; filas?: FilaArticulo[] } } | undefined)?.sin_rotacion);
  const sinRotRefs = agruparReferencias(sinRot?.filas ?? [], 1).sort((a, b) => b.valor_stock - a.valor_stock);
  const sinRotValor = (sinRot?.filas ?? []).reduce((a, f) => a + num(f.valor_stock), 0);
  const costoMes = per.id === "mes" ? costo : num(((mesData ?? {}) as Indicadores).ventas?.kpis?.costo);
  const costoDiario = costoMes ? costoMes / Math.max(1, diaMes) : null;
  const diasInventario = costoDiario ? num(inv.valor_inventario) / costoDiario : null;
  const pend = lx ? pendientesHabiles(lx, metas) : null;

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
  // Fase 3 (P-5): alertas nuevas que ya tienen umbral.
  if (lx) {
    const plazo = parametros.dias_revision_devolucion;
    const viejas = plazo != null ? lx.devoluciones.lista.filter((z) => z.dias > plazo) : [];
    if (viejas.length) pr.push({ clave: "devoluciones_sin_revisar", luz: "rojo", area: "Logística", valor: viejas.length, pesos: viejas.reduce((a, z) => a + num(z.valor), 0) || undefined, texto: `${entero(viejas.length)} devoluciones sin revisar hace más de ${plazo} días`, href: irA("rezagadas").replace("#listas", "#devoluciones") });
    const rojoDev = metas.devol_dropshipper?.rojo;
    const altos = rojoDev != null ? lx.dropshippers.filter((d) => d.pct_devolucion > rojoDev) : [];
    if (altos.length) pr.push({ clave: "dropshippers_devolucion", luz: "naranja", area: "Comercial", valor: altos.length, texto: `${entero(altos.length)} dropshippers con devolución sobre ${pctTxt(rojoDev)}`, detalle: altos.slice(0, 3).map((d) => `${d.dropshipper} ${pctTxt(d.pct_devolucion)}`).join(" · ") });
    if (pend?.luz === "rojo" || pend?.luz === "naranja") pr.push({ clave: "pendientes_empacar", luz: pend.luz, area: "Logística", valor: lx.flujo.pendientes, texto: `${entero(lx.flujo.pendientes)} pedidos pendientes por empacar; el más viejo lleva ${Math.round(pend.horas ?? 0)} horas hábiles` });
  }
  if (refsBajas.length) pr.push({ clave: "cobertura_top", luz: refsBajas.some((r) => r.stock <= 0) ? "rojo" : "naranja", area: "Producción", valor: refsBajas.length, texto: `${entero(refsBajas.length)} referencias top agotadas o con poca cobertura`, detalle: refsBajas.slice(0, 3).map((r) => r.nombre).join(", ") });
  const rojoCaja = metas.caja_minima?.rojo;
  if (rojoCaja != null && i.tesoreria && proy[0]!.final < rojoCaja) pr.push({ clave: "caja_7d", luz: "rojo", area: "Finanzas", pesos: rojoCaja - proy[0]!.final, texto: `La caja proyectada a 7 días (${$(proy[0]!.final)}) queda por debajo del mínimo` });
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
        detalle={<>Viendo <b className="text-text">{per.label}</b>{per.id !== "rango" ? ` (${textoRango(per.desde, per.hasta)})` : ""}, comparado {vsTxt.replace(/^vs\. /, "con ")}. Cifras de venta sin IVA, a precio de venta de la empresa. {PRECALCULADOS.includes(per.id) ? "" : "Las cifras de Effi de estas fechas se traen al pedirlas. "}Toca una sección para abrirla.</>}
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

          <Seccion titulo="💰 Financiero y contable" resumen={i.ventas ? `Ventas sin IVA ${$(ventas)} · margen ${pctTxt(margenBruto)} · caja a 7 días ${$(proy[0]!.final)}` : "Llega en la próxima actualización"}>
            <Grilla>
              <Tarjeta titulo={`Ventas ${delPer} · sin IVA`} valor={$(ventas)} luz="gris" sinDatos={!i.ventas}
                nota={hayCmp ? <Delta v={cambioVentas} vs={vsTxt} /> : "Sin comparación"}
                info={<Def f="Subtotal de facturas y remisiones de venta (sin IVA, ya con descuentos), a precio de venta de la empresa. La comparación usa los mismos días del periodo anterior equivalente." fuente="Effi, indicador de ventas" hora={i.ventas?._actualizado} />} />
              <Tarjeta titulo="Margen bruto" valor={pctTxt(margenBruto)} luz={luzDe("margen_bruto", margenBruto, metas)} meta={textoMeta("margen_bruto", metas, $)} sinDatos={!i.ventas}
                nota={`Costo de lo vendido ${$(costo)}`}
                info={<Def f="(Ventas sin IVA − costo de lo vendido) ÷ ventas sin IVA." fuente="Effi, indicador de ventas (subtotal y costo)" hora={i.ventas?._actualizado} />} />
              <Tarjeta titulo="Margen de contribución" valor={pctTxt(margenContrib)} luz={luzDe("margen_contribucion", margenContrib, metas)} meta={textoMeta("margen_contribucion", metas, $)} sinDatos={!i.ventas}
                nota={`Comisiones ${$(comisiones)}${i.wallets ? "" : " (sin datos del wallet)"} · sin pérdidas por defectuosas registradas`}
                info={<Def f="(Ventas sin IVA − costo de la prenda − comisiones − pérdida por prendas defectuosas) ÷ ventas sin IVA. Los fletes no se restan: los paga el dropshipper, también en las devueltas." fuente="Effi: indicadores de ventas y del wallet (comisiones)" hora={i.ventas?._actualizado} />} />
              <Tarjeta titulo={`Resultado ${delPer}`} valor={$(resultado3)} luz="gris" sinDatos={!i.ventas}
                nota={faltan.length ? `Incompleto: falta ${faltan.join(", ")}` : `Margen ${$(ventas - costo)} − comisiones ${$(comisiones)} − gastos ${$(gastosOp)} − nómina ${$(costoNomina)}`}
                info={<Def f="Ventas netas sin IVA − costo de lo vendido − comisiones − gastos de operación (egresos, sin la categoría de nómina) − nómina (módulo de nómina de Effi)." fuente="Effi: ventas, wallet, compras y gastos, nómina" hora={i.ventas?._actualizado} />} />
              <Tarjeta titulo="Punto de equilibrio del mes" valor={equilibrio != null ? $(equilibrio) : "—"} sinDatos={!fijosMes}
                luz={equilibrio != null && ventasMes ? (ventasMes >= equilibrio ? "verde" : diaMes >= 20 ? "rojo" : "naranja") : "gris"}
                nota={equilibrio != null ? `Ventas necesarias ${$(equilibrio)} · llevamos ${$(ventasMes)}` : fijosMes ? "Falta el margen de contribución" : "Faltan los gastos fijos (al final de esta página)"}
                info={<Def f="Gastos fijos del mes ÷ margen de contribución %. Los gastos fijos los registra gerencia en esta página; no vienen de Effi." fuente="Effi Connect (gastos fijos) y Effi (ventas)" />} />
              {proy.map((x) => (
                <Tarjeta key={x.dias} titulo={`Caja proyectada a ${x.dias} días`} valor={$(x.final)} sinDatos={!i.tesoreria}
                  luz={luzDe("caja_minima", x.final, metas)} meta={textoMeta("caja_minima", metas, $)}
                  nota={x.falta.length ? `Incompleto: falta ${x.falta.join(", ")}` : `Hoy ${$(x.saldo)} + entra ${$(x.entradas.reduce((a, y) => a + y.valor, 0))} − sale ${$(x.salidas.reduce((a, y) => a + y.valor, 0))}`}
                  info={<div className="space-y-1"><p><b>Cómo se calcula:</b> saldo de bancos, cajas y wallet de hoy + lo que entra − lo que sale en {x.dias} días:</p>
                    <ul className="list-disc pl-4">{[...x.entradas.map((y) => `+ ${y.concepto}: ${$(y.valor)}`), ...x.salidas.map((y) => `− ${y.concepto}: ${$(y.valor)}`)].map((t) => <li key={t}>{t}</li>)}</ul>
                    <p><b>Fuente:</b> Effi (tesorería, wallet, cartera y guías) y los gastos fijos de esta página.</p></div>} />
              ))}
              <Tarjeta titulo="Nos debe Effi (recaudo)" valor={$(nosDebeEffi)} luz="gris" sinDatos={!fin && !i.wallets}
                nota={<>Wallet {$(walletSaldo)} · guías entregadas sin liquidar {$(recEffi?.total)} (0–30 d {$(recEffi?.d0_30)} · 31–60 d {$(recEffi?.d31_60)} · +60 d {$(recEffi?.d60)}) · <a href="/dinero" className="font-semibold text-blue-2 hover:underline">Ver guías sin liquidar →</a></>}
                info={<Def f="Saldo disponible en el wallet de Effi + recaudo contraentrega de guías entregadas que Effi todavía no acredita (Effi lo consigna cada 5 días). Antigüedad desde la entrega. " fuente="Effi: wallet y guías" hora={i.wallets?._actualizado} />} />
              <Tarjeta titulo="Nos deben dropshippers" valor={$(car.cxc_total)} luz={luzCartera} meta={`Vencida ${pctTxt(pctVencido)} · ${textoMeta("cartera_vencida", metas, $)}`} sinDatos={!i.cartera}
                nota={`0–30 d ${$(tramo(0, 2))} · 31–60 d ${$(tramo(2, 3))} · +60 d ${$(tramo(3, 5))} · con IVA`}
                info={<Def f="Saldo de cuentas por cobrar a hoy, por días de vencimiento; el semáforo mira el % vencido. Incluye IVA porque Effi lleva así la cartera." fuente="Effi, indicador de cartera" hora={i.cartera?._actualizado} />} />
              <Tarjeta titulo="Días para cobrar" valor={car.dso != null ? `${entero(Math.round(num(car.dso)))} días` : "—"} luz={luzDe("dias_cobrar", car.dso != null ? num(car.dso) : null, metas)} meta={textoMeta("dias_cobrar", metas, $)} sinDatos={!i.cartera}
                nota="Promedio (DSO)" info={<Def f="Días promedio entre la venta y el cobro." fuente="Effi, indicador de cartera" hora={i.cartera?._actualizado} />} />
              <Tarjeta titulo="Debemos (hoy)" valor={$(car.cxp_total)} luz={num(car.cxp_vencida) > 0 ? "naranja" : "gris"} sinDatos={!i.cartera}
                nota={`Vencido ${$(car.cxp_vencida)} · vence en 7 días ${$(pagar7)}`}
                info={<Def f="Saldo de cuentas por pagar a proveedores a hoy, lo vencido y lo que vence esta semana. Effi no marca cuáles proveedores son talleres: se ven por nombre en los acreedores de la cartera." fuente="Effi, indicador de cartera" hora={i.cartera?._actualizado} />} />
              <Tarjeta titulo="Bancos (hoy)" valor={$(te.saldo_bancos)} luz={sinBancos ? "gris" : luzDe("caja_minima", num(te.saldo_bancos) + Math.max(0, num(te.saldo_cajas)), metas)} meta={textoMeta("caja_minima", metas, $)} sinDatos={sinBancos}
                nota={`${entero(te.cuentas_vigentes)} cuentas`}
                info={<Def f="Saldo actual de las cuentas bancarias. El semáforo compara bancos + cajas con el mínimo de caja." fuente="Effi, indicador de tesorería" hora={i.tesoreria?._actualizado} />} />
              <Tarjeta titulo="Cajas (hoy)" valor={cajasNeg ? "Revisar" : $(te.saldo_cajas)} luz="gris" sinDatos={!i.tesoreria}
                nota={cajasNeg ? "Saldo negativo: ver Calidad de la información" : `${entero(te.cajas_vigentes)} cajas · ${entero(te.cajas_abiertas)} abiertas`}
                info={<Def f="Efectivo actual en las cajas. Un saldo negativo es un error de registro y se muestra en Calidad de la información." fuente="Effi, indicador de tesorería" hora={i.tesoreria?._actualizado} />} />
              <Tarjeta titulo={`Gastos ${delPer}`} valor={$(gastos)} luz="gris" sinDatos={sinGastos}
                nota={<>{hayCmp ? <Delta v={cambio(gastos, num(coc.egresos))} inverso vs={vsTxt} /> : ventas && gastos ? `${pctTxt(gastos / ventas)} de las ventas` : null} · Presupuesto sin definir</>}
                info={<Def f="Suma de los comprobantes de egreso del periodo. Todavía no hay presupuesto: se compara con el periodo anterior equivalente (con “Este mes”, los mismos días del mes anterior)." fuente="Effi, indicador de compras y gastos (egresos)" hora={i.compras?._actualizado} />} />
              <Tarjeta titulo={`Compras ${delPer}`} valor={$(co.compras)} luz="gris" sinDatos={!num(co.documentos)}
                nota={<>{hayCmp ? <Delta v={cambio(co.compras, coc.compras)} inverso vs={vsTxt} /> : `${entero(co.documentos)} documentos`} · Presupuesto sin definir</>}
                info={<Def f="Facturas y remisiones de compra del periodo, comparadas con el periodo anterior equivalente." fuente="Effi, indicador de compras y gastos" hora={i.compras?._actualizado} />} />
              <Tarjeta titulo="Nómina del mes" valor={costoNomina ? $(costoNomina) : nominas > 0 ? "Liquidada" : "Sin liquidar"} sinDatos={!usaNomina}
                luz={nominas > 0 ? "verde" : Number(hoy.slice(8, 10)) >= 28 ? "rojo" : Number(hoy.slice(8, 10)) >= 15 ? "naranja" : "verde"}
                nota={nominas > 0 ? `${entero(no.empleados)} empleados · ${$(no.total_pagado)} pagado` : "Aún no hay nómina liquidada este mes en Effi"}
                info={<Def f="Costo laboral de las nóminas liquidadas este mes en el módulo de nómina de Effi." fuente="Effi, indicador de nómina" hora={i.nomina?._actualizado} />} />
              <Tarjeta titulo="Inventario (hoy)" valor={$(inv.valor_inventario)} luz="gris" sinDatos={!i.inventario}
                nota={`${entero(inv.bajo_minimo)} bajo mínimo · ${entero(inv.sin_rotacion_90)} sin rotar 90 días`}
                info={<Def f="Valor del inventario al costo, hoy." fuente="Effi, indicador de inventario" hora={i.inventario?._actualizado} />} />
              <Tarjeta titulo="Último mes cerrado" valor={cierre ? mesTxt(cierre.ultimo_mes) : "Sin marcar"} luz={cierreAtrasado ? "rojo" : cierre ? "verde" : "gris"}
                nota={`Próximo: ${mesTxt(pendiente)}, a más tardar el ${Number(limite.slice(8, 10))} de ${mesTxt(limite)}`}
                info={<Def f="Lo marca a mano gerencia o administración cuando la contadora cierra el mes (día 14 del mes siguiente). Se marca en Calidad de la información." fuente="Effi Connect" hora={cierre?.marcado_en ?? null} />} />            </Grilla>
            <FlujoDesglose i={i} $={$} />
          </Seccion>

          <Seccion id="logistica" titulo="🚚 Logística" abierta={verLogistica} resumen={l ? `${entero(tot.g)} guías ${delPer} · efectividad ${pctTxt(efectividad)} · ${entero(l.n_rezagadas)} rezagadas` : undefined}>
            {lp ? (
              <VistaLogistica d={lp} informe={inf as InformeDuplicados | null} cuenta={cuenta} modo="consulta" ruta="/tablero/gerencia"
                conservar={conservar} vista={vista} orden={orden} rezago={1} quieta={5} dd={dd} textoPeriodo={enPeriodo} metas={metas} extra={lx} parametros={parametros} />
            ) : <p className="text-sm text-muted">No se pudo cargar la logística.</p>}
          </Seccion>

          <Seccion titulo="📊 Comercial" resumen={i.ventas || rm ? `${entero(rm?.pedidos)} pedidos · ${rm?.prendas != null ? `${entero(rm.prendas)} prendas · ` : ""}ticket sin IVA ${ticketRem != null ? $(ticketRem) : "—"}${top5 != null ? ` · top 5 dropshippers ${pctTxt(top5)}` : ""}` : undefined}>
            <Grilla>
              <Tarjeta titulo="Pedidos (remisiones)" valor={entero(rm?.pedidos)} luz="gris" sinDatos={!rm?.cargadas}
                nota={`${entero(v.documentos)} documentos de venta en Effi (facturas + remisiones)`}
                info={<Def f="Remisiones de venta vigentes creadas en el periodo: cada pedido es una remisión." fuente="Remisiones de Effi en el panel" />} />
              <Tarjeta titulo="Prendas vendidas" valor={rm?.prendas != null ? entero(rm.prendas) : "—"} luz="gris" sinDatos={!rm?.cargadas}
                nota={rm && rm.con_detalle < rm.pedidos ? `${entero(rm.pedidos - rm.con_detalle)} pedidos todavía sin detalle de artículos` : rm?.pedidos && rm.prendas ? `${(rm.prendas / rm.pedidos).toFixed(1).replace(".", ",")} prendas por pedido` : undefined}
                info={<Def f="Suma de las cantidades de los artículos de las remisiones del periodo. Producción se mide en prendas." fuente="Remisiones de Effi en el panel (detalle de artículos)" />} />
              <Tarjeta titulo="Ticket por pedido · sin IVA" valor={ticketRem != null ? $(ticketRem) : "—"} luz="gris" sinDatos={!rm?.cargadas}
                nota={ticket != null ? `Por documento de Effi: ${$(ticket)}` : undefined}
                info={<Def f="Subtotal sin IVA de las remisiones ÷ pedidos (la misma unidad que el conteo)." fuente="Remisiones de Effi en el panel" />} />
              <Tarjeta titulo="Clientes activos" valor={entero(cl.activos ?? cl.clientes_activos ?? v.clientes)} luz="gris" sinDatos={!i.ventas} nota={cl.nuevos != null ? `${entero(cl.nuevos)} nuevos ${enPeriodo}` : undefined}
                info={<Def f="Clientes con compras en el periodo." fuente="Effi, indicador de clientes" hora={i.clientes?._actualizado} />} />
              <Tarjeta titulo="Concentración (top 5)" valor={pctTxt(top5)} luz={luzDe("concentracion", top5, metas)} meta={textoMeta("concentracion", metas, $)} sinDatos={!c?.remisiones_cargadas}
                nota="Venta de los 5 dropshippers más grandes"
                info={<Def f="Suma de las remisiones de los 5 dropshippers que más compran ÷ total de remisiones del periodo." fuente="Remisiones de Effi en el panel" />} />
            </Grilla>
            {c?.remisiones_cargadas && detalle && (
              <div className="grid gap-3 lg:grid-cols-2">
                <DropshippersProductos d={detalle} $={$} textoPeriodo={enPeriodo} />
                <CiudadesDropshippers d={detalle} $={$} textoPeriodo={enPeriodo} />
              </div>
            )}
            <ProductosPorReferencia refs={refsTop} dias={diaMes} metas={metas} $={$} />
            <MenosVendidos filas={((i.inventario as { menor_rotacion?: { filas?: FilaArticulo[] } } | undefined)?.menor_rotacion?.filas ?? [])} total={(i.inventario as { menor_rotacion?: { total?: number } } | undefined)?.menor_rotacion?.total} $={$} />
          </Seccion>

          <Seccion titulo="📦 Inventario" resumen={i.inventario ? `${$(inv.valor_inventario)} a costo · ${diasInventario != null ? `${entero(Math.round(diasInventario))} días de inventario` : "rotación sin datos"} · ${entero(inv.sin_rotacion_90)} sin rotar 90 días` : undefined}>
            <div>
              <p className="mb-2 text-xs text-muted">Inventario por etapa, en orden. Por ahora Effi solo entrega el producto terminado; las demás etapas se llenan cuando se registren en Effi (órdenes de producción y envíos a talleres).</p>
              <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
                <Tarjeta titulo="1 · Tela e insumos" valor="—" sinDatos />
                <Tarjeta titulo="2 · En corte" valor="—" sinDatos />
                <Tarjeta titulo="3 · En taller" valor="—" sinDatos />
                <Tarjeta titulo="4 · Producto terminado" valor={$(inv.valor_inventario)} luz="gris" sinDatos={!i.inventario} nota={`${entero(inv.articulos_con_stock)} artículos con stock · a costo`} />
                <Tarjeta titulo="5 · Devoluciones por revisar" valor={entero(lx?.devoluciones.pendientes)} luz="gris" sinDatos={!lx} nota="Guías devueltas sin revisar" />
              </div>
            </div>
            <Grilla>
              <Tarjeta titulo="Días de inventario" valor={diasInventario != null ? `${entero(Math.round(diasInventario))} días` : "—"} luz="gris" sinDatos={!i.inventario || !costoDiario}
                nota={costoDiario ? `Costo vendido por día ${$(costoDiario)} (este mes)` : undefined}
                info={<Def f="Inventario a costo ÷ costo de lo vendido diario promedio del mes en curso." fuente="Effi, indicadores de inventario y ventas" hora={i.inventario?._actualizado} />} />
              <Tarjeta titulo="Sin rotación (90 días)" valor={entero(sinRot?.total ?? inv.sin_rotacion_90)} luz={num(sinRot?.total ?? inv.sin_rotacion_90) > 0 ? "naranja" : "verde"} sinDatos={!i.inventario}
                nota={`${$(sinRotValor)} a costo${num(sinRot?.total) > (sinRot?.filas?.length ?? 0) ? ` (de los ${entero(sinRot?.filas?.length)} con más valor)` : ""}`}
                info={<Def f="Artículos con existencias y sin ventas en los últimos 90 días, con su valor a costo." fuente="Effi, indicador de inventario" hora={i.inventario?._actualizado} />} />
            </Grilla>
            {sinRotRefs.length > 0 && (
              <details className="rounded-xl border border-line p-3">
                <summary className="cursor-pointer text-sm font-semibold">Referencias sin rotación: {entero(sinRotRefs.length)}</summary>
                <ul className="mt-2 divide-y divide-line text-xs">
                  {sinRotRefs.map((r) => <li key={r.clave} className="flex justify-between gap-2 py-1"><span>{r.nombre} <span className="text-muted">· {r.variantes.length} variantes</span></span><span className="num">{entero(r.stock)} und · {$(r.valor_stock)}</span></li>)}
                </ul>
              </details>
            )}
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
          <Seccion titulo="⚙️ Gastos fijos y valores de operación" resumen={fijosMes ? `Gastos fijos del mes ${$(fijosMes)}` : "Sin gastos fijos registrados"}>
            <EditarGastosFijos cuenta={cuenta} gastos={gastosFijos} />
            <div className="border-t border-line pt-3"><EditarParametros cuenta={cuenta} parametros={parametros} /></div>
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

// Flujo del mes con desglose: entradas y salidas de dinero por tipo de documento, y gastos por categoría.
function FlujoDesglose({ i, $ }: { i: Indicadores; $: (x: unknown) => string }) {
  const te = i.tesoreria?.kpis ?? {};
  const lista = (g?: { categorias?: string[]; valores?: number[] }) => (g?.categorias ?? []).map((n, k) => ({ n, v: Math.abs(num(g?.valores?.[k])) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
  const ent = lista(i.tesoreria?.graficos?.ingresos_tipo), sal = lista(i.tesoreria?.graficos?.egresos_tipo), cat = lista(i.compras?.graficos?.egresos_categoria);
  const Tabla = ({ titulo, filas }: { titulo: string; filas: { n: string; v: number }[] }) => (
    <div><p className="mb-1 text-xs font-semibold">{titulo}</p>
      {filas.length ? <ul className="divide-y divide-line text-xs">{filas.map((f) => <li key={f.n} className="flex justify-between gap-2 py-1"><span>{f.n}</span><span className="num">{$(f.v)}</span></li>)}</ul> : <p className="text-xs text-muted">Sin datos cargados</p>}
    </div>
  );
  return (
    <details className="rounded-xl border border-line p-3">
      <summary className="cursor-pointer text-sm font-semibold">Flujo del mes: entró {$(te.ingresos)} · salió {$(te.egresos)} · neto {$(te.flujo_neto)}</summary>
      <div className="mt-3 grid gap-4 md:grid-cols-3">
        <Tabla titulo="Entradas por tipo (recaudo, cobros y otras)" filas={ent} />
        <Tabla titulo="Salidas por tipo" filas={sal} />
        <Tabla titulo="Gastos por categoría (talleres, tela, nómina, fletes…)" filas={cat} />
      </div>
      <p className="mt-2 text-xs text-muted">Fuente: Effi, indicadores de tesorería y de compras y gastos. Las categorías son las que tienen los egresos en Effi.</p>
    </details>
  );
}

// Más vendidos agrupados por referencia (talla y color al abrir), con stock y días de cobertura.
function ProductosPorReferencia({ refs, dias, metas, $ }: { refs: ReturnType<typeof agruparReferencias>; dias: number; metas: Metas; $: (x: unknown) => string }) {
  if (!refs.length) return null;
  const cob = (c: number | null) => (c == null ? "—" : `${entero(Math.round(c))} días`);
  return (
    <div className="card p-4">
      <p className="font-display font-semibold">Referencias más vendidas del mes · sin IVA</p>
      <p className="text-xs text-muted">Cobertura = stock ÷ venta promedio diaria del mes ({dias} días). Toca una referencia para ver talla y color. Sale de las 50 variantes más vendidas que entrega Effi.</p>
      <ul className="mt-2 divide-y divide-line">
        {refs.map((r) => (
          <li key={r.clave}>
            <details>
              <summary className="flex cursor-pointer items-center gap-2 py-1.5 text-sm">
                <span className="inline-block size-2 rounded-full" style={{ background: `var(--${{ verde: "green", naranja: "amber", rojo: "red", gris: "muted" }[luzDe("cobertura", r.stock <= 0 ? 0 : r.cobertura, metas)]})` }} aria-hidden />
                <span className="flex-1 min-w-0 truncate">{r.nombre}</span>
                <span className="num text-xs text-muted">{entero(r.vendidas)} und · {$(r.valor)}</span>
                <span className="num text-xs w-28 text-right">stock {entero(r.stock)} · {cob(r.cobertura)}</span>
              </summary>
              <ul className="mb-2 ml-4 text-xs text-muted">
                {r.variantes.map((x) => <li key={x.nombre} className="flex justify-between gap-2"><span>{x.variante}</span><span className="num">{entero(x.cantidad)} und · stock {entero(x.stock_actual)}</span></li>)}
              </ul>
            </details>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted">{textoMeta("cobertura", metas, $)}</p>
    </div>
  );
}
