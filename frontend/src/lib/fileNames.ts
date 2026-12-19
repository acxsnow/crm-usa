/**
 * Nombre visible de un adjunto (pedido del cliente, 9 y 16 dic 2026).
 *
 * Cada archivo puede tener un nombre puesto en la app (`display_name`). Si no
 * lo tiene se muestra el nombre original del archivo, o lo que diga quien
 * llama (la categoría, en las fotos: `IMG_2345.jpg` no le dice nada a nadie).
 * Cambiar el nombre nunca cambia el archivo, su categoría ni sus reglas.
 */
export const MAX_DISPLAY_NAME = 120;

export interface NamedFile {
  display_name?: string | null;
  original_filename?: string | null;
  mime_type?: string | null;
}

export const isDocumentFile = (f: NamedFile) => {
  const m = (f.mime_type ?? "").toLowerCase();
  return !(m.startsWith("image/") || m.startsWith("video/"));
};

/** El nombre que se muestra: el puesto en la app, si no el original, si no `fallback`. */
export function fileTitle(f: NamedFile, fallback: string): string {
  return f.display_name?.trim() || f.original_filename?.trim() || fallback;
}

/** En las tarjetas: el nombre puesto; si no, el original en los documentos y
 * `fallback` (la categoría) en las fotos y videos. */
export function cardTitle(f: NamedFile, fallback: string): string {
  if (f.display_name?.trim()) return f.display_name.trim();
  return isDocumentFile(f) ? f.original_filename?.trim() || fallback : fallback;
}

/** Extensión según lo que el archivo es de verdad. Una foto HEIC del iPhone o
 * del Samsung se guarda convertida a JPEG pero puede conservar «39489.heic»
 * como nombre original: bajarla como .heic deja un archivo que el computador
 * no abre (reporte del cliente, 19 dic 2026). */
const EXTENSION_POR_TIPO: Record<string, string[]> = {
  "image/jpeg": [".jpg", ".jpeg"], "image/jpg": [".jpg", ".jpeg"], "image/png": [".png"],
  "image/webp": [".webp"], "video/mp4": [".mp4"], "application/pdf": [".pdf"],
};

/** Nombre para descargar: el visible, con la extensión que corresponde al archivo. */
export function downloadName(f: NamedFile, fallback: string): string {
  const original = f.original_filename?.trim() || "";
  const punto = original.lastIndexOf(".");
  let extension = punto > 0 ? original.slice(punto) : "";
  const validas = EXTENSION_POR_TIPO[(f.mime_type ?? "").toLowerCase()];
  if (validas && !validas.includes(extension.toLowerCase())) extension = validas[0];
  let base = (f.display_name?.trim() || original || fallback).replace(/[\\/:*?"<>|]+/g, "-");
  // Sin la extensión vieja que no corresponde (39489.heic → 39489.jpg, no 39489.heic.jpg).
  if (validas && punto > 0 && base.toLowerCase().endsWith(original.slice(punto).toLowerCase())
      && !validas.includes(original.slice(punto).toLowerCase())) {
    base = base.slice(0, base.length - (original.length - punto));
  }
  return extension && !base.toLowerCase().endsWith(extension.toLowerCase()) ? base + extension : base;
}

/** Baja un archivo ya cargado (blob URL) con el nombre visible. */
export function saveAs(url: string, name: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Nombre de un archivo ya subido al formulario (el puesto o el original); undefined si no hay. */
export const nombreArchivo = (f: NamedFile | undefined): string | undefined =>
  f ? (f.display_name?.trim() || f.original_filename?.trim() || undefined) : undefined;
