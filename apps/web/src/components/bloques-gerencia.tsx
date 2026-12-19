import type { ReactNode } from "react";
import { entero } from "@/lib/formato";
import { luzDe, textoMeta, type Metas } from "@/lib/metas";
import type { Referencia } from "@/lib/gerencia-calculos";
import { estadoInsumos, quincena, type EstadoCorte, type Produccion, type ResumenTaller, type Sugerido } from "@/lib/produccion";
import { RecibirCorte, RegistrarCorte } from "./config-gerencia";
import type { Luz } from "./tableros";

// Bloques nuevos del tablero de gerencia (fases 4 a 7): fila de resumen, semáforo por área, mini-línea de 7 días,
// dropshippers inactivos y nuevos, producción y producto terminado por referencia.
const COLOR: Record<Luz, string> = { verde: "var(--green)", naranja: "var(--amber)", rojo: "var(--red)", gris: "var(--muted)" };
const pctTxt = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1).replace(".", ",")} %`);
const Punto = ({ luz }: { luz: Luz }) => <span className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: COLOR[luz] }} aria-hidden />;

// Peor color de una lista: rojo > naranja > verde; gris si ninguno tiene meta.
export function peorLuz(l: Luz[]): Luz {
  return l.includes("rojo") ? "rojo" : l.includes("naranja") ? "naranja" : l.includes("verde") ? "verde" : "gris";
}

// G9: mini-línea de los últimos 7 días. Los días sin dato se saltan.
export function MiniLinea({ datos, titulo }: { datos: (number | null)[] | undefined; titulo: string }) {
  const pts = (datos ?? []).map((v, k) => [k, v] as const).filter((x): x is readonly [number, number] => x[1] != null && Number.isFinite(x[1]));
  if (pts.length < 2) return null;
  const vs = pts.map((p) => p[1]), min = Math.min(...vs), max = Math.max(...vs), r = max - min || 1;
  const W = 84, H = 22, n = Math.max(1, (datos?.length ?? 7) - 1);
  const xy = pts.map(([k, v]) => `${((k / n) * W).toFixed(1)},${(H - 2 - ((v - min) / r) * (H - 4)).toFixed(1)}`);
  const sube = vs[vs.length - 1]! > vs[0]!, igual = vs[vs.length - 1] === vs[0];
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="inline-block align-middle" role="img" aria-label={`${titulo}: últimos 7 días, ${igual ? "igual" : sube ? "sube" : "baja"}`}>
      <polyline points={xy.join(" ")} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" opacity="0.75" />
      <circle cx={xy[xy.length - 1]!.split(",")[0]} cy={xy[xy.length - 1]!.split(",")[1]} r="2" fill="currentColor" />
    </svg>
  );
}

// R1 a R5: lo que la gerente debe entender en 10 segundos.
export type ItemResumen = { clave: string; titulo: string; valor: ReactNode; detalle?: ReactNode; luz: Luz; href?: string; tendencia?: (number | null)[]; sinDatos?: boolean };
export function FilaResumen({ items }: { items: ItemResumen[] }) {
  return (
    <div className="grid gap-2 grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-5">
      {items.map((x) => {
        const luz = x.sinDatos ? "gris" : x.luz;
        const cuerpo = (
          <div className="card h-full border-l-4 p-3" style={{ borderLeftColor: COLOR[luz] }}>
            <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-widest font-mono text-muted"><Punto luz={luz} /><span className="truncate">{x.titulo}</span></div>
            <div className="mt-1 flex items-end justify-between gap-2">
              <span className={`num font-semibold leading-tight ${x.sinDatos ? "text-sm text-muted" : "text-xl"}`}>{x.sinDatos ? "Sin datos cargados" : x.valor}</span>
              {!x.sinDatos && <span className="text-muted"><MiniLinea datos={x.tendencia} titulo={x.titulo} /></span>}
            </div>
            {x.detalle && <div className="mt-1 text-xs text-muted">{x.detalle}</div>}
          </div>
        );
        return x.href ? <a key={x.clave} href={x.href} className="block hover:opacity-90">{cuerpo}</a> : <div key={x.clave}>{cuerpo}</div>;
      })}
    </div>
  );
}

// R6: cinco fichas, cada una con el peor color de sus indicadores. Al tocarla se abre su bloque.
export type FichaArea = { area: string; emoji: string; luz: Luz; href: string; motivo?: string };
export function FichasArea({ fichas }: { fichas: FichaArea[] }) {
  return (
    <nav aria-label="Semáforo por área" className="flex flex-wrap gap-2">
      {fichas.map((f) => (
        <a key={f.area} href={f.href} title={f.motivo} className="flex min-w-0 flex-1 basis-[9rem] items-center gap-2 rounded-xl border border-line px-3 py-2 text-sm hover:bg-tint/5" style={{ borderLeft: `4px solid ${COLOR[f.luz]}` }}>
          <span aria-hidden>{f.emoji}</span>
          <span className="flex-1 min-w-0"><b>{f.area}</b>{f.motivo && <span className="block truncate text-xs text-muted">{f.motivo}</span>}</span>
          <Punto luz={f.luz} />
        </a>
      ))}
    </nav>
  );
}

// C2: barra de avance contra la meta del mes y marca de lo esperado a la fecha.
export function BarraMeta({ venta, meta, pctEsperado, luz, $ }: { venta: number; meta: number | null; pctEsperado: number; luz: Luz; $: (x: unknown) => string }) {
  if (meta == null) return <p className="text-xs text-muted">Meta de venta de este mes sin definir: regístrala en “Metas de los semáforos”.</p>;
  const p = Math.min(1, venta / meta);
  return (
    <div className="card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-display font-semibold">Venta del mes vs. meta · sin IVA</span>
        <span className="num text-xs text-muted">{$(venta)} de {$(meta)} · {pctTxt(venta / meta)} · esperado a hoy {pctTxt(pctEsperado)} ({$(meta * pctEsperado)})</span>
      </div>
      <div className="relative mt-2 h-3 rounded-full bg-tint/10">
        <div className="h-full rounded-full" style={{ width: `${p * 100}%`, background: COLOR[luz === "gris" ? "verde" : luz] }} />
        <div className="absolute -top-1 h-5 w-0.5 bg-text" style={{ left: `${Math.min(100, pctEsperado * 100)}%` }} title="Esperado a la fecha" />
      </div>
      <p className="mt-1 text-xs text-muted">La raya marca lo esperado a hoy (meta × días transcurridos ÷ días del mes).</p>
    </div>
  );
}

// C4: dropshippers inactivos y nuevos del mes.
export type Inactivo = { nombre: string; ultimo_pedido: string; venta_mes_anterior: number; dias: number };
export function DropshippersActividad({ inactivos, nuevos, diasInactivo, metaNuevos, $ }: {
  inactivos: Inactivo[]; nuevos: { nombre: string; primer_pedido: string; valor: number }[]; diasInactivo: number | null; metaNuevos: number | null; $: (x: unknown) => string;
}) {
  const luzNuevos: Luz = metaNuevos == null ? "gris" : nuevos.length >= metaNuevos ? "verde" : "naranja";
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <div className="card p-4 lg:col-span-2">
        <p className="font-display font-semibold">Dropshippers inactivos {diasInactivo != null ? `(más de ${diasInactivo} días sin pedir)` : ""}</p>
        {diasInactivo == null ? <p className="mt-1 text-xs text-muted">Registra los días sin pedir en “Valores de operación”.</p>
          : inactivos.length ? (
            <div className="mt-2 max-h-72 overflow-auto">
              <table className="w-full text-xs">
                <thead className="text-muted"><tr><th className="text-left py-1">Dropshipper</th><th className="text-right">Último pedido</th><th className="text-right">Días</th><th className="text-right">Venta mes anterior</th></tr></thead>
                <tbody>{inactivos.map((x) => <tr key={x.nombre} className="border-t border-line"><td className="py-1 pr-2">{x.nombre}</td><td className="text-right num">{x.ultimo_pedido}</td><td className="text-right num">{entero(x.dias)}</td><td className="text-right num">{$(x.venta_mes_anterior)}</td></tr>)}</tbody>
              </table>
            </div>
          ) : <p className="mt-1 text-sm text-green">✓ Ninguno lleva más de {diasInactivo} días sin pedir.</p>}
        <p className="mt-1 text-xs text-muted">Dropshippers que pidieron en los últimos 6 meses. Ordenados por la venta del mes anterior.</p>
      </div>
      <div className="card p-4 border-l-4" style={{ borderLeftColor: COLOR[luzNuevos] }}>
        <p className="font-display font-semibold">Nuevos este mes</p>
        <p className="num mt-1 text-2xl font-semibold">{entero(nuevos.length)}<span className="text-sm text-muted"> {metaNuevos != null ? `de ${entero(metaNuevos)}` : "· meta sin definir"}</span></p>
        <ul className="mt-2 space-y-0.5 text-xs">{nuevos.map((x) => <li key={x.nombre} className="flex justify-between gap-2"><span className="truncate">{x.nombre}</span><span className="num text-muted">{x.primer_pedido.slice(8, 10)}/{x.primer_pedido.slice(5, 7)} · {$(x.valor)}</span></li>)}</ul>
        <p className="mt-1 text-xs text-muted">Primer pedido en este mes (las remisiones se cargan desde el 1 de enero).</p>
      </div>
    </div>
  );
}

// I2: producto terminado por referencia, talla y color, con cobertura y marca de “bajo mínimo”.
export function ProductoTerminado({ refs, metas, diasCorte, dias }: { refs: Referencia[]; metas: Metas; diasCorte: number | null; dias: number }) {
  if (!refs.length) return null;
  const cob = (c: number | null) => (c == null ? "—" : `${entero(Math.round(c))} d`);
  const bajo = (r: { stock: number; cobertura: number | null }) => r.stock <= 0 || (diasCorte != null && r.cobertura != null && r.cobertura <= diasCorte);
  return (
    <div className="card p-4">
      <p className="font-display font-semibold">Producto terminado por referencia</p>
      <p className="text-xs text-muted">Stock y días de cobertura (stock ÷ venta diaria del mes). “Bajo mínimo” = agotada o con {diasCorte ?? "—"} días de inventario o menos (cuándo mandar a cortar). Toca una referencia para ver talla y color.</p>
      <ul className="mt-2 divide-y divide-line">
        {refs.map((r) => (
          <li key={r.clave}>
            <details>
              <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 py-1.5 text-sm">
                <Punto luz={luzDe("cobertura", r.stock <= 0 ? 0 : r.cobertura, metas)} />
                <span className="flex-1 min-w-32 truncate">{r.nombre}</span>
                {bajo(r) && <span className="rounded-full bg-red/10 px-2 text-[11px] font-semibold text-red">Bajo mínimo</span>}
                <span className="num text-xs">stock {entero(r.stock)} · {cob(r.cobertura)}</span>
              </summary>
              <ul className="mb-2 ml-4 text-xs text-muted">
                {r.variantes.map((x) => {
                  const cv = Number(x.cantidad) > 0 && dias > 0 ? (Number(x.stock_actual) || 0) / (Number(x.cantidad) / dias) : null;
                  return <li key={x.nombre} className="flex justify-between gap-2"><span>{x.variante}</span><span className="num">stock {entero(x.stock_actual)} · vendidas {entero(x.cantidad)}{cv != null && Number.isFinite(cv) ? ` · ${cob(cv)}` : ""}</span></li>;
                })}
              </ul>
            </details>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted">{textoMeta("cobertura", metas, String)}. Sale de las 50 variantes más vendidas que entrega Effi.</p>
    </div>
  );
}

// PR1 a PR7: bloque de producción.
export function BloqueProduccion({ p, cortes, talleres, sugeridos, cuenta, hoy, metas, plazo, diasCiclo, diasCorte, rechazoParar, referencias, $ }: {
  p: Produccion; cortes: EstadoCorte[]; talleres: ResumenTaller[]; sugeridos: Sugerido[]; cuenta: string; hoy: string; metas: Metas;
  plazo: number | null; diasCiclo: number | null; diasCorte: number | null; rechazoParar: number | null; referencias: string[]; $: (x: unknown) => string;
}) {
  const abiertos = cortes.filter((c) => c.estado !== "recibido");
  const recibidos = cortes.filter((c) => c.estado === "recibido").slice(0, 30);
  const q = quincena(hoy);
  const porPagar = talleres.reduce((a, t) => a + t.por_pagar, 0);
  const prendasSug = sugeridos.reduce((a, s) => a + s.sugerido, 0);
  const insumos = estadoInsumos(p.insumos, prendasSug);
  const sinDatos = !p.cortes.length;
  const fila = (c: EstadoCorte) => (
    <tr key={c.id} className={`border-t border-line [&>td]:py-1.5 [&>td]:pr-2 ${c.estado === "atrasado" ? "text-red" : ""}`}>
      <td>{c.taller}</td><td>{c.referencia}</td><td className="text-right num">{entero(c.unidades)}</td>
      <td className="num">{c.enviado}</td><td className="num">{c.prometido}</td><td className="text-right num">{entero(c.dias_taller)}</td>
      <td className="whitespace-nowrap">{c.estado === "atrasado" ? <b>Atrasado {c.atraso} d</b> : c.estado === "en_taller" ? "En taller" : `Recibido ${c.recibido} · ${entero(c.recibidas)} und${c.rechazadas ? ` · ${entero(c.rechazadas)} rech.` : ""}`}</td>
      <td>{c.estado !== "recibido" ? <RecibirCorte cuenta={cuenta} id={c.id} unidades={c.unidades} hoy={hoy} /> : null}</td>
    </tr>
  );
  return (
    <div className="space-y-3">
      {sinDatos && (
        <p className="rounded-xl border border-line p-3 text-xs text-muted">
          Todavía no hay cortes registrados: el bloque muestra datos cuando empiece el registro de envíos a talleres (enero de 2027). Mientras se confirma con soporte de Effi qué documento usar (por ejemplo, cada taller como bodega y los envíos como traslados), los cortes se pueden registrar aquí abajo.
        </p>
      )}
      <div className="card p-4">
        <p className="font-display font-semibold">Cortes en taller</p>
        <p className="text-xs text-muted">Los atrasados van en rojo y arriba. {textoMeta("taller_atraso", metas, $)} sobre la fecha prometida.</p>
        {abiertos.length || recibidos.length ? (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-muted"><tr className="[&>th]:py-1 [&>th]:pr-2 [&>th]:text-left [&>th]:whitespace-nowrap"><th>Taller</th><th>Referencia</th><th className="!text-right">Unidades</th><th>Envío</th><th>Prometido</th><th className="!text-right">Días</th><th>Estado</th><th>Recibir</th></tr></thead>
              <tbody>{abiertos.map(fila)}</tbody>
            </table>
            {recibidos.length > 0 && (
              <details className="mt-2"><summary className="cursor-pointer text-xs font-semibold">Recibidos recientes: {recibidos.length}</summary>
                <table className="w-full text-xs"><tbody>{recibidos.map(fila)}</tbody></table>
              </details>
            )}
          </div>
        ) : <p className="mt-1 text-xs text-muted">Sin cortes registrados.</p>}
        <div className="mt-3 border-t border-line pt-3"><RegistrarCorte cuenta={cuenta} talleres={p.talleres.map((t) => t.nombre)} referencias={referencias} plazo={plazo} hoy={hoy} /></div>
      </div>

      <div className="card p-4">
        <p className="font-display font-semibold">Talleres: carga, recibido, calidad, costo y ciclo</p>
        <p className="text-xs text-muted">Semana de lunes a domingo. Rechazo del mes: prendas rechazadas en las visitas de calidad ÷ recibidas{rechazoParar != null ? `; con ${rechazoParar} % o más se dejan de enviar cortes` : ""}. Costo = prendas buenas × tarifa de la referencia (con IVA). Por pagar = recibido del {q.desde.slice(8, 10)} al {q.hasta.slice(8, 10)}; cuenta de cobro el {q.hasta.slice(8, 10)}, pago hacia el {q.pago.slice(8, 10)}/{q.pago.slice(5, 7)}.</p>
        {talleres.length ? (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-muted"><tr className="[&>th]:py-1 [&>th]:pr-2 [&>th]:text-right [&>th]:whitespace-nowrap"><th className="!text-left">Taller</th><th>Capacidad/sem</th><th>En taller</th><th>Carga</th><th>Recibidas/programadas sem.</th><th>Rechazo mes</th><th>Costo mes</th><th>Por pagar</th><th>Ciclo</th></tr></thead>
              <tbody>
                {talleres.map((t) => {
                  const luzR = luzDe("rechazo_taller", t.rechazo, metas);
                  const parar = rechazoParar != null && t.rechazo != null && t.rechazo * 100 >= rechazoParar;
                  return (
                    <tr key={t.nombre} className="border-t border-line [&>td]:py-1.5 [&>td]:pr-2 [&>td]:text-right">
                      <td className="!text-left">{t.nombre}{t.atrasados ? <span className="text-red"> · {t.atrasados} atrasados</span> : null}</td>
                      <td className="num">{entero(t.capacidad)}</td><td className="num">{entero(t.en_taller)}</td>
                      <td className={`num ${t.carga != null && t.carga > 1 ? "text-red font-semibold" : ""}`}>{pctTxt(t.carga)}</td>
                      <td className="num">{entero(t.recibidas_semana)} / {entero(t.programadas_semana)}</td>
                      <td className="num whitespace-nowrap"><span className="inline-flex items-center gap-1"><Punto luz={luzR} />{pctTxt(t.rechazo)}{parar && <b className="text-red"> · parar</b>}</span></td>
                      <td className="num">{$(t.costo_mes)}{t.sin_tarifa ? <span className="text-amber" title="Prendas de referencias sin tarifa registrada"> · {entero(t.sin_tarifa)} sin tarifa</span> : null}</td>
                      <td className="num">{$(t.por_pagar)}</td>
                      <td className="num">{t.ciclo != null ? `${t.ciclo.toFixed(1).replace(".", ",")} d` : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr className="border-t border-line font-semibold [&>td]:py-1.5 [&>td]:pr-2 [&>td]:text-right"><td className="!text-left">Total</td><td className="num">{entero(talleres.reduce((a, t) => a + t.capacidad, 0))}</td><td className="num">{entero(talleres.reduce((a, t) => a + t.en_taller, 0))}</td><td /><td /><td /><td className="num">{$(talleres.reduce((a, t) => a + t.costo_mes, 0))}</td><td className="num">{$(porPagar)}</td><td /></tr></tfoot>
            </table>
          </div>
        ) : <p className="mt-1 text-xs text-muted">Registra los talleres y su capacidad en “Producción: talleres, tarifas e insumos”, al final de la página.</p>}
        <p className="mt-1 text-xs text-muted">Ciclo = días promedio desde el envío al taller hasta que se recibe. El ciclo completo (tela a bodega) definido es de {diasCiclo ?? "—"} días.</p>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="card p-4">
          <p className="font-display font-semibold">Cortes sugeridos</p>
          <p className="text-xs text-muted">Referencias con {diasCorte ?? "—"} días de inventario o menos. Cantidad = venta diaria × {diasCiclo ?? "—"} días del ciclo − stock − unidades en taller. Decide la gerente.</p>
          {diasCorte == null || diasCiclo == null ? <p className="mt-1 text-xs text-muted">Registra en “Valores de operación” los días de inventario para cortar y los días del ciclo.</p>
            : sugeridos.length ? (
              <div className="mt-2 overflow-x-auto"><table className="w-full text-xs">
                <thead className="text-muted"><tr className="[&>th]:py-1 [&>th]:text-right"><th className="!text-left">Referencia</th><th>Cobertura</th><th>Venta/día</th><th>Stock</th><th>En taller</th><th>Cortar</th></tr></thead>
                <tbody>{sugeridos.map((s) => <tr key={s.clave} className="border-t border-line [&>td]:py-1 [&>td]:text-right"><td className="!text-left">{s.nombre}</td><td className="num">{s.cobertura != null ? `${entero(Math.round(s.cobertura))} d` : "—"}</td><td className="num">{s.venta_diaria.toFixed(1).replace(".", ",")}</td><td className="num">{entero(s.stock)}</td><td className="num">{entero(s.en_taller)}</td><td className="num font-semibold">{entero(s.sugerido)}</td></tr>)}</tbody>
              </table></div>
            ) : <p className="mt-1 text-sm text-green">✓ Ninguna referencia top está por debajo de {diasCorte} días.</p>}
        </div>
        <div className="card p-4">
          <p className="font-display font-semibold">Tela e insumos</p>
          <p className="text-xs text-muted">Disponible contra el mínimo y contra lo que piden los cortes sugeridos ({entero(prendasSug)} prendas × consumo por prenda). El disponible lo registra gerencia mientras no venga de Effi.</p>
          {insumos.length ? (
            <div className="mt-2 overflow-x-auto"><table className="w-full text-xs">
              <thead className="text-muted"><tr className="[&>th]:py-1 [&>th]:text-right"><th className="!text-left">Insumo</th><th>Disponible</th><th>Mínimo</th><th>Requerido</th></tr></thead>
              <tbody>{insumos.map((x) => (
                <tr key={x.insumo} className="border-t border-line [&>td]:py-1 [&>td]:text-right">
                  <td className="!text-left"><span className="inline-flex items-center gap-1"><Punto luz={x.disponible == null ? "gris" : x.bajoMinimo || x.noAlcanza ? "rojo" : "verde"} />{x.insumo}</span></td>
                  <td className="num">{x.disponible != null ? `${entero(x.disponible)} ${x.unidad ?? ""}` : "—"}</td>
                  <td className="num">{x.minimo != null ? entero(x.minimo) : "—"}</td>
                  <td className={`num ${x.noAlcanza ? "text-red font-semibold" : ""}`}>{x.requerido != null ? entero(Math.ceil(x.requerido)) : "—"}</td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <p className="mt-1 text-xs text-muted">Registra la tela e insumos con su mínimo al final de la página.</p>}
        </div>
      </div>
    </div>
  );
}
