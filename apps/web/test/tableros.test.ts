import { describe, expect, it } from 'vitest';
import { primeraRuta, tableroInicio, type Acceso } from '../src/lib/modulos';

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
