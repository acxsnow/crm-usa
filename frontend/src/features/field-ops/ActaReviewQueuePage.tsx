import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { formatDate } from "@/lib/format";
import { PaginationControls } from "@/components/PaginationControls";
import type { QueueList } from "@/features/review/ReviewInboxPage";

import "../billing/billing.css";
import "../sales/sales.css";

export interface PendingReviewRow {
  project_id: string;
  case_id: string | null;
  case_number: string | null;
  title: string;
  customer_name: string | null;
  technician_name: string | null;
  completed_date: string | null;
  days_waiting: number | null;
}

/**
 * Actas por confirmar (spec 2026-10-19-actas-por-confirmar): las instalaciones
 * que el técnico cerró y esperan a Administración, la más vieja primero. Cada
 * fila abre el proyecto directo en el paso «Confirmación de Administración».
 * Es la pestaña «Actas por confirmar» de la bandeja «Por revisar».
 */
export function ActaReviewQueue({ lista }: { lista: QueueList<PendingReviewRow> }) {
  const { t } = useTranslation("fieldOps");
  const { items: data, isLoading } = lista;
  return (
    <article className="acta">
      {isLoading ? <p className="acta-empty">{t("acta.loading")}</p> : data.length === 0 ? (
        <p className="acta-empty">{t("acta.empty")}</p>
      ) : (
        <ul className="sales-cases queue-list">
          {data.map((r) => (
            <li key={r.project_id}>
              <Link to={`/projects/${r.project_id}?paso=review`}
                state={{ backTo: "/review?tab=actas", backLabel: t("acta.backLabel") }}>
                <span>
                  <strong>{r.customer_name ?? r.title}</strong>
                  <small>
                    {r.case_number ?? r.title}
                    {r.technician_name && ` · ${r.technician_name}`}
                    {r.completed_date && ` · ${t("acta.closedOn", { date: formatDate(r.completed_date) })}`}
                  </small>
                </span>
                <span className="queue-counts">
                  {r.days_waiting !== null && (
                    <span className={`billing-chip ${r.days_waiting >= 3 ? "is-rejected" : "is-preparing"}`}>
                      ⏱ {r.days_waiting === 0 ? t("acta.today") : t("acta.days", { count: r.days_waiting })}
                    </span>
                  )}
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
