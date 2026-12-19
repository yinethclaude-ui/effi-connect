import { sumarDias } from "./filtros";
import { leerNumero, referenciaDe, type Referencia } from "./gerencia-calculos";

// Bloque de producción del tablero de gerencia (PR1 a PR7). Los talleres, tarifas, mínimos y cortes los registra la
// gerencia en el panel (son datos de la empresa: nunca van en el código). Cálculos puros para poder probarlos.
export type Taller = { nombre: string; capacidad_semana: number; capacidad_nueva: number | null; capacidad_desde: string | null };
export type Tarifa = { referencia: string; tarifa: number };
export type Insumo = { insumo: string; unidad: string | null; minimo: number | null; disponible: number | null; por_prenda: number | null; actualizado_en?: string };
export type Corte = {
  id: number; taller: string; referencia: string; unidades: number; enviado: string; prometido: string;
  recibidas: number | null; rechazadas: number | null; recibido: string | null; nota: string | null; creado_por?: string | null;
};
export type Produccion = { talleres: Taller[]; tarifas: Tarifa[]; insumos: Insumo[]; cortes: Corte[] };

const dias = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const lunes = (iso: string) => sumarDias(iso, -((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7));
const norm = (s: string) => referenciaDe(s).clave;

// Capacidad semanal que rige en una fecha (la nueva, desde su fecha).
export const capacidadEn = (t: Taller, hoy: string) => (t.capacidad_nueva != null && t.capacidad_desde && hoy >= t.capacidad_desde ? t.capacidad_nueva : t.capacidad_semana);

// PR1: estado de cada corte. Atrasado = sin recibir después de la fecha prometida. Los atrasados van arriba.
export type EstadoCorte = Corte & { estado: "atrasado" | "en_taller" | "recibido"; dias_taller: number; atraso: number };
export function estadoCortes(cortes: Corte[], hoy: string): EstadoCorte[] {
  const l = cortes.map((c) => {
    const fin = c.recibido ?? hoy;
    const atraso = Math.max(0, dias(c.prometido, fin));
    const estado: EstadoCorte["estado"] = c.recibido ? "recibido" : atraso > 0 ? "atrasado" : "en_taller";
    return { ...c, estado, dias_taller: Math.max(0, dias(c.enviado, fin)), atraso };
  });
  const orden = { atrasado: 0, en_taller: 1, recibido: 2 };
  return l.sort((a, b) => orden[a.estado] - orden[b.estado] || b.atraso - a.atraso || a.prometido.localeCompare(b.prometido));
}

// Tarifa de una referencia: coincide por nombre de referencia sin tildes ni mayúsculas ("Vestido Uno" ↔ "Uno").
export function tarifaDe(tarifas: Tarifa[], referencia: string): number | null {
  const r = norm(referencia);
  const exacta = tarifas.find((t) => norm(t.referencia) === r);
  if (exacta) return exacta.tarifa;
  const parcial = tarifas.filter((t) => { const k = norm(t.referencia); return k && (r.includes(k) || k.includes(r)); });
  return parcial.length === 1 ? parcial[0]!.tarifa : null;
}

// Cuenta de cobro de los talleres: el 15 y el último día del mes; se paga 4 a 5 días después.
export function quincena(hoy: string) {
  const anio = Number(hoy.slice(0, 4)), mes = Number(hoy.slice(5, 7)), dia = Number(hoy.slice(8, 10));
  const ult = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  const ini = dia <= 15 ? `${hoy.slice(0, 8)}01` : `${hoy.slice(0, 8)}16`;
  const corte = dia <= 15 ? `${hoy.slice(0, 8)}15` : `${hoy.slice(0, 8)}${ult}`;
  return { desde: ini, hasta: corte, pago: sumarDias(corte, 5) };
}

export type ResumenTaller = {
  nombre: string; capacidad: number; en_taller: number; carga: number | null; recibidas_semana: number; programadas_semana: number;
  recibidas_mes: number; rechazadas_mes: number; rechazo: number | null; ciclo: number | null; costo_mes: number; por_pagar: number; sin_tarifa: number;
  atrasados: number;
};
// PR2, PR3, PR4 y PR7 por taller.
export function resumenTalleres(p: Produccion, hoy: string): ResumenTaller[] {
  const ini = lunes(hoy), fin = sumarDias(ini, 6), mes = hoy.slice(0, 7), q = quincena(hoy);
  const nombres = [...new Set([...p.talleres.map((t) => t.nombre), ...p.cortes.map((c) => c.taller)])];
  const est = estadoCortes(p.cortes, hoy);
  return nombres.map((nombre) => {
    const t = p.talleres.find((x) => x.nombre === nombre);
    const cs = est.filter((c) => c.taller === nombre);
    const capacidad = t ? capacidadEn(t, hoy) : 0;
    const en_taller = cs.filter((c) => !c.recibido).reduce((a, c) => a + c.unidades, 0);
    const recMes = cs.filter((c) => c.recibido?.startsWith(mes));
    const recibidas_mes = recMes.reduce((a, c) => a + (c.recibidas ?? 0), 0);
    const rechazadas_mes = recMes.reduce((a, c) => a + (c.rechazadas ?? 0), 0);
    const ciclos = cs.filter((c) => c.recibido).map((c) => c.dias_taller);
    let costo_mes = 0, por_pagar = 0, sin_tarifa = 0;
    for (const c of cs.filter((x) => x.recibido)) {
      const tf = tarifaDe(p.tarifas, c.referencia), buenas = (c.recibidas ?? 0) - (c.rechazadas ?? 0);
      if (tf == null) { sin_tarifa += buenas; continue; }
      if (c.recibido!.startsWith(mes)) costo_mes += buenas * tf;
      if (c.recibido! >= q.desde && c.recibido! <= q.hasta) por_pagar += buenas * tf;
    }
    return {
      nombre, capacidad, en_taller, carga: capacidad ? en_taller / capacidad : null,
      recibidas_semana: cs.filter((c) => c.recibido && c.recibido >= ini && c.recibido <= fin).reduce((a, c) => a + (c.recibidas ?? 0), 0),
      programadas_semana: cs.filter((c) => c.prometido >= ini && c.prometido <= fin).reduce((a, c) => a + c.unidades, 0),
      recibidas_mes, rechazadas_mes, rechazo: recibidas_mes ? rechazadas_mes / recibidas_mes : null,
      ciclo: ciclos.length ? ciclos.reduce((a, x) => a + x, 0) / ciclos.length : null,
      costo_mes, por_pagar, sin_tarifa, atrasados: cs.filter((c) => c.estado === "atrasado").length,
    };
  }).sort((a, b) => b.capacidad - a.capacidad || a.nombre.localeCompare(b.nombre));
}

// PR6: referencias con pocos días de inventario y cuánto cortar = venta diaria × días del ciclo − stock − en taller.
export type Sugerido = { clave: string; nombre: string; cobertura: number | null; venta_diaria: number; stock: number; en_taller: number; sugerido: number };
export function cortesSugeridos(refs: Referencia[], diasPeriodo: number, cortes: Corte[], diasCorte: number, diasCiclo: number): Sugerido[] {
  const enTaller = new Map<string, number>();
  for (const c of cortes) if (!c.recibido) enTaller.set(norm(c.referencia), (enTaller.get(norm(c.referencia)) ?? 0) + c.unidades);
  const taller = (clave: string) => [...enTaller.entries()].reduce((a, [k, n]) => (k === clave || (k && (clave.includes(k) || k.includes(clave))) ? a + n : a), 0);
  return refs
    .map((r) => {
      const venta_diaria = diasPeriodo > 0 ? r.vendidas / diasPeriodo : 0, en = taller(r.clave);
      return { clave: r.clave, nombre: r.nombre, cobertura: r.cobertura, venta_diaria, stock: r.stock, en_taller: en, sugerido: Math.max(0, Math.ceil(venta_diaria * diasCiclo - r.stock - en)) };
    })
    .filter((s) => s.venta_diaria > 0 && (s.stock <= 0 || (s.cobertura != null && s.cobertura <= diasCorte)))
    .sort((a, b) => (a.cobertura ?? 0) - (b.cobertura ?? 0));
}

// PR5: requerido por los cortes sugeridos = consumo por prenda × prendas sugeridas.
export function estadoInsumos(insumos: Insumo[], prendasSugeridas: number) {
  return insumos.map((x) => {
    const requerido = x.por_prenda != null ? x.por_prenda * prendasSugeridas : null;
    const bajoMinimo = x.minimo != null && x.disponible != null && x.disponible < x.minimo;
    const noAlcanza = requerido != null && x.disponible != null && x.disponible < requerido;
    return { ...x, requerido, bajoMinimo, noAlcanza };
  });
}

// Formularios de texto, una línea por fila.
// Talleres: "Nombre; capacidad semanal; capacidad nueva; desde (AAAA-MM-DD)".
export function leerTalleres(texto: string): { filas: Taller[]; error?: string } {
  const filas: Taller[] = [];
  for (const [k, linea] of texto.split(/\r?\n/).entries()) {
    if (!linea.trim()) continue;
    const [nombre = "", cap = "", nueva = "", desde = ""] = linea.split(";").map((x) => x.trim());
    const c = leerNumero(cap), n = leerNumero(nueva);
    if (!nombre || c == null || !Number.isInteger(c) || c < 0) return { filas, error: `Línea ${k + 1}: escribe “taller; prendas por semana”.` };
    if (n != null && (!Number.isInteger(n) || n < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(desde))) return { filas, error: `Línea ${k + 1}: la capacidad nueva va con su fecha, por ejemplo “; 1.000; 2027-01-01”.` };
    if (filas.some((f) => f.nombre.toLowerCase() === nombre.toLowerCase())) return { filas, error: `“${nombre}” está repetido.` };
    filas.push({ nombre, capacidad_semana: c, capacidad_nueva: n, capacidad_desde: n != null ? desde : null });
  }
  return { filas };
}
// Tarifas: "Referencia; tarifa por prenda con IVA".
export function leerTarifas(texto: string): { filas: Tarifa[]; error?: string } {
  const filas: Tarifa[] = [];
  for (const [k, linea] of texto.split(/\r?\n/).entries()) {
    if (!linea.trim()) continue;
    const [referencia = "", t = ""] = linea.split(";").map((x) => x.trim());
    const v = leerNumero(t);
    if (!referencia || v == null || Number.isNaN(v) || v < 0) return { filas, error: `Línea ${k + 1}: escribe “referencia; tarifa por prenda”.` };
    if (filas.some((f) => f.referencia.toLowerCase() === referencia.toLowerCase())) return { filas, error: `“${referencia}” está repetida.` };
    filas.push({ referencia, tarifa: v });
  }
  return { filas };
}
// Insumos: "Insumo; unidad; mínimo; disponible; consumo por prenda".
export function leerInsumos(texto: string): { filas: Insumo[]; error?: string } {
  const filas: Insumo[] = [];
  for (const [k, linea] of texto.split(/\r?\n/).entries()) {
    if (!linea.trim()) continue;
    const [insumo = "", unidad = "", mi = "", di = "", pp = ""] = linea.split(";").map((x) => x.trim());
    const [minimo, disponible, por_prenda] = [mi, di, pp].map(leerNumero);
    if (!insumo || [minimo, disponible, por_prenda].some((x) => x != null && (Number.isNaN(x) || x < 0))) return { filas, error: `Línea ${k + 1}: escribe “insumo; unidad; mínimo; disponible; consumo por prenda”.` };
    if (filas.some((f) => f.insumo.toLowerCase() === insumo.toLowerCase())) return { filas, error: `“${insumo}” está repetido.` };
    filas.push({ insumo, unidad: unidad || null, minimo, disponible, por_prenda });
  }
  return { filas };
}
