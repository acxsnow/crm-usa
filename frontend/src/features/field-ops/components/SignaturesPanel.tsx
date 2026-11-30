import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trans, useTranslation } from "react-i18next";

import {
  fetchAttestationPdfObjectUrl,
  getAttestation,
  requestCustomerSignature,
  signAsCustomer,
  signAsTechnician,
} from "@/features/field-ops/api";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { SignaturePad } from "@/features/field-ops/SignaturePad";
import { CheckCircleIcon, ClockIcon, SendIcon } from "./icons";
import { formatDateTimeWith, formatDateWith, formatTime } from "@/lib/format";
import { showFile } from "@/lib/fileViewer";

export const attestationKey = (projectId: string) => ["project-attestation", projectId] as const;

const cuando = (iso: string) =>
  formatDateTimeWith(iso, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * Paso «Firmas del acta» (spec 2026-10-18-firmas-del-acta). El técnico firma
 * en pantalla. El cliente firma por un enlace a su correo o, si no tiene
 * correo ni internet, aquí mismo en el celular del técnico. Sin sockets: el
 * botón «Consultar si ya firmó» vuelve a pedir el acta.
 */
export function SignaturesPanel({ projectId, canSign }: { projectId: string; canSign: boolean }) {
  const { t } = useTranslation("fieldOps");
  const qc = useQueryClient();
  const { data: acta, refetch, isFetching } = useQuery({
    queryKey: attestationKey(projectId), queryFn: () => getAttestation(projectId),
  });
  const [error, setError] = useState<string | null>(null);
  const [enPersona, setEnPersona] = useState(false);
  const [nombre, setNombre] = useState("");
  const [consulta, setConsulta] = useState<string | null>(null);
  const listo = (a: unknown) => { setError(null); qc.setQueryData(attestationKey(projectId), a); return qc.invalidateQueries({ queryKey: attestationKey(projectId) }); };

  const firmaTecnico = useMutation({
    mutationFn: (firma: string) => signAsTechnician(projectId, firma),
    onSuccess: listo, onError: (e) => setError(apiErrorMessage(e)),
    meta: { successMessage: t("sig.technicianSaved") },
  });
  const firmaCliente = useMutation({
    mutationFn: (firma: string) => signAsCustomer(projectId, nombre.trim(), firma),
    onSuccess: (a) => { setEnPersona(false); return listo(a); },
    onError: (e) => setError(apiErrorMessage(e)),
    meta: { successMessage: t("sig.customerSaved") },
  });
  const enlace = useMutation({
    mutationFn: () => requestCustomerSignature(projectId),
    onSuccess: () => { setError(null); setConsulta(null); return qc.invalidateQueries({ queryKey: attestationKey(projectId) }); },
    onError: (e) => setError(apiErrorMessage(e, t("sig.linkFailed"))),
    meta: { successMessage: t("sig.linkSent") },
  });

  const consultar = async () => {
    const { data } = await refetch();
    setConsulta(data?.customer_signed_at ? null : t("sig.notSignedYet", { time: formatTime(new Date()) }));
  };

  const enviadoA = acta?.customer_link_sent_to;
  return (
    <div className="acta-body">
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="annex-signatures">
        <div className={`annex-signer ${acta?.technician_signed_at ? "is-signed" : ""}`}>
          <div className="annex-signer-head">
            <strong>{t("sig.technician")}</strong>
            {acta?.technician_signed_at
              ? <span className="acta-chip is-done"><CheckCircleIcon size={16} /> {t("sig.signed")}</span>
              : <span className="acta-chip is-pending"><ClockIcon size={16} /> {t("sig.pending")}</span>}
          </div>
          {acta?.technician_signed_at ? (
            <p className="acta-lead">{t("sig.signedOn", { when: cuando(acta.technician_signed_at) })}</p>
          ) : canSign ? (
            <>
              <p className="acta-lead">{t("sig.signWithFinger")}</p>
              <SignaturePad onCapture={(firma) => firmaTecnico.mutate(firma)} disabled={firmaTecnico.isPending} />
            </>
          ) : <p className="acta-lead">{t("sig.technicianMissing")}</p>}
        </div>

        <div className={`annex-signer ${acta?.customer_signed_at ? "is-signed" : ""}`}>
          <div className="annex-signer-head">
            <strong>{t("sig.customer")}</strong>
            {acta?.customer_signed_at
              ? <span className="acta-chip is-done"><CheckCircleIcon size={16} /> {t("sig.signed")}</span>
              : enviadoA
                ? <span className="acta-chip is-current"><SendIcon size={14} /> {t("sig.linkSentChip")}</span>
                : <span className="acta-chip is-pending"><ClockIcon size={16} /> {t("sig.pending")}</span>}
          </div>
          {acta?.customer_signed_at ? (
            <p className="acta-lead">{acta.customer_name ? t("sig.customerSignedOn", { name: acta.customer_name, when: cuando(acta.customer_signed_at) }) : t("sig.customerSignedOnNoName", { when: cuando(acta.customer_signed_at) })}</p>
          ) : !canSign ? (
            <p className="acta-lead">{t("sig.customerMissing")}</p>
          ) : enPersona ? (
            <>
              <p className="acta-lead">{t("sig.handPhone")}</p>
              <div className="field">
                <label htmlFor="firma-cliente-nombre">{t("sig.signerName")}</label>
                <input id="firma-cliente-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="off" />
              </div>
              <SignaturePad onCapture={(firma) => firmaCliente.mutate(firma)} disabled={!nombre.trim() || firmaCliente.isPending} />
              <button type="button" className="link-button" onClick={() => setEnPersona(false)}>{t("sig.sendLinkInstead")}</button>
            </>
          ) : (
            <>
              {enviadoA ? (
                <>
                  <p className="acta-lead">
                    <Trans i18nKey="sig.linkSentTo" ns="fieldOps" components={{ strong: <strong /> }}
                      values={{ email: enviadoA, expires: acta?.customer_link_expires_at
                        ? t("sig.expiresOn", { date: formatDateWith(acta.customer_link_expires_at, { day: "numeric", month: "short" }) }) : "" }} />
                  </p>
                  {consulta && <p className="acta-hint" role="status">{consulta}</p>}
                  <div className="acta-actions signature-actions">
                    <button type="button" className="acta-btn is-primary" onClick={consultar} disabled={isFetching}>
                      {isFetching ? t("sig.checking") : t("sig.checkSigned")}
                    </button>
                    <button type="button" className="acta-btn" onClick={() => enlace.mutate()} disabled={enlace.isPending}>
                      {enlace.isPending ? t("sig.resending") : t("sig.resend")}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="acta-lead">{t("sig.linkWillArrive")}</p>
                  <div className="acta-actions signature-actions">
                    <button type="button" className="acta-btn is-primary" onClick={() => enlace.mutate()} disabled={enlace.isPending}>
                      {enlace.isPending ? t("sig.resending") : t("sig.sendByEmail")}
                    </button>
                  </div>
                </>
              )}
              <p className="acta-hint">
                {t("sig.noEmail")}{" "}
                <button type="button" className="link-button" onClick={() => setEnPersona(true)}>{t("sig.signHere")}</button>
              </p>
            </>
          )}
        </div>
      </div>

      {acta?.is_fully_signed && (
        <div className="acta-actions signature-actions">
          <button type="button" className="acta-btn" onClick={async () => {
            // En el celular, abrir una pestaña después de esperar la descarga se
            // bloquea: se muestra dentro de la app como los demás archivos.
            const url = await fetchAttestationPdfObjectUrl(acta.id);
            const blob = await (await fetch(url)).blob();
            URL.revokeObjectURL(url);
            showFile(blob, "acta.pdf");
          }}>{t("sig.downloadPdf")}</button>
        </div>
      )}
    </div>
  );
}
