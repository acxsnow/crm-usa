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

/** Nombre para descargar: el visible, con la extensión del original si no la trae. */
export function downloadName(f: NamedFile, fallback: string): string {
  const original = f.original_filename?.trim() || "";
  const punto = original.lastIndexOf(".");
  const extension = punto > 0 ? original.slice(punto) : f.mime_type === "application/pdf" ? ".pdf" : "";
  const base = (f.display_name?.trim() || original || fallback).replace(/[\\/:*?"<>|]+/g, "-");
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
