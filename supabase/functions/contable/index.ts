// contable: registro administrativo y contable a partir de fotos de soportes de pago.
//
// POST /functions/v1/contable   (Authorization: Bearer <sesión de quien tenga el tablero administrativo y contable>)
//   { accion: "catalogos", cuenta }            → sucursales, centros de costos, cajas, cuentas bancarias, medios de pago,
//                                                tipos de egreso e ingreso, empleados y proveedores (de Effi, en vivo)
//   { accion: "buscar_tercero", cuenta, texto } → clientes de Effi por nombre o número de identificación
//   { accion: "leer", cuenta, archivo: {base64, mime, nombre}, opciones } → la IA lee la foto y propone el registro
//   { accion: "registrar", cuenta, registro, archivo?, ia? } → crea el documento en Effi (con idempotency_key) y le
//                                                adjunta la foto; queda en contable_registros con lo enviado y lo respondido
//   { accion: "estado", cuenta, desde, hasta } → estado contable de egresos, ingresos y anticipos del periodo en Effi
//                                                (sin comprobante, exitoso, fracasado) y tipos sin cuenta contable
//
// La IA usa la clave de Anthropic de la cuenta (Vault, ia_api_key_<cuenta>); sin clave, el registro se llena a mano.
// La API key de Effi y la de la IA nunca salen de aquí. Las reglas puras están en logica.ts.

import Anthropic from 'npm:@anthropic-ai/sdk@1.18.0';
import {
  ADMITE_ADJUNTO, ESQUEMA_LECTURA, MAX_ARCHIVO, NOMBRE_TIPO, RECURSO, cuerpoEffi, documentoCreado, instrucciones,
  tipoArchivo, tituloAdjunto, validarLectura, type Json, type Opciones, type Registro,
} from './logica.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_ENV = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const EFFI_API = 'https://effi.com.co/api';
const MIN_GAP_MS = 560; // 120 peticiones/min por API key
const MAX_PAGINAS = 10;
const MODELO = 'claude-opus-5-6';
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-client-info',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const txt = (x: unknown) => (x == null ? '' : String(x).trim());

