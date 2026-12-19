"use client";

import { useActionState } from "react";
import { calificarDropshipper, guardarGastosFijos, guardarMetas, guardarMetasVenta, guardarParametros, guardarProduccion, marcarCierre, recibirCorte, registrarCorte } from "@/app/(panel)/tablero/gerencia/acciones";
import { INDICADORES, PARAMETROS, type Metas, type Parametros } from "@/lib/metas";
import type { GastoFijo } from "@/lib/gerencia-calculos";
import type { Insumo, Taller, Tarifa } from "@/lib/produccion";

// Formularios de gerencia: metas de los semáforos y último mes cerrado por la contadora.
const aTexto = (v: number | null | undefined, pct: boolean) => (v == null ? "" : pct ? String(Math.round(v * 1000) / 10).replace(".", ",") : Math.round(v).toLocaleString("es-CO"));

const ph = (u: string) => (u === "pct" ? "%" : u === "dias" ? "días" : u === "horas" ? "horas" : u === "numero" ? "número" : "$");

export function EditarMetas({ cuenta, metas }: { cuenta: string; metas: Metas }) {
  const [estado, accion, enviando] = useActionState(guardarMetas, null);
  return (
    <form action={accion} className="space-y-3 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <p className="text-muted">Verde = la meta. Rojo = desde dónde hay que actuar. Lo que queda en medio sale naranja. Deja los dos vacíos para que la tarjeta quede en gris (“Meta sin definir”). Porcentajes en %, por ejemplo 88. Si verde y rojo son el mismo número, el indicador tiene solo dos estados (por ejemplo días para cobrar 8 y 8: verde menos de 8, rojo 8 o más).</p>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead><tr className="text-muted"><th className="text-left py-1">Indicador</th><th className="text-left">Área</th><th className="text-left">Mejor si es</th><th className="text-left">Verde (meta)</th><th className="text-left">Rojo</th></tr></thead>
          <tbody>
            {INDICADORES.map((ind) => {
              const pct = ind.unidad === "pct", m = metas[ind.id];
              return (
                <tr key={ind.id} className="border-t border-line">
                  <td className="py-1.5 pr-2" title={ind.ayuda}>{ind.nombre}</td><td className="pr-2">{ind.area}</td><td className="pr-2">{ind.mayorMejor ? "mayor" : "menor"}</td>
                  <td className="pr-2"><input name={`${ind.id}_verde`} defaultValue={aTexto(m?.verde, pct)} inputMode="decimal" placeholder={ph(ind.unidad)} className="w-32 rounded-md border border-line bg-transparent px-2 py-1" /></td>
                  <td><input name={`${ind.id}_rojo`} defaultValue={aTexto(m?.rojo, pct)} inputMode="decimal" placeholder={ph(ind.unidad)} className="w-32 rounded-md border border-line bg-transparent px-2 py-1" /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3">
        <button disabled={enviando} className="rounded-full bg-blue px-4 py-1.5 font-semibold text-white disabled:opacity-40">{enviando ? "Guardando…" : "Guardar metas"}</button>
        {estado?.ok && <span className="text-green">Guardado.</span>}
        {estado?.error && <span className="text-red">{estado.error}</span>}
      </div>
    </form>
  );
}

export function MarcarCierre({ cuenta, mes }: { cuenta: string; mes: string | null }) {
  const [estado, accion, enviando] = useActionState(marcarCierre, null);
  return (
    <form action={accion} className="flex flex-wrap items-center gap-2 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <label className="text-muted">Último mes cerrado por la contadora</label>
      <input type="month" name="mes" defaultValue={mes ?? ""} required className="rounded-md border border-line bg-transparent px-2 py-1" />
      <button disabled={enviando} className="rounded-full border border-line px-3 py-1 font-semibold hover:bg-tint/5 disabled:opacity-40">{enviando ? "Guardando…" : "Marcar"}</button>
      {estado?.ok && <span className="text-green">Guardado.</span>}
      {estado?.error && <span className="text-red">{estado.error}</span>}
    </form>
  );
}

function Resultado({ estado, enviando, texto }: { estado: { ok: boolean; error?: string } | null; enviando: boolean; texto: string }) {
  return (
    <div className="flex items-center gap-3">
      <button disabled={enviando} className="rounded-full bg-blue px-4 py-1.5 font-semibold text-white disabled:opacity-40">{enviando ? "Guardando…" : texto}</button>
      {estado?.ok && <span className="text-green">Guardado.</span>}
      {estado?.error && <span className="text-red">{estado.error}</span>}
    </div>
  );
}

// Valores de operación que no son semáforos (empaque, revisión de devoluciones).
export function EditarParametros({ cuenta, parametros }: { cuenta: string; parametros: Parametros }) {
  const [estado, accion, enviando] = useActionState(guardarParametros, null);
  return (
    <form action={accion} className="space-y-3 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <div className="grid gap-2 sm:grid-cols-2">
        {PARAMETROS.map((p) => (
          <label key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-2.5 py-1.5">
            <span>{p.nombre}</span>
            <input name={p.id} defaultValue={parametros[p.id] != null ? Math.round(parametros[p.id]!).toLocaleString("es-CO") : ""} inputMode="decimal"
              placeholder={p.unidad === "pesos" ? "$" : "número"} className="w-32 rounded-md border border-line bg-transparent px-2 py-1" />
          </label>
        ))}
      </div>
      <Resultado estado={estado} enviando={enviando} texto="Guardar valores" />
    </form>
  );
}

// Gastos fijos del mes: una línea por gasto, "Concepto; monto; días de pago". Se guardan en la base, no en el código.
export function EditarGastosFijos({ cuenta, gastos }: { cuenta: string; gastos: GastoFijo[] }) {
  const [estado, accion, enviando] = useActionState(guardarGastosFijos, null);
  const texto = gastos.map((g) => `${g.concepto}; ${Math.round(g.monto).toLocaleString("es-CO")}${g.dias.length ? `; ${g.dias.join(", ")}` : ""}`).join("\n");
  return (
    <form action={accion} className="space-y-2 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <p className="text-muted">Una línea por gasto: <b>concepto; valor del mes; días de pago</b>. Ejemplo: “Nómina; 1.000.000; 15, 30”. Los días de pago sirven para la caja proyectada; sin días, el gasto cuenta en el punto de equilibrio pero no en la caja. Un gasto en dólares se escribe ya convertido a pesos.</p>
      <textarea name="gastos" defaultValue={texto} rows={Math.max(6, gastos.length + 2)} className="w-full rounded-md border border-line bg-transparent px-2 py-1.5 font-mono" />
      <Resultado estado={estado} enviando={enviando} texto="Guardar gastos fijos" />
    </form>
  );
}

// Meta de venta de cada mes, sin IVA: "AAAA-MM; valor".
export function EditarMetasVenta({ cuenta, metas }: { cuenta: string; metas: Record<string, number> }) {
  const [estado, accion, enviando] = useActionState(guardarMetasVenta, null);
  const meses = Object.keys(metas).sort();
  return (
    <form action={accion} className="space-y-2 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <input type="hidden" name="antes" value={meses.join(",")} />
      <p className="text-muted">Una línea por mes: <b>AAAA-MM; meta sin IVA</b>. Ejemplo: “2027-01; 1.000.000”. El semáforo compara la venta con lo esperado a la fecha (meta × días transcurridos ÷ días del mes) usando la meta “Venta del mes vs. lo esperado a la fecha”.</p>
      <textarea name="metas" defaultValue={meses.map((m) => `${m}; ${Math.round(metas[m]!).toLocaleString("es-CO")}`).join("\n")} rows={Math.max(4, meses.length + 2)} className="w-full rounded-md border border-line bg-transparent px-2 py-1.5 font-mono" />
      <Resultado estado={estado} enviando={enviando} texto="Guardar metas de venta" />
    </form>
  );
}

// Calificación manual de un dropshipper (criterios 3 y 4 de lo que hace bueno a un dropshipper).
export function CalificarDropshipper({ cuenta, dropshipper, honestidad, cumple }: { cuenta: string; dropshipper: string; honestidad: string | null; cumple: boolean | null }) {
  const [estado, accion, enviando] = useActionState(calificarDropshipper, null);
  return (
    <form action={accion} className="flex items-center gap-1">
      <input type="hidden" name="cuenta" value={cuenta} />
      <input type="hidden" name="dropshipper" value={dropshipper} />
      <select name="honestidad" defaultValue={honestidad ?? ""} aria-label="Honestidad de la publicación" className="rounded-md border border-line bg-transparent px-1 py-0.5">
        <option value="">—</option><option value="verde">🟢 Verde</option><option value="amarillo">🟡 Amarillo</option><option value="rojo">🔴 Rojo</option>
      </select>
      <select name="cumple" defaultValue={cumple == null ? "" : cumple ? "si" : "no"} aria-label="Cumple los rangos de precio" className="rounded-md border border-line bg-transparent px-1 py-0.5">
        <option value="">—</option><option value="si">Sí</option><option value="no">No</option>
      </select>
      <button disabled={enviando} className="rounded-full border border-line px-2 py-0.5 font-semibold hover:bg-tint/5 disabled:opacity-40">{enviando ? "…" : "Guardar"}</button>
      {estado?.ok && <span className="text-green">✓</span>}
      {estado?.error && <span className="text-red" title={estado.error}>!</span>}
    </form>
  );
}

// Talleres, tarifas e insumos: una lista de texto que se reemplaza completa.
const AYUDA_PRODUCCION = {
  talleres: { titulo: "Talleres y capacidad", formato: "taller; prendas por semana; capacidad nueva; desde (AAAA-MM-DD)", ejemplo: "Taller 1; 500; 1.000; 2027-01-01" },
  tarifas: { titulo: "Tarifa de confección por referencia (con IVA)", formato: "referencia; valor por prenda", ejemplo: "Vestido Uno; 10.000" },
  insumos: { titulo: "Tela e insumos", formato: "insumo; unidad; mínimo; disponible hoy; consumo por prenda", ejemplo: "Botones; und; 1.000; 800; 4" },
} as const;
export function EditarProduccion({ cuenta, tipo, talleres, tarifas, insumos }: { cuenta: string; tipo: keyof typeof AYUDA_PRODUCCION; talleres?: Taller[]; tarifas?: Tarifa[]; insumos?: Insumo[] }) {
  const [estado, accion, enviando] = useActionState(guardarProduccion, null);
  const n = (x: number | null | undefined) => (x == null ? "" : x.toLocaleString("es-CO"));
  const texto = tipo === "talleres" ? (talleres ?? []).map((t) => [t.nombre, n(t.capacidad_semana), ...(t.capacidad_nueva != null ? [n(t.capacidad_nueva), t.capacidad_desde ?? ""] : [])].join("; ")).join("\n")
    : tipo === "tarifas" ? (tarifas ?? []).map((t) => `${t.referencia}; ${n(t.tarifa)}`).join("\n")
    : (insumos ?? []).map((t) => [t.insumo, t.unidad ?? "", n(t.minimo), n(t.disponible), n(t.por_prenda)].join("; ")).join("\n");
  const a = AYUDA_PRODUCCION[tipo];
  return (
    <form action={accion} className="space-y-2 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <input type="hidden" name="tipo" value={tipo} />
      <p className="font-semibold">{a.titulo}</p>
      <p className="text-muted">Una línea por fila: <b>{a.formato}</b>. Ejemplo: “{a.ejemplo}”.</p>
      <textarea name="texto" defaultValue={texto} rows={Math.max(4, texto.split("\n").length + 2)} className="w-full rounded-md border border-line bg-transparent px-2 py-1.5 font-mono" />
      <Resultado estado={estado} enviando={enviando} texto="Guardar" />
    </form>
  );
}

const campo = "rounded-md border border-line bg-transparent px-2 py-1";
// Corte enviado a un taller.
export function RegistrarCorte({ cuenta, talleres, referencias, plazo, hoy }: { cuenta: string; talleres: string[]; referencias: string[]; plazo: number | null; hoy: string }) {
  const [estado, accion, enviando] = useActionState(registrarCorte, null);
  return (
    <form action={accion} className="space-y-2 text-xs">
      <input type="hidden" name="cuenta" value={cuenta} />
      <input type="hidden" name="plazo" value={plazo ?? ""} />
      <p className="font-semibold">Registrar un corte enviado a taller</p>
      <div className="flex flex-wrap gap-2">
        <input name="taller" list="talleres-lista" required placeholder="Taller" className={`${campo} w-36`} />
        <datalist id="talleres-lista">{talleres.map((t) => <option key={t} value={t} />)}</datalist>
        <input name="referencia" list="referencias-lista" required placeholder="Referencia" className={`${campo} w-40`} />
        <datalist id="referencias-lista">{referencias.map((t) => <option key={t} value={t} />)}</datalist>
        <input name="unidades" required inputMode="numeric" placeholder="Unidades" className={`${campo} w-24`} />
        <label className="flex items-center gap-1 text-muted">Envío <input type="date" name="enviado" required defaultValue={hoy} className={campo} /></label>
        <label className="flex items-center gap-1 text-muted">Prometido <input type="date" name="prometido" className={campo} /></label>
        <input name="nota" placeholder="Nota (opcional)" className={`${campo} w-40`} />
      </div>
      <p className="text-muted">{plazo != null ? `Sin fecha prometida se usan ${plazo} días desde el envío.` : "Escribe la fecha prometida, o registra el plazo del taller en Valores de operación."}</p>
      <Resultado estado={estado} enviando={enviando} texto="Registrar corte" />
    </form>
  );
}

// Recepción de un corte: prendas recibidas y rechazadas en la visita de calidad.
export function RecibirCorte({ cuenta, id, unidades, hoy }: { cuenta: string; id: number; unidades: number; hoy: string }) {
  const [estado, accion, enviando] = useActionState(recibirCorte, null);
  return (
    <form action={accion} className="flex flex-wrap items-center gap-1">
      <input type="hidden" name="cuenta" value={cuenta} />
      <input type="hidden" name="id" value={id} />
      <input name="recibidas" defaultValue={unidades} inputMode="numeric" aria-label="Recibidas" title="Recibidas" className={`${campo} w-16 py-0.5`} />
      <input name="rechazadas" inputMode="numeric" placeholder="rech." aria-label="Rechazadas" title="Rechazadas" className={`${campo} w-14 py-0.5`} />
      <input type="date" name="recibido" defaultValue={hoy} aria-label="Fecha de recibo" className={`${campo} py-0.5`} />
      <button disabled={enviando} className="rounded-full border border-line px-2 py-0.5 font-semibold hover:bg-tint/5 disabled:opacity-40">{enviando ? "…" : "Recibir"}</button>
      <button name="borrar" value="1" disabled={enviando} title="Borrar este corte (registrado por error)" className="rounded-full px-1.5 py-0.5 text-muted hover:text-red disabled:opacity-40">✕</button>
      {estado?.error && <span className="text-red">{estado.error}</span>}
    </form>
  );
}
