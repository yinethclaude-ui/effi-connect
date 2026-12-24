import { describe, expect, it } from 'vitest';
import { cuerpoEffi, documentoCreado, tipoArchivo, tituloAdjunto, validarLectura, type Opciones, type Registro } from '../functions/contable/logica.ts';

const op: Opciones = {
  t_egreso: [{ id: '1', nombre: 'Gastos de administración' }, { id: '7', nombre: 'Transporte' }],
  t_ingreso: [{ id: '2', nombre: 'Otros ingresos' }],
  cuentas: [{ id: '2', nombre: 'Banco …1234' }, { id: '3', nombre: 'Wallet' }],
  cajas: [{ id: '1-1', nombre: 'Principal' }],
  empleados: [{ id: '50', nombre: 'Empleada Uno' }],
};
const base: Registro = {
  tipo: 'gasto', clave: 'cx-prueba-0001', sucursal: 1, centro_costos: 1, fecha: '2026-12-20', valor: 25000, tercero: 50,
  categoria: 7, concepto: 'Taxi a la transportadora', medio: { medio_pago: 1, caja: '1-1' },
};
const HOY = '2026-12-24';

describe('registro contable: lectura de la IA', () => {
  it('descarta ids que no están en las listas y limpia valores', () => {
    const l = validarLectura({
      es_pago: true, tipo: 'gasto', fecha: '2026-12-20', valor: '25.000', tercero_nombre: 'Taxi', tercero_identificacion: '900.123.456-7',
      empleado: '99', concepto: 'Taxi', categoria: '2', medio: 'efectivo', cuenta_origen: '3', cuenta_destino: 'x', referencia: null,
      confianza: 'alta', preguntas: ['¿Quién lo pagó?', ''],
    }, op)!;
    expect(l.valor).toBe(25000);
    expect(l.tercero_identificacion).toBe('9001234567');
    expect(l.empleado).toBeNull(); // 99 no es empleado
    expect(l.categoria).toBeNull(); // 2 es tipo de ingreso, no de egreso
    expect(l.cuenta_origen).toBe('3');
    expect(l.cuenta_destino).toBeNull();
    expect(l.preguntas).toEqual(['¿Quién lo pagó?']);
  });
  it('rechaza un tipo desconocido y una fecha mal escrita queda en null', () => {
    expect(validarLectura({ tipo: 'factura' }, op)).toBeNull();
    expect(validarLectura({ tipo: 'ingreso', fecha: '20/12/2026', confianza: 'x' }, op)).toMatchObject({ fecha: null, confianza: 'baja' });
  });
});

