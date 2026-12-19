import type { Luz } from "@/components/tableros";

// Metas y semáforos de los tableros. Verde = la meta; rojo = el punto desde el cual hay que actuar; en medio, naranja.
// Las define la gerencia y se guardan por cuenta (tablero_metas). Sin meta guardada, la tarjeta va en gris con
// "Meta sin definir": nunca se inventa un umbral. Los porcentajes se guardan como fracción (0,88 = 88 %).
export type Unidad = "pct" | "dias" | "pesos" | "horas" | "numero";
export type Indicador = { id: string; nombre: string; unidad: Unidad; mayorMejor: boolean; area: "Finanzas" | "Comercial" | "Logística" | "Producción"; ayuda: string };
export const INDICADORES: Indicador[] = [
  { id: "avance_venta", nombre: "Venta del mes vs. lo esperado a la fecha", unidad: "pct", mayorMejor: true, area: "Comercial", ayuda: "Venta del mes ÷ (meta del mes × días transcurridos ÷ días del mes). La meta de cada mes se registra en “Meta de venta por mes”. Ejemplo: verde 100, rojo 80." },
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
  { id: "empaque_persona", nombre: "Paquetes empacados por persona por turno", unidad: "numero", mayorMejor: true, area: "Logística", ayuda: "Paquetes despachados en el mes ÷ (turnos pagados × personas por turno)." },
  { id: "sin_rotar", nombre: "Días sin venta de una referencia", unidad: "dias", mayorMejor: false, area: "Comercial", ayuda: "Días desde la última venta de las referencias con stock." },
  { id: "taller_atraso", nombre: "Corte en taller: días sobre la fecha prometida", unidad: "dias", mayorMejor: false, area: "Producción", ayuda: "Días que lleva un corte sin entregarse después de la fecha prometida." },
  { id: "rechazo_taller", nombre: "Rechazo de calidad por taller", unidad: "pct", mayorMejor: false, area: "Producción", ayuda: "Prendas rechazadas ÷ prendas recibidas del taller en el mes." },
  { id: "concentracion", nombre: "Concentración de la venta (5 dropshippers más grandes)", unidad: "pct", mayorMejor: false, area: "Comercial", ayuda: "Venta de los 5 dropshippers más grandes ÷ venta total." },
];
export type Meta = { verde: number | null; rojo: number | null; por?: string | null; en?: string | null };
export type Metas = Record<string, Meta>;

// Con verde = rojo el indicador tiene solo dos estados: mayor es mejor → verde desde el valor, rojo por debajo;
// menor es mejor → verde por debajo del valor, rojo desde el valor (por ejemplo, días para cobrar: verde menos de 8).
export function luzMeta(valor: number | null | undefined, m: Meta | undefined, mayorMejor: boolean): Luz {
  if (valor == null || !Number.isFinite(valor) || !m || m.verde == null || m.rojo == null) return "gris";
  if (m.verde === m.rojo) return mayorMejor ? (valor >= m.verde ? "verde" : "rojo") : valor < m.verde ? "verde" : "rojo";
  if (mayorMejor) return valor >= m.verde ? "verde" : valor < m.rojo ? "rojo" : "naranja";
  return valor <= m.verde ? "verde" : valor > m.rojo ? "rojo" : "naranja";
}

export function fmtMeta(v: number | null | undefined, u: Unidad, fmtPesos: (x: number) => string) {
  if (v == null) return "—";
  return u === "pct" ? `${(v * 100).toLocaleString("es-CO", { maximumFractionDigits: 1 })} %` : u === "dias" ? `${v.toLocaleString("es-CO")} días` : u === "horas" ? `${v.toLocaleString("es-CO")} h` : u === "numero" ? v.toLocaleString("es-CO") : fmtPesos(v);
}

// Texto bajo el valor de la tarjeta: "Meta: 88 % o más" o "Meta sin definir".
export function textoMeta(id: string, metas: Metas, fmtPesos: (x: number) => string) {
  const ind = INDICADORES.find((x) => x.id === id), m = metas[id];
  if (!ind || !m || m.verde == null) return "Meta sin definir";
  if (m.verde === m.rojo && !ind.mayorMejor) return `Meta: menos de ${fmtMeta(m.verde, ind.unidad, fmtPesos)}`;
  return `Meta: ${fmtMeta(m.verde, ind.unidad, fmtPesos)}${ind.mayorMejor ? " o más" : " o menos"}`;
}
export const luzDe = (id: string, valor: number | null | undefined, metas: Metas) =>
  luzMeta(valor, metas[id], INDICADORES.find((x) => x.id === id)?.mayorMejor ?? true);

// Parámetros de operación (no son semáforos). Los define la gerencia; sin valor, el cálculo dice qué falta.
export const PARAMETROS = [
  { id: "costo_turno_empaque", nombre: "Valor de un turno de empaque", unidad: "pesos" as const },
  { id: "personas_turno", nombre: "Personas por turno de empaque", unidad: "numero" as const },
  { id: "turnos_mes", nombre: "Turnos de empaque pagados este mes", unidad: "numero" as const },
  { id: "dias_revision_devolucion", nombre: "Días para revisar una devolución", unidad: "numero" as const },
  { id: "dias_inactivo", nombre: "Días sin pedir para que un dropshipper quede inactivo", unidad: "numero" as const },
  { id: "meta_dropshippers_nuevos", nombre: "Meta de dropshippers nuevos por mes", unidad: "numero" as const },
  { id: "dias_promocion", nombre: "Días sin venta para hacer promoción", unidad: "numero" as const },
  { id: "plazo_taller", nombre: "Días que tiene el taller para entregar", unidad: "numero" as const },
  { id: "dias_corte", nombre: "Mandar a cortar con estos días de inventario o menos", unidad: "numero" as const },
  { id: "dias_ciclo", nombre: "Días del ciclo de producción (tela a bodega)", unidad: "numero" as const },
  { id: "rechazo_parar", nombre: "% de rechazo que obliga a parar un taller", unidad: "numero" as const },
];
// Meta de venta de cada mes (sin IVA): se guarda como parámetro "venta_meta_AAAA-MM".
export const claveMetaVenta = (mes: string) => `venta_meta_${mes.slice(0, 7)}`;
export type Parametros = Record<string, number>;
