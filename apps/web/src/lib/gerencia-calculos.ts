import { sumarDias } from "./filtros";

// Cálculos puros del tablero de gerencia (fase 3), separados de la página para poder probarlos.

// ───────── Festivos de Colombia (Ley 51 de 1983: los "Emiliani" se pasan al lunes siguiente) ─────────
function pascua(anio: number): string {
  // Algoritmo de Meeus/Jones/Butcher (calendario gregoriano).
  const a = anio % 19, b = Math.floor(anio / 100), c = anio % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}
const diaSemana = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay(); // 0 domingo … 6 sábado
const alLunes = (iso: string) => { const w = diaSemana(iso); return w === 1 ? iso : sumarDias(iso, (8 - w) % 7); };

const cacheFestivos = new Map<number, Set<string>>();
export function festivosColombia(anio: number): Set<string> {
  const ya = cacheFestivos.get(anio);
  if (ya) return ya;
  const f = (m: number, d: number) => `${anio}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const p = pascua(anio);
  const s = new Set<string>([
    f(1, 1), f(5, 1), f(7, 20), f(8, 7), f(12, 8), f(12, 25),
    ...[f(1, 6), f(3, 19), f(6, 29), f(8, 15), f(10, 12), f(11, 1), f(11, 11)].map(alLunes),
    sumarDias(p, -3), sumarDias(p, -2), // jueves y viernes santo
    alLunes(sumarDias(p, 39)), alLunes(sumarDias(p, 60)), alLunes(sumarDias(p, 68)), // Ascensión, Corpus, Sagrado Corazón
  ]);
  cacheFestivos.set(anio, s);
  return s;
}
export const esDiaHabil = (iso: string) => { const w = diaSemana(iso); return w !== 0 && w !== 6 && !festivosColombia(Number(iso.slice(0, 4))).has(iso); };

// Horas entre dos momentos sin contar sábados, domingos ni festivos (hora de Bogotá, UTC−5 fijo).
const BOGOTA = -5 * 3_600_000;
export function horasHabiles(desde: string | Date, hasta: string | Date = new Date()): number {
  let a = new Date(desde).getTime() + BOGOTA, b = new Date(hasta).getTime() + BOGOTA;
  if (!(b > a)) return 0;
  let total = 0;
  while (a < b) {
    const dia = new Date(a).toISOString().slice(0, 10);
    const finDia = Date.parse(`${dia}T00:00:00Z`) + 86_400_000;
    const tramo = Math.min(finDia, b) - a;
    if (esDiaHabil(dia)) total += tramo;
    a = Math.min(finDia, b);
  }
  return total / 3_600_000;
}
// ¿Hay un fin de semana o festivo entre los dos momentos?
export const hayNoHabil = (desde: string | Date, hasta: string | Date = new Date()) =>
  Math.abs((new Date(hasta).getTime() - new Date(desde).getTime()) / 3_600_000 - horasHabiles(desde, hasta)) > 0.01;

// ───────── Pagos programados (gastos fijos con días de pago) ─────────
export type GastoFijo = { concepto: string; monto: number; dias: number[] };
const ultimoDia = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();
// Lo que se paga entre mañana y hoy + n días. Cada gasto se reparte por igual entre sus días de pago; un día 30 o 31
// en un mes más corto se paga el último día del mes.
export function pagosProgramados(gastos: GastoFijo[], hoy: string, n: number): { total: number; detalle: { concepto: string; fecha: string; valor: number }[] } {
  const detalle: { concepto: string; fecha: string; valor: number }[] = [];
  for (let k = 1; k <= n; k++) {
    const iso = sumarDias(hoy, k), anio = Number(iso.slice(0, 4)), mes = Number(iso.slice(5, 7)), dia = Number(iso.slice(8, 10));
    const ult = ultimoDia(anio, mes);
    for (const g of gastos) {
      if (!g.dias.length) continue;
      const toca = g.dias.filter((d) => Math.min(d, ult) === dia).length;
      if (toca) detalle.push({ concepto: g.concepto, fecha: iso, valor: (g.monto / g.dias.length) * toca });
    }
  }
  return { total: detalle.reduce((a, x) => a + x.valor, 0), detalle };
}

// ───────── Productos por referencia ─────────
// "Vestido Uno Talla  L BLANCO" → referencia "Vestido Uno", variante "L Blanco". Sin la palabra "talla", el
// nombre completo es la referencia.
const titulo = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, (x) => x.toUpperCase());
export function referenciaDe(nombre: string): { clave: string; nombre: string; variante: string } {
  const limpio = nombre.replace(/\s+/g, " ").trim();
  const m = limpio.match(/^(.*?)\s*\btalla\b\s*(.*)$/i);
  const base = (m ? m[1] : limpio).trim() || limpio, variante = m ? titulo(m[2].trim()) : "";
  const clave = base.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\bdama\b/g, "").replace(/[^a-z0-9]/g, "");
  return { clave, nombre: titulo(base), variante };
}

export type FilaArticulo = { nombre: string; cantidad?: number | null; valor_vendido?: number | null; stock_actual?: number | null; valor_stock?: number | null; ultima_venta?: string | null };
export type Referencia = { clave: string; nombre: string; vendidas: number; valor: number; stock: number; valor_stock: number; cobertura: number | null; variantes: (FilaArticulo & { variante: string })[] };
// Agrupa por referencia. Cobertura = stock ÷ venta diaria promedio (unidades vendidas ÷ días del periodo).
export function agruparReferencias(filas: FilaArticulo[], diasPeriodo: number): Referencia[] {
  const mapa = new Map<string, Referencia>();
  for (const f of filas) {
    const r = referenciaDe(f.nombre);
    const x = mapa.get(r.clave) ?? { clave: r.clave, nombre: r.nombre, vendidas: 0, valor: 0, stock: 0, valor_stock: 0, cobertura: null, variantes: [] };
    x.vendidas += Number(f.cantidad) || 0; x.valor += Number(f.valor_vendido) || 0;
    x.stock += Number(f.stock_actual) || 0; x.valor_stock += Number(f.valor_stock) || 0;
    x.variantes.push({ ...f, variante: r.variante || f.nombre });
    mapa.set(r.clave, x);
  }
  const lista = [...mapa.values()];
  for (const x of lista) x.cobertura = x.vendidas > 0 && diasPeriodo > 0 ? x.stock / (x.vendidas / diasPeriodo) : null;
  return lista.sort((a, b) => b.valor - a.valor || b.vendidas - a.vendidas);
}

// ───────── Caja proyectada ─────────
export type Proyeccion = { dias: number; saldo: number; entradas: { concepto: string; valor: number }[]; salidas: { concepto: string; valor: number }[]; final: number; falta: string[] };
export function cajaProyectada(p: {
  dias: number; saldo: number; recaudoEffi: number; enCamino: number; efectividad: number | null;
  cobros: number; pagosProveedores: number; pagosProgramados: number; hayGastosFijos: boolean;
}): Proyeccion {
  const entradas = [
    { concepto: "Recaudo de guías entregadas que tiene Effi", valor: p.recaudoEffi },
    // Las guías en camino se cobran en ~30 días; se cuentan con la efectividad de entrega del periodo.
    ...(p.dias >= 30 && p.efectividad != null ? [{ concepto: "Recaudo de guías en camino × efectividad", valor: p.enCamino * p.efectividad }] : []),
    { concepto: "Cobros a dropshippers que vencen", valor: p.cobros },
  ];
  const salidas = [
    { concepto: "Cuentas por pagar que vencen", valor: p.pagosProveedores },
    { concepto: "Nómina y pagos fijos programados", valor: p.pagosProgramados },
  ];
  const final = p.saldo + entradas.reduce((a, x) => a + x.valor, 0) - salidas.reduce((a, x) => a + x.valor, 0);
  const falta = [...(p.hayGastosFijos ? [] : ["gastos fijos con sus días de pago"]), ...(p.dias >= 30 && p.efectividad == null ? ["efectividad de entrega"] : [])];
  return { dias: p.dias, saldo: p.saldo, entradas, salidas, final, falta };
}

// Gastos fijos del mes, una línea por gasto: "Concepto; monto; días de pago" (ej. "Nómina; 1.000.000; 15, 30").
export function leerGastosFijos(texto: string): { gastos: { concepto: string; monto: number; dias: number[] }[]; error?: string } {
  const gastos: { concepto: string; monto: number; dias: number[] }[] = [];
  for (const [k, linea] of texto.split(/\r?\n/).entries()) {
    if (!linea.trim()) continue;
    const [concepto = "", monto = "", dias = ""] = linea.split(";").map((x) => x.trim());
    const t = monto.replace(/\s|\$/g, "");
    const m = t ? Number(t.replace(/\./g, "").replace(",", ".")) : null;
    if (!concepto || m == null || Number.isNaN(m) || m < 0) return { gastos, error: `Línea ${k + 1}: escribe “concepto; monto; días de pago”.` };
    const d = dias ? dias.split(/[,\s]+/).filter(Boolean).map(Number) : [];
    if (d.some((x) => !Number.isInteger(x) || x < 1 || x > 31)) return { gastos, error: `Línea ${k + 1}: los días de pago van de 1 a 31.` };
    if (gastos.some((g) => g.concepto.toLowerCase() === concepto.toLowerCase())) return { gastos, error: `“${concepto}” está repetido.` };
    gastos.push({ concepto, monto: m, dias: d });
  }
  return { gastos };
}


// Número escrito a la colombiana: "1.234.567", "$ 1.234.567", "12,5". Vacío → null; inválido → NaN.
export function leerNumero(texto: string): number | null {
  const t = texto.replace(/\s|\$/g, "");
  if (!t) return null;
  return Number(t.replace(/\./g, "").replace(",", "."));
}

// ───────── Venta del mes contra la meta (R2, C2) ─────────
// Esperado a la fecha = meta × días transcurridos ÷ días del mes (hoy cuenta como día transcurrido).
// Avance = venta ÷ esperado; el semáforo lo da la meta "avance_venta" (por ejemplo verde 100 %, rojo 80 %).
export function avanceVenta(venta: number, meta: number | null | undefined, hoy: string) {
  const dias = ultimoDia(Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7))), dia = Number(hoy.slice(8, 10));
  if (meta == null || !(meta > 0)) return { meta: null, esperado: null, pctMeta: null, pctEsperado: dia / dias, avance: null };
  const esperado = (meta * dia) / dias;
  return { meta, esperado, pctMeta: venta / meta, pctEsperado: dia / dias, avance: venta / esperado };
}

// Metas de venta por mes, una por línea: "2027-01; 1.000.000" (también "12/2026"). Devuelve { "2026-12": valor }.
export function leerMetasVenta(texto: string): { metas: Record<string, number>; error?: string } {
  const metas: Record<string, number> = {};
  for (const [k, linea] of texto.split(/\r?\n/).entries()) {
    if (!linea.trim()) continue;
    const [mes = "", valor = ""] = linea.split(";").map((x) => x.trim());
    const m1 = mes.match(/^(\d{4})-(\d{1,2})$/), m2 = mes.match(/^(\d{1,2})\/(\d{4})$/);
    const anio = m1?.[1] ?? m2?.[2], nm = Number(m1?.[2] ?? m2?.[1]);
    const v = leerNumero(valor);
    if (!anio || !(nm >= 1 && nm <= 12) || v == null || Number.isNaN(v) || v < 0) return { metas, error: `Línea ${k + 1}: escribe “AAAA-MM; meta sin IVA”, por ejemplo “2027-01; 1.000.000”.` };
    metas[`${anio}-${String(nm).padStart(2, "0")}`] = v;
  }
  return { metas };
}
