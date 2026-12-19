import type { Luz } from "@/components/tableros";

// Metas y semáforos de los tableros. Verde = la meta; rojo = el punto desde el cual hay que actuar; en medio, naranja.
// Las define la gerencia y se guardan por cuenta (tablero_metas). Sin meta guardada, la tarjeta va en gris con
// "Meta sin definir": nunca se inventa un umbral. Los porcentajes se guardan como fracción (0,88 = 88 %).
export type Unidad = "pct" | "dias" | "pesos" | "horas";
export type Indicador = { id: string; nombre: string; unidad: Unidad; mayorMejor: boolean; area: "Finanzas" | "Comercial" | "Logística"; ayuda: string };
export const INDICADORES: Indicador[] = [
  { id: "venta_mes", nombre: "Meta de venta del mes (sin IVA)", unidad: "pesos", mayorMejor: true, area: "Comercial", ayuda: "Verde = la meta del mes; rojo = por debajo de este valor a fin de mes." },
  { id: "margen_bruto", nombre: "Margen bruto", unidad: "pct", mayorMejor: true, area: "Finanzas", ayuda: "(Ventas sin IVA − costo de lo vendido) ÷ ventas sin IVA." },
  { id: "cartera_vencida", nombre: "Cartera vencida (% del total)", unidad: "pct", mayorMejor: false, area: "Finanzas", ayuda: "Lo vencido ÷ todo lo que nos deben." },
  { id: "caja_minima", nombre: "Mínimo de caja", unidad: "pesos", mayorMejor: true, area: "Finanzas", ayuda: "Verde: por encima de este valor. Rojo: por debajo." },
  { id: "efectividad", nombre: "Efectividad de entrega", unidad: "pct", mayorMejor: true, area: "Logística", ayuda: "Entregadas ÷ (entregadas + devueltas)." },
  { id: "devoluciones", nombre: "Devoluciones (% de guías cerradas)", unidad: "pct", mayorMejor: false, area: "Logística", ayuda: "Devueltas ÷ (entregadas + devueltas)." },
  { id: "dias_entrega", nombre: "Días de entrega", unidad: "dias", mayorMejor: false, area: "Logística", ayuda: "Promedio desde que se crea la guía hasta que se entrega." },
  { id: "margen_contribucion", nombre: "Margen de contribución", unidad: "pct", mayorMejor: true, area: "Finanzas", ayuda: "(Ventas sin IVA − costo de la prenda − comisiones − pérdida por prendas defectuosas) ÷ ventas sin IVA. Los fletes no se restan." },
  { id: "dias_cobrar", nombre: "Días para cobrar", unidad: "dias", mayorMejor: false, area: "Finanzas", ayuda: "Días promedio entre la venta y el cobro (DSO)." },
  { id: "pendientes_horas", nombre: "Pedido pendiente más viejo (horas hábiles)", unidad: "horas", mayorMejor: false, area: "Logística", ayuda: "Horas desde que se creó la guía pendiente más vieja, sin contar sábados, domingos ni festivos." },
  { id: "devol_dropshipper", nombre: "Devolución por dropshipper", unidad: "pct", mayorMejor: false, area: "Logística", ayuda: "Devueltas ÷ guías cerradas de cada dropshipper. Por encima del rojo sale en Prioridades." },
  { id: "cobertura", nombre: "Cobertura de las referencias top", unidad: "dias", mayorMejor: true, area: "Comercial", ayuda: "Stock ÷ venta diaria promedio de cada referencia." },
  { id: "concentracion", nombre: "Concentración de la venta (5 dropshippers más grandes)", unidad: "pct", mayorMejor: false, area: "Comercial", ayuda: "Venta de los 5 dropshippers más grandes ÷ venta total." },
];
export type Meta = { verde: number | null; rojo: number | null; por?: string | null; en?: string | null };
export type Metas = Record<string, Meta>;

export function luzMeta(valor: number | null | undefined, m: Meta | undefined, mayorMejor: boolean): Luz {
  if (valor == null || !Number.isFinite(valor) || !m || m.verde == null || m.rojo == null) return "gris";
  if (mayorMejor) return valor >= m.verde ? "verde" : valor < m.rojo ? "rojo" : "naranja";
  return valor <= m.verde ? "verde" : valor > m.rojo ? "rojo" : "naranja";
}

export function fmtMeta(v: number | null | undefined, u: Unidad, fmtPesos: (x: number) => string) {
  if (v == null) return "—";
  return u === "pct" ? `${(v * 100).toLocaleString("es-CO", { maximumFractionDigits: 1 })} %` : u === "dias" ? `${v.toLocaleString("es-CO")} días` : u === "horas" ? `${v.toLocaleString("es-CO")} h` : fmtPesos(v);
}

// Texto bajo el valor de la tarjeta: "Meta: 88 % o más" o "Meta sin definir".
export function textoMeta(id: string, metas: Metas, fmtPesos: (x: number) => string) {
  const ind = INDICADORES.find((x) => x.id === id), m = metas[id];
  if (!ind || !m || m.verde == null) return "Meta sin definir";
  return `Meta: ${fmtMeta(m.verde, ind.unidad, fmtPesos)}${ind.unidad === "pesos" ? "" : ind.mayorMejor ? " o más" : " o menos"}`;
}
export const luzDe = (id: string, valor: number | null | undefined, metas: Metas) =>
  luzMeta(valor, metas[id], INDICADORES.find((x) => x.id === id)?.mayorMejor ?? true);

// Parámetros de operación (no son semáforos). Los define la gerencia; sin valor, el cálculo dice qué falta.
export const PARAMETROS = [
  { id: "costo_turno_empaque", nombre: "Valor de un turno de empaque", unidad: "pesos" as const },
  { id: "paquetes_turno", nombre: "Paquetes que empaca una persona por turno", unidad: "numero" as const },
  { id: "turnos_mes", nombre: "Turnos de empaque pagados este mes", unidad: "numero" as const },
  { id: "dias_revision_devolucion", nombre: "Días para revisar una devolución", unidad: "numero" as const },
];
export type Parametros = Record<string, number>;
