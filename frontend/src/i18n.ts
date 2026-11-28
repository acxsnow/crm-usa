import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import enCommon from "./locales/en/common.json";
import enNav from "./locales/en/nav.json";
import enAuth from "./locales/en/auth.json";
import enDashboard from "./locales/en/dashboard.json";
import enFieldOps from "./locales/en/fieldOps.json";
import enAttendance from "./locales/en/attendance.json";
import esCommon from "./locales/es/common.json";
import esNav from "./locales/es/nav.json";
import esAuth from "./locales/es/auth.json";
import esDashboard from "./locales/es/dashboard.json";
import esFieldOps from "./locales/es/fieldOps.json";
import esAttendance from "./locales/es/attendance.json";

/**
 * i18n de la app (plan docs/plan-ingles-espanol.md). Las traducciones van
 * dentro del JS, sin cargarlas por red: señal débil en los parques.
 *
 * Idioma: el del usuario (lo aplica `AuthContext` al recibir `/auth/me`) →
 * `localStorage` → navegador → inglés. `en` es la fuente de las claves.
 */
export const LANGUAGES = ["en", "es"] as const;
export type Language = (typeof LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = "en";
const STORAGE_KEY = "crm.language";

export function isLanguage(value: unknown): value is Language {
  return typeof value === "string" && (LANGUAGES as readonly string[]).includes(value);
}

function detectLanguage(): Language {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLanguage(saved)) return saved;
  } catch { /* almacenamiento bloqueado */ }
  const browser = (typeof navigator !== "undefined" ? navigator.language : "").slice(0, 2).toLowerCase();
  return isLanguage(browser) ? browser : DEFAULT_LANGUAGE;
}

export const resources = {
  en: { common: enCommon, nav: enNav, auth: enAuth, dashboard: enDashboard, fieldOps: enFieldOps, attendance: enAttendance },
  es: { common: esCommon, nav: esNav, auth: esAuth, dashboard: esDashboard, fieldOps: esFieldOps, attendance: esAttendance },
} as const;

void i18n.use(initReactI18next).init({
  resources,
  lng: detectLanguage(),
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: [...LANGUAGES],
  defaultNS: "common",
  ns: ["common", "nav", "auth", "dashboard", "fieldOps", "attendance"],
  interpolation: { escapeValue: false },
  returnNull: false,
});

function syncDocument(lang: string) {
  document.documentElement.lang = lang;
  try { localStorage.setItem(STORAGE_KEY, lang); } catch { /* almacenamiento bloqueado */ }
}
syncDocument(i18n.language);
i18n.on("languageChanged", syncDocument);

/** Cambia el idioma de la pantalla (no guarda nada en el servidor). */
export function applyLanguage(lang: string | null | undefined): void {
  if (isLanguage(lang) && lang !== i18n.language) void i18n.changeLanguage(lang);
}

export default i18n;
