// Reglas puras del registro contable por fotos (sin Deno ni red): qué le pedimos a la IA, cómo se valida lo que
// responde y cómo se arma el documento que se crea en Effi. Las prueba supabase/test/contable-logica.test.ts.
//
// Cada tipo de registro es un documento distinto de Effi:
//   gasto            → comprobante de egreso con "otros egresos" (taxi, almuerzo, caja menor, servicios…): sale de una caja o banco
//   ingreso          → comprobante de ingreso con "otros ingresos" (dinero recibido en efectivo o por banco y su concepto)
//   anticipo_nomina  → anticipo de nómina del empleado (cuenta por cobrar que se descuenta en su nómina)
//   transferencia    → transferencia interna de fondos entre cajas o cuentas propias (Effi la deja pendiente de aprobar en el web)
// El asiento contable no lo hace Effi Connect: Effi genera el comprobante contable automático del documento cuando la
// empresa lo tiene configurado y el tipo de egreso o ingreso tiene cuenta contable (campo est_contable del documento).

export type Json = Record<string, any>;
export const TIPOS = ['gasto', 'ingreso', 'anticipo_nomina', 'transferencia'] as const;
export type Tipo = (typeof TIPOS)[number];
export const NOMBRE_TIPO: Record<Tipo, string> = {
  gasto: 'Comprobante de egreso',
  ingreso: 'Comprobante de ingreso',
  anticipo_nomina: 'Anticipo de nómina',
  transferencia: 'Transferencia de fondos',
};
// Recurso de la API de Effi de cada tipo (también es el nombre que pide adjunto_transaccion).
export const RECURSO: Record<Tipo, string> = {
  gasto: 'egreso', ingreso: 'ingreso', anticipo_nomina: 'anticipo_nomina', transferencia: 'transferencia_interna_dinero',
};
// La transferencia interna no admite adjuntos en Effi.
export const ADMITE_ADJUNTO: Record<Tipo, boolean> = { gasto: true, ingreso: true, anticipo_nomina: true, transferencia: false };

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const txt = (x: unknown) => (x == null ? '' : String(x).trim());
const entero = (x: unknown) => {
  const n = Number(x);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const dinero = (x: unknown) => {
  const n = typeof x === 'number' ? x : Number(String(x ?? '').replace(/[^\d.,-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};

// ───────── Lo que la IA debe leer de la foto ─────────

export type Opcion = { id: string; nombre: string };
export type Opciones = {
  t_egreso: Opcion[];
  t_ingreso: Opcion[];
  cuentas: Opcion[]; // cuentas bancarias (id de api/cuenta)
  cajas: Opcion[]; // "sucursal-id"
  empleados: Opcion[]; // tercero
};

export const ESQUEMA_LECTURA = {
  type: 'object',
  additionalProperties: false,
  required: ['es_pago', 'tipo', 'fecha', 'valor', 'tercero_nombre', 'tercero_identificacion', 'empleado', 'concepto',
    'categoria', 'medio', 'cuenta_origen', 'cuenta_destino', 'referencia', 'confianza', 'preguntas'],
  properties: {
    es_pago: { type: 'boolean', description: 'false si la imagen no es un soporte de pago, recibo, factura o transferencia' },
    tipo: { type: 'string', enum: [...TIPOS], description: 'Documento de Effi que corresponde' },
    fecha: { type: ['string', 'null'], description: 'Fecha del pago, AAAA-MM-DD' },
    valor: { type: ['number', 'null'], description: 'Valor total pagado o recibido, en pesos, sin puntos de miles' },
    tercero_nombre: { type: ['string', 'null'], description: 'A quién se le pagó o quién pagó (persona o empresa)' },
    tercero_identificacion: { type: ['string', 'null'], description: 'NIT o cédula del tercero, solo dígitos, sin dígito de verificación' },
    empleado: { type: ['string', 'null'], description: 'id de la lista de empleados si el pago es a un empleado (reembolso o anticipo); si no, null' },
    concepto: { type: 'string', description: 'Descripción corta del pago, máximo 120 caracteres (p. ej. "Taxi a la transportadora")' },
    categoria: { type: ['string', 'null'], description: 'id del tipo de egreso (gasto) o tipo de ingreso (ingreso) de las listas; null si ninguno encaja' },
    medio: { type: ['string', 'null'], enum: ['efectivo', 'banco', null], description: 'efectivo, o banco si fue transferencia, consignación o pago electrónico' },
    cuenta_origen: { type: ['string', 'null'], description: 'id de la cuenta bancaria propia de donde salió el dinero, si se ve' },
    cuenta_destino: { type: ['string', 'null'], description: 'id de la cuenta bancaria propia a donde llegó el dinero, si se ve' },
    referencia: { type: ['string', 'null'], description: 'Número de aprobación, comprobante o factura que aparece en el soporte' },
    confianza: { type: 'string', enum: ['alta', 'media', 'baja'] },
    preguntas: { type: 'array', items: { type: 'string' }, description: 'Lo que falta saber para registrarlo bien, en preguntas cortas para la persona de contabilidad. Vacío si no falta nada.' },
  },
} as const;

const lista = (titulo: string, xs: Opcion[]) =>
  `${titulo}:\n${xs.length ? xs.slice(0, 200).map((x) => `- ${x.id}: ${x.nombre}`).join('\n') : '- (ninguno)'}`;

export function instrucciones(o: Opciones, hoy: string) {
  return [
    'Eres el auxiliar contable de una empresa colombiana que lleva su contabilidad en Effi ERP.',
    'Te llega la foto de un soporte de pago (recibo, factura, tiquete de taxi, pantallazo de transferencia, consignación, recibo de caja menor).',
    'Lee la imagen y propón cómo registrarla. No inventes datos: si algo no se ve en la imagen, déjalo en null y pregúntalo en "preguntas".',
    'Reglas para el tipo:',
    '- gasto: la empresa pagó algo (taxi, transporte, almuerzo, reembolso de caja menor, servicios, compras pequeñas, pago a un proveedor).',
    '- ingreso: la empresa recibió dinero (en efectivo o por banco). Si no se sabe de qué es el pago, pregúntalo.',
    '- anticipo_nomina: adelanto de salario a un empleado (por ejemplo el anticipo del 15 de cada mes).',
    '- transferencia: movimiento entre dos cuentas o cajas de la misma empresa (no es pago a un tercero).',
    'Si es el reembolso de un gasto que pagó un empleado de su bolsillo, el tipo es gasto, el tercero es el empleado (campo empleado) y la categoría es la del gasto.',
    'En "categoria", "empleado", "cuenta_origen" y "cuenta_destino" usa solo ids de estas listas:',
    lista('Tipos de egreso (para gasto)', o.t_egreso),
    lista('Tipos de ingreso (para ingreso)', o.t_ingreso),
    lista('Cuentas bancarias propias', o.cuentas),
    lista('Empleados', o.empleados),
    `Hoy es ${hoy}. Las fechas van en AAAA-MM-DD; si el soporte trae el año en dos cifras, complétalo.`,
    'Las preguntas y el concepto van en español sencillo.',
  ].join('\n');
}

export type Lectura = {
  es_pago: boolean; tipo: Tipo; fecha: string | null; valor: number | null; tercero_nombre: string | null;
  tercero_identificacion: string | null; empleado: string | null; concepto: string; categoria: string | null;
  medio: 'efectivo' | 'banco' | null; cuenta_origen: string | null; cuenta_destino: string | null;
  referencia: string | null; confianza: 'alta' | 'media' | 'baja'; preguntas: string[];
};

/** Valida lo que respondió la IA contra el esquema y las listas: un id que no está en la lista se descarta. */
export function validarLectura(x: unknown, o: Opciones): Lectura | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Json;
  if (!TIPOS.includes(r.tipo)) return null;
  const de = (v: unknown, xs: Opcion[]) => (xs.some((e) => e.id === txt(v)) ? txt(v) : null);
  const cat = r.tipo === 'gasto' ? o.t_egreso : r.tipo === 'ingreso' ? o.t_ingreso : [];
  const fecha = FECHA.test(txt(r.fecha)) ? txt(r.fecha) : null;
  return {
    es_pago: r.es_pago !== false,
    tipo: r.tipo,
    fecha,
    valor: dinero(r.valor),
    tercero_nombre: txt(r.tercero_nombre).slice(0, 120) || null,
    tercero_identificacion: txt(r.tercero_identificacion).replace(/\D/g, '').slice(0, 20) || null,
    empleado: de(r.empleado, o.empleados),
    concepto: txt(r.concepto).slice(0, 120),
    categoria: de(r.categoria, cat),
    medio: r.medio === 'efectivo' || r.medio === 'banco' ? r.medio : null,
    cuenta_origen: de(r.cuenta_origen, o.cuentas),
    cuenta_destino: de(r.cuenta_destino, o.cuentas),
    referencia: txt(r.referencia).slice(0, 60) || null,
    confianza: ['alta', 'media', 'baja'].includes(r.confianza) ? r.confianza : 'baja',
    preguntas: Array.isArray(r.preguntas) ? r.preguntas.map(txt).filter(Boolean).slice(0, 6) : [],
  };
}

// ───────── Lo que la persona confirma y se crea en Effi ─────────

/** Medio de pago: el medio de Effi, la caja (sucursal-id) y, si el medio es bancario, la cuenta. */
export type Medio = { medio_pago: number; caja: string; cuenta?: number | null };
export type Registro = {
  tipo: Tipo;
  clave: string; // idempotencia: la genera el navegador una vez por foto
  sucursal: number;
  centro_costos?: number | null;
  fecha: string;
  valor: number;
  tercero?: number | null; // código del tercero (empleado, proveedor o cliente)
  tercero_nombre?: string;
  categoria?: number | null; // t_egreso o t_ingreso
  concepto: string;
  observacion?: string;
  medio?: Medio; // gasto, ingreso, anticipo
  destino?: Medio; // transferencia
  autoriza?: string; // anticipo
  descuento_nomina?: number | null; // anticipo: valor fijo que se descuenta en cada nómina (por defecto todo)
};

const caja = (c: string) => {
  const m = /^(\d+)-(\d+)$/.exec(txt(c));
  return m ? { sucursal: Number(m[1]), id: Number(m[2]) } : null;
};
export const CLAVE = /^[A-Za-z0-9._:-]{8,36}$/;

/** Revisa el registro confirmado y arma el cuerpo de la petición a Effi. Devuelve el error en palabras si falta algo. */
export function cuerpoEffi(r: Registro, hoy: string): { ok: true; recurso: string; cuerpo: Json } | { ok: false; error: string } {
  if (!TIPOS.includes(r.tipo)) return { ok: false, error: 'Tipo de registro no válido.' };
  if (!CLAVE.test(txt(r.clave))) return { ok: false, error: 'Falta la clave del registro.' };
  if (!entero(r.sucursal)) return { ok: false, error: 'Elige la sucursal.' };
  if (!FECHA.test(txt(r.fecha))) return { ok: false, error: 'La fecha no es válida.' };
  if (r.fecha > hoy) return { ok: false, error: 'La fecha no puede ser futura.' };
  const valor = dinero(r.valor);
  if (!valor) return { ok: false, error: 'Escribe el valor.' };
  const concepto = txt(r.concepto).slice(0, 255);
  if (!concepto) return { ok: false, error: 'Escribe el concepto.' };
  const observacion = (txt(r.observacion) || concepto).slice(0, 255);
  const cc = entero(r.centro_costos);
  const comun = { sucursal: Number(r.sucursal), ...(cc ? { centro_costos: cc } : {}) };

  if (r.tipo === 'transferencia') {
    const o = r.medio && caja(r.medio.caja), d = r.destino && caja(r.destino.caja);
    if (!r.medio || !o || !entero(r.medio.medio_pago)) return { ok: false, error: 'Elige de dónde sale el dinero (medio y caja).' };
    if (!r.destino || !d || !entero(r.destino.medio_pago)) return { ok: false, error: 'Elige a dónde llega el dinero (medio y caja).' };
    if (`${o.sucursal}-${o.id}-${r.medio.cuenta ?? ''}` === `${d.sucursal}-${d.id}-${r.destino.cuenta ?? ''}`) return { ok: false, error: 'El origen y el destino no pueden ser iguales.' };
    return {
      ok: true, recurso: RECURSO.transferencia,
      cuerpo: {
        fecha_real: r.fecha, total: valor, ...(cc ? { centro_costos: cc } : {}), observacion,
        sucursal_origen: Number(r.sucursal), t_medio_pago_origen: r.medio.medio_pago, sucursal_caja_origen: o.sucursal, caja_origen: o.id,
        ...(entero(r.medio.cuenta) ? { cuenta_origen: Number(r.medio.cuenta) } : {}),
        sucursal_destino: d.sucursal, t_medio_pago_destino: r.destino.medio_pago, sucursal_caja_destino: d.sucursal, caja_destino: d.id,
        ...(entero(r.destino.cuenta) ? { cuenta_destino: Number(r.destino.cuenta) } : {}),
      },
    };
  }

  const m = r.medio && caja(r.medio.caja);
  if (!r.medio || !m || !entero(r.medio.medio_pago)) return { ok: false, error: 'Elige el medio de pago y la caja.' };
  const tercero = entero(r.tercero);
  if (!tercero) return { ok: false, error: r.tipo === 'anticipo_nomina' ? 'Elige el empleado.' : 'Elige el tercero (a quién se le pagó o quién pagó).' };
  const cuenta = entero(r.medio.cuenta);

  if (r.tipo === 'anticipo_nomina') {
    if (!cc) return { ok: false, error: 'Elige el centro de costos.' };
    const autoriza = txt(r.autoriza).slice(0, 80);
    if (!autoriza) return { ok: false, error: 'Escribe quién autoriza el anticipo.' };
    const desc = dinero(r.descuento_nomina) ?? valor;
    if (desc > valor) return { ok: false, error: 'El descuento por nómina no puede ser mayor que el anticipo.' };
    return {
      ok: true, recurso: RECURSO.anticipo_nomina,
      cuerpo: {
        idempotency_key: r.clave, ...comun, fecha_inicio_deuda: r.fecha, empleado: tercero, autoriza, observacion, total: valor,
        t_descuento_nomina: 1, valor_descuento_nomina: desc,
        medios_pago: [{ medio_pago: r.medio.medio_pago, sucursal_caja: m.sucursal, id_caja: m.id, ...(cuenta ? { cuenta } : {}), valor, observacion: concepto.slice(0, 255) }],
      },
    };
  }

  const categoria = entero(r.categoria);
  if (!categoria) return { ok: false, error: r.tipo === 'gasto' ? 'Elige el tipo de egreso.' : 'Elige el tipo de ingreso.' };
  if (r.tipo === 'gasto') {
    return {
      ok: true, recurso: RECURSO.gasto,
      cuerpo: {
        idempotency_key: r.clave, ...comun, fecha_egreso: r.fecha, tercero, observacion,
        otros_egresos: [{ t_egreso: categoria, descripcion: concepto, subtotal: valor }],
        medios_pago: [{ medio_pago: r.medio.medio_pago, sucursal_caja_medio_pago: m.sucursal, id_caja_medio_pago: m.id, ...(cuenta ? { cuenta_medio_pago: cuenta } : {}), valor_medio_pago: valor, observacion_medio_pago: concepto.slice(0, 255) }],
      },
    };
  }
  if (!cc) return { ok: false, error: 'Elige el centro de costos.' };
  // El comprobante de ingreso recibe los medios de pago en arreglos paralelos.
  return {
    ok: true, recurso: RECURSO.ingreso,
    cuerpo: {
      idempotency_key: r.clave, ...comun, fecha_ingreso: r.fecha, tercero, observacion,
      otros_ingresos: [{ t_ingreso: categoria, descripcion: concepto, subtotal: valor }],
      medio_pago: [r.medio.medio_pago], sucursal_caja_medio_pago: [m.sucursal], id_caja_medio_pago: [m.id],
      ...(cuenta ? { cuenta_medio_pago: [cuenta] } : {}), valor_medio_pago: [valor], observacion_medio_pago: [concepto.slice(0, 255)],
    },
  };
}

/** Sucursal e id del documento que Effi devolvió al crearlo (las respuestas traen data, o el registro en la raíz). */
export function documentoCreado(j: Json | null | undefined): { sucursal: number; id: number; numero: string } | null {
  const d = (j?.data && typeof j.data === 'object' ? (Array.isArray(j.data) ? j.data[0] : j.data) : j) as Json | undefined;
  const id = entero(d?.id), sucursal = entero(d?.sucursal ?? d?.sucursal_origen);
  if (!id || !sucursal) return null;
  return { sucursal, id, numero: txt(d?.id_transaccion) || txt(d?.prefijo ? `${d.prefijo}-${d.id}` : d?.id) };
}

/** Título del adjunto en Effi: solo letras sin tilde, números, punto, guion y guion bajo (Effi lo limpia igual). */
export function tituloAdjunto(tipo: Tipo, fecha: string, concepto: string) {
  const base = `Soporte ${fecha} ${concepto}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ñ/gi, 'n');
  return base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').slice(0, 80) || `Soporte_${tipo}`;
}

/** Tipo de archivo aceptado por Effi y por la IA. */
export function tipoArchivo(nombre: string, mime: string): { ext: string; mime: string } | null {
  const ext = txt(nombre).toLowerCase().split('.').pop() ?? '';
  if (mime === 'image/jpeg' || ext === 'jpg' || ext === 'jpeg') return { ext: 'jpg', mime: 'image/jpeg' };
  if (mime === 'image/png' || ext === 'png') return { ext: 'png', mime: 'image/png' };
  if (mime === 'application/pdf' || ext === 'pdf') return { ext: 'pdf', mime: 'application/pdf' };
  return null;
}
export const MAX_ARCHIVO = 5 * 1024 * 1024; // tope de Effi para adjuntos
