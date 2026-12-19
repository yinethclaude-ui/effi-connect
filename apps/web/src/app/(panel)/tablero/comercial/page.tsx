import { exigirModulo } from "@/lib/supabase/server";
import { cambio, cuentasTablero, indicadoresPeriodo, num, type BloqueEffi, type Indicadores } from "@/lib/tableros";
import { hoyBogota } from "@/lib/filtros";
import { leerPeriodo, textosPeriodo } from "@/lib/periodo-tablero";
import type { Metas, Parametros } from "@/lib/metas";
import type { LogisticaExtra } from "@/components/logistica-extra";
import { VistaLogistica, leerVista, type InformeDuplicados } from "@/components/vista-logistica";
import { FiltroPeriodo } from "@/components/filtro-periodo";
import { dinero, entero, haceCuanto } from "@/lib/formato";
import { CabeceraTablero, Delta, Ranking, SinCuenta, Tarjeta } from "@/components/tableros";
import { Vacio } from "@/components/ui";
import { CiudadesDropshippers, DropshippersProductos, MenosVendidos, type DetalleComercial } from "@/components/comercial-detalle";
import type { FilaArticulo } from "@/lib/gerencia-calculos";
import type { DatosLogistica, Transp } from "@/components/listas-logistica";

// 📊 Tablero comercial: solo consulta. Ventas (facturas + remisiones) con los indicadores de Effi, más las remisiones por
// dropshipper y ciudad. Una cuenta a la vez.
type Comercial = { remisiones_cargadas: boolean; n: number; total: number; devoluciones: number; n_dropshipping: number; total_dropshipping: number; dropshippers: { nombre: string; remisiones: number; total: number }[]; ciudades: { nombre: string; remisiones: number; total: number }[]; guias?: { total: number; recaudo: number; estados: Record<string, number>; transportadoras: Transp[] } };

const lista = (b: BloqueEffi | undefined, g: string) => {
  const l = b?.graficos?.[g];
  return (l?.categorias ?? []).map((c, i) => ({ nombre: c, valor: num(l!.valores?.[i]) })).filter((f) => f.valor > 0);
};

