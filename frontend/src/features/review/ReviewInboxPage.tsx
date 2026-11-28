import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { useAuth } from "@/features/auth/AuthContext";
import { PaginationControls } from "@/components/PaginationControls";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import { DocumentsQueue } from "@/features/sales/DocumentsQueuePage";
import { docKeys, type QueueRow } from "@/features/sales/api";
import { ActaReviewQueue, type PendingReviewRow } from "@/features/field-ops/ActaReviewQueuePage";
import { currentLocale } from "@/lib/format";

import "../billing/billing.css";
import "../sales/sales.css";

export type QueueList<T> = ReturnType<typeof usePaginatedQuery<T>>;

interface InspectionRow {
  project_id: string; case_id: string | null; case_number: string | null; title: string;
  customer_name: string | null; completed_date: string | null;
  status: "unscheduled" | "scheduled" | "failed"; scheduled_for: string | null; days_since_close: number | null;
}

interface ToCreateRow {
  project_id: string; case_id: string | null; case_number: string | null; customer_name: string | null;
  address: string | null; confirmed_on: string; installation_date: string | null; days: number;
}

// La etiqueta y la explicación de cada pestaña salen de `review:tabs.*` y `review:lead.*`.
const TABS = [
  { key: "documentos", permission: "documents.review" },
  { key: "actas", permission: "checklists.approve" },
  { key: "inspecciones", permission: "inspections.manage" },
  { key: "cobros", permission: "billing.submit" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

/** Permisos que abren la bandeja: el menú y la ruta usan la misma lista. */
export const REVIEW_INBOX_PERMISSIONS = TABS.map((tab) => tab.permission);

/** «Nov 8»: el día con el mes en letras, en el idioma activo. */
const dia = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso)
  .toLocaleDateString(currentLocale(), { day: "numeric", month: "short" });

function useDias() {
  const { t } = useTranslation("review");
  return (n: number) => (n === 0 ? t("today") : t("days", { count: n }));
}

/**
 * «Por revisar» (spec 2026-10-19-bandeja-por-revisar): el trabajo diario de
 * Administración en un solo lugar. Cada pestaña se ve con su permiso y lleva
 * su número; cada fila abre el expediente o el proyecto en el paso que toca.
 */
export function ReviewInboxPage() {
  const { t } = useTranslation("review");
  const { hasPermission } = useAuth();
  const [params, setParams] = useSearchParams();
  const visibles = TABS.filter((tab) => hasPermission(tab.permission));
  const tab: TabKey = visibles.find((v) => v.key === params.get("tab"))?.key ?? visibles[0]?.key ?? "documentos";

  const listas = {
    documentos: usePaginatedQuery<QueueRow>({ key: docKeys.queue, path: "/documents/review-queue",
      enabled: hasPermission("documents.review") }),
    actas: usePaginatedQuery<PendingReviewRow>({ key: ["acta-reviews"], path: "/acta-reviews/pending",
      enabled: hasPermission("checklists.approve") }),
    inspecciones: usePaginatedQuery<InspectionRow>({ key: ["inspection-queue"], path: "/inspection-queue",
      enabled: hasPermission("inspections.manage") }),
    cobros: usePaginatedQuery<ToCreateRow>({ key: ["billing-to-create"], path: "/billing/to-create",
      enabled: hasPermission("billing.submit") }),
  };

  return (
    <div className="billing-page">
      <header className="billing-head">
        <div>
          <h1>{t("title")}</h1>
          <p>{t(`lead.${tab}`)}</p>
        </div>
      </header>
      {visibles.length > 1 && (
        <nav className="billing-tabs" role="tablist" aria-label={t("tablist")}>
          {visibles.map((v) => (
            <button key={v.key} type="button" role="tab" aria-selected={tab === v.key}
              className={`billing-tab${tab === v.key ? " is-active" : ""}`}
              onClick={() => setParams(v.key === visibles[0].key ? {} : { tab: v.key })}>
              {t(`tabs.${v.key}`)}
              {listas[v.key].total > 0 && <span className="billing-count">{listas[v.key].total}</span>}
            </button>
          ))}
        </nav>
      )}
      {tab === "documentos" && <DocumentsQueue lista={listas.documentos} />}
      {tab === "actas" && <ActaReviewQueue lista={listas.actas} />}
      {tab === "inspecciones" && <InspectionQueue lista={listas.inspecciones} />}
      {tab === "cobros" && <ClaimsToCreate lista={listas.cobros} />}
    </div>
  );
}

const CHIP_INSPECCION: Record<InspectionRow["status"], string> = {
  unscheduled: "is-rejected",
  failed: "is-rejected",
  scheduled: "is-preparing",
};

function InspectionQueue({ lista }: { lista: QueueList<InspectionRow> }) {
  const { t } = useTranslation("review");
  const dias = useDias();
  const { items, isLoading } = lista;
  return (
    <article className="acta">
      {isLoading ? <p className="acta-empty">{t("loading")}</p> : items.length === 0 ? (
        <p className="acta-empty">{t("allInspected")}</p>
      ) : (
        <ul className="sales-cases queue-list">
          {items.map((r) => (
            <li key={r.project_id}>
              <Link to={`/projects/${r.project_id}?paso=inspection`}
                state={{ backTo: "/review?tab=inspecciones", backLabel: t("title") }}>
                <span>
                  <strong>{r.customer_name ?? r.title}</strong>
                  <small>
                    {r.case_number ?? r.title}
                    {r.completed_date && t("closedOn", { date: dia(r.completed_date) })}
                    {r.status === "scheduled" && r.scheduled_for && t("inspectionOn", { date: dia(r.scheduled_for) })}
                  </small>
                </span>
                <span className="queue-counts">
                  <span className={`billing-chip ${CHIP_INSPECCION[r.status]}`}>{t(`inspection.${r.status}`)}</span>
                  {r.days_since_close !== null && <span className="billing-chip">⏱ {dias(r.days_since_close)}</span>}
                  <span aria-hidden="true">›</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <PaginationControls {...lista.controls} />
    </article>
  );
}

function ClaimsToCreate({ lista }: { lista: QueueList<ToCreateRow> }) {
  const { t } = useTranslation("review");
  const dias = useDias();
  const { items, isLoading } = lista;
  return (
    <article className="acta">
      {isLoading ? <p className="acta-empty">{t("loading")}</p> : items.length === 0 ? (
        <p className="acta-empty">{t("noClaims")}</p>
      ) : (
        <ul className="sales-cases queue-list">
          {items.map((r) => (
            <li key={r.project_id}>
              <Link to={`/projects/${r.project_id}?paso=billing`}
                state={{ backTo: "/review?tab=cobros", backLabel: t("title") }}>
                <span>
                  <strong>{r.customer_name ?? r.case_number ?? t("installation")}</strong>
                  <small>
                    {r.case_number ?? ""}
                    {r.address && ` · ${r.address}`}
                    {t("confirmedOn", { date: dia(r.confirmed_on) })}
                  </small>
                </span>
                <span className="queue-counts">
                  <span className={`billing-chip ${r.days >= 1 ? "is-rejected" : "is-preparing"}`}>⏱ {dias(r.days)}</span>
                  <span aria-hidden="true">›</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <PaginationControls {...lista.controls} />
      <p className="acta-hint">
        {t("billingHint")} <Link to="/invoices">{t("billingLink")}</Link>.
      </p>
    </article>
  );
}
