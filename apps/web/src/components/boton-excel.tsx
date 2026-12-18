"use client";

import { Download } from "lucide-react";
import { descargarXlsx, type Celda, type Hoja } from "@/lib/xlsx";

// Descarga una lista del tablero en Excel (se arma en el navegador con las filas que ya trajo la página).
// Con "hojas", un libro de varias hojas (la primera manda para habilitar el botón).
export function BotonExcel({ nombre, hoja, filas, hojas }: { nombre: string; hoja?: string; filas?: Celda[][]; hojas?: Hoja[] }) {
  const vacio = hojas ? (hojas[0]?.filas.length ?? 0) < 2 : (filas?.length ?? 0) < 2;
  return (
    <button type="button" disabled={vacio} onClick={() => (hojas ? descargarXlsx(nombre, hojas) : descargarXlsx(nombre, filas ?? [], hoja))}
      className="inline-flex items-center gap-1.5 rounded-full border border-green/50 px-3 py-1 text-xs font-semibold text-green hover:bg-green/10 disabled:opacity-40">
      <Download size={13} /> Descargar Excel
    </button>
  );
}
