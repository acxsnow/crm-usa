import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { transitionCase } from "./api";

/**
 * Cerrar el expediente con su motivo. Administración lo hace desde cualquier
 * etapa (`cases.close_admin`); el vendedor, el suyo mientras es «Nuevo
 * prospecto» (1 dic 2026: la puerta se abrió por error o no siguió).
 */
export function CloseCase({ caseId, onDone, hint }: { caseId: string; onDone: () => void; hint?: string }) {
  const { t } = useTranslation("sales");
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const cerrar = useMutation({
    mutationFn: () => transitionCase(caseId, { to_stage: "closed", reason: motivo }),
    onSuccess: () => { setAbierto(false); setMotivo(""); setError(null); onDone(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  return (
    <article className="acta review-close">
      <h2>{t("caseReview.closeTitle")}</h2>
      {!abierto ? (
        <>
          <p className="review-hint">{hint ?? t("caseReview.closeHint")}</p>
          <button type="button" className="acta-btn is-quiet review-danger" onClick={() => setAbierto(true)}>{t("caseReview.closeOpen")}</button>
        </>
      ) : (
        <form className="review-form" onSubmit={(e) => { e.preventDefault(); cerrar.mutate(); }}>
          <div className="form-field">
            <label className="form-label" htmlFor="close-motivo">{t("caseReview.closeReason")}</label>
            <textarea id="close-motivo" rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus />
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="acta-actions">
            <button type="submit" className="acta-btn is-line review-danger" disabled={!motivo.trim() || cerrar.isPending}>
              {cerrar.isPending ? t("caseReview.closing") : t("caseReview.confirmClose")}</button>
            <button type="button" className="acta-btn is-quiet" onClick={() => setAbierto(false)}>{t("common.cancel")}</button>
          </div>
        </form>
      )}
    </article>
  );
}
