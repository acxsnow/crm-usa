import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import {
  apiErrorMessage,
  confirmTechnicianInfo,
  fieldKeys,
  listReviews,
  returnToTechnician,
  useRefreshProject,
} from "@/features/field-ops/module5Api";
import { TechnicianRecord } from "@/features/field-ops/components/TechnicianRecord";
import { formatDateTimeWith } from "@/lib/format";
import type { Project } from "@/types/fieldOps";


/**
 * Paso "Confirmación" (módulo 6, spec D6.6): Administración revisa lo que
 * registró el técnico y lo confirma, o se lo devuelve con el motivo. Sin esta
 * confirmación no se crea el cobro.
 */
export function ReviewStep({ project, canReview }: { project: Project; canReview: boolean }) {
  const { t } = useTranslation("fieldOps");
  const refresh = useRefreshProject(project.id);
  const { data: historial } = useQuery({ queryKey: fieldKeys.reviews(project.id), queryFn: () => listReviews(project.id) });
  const [error, setError] = useState<string | null>(null);
  const [devolviendo, setDevolviendo] = useState(false);
  const [motivo, setMotivo] = useState("");
  const cerrada = project.status === "completed";

  const done = { onSuccess: () => { setError(null); setDevolviendo(false); setMotivo(""); return refresh(); },
                 onError: (err: unknown) => setError(apiErrorMessage(err)) };
  const confirm = useMutation({ mutationFn: () => confirmTechnicianInfo(project.id), ...done });
  const devolver = useMutation({ mutationFn: () => returnToTechnician(project.id, motivo), ...done });

  return (
    <div className="acta-body">
      {error && <p className="form-error" role="alert">{error}</p>}
      {project.technician_info_confirmed ? (
        <p className="acta-empty">{t("review.confirmed")}</p>
      ) : !cerrada ? (
        <p className="acta-empty">
          {project.returned_reason
            ? t("review.returnedWaiting")
            : t("review.waitingClose")}
        </p>
      ) : canReview ? (
        <>
          <p className="acta-lead">
            {t("review.lead")}
          </p>
          {!devolviendo ? (
            <div className="acta-actions" style={{ justifyContent: "flex-start" }}>
              <button type="button" className="acta-btn is-primary" disabled={confirm.isPending}
                onClick={() => confirm.mutate()}>
                {confirm.isPending ? t("review.confirming") : t("review.confirm")}
              </button>
              <button type="button" className="acta-btn" onClick={() => setDevolviendo(true)}>
                {t("review.sendBack")}
              </button>
            </div>
          ) : (
            <form className="acta-reason" onSubmit={(e) => { e.preventDefault(); devolver.mutate(); }}>
              <label htmlFor="devolver-motivo">{t("review.whatToFix")}</label>
              <input id="devolver-motivo" required minLength={3} value={motivo} autoFocus
                onChange={(e) => setMotivo(e.target.value)} placeholder={t("review.fixPlaceholder")} />
              <div className="acta-actions">
                <button type="submit" className="acta-btn is-primary" disabled={devolver.isPending}>{t("review.return")}</button>
                <button type="button" className="acta-btn is-quiet" onClick={() => setDevolviendo(false)}>{t("review.cancel")}</button>
              </div>
            </form>
          )}
        </>
      ) : (
        <p className="acta-empty">{t("review.pendingOffice")}</p>
      )}

      {/* Lo que dejó el técnico, completo, para revisarlo antes de confirmar. */}
      {cerrada && <TechnicianRecord projectId={project.id} conditions={project.installation_conditions ?? []} />}

      {(historial ?? []).length > 0 && (
        <>
          <h4 className="acta-section-title">{t("review.history")}</h4>
          <ul className="acta-history">
            {(historial ?? []).map((r) => (
              <li key={r.id} className={`is-${r.action}`}>
                <strong>{t(`review.action.${r.action}`)}</strong>
                <span>{formatDateTimeWith(r.created_at, { dateStyle: "medium", timeStyle: "short" })}</span>
                {r.reason && <p>{r.reason}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