describe('registro contable: documento para Effi', () => {
  it('gasto → comprobante de egreso con otros egresos y el medio en objetos', () => {
    const r = cuerpoEffi(base, HOY);
    expect(r.ok && r.recurso).toBe('egreso');
    if (!r.ok) return;
    expect(r.cuerpo).toMatchObject({
      idempotency_key: 'cx-prueba-0001', sucursal: 1, centro_costos: 1, fecha_egreso: '2026-12-20', tercero: 50,
      otros_egresos: [{ t_egreso: 7, descripcion: 'Taxi a la transportadora', subtotal: 25000 }],
      medios_pago: [{ medio_pago: 1, sucursal_caja_medio_pago: 1, id_caja_medio_pago: 1, valor_medio_pago: 25000 }],
    });
  });
  it('ingreso → arreglos paralelos de medios de pago y cuenta bancaria', () => {
    const r = cuerpoEffi({ ...base, tipo: 'ingreso', categoria: 2, medio: { medio_pago: 5, caja: '1-1', cuenta: 2 } }, HOY);
    expect(r.ok && r.cuerpo).toMatchObject({ fecha_ingreso: '2026-12-20', otros_ingresos: [{ t_ingreso: 2 }], medio_pago: [5], id_caja_medio_pago: [1], cuenta_medio_pago: [2], valor_medio_pago: [25000] });
  });
  it('anticipo de nómina: descuento fijo, por defecto todo el valor; no más que el anticipo', () => {
    const a = { ...base, tipo: 'anticipo_nomina' as const, categoria: null, autoriza: 'Gerente' };
    const r = cuerpoEffi(a, HOY);
    expect(r.ok && r.cuerpo).toMatchObject({ empleado: 50, fecha_inicio_deuda: '2026-12-20', t_descuento_nomina: 1, valor_descuento_nomina: 25000, medios_pago: [{ sucursal_caja: 1, id_caja: 1 }] });
    expect(cuerpoEffi({ ...a, descuento_nomina: 30000 }, HOY).ok).toBe(false);
    expect(cuerpoEffi({ ...a, autoriza: ' ' }, HOY).ok).toBe(false);
  });
  it('transferencia: origen y destino distintos, sin idempotency_key de Effi', () => {
    const t = { ...base, tipo: 'transferencia' as const, tercero: null, medio: { medio_pago: 5, caja: '1-1', cuenta: 2 }, destino: { medio_pago: 5, caja: '1-1', cuenta: 3 } };
    const r = cuerpoEffi(t, HOY);
    expect(r.ok && r.recurso).toBe('transferencia_interna_dinero');
    expect(r.ok && r.cuerpo).toMatchObject({ total: 25000, cuenta_origen: 2, cuenta_destino: 3, sucursal_caja_destino: 1, caja_destino: 1 });
    expect(r.ok && 'idempotency_key' in r.cuerpo).toBe(false);
    expect(cuerpoEffi({ ...t, destino: { medio_pago: 5, caja: '1-1', cuenta: 2 } }, HOY).ok).toBe(false);
  });
  it('pide lo que falta en palabras: fecha futura, sin tercero, sin tipo de egreso, sin medio', () => {
    const err = (r: ReturnType<typeof cuerpoEffi>) => (r.ok ? '' : r.error);
    expect(err(cuerpoEffi({ ...base, fecha: '2026-12-25' }, HOY))).toMatch(/futura/);
    expect(err(cuerpoEffi({ ...base, tercero: null }, HOY))).toMatch(/tercero/);
    expect(err(cuerpoEffi({ ...base, categoria: null }, HOY))).toMatch(/tipo de egreso/);
    expect(err(cuerpoEffi({ ...base, medio: undefined }, HOY))).toMatch(/medio/);
    expect(err(cuerpoEffi({ ...base, valor: 0 }, HOY))).toMatch(/valor/);
    expect(err(cuerpoEffi({ ...base, clave: 'x' }, HOY))).toMatch(/clave/);
  });
});

describe('registro contable: respuesta de Effi y adjunto', () => {
  it('lee sucursal, id y número del documento creado', () => {
    expect(documentoCreado({ ok: true, data: { sucursal: '1', id: '14', id_transaccion: 'PPAL-14' } })).toEqual({ sucursal: 1, id: 14, numero: 'PPAL-14' });
    expect(documentoCreado({ ok: true, data: [{ sucursal: 1, id: 3, prefijo: 'PPAL' }] })).toEqual({ sucursal: 1, id: 3, numero: 'PPAL-3' });
    expect(documentoCreado({ ok: false })).toBeNull();
  });
  it('título del adjunto sin tildes ni símbolos y tipos de archivo aceptados', () => {
    expect(tituloAdjunto('gasto', '2026-12-20', 'Almuerzo reunión ñandú')).toBe('Soporte_2026-12-20_Almuerzo_reunion_nandu');
    expect(tipoArchivo('foto.HEIC', 'image/heic')).toBeNull();
    expect(tipoArchivo('x.jpg', '')).toEqual({ ext: 'jpg', mime: 'image/jpeg' });
    expect(tipoArchivo('x', 'application/pdf')).toEqual({ ext: 'pdf', mime: 'application/pdf' });
  });
});
