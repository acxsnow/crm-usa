/**
 * Cantidades escritas a mano en bodega (recepción, conteos, traslados).
 *
 * Antes la coma se cambiaba por punto: «1,000» (mil, como se escribe en EE. UU.)
 * quedaba en 1. Ahora una cantidad con coma no se acepta y la pantalla pide el
 * punto para los decimales (plan de idioma, riesgo de cantidades con coma).
 */
export const hasComma = (v: string | number | null | undefined) => String(v ?? "").includes(",");

/** El número escrito, o NaN si está vacío, no es número o trae coma. */
export function parseQuantity(v: string | number | null | undefined): number {
  const s = String(v ?? "").trim();
  if (!s || hasComma(s)) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}
