import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PaginationControls } from "@/components/PaginationControls";
import type { QueueList } from "@/features/review/ReviewInboxPage";
import { formatDate } from "@/lib/format";

import "../billing/billing.css";
import "./sales.css";
import { useSubstatusLabel } from "./CaseReviewPage";
import { ApprovalDays } from "./ApprovalDays";
import type { QueueRow } from "./api";

/**
 * Documentos por revisar (módulo 3): los expedientes en revisión que tienen
 * algo pendiente o rechazado, los que más llevan esperando primero. Es la
 * pestaña «Documentos» de la bandeja «Por revisar» (`ReviewInboxPage`).
 */
export function DocumentsQueue({ lista }: { lista: QueueList<QueueRow> }) {
  const { t } = useTranslation("sales");
  const subLabel = useSubstatusLabel();
  const { items: data, isLoading } = lista;
  return (
    <article className="acta">
      {isLoading ? <p className="acta-empty">{t("common.loading")}</p> : data.length === 0 ? (
        <p className="acta-empty">{t("queue.allReviewed")}</p>
      ) : (
        <ul className="sales-cases queue-list">
          {data.map((r) => (
            <li key={r.case_id}>
              <Link to={`/cases/${r.case_id}/review`}>
                <span>
                  <strong>{r.customer_name ?? r.case_number}</strong>
                  <small>
                    {r.case_number}{r.program_name ? ` · ${r.program_name}` : ""}
                    {r.substatus_code && subLabel(r.substatus_code) ? ` · ${subLabel(r.substatus_code)}` : ` · ${r.stage_label}`}
                    {r.submitted_at && t("queue.sent", { date: formatDate(r.submitted_at) })}
                  </small>
                </span>
                <span className="queue-counts">
                  <ApprovalDays wait={r.approval_wait} />
                  {r.pending > 0 && <span className="billing-chip is-preparing">{t("queue.toReview", { count: r.pending })}</span>}
                  {r.rejected > 0 && <span className="billing-chip is-rejected">{t("queue.rejected", { count: r.rejected })}</span>}
                  <span className="billing-chip is-accepted">{t("queue.accepted", { count: r.accepted })}</span>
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
