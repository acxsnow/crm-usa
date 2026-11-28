import i18n from "@/i18n";

/**
 * Diccionario de etiquetas que se traduce al leerlo: `LABELS[codigo]` devuelve
 * el texto en el idioma activo (clave `<ns>:<prefix>.<codigo>`), así que sirve
 * igual en `Object.entries` y en una búsqueda por código (undefined si el
 * código no existe).
 */
export function translatedLabels<K extends string>(ns: string, prefix: string, codes: readonly K[]): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const code of codes) {
    Object.defineProperty(out, code, { enumerable: true, get: () => i18n.t(`${ns}:${prefix}.${code}` as never) as string });
  }
  return out;
}
