"use client";

import { useState, useTransition } from "react";
import { Download, Upload } from "lucide-react";
import { consultarGuias, type FilaConsulta, type ResultadoConsulta } from "@/app/(panel)/tablero/logistica/acciones";
import { guiasDeTabla, leerTabla } from "@/lib/leer-tabla";
import { descargarXlsx, type Celda } from "@/lib/xlsx";

// Logística sube un archivo (Excel, CSV o texto) o pega números de guía, y recibe un Excel con el estado actual de cada
// una según la última lectura de Effi.
const ESTADO: Record<string, string> = {
  PENDIENTE: "Generada sin salir", EN_TRANSITO: "En tránsito", NOVEDAD: "Con novedad", EN_OFICINA: "En oficina",
  ENTREGADO: "Entregada", DEVOLUCION: "Devuelta", INDEMNIZACION: "Indemnización", CANCELADA: "Cancelada", SIN_ESTADO: "Sin estado en Effi",
};
const fecha = (iso: string | null) => (iso ? new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", dateStyle: "short", timeStyle: "short" }).format(new Date(iso)) : "");
const estado = (f: FilaConsulta) => (f.vigencia === "No encontrada" ? "" : f.estado_effi || ESTADO[f.est ?? ""] || f.est || "");

function libro(r: Extract<ResultadoConsulta, { ok: true }>): Celda[][] {
  return [
    ["Guía buscada", "Guía en Effi", "Vigencia", "Estado en Effi", "Estado (resumen)", "Último cambio de estado", "Creada", "Anulada el", "Transportadora", "Dropshipper", "Remisión", "Relación de despacho", "Destinatario", "Ciudad", "Recaudo", "Contenido"],
    ...r.filas.map((f) => [f.buscada, f.guia ?? "", f.vigencia, estado(f), f.vigencia === "No encontrada" ? "" : ESTADO[f.est ?? ""] ?? f.est ?? "", fecha(f.ultimo_cambio), fecha(f.fecha_trans), fecha(f.fecha_anular),
      f.transportadora ?? "", f.dropshipper ?? "", f.remision ?? "", f.relacion ?? "", f.destinatario ?? "", f.ciudad ?? "", f.valor_recaudo != null ? Number(f.valor_recaudo) : null, f.contenido ?? ""]),
  ];
}

export function ConsultarGuias({ cuenta }: { cuenta: string }) {
  const [texto, setTexto] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [res, setRes] = useState<ResultadoConsulta | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [cargando, iniciar] = useTransition();

  const consultar = () => iniciar(async () => {
    setRes(null); setAviso(null);
    try {
      let guias: string[] = [];
      if (archivo) {
        const t = guiasDeTabla(await leerTabla(archivo));
        guias = t.guias;
        if (t.columna) setAviso(`Se leyeron ${guias.length} números de la columna ${t.columna} de “${archivo.name}”.`);
      }
      guias.push(...texto.split(/[\s,;]+/).filter(Boolean));
      const r = await consultarGuias(cuenta, guias);
      setRes(r);
      if (r.ok) descargarXlsx(`estado-guias-${cuenta}-${new Date().toISOString().slice(0, 10)}`, libro(r), "Estado de guías");
    } catch (e) {
      setRes({ ok: false, error: (e as Error).message });
    }
  });

  const r = res?.ok ? res : null;
  const resumen = r ? Object.entries(r.filas.reduce<Record<string, number>>((a, f) => {
    const k = f.vigencia === "Vigente" ? (ESTADO[f.est ?? ""] ?? f.est ?? "—") : f.vigencia;
    a[k] = (a[k] ?? 0) + 1; return a;
  }, {})).sort((a, b) => b[1] - a[1]) : [];

  return (
    <details className="card group overflow-hidden">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 sm:px-5 py-3 select-none">
        <Upload size={16} className="text-muted" />
        <span className="font-semibold text-sm">Consultar estado de guías desde un archivo</span>
        <span className="text-xs text-muted truncate">Sube un Excel, CSV o texto con números de guía y descarga su estado actual en Effi</span>
        <span className="ml-auto text-muted transition-transform group-open:rotate-180" aria-hidden>▾</span>
      </summary>
      <div className="border-t border-line p-4 sm:p-5 space-y-3 text-sm">
        <p className="text-xs text-muted">Si el archivo tiene una columna llamada “Guía” se usa esa; si no, la columna que más parezca números de guía. También puedes pegar números abajo. Máximo 5.000.</p>
        <div className="flex flex-wrap items-start gap-3">
          <input type="file" accept=".xlsx,.csv,.txt,text/plain,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} className="text-xs file:mr-2 file:rounded-full file:border file:border-line file:bg-transparent file:px-3 file:py-1 file:text-xs file:font-semibold" />
          <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={3} placeholder="O pega aquí los números de guía, uno por línea"
            className="min-w-64 flex-1 rounded-lg border border-line bg-transparent px-2 py-1.5 text-xs" />
          <button type="button" onClick={consultar} disabled={cargando || (!archivo && !texto.trim())}
            className="inline-flex items-center gap-1.5 rounded-full bg-blue px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40">
            <Download size={13} /> {cargando ? "Consultando…" : "Consultar y descargar Excel"}
          </button>
        </div>
        {aviso && <p className="text-xs text-muted">{aviso}</p>}
        {res && !res.ok && <p className="text-xs text-red">{res.error}</p>}
        {r && (
          <div className="space-y-2 text-xs">
            <p><b>{r.n_encontradas}</b> de <b>{r.n_buscadas}</b> guías encontradas. Estado según la lectura de Effi del {fecha(r.leida) || "—"}. El Excel se descargó; si no, <button type="button" className="underline" onClick={() => descargarXlsx(`estado-guias-${cuenta}`, libro(r), "Estado de guías")}>descárgalo otra vez</button>.</p>
            <div className="flex flex-wrap gap-2">
              {resumen.map(([k, n]) => <span key={k} className="rounded-full border border-line px-2.5 py-0.5">{k}: <b className="num">{n}</b></span>)}
            </div>
            {r.n_encontradas < r.n_buscadas && <p className="text-muted">“No encontrada” = no está en Effi Connect con ese número para esta cuenta (puede ser de otra empresa o de hace más de 150 días sin releer).</p>}
          </div>
        )}
      </div>
    </details>
  );
}