async function rpc(fn: string, body: unknown, token = SERVICE_KEY, apikey = SERVICE_KEY) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${fn} HTTP ${res.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

class Effi {
  private ultima = 0;
  constructor(private key: string) {}
  private async turno() {
    const espera = this.ultima + MIN_GAP_MS - Date.now();
    if (espera > 0) await sleep(espera);
    this.ultima = Date.now();
  }
  async get(recurso: string, params: Record<string, string | number>): Promise<{ status: number; j: Json }> {
    for (let intento = 0; ; intento++) {
      await this.turno();
      const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
      const res = await fetch(`${EFFI_API}/${recurso}?${qs}`, { headers: { Authorization: `Bearer ${this.key}`, Accept: 'application/json' } });
      if (res.status === 429 && intento < 3) { await sleep(Math.min(Number(res.headers.get('retry-after') || 5), 20) * 1000); continue; }
      if (res.status >= 500 && intento < 2) { await sleep(2000); continue; }
      return { status: res.status, j: await res.json().catch(() => ({})) };
    }
  }
  async post(recurso: string, cuerpo: Json): Promise<{ status: number; ok: boolean; j: Json }> {
    await this.turno();
    const res = await fetch(`${EFFI_API}/${recurso}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
    const t = await res.text();
    let j: Json;
    try { j = JSON.parse(t); } catch { j = { mensaje: t.slice(0, 300) }; }
    return { status: res.status, ok: res.ok && j?.ok !== false, j };
  }
  async todo(recurso: string, params: Record<string, string | number> = {}) {
    const filas: Json[] = [];
    let paginas = 1;
    for (let p = 1; p <= paginas && p <= MAX_PAGINAS; p++) {
      const { status, j } = await this.get(recurso, { ...params, por_pagina: 100, pagina: p });
      if (status === 401 || status === 403) return { filas, negado: true };
      if (j?.ok !== true) throw new Error(`Effi ${recurso} HTTP ${status}: ${txt(j?.mensaje).slice(0, 160)}`);
      filas.push(...(j.data ?? []));
      paginas = Number(j.paginacion?.total_paginas) || 1;
    }
    return { filas, negado: false };
  }
}

const vigente = (r: Json) => txt(r.vigente) !== '0';
const ultimos = (s: unknown) => { const t = txt(s); return t.length > 4 ? `…${t.slice(-4)}` : t; };

async function catalogos(api: Effi, cuenta: string) {
  const negados: string[] = [];
  const leer = async (recurso: string, params: Record<string, string | number> = {}) => {
    const r = await api.todo(recurso, params).catch((e) => { negados.push(`${recurso}: ${(e as Error).message}`); return { filas: [], negado: false }; });
    if (r.negado) negados.push(recurso);
    return r.filas.filter(vigente);
  };
  const sucursales = await leer('sucursal');
  const centros = await leer('centro_costos');
  const cajas = await leer('caja');
  const cuentas = await leer('cuenta');
  const medios = await leer('medio_pago');
  const t_egreso = await leer('t_egreso');
  const t_ingreso = await leer('t_ingreso');
  const empleados = await leer('empleado');
  const proveedores = await leer('proveedor');
  const ia = await rpc('contable_ia_key', { p_cuenta: cuenta }).then((k) => !!k).catch(() => false);
  return {
    ok: true, ia, negados,
    sucursales: sucursales.map((s) => ({ id: txt(s.id), nombre: txt(s.nombre) || `Sucursal ${s.id}` })),
    centros: centros.filter((c) => !Number(c.cant_hijos_vigentes)).map((c) => ({ id: txt(c.id), nombre: txt(c.nombre), ingresos: txt(c.ingresos) === '1' })),
    cajas: cajas.map((c) => ({ id: `${txt(c.sucursal)}-${txt(c.id)}`, nombre: txt(c.nombre), abierta: txt(c.est_caja) === '1', autorizada: c.autorizada !== false, cuenta_contable: !!txt(c.cuenta_contable) })),
    cuentas: cuentas.map((c) => ({ id: txt(c.id), nombre: `${txt(c.nombre_banco)} ${ultimos(c.numero)}`.trim(), cuenta_contable: !!txt(c.cuenta_contable) })),
    medios: medios.filter((m) => txt(m.dinero) === '1').map((m) => ({ id: txt(m.id), nombre: txt(m.tipo), efectivo: txt(m.efectivo) === '1', banco: txt(m.banco) === '1' })),
    t_egreso: t_egreso.map((t) => ({ id: txt(t.id), nombre: txt(t.tipo), cuenta_contable: !!txt(t.cuenta_contable) })),
    t_ingreso: t_ingreso.map((t) => ({ id: txt(t.id), nombre: txt(t.tipo), cuenta_contable: !!txt(t.cuenta_contable) })),
    empleados: empleados.map((e) => ({ id: txt(e.tercero), nombre: txt(e.nombre), identificacion: txt(e.id), nomina: txt(e.nomina) === '1' })),
    proveedores: proveedores.map((p) => ({ id: txt(p.tercero), nombre: txt(p.nombre), identificacion: txt(p.id) })),
  };
}

async function buscarTercero(api: Effi, texto: string) {
  const t = texto.trim().slice(0, 60);
  if (t.length < 3) return { ok: true, terceros: [] };
  const filtro: Record<string, string> = /^\d+$/.test(t) ? { numero: t } : { nombre: t };
  const { status, j } = await api.get('cliente', { ...filtro, por_pagina: 20, pagina: 1 });
  if (j?.ok !== true) return { ok: false, mensaje: `Effi respondió ${status}: ${txt(j?.mensaje).slice(0, 160)}` };
  return { ok: true, terceros: (j.data ?? []).map((c: Json) => ({ id: txt(c.tercero), nombre: txt(c.nombre), identificacion: txt(c.id) })) };
}

function opcionesSeguras(o: Json): Opciones {
  const l = (x: unknown) => (Array.isArray(x) ? x : []).slice(0, 300).map((e: Json) => ({ id: txt(e?.id).slice(0, 20), nombre: txt(e?.nombre).slice(0, 100) })).filter((e) => e.id);
  return { t_egreso: l(o?.t_egreso), t_ingreso: l(o?.t_ingreso), cuentas: l(o?.cuentas), cajas: l(o?.cajas), empleados: l(o?.empleados) };
}

async function leerFoto(cuenta: string, archivo: Json, opciones: Opciones, hoy: string) {
  const key: string | null = await rpc('contable_ia_key', { p_cuenta: cuenta });
  if (!key) return { ok: false, mensaje: 'La IA no está configurada para esta cuenta. Llena los datos a mano o pide al dueño que guarde la clave de Anthropic.' };
  const tipo = tipoArchivo(txt(archivo?.nombre), txt(archivo?.mime));
  const datos = txt(archivo?.base64).replace(/^data:[^,]*,/, '');
  if (!tipo || !datos) return { ok: false, mensaje: 'Sube una foto (JPG o PNG) o un PDF.' };
  if (datos.length * 0.75 > MAX_ARCHIVO) return { ok: false, mensaje: 'El archivo pasa de 5 MB.' };

  const client = new Anthropic({ apiKey: key });
  const soporte = tipo.mime === 'application/pdf'
    ? { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: datos } }
    : { type: 'image' as const, source: { type: 'base64' as const, media_type: tipo.mime as 'image/jpeg' | 'image/png', data: datos } };
  const r = await client.beta.messages.create({
    model: MODELO,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA_LECTURA as unknown as Record<string, unknown> } },
    system: instrucciones(opciones, hoy),
    messages: [{ role: 'user', content: [soporte, { type: 'text', text: 'Lee este soporte y propón el registro.' }] }],
  });
  if (r.stop_reason === 'refusal') return { ok: false, mensaje: 'La IA no quiso leer este archivo. Llena los datos a mano.' };
  if (r.stop_reason !== 'end_turn') return { ok: false, mensaje: 'La IA no terminó de leer el soporte. Intenta de nuevo o llena los datos a mano.' };
  const texto = r.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  let bruto: unknown = null;
  try { bruto = JSON.parse(texto); } catch { /* respuesta inválida */ }
  const lectura = validarLectura(bruto, opciones);
  if (!lectura) return { ok: false, mensaje: 'No se pudo entender la respuesta de la IA. Llena los datos a mano.' };
  return { ok: true, lectura };
}

async function registrar(api: Effi, cuenta: string, usuario: string | null, b: Json, hoy: string) {
  const r = b.registro as Registro;
  const plan = cuerpoEffi(r, hoy);
  if (!plan.ok) return { ok: false, mensaje: plan.error };

  // Si ya se creó con esta clave, no se repite (la transferencia de Effi no tiene idempotency_key propia).
  const previo: Json | null = await rpc('contable_registro_por_clave', { p_clave: r.clave });
  if (previo?.estado === 'creado') return { ok: true, repetido: true, registro: previo };

  const res = await api.post(plan.recurso, plan.cuerpo);
  const creado = res.ok || res.status === 409;
  const doc = creado ? documentoCreado(res.j) : null;
  let adjunto = false, aviso: string | null = null;
  const archivo = b.archivo as Json | undefined;
  if (creado && doc && ADMITE_ADJUNTO[r.tipo] && archivo?.base64) {
    const t = tipoArchivo(txt(archivo.nombre), txt(archivo.mime));
    if (t) {
      const a = await api.post('adjunto_transaccion', {
        transaccion: RECURSO[r.tipo], sucursal: doc.sucursal, id: doc.id, titulo: tituloAdjunto(r.tipo, r.fecha, r.concepto),
        nombre_archivo: `soporte.${t.ext}`, archivo_base64: txt(archivo.base64).replace(/^data:[^,]*,/, ''),
      });
      adjunto = a.ok;
      if (!a.ok) aviso = `El documento quedó creado pero la foto no se pudo adjuntar: ${txt(a.j?.mensaje).slice(0, 160)}`;
    }
  } else if (creado && !doc) aviso = 'Effi creó el documento pero no devolvió su número; búscalo en Effi.';

  const fila = await rpc('contable_registrar', {
    p: {
      cuenta, clave: r.clave, creado_por: usuario, tipo: r.tipo, estado: creado ? 'creado' : 'error', fecha: r.fecha,
      tercero: txt(r.tercero_nombre).slice(0, 120) || null, concepto: txt(r.concepto).slice(0, 255), valor: Number(r.valor),
      documento: doc?.numero ?? null, effi_sucursal: doc?.sucursal ?? null, effi_id: doc?.id ?? null, adjunto,
      ia: b.ia ?? null, enviado: plan.cuerpo, respuesta: res.j, error: creado ? aviso : txt(res.j?.mensaje).slice(0, 500) || `Effi respondió ${res.status}`,
    },
  });
  if (!creado) return { ok: false, mensaje: `Effi no lo aceptó: ${txt(res.j?.mensaje).slice(0, 300) || `respuesta ${res.status}`}`, registro: fila };
  const que = NOMBRE_TIPO[r.tipo];
  return {
    ok: true, registro: fila, aviso,
    mensaje: r.tipo === 'transferencia'
      ? `${que} creada${doc ? ` (${doc.numero})` : ''}. Queda pendiente de aprobar en Effi (Transferencias de fondos).`
      : `${que} creado${doc ? ` (${doc.numero})` : ''}${adjunto ? ' con la foto adjunta' : ''}.`,
  };
}

const ESTADOS = [
  { est: 1, clave: 'sin' },
  { est: 3, clave: 'exitoso' },
  { est: 4, clave: 'fracasado' },
] as const;

async function estado(api: Effi, desde: string, hasta: string) {
  const recursos = [
    { recurso: 'egreso', nombre: 'Comprobantes de egreso' },
    { recurso: 'ingreso', nombre: 'Comprobantes de ingreso' },
    { recurso: 'anticipo_nomina', nombre: 'Anticipos de nómina' },
  ];
  const out: Json[] = [];
  for (const r of recursos) {
    const fila: Json = { recurso: r.recurso, nombre: r.nombre, sin: 0, exitoso: 0, fracasado: 0, pendientes: [] as Json[], negado: false };
    for (const e of ESTADOS) {
      const { status, j } = await api.get(r.recurso, { desde, hasta, vigente: 1, est_contable: e.est, por_pagina: e.est === 3 ? 1 : 30, pagina: 1 });
      if (status === 401 || status === 403) { fila.negado = true; break; }
      if (j?.ok !== true) continue;
      fila[e.clave] = Number(j.paginacion?.total) || 0;
      if (e.est !== 3) {
        for (const d of j.data ?? []) {
          fila.pendientes.push({
            numero: txt(d.id_transaccion) || `${txt(d.prefijo)}-${txt(d.id)}`, fecha: txt(d.fecha_egreso ?? d.fecha_ingreso ?? d.fecha_inicio_deuda ?? d.fecha_trans).slice(0, 10),
            tercero: txt(d.nombre_tercero ?? d.nombre_empleado ?? [d.nombres, d.apellidos].filter(Boolean).join(' ')), total: Number(d.total) || 0,
            detalle: txt(d.t_egreso_detalle ?? d.t_ingreso_detalle ?? d.descripcion_detalle ?? d.observacion).slice(0, 80), estado: txt(d.estado_contable),
          });
        }
      }
    }
    out.push(fila);
  }
  return { ok: true, desde, hasta, documentos: out };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { ok: false, mensaje: 'Solo POST' });
  try {
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    const ANON_KEY = req.headers.get('apikey') || ANON_ENV;
    const b: Json = await req.json().catch(() => ({}));
    const cuenta = txt(b.cuenta);
    // Permiso con la sesión de la persona (no con la llave de servicio).
    const visibles: string[] | null = token ? await rpc('app_cuentas_visibles_en', { p_modulos: ['tablero_contable'] }, token, ANON_KEY).catch(() => null) : null;
    if (!visibles?.includes(cuenta)) return json(403, { ok: false, mensaje: 'No tienes el tablero administrativo y contable de esa cuenta.' });
    const keys: { slug: string; api_key: string }[] = await rpc('effi_get_api_keys', {});
    const key = keys.find((k) => k.slug === cuenta)?.api_key;
    if (!key) return json(400, { ok: false, mensaje: 'Esa cuenta de Effi no está conectada o está pausada.' });
    const api = new Effi(key);
    const hoy = new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10); // Colombia (UTC-5)

    switch (b.accion) {
      case 'catalogos': return json(200, await catalogos(api, cuenta));
      case 'buscar_tercero': return json(200, await buscarTercero(api, txt(b.texto)));
      case 'leer': return json(200, await leerFoto(cuenta, b.archivo ?? {}, opcionesSeguras(b.opciones ?? {}), hoy));
      case 'registrar': {
        const usuario = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` } })
          .then((r) => r.json()).then((u) => u?.email ?? null).catch(() => null);
        return json(200, await registrar(api, cuenta, usuario, b, hoy));
      }
      case 'estado': {
        if (!FECHA.test(txt(b.desde)) || !FECHA.test(txt(b.hasta)) || b.desde > b.hasta) return json(400, { ok: false, mensaje: 'Fechas no válidas.' });
        return json(200, await estado(api, b.desde, b.hasta));
      }
      default: return json(400, { ok: false, mensaje: 'Acción no válida.' });
    }
  } catch (e) {
    console.error('contable', e);
    return json(500, { ok: false, mensaje: String(e instanceof Error ? e.message : e).slice(0, 300) });
  }
});
