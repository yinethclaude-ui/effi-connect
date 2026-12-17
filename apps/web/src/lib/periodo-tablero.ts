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
