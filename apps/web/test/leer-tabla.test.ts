import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { guiasDeTabla, leerTabla } from '../src/lib/leer-tabla';
import { crearXlsx } from '../src/lib/xlsx';

const archivo = (datos: Uint8Array | string, nombre: string) => new File([datos as BlobPart], nombre);

describe('consultar guías: leer el archivo que sube logística', () => {
  it('Excel comprimido (hecho en Excel): toma la columna “Número de guía”, con números grandes y ceros a la izquierda', async () => {
    const filas = await leerTabla(archivo(readFileSync(new URL('./fixtures/guias.xlsx', import.meta.url)), 'guias.xlsx'));
    expect(filas[0]).toEqual(['Fecha', 'Cliente', 'Número de guía', 'Teléfono']);
    expect(guiasDeTabla(filas)).toEqual({ guias: ['990000000001', '000123456789'], columna: 'C' });
  });
  it('Excel sin comprimir (el que descarga el panel)', async () => {
    const filas = await leerTabla(archivo(crearXlsx([['Guía', 'Estado'], ['ABC123456', 'x'], [990000000001, 'y']]), 'x.xlsx'));
    expect(guiasDeTabla(filas).guias).toEqual(['ABC123456', '990000000001']);
  });
  it('texto o CSV sin encabezado: la columna que más parece guía', async () => {
    const filas = await leerTabla(archivo('Ana;990000000001;300\nLuis;000123456789;301\n', 'g.csv'));
    expect(guiasDeTabla(filas)).toEqual({ guias: ['990000000001', '000123456789'], columna: 'B' });
    expect(guiasDeTabla(await leerTabla(archivo('990000000001\n\n 000123456789 \n', 'g.txt'))).guias).toEqual(['990000000001', '000123456789']);
  });
});
