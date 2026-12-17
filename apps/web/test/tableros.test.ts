import { describe, expect, it } from 'vitest';
import { primeraRuta, tableroInicio, type Acceso } from '../src/lib/modulos';
import { leerPeriodo, textoRango } from '../src/lib/periodo-tablero';

const empleado = (modulos: string[]): Acceso => ({ rol: 'empleado', activo: true, modulos, fide: 'oculto' });

describe('tableros por rol: pantalla de inicio', () => {
  it('cada empleado entra a su tablero; gerencia gana si tiene varios', () => {
    expect(tableroInicio(empleado(['guias', 'tablero_logistica']))).toBe('/tablero/logistica');
    expect(tableroInicio(empleado(['tablero_comercial']))).toBe('/tablero/comercial');
    expect(tableroInicio(empleado(['resumen', 'tablero_logistica', 'tablero_gerencia']))).toBe('/tablero/gerencia');
    expect(primeraRuta(empleado(['novedades', 'tablero_comercial']))).toBe('/tablero/comercial');
  });
  it('sin tablero todo sigue igual, y el dueño sigue entrando a Datos', () => {
    expect(tableroInicio(empleado(['guias']))).toBeNull();
    expect(primeraRuta(empleado(['guias']))).toBe('/guias');
    expect(primeraRuta({ rol: 'owner', activo: true, modulos: [], fide: 'oculto' })).toBe('/');
  });
});

describe('tableros: periodo de gerencia', () => {
  const hoy = '2026-12-17';
  it('sin nada es este mes; los atajos dan sus fechas', () => {
    expect(leerPeriodo({}, hoy)).toEqual({ id: 'mes', desde: '2026-12-01', hasta: hoy, label: 'Este mes' });
    expect(leerPeriodo({ p: '7d' }, hoy)).toMatchObject({ id: '7d', desde: '2026-12-11', hasta: hoy });
    expect(leerPeriodo({ p: 'mes_ant' }, hoy)).toMatchObject({ desde: '2026-11-01', hasta: '2026-11-30' });
  });
  it('fechas que coinciden con un atajo usan el atajo; las demás son rango personalizado', () => {
    expect(leerPeriodo({ d: '2026-12-16', h: '2026-12-16' }, hoy).id).toBe('ayer');
    expect(leerPeriodo({ d: '2026-12-08', h: '2026-12-14' }, hoy)).toEqual({ id: 'rango', desde: '2026-12-08', hasta: '2026-12-14', label: '8 dic al 14 dic' });
    expect(leerPeriodo({ d: '2026-12-20', h: '2026-12-10' }, hoy)).toMatchObject({ id: 'rango', desde: '2026-12-10', hasta: hoy });
    expect(leerPeriodo({ d: '2026-12-05' }, hoy)).toMatchObject({ desde: '2026-12-05', hasta: '2026-12-05' });
    expect(textoRango('2025-12-20', '2026-01-05')).toBe('20 dic 2025 al 5 ene 2026');
  });
});
