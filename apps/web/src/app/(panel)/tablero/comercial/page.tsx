import Link from "next/link";
import { exigirModulo } from "@/lib/supabase/server";
import { cambio, cuentasTablero, num, type BloqueEffi, type Indicadores } from "@/lib/tableros";
import { hoyBogota, sumarDias } from "@/lib/filtros";
import { dinero, entero, haceCuanto } from "@/lib/formato";
import { CabeceraTablero, Delta, Ranking, SinCuenta, Tarjeta } from "@/components/tableros";
import { Vacio } from "@/components/ui";

// 📊 Tablero comercial: solo consulta. Ventas (facturas + remisiones) con los indicadores de Effi, más las remisiones por
// dropshipper y ciudad. Una cuenta a la vez.
const PERIODOS = [
  { id: "hoy", label: "Hoy" }, { id: "ayer", label: "Ayer" }, { id: "7d", label: "Últimos 7 días" },
  { id: "mes", label: "Este mes" }, { id: "mes_ant", label: "Mes anterior" },
] as const;
type Comercial = { remisiones_cargadas: boolean; n: number; total: number; devoluciones: number; n_dropshipping: number; total_dropshipping: number; dropshippers: { nombre: string; remisiones: number; total: number }[]; ciudades: { nombre: string; remisiones: number; total: number }[] };

function rango(p: string, hoy: string): [string, string] {
  const mes = `${hoy.slice(0, 8)}01`;
  if (p === "hoy") return [hoy, hoy];
  if (p === "ayer") return [sumarDias(hoy, -1), sumarDias(hoy, -1)];
  if (p === "7d") return [sumarDias(hoy, -6), hoy];
  if (p === "mes_ant") { const fin = sumarDias(mes, -1); return [`${fin.slice(0, 8)}01`, fin]; }
  return [mes, hoy];
}
const lista = (b: BloqueEffi | undefined, g: string) => {
  const l = b?.graficos?.[g];
  return (l?.categorias ?? []).map((c, i) => ({ nombre: c, valor: num(l!.valores?.[i]) })).filter((f) => f.valor > 0);
};

export default async function TableroComercialPage({ searchParams }: PageProps<"/tablero/comercial">) {
  await exigirModulo("tablero_comercial");
  const sp = await searchParams;
  const { supabase, cuentas, cuenta } = await cuentasTablero("tablero_comercial", sp.c);
  const periodo = PERIODOS.find((p) => p.id === sp.p)?.id ?? "mes";
  const [desde, hasta] = rango(periodo, hoyBogota());
  const [{ data: ind }, { data: com }] = cuenta
    ? await Promise.all([
      supabase.rpc("tablero_indicadores", { p_cuenta: cuenta, p_periodo: periodo }),
      supabase.rpc("tablero_comercial", { p_cuenta: cuenta, p_desde: desde, p_hasta: hasta }),
    ])
    : [{ data: null }, { data: null }];
  const i = (ind ?? {}) as Indicadores;
  const c = com as Comercial | null;
  const v = i.ventas?.kpis ?? {}, va = i.ventas?.kpis_anterior ?? {};
  const $ = (x: number) => (cuenta ? dinero(x, cuenta) : String(x));
  const href = (p: string) => `/tablero/comercial?${new URLSearchParams({ ...(cuenta ? { c: cuenta } : {}), p })}`;

  return (
    <div className="space-y-4">
      <CabeceraTablero titulo="📊 Tablero comercial" ruta="/tablero/comercial" cuentas={cuentas} cuenta={cuenta}
        detalle={<>Ventas, remisiones y lo que más se vende, solo consulta. Cifras de Effi actualizadas cada 30 min{i.ventas?._actualizado ? ` · última ${haceCuanto(i.ventas._actualizado)}` : ""}.</>}
        extra={
          <div className="ml-auto inline-flex rounded-xl border border-line bg-tint/[0.02] p-0.5 text-xs">
            {PERIODOS.map((p) => (
              <Link key={p.id} href={href(p.id)} className={`rounded-lg px-3 py-1 font-semibold transition-colors ${p.id === periodo ? "bg-blue/25 text-text" : "text-muted hover:text-text"}`}>{p.label}</Link>
            ))}
          </div>
        } />
      {!cuenta ? <SinCuenta /> : !i.ventas ? (
        <div className="card p-10 text-center text-sm text-muted">Las cifras de ventas de Effi llegan en la próxima actualización (cada 30 minutos). Vuelve a abrir el tablero en un rato.</div>
      ) : (
        <>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Tarjeta titulo="Ventas" valor={$(num(v.ventas))} nota={<Delta v={cambio(v.ventas, va.ventas)} />} />
            <Tarjeta titulo="Documentos de venta" valor={entero(v.documentos)} nota={<Delta v={cambio(v.documentos, va.documentos)} />} />
            <Tarjeta titulo="Devoluciones" valor={$(num(v.devoluciones))} nota={<Delta v={cambio(v.devoluciones, va.devoluciones)} inverso />} />
            <Tarjeta titulo="Descuentos" valor={$(num(v.descuentos))} nota={<Delta v={cambio(v.descuentos, va.descuentos)} inverso />} />
          </div>
          {c?.remisiones_cargadas && (
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-3">
              <Tarjeta titulo="Remisiones" valor={entero(c.n)} nota={$(c.total)} />
              <Tarjeta titulo="Por dropshipping" valor={entero(c.n_dropshipping)} nota={$(c.total_dropshipping)} />
              <Tarjeta titulo="Venta directa" valor={entero(c.n - c.n_dropshipping)} nota={$(c.total - c.total_dropshipping)} />
            </div>
          )}
          <div className="grid gap-3 lg:grid-cols-2">
            <Ranking titulo="Productos más vendidos" detalle="Por valor vendido" filas={lista(i.ventas, "articulos")} fmt={$} />
            {c?.remisiones_cargadas
              ? <Ranking titulo="Dropshippers que más venden" detalle="Total de sus remisiones en el periodo" filas={c.dropshippers.map((d) => ({ nombre: d.nombre, valor: num(d.total), nota: `${entero(d.remisiones)} rem.` }))} fmt={$} color="var(--green)" />
              : <Ranking titulo="Clientes que más compran" filas={lista(i.ventas, "clientes")} fmt={$} color="var(--green)" />}
            <Ranking titulo="Ventas por ciudad" filas={lista(i.ventas, "ciudad")} fmt={$} color="var(--cyan)" />
            <Ranking titulo="Remisiones por origen" detalle="Cantidad de remisiones según cómo se crearon" filas={lista(i.ventas, "remisiones_por_origen")} fmt={entero} color="var(--amber)" />
          </div>
          {!lista(i.ventas, "articulos").length && <Vacio>Sin ventas en este periodo.</Vacio>}
        </>
      )}
    </div>
  );
}