export default async function TableroComercialPage({ searchParams }: PageProps<"/tablero/comercial">) {
  await exigirModulo("tablero_comercial");
  const sp = await searchParams;
  const { supabase, cuentas, cuenta } = await cuentasTablero("tablero_comercial", sp.c);
  const hoy = hoyBogota();
  const per = leerPeriodo(sp, hoy);
  const { desde, hasta } = per;
  const conPeriodo: Record<string, string> = per.id === "rango" ? { d: desde, h: hasta } : { p: per.id };
  const orden = sp.o === "desc" ? "desc" : "asc";
  const vista = leerVista(sp.v);
  const dd = typeof sp.dd === "string" && sp.dd ? sp.dd : undefined;
  const [{ ind }, { data: com }, { data: log }, { data: inf }, { data: met }, { data: lx }, { data: par }, { data: det }] = cuenta
    ? await Promise.all([
      indicadoresPeriodo(supabase, cuenta, per),
      supabase.rpc("tablero_comercial", { p_cuenta: cuenta, p_desde: desde, p_hasta: hasta }),
      supabase.rpc("tablero_logistica", { p_cuenta: cuenta, p_desde: desde, p_hasta: hasta, p_orden: orden }),
      vista === "informe" ? supabase.rpc("logistica_informe_duplicados", { p_cuenta: cuenta, p_desde: desde, p_hasta: hasta }) : Promise.resolve({ data: null }),
      supabase.rpc("tablero_metas_leer", { p_cuenta: cuenta }),
      supabase.rpc("tablero_logistica_extra", { p_cuenta: cuenta, p_desde: desde, p_hasta: hasta }),
      supabase.rpc("tablero_parametros_leer", { p_cuenta: cuenta }),
      supabase.rpc("comercial_detalle", { p_cuenta: cuenta, p_desde: desde, p_hasta: hasta }),
    ])
    : [{ ind: null }, { data: null }, { data: null }, { data: null }, { data: null }, { data: null }, { data: null }, { data: null }];
  const detalle = det as DetalleComercial | null;
  const menor = (ind as Indicadores | null)?.inventario as { menor_rotacion?: { total?: number; filas?: FilaArticulo[] } } | undefined;
  const l = log as DatosLogistica | null;
  const i = (ind ?? {}) as Indicadores;
  const c = com as Comercial | null;
  const v = i.ventas?.kpis ?? {}, va = i.ventas?.kpis_anterior ?? {};
  const $ = (x: number) => (cuenta ? dinero(x, cuenta) : String(x));

  return (
    <div className="space-y-4">
      <CabeceraTablero titulo="📊 Tablero comercial" ruta="/tablero/comercial" cuentas={cuentas} cuenta={cuenta}
        detalle={<>Ventas, remisiones, lo que más se vende y cómo van los despachos, solo consulta. Cifras de Effi actualizadas cada 30 min{i.ventas?._actualizado ? ` · última ${haceCuanto(i.ventas._actualizado)}` : ""}.</>}
        extra={<FiltroPeriodo ruta="/tablero/comercial" id={per.id} desde={desde} hasta={hasta} hoy={hoy} conservar={cuenta ? { c: cuenta } : {}} />} />
      {!cuenta ? <SinCuenta /> : !i.ventas ? (
        <div className="card p-10 text-center text-sm text-muted">Las cifras de ventas de Effi llegan en la próxima actualización (cada 30 minutos). Vuelve a abrir el tablero en un rato.</div>
      ) : (
        <>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Tarjeta titulo="Ventas · sin IVA" valor={$(num(v.subtotal))} nota={<Delta v={cambio(v.subtotal, va.subtotal)} />} />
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
            <Ranking titulo="Productos más vendidos" detalle="Por valor vendido, sin IVA" filas={lista(i.ventas, "articulos")} fmt={$} />
            {!c?.remisiones_cargadas && <Ranking titulo="Clientes que más compran" filas={lista(i.ventas, "clientes")} fmt={$} color="var(--green)" />}
            {!(c?.remisiones_cargadas && detalle) && <Ranking titulo="Ventas por ciudad" filas={lista(i.ventas, "ciudad")} fmt={$} color="var(--cyan)" />}
            <Ranking titulo="Remisiones por origen" detalle="Cantidad de remisiones según cómo se crearon" filas={lista(i.ventas, "remisiones_por_origen")} fmt={entero} color="var(--amber)" />
          </div>
          {c?.remisiones_cargadas && detalle && (
            <div className="grid gap-3 lg:grid-cols-2">
              <DropshippersProductos d={detalle} $={$} textoPeriodo={textosPeriodo(per).en} />
              <CiudadesDropshippers d={detalle} $={$} textoPeriodo={textosPeriodo(per).en} />
            </div>
          )}
          <MenosVendidos filas={menor?.menor_rotacion?.filas ?? []} total={menor?.menor_rotacion?.total} $={$} />
          {!lista(i.ventas, "articulos").length && <Vacio>Sin ventas en este periodo.</Vacio>}
        </>
      )}
      {cuenta && l && (
        <div id="despachos" className="space-y-3">
          <h2 className="font-display text-lg font-semibold mt-2">Despachos (solo consulta)</h2>
          <VistaLogistica d={l} informe={inf as InformeDuplicados | null} cuenta={cuenta} modo="consulta" ruta="/tablero/comercial"
            conservar={{ ...(cuenta ? { c: cuenta } : {}), ...conPeriodo }} vista={vista} orden={orden} rezago={1} quieta={5} dd={dd} textoPeriodo={textosPeriodo(per).en} metas={(met ?? {}) as Metas}
          extra={lx as LogisticaExtra | null} parametros={(par ?? {}) as Parametros} />
        </div>
      )}
    </div>
  );
}
