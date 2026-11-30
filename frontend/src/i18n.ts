import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import enCommon from "./locales/en/common.json";
import enNav from "./locales/en/nav.json";
import enAuth from "./locales/en/auth.json";
import enDashboard from "./locales/en/dashboard.json";
import enFieldOps from "./locales/en/fieldOps.json";
import enAttendance from "./locales/en/attendance.json";
import enBilling from "./locales/en/billing.json";
import enPayments from "./locales/en/payments.json";
import enFinance from "./locales/en/finance.json";
import enAccounting from "./locales/en/accounting.json";
import esCommon from "./locales/es/common.json";
import esNav from "./locales/es/nav.json";
import esAuth from "./locales/es/auth.json";
import esDashboard from "./locales/es/dashboard.json";
import esFieldOps from "./locales/es/fieldOps.json";
import esAttendance from "./locales/es/attendance.json";
import esBilling from "./locales/es/billing.json";
import esPayments from "./locales/es/payments.json";
import esFinance from "./locales/es/finance.json";
import esAccounting from "./locales/es/accounting.json";
import enSales from "./locales/en/sales.json";
import esSales from "./locales/es/sales.json";
import enCrm from "./locales/en/crm.json";
import esCrm from "./locales/es/crm.json";
import enUsers from "./locales/en/users.json";
import esUsers from "./locales/es/users.json";
import enRoles from "./locales/en/roles.json";
import esRoles from "./locales/es/roles.json";
import enAudit from "./locales/en/audit.json";
import esAudit from "./locales/es/audit.json";
import enReview from "./locales/en/review.json";
import esReview from "./locales/es/review.json";
import enSearch from "./locales/en/search.json";
import esSearch from "./locales/es/search.json";
import enMap from "./locales/en/map.json";
import esMap from "./locales/es/map.json";
import enPrograms from "./locales/en/programs.json";
import esPrograms from "./locales/es/programs.json";
import enWarehouse from "./locales/en/warehouse.json";
import esWarehouse from "./locales/es/warehouse.json";
import enNotifications from "./locales/en/notifications.json";
import esNotifications from "./locales/es/notifications.json";
import enQuickbooks from "./locales/en/quickbooks.json";
import esQuickbooks from "./locales/es/quickbooks.json";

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
  en: { common: enCommon, nav: enNav, auth: enAuth, dashboard: enDashboard, fieldOps: enFieldOps, attendance: enAttendance, billing: enBilling, payments: enPayments, finance: enFinance, accounting: enAccounting,
    sales: enSales,
    crm: enCrm,
    users: enUsers,
    roles: enRoles,
    audit: enAudit,
    review: enReview,
    search: enSearch,
    map: enMap,
    programs: enPrograms,
    warehouse: enWarehouse,
    notifications: enNotifications,
    quickbooks: enQuickbooks,
  },
  es: { common: esCommon, nav: esNav, auth: esAuth, dashboard: esDashboard, fieldOps: esFieldOps, attendance: esAttendance, billing: esBilling, payments: esPayments, finance: esFinance, accounting: esAccounting,
    sales: esSales,
    crm: esCrm,
    users: esUsers,
    roles: esRoles,
    audit: esAudit,
    review: esReview,
    search: esSearch,
    map: esMap,
    programs: esPrograms,
    warehouse: esWarehouse,
    notifications: esNotifications,
    quickbooks: esQuickbooks,
  },
} as const;

void i18n.use(initReactI18next).init({
  resources,
  lng: detectLanguage(),
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: [...LANGUAGES],
  defaultNS: "common",
  ns: ["common", "nav", "auth", "dashboard", "fieldOps", "attendance", "billing", "payments", "finance", "accounting",
    "sales",
    "crm",
    "users",
    "roles",
    "audit",
    "review",
    "search",
    "map",
    "programs",
    "warehouse",
    "notifications", "quickbooks",
  ],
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
