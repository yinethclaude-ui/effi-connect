"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// 🧾 Registro por fotos: se sube el soporte, la IA propone el documento, la persona revisa y Effi Connect lo crea en
// Effi con la foto adjunta (función `contable`). Sin IA configurada, los mismos campos se llenan a mano.

type Op = { id: string; nombre: string };
type Catalogos = {
  ok: boolean; mensaje?: string; ia: boolean; negados: string[];
  sucursales: Op[]; centros: (Op & { ingresos: boolean })[]; cajas: (Op & { abierta: boolean; autorizada: boolean })[];
  cuentas: Op[]; medios: (Op & { efectivo: boolean; banco: boolean })[];
  t_egreso: (Op & { cuenta_contable: boolean })[]; t_ingreso: (Op & { cuenta_contable: boolean })[];
  empleados: (Op & { identificacion: string; nomina: boolean })[]; proveedores: (Op & { identificacion: string })[];
};
type Tipo = "gasto" | "ingreso" | "anticipo_nomina" | "transferencia";
type Lectura = {
  es_pago: boolean; tipo: Tipo; fecha: string | null; valor: number | null; tercero_nombre: string | null; tercero_identificacion: string | null;
  empleado: string | null; concepto: string; categoria: string | null; medio: "efectivo" | "banco" | null;
  cuenta_origen: string | null; cuenta_destino: string | null; referencia: string | null; confianza: "alta" | "media" | "baja"; preguntas: string[];
};
type Archivo = { base64: string; mime: string; nombre: string; vista: string | null };
type Tercero = Op & { identificacion?: string; grupo: string };
type Medio = { medio_pago: string; caja: string; cuenta: string };

const TIPOS: { id: Tipo; nombre: string; ayuda: string }[] = [
  { id: "gasto", nombre: "Gasto o pago", ayuda: "Taxi, transporte, almuerzo, caja menor, servicios, pago a un proveedor → comprobante de egreso" },
  { id: "ingreso", nombre: "Dinero recibido", ayuda: "Pago recibido en efectivo o por banco, con su concepto → comprobante de ingreso" },
  { id: "anticipo_nomina", nombre: "Anticipo de nómina", ayuda: "Adelanto de salario a un empleado (p. ej. el del 15) → se descuenta en su nómina" },
  { id: "transferencia", nombre: "Transferencia entre cuentas", ayuda: "De una cuenta o caja propia a otra → queda por aprobar en Effi" },
];
const CAMPO = "w-full rounded-lg border border-line bg-panel px-2.5 py-1.5 text-sm outline-none focus:border-blue min-w-0";
const BOTON = "inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3 py-1.5 text-sm font-semibold hover:border-blue disabled:opacity-50";
const PRIMARIO = "inline-flex items-center gap-1.5 rounded-lg bg-blue px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50";
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-CO")}`;

