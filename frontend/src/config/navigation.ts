/**
 * Definición del menú y su construcción POR USUARIO.
 *
 * El menú no se escribe dentro del layout: se declara aquí y `buildNavForUser`
 * devuelve solo lo que ese usuario puede ver.
 *
 * **Cada ítem se habilita por el permiso que su pantalla realmente exige**, no
 * por el módulo al que pertenece. Los módulos (ver `docs/PERMISOS.md`) siguen
 * siendo la agrupación con la que el administrador *asigna* permisos a un rol
 * en la pantalla de Roles; pero no sirven para decidir qué se muestra, porque
 * `modules_for_permissions` abre un módulo con **cualquiera** de sus permisos.
 * El vendedor tiene `programs.read` para elegir el programa desde el
 * expediente, y eso le encendía el módulo `config` entero —
 * "Configuración de programas" le aparecía en el menú.
 *
 * Regla: un rol solo ve aquello para lo que tiene permiso.
 *
 * Varios permisos en un ítem se leen como "alguno de": Expedientes se muestra
 * con `cases.read_own` (el vendedor ve los suyos) o con `cases.read_all`
 * (administración los ve todos). Es la misma pantalla; qué devuelve depende
 * del backend, que filtra por permiso.
 *
 * Los módulos que todavía no existen quedan `disabled: true`: se ven en gris,
 * de modo que el mapa del sistema al que ese rol tendrá acceso está a la vista
 * desde el principio y quien lo construya solo tiene que quitar la marca.
 */
import type { ParseKeys } from "i18next";
import type { CurrentUser } from "@/types/auth";

export type NavKey = ParseKeys<"nav">;

export interface NavItem {
  /** Clave en `locales/{en,es}/nav.json`; el texto sale con `t()`. */
  labelKey: NavKey;
  to: string;
  icon: string;
  /**
   * Permiso(s) que exige la pantalla. Un arreglo se lee como "alguno de".
   * Sin permiso declarado, el ítem es visible para cualquier sesión (Inicio).
   */
  permission?: string | string[];
  /** El módulo todavía no está construido. */
  disabled?: boolean;
  /** Gate de configuración que debe seguir activo para mostrar el ítem. */
  feature?: string;
}

