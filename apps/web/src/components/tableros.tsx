import Link from "next/link";
import type { ReactNode } from "react";
import { infoCuenta } from "@/lib/paises";
import { Panel } from "./ui";

// Piezas comunes de los tableros por rol.

export function CabeceraTablero({ titulo, detalle, ruta, cuentas, cuenta, extra }: {
  titulo: string; detalle: ReactNode; ruta: string; cuentas: string[]; cuenta: string | null; extra?: ReactNode;
}) {
  const chip = (on: boolean) => `rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${on ? "border-blue/50 bg-blue/15 text-text" : "border-line text-muted hover:text-text"}`;
  return (
    <div className="pt-8 space-y-3">
      <div>
        <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight">{titulo}</h1>
        <p className="text-sm text-muted mt-1.5">{detalle}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {cuentas.length > 1 && cuentas.map((c) => (
          <Link key={c} href={`${ruta}?c=${c}`} className={chip(c === cuenta)}>{infoCuenta(c).bandera} {infoCuenta(c).nombre}</Link>
        ))}
        {extra}
      </div>
    </div>
  );
}

export function SinCuenta() {
  return <div className="card p-10 text-center text-sm text-muted">No tienes cuentas asignadas para este tablero. Pídele al administrador que te las asigne en Usuarios y permisos.</div>;
}

// Tarjeta con semáforo: verde = al día, naranja = revisar, rojo = atender ya.
export type Luz = "verde" | "naranja" | "rojo" | "gris";
const COLOR: Record<Luz, string> = { verde: "var(--green)", naranja: "var(--amber)", rojo: "var(--red)", gris: "var(--muted)" };
// info: la definición (fórmula, fuente en Effi y hora del dato), detrás de un (i) que se abre con un toque (sirve en celular).
// meta: "Meta: 88 % o más" bajo el valor. sinDatos: la fuente no tiene registros en el periodo (en vez de mostrar $0).
export function Tarjeta({ titulo, valor, luz = "gris", nota, href, info, meta, sinDatos }: {
  titulo: string; valor: ReactNode; luz?: Luz; nota?: ReactNode; href?: string; info?: ReactNode; meta?: ReactNode; sinDatos?: boolean;
}) {
  const l = sinDatos ? "gris" : luz;
  const cuerpo = (
    <div className="card p-4 h-full border-l-4 relative" style={{ borderLeftColor: COLOR[l] }}>
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-widest font-mono text-muted">
        <span className="inline-block size-2 rounded-full" style={{ background: COLOR[l] }} aria-hidden />
        <span className="flex-1 min-w-0">{titulo}</span>
        {info && (
          <details className="group/i normal-case tracking-normal font-sans">
            <summary className="list-none cursor-pointer select-none rounded-full border border-line size-4 grid place-items-center text-[10px] leading-none hover:text-text" aria-label="Cómo se calcula">i</summary>
            <div className="absolute z-20 left-2 right-2 top-9 rounded-lg border border-line bg-bg p-2.5 text-xs text-text shadow-lg">{info}</div>
          </details>
        )}
      </div>
      <div className={`num font-semibold mt-1.5 leading-none ${sinDatos ? "text-base text-muted" : "text-2xl"}`}>{sinDatos ? "Sin datos cargados" : valor}</div>
      {meta && !sinDatos && <div className="text-[11px] text-muted mt-1.5">{meta}</div>}
      {nota && <div className="text-xs text-muted mt-2">{nota}</div>}
    </div>
  );
  return href ? <a href={href} className="block hover:opacity-90">{cuerpo}</a> : cuerpo;
}

export function Ranking({ titulo, detalle, filas, fmt, color = "var(--blue)" }: {
  titulo: string; detalle?: string; filas: { nombre: string; valor: number; nota?: string }[]; fmt: (v: number) => string; color?: string;
}) {
  const tope = Math.max(1, ...filas.map((f) => f.valor));
  return (
    <Panel titulo={titulo} detalle={detalle}>
      {filas.length ? (
        <div className="space-y-2">
          {filas.map((f, i) => (
            <div key={i} className="text-xs">
              <div className="flex justify-between gap-3">
                <span className="truncate" title={f.nombre}>{f.nombre}{f.nota ? <span className="text-muted"> · {f.nota}</span> : null}</span>
                <span className="num shrink-0 font-semibold">{fmt(f.valor)}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-tint/5 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${(f.valor / tope) * 100}%`, background: color }} /></div>
            </div>
          ))}
        </div>
      ) : <p className="text-sm text-muted">Sin datos en este periodo.</p>}
    </Panel>
  );
}

// Flecha de cambio frente al periodo anterior (fracción: 0,12 = +12 %).
export function Delta({ v, inverso = false, vs = "vs. periodo anterior" }: { v: number | null; inverso?: boolean; vs?: string }) {
  if (v == null || !Number.isFinite(v)) return null;
  const bueno = inverso ? v <= 0 : v >= 0;
  return <span className={bueno ? "text-green" : "text-red"}>{v >= 0 ? "▲" : "▼"} {Math.abs(v * 100).toFixed(0)} % {vs}</span>;
}
