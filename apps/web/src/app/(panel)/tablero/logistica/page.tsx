import { exigirModulo } from "@/lib/supabase/server";
import { cuentasTablero } from "@/lib/tableros";
import { hoyBogota } from "@/lib/filtros";
import { periodoLogistica, textosPeriodo } from "@/lib/periodo-tablero";
import type { Metas, Parametros } from "@/lib/metas";
import type { LogisticaExtra } from "@/components/logistica-extra";
import { FiltroPeriodo } from "@/components/filtro-periodo";
import { CabeceraTablero, SinCuenta } from "@/components/tableros";
import type { DatosLogistica } from "@/components/listas-logistica";
import { VistaLogistica, leerVista, type InformeDuplicados } from "@/components/vista-logistica";
import { ConsultarGuias } from "@/components/consultar-guias";

// 🚦 Tablero de logística: lo que despachos tiene que revisar. Todo sale del estado ACTUAL en Effi (las guías se releen
// cada 15 min y las remisiones cada 3 h) y las guías anuladas nunca cuentan. Las acciones (relaciones de despacho,
// anular remisiones) se hacen en Effi; aquí se ve qué toca hacer. Solo aquí se descargan los Excel y se deciden los
// posibles duplicados; gerencia y comercial ven lo mismo en modo consulta.
export default async function TableroLogisticaPage({ searchParams }: PageProps<"/tablero/logistica">) {
  await exigirModulo("tablero_logistica");
  const sp = await searchParams;
  const { supabase, cuentas, cuenta } = await cuentasTablero("tablero_logistica", sp.c);
  const rezago = Math.max(1, Math.min(15, Number(sp.r) || 1));
  const quieta = Math.max(2, Math.min(30, Number(sp.q) || 5));
  const hoy = hoyBogota();
  const per = periodoLogistica(sp, hoy);
  const orden = sp.o === "desc" ? "desc" : "asc";
  const vista = leerVista(sp.v);
  const dd = typeof sp.dd === "string" && sp.dd ? sp.dd : undefined;
  const [{ data, error }, { data: inf }, { data: met }, { data: lx }, { data: par }] = cuenta
    ? await Promise.all([
      supabase.rpc("tablero_logistica", { p_cuenta: cuenta, p_dias_rezago: rezago, p_dias_quieta: quieta, p_desde: per.desde, p_hasta: per.hasta, p_orden: orden }),
      vista === "informe" ? supabase.rpc("logistica_informe_duplicados", { p_cuenta: cuenta, p_desde: per.desde, p_hasta: per.hasta }) : Promise.resolve({ data: null }),
      supabase.rpc("tablero_metas_leer", { p_cuenta: cuenta }),
      supabase.rpc("tablero_logistica_extra", { p_cuenta: cuenta, p_desde: per.desde, p_hasta: per.hasta }),
      supabase.rpc("tablero_parametros_leer", { p_cuenta: cuenta }),
    ])
    : [{ data: null, error: null }, { data: null }, { data: null }, { data: null }, { data: null }];
  const d = data as DatosLogistica | null;
  const base = { ...(cuenta ? { c: cuenta } : {}), r: String(rezago), q: String(quieta) };
  const conPeriodo: Record<string, string> = per.id === "rango" ? { d: per.desde!, h: per.hasta! } : { p: per.id };

  return (
    <div className="space-y-4">
      <CabeceraTablero titulo="🚦 Tablero de logística" ruta="/tablero/logistica" cuentas={cuentas} cuenta={cuenta}
        detalle={`Estado actual en Effi. Las guías anuladas no cuentan. Rezagada = generada hace más de ${rezago} día(s) y sin relación de despacho; sin movimiento = más de ${quieta} días sin cambio de estado.`}
        extra={<FiltroPeriodo ruta="/tablero/logistica" id={per.id} desde={per.desde} hasta={per.hasta} hoy={hoy} conservar={{ ...base, o: orden, v: vista }} />} />
      {!cuenta ? <SinCuenta /> : error || !d ? (
        <div className="card p-6 text-sm text-red">No se pudo cargar el tablero{error ? `: ${error.message}` : ""}.</div>
      ) : (
        <>
        <ConsultarGuias cuenta={cuenta} />
        <VistaLogistica d={d} informe={inf as InformeDuplicados | null} cuenta={cuenta} modo="logistica" ruta="/tablero/logistica"
          conservar={{ ...base, ...conPeriodo }} vista={vista} orden={orden} rezago={rezago} quieta={quieta} dd={dd} textoPeriodo={textosPeriodo(per).en} metas={(met ?? {}) as Metas}
          extra={lx as LogisticaExtra | null} parametros={(par ?? {}) as Parametros} />
        </>
      )}
    </div>
  );
}
