import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import "../billing/billing.css";
import "../notifications/notifications.css";
import "./finance.css";
import { PaginatedTable } from "@/components/DataTable";
import { formatDateTimeWith } from "@/lib/format";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import type { InspectionRow, PermitRow } from "./api";
import { Tabs, fecha } from "./common";

type Tab = "permits" | "inspections";
const PERMISO: Record<string, string> = { in_process: "is-preparing", submitted: "is-preparing", approved: "is-accepted", rejected: "is-rejected", not_required: "is-void" };
const INSPECCION: Record<string, string> = { pending: "is-submitted", passed: "is-accepted", failed: "is-rejected" };

/**
 * Permisos e inspecciones de todos los proyectos, para ver de un vistazo qué
 * vence y qué inspección viene. Se registran en el proyecto (acta).
 */
export function PermitsPage() {
  const { t } = useTranslation("finance");
  const [tab, setTab] = useState<Tab>("permits");
  return (
    <div className="billing-page notices-page fin-page">
      <header className="billing-head">
        <div>
          <h1>{t("permits.title")}</h1>
          <p>{t("permits.lead")}</p>
        </div>
      </header>
      <Tabs tabs={[["permits", t("permits.tab.permits")], ["inspections", t("permits.tab.inspections")]]} value={tab} onChange={setTab} />
      {tab === "permits" ? <Permits /> : <Inspections />}
    </div>
  );
}

function Permits() {
  const { t } = useTranslation("finance");
  const [filtro, setFiltro] = useState("expiring");
  const params = filtro === "expiring" ? { expiring_within_days: 30 } : { status: filtro || undefined };
  const lista = usePaginatedQuery<PermitRow>({ key: ["all-permits"], path: "/permits", pageSize: 25, params });
  return (
    <article className="acta">
      <div className="notices-toolbar">
        <select aria-label={t("permits.filter")} value={filtro} onChange={(e) => setFiltro(e.target.value)}>
          <option value="expiring">{t("permits.f.expiring")}</option><option value="in_process">{t("permits.f.in_process")}</option><option value="submitted">{t("permits.f.submitted")}</option>
          <option value="approved">{t("permits.f.approved")}</option><option value="rejected">{t("permits.f.rejected")}</option>
          <option value="not_required">{t("permits.f.not_required")}</option><option value="">{t("permits.f.all")}</option>
        </select>
      </div>
      <PaginatedTable list={lista} getRowKey={(p) => p.id} emptyMessage={t("permits.noPermits")}
        rowClassName={(p) => (p.days_to_expiry !== null && p.days_to_expiry <= 7 && p.days_to_expiry >= 0 ? "fin-overdue" : undefined)}
        columns={[
          { key: "proyecto", header: t("permits.project"), render: (p) => <Link to={`/projects/${p.project_id}`} className="acta-link"><strong>{p.project_title}</strong></Link> },
          { key: "permiso", header: t("permits.permit"), render: (p) => <>{p.jurisdiction}<small>{[p.permit_type, p.permit_number].filter(Boolean).join(" · ")}</small></> },
          { key: "estado", header: t("permits.status"), render: (p) => (
            <>
              <span className={`billing-chip ${PERMISO[p.status] ?? ""}`}>{p.status_label}</span>
              {p.filed_on && <small>{t("permits.filedOn", { date: fecha(p.filed_on) })}</small>}
            </>
          ) },
          { key: "vence", header: t("permits.expires"), render: (p) => (
            <>
              {fecha(p.expires_on)}
              {p.days_to_expiry !== null && <small>{p.days_to_expiry < 0 ? t("permits.expiredAgo", { count: -p.days_to_expiry }) : t("permits.inDays", { count: p.days_to_expiry })}</small>}
            </>
          ) },
        ]} />
    </article>
  );
}

function Inspections() {
  const { t } = useTranslation("finance");
  const [filtro, setFiltro] = useState("upcoming");
  const params = filtro === "upcoming" ? { upcoming: true } : { result: filtro || undefined };
  const lista = usePaginatedQuery<InspectionRow>({ key: ["all-inspections"], path: "/inspections", pageSize: 25, params });
  return (
    <article className="acta">
      <div className="notices-toolbar">
        <select aria-label={t("permits.filter")} value={filtro} onChange={(e) => setFiltro(e.target.value)}>
          <option value="upcoming">{t("permits.i.upcoming")}</option><option value="failed">{t("permits.i.failed")}</option>
          <option value="passed">{t("permits.i.passed")}</option><option value="">{t("permits.i.all")}</option>
        </select>
      </div>
      <PaginatedTable list={lista} getRowKey={(i) => i.id} emptyMessage={t("permits.noInspections")}
        columns={[
          { key: "proyecto", header: "Proyecto", render: (i) => <Link to={`/projects/${i.project_id}`} className="acta-link"><strong>{i.project_title}</strong></Link> },
          { key: "fecha", header: t("permits.date"), render: (i) => formatDateTimeWith(i.scheduled_for, { dateStyle: "medium", timeStyle: "short" }) },
          { key: "inspector", header: t("permits.inspector"), render: (i) => i.inspector_name ?? "—" },
          { key: "resultado", header: t("permits.result"), render: (i) => (
            <>
              <span className={`billing-chip ${INSPECCION[i.result] ?? ""}`}>{i.result_label}</span>
              {i.observations && <small>{i.observations}</small>}
            </>
          ) },
        ]} />
    </article>
  );
}
