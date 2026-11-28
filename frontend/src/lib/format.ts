import i18n from "@/i18n";

/**
 * Formatos de la app según el idioma activo: `en-US` o `es-US`, siempre USD y
 * fechas con el mes en letras («Nov 28, 2026»). Úsalos en vez de `toLocale*`.
 */
export function currentLocale(): string {
  return i18n.language === "es" ? "es-US" : "en-US";
}

type DateInput = string | number | Date | null | undefined;

function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === "") return null;
  // «2026-11-28» (sin hora) se lee como día local, no como UTC: si no, en
  // América sale el día anterior.
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatMoney(value: number | string | null | undefined, options: { decimals?: number } = {}): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (Number.isNaN(n)) return "—";
  const decimals = options.decimals ?? 2;
  return new Intl.NumberFormat(currentLocale(), {
    style: "currency", currency: "USD", minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  }).format(n);
}

export function formatNumber(value: number | string | null | undefined, options: Intl.NumberFormatOptions = {}): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  return Number.isNaN(n) ? "—" : new Intl.NumberFormat(currentLocale(), options).format(n);
}

/** «Nov 28, 2026». */
export function formatDate(value: DateInput): string {
  const d = toDate(value);
  return d ? d.toLocaleDateString(currentLocale(), { month: "short", day: "numeric", year: "numeric" }) : "—";
}

/** «Nov 28, 2026, 3:45 PM». */
export function formatDateTime(value: DateInput): string {
  const d = toDate(value);
  return d
    ? d.toLocaleString(currentLocale(), { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })
    : "—";
}

/** «hace 3 h» / «3 hours ago». */
export function formatRelative(iso: string, justNow: string): string {
  const segundos = (new Date(iso).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(currentLocale(), { numeric: "auto" });
  const pasos: [Intl.RelativeTimeFormatUnit, number][] = [["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unidad, s] of pasos) {
    if (Math.abs(segundos) >= s) return rtf.format(Math.round(segundos / s), unidad);
  }
  return justNow;
}

/** Fecha con las opciones que se pidan («Friday, November 28»); `timeZone` opcional. */
export function formatDateWith(value: DateInput, options: Intl.DateTimeFormatOptions): string {
  const d = toDate(value);
  return d ? d.toLocaleDateString(currentLocale(), options) : "—";
}

/** Fecha y hora con las opciones que se pidan («Nov 28, 3:45 PM»). */
export function formatDateTimeWith(value: DateInput, options: Intl.DateTimeFormatOptions): string {
  const d = toDate(value);
  return d ? d.toLocaleString(currentLocale(), options) : "—";
}

/** Solo la hora («3:45 PM»); `timeZone` opcional. */
export function formatTime(value: DateInput, options: Intl.DateTimeFormatOptions = {}): string {
  const d = toDate(value);
  return d ? d.toLocaleTimeString(currentLocale(), { hour: "numeric", minute: "2-digit", ...options }) : "—";
}

/** «2026-11-28» en la hora local (para campos de fecha y consultas; no se muestra al usuario). */
export function isoDay(d: Date): string {
  return d.toLocaleDateString("en-CA");
}

/** «1 h 05 min» (con signo si es negativo); las unidades son iguales en inglés y español. */
export function formatDuration(minutes: number | null | undefined): string {
  if (minutes == null) return "—";
  const signo = minutes < 0 ? "−" : "";
  const m = Math.abs(Math.round(minutes));
  return `${signo}${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/** «29 h 50»: cabe en una línea de un indicador. */
export function formatDurationShort(minutes: number | null | undefined): string {
  if (minutes == null) return "—";
  const m = Math.max(0, Math.round(minutes));
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}

/** Hora de reloj en la zona de la organización («03:45 PM»); «—» si no hay hora. */
export function formatClock(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return "—";
  return formatTime(iso, { hour: "2-digit", minute: "2-digit", timeZone });
}