export interface NavGroup {
  labelKey?: NavKey;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    items: [{ labelKey: "items.home", to: "/", icon: "⌂" }],
  },
  {
    labelKey: "groups.commercial",
    items: [
      // NO hay ítem "Prospectos": `Lead` se retira. El expediente ES la puerta
      // desde el primer toque, así que un prospecto y un caso eran la misma cosa
      // con dos nombres. Ver `docs/superpowers/specs/2026-09-25-esqueleto-case-design.md`.
      { labelKey: "items.customers", to: "/customers", icon: "♙", permission: "customers.read" },
      // Inicio del vendedor (módulo 2): sus programas, zonas y lo pendiente.
      { labelKey: "items.myDay", to: "/sales", icon: "☀", permission: "cases.create" },
      // Campañas de productos por SMS y correo, a clientes y contactos propios con permiso.
      { labelKey: "items.campaigns", to: "/campaigns", icon: "✉", permission: "notifications.manage" },
      {
        // El centro del trabajo del vendedor: kanban de expedientes por etapa
        // (módulo 2). Reemplaza `/applications` del modelo anterior.
        labelKey: "items.projects",
        to: "/cases",
        icon: "✓",
        permission: ["cases.read_own", "cases.read_all"],
      },
      // NO hay ítem "Pipeline": `Opportunity` se retira. Su reemplazo es el
      // tablero de expedientes por etapa, dentro de Expedientes (módulo 2).
      {
        // La bandeja diaria de Administración (spec 2026-10-19-bandeja-por-revisar):
        // documentos, actas por confirmar, inspección municipal y cobros por
        // crear. Se ve con cualquiera de esos permisos; al vendedor no le sirve.
        labelKey: "items.review",
        to: "/review",
        icon: "🗎",
        permission: ["documents.review", "checklists.approve", "inspections.manage", "billing.submit"],
      },
    ],
  },
  {
    labelKey: "groups.field",
    items: [
      {
        labelKey: "items.jobs",
        to: "/projects",
        icon: "▣",
        permission: ["projects.read_all", "projects.read_assigned"],
      },
      // Vista de supervisión de todo el equipo: su endpoint exige
      // `dashboards.operations`, que el técnico no tiene.
      {
        labelKey: "items.technicianMonitor",
        to: "/technician-monitor",
        icon: "◉",
        permission: "dashboards.operations",
      },
      // El técnico ve la suya; Administración (`dispatch.manage`) la de todos.
      {
        labelKey: "items.mySchedule",
        to: "/my-schedule",
        icon: "◷",
        permission: ["dispatch.read_own", "dispatch.manage"],
      },
      { labelKey: "items.dispatch", to: "/dispatch", icon: "▤", permission: "dispatch.manage" },
      // La visita del técnico antes de instalar (cliente, 5 nov 2026).
      {
        labelKey: "items.electricalInspections",
        to: "/electrical-inspections",
        icon: "ϟ",
        permission: ["dispatch.manage", "checklists.complete", "electrical_inspections.schedule"],
      },
      // Quién estuvo en cada obra y qué se hizo cada día (plan bodega-cierre, fase 5).
      {
        labelKey: "items.worksCalendar",
        to: "/works-calendar",
        icon: "▦",
        permission: ["projects.read_all", "dispatch.manage", "daylogs.manage"],
      },
      // Plantillas de checklist por programa (módulo 5).
      { labelKey: "items.checklists", to: "/checklists", icon: "☑", permission: "checklists.manage" },
      {
        labelKey: "items.permits",
        to: "/permits",
        icon: "◪",
        permission: ["permits.manage", "inspections.manage", "projects.read_all"],
      },
    ],
  },
  {
    // Turnos, asistencia y nómina (spec 2026-10-24-turnos-mapa).
    labelKey: "groups.attendance",
    items: [
      { labelKey: "items.myShift", to: "/my-shift", icon: "⏱", permission: "attendance.clock" },
      { labelKey: "items.shifts", to: "/shifts", icon: "▤", permission: ["shifts.manage", "attendance.review"] },
      { labelKey: "items.attendance", to: "/attendance", icon: "◔", permission: "attendance.dashboard" },
      { labelKey: "items.attendanceReview", to: "/attendance-review", icon: "✎", permission: "attendance.review" },
      { labelKey: "items.payroll", to: "/payroll", icon: "$", permission: "attendance.dashboard" },
      { labelKey: "items.operationsMap", to: "/operations-map", icon: "⌖", permission: "locations.view" },
    ],
  },
  {
    labelKey: "groups.warehouse",
    items: [
      // Existencias: saldo por artículo y por ubicación, aviso de lo que está en
      // o bajo el mínimo y el botón para cargar el catálogo del Excel. La
      // pantalla la ve quien lea, cuente o administre.
      {
        labelKey: "items.stock",
        to: "/warehouse",
        icon: "⬓",
        permission: ["warehouse.read", "warehouse.manage", "warehouse.count"],
      },
      // Lo que llega del proveedor: se recibe completo o por partes (26 nov 2026).
      {
        labelKey: "items.receipts",
        to: "/warehouse/receipts",
        icon: "⇤",
        permission: ["warehouse.read", "warehouse.manage", "payables.manage"],
      },
      // El conteo físico: el inicial del arranque y el mensual (respuestas 8 y 12).
      {
        labelKey: "items.counts",
        to: "/warehouse/counts",
        icon: "✓",
        permission: ["warehouse.count"],
      },
      // El catálogo de artículos (SKU, categoría, unidad, costo, mínimo).
      {
        labelKey: "items.items",
        to: "/warehouse/items",
        icon: "⬒",
        permission: ["warehouse.read", "warehouse.manage", "warehouse.count"],
      },
      // Las listas predefinidas: lo que cada tipo de trabajo siempre lleva.
      {
        labelKey: "items.kits",
        to: "/warehouse/kits",
        icon: "☰",
        permission: ["warehouse.read", "warehouse.kits_manage", "warehouse.manage"],
      },
      // Las órdenes de salida: el técnico las pide y el supervisor las autoriza.
      {
        labelKey: "items.releases",
        to: "/warehouse/releases",
        icon: "⇥",
        permission: ["warehouse.read", "warehouse.request_release", "warehouse.approve_release",
          "warehouse.deliver", "warehouse.manage"],
      },
      // El libro de movimientos: de dónde salió cada cosa y para qué obra.
      {
        labelKey: "items.movements",
        to: "/warehouse/movements",
        icon: "≡",
        permission: ["warehouse.read", "warehouse.manage", "warehouse.count"],
      },
      // Dónde está cada equipo con serial: en bodega, en una obra o instalado (D-007).
      {
        labelKey: "items.serials",
        to: "/warehouse/serials",
        icon: "#",
        permission: ["warehouse.read", "warehouse.manage", "warehouse.count"],
      },
      // Las compras por adelantado: lo presupuestado por venir menos la existencia.
      {
        labelKey: "items.purchasing",
        to: "/warehouse/purchasing",
        icon: "▧",
        permission: ["budgets.manage", "budgets.approve", "warehouse.read"],
      },
      {
        labelKey: "items.costTemplates",
        to: "/warehouse/cost-templates",
        icon: "◫",
        permission: ["budgets.manage"],
      },
    ],
  },
  {
    labelKey: "groups.finance",
    items: [
      { labelKey: "items.invoices", to: "/invoices", icon: "$", permission: "invoices.read" },
      {
        labelKey: "items.expenses",
        to: "/expenses",
        icon: "◇",
        permission: ["expenses.create_own", "expenses.read_all", "expenses.approve"],
      },
      {
        labelKey: "items.payables",
        to: "/payables",
        icon: "◫",
        permission: ["payables.manage", "suppliers.manage", "payables.approve"],
        feature: "payables",
      },
      // Banca conectada (como QuickBooks): movimientos de las cuentas y tarjetas de la empresa.
      { labelKey: "items.banking", to: "/banking", icon: "▥", permission: "bankfeeds.manage", feature: "bankfeeds" },
      { labelKey: "items.accounting", to: "/accounting", icon: "▧", permission: "accounting.read", feature: "accounting" },
      {
        labelKey: "items.financeClose",
        to: "/finance-close",
        icon: "▤",
        permission: ["reconciliation.manage", "profitability.read"],
      },
    ],
  },
  {
    labelKey: "groups.admin",
    items: [
      { labelKey: "items.reports", to: "/reports", icon: "▦", permission: "reports.view" },
      {
        labelKey: "items.programs",
        to: "/programs",
        icon: "⚙",
        permission: "programs.manage",
      },
      { labelKey: "items.users", to: "/users", icon: "♧", permission: ["users.manage", "users.set_password"] },
      { labelKey: "items.roles", to: "/roles", icon: "⚿", permission: "roles.manage" },
      { labelKey: "items.quickbooks", to: "/quickbooks", icon: "◈", permission: "quickbooks.manage" },
      // Nombre, logo y datos que salen en el acta y la factura (17 dic 2026).
      { labelKey: "items.company", to: "/company", icon: "▣", permission: "organization.manage" },
      { labelKey: "items.audit", to: "/audit-log", icon: "◷", permission: "audit.read" },
      {
        labelKey: "items.notifications",
        to: "/notifications",
        icon: "♢",
        permission: ["notifications.read_own", "notifications.manage"],
      },
    ],
  },
];

/** `true` si el usuario tiene alguno de los permisos que exige la pantalla. */
export function hasAnyPermission(
  permission: string | string[] | undefined,
  user: CurrentUser | null
): boolean {
  if (!user) return false;
  if (!permission) return true; // Sin restricción declarada (Inicio).
  const required = Array.isArray(permission) ? permission : [permission];
  return required.some((code) => user.permissions.includes(code));
}

export function canSee(item: NavItem, user: CurrentUser | null): boolean {
  return hasAnyPermission(item.permission, user) && (!item.feature || user?.features?.[item.feature] !== false);
}

/** Grupos e ítems visibles para este usuario; los grupos vacíos se descartan. */
export function buildNavForUser(user: CurrentUser | null): NavGroup[] {
  if (!user) return [];
  return NAV_GROUPS.map((group) => ({
    labelKey: group.labelKey,
    items: group.items.filter((item) => canSee(item, user)),
  })).filter((group) => group.items.length > 0);
}
