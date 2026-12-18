// Lee una tabla de un archivo que sube el usuario, en el navegador y sin dependencias:
// - .xlsx: es un ZIP con XML; se descomprime con DecompressionStream y se lee la primera hoja.
// - .txt / .csv: una fila por línea, columnas separadas por coma, punto y coma o tabulador.
// Devuelve filas de textos.

async function descomprimir(datos: Uint8Array, metodo: number): Promise<Uint8Array> {
  if (metodo === 0) return datos;
  const ds = new DecompressionStream("deflate-raw");
  const flujo = new Blob([datos as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(flujo).arrayBuffer());
}

async function archivosZip(buf: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const v = new DataView(buf), b = new Uint8Array(buf), out = new Map<string, Uint8Array>();
  let fin = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) if (v.getUint32(i, true) === 0x06054b50) { fin = i; break; }
  if (fin < 0) throw new Error("El archivo no es un Excel (.xlsx) válido.");
  const n = v.getUint16(fin + 10, true);
  let p = v.getUint32(fin + 16, true);
  const dec = new TextDecoder();
  for (let k = 0; k < n; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const metodo = v.getUint16(p + 10, true), tam = v.getUint32(p + 20, true);
    const ln = v.getUint16(p + 28, true), le = v.getUint16(p + 30, true), lc = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const nombre = dec.decode(b.subarray(p + 46, p + 46 + ln));
    if (/^xl\/(sharedStrings\.xml|worksheets\/sheet\d+\.xml|workbook\.xml)$/.test(nombre)) {
      const ini = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
      out.set(nombre, await descomprimir(b.subarray(ini, ini + tam), metodo));
    }
    p += 46 + ln + le + lc;
  }
  return out;
}

const xml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d))).replace(/&amp;/g, "&");
const col = (ref: string) => [...ref.replace(/\d+/g, "")].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;
// 2.40068498635E+11 → "240068498635"
const numero = (s: string) => (/e/i.test(s) && Number.isFinite(Number(s)) && Number.isInteger(Number(s)) ? BigInt(Number(s)).toString() : s);

async function leerXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const f = await archivosZip(buf);
  const dec = new TextDecoder();
  const compartidos = [...dec.decode(f.get("xl/sharedStrings.xml") ?? new Uint8Array()).matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => xml([...m[1]!.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  const hoja = [...f.keys()].filter((k) => k.includes("worksheets/")).sort()[0];
  if (!hoja) throw new Error("El Excel no tiene hojas.");
  const filas: string[][] = [];
  for (const r of dec.decode(f.get(hoja)).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const fila: string[] = [];
    for (const c of r[1]!.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1]!, cuerpo = c[2] ?? "";
      const ref = /r="([A-Z]+)\d+"/.exec(attrs)?.[1];
      const t = /t="(\w+)"/.exec(attrs)?.[1];
      const val = /<v>([\s\S]*?)<\/v>/.exec(cuerpo)?.[1];
      const texto = t === "s" ? compartidos[Number(val)] ?? "" : t === "inlineStr" ? xml([...cuerpo.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join("")) : val != null ? numero(xml(val)) : "";
      fila[ref ? col(ref) : fila.length] = texto;
    }
    filas.push(Array.from(fila, (x) => x ?? ""));
  }
  return filas;
}

function leerTexto(s: string): string[][] {
  return s.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(/[,;\t]/).map((x) => x.trim().replace(/^"|"$/g, "")));
}

export async function leerTabla(archivo: File): Promise<string[][]> {
  const buf = await archivo.arrayBuffer();
  const b = new Uint8Array(buf);
  if (b[0] === 0x50 && b[1] === 0x4b) return leerXlsx(buf);
  if (/\.xls$/i.test(archivo.name)) throw new Error("Ese es un Excel antiguo (.xls). Guárdalo como .xlsx o .csv y vuelve a subirlo.");
  return leerTexto(new TextDecoder().decode(buf));
}

// Números de guía de una tabla: si alguna columna se llama "guía", esa; si no, la columna con más valores que parecen
// número de guía (6 a 30 letras o números con al menos 6 dígitos).
const pareceGuia = (s: string) => /^[A-Za-z0-9-]{6,30}$/.test(s.replace(/\s/g, "")) && (s.match(/\d/g)?.length ?? 0) >= 6;
export function guiasDeTabla(filas: string[][]): { guias: string[]; columna: string } {
  const ancho = Math.max(0, ...filas.map((f) => f.length));
  const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  let c = -1, conEncabezado = false;
  for (let i = 0; i < Math.min(5, filas.length) && c < 0; i++) {
    const k = filas[i]!.findIndex((x) => /^(n(o|ro|umero)?\.?\s*(de\s*)?)?guias?$|^guia\b/.test(norm(x ?? "")));
    if (k >= 0) { c = k; conEncabezado = true; filas = filas.slice(i + 1); }
  }
  if (c < 0) {
    let mejor = 0;
    for (let k = 0; k < ancho; k++) {
      const n = filas.filter((f) => pareceGuia(f[k] ?? "")).length;
      if (n > mejor) { mejor = n; c = k; }
    }
  }
  if (c < 0) return { guias: [], columna: "" };
  const guias = filas.map((f) => (f[c] ?? "").replace(/\s/g, "")).filter((x) => conEncabezado ? x.length > 0 : pareceGuia(x));
  return { guias, columna: String.fromCharCode(65 + (c % 26)) };
}
