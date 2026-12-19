import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/features/auth/AuthContext";
import { PaginatedTable, RowActions } from "@/components/DataTable";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import type { FieldTask } from "@/types/fieldOps";
import { listCaseActivity, listCasesPage, type CaseActivityItem } from "@/features/cases/api";
import { listCustomersPage } from "@/features/crm/api";
import { listProjectsPage } from "@/features/field-ops/api";
import { getFinanceDashboard } from "@/features/billing/api";
import { KpiCard } from "@/components/ui/KpiCard";
import { currentLocale, formatDate, formatMoney, formatRelative } from "@/lib/format";

/** Color del avatar según hacia dónde se movió el expediente. */
function colorDeEtapa(stage: string): string {
  if (["approved", "paid", "installed"].includes(stage)) return "green-bg";
  if (["rejected", "closed", "not_interested", "not_eligible"].includes(stage)) return "coral-bg";
  if (["permit_in_progress", "ready_to_install", "inspection_pending", "billing_in_progress"].includes(stage)) return "blue-bg";
  return "purple-bg";
}

function iniciales(nombre: string | null): string {
  if (!nombre) return "SIS";
  return nombre.split(" ").filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("");
}

export function DashboardHome() {
  const { t } = useTranslation("dashboard");
  const { t: tc } = useTranslation();
  const { user, hasPermission } = useAuth();
  const canSeeTasks = hasPermission("projects.read_all") || hasPermission("projects.read_assigned");
  const canSeeCases =
    hasPermission("cases.read_own") || hasPermission("cases.read_all");
  const canSeeCustomers = hasPermission("customers.read");
  // El tablero de finanzas exige `dashboards.finance`; con `invoices.read` Administración recibía 403 en Inicio.
  const canSeeFinance = hasPermission("dashboards.finance");
  // Quien revisa abre el expediente en la revisión; el vendedor, en su formulario.
  const abreRevision = hasPermission("cases.review") || hasPermission("cases.approve") || hasPermission("documents.review");

  // Actividad real (QA-REG-03): los últimos cambios de etapa que este usuario
  // puede ver, sacados del historial del expediente. Antes eran filas fijas.
  const { data: actividad } = useQuery({
    queryKey: ["dashboard-case-activity"],
    queryFn: () => listCaseActivity(8),
    enabled: canSeeCases,
  });

  const accionesRapidas = [
    { show: hasPermission("cases.create"), to: "/sales/visit", icon: "+", color: "coral", title: t("quick.knockDoor"), hint: t("quick.knockDoorHint") },
    { show: canSeeCases, to: "/cases", icon: "✓", color: "purple", title: t("quick.projects"), hint: t("quick.projectsHint") },
    { show: canSeeTasks, to: "/projects", icon: "▣", color: "blue", title: t("quick.jobs"), hint: t("quick.jobsHint") },
    { show: canSeeCustomers, to: "/customers", icon: "♙", color: "green", title: t("quick.customers"), hint: t("quick.customersHint") },
  ].filter((a) => a.show);

  // Expedientes que siguen en juego: los que ya abrieron la puerta y todavía
  // no se cerraron. Reemplaza el conteo de prospectos del modelo anterior.
  const { data: activeCases, isLoading: cargandoExpedientes } = useQuery({
    queryKey: ["dashboard-active-cases"],
    queryFn: async () => {
      const etapas = await Promise.all(
        ["new_prospect", "pending_approval", "approved"].map((stage_code) =>
          listCasesPage(1, 1, { stage_code })
        )
      );
      return etapas.reduce((total: number, page) => total + page.total, 0);
    },
    enabled: canSeeCases,
  });
  const { data: customers, isLoading: cargandoClientes } = useQuery({
    queryKey: ["dashboard-customers"],
    queryFn: () => listCustomersPage(1, 1),
    enabled: canSeeCustomers,
  });
  // Solo totales: la base cuenta y no se traen listas completas (antes se
  // descargaban todas las páginas de proyectos y facturas para contar).
  const { data: activeProjects, isLoading: cargandoProyectos } = useQuery({
    queryKey: ["dashboard-active-projects"],
    queryFn: async () => {
      const porEstado = await Promise.all(
        ["planning", "scheduled", "in_progress"].map((status) => listProjectsPage(1, 1, { status })));
      return porEstado.reduce((total, page) => total + page.total, 0);
    },
    enabled: canSeeTasks,
  });
  const { data: finanzas, isLoading: cargandoFinanzas } = useQuery({
    queryKey: ["dashboard-finance"],
    queryFn: getFinanceDashboard,
    enabled: canSeeFinance,
  });

  // Las más antiguas primero, de 10 en 10, con el total.
  const vencidas = usePaginatedQuery<FieldTask & { project_title: string }>({
    key: ["overdue-tasks", "inicio"], path: "/tasks/overdue", pageSize: 10, enabled: canSeeTasks,
  });

  const today = new Date();
  const formattedDate = today.toLocaleDateString(currentLocale(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const monthName = today.toLocaleDateString(currentLocale(), { month: "long" });

  return (
    <div className="dashboard-page">
      <div className="page-heading dashboard-heading"><div><p className="eyebrow">{formattedDate.charAt(0).toUpperCase() + formattedDate.slice(1)}</p><h1>{t("greeting", { name: user?.full_name?.split(" ")[0] || t("team") })} <span className="wave">✦</span></h1><p className="page-subtitle">{t("subtitle")}</p></div>{hasPermission("cases.create") && <Link className="primary-button" to="/sales/visit">+ {t("knockDoor")}</Link>}</div>
      {/* Solo los indicadores que este rol puede ver: antes salían todos, con «—»
          en los que no tenía permiso (propuesta UI/UX V1: sin datos de relleno). */}
      <section className="metric-grid" aria-label={t("summary")}>
        {canSeeCases && <KpiCard icon="✓" label={t("kpi.activeProjects")} value={activeCases ?? "—"} loading={cargandoExpedientes}
          note={t("kpi.activeProjectsNote")} to="/cases" />}
        {canSeeCustomers && <KpiCard icon="♙" label={t("kpi.customers")} value={customers?.total ?? "—"} loading={cargandoClientes}
          note={t("kpi.customersNote")} to="/customers" />}
        {canSeeTasks && <KpiCard icon="▣" label={t("kpi.jobsInProgress")} value={activeProjects ?? "—"} loading={cargandoProyectos}
          note={t("kpi.jobsNote")} to="/projects" />}
        {canSeeFinance && <KpiCard icon="$" label={t("kpi.collected")} loading={cargandoFinanzas}
          value={finanzas ? formatMoney(finanzas.paid_this_month, { decimals: 0 }) : "—"}
          note={t("kpi.collectedNote", { month: monthName })} />}
      </section>
      <div className="dashboard-columns">
        {canSeeCases && (
          <section className="panel activity-panel">
            <div className="panel-heading">
              <div><h2>{t("activity.title")}</h2><p>{t("activity.subtitle")}</p></div>
              <Link className="ghost-button" to="/cases">{t("activity.viewAll")}</Link>
            </div>
            <div className="activity-list">
              {actividad && actividad.length === 0 && <p className="page-subtitle">{t("activity.empty")}</p>}
              {(actividad ?? []).map((a: CaseActivityItem) => (
                <Link
                  key={`${a.case_id}-${a.occurred_at}-${a.to_stage_code}`}
                  className="activity-item activity-link"
                  to={abreRevision ? `/cases/${a.case_id}/review` : `/cases/${a.case_id}/form`}
                >
                  <span className={`activity-avatar ${colorDeEtapa(a.to_stage_code)}`}>{iniciales(a.actor_name)}</span>
                  <div>
                    {/* La dirección encabeza la fila: así reconocen la obra (pedido de Mariana, 18 dic 2026). */}
                    <strong>{a.address ?? a.case_number} · {a.label}</strong>
                    <p>{t("activity.by", { what: [a.customer_name, a.address ? a.case_number : null].filter(Boolean).join(" · ") || t("activity.noAddress"), who: a.actor_name ?? t("activity.system") })}</p>
                  </div>
                  <time dateTime={a.occurred_at}>{formatRelative(a.occurred_at, tc("relative.justNow"))}</time>
                </Link>
              ))}
            </div>
          </section>
        )}
        {accionesRapidas.length > 0 && (
          <section className="panel quick-panel">
            <div className="panel-heading"><div><h2>{t("quick.title")}</h2><p>{t("quick.subtitle")}</p></div></div>
            {accionesRapidas.map((a) => (
              <Link key={a.to} to={a.to} className="quick-action">
                <span className={`quick-icon ${a.color}`}>{a.icon}</span>
                <span><strong>{a.title}</strong><small>{a.hint}</small></span>
                <b>→</b>
              </Link>
            ))}
          </section>
        )}
      </div>

      {canSeeTasks && (
        <div className="overdue-section">
          <div className="panel-heading"><div><h2>{t("overdue.title")} {vencidas.total > 0 && <span className="status-pill status-inactive">{vencidas.total}</span>}</h2><p>{t("overdue.subtitle")}</p></div></div>
          <PaginatedTable list={vencidas} getRowKey={(task) => task.id} emptyMessage={t("overdue.empty")}
            columns={[
              { key: "tarea", header: t("overdue.task"), render: (task) => task.title },
              { key: "proyecto", header: t("overdue.job"), render: (task) => task.project_title },
              { key: "vencia", header: t("overdue.due"), render: (task) => formatDate(task.due_date) },
              { key: "acciones", header: "", render: (task) => (
                <RowActions><Link className="acta-link" to={`/projects/${task.project_id}`}>{t("overdue.viewJob")}</Link></RowActions>
              ) },
            ]} />
        </div>
      )}
    </div>
  );
}
