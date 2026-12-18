// Excel (.xlsx) mínimo sin dependencias: una hoja, textos y números. Un .xlsx es un ZIP con XML; aquí se arma sin
// comprimir (método "store"), que Excel, Google Sheets y LibreOffice abren igual.

export type Celda = string | number | null | undefined;

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(archivos: { nombre: string; datos: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const partes: Uint8Array[] = [], central: Uint8Array[] = [];
  let pos = 0;
  for (const a of archivos) {
    const nombre = enc.encode(a.nombre), crc = crc32(a.datos), n = a.datos.length;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(12, 0x21, true); // fecha fija: 1980-01-01
    local.setUint32(14, crc, true); local.setUint32(18, n, true); local.setUint32(22, n, true); local.setUint16(26, nombre.length, true);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
    cen.setUint16(14, 0x21, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, n, true); cen.setUint32(24, n, true); cen.setUint16(28, nombre.length, true); cen.setUint32(42, pos, true);
    partes.push(new Uint8Array(local.buffer), nombre, a.datos);
    central.push(new Uint8Array(cen.buffer), nombre);
    pos += 30 + nombre.length + n;
  }
  const tamCentral = central.reduce((s, x) => s + x.length, 0);
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true); fin.setUint16(8, archivos.length, true); fin.setUint16(10, archivos.length, true);
  fin.setUint32(12, tamCentral, true); fin.setUint32(16, pos, true);
  const todo = [...partes, ...central, new Uint8Array(fin.buffer)];
  const out = new Uint8Array(todo.reduce((s, x) => s + x.length, 0));
  let o = 0;
  for (const x of todo) { out.set(x, o); o += x.length; }
  return out;
}

// Caracteres que XML 1.0 no admite se quitan; lo demás se escapa.
const xml = (s: string) => s.replace(/[^\x09\x0A\x0D\x20-퟿-�]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const columna = (i: number) => { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

export type Hoja = { nombre: string; filas: Celda[][] };

/** La primera fila son los títulos. Los números van como número (se pueden sumar en Excel); lo demás, como texto. */
export function crearXlsx(filas: Celda[][], hoja = "Hoja1"): Uint8Array {
  return crearLibro([{ nombre: hoja, filas }]);
}

/** Libro con varias hojas (p. ej. remisiones a anular + consolidado de productos). */
export function crearLibro(hojas: Hoja[]): Uint8Array {
  const enc = new TextEncoder();
  const sheet = (filas: Celda[][]) => filas.map((fila, r) => `<row r="${r + 1}">${fila.map((v, c) => {
    const ref = `${columna(c)}${r + 1}`;
    if (v == null || v === "") return "";
    if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`;
  }).join("")}</row>`).join("");
  const nombres = hojas.map((h, i) => {
    const base = h.nombre.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || `Hoja${i + 1}`;
    return hojas.slice(0, i).some((o) => o.nombre === h.nombre) ? `${base.slice(0, 28)} ${i + 1}` : base;
  });
  const cab = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const f = (nombre: string, texto: string) => ({ nombre, datos: enc.encode(cab + texto) });
  return zip([
    f("[Content_Types].xml", `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`),
    f("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    f("xl/workbook.xml", `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${nombres.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    f("xl/_rels/workbook.xml.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`),
    ...hojas.map((h, i) => f(`xl/worksheets/sheet${i + 1}.xml`, `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheet(h.filas)}</sheetData></worksheet>`)),
  ]);
}

/** Descarga el archivo en el navegador. */
export function descargarXlsx(nombre: string, filas: Celda[][] | Hoja[], hoja?: string) {
  const datos = filas.length && !Array.isArray(filas[0]) ? crearLibro(filas as Hoja[]) : crearXlsx(filas as Celda[][], hoja);
  const url = URL.createObjectURL(new Blob([datos as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url; a.download = nombre.endsWith(".xlsx") ? nombre : `${nombre}.xlsx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