async function llamar<T>(cuerpo: Record<string, unknown>): Promise<T & { ok: boolean; mensaje?: string }> {
  const { data } = await createClient().auth.getSession();
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/contable`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, Authorization: `Bearer ${data.session?.access_token ?? ""}` },
      body: JSON.stringify(cuerpo),
    });
    const j = await res.json().catch(() => ({ ok: false, mensaje: `El servidor respondió ${res.status}` }));
    if (res.status === 404) return { ...j, ok: false, mensaje: "La función contable todavía no está desplegada en Supabase." };
    return res.ok ? j : { ...j, ok: false, mensaje: j.mensaje ?? `El servidor respondió ${res.status}` };
  } catch {
    return { ok: false, mensaje: "No se pudo conectar con la función contable. Revisa que esté desplegada en Supabase." } as T & { ok: boolean; mensaje?: string };
  }
}

// Fotos grandes: se reducen a 1600 px en JPEG (menos de 5 MB para Effi y más barato para la IA).
async function prepararArchivo(f: File): Promise<Archivo> {
  const leer = (b: Blob) => new Promise<string>((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = mal; r.readAsDataURL(b); });
  if (f.type === "application/pdf") return { base64: (await leer(f)).split(",")[1] ?? "", mime: f.type, nombre: f.name, vista: null };
  const img = await createImageBitmap(f);
  const escala = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * escala); c.height = Math.round(img.height * escala);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  const url = c.toDataURL("image/jpeg", 0.85);
  return { base64: url.split(",")[1] ?? "", mime: "image/jpeg", nombre: f.name.replace(/\.[^.]+$/, "") + ".jpg", vista: url };
}

const nuevaClave = () => `cx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function RegistroContable({ cuenta, hoy, usuario }: { cuenta: string; hoy: string; usuario: string }) {
  const router = useRouter();
  const [cat, setCat] = useState<Catalogos | null>(null);
  const [archivo, setArchivo] = useState<Archivo | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [lectura, setLectura] = useState<Lectura | null>(null);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [clave, setClave] = useState(nuevaClave);
  const inputRef = useRef<HTMLInputElement>(null);

  const [tipo, setTipo] = useState<Tipo>("gasto");
  const [fecha, setFecha] = useState(hoy);
  const [valor, setValor] = useState("");
  const [concepto, setConcepto] = useState("");
  const [observacion, setObservacion] = useState("");
  const [categoria, setCategoria] = useState("");
  const [sucursal, setSucursal] = useState("");
  const [centro, setCentro] = useState("");
  const [tercero, setTercero] = useState<Tercero | null>(null);
  const [busca, setBusca] = useState("");
  const [clientes, setClientes] = useState<Tercero[]>([]);
  const [medio, setMedio] = useState<Medio>({ medio_pago: "", caja: "", cuenta: "" });
  const [destino, setDestino] = useState<Medio>({ medio_pago: "", caja: "", cuenta: "" });
  const [autoriza, setAutoriza] = useState(usuario);
  const [descuento, setDescuento] = useState("");

  useEffect(() => {
    let vivo = true;
    setCat(null);
    llamar<Catalogos>({ accion: "catalogos", cuenta }).then((c) => {
      if (!vivo) return;
      setCat(c);
      if (c.ok) {
        setSucursal(c.sucursales[0]?.id ?? "");
        setCentro(c.centros[0]?.id ?? "");
        setMedio(medioPor(c, "efectivo", null));
        setDestino(medioPor(c, "banco", null));
      }
    });
    return () => { vivo = false; };
  }, [cuenta]);

  const terceros = useMemo<Tercero[]>(() => !cat?.ok ? [] : [
    ...cat.empleados.map((e) => ({ ...e, grupo: "Empleado" })),
    ...cat.proveedores.map((p) => ({ ...p, grupo: "Proveedor" })),
    ...clientes,
  ], [cat, clientes]);
  const sugeridos = useMemo(() => {
    const q = norm(busca.trim());
    if (q.length < 2) return [];
    const base = tipo === "anticipo_nomina" ? terceros.filter((t) => t.grupo === "Empleado") : terceros;
    return base.filter((t) => norm(t.nombre).includes(q) || (t.identificacion ?? "").includes(q)).slice(0, 8);
  }, [busca, terceros, tipo]);

  function medioPor(c: Catalogos, clase: "efectivo" | "banco", cuentaId: string | null): Medio {
    const abierta = c.cajas.find((x) => x.abierta && x.autorizada) ?? c.cajas[0];
    const m = clase === "efectivo"
      ? c.medios.find((x) => x.efectivo)
      : c.medios.find((x) => x.banco && /transfer/i.test(x.nombre)) ?? c.medios.find((x) => x.banco);
    return { medio_pago: m?.id ?? "", caja: abierta?.id ?? "", cuenta: clase === "banco" ? (cuentaId ?? c.cuentas[0]?.id ?? "") : "" };
  }

  function limpiar() {
    setArchivo(null); setLectura(null); setValor(""); setConcepto(""); setObservacion(""); setCategoria(""); setTercero(null);
    setBusca(""); setDescuento(""); setFecha(hoy); setClave(nuevaClave());
    if (cat?.ok) { setMedio(medioPor(cat, "efectivo", null)); setDestino(medioPor(cat, "banco", null)); }
    if (inputRef.current) inputRef.current.value = "";
  }

  async function elegirArchivo(f: File | undefined) {
    setAviso(null); setLectura(null);
    if (!f) return;
    if (!/^image\/|application\/pdf/.test(f.type)) { setAviso({ ok: false, texto: "Sube una foto (JPG o PNG) o un PDF." }); return; }
    if (f.type === "application/pdf" && f.size > 5 * 1024 * 1024) { setAviso({ ok: false, texto: "El PDF pasa de 5 MB." }); return; }
    try {
      const a = await prepararArchivo(f);
      setArchivo(a); setClave(nuevaClave());
      if (cat?.ok && cat.ia) await leerConIA(a);
    } catch { setAviso({ ok: false, texto: "No se pudo abrir el archivo. Intenta con una foto JPG o PNG." }); }
  }

  async function leerConIA(a: Archivo) {
    if (!cat?.ok) return;
    setLeyendo(true);
    const opciones = {
      t_egreso: cat.t_egreso, t_ingreso: cat.t_ingreso, cuentas: cat.cuentas, cajas: cat.cajas,
      empleados: cat.empleados.map((e) => ({ id: e.id, nombre: e.nombre })),
    };
    const r = await llamar<{ lectura?: Lectura }>({ accion: "leer", cuenta, archivo: { base64: a.base64, mime: a.mime, nombre: a.nombre }, opciones });
    setLeyendo(false);
    if (!r.ok || !r.lectura) { setAviso({ ok: false, texto: r.mensaje ?? "La IA no pudo leer el soporte. Llena los datos a mano." }); return; }
    const l = r.lectura;
    setLectura(l);
    setTipo(l.tipo);
    setFecha(l.fecha && l.fecha <= hoy ? l.fecha : hoy);
    setValor(l.valor ? String(Math.round(l.valor)) : "");
    setConcepto(l.concepto);
    setObservacion(l.referencia ? `Soporte ${l.referencia}` : "");
    setCategoria(l.categoria ?? "");
    // Tercero: el empleado que eligió la IA, o el que coincide por identificación o por nombre.
    const id = l.tercero_identificacion;
    const t = (l.empleado ? terceros.find((x) => x.grupo === "Empleado" && x.id === l.empleado) : undefined)
      ?? (id ? terceros.find((x) => x.identificacion && x.identificacion.replace(/\D/g, "") === id) : undefined)
      ?? (l.tercero_nombre ? terceros.find((x) => norm(x.nombre) === norm(l.tercero_nombre!)) : undefined);
    setTercero(t ?? null);
    setBusca(t ? "" : id ?? l.tercero_nombre ?? "");
    if (!t && (id || l.tercero_nombre)) buscarClientes(id ?? l.tercero_nombre ?? "");
    const clase = l.medio ?? (l.tipo === "transferencia" ? "banco" : "efectivo");
    if (l.tipo === "transferencia") {
      setMedio(medioPor(cat, "banco", l.cuenta_origen));
      setDestino(medioPor(cat, "banco", l.cuenta_destino));
    } else setMedio(medioPor(cat, clase, l.tipo === "ingreso" ? l.cuenta_destino : l.cuenta_origen));
    if (l.tipo === "anticipo_nomina" && l.valor) setDescuento(String(Math.round(l.valor)));
  }

  async function buscarClientes(texto: string) {
    if (texto.trim().length < 3) return;
    const r = await llamar<{ terceros?: Op[] }>({ accion: "buscar_tercero", cuenta, texto });
    if (r.ok && r.terceros) setClientes(r.terceros.map((c) => ({ ...c, grupo: "Cliente" })));
  }

  async function registrar() {
    setAviso(null); setEnviando(true);
    const m = (x: Medio) => ({ medio_pago: Number(x.medio_pago), caja: x.caja, cuenta: x.cuenta ? Number(x.cuenta) : null });
    const registro = {
      tipo, clave, sucursal: Number(sucursal), centro_costos: centro ? Number(centro) : null, fecha, valor: Number(valor.replace(/\D/g, "")),
      tercero: tercero ? Number(tercero.id) : null, tercero_nombre: tercero?.nombre ?? (tipo === "transferencia" ? "Transferencia interna" : ""),
      categoria: categoria ? Number(categoria) : null, concepto, observacion, medio: m(medio),
      ...(tipo === "transferencia" ? { destino: m(destino) } : {}),
      ...(tipo === "anticipo_nomina" ? { autoriza, descuento_nomina: descuento ? Number(descuento.replace(/\D/g, "")) : null } : {}),
    };
    const r = await llamar<{ aviso?: string | null }>({
      accion: "registrar", cuenta, registro, ia: lectura,
      archivo: archivo ? { base64: archivo.base64, mime: archivo.mime, nombre: archivo.nombre } : undefined,
    });
    setEnviando(false);
    setAviso({ ok: r.ok, texto: [r.mensaje, r.aviso].filter(Boolean).join(" ") || (r.ok ? "Registrado." : "No se pudo registrar.") });
    if (r.ok) { limpiar(); router.refresh(); }
  }

  if (!cat) return <div className="card p-6 text-sm text-muted">Trayendo de Effi las cajas, cuentas, tipos de gasto y empleados…</div>;
  if (!cat.ok) return <div className="card p-6 text-sm text-red">{cat.mensaje ?? "No se pudieron traer los datos de Effi."}</div>;

  const categorias = tipo === "gasto" ? cat.t_egreso : tipo === "ingreso" ? cat.t_ingreso : [];
  const catSel = categorias.find((c) => c.id === categoria);
  const centros = tipo === "anticipo_nomina" || tipo === "ingreso" ? cat.centros.filter((c) => c.ingresos) : cat.centros;
  const esBanco = (x: Medio) => !!cat.medios.find((m) => m.id === x.medio_pago)?.banco;
  const ayuda = TIPOS.find((t) => t.id === tipo)!.ayuda;

  const selMedio = (x: Medio, set: (m: Medio) => void, titulo: string) => (
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="text-xs text-muted">{titulo}
        <select className={CAMPO} value={x.medio_pago} onChange={(e) => set({ ...x, medio_pago: e.target.value, cuenta: cat.medios.find((m) => m.id === e.target.value)?.banco ? (x.cuenta || cat.cuentas[0]?.id || "") : "" })}>
          <option value="">Elige…</option>
          {cat.medios.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
        </select>
      </label>
      <label className="text-xs text-muted">Caja
        <select className={CAMPO} value={x.caja} onChange={(e) => set({ ...x, caja: e.target.value })}>
          <option value="">Elige…</option>
          {cat.cajas.map((c) => <option key={c.id} value={c.id}>{c.nombre}{c.abierta ? "" : " (cerrada)"}</option>)}
        </select>
      </label>
      {esBanco(x) && (
        <label className="text-xs text-muted">Cuenta bancaria
          <select className={CAMPO} value={x.cuenta} onChange={(e) => set({ ...x, cuenta: e.target.value })}>
            <option value="">Elige…</option>
            {cat.cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </label>
      )}
    </div>
  );

  return (
    <div className="card p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold">Registrar un pago con foto</div>
          <div className="text-xs text-muted">{cat.ia ? "La IA lee el soporte y propone el registro; tú revisas y confirmas." : "La IA no está configurada: llena los datos a mano (la foto igual queda adjunta en Effi)."}</div>
        </div>
        <label className={PRIMARIO + " cursor-pointer"}>
          📷 {archivo ? "Cambiar foto" : "Subir foto o PDF"}
          <input ref={inputRef} type="file" accept="image/*,application/pdf" capture="environment" className="hidden" onChange={(e) => elegirArchivo(e.target.files?.[0])} />
        </label>
      </div>
      {cat.negados.length > 0 && <div className="text-xs text-amber">La API key de Effi no deja leer: {cat.negados.join(", ")}. Revisa los permisos del usuario de la API.</div>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,14rem)_1fr]">
        <div className="space-y-2">
          {archivo?.vista ? <img src={archivo.vista} alt="Soporte" className="w-full rounded-lg border border-line" />
            : archivo ? <div className="rounded-lg border border-line p-4 text-sm">📄 {archivo.nombre}</div>
            : <div className="rounded-lg border border-dashed border-line p-6 text-center text-xs text-muted">Sin foto. También puedes registrar sin soporte.</div>}
          {archivo && cat.ia && <button className={BOTON + " w-full justify-center"} disabled={leyendo} onClick={() => leerConIA(archivo)}>{leyendo ? "Leyendo…" : "🤖 Leer otra vez con IA"}</button>}
          {lectura && <div className="text-xs text-muted">Confianza de la IA: <b className={lectura.confianza === "alta" ? "text-green" : lectura.confianza === "media" ? "text-amber" : "text-red"}>{lectura.confianza}</b></div>}
        </div>

        <div className="space-y-3">
          {leyendo && <div className="rounded-lg bg-blue/10 p-3 text-sm">🤖 Leyendo el soporte…</div>}
          {lectura && !lectura.es_pago && <div className="rounded-lg bg-red/10 p-3 text-sm">La IA dice que esto no parece un soporte de pago. Revisa antes de registrar.</div>}
          {lectura && lectura.preguntas.length > 0 && (
            <div className="rounded-lg bg-amber/10 p-3 text-sm">
              <div className="font-semibold">Antes de registrar, confirma:</div>
              <ul className="list-disc pl-5">{lectura.preguntas.map((p, i) => <li key={i}>{p}</li>)}</ul>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            {TIPOS.map((t) => (
              <button key={t.id} onClick={() => { setTipo(t.id); setCategoria(""); if (t.id === "anticipo_nomina" && tercero?.grupo !== "Empleado") setTercero(null); }}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${tipo === t.id ? "border-blue/50 bg-blue/15" : "border-line text-muted hover:text-text"}`}>{t.nombre}</button>
            ))}
          </div>
          <div className="text-xs text-muted">{ayuda}</div>

          <div className="grid gap-2 sm:grid-cols-3">
            <label className="text-xs text-muted">Fecha<input type="date" max={hoy} className={CAMPO} value={fecha} onChange={(e) => setFecha(e.target.value)} /></label>
            <label className="text-xs text-muted">Valor<input inputMode="numeric" className={CAMPO} value={valor} placeholder="0" onChange={(e) => setValor(e.target.value.replace(/[^\d]/g, ""))} />
              {Number(valor) > 0 && <span className="text-[11px]">{pesos(Number(valor))}</span>}</label>
            {cat.sucursales.length > 1 && (
              <label className="text-xs text-muted">Sucursal
                <select className={CAMPO} value={sucursal} onChange={(e) => setSucursal(e.target.value)}>{cat.sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select>
              </label>
            )}
            <label className="text-xs text-muted">Centro de costos
              <select className={CAMPO} value={centro} onChange={(e) => setCentro(e.target.value)}>
                <option value="">Elige…</option>
                {centros.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </label>
          </div>

          {tipo !== "transferencia" && (
            <div className="space-y-1">
              <div className="text-xs text-muted">{tipo === "anticipo_nomina" ? "Empleado" : tipo === "ingreso" ? "Quién pagó" : "A quién se le pagó (o a quién se le reembolsa)"}</div>
              {tercero ? (
                <div className="flex items-center gap-2 text-sm"><b>{tercero.nombre}</b><span className="text-xs text-muted">{tercero.grupo}{tercero.identificacion ? ` · ${tercero.identificacion}` : ""}</span>
                  <button className="text-xs text-blue-2 underline" onClick={() => setTercero(null)}>cambiar</button></div>
              ) : (
                <>
                  <div className="flex gap-2">
                    <input className={CAMPO} placeholder="Nombre o NIT / cédula" value={busca} onChange={(e) => setBusca(e.target.value)} />
                    {tipo !== "anticipo_nomina" && <button className={BOTON} onClick={() => buscarClientes(busca)}>Buscar en clientes</button>}
                  </div>
                  {sugeridos.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">{sugeridos.map((t) => (
                      <button key={`${t.grupo}-${t.id}`} className="rounded-md border border-line px-2 py-1 text-xs hover:border-blue" onClick={() => { setTercero(t); setBusca(""); }}>
                        {t.nombre} <span className="text-muted">· {t.grupo}</span></button>
                    ))}</div>
                  )}
                  {lectura?.tercero_nombre && <div className="text-[11px] text-muted">En el soporte: {lectura.tercero_nombre}{lectura.tercero_identificacion ? ` (${lectura.tercero_identificacion})` : ""}. Si no existe en Effi, créalo allá primero.</div>}
                </>
              )}
            </div>
          )}

          {(tipo === "gasto" || tipo === "ingreso") && (
            <label className="block text-xs text-muted">{tipo === "gasto" ? "Tipo de egreso" : "Tipo de ingreso"}
              <select className={CAMPO} value={categoria} onChange={(e) => setCategoria(e.target.value)}>
                <option value="">Elige…</option>
                {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}{c.cuenta_contable ? "" : " (sin cuenta contable)"}</option>)}
              </select>
              {catSel && !catSel.cuenta_contable && <span className="text-[11px] text-amber">Este tipo no tiene cuenta contable en Effi: el documento se crea, pero Effi no podrá hacer su asiento hasta que la contadora le asigne la cuenta.</span>}
            </label>
          )}

          <label className="block text-xs text-muted">Concepto<input className={CAMPO} maxLength={255} value={concepto} placeholder="Ej.: Taxi a la transportadora" onChange={(e) => setConcepto(e.target.value)} /></label>
          <label className="block text-xs text-muted">Observación (opcional)<input className={CAMPO} maxLength={255} value={observacion} onChange={(e) => setObservacion(e.target.value)} /></label>

          {selMedio(medio, setMedio, tipo === "transferencia" ? "Sale por" : tipo === "ingreso" ? "Entró por" : "Se pagó con")}
          {tipo === "transferencia" && selMedio(destino, setDestino, "Llega por")}
          {tipo === "anticipo_nomina" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-xs text-muted">Autoriza<input className={CAMPO} maxLength={80} value={autoriza} onChange={(e) => setAutoriza(e.target.value)} /></label>
              <label className="text-xs text-muted">Se descuenta en cada nómina<input inputMode="numeric" className={CAMPO} value={descuento} placeholder={valor || "Todo el anticipo"} onChange={(e) => setDescuento(e.target.value.replace(/[^\d]/g, ""))} /></label>
            </div>
          )}

          {aviso && <div className={`rounded-lg p-3 text-sm ${aviso.ok ? "bg-green/10 text-green" : "bg-red/10 text-red"}`}>{aviso.texto}</div>}
          <div className="flex flex-wrap gap-2">
            <button className={PRIMARIO} disabled={enviando || leyendo} onClick={registrar}>{enviando ? "Creando en Effi…" : "✅ Registrar en Effi"}</button>
            <button className={BOTON} disabled={enviando} onClick={() => { limpiar(); setAviso(null); }}>Limpiar</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Estado contable en Effi de los documentos del periodo: los que no tienen comprobante contable o les falló.
type Doc = { numero: string; fecha: string; tercero: string; total: number; detalle: string; estado: string };
type EstadoEffi = { ok: boolean; mensaje?: string; documentos: { recurso: string; nombre: string; sin: number; exitoso: number; fracasado: number; pendientes: Doc[]; negado: boolean }[] };

export function EstadoContable({ cuenta, desde, hasta }: { cuenta: string; desde: string; hasta: string }) {
  const [e, setE] = useState<EstadoEffi | null>(null);
  const [cargando, setCargando] = useState(false);
  const [abierto, setAbierto] = useState<string | null>(null);
  async function cargar() {
    setCargando(true);
    setE(await llamar<EstadoEffi>({ accion: "estado", cuenta, desde, hasta }));
    setCargando(false);
  }
  useEffect(() => { setE(null); }, [cuenta, desde, hasta]);

  return (
    <div className="card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold">¿Effi ya contabilizó los documentos?</div>
          <div className="text-xs text-muted">Egresos, ingresos y anticipos del periodo según su estado contable en Effi (comprobante contable automático).</div>
        </div>
        <button className={BOTON} disabled={cargando} onClick={cargar}>{cargando ? "Consultando Effi…" : e ? "Volver a consultar" : "Consultar en Effi"}</button>
      </div>
      {e && !e.ok && <div className="text-sm text-red">{e.mensaje}</div>}
      {e?.ok && (
        <div className="grid gap-3 md:grid-cols-3">
          {e.documentos.map((d) => {
            const pend = d.sin + d.fracasado;
            return (
              <div key={d.recurso} className="rounded-lg border border-line p-3 text-sm space-y-1">
                <div className="font-semibold">{d.nombre}</div>
                {d.negado ? <div className="text-xs text-muted">La API key no tiene permiso para consultarlos.</div> : (
                  <>
                    <div>✅ Con asiento: <b>{d.exitoso}</b></div>
                    <div className={d.sin ? "text-amber" : ""}>⏳ Sin comprobante contable: <b>{d.sin}</b></div>
                    <div className={d.fracasado ? "text-red" : ""}>❌ Comprobante fracasado: <b>{d.fracasado}</b></div>
                    {pend > 0 && <button className="text-xs text-blue-2 underline" onClick={() => setAbierto(abierto === d.recurso ? null : d.recurso)}>{abierto === d.recurso ? "Ocultar" : "Ver cuáles"}</button>}
                    {abierto === d.recurso && (
                      <ul className="mt-1 space-y-1 text-xs">{d.pendientes.map((p) => (
                        <li key={p.numero} className="border-t border-line pt-1"><b>{p.numero}</b> · {p.fecha} · {p.tercero} · {pesos(p.total)}<div className="text-muted">{p.detalle} · {p.estado}</div></li>
                      ))}{pend > d.pendientes.length && <li className="text-muted">… y {pend - d.pendientes.length} más en Effi</li>}</ul>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div className="text-[11px] text-muted">Effi hace el asiento solo si la empresa tiene activo el comprobante contable automático y el tipo de egreso o ingreso, la caja y la cuenta bancaria tienen cuenta contable asignada.</div>
    </div>
  );
}

// Tipos de egreso e ingreso, cajas y cuentas sin cuenta contable: sin ella Effi no puede hacer el asiento automático.
export function ConfigSinCuenta({ cuenta }: { cuenta: string }) {
  const [c, setC] = useState<Catalogos | null>(null);
  const [cargando, setCargando] = useState(false);
  async function revisar() {
    setCargando(true);
    setC(await llamar<Catalogos>({ accion: "catalogos", cuenta }));
    setCargando(false);
  }
  const faltan = c?.ok ? [
    ...c.t_egreso.filter((t) => !t.cuenta_contable).map((t) => `Tipo de egreso: ${t.nombre}`),
    ...c.t_ingreso.filter((t) => !t.cuenta_contable).map((t) => `Tipo de ingreso: ${t.nombre}`),
    ...(c.cajas as (Op & { cuenta_contable?: boolean })[]).filter((x) => x.cuenta_contable === false).map((x) => `Caja: ${x.nombre}`),
    ...(c.cuentas as (Op & { cuenta_contable?: boolean })[]).filter((x) => x.cuenta_contable === false).map((x) => `Cuenta bancaria: ${x.nombre}`),
  ] : [];
  return (
    <div className="card p-4 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold">Configuración contable en Effi</div>
          <div className="text-xs text-muted">Lo que necesita cuenta contable para que el asiento salga solo.</div>
        </div>
        <button className={BOTON} disabled={cargando} onClick={revisar}>{cargando ? "Revisando…" : "Revisar"}</button>
      </div>
      {c && !c.ok && <div className="text-sm text-red">{c.mensaje}</div>}
      {c?.ok && (faltan.length === 0
        ? <div className="text-sm text-green">Todo tiene cuenta contable asignada.</div>
        : <><div className="text-sm text-amber">{faltan.length} sin cuenta contable (se asignan en Effi, normalmente la contadora):</div>
          <ul className="list-disc pl-5 text-xs">{faltan.map((f) => <li key={f}>{f}</li>)}</ul></>)}
    </div>
  );
}

// Solo el dueño: guardar o quitar la clave de Anthropic de la cuenta (queda en Vault; nunca se vuelve a mostrar).
export function ClaveIA({ cuenta, configurada, accion }: {
  cuenta: string; configurada: boolean;
  accion: (prev: { ok: boolean; error?: string; guardada?: boolean } | null, fd: FormData) => Promise<{ ok: boolean; error?: string; guardada?: boolean } | null>;
}) {
  const [estado, enviar, pendiente] = useActionState(accion, null);
  return (
    <details className="card p-4">
      <summary className="cursor-pointer font-semibold">🤖 IA para leer las fotos {configurada ? <span className="text-xs text-green">· configurada</span> : <span className="text-xs text-amber">· sin configurar</span>}</summary>
      <form action={enviar} className="mt-3 space-y-2 text-sm">
        <input type="hidden" name="cuenta" value={cuenta} />
        <p className="text-xs text-muted">Pega una clave de API de Anthropic (empieza por sk-ant-). Se guarda cifrada en Supabase y solo la usa la función que lee los soportes. Cada foto cuesta unos pocos centavos de dólar en tu cuenta de Anthropic.</p>
        <input name="clave" type="password" autoComplete="off" className={CAMPO} placeholder={configurada ? "Clave guardada · pega otra para cambiarla" : "sk-ant-…"} />
        <div className="flex flex-wrap gap-2">
          <button className={PRIMARIO} disabled={pendiente}>Guardar</button>
          {configurada && <button className={BOTON} name="borrar" value="1" disabled={pendiente}>Quitar la clave</button>}
        </div>
        {estado && <div className={estado.ok ? "text-green" : "text-red"}>{estado.ok ? (estado.guardada ? "Clave guardada." : "Clave quitada.") : estado.error}</div>}
      </form>
    </details>
  );
}
