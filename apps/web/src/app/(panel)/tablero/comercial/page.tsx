import Link from "next/link";
import { exigirModulo } from "@/lib/supabase/server";
import { cambio, cuentasTablero, num, type BloqueEffi, type Indicadores } from "@/lib/tableros";
import { hoyBogota, sumarDias } from "@/lib/filtros";
import { dinero, entero, haceCuanto, pct } from "@/lib/formato";
import { CabeceraTablero, Delta, Ranking, SinCuenta, Tarjeta } from "@/components/tableros";
import { Chip, Panel, TablaScroll, Vacio } from "@/components/ui";
import { ESTADOS, ListaGuias, Sueltas, type DatosLogistica, type Transp } from "@/components/listas-logistica";
import { semaforoEfectividad } from "@/lib/paises";

// 📊 Tablero comercial: solo consulta. Ventas (facturas + remisiones) con los indicadores de Effi, más las remisiones por
// dropshipper y ciudad. Una cuenta a la vez.
const PERIODOS = [
  { id: "hoy", label: "Hoy" }, { id: "ayer", label: "Ayer" }, { id: "7d", label: "Últimos 7 días" },
  { id: "mes", label: "Este mes" }, { id: "mes_ant", label: "Mes anterior" },
] as const;
type Comercial = { remisiones_cargadas: boolean; n: number; total: number; devoluciones: number; n_dropshipping: number; total_dropshipping: number; dropshippers: { nombre: string; remisiones: number; total: number }[]; ciudades: { nombre: string; remisiones: number; total: number }[]; guias?: { total: number; recaudo: number; estados: Record<string, number>; transportadoras: Transp[] } };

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
  const [{ data: ind }, { data: com }, { data: log }] = cuenta
    ? await Promise.all([
      supabase.rpc("tablero_indicadores", { p_cuenta: cuenta, p_periodo: periodo }),
      supabase.rpc("tablero_comercial", { p_cuenta: cuenta, p_desde: desde, p_hasta: hasta }),
      supabase.rpc("tablero_logistica", { p_cuenta: cuenta }),
    ])
    : [{ data: null }, { data: null }, { data: null }];
  const l = log as DatosLogistica | null;
  const vista = sp.v === "sueltas" ? "sueltas" : "rezagadas";
  const hrefV = (v: string) => `/tablero/comercial?${new URLSearchParams({ ...(cuenta ? { c: cuenta } : {}), p: periodo, v })}#despachos`;
  const i = (ind ?? {}) as Indicadores;
  const c = com as Comercial | null;
  const v = i.ventas?.kpis ?? {}, va = i.ventas?.kpis_anterior ?? {};
  const $ = (x: number) => (cuenta ? dinero(x, cuenta) : String(x));
  const href = (p: string) => `/tablero/comercial?${new URLSearchParams({ ...(cuenta ? { c: cuenta } : {}), p })}`;

  return (
    <div className="space-y-4">
      <CabeceraTablero titulo="📊 Tablero comercial" ruta="/tablero/comercial" cuentas={cuentas} cuenta={cuenta}
        detalle={<>Ventas, remisiones, lo que más se vende y cómo van los despachos, solo consulta. Cifras de Effi actualizadas cada 30 min{i.ventas?._actualizado ? ` · última ${haceCuanto(i.ventas._actualizado)}` : ""}.</>}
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
      {cuenta && (c?.guias || l) && (
        <div id="despachos" className="space-y-3">
          <h2 className="font-display text-lg font-semibold mt-2">Despachos (solo consulta)</h2>
          {c?.guias && (
            <Panel titulo="Guías despachadas en el periodo" detalle={`${entero(c.guias.total)} guías creadas · recaudo ${$(num(c.guias.recaudo))} · con su estado actual`}>
              <div className="grid gap-2 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 mb-4">
                {ESTADOS.map((e) => (
                  <div key={e.id} className="rounded-xl border border-line p-3">
                    <div className="text-[11px] text-muted">{e.label}</div>
                    <div className="num text-xl font-semibold">{entero(c.guias!.estados[e.id] ?? 0)}</div>
                  </div>
                ))}
              </div>
              {c.guias.transportadoras.length ? (
                <TablaScroll>
                  <thead><tr><th className="text-left">Transportadora</th><th className="text-right">Guías</th><th className="text-right">Entregadas</th><th className="text-right">Devueltas</th><th className="text-right">Abiertas</th><th className="text-right">Efectividad</th></tr></thead>
                  <tbody>
                    {c.guias.transportadoras.map((t) => (
                      <tr key={t.transportadora}>
                        <td>{t.transportadora}</td><td className="text-right num">{entero(t.guias)}</td><td className="text-right num">{entero(t.entregadas)}</td>
                        <td className="text-right num">{entero(t.devoluciones)}</td><td className="text-right num">{entero(t.abiertas)}</td>
                        <td className="text-right"><Chip s={semaforoEfectividad(t.efectividad)}>{pct(t.efectividad)}</Chip></td>
                      </tr>
                    ))}
                  </tbody>
                </TablaScroll>
              ) : <Vacio>Sin guías en este periodo.</Vacio>}
            </Panel>
          )}
          {l && (
            <section className="card p-4 sm:p-5 min-w-0">
              <nav className="flex gap-2 overflow-x-auto mb-4" aria-label="Listas">
                {[{ id: "rezagadas", label: `Guías rezagadas (${entero(l.n_rezagadas)})` }, { id: "sueltas", label: `Remisiones para anular (${l.remisiones_cargadas ? entero(l.n_sueltas) : "—"})` }].map((x) => (
                  <a key={x.id} href={hrefV(x.id)} aria-current={x.id === vista ? "page" : undefined}
                    className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm ${x.id === vista ? "border-blue bg-blue/15 text-text font-medium" : "border-tint/10 text-muted hover:text-text"}`}>{x.label}</a>
                ))}
              </nav>
              {vista === "rezagadas"
                ? <ListaGuias filas={l.rezagadas} total={l.n_rezagadas} vacio="No hay guías rezagadas." cols="rezagada" />
                : l.remisiones_cargadas ? <Sueltas filas={l.sueltas} total={l.n_sueltas} cuenta={cuenta} />
                : <Vacio>Las remisiones de venta se están cargando desde Effi.</Vacio>}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
