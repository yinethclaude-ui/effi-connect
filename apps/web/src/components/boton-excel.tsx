"use client";

import { Download } from "lucide-react";
import { descargarXlsx, type Celda } from "@/lib/xlsx";

// Descarga una lista del tablero en Excel (se arma en el navegador con las filas que ya trajo la página).
export function BotonExcel({ nombre, hoja, filas }: { nombre: string; hoja: string; filas: Celda[][] }) {
  return (
    <button type="button" disabled={filas.length < 2} onClick={() => descargarXlsx(nombre, filas, hoja)}
      className="inline-flex items-center gap-1.5 rounded-full border border-green/50 px-3 py-1 text-xs font-semibold text-green hover:bg-green/10 disabled:opacity-40">
      <Download size={13} /> Descargar Excel
    </button>
  );
}
