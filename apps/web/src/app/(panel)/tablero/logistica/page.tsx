import { exigirModulo } from "@/lib/supabase/server";
import { cuentasTablero } from "@/lib/tableros";
import { dinero, entero, fechaHora, pct } from "@/lib/formato";
import { semaforoEfectividad } from "@/lib/paises";
import { CabeceraTablero, SinCuenta, Tarjeta, type Luz } from "@/components/tableros";
import { Chip, Panel, TablaScroll, Vacio } from "@/components/ui";

// 🚦 Tablero de logística: lo que la persona de despachos tiene que revisar cada día. Las acciones (descargar guías,
// relaciones de despacho, anular remisiones) se siguen haciendo en Effi; aquí se ve qué toca hacer.
type Guia = { sucursal: number; id: number; guia: string | null; fecha_trans: string; nombre_destinatario?: string; destinatario?: string; ciudad?: string; transportadora?: string; dropshipper?: string | null; contenido?: string; dias?: number; est?: string; estado?: string; ultimo_cambio?: string; telefono?: string; direccion?: string; grupo?: number };
type Remision = { sucursal: number; id: number; fecha_trans: string; total: number; cliente: string | null; dropshipper: string | null; ciudad: string | null; estado: string | null };
type Transp = { transportadora: string; guias: number; entregadas: number; devoluciones: number; abiertas: number; efectividad: number | null };
type Datos = {
  hoy: string; estados_hoy: Record<string, number>; estados_30d: Record<string, number>;
  n_rezagadas: number; rezagadas: Guia[]; n_quietas: number; quietas: Guia[];
  n_duplicados: number; duplicados: Guia[]; remisiones_cargadas: boolean; n_sueltas: number; sueltas: Remision[]; transportadoras: Transp[];
};

const ESTADOS = [
  { id: "PENDIENTE", label: "Generadas sin salir" }, { id: "EN_TRANSITO", label: "En tránsito" }, { id: "NOVEDAD", label: "Con novedad" },
  { id: "EN_OFICINA", label: "En oficina" }, { id: "ENTREGADO", label: "Entregadas" }, { id: "DEVOLUCION", label: "Devueltas" },
];
const NOMBRE_ESTADO: Record<string, string> = Object.fromEntries(ESTADOS.map((e) => [e.id, e.label]));
const luz = (n: number, naranja = 1, rojo = 10): Luz => (n >= rojo ? "rojo" : n >= naranja ? "naranja" : "verde");
const VISTAS = [
  { id: "rezagadas", label: "Rezagadas" }, { id: "quietas", label: "Sin movimiento" },
  { id: "duplicados", label: "Posibles duplicados" }, { id: "sueltas", label: "Remisiones sin guía" },
] as const;

