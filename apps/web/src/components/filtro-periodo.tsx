import Link from "next/link";
import { PERIODOS } from "@/lib/periodo-tablero";

// Filtro de fechas común a los tableros de gerencia, logística y comercial: atajos + rango personalizado.
// "conservar" son los demás parámetros de la página (cuenta, lista abierta, orden…) que no se pierden al cambiar.
export function FiltroPeriodo({ ruta, id, desde, hasta, hoy, conservar = {} }: {
  ruta: string; id: string; desde: string | null; hasta: string | null; hoy: string; conservar?: Record<string, string>;
}) {
  const qs = (p: string) => `${ruta}?${new URLSearchParams({ ...conservar, p })}`;
  return (
    <div className="ml-auto flex flex-wrap items-center gap-2">
      <div className="inline-flex flex-wrap rounded-xl border border-line bg-tint/[0.02] p-0.5 text-xs">
        {PERIODOS.map((p) => (
          <Link key={p.id} href={qs(p.id)} aria-current={p.id === id ? "page" : undefined}
            className={`rounded-lg px-3 py-1 font-semibold transition-colors ${p.id === id ? "bg-blue/25 text-text" : "text-muted hover:text-text"}`}>{p.label}</Link>
        ))}
      </div>
      <form method="get" action={ruta} className={`inline-flex flex-wrap items-center gap-1.5 rounded-xl border p-0.5 pl-2 text-xs ${id === "rango" ? "border-blue/50 bg-blue/10" : "border-line"}`}>
        {Object.entries(conservar).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <span className="text-muted">Personalizado</span>
        <input type="date" name="d" required defaultValue={desde ?? ""} max={hoy} aria-label="Desde" className="rounded-lg border border-line bg-transparent px-1.5 py-1 text-text" />
        <span className="text-muted">a</span>
        <input type="date" name="h" required defaultValue={hasta ?? ""} max={hoy} aria-label="Hasta" className="rounded-lg border border-line bg-transparent px-1.5 py-1 text-text" />
        <button className="rounded-lg bg-blue/25 px-3 py-1 font-semibold text-text hover:bg-blue/35">Ver</button>
      </form>
    </div>
  );
}
