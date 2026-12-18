import { sumarDias } from "./filtros";

// Periodo de los tableros comercial y de gerencia. Los fijos ya vienen calculados de Effi cada 30 min; "rango" es
// cualquier otro par de fechas (?d=…&h=…) y se pide a Effi en el momento.
export const PERIODOS = [
  { id: "hoy", label: "Hoy" }, { id: "ayer", label: "Ayer" }, { id: "7d", label: "Últimos 7 días" },
  { id: "mes", label: "Este mes" }, { id: "mes_ant", label: "Mes anterior" },
] as const;
export type PeriodoFijo = (typeof PERIODOS)[number]["id"];
export type Periodo = { id: PeriodoFijo | "rango"; desde: string; hasta: string; label: string };

const esFecha = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const corta = (iso: string) => `${Number(iso.slice(8, 10))} ${MESES[Number(iso.slice(5, 7)) - 1]}`;

export function fechasPeriodo(p: PeriodoFijo, hoy: string): [string, string] {
  const mes = `${hoy.slice(0, 8)}01`;
  if (p === "hoy") return [hoy, hoy];
  if (p === "ayer") return [sumarDias(hoy, -1), sumarDias(hoy, -1)];
  if (p === "7d") return [sumarDias(hoy, -6), hoy];
  if (p === "mes_ant") { const fin = sumarDias(mes, -1); return [`${fin.slice(0, 8)}01`, fin]; }
  return [mes, hoy];
}

export function textoRango(desde: string, hasta: string) {
  if (desde === hasta) return corta(desde);
  const anio = desde.slice(0, 4) !== hasta.slice(0, 4) ? ` ${desde.slice(0, 4)}` : "";
  return `${corta(desde)}${anio} al ${corta(hasta)}${anio ? ` ${hasta.slice(0, 4)}` : ""}`;
}

// ?p=7d → periodo fijo. ?d=&h= → si coincide con un periodo fijo se usa ese (ya calculado); si no, "rango".
// Fechas futuras se recortan a hoy, y un rango al revés se voltea. Sin nada: este mes.
export function leerPeriodo(sp: { p?: unknown; d?: unknown; h?: unknown }, hoy: string): Periodo {
  if (esFecha(sp.d) || esFecha(sp.h)) {
    let d = esFecha(sp.d) ? sp.d : (sp.h as string), h = esFecha(sp.h) ? sp.h : (sp.d as string);
    if (d > h) [d, h] = [h, d];
    if (h > hoy) h = hoy;
    if (d > h) d = h;
    const fijo = PERIODOS.find((x) => { const [a, b] = fechasPeriodo(x.id, hoy); return a === d && b === h; });
    return fijo ? { id: fijo.id, desde: d, hasta: h, label: fijo.label } : { id: "rango", desde: d, hasta: h, label: textoRango(d, h) };
  }
  const fijo = PERIODOS.find((x) => x.id === sp.p) ?? PERIODOS[3];
  const [desde, hasta] = fechasPeriodo(fijo.id, hoy);
  return { id: fijo.id, desde, hasta, label: fijo.label };
}

// Tablero de logística: por defecto "esta semana" (lunes a hoy; el lunes solo muestra el lunes). ?d=&h= = fechas a
// elección (el formulario de las listas). "todo" = sin filtro de fechas.
export const PERIODOS_LOGISTICA = [
  { id: "hoy", label: "Hoy", texto: "hoy" }, { id: "ayer", label: "Ayer", texto: "ayer" },
  { id: "semana", label: "Esta semana", texto: "esta semana" }, { id: "semana_ant", label: "Semana pasada", texto: "la semana pasada" },
  { id: "mes", label: "Este mes", texto: "este mes" }, { id: "todo", label: "Todo", texto: "los últimos 150 días" },
] as const;
export type PeriodoLogistica = { id: (typeof PERIODOS_LOGISTICA)[number]["id"] | "rango"; desde: string | null; hasta: string | null; label: string; texto: string };

export const lunesDe = (iso: string) => sumarDias(iso, -((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7));

export function periodoLogistica(sp: { p?: unknown; d?: unknown; h?: unknown }, hoy: string): PeriodoLogistica {
  if (esFecha(sp.d) || esFecha(sp.h)) {
    const d = esFecha(sp.d) ? sp.d : null, h = esFecha(sp.h) ? sp.h : null;
    const label = d && h ? textoRango(d, h) : d ? `Desde ${textoRango(d, d)}` : `Hasta ${textoRango(h!, h!)}`;
    return { id: "rango", desde: d, hasta: h, label, texto: d && h ? `del ${label}` : label.toLowerCase() };
  }
  const p = PERIODOS_LOGISTICA.find((x) => x.id === sp.p) ?? PERIODOS_LOGISTICA[2];
  const lunes = lunesDe(hoy);
  const [desde, hasta]: [string | null, string | null] =
    p.id === "hoy" ? [hoy, hoy] : p.id === "ayer" ? [sumarDias(hoy, -1), sumarDias(hoy, -1)]
    : p.id === "semana" ? [lunes, hoy] : p.id === "semana_ant" ? [sumarDias(lunes, -7), sumarDias(lunes, -1)]
    : p.id === "mes" ? [`${hoy.slice(0, 8)}01`, hoy] : [null, null];
  return { id: p.id, desde, hasta, label: p.label, texto: p.texto };
}