export default async function TableroLogisticaPage({ searchParams }: PageProps<"/tablero/logistica">) {
  await exigirModulo("tablero_logistica");
  const sp = await searchParams;
  const { supabase, cuentas, cuenta } = await cuentasTablero("tablero_logistica", sp.c);
  const rezago = Math.max(1, Math.min(15, Number(sp.r) || 1));
  const quieta = Math.max(2, Math.min(30, Number(sp.q) || 5));
  const { data, error } = cuenta ? await supabase.rpc("tablero_logistica", { p_cuenta: cuenta, p_dias_rezago: rezago, p_dias_quieta: quieta }) : { data: null, error: null };
  const d = data as Datos | null;
  const vista = VISTAS.find((v) => v.id === sp.v)?.id ?? "rezagadas";
  const href = (v: string) => `/tablero/logistica?${new URLSearchParams({ ...(cuenta ? { c: cuenta } : {}), v, r: String(rezago), q: String(quieta) })}`;

  return (
    <div className="space-y-4">
      <CabeceraTablero titulo="🚦 Tablero de logística" ruta="/tablero/logistica" cuentas={cuentas} cuenta={cuenta}
        detalle={`Lo que hay que revisar hoy. Guías de los últimos 60 días, sincronizadas con Effi cada minuto. Rezagada = generada hace más de ${rezago} día(s) y sin salir; sin movimiento = más de ${quieta} días sin cambio de estado.`} />
      {!cuenta ? <SinCuenta /> : error || !d ? (
        <div className="card p-6 text-sm text-red">No se pudo cargar el tablero{error ? `: ${error.message}` : ""}.</div>
      ) : (
        <>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Tarjeta titulo="Guías rezagadas" valor={entero(d.n_rezagadas)} luz={luz(d.n_rezagadas, 1, 10)} nota="Generadas y sin salir a despacho" href={href("rezagadas")} />
            <Tarjeta titulo="Sin movimiento" valor={entero(d.n_quietas)} luz={luz(d.n_quietas, 1, 15)} nota="En camino pero quietas" href={href("quietas")} />
            <Tarjeta titulo="Posibles duplicados" valor={entero(d.n_duplicados)} luz={luz(d.n_duplicados, 1, 5)} nota="Mismo cliente y productos, mismo dropshipper" href={href("duplicados")} />
            <Tarjeta titulo="Remisiones sin guía" valor={d.remisiones_cargadas ? entero(d.n_sueltas) : "—"} luz={d.remisiones_cargadas ? luz(d.n_sueltas, 1, 10) : "gris"}
              nota={d.remisiones_cargadas ? "Para anular o generarles guía" : "Las remisiones se empiezan a cargar en la próxima actualización"} href={href("sueltas")} />
          </div>

          <Panel titulo="Guías por estado" detalle="Creadas hoy y en los últimos 30 días, con su estado actual">
            <TablaScroll>
              <thead><tr><th className="text-left">Estado</th><th className="text-right">Hoy</th><th className="text-right">Últimos 30 días</th></tr></thead>
              <tbody>
                {ESTADOS.map((e) => (
                  <tr key={e.id}><td>{e.label}</td><td className="text-right num">{entero(d.estados_hoy[e.id] ?? 0)}</td><td className="text-right num">{entero(d.estados_30d[e.id] ?? 0)}</td></tr>
                ))}
              </tbody>
            </TablaScroll>
          </Panel>

          <section className="card p-4 sm:p-5 min-w-0">
            <nav className="flex gap-2 overflow-x-auto mb-4" aria-label="Listas">
              {VISTAS.map((v) => (
                <a key={v.id} href={href(v.id)} aria-current={v.id === vista ? "page" : undefined}
                  className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm ${v.id === vista ? "border-blue bg-blue/15 text-text font-medium" : "border-tint/10 text-muted hover:text-text"}`}>{v.label}</a>
              ))}
            </nav>
            {vista === "rezagadas" && <ListaGuias filas={d.rezagadas} total={d.n_rezagadas} vacio="No hay guías rezagadas. 🎉" cols="rezagada" />}
            {vista === "quietas" && <ListaGuias filas={d.quietas} total={d.n_quietas} vacio="Todas las guías en camino se han movido." cols="quieta" />}
            {vista === "duplicados" && <Duplicados filas={d.duplicados} />}
            {vista === "sueltas" && (d.remisiones_cargadas ? <Sueltas filas={d.sueltas} total={d.n_sueltas} cuenta={cuenta} /> :
              <Vacio>Las remisiones de venta de esta cuenta se empiezan a traer de Effi en la próxima actualización (cada 10 minutos).</Vacio>)}
          </section>

          <Panel titulo="Entregas por transportadora" detalle="Guías creadas en los últimos 30 días. Efectividad = entregadas / (entregadas + devueltas)">
            {d.transportadoras.length ? (
              <TablaScroll>
                <thead><tr><th className="text-left">Transportadora</th><th className="text-right">Guías</th><th className="text-right">Entregadas</th><th className="text-right">Devueltas</th><th className="text-right">Abiertas</th><th className="text-right">Efectividad</th></tr></thead>
                <tbody>
                  {d.transportadoras.map((t) => (
                    <tr key={t.transportadora}>
                      <td>{t.transportadora}</td><td className="text-right num">{entero(t.guias)}</td><td className="text-right num">{entero(t.entregadas)}</td>
                      <td className="text-right num">{entero(t.devoluciones)}</td><td className="text-right num">{entero(t.abiertas)}</td>
                      <td className="text-right"><Chip s={semaforoEfectividad(t.efectividad)}>{pct(t.efectividad)}</Chip></td>
                    </tr>
                  ))}
                </tbody>
              </TablaScroll>
            ) : <Vacio>Sin guías en los últimos 30 días.</Vacio>}
          </Panel>
        </>
      )}
    </div>
  );
}

function ListaGuias({ filas, total, vacio, cols }: { filas: Guia[]; total: number; vacio: string; cols: "rezagada" | "quieta" }) {
  if (!filas.length) return <Vacio>{vacio}</Vacio>;
  return (
    <>
      {total > filas.length && <p className="text-xs text-muted mb-2">Se muestran las {filas.length} más antiguas de {entero(total)}.</p>}
      <TablaScroll>
        <thead><tr>
          <th className="text-left">Guía</th><th className="text-left">Creada</th>
          {cols === "quieta" && <th className="text-left">Estado</th>}
          <th className="text-right">{cols === "quieta" ? "Días quieta" : "Días"}</th>
          <th className="text-left">Destinatario</th><th className="text-left">Ciudad</th><th className="text-left">Transportadora</th>
          {cols === "rezagada" && <th className="text-left">Dropshipper</th>}
        </tr></thead>
        <tbody>
          {filas.map((g) => (
            <tr key={`${g.sucursal}-${g.id}`}>
              <td className="num">{g.guia || `#${g.id}`}</td><td>{fechaHora(g.fecha_trans)}</td>
              {cols === "quieta" && <td>{NOMBRE_ESTADO[g.est ?? ""] ?? g.est}</td>}
              <td className="text-right num">{g.dias ?? "—"}</td>
              <td className="max-w-56 truncate" title={g.nombre_destinatario}>{g.nombre_destinatario}</td><td>{g.ciudad}</td><td>{g.transportadora}</td>
              {cols === "rezagada" && <td>{g.dropshipper ?? "—"}</td>}
            </tr>
          ))}
        </tbody>
      </TablaScroll>
    </>
  );
}

function Duplicados({ filas }: { filas: Guia[] }) {
  if (!filas.length) return <Vacio>No se encontraron guías repetidas en los últimos 15 días.</Vacio>;
  const grupos = [...new Set(filas.map((f) => f.grupo))];
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">Guías del mismo dropshipper para el mismo cliente (documento, teléfono o dirección) con los mismos productos, creadas el mismo día o en días seguidos. Revísalas antes de despachar: puede ser una venta creada dos veces.</p>
      {grupos.map((gr) => {
        const gs = filas.filter((f) => f.grupo === gr);
        return (
          <div key={gr} className="rounded-xl border border-amber/40 p-3">
            <div className="text-sm font-semibold">{gs[0].destinatario} · {gs[0].ciudad}{gs[0].dropshipper ? ` · ${gs[0].dropshipper}` : ""}</div>
            <div className="text-xs text-muted mt-0.5">{gs[0].contenido}</div>
            <ul className="mt-2 space-y-1 text-xs">
              {gs.map((g) => <li key={`${g.sucursal}-${g.id}`} className="num">{g.guia || `#${g.id}`} · {fechaHora(g.fecha_trans)} · {NOMBRE_ESTADO[g.estado ?? ""] ?? g.estado}</li>)}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function Sueltas({ filas, total, cuenta }: { filas: Remision[]; total: number; cuenta: string }) {
  if (!filas.length) return <Vacio>Todas las remisiones de los últimos 30 días tienen guía.</Vacio>;
  return (
    <>
      <p className="text-xs text-muted mb-2">Remisiones de venta vigentes, de más de un día, sin ninguna guía de transporte. Anúlalas en Effi si la venta no va, o genérales la guía.{total > filas.length ? ` Se muestran ${filas.length} de ${entero(total)}.` : ""}</p>
      <TablaScroll>
        <thead><tr><th className="text-left">Remisión</th><th className="text-left">Fecha</th><th className="text-left">Cliente</th><th className="text-left">Dropshipper</th><th className="text-left">Ciudad</th><th className="text-right">Total</th></tr></thead>
        <tbody>
          {filas.map((r) => (
            <tr key={`${r.sucursal}-${r.id}`}>
              <td className="num">{r.sucursal}-{r.id}</td><td>{fechaHora(r.fecha_trans)}</td><td>{r.cliente ?? "—"}</td>
              <td>{r.dropshipper ?? "Venta directa"}</td><td>{r.ciudad ?? "—"}</td><td className="text-right num">{dinero(r.total, cuenta)}</td>
            </tr>
          ))}
        </tbody>
      </TablaScroll>
    </>
  );
}
