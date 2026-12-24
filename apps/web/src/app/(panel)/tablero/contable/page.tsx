import { exigirModulo } from "@/lib/supabase/server";
import { cuentasTablero } from "@/lib/tableros";
import { hoyBogota } from "@/lib/filtros";
import { leerPeriodo } from "@/lib/periodo-tablero";
import { FiltroPeriodo } from "@/components/filtro-periodo";
import { dinero, entero } from "@/lib/formato";
import { CabeceraTablero, SinCuenta, Tarjeta } from "@/components/tableros";
import { ClaveIA, ConfigSinCuenta, EstadoContable, RegistroContable } from "@/components/registro-contable";
import { guardarClaveIA } from "./acciones";

// 🧾 Tablero administrativo y contable: registrar pagos con una foto (la IA propone, la persona confirma y se crea el
// documento en Effi con el soporte adjunto) y ver qué documentos de Effi siguen sin asiento contable.
type Registro = {
  id: number; creado_en: string; creado_por: string | null; tipo: string; estado: "creado" | "error"; fecha: string;
  tercero: string | null; concepto: string; valor: number; documento: string | null; adjunto: boolean; error: string | null;
  ia_valor: number | null; ia_tipo: string | null;
};
type Datos = {
  ia: boolean; creados: number; errores: number; sin_adjunto: number;
  por_tipo: Record<string, { n: number; total: number }>; registros: Registro[];
};
const NOMBRE: Record<string, string> = { gasto: "Gastos y pagos", ingreso: "Dinero recibido", anticipo_nomina: "Anticipos de nómina", transferencia: "Transferencias" };
const CORTO: Record<string, string> = { gasto: "Egreso", ingreso: "Ingreso", anticipo_nomina: "Anticipo", transferencia: "Transferencia" };

export default async function TableroContablePage({ searchParams }: PageProps<"/tablero/contable">) {
  const u = await exigirModulo("tablero_contable");
  const sp = await searchParams;
  const { supabase, cuentas, cuenta } = await cuentasTablero("tablero_contable", sp.c);
  const hoy = hoyBogota();
  const per = leerPeriodo(sp, hoy, "mes");
  const { desde, hasta } = per;
  const { data } = cuenta ? await supabase.rpc("contable_leer", { p_cuenta: cuenta, p_desde: desde, p_hasta: hasta }) : { data: null };
  const d = data as Datos | null;
  const $ = (x: number) => (cuenta ? dinero(x, cuenta) : String(x));
  const tipo = (t: string) => d?.por_tipo?.[t] ?? { n: 0, total: 0 };

  return (
    <div className="space-y-4">
      <CabeceraTablero titulo="🧾 Administrativo y contable" ruta="/tablero/contable" cuentas={cuentas} cuenta={cuenta}
        detalle={<>Sube la foto del soporte y Effi Connect crea el documento en Effi (egreso, ingreso, anticipo de nómina o transferencia) con la foto adjunta. El asiento contable lo genera Effi a partir del documento.</>}
        extra={<FiltroPeriodo ruta="/tablero/contable" id={per.id} desde={desde} hasta={hasta} hoy={hoy} conservar={cuenta ? { c: cuenta } : {}} />} />
      {!cuenta || !d ? <SinCuenta /> : (
        <>
          {u.rol === "owner" && <ClaveIA cuenta={cuenta} configurada={d.ia} accion={guardarClaveIA} />}
          <RegistroContable cuenta={cuenta} hoy={hoy} usuario={u.nombre ?? u.email} />

          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            {(["gasto", "ingreso", "anticipo_nomina", "transferencia"] as const).map((t) => (
              <Tarjeta key={t} titulo={NOMBRE[t]!} valor={$(tipo(t).total)} nota={`${entero(tipo(t).n)} registrados desde aquí`} />
            ))}
          </div>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-3">
            <Tarjeta titulo="Registros creados en Effi" valor={entero(d.creados)} luz={d.creados ? "verde" : "gris"} />
            <Tarjeta titulo="Intentos con error" valor={entero(d.errores)} luz={d.errores ? "rojo" : "verde"} nota="Effi no los aceptó: revisa el motivo abajo y vuelve a intentarlo" />
            <Tarjeta titulo="Sin foto adjunta" valor={entero(d.sin_adjunto)} luz={d.sin_adjunto ? "naranja" : "verde"} nota="Documentos creados sin soporte" />
          </div>

          <EstadoContable cuenta={cuenta} desde={desde} hasta={hasta} />
          <ConfigSinCuenta cuenta={cuenta} />

          <div className="card overflow-x-auto">
            <div className="p-4 font-semibold">Registros del periodo</div>
            {d.registros.length === 0 ? <div className="px-4 pb-6 text-sm text-muted">Todavía no hay registros en este periodo.</div> : (
              <table className="w-full text-sm">
                <thead className="text-left text-[11px] uppercase tracking-widest text-muted">
                  <tr><th className="px-4 py-2">Fecha</th><th className="px-2">Tipo</th><th className="px-2">Tercero</th><th className="px-2">Concepto</th><th className="px-2 text-right">Valor</th><th className="px-2">Documento en Effi</th><th className="px-2">Registró</th></tr>
                </thead>
                <tbody>
                  {d.registros.map((r) => (
                    <tr key={r.id} className="border-t border-line align-top">
                      <td className="px-4 py-2 whitespace-nowrap">{r.fecha}</td>
                      <td className="px-2 py-2">{CORTO[r.tipo] ?? r.tipo}{r.ia_tipo && r.ia_tipo !== r.tipo && <div className="text-[11px] text-muted">IA dijo: {CORTO[r.ia_tipo] ?? r.ia_tipo}</div>}</td>
                      <td className="px-2 py-2">{r.tercero ?? "—"}</td>
                      <td className="px-2 py-2">{r.concepto}</td>
                      <td className="px-2 py-2 text-right whitespace-nowrap">{$(r.valor)}{r.ia_valor != null && Number(r.ia_valor) !== Number(r.valor) && <div className="text-[11px] text-amber">IA leyó {$(Number(r.ia_valor))}</div>}</td>
                      <td className="px-2 py-2">{r.estado === "creado"
                        ? <>{r.documento ?? "Creado"} {r.adjunto ? "📎" : r.tipo === "transferencia" ? "" : <span className="text-[11px] text-amber">sin foto</span>}{r.error && <div className="text-[11px] text-amber">{r.error}</div>}</>
                        : <span className="text-red">Error: {r.error}</span>}</td>
                      <td className="px-2 py-2 text-xs text-muted">{r.creado_por ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
