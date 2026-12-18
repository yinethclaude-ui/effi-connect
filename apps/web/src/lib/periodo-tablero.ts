import { sumarDias } from "./filtros";

// Periodo de los tres tableros (gerencia, logística y comercial), con el mismo filtro y por defecto "esta semana"
// (lunes a hoy). Los indicadores de Effi de hoy, ayer, 7 días, mes y mes anterior ya vienen calculados cada 30 min;
// "esta semana" y "rango" (cualquier otro par de fechas, ?d=…&h=…) se piden a Effi en el momento.
export const PERIODOS = [
  { id: "hoy", label: "Hoy" }, { id: "ayer", label: "Ayer" }, { id: "semana", label: "Esta semana" }, { id: "7d", label: "Últimos 7 días" },
  { id: "mes", label: "Este mes" }, { id: "mes_ant", label: "Mes anterior" },
] as const;
export const PRECALCULADOS: readonly string[] = ["hoy", "ayer", "7d", "mes", "mes_ant"];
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
  if (p === "semana") return [lunesDe(hoy), hoy];
  if (p === "mes_ant") { const fin = sumarDias(mes, -1); return [`${fin.slice(0, 8)}01`, fin]; }
  return [mes, hoy];
}

export function textoRango(desde: string, hasta: string) {
  if (desde === hasta) return corta(desde);
  const anio = desde.slice(0, 4) !== hasta.slice(0, 4) ? ` ${desde.slice(0, 4)}` : "";
  return `${corta(desde)}${anio} al ${corta(hasta)}${anio ? ` ${hasta.slice(0, 4)}` : ""}`;
}

// ?p=7d → periodo fijo. ?d=&h= → si coincide con un periodo fijo se usa ese (ya calculado); si no, "rango".
// Fechas futuras se recortan a hoy, y un rango al revés se voltea. Sin nada: esta semana.
export function leerPeriodo(sp: { p?: unknown; d?: unknown; h?: unknown }, hoy: string): Periodo {
  if (esFecha(sp.d) || esFecha(sp.h)) {
    let d = esFecha(sp.d) ? sp.d : (sp.h as string), h = esFecha(sp.h) ? sp.h : (sp.d as string);
    if (d > h) [d, h] = [h, d];
    if (h > hoy) h = hoy;
    if (d > h) d = h;
    const fijo = PERIODOS.find((x) => { const [a, b] = fechasPeriodo(x.id, hoy); return a === d && b === h; });
    return fijo ? { id: fijo.id, desde: d, hasta: h, label: fijo.label } : { id: "rango", desde: d, hasta: h, label: textoRango(d, h) };
  }
  const fijo = PERIODOS.find((x) => x.id === sp.p) ?? PERIODOS[2];
  const [desde, hasta] = fechasPeriodo(fijo.id, hoy);
  return { id: fijo.id, desde, hasta, label: fijo.label };
}

// Textos del periodo para frases: "Ventas de la semana", "guías creadas esta semana".
const TEXTOS: Record<string, [string, string]> = {
  hoy: ["hoy", "de hoy"], ayer: ["ayer", "de ayer"], semana: ["esta semana", "de la semana"], "7d": ["los últimos 7 días", "de 7 días"],
  mes: ["este mes", "del mes"], mes_ant: ["el mes anterior", "del mes anterior"], todo: ["los últimos 150 días", "de 150 días"],
};
export function textosPeriodo(p: { id: string; desde: string | null; hasta: string | null }): { en: string; del: string } {
  const t = TEXTOS[p.id];
  if (t) return { en: t[0], del: t[1] };
  const r = p.desde && p.hasta ? textoRango(p.desde, p.hasta) : "";
  return { en: `del ${r}`, del: "del periodo" };
}

export const lunesDe = (iso: string) => sumarDias(iso, -((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7));

// Logística usa el mismo periodo; además acepta ?p=todo (sin filtro de fechas: guías de 150 días y todas las
// remisiones), que es a donde llevan los enlaces de gerencia.
export type PeriodoLogistica = { id: Periodo["id"] | "todo"; desde: string | null; hasta: string | null; label: string };
export function periodoLogistica(sp: { p?: unknown; d?: unknown; h?: unknown }, hoy: string): PeriodoLogistica {
  if (sp.p === "todo" && !esFecha(sp.d) && !esFecha(sp.h)) return { id: "todo", desde: null, hasta: null, label: "Todo" };
  return leerPeriodo(sp, hoy);
}
