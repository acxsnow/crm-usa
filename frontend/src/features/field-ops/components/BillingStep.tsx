import { useState } from "react";
import { Link } from "react-router-dom";
import { Trans, useTranslation } from "react-i18next";
import { FileDrop, HEIC_ACCEPT } from "@/components/FileDrop";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  billingKeys,
  createClaim,
  getEligibility,
  listClaims,
  money,
  openInvoicePreview,
  shortDay,
  useRefreshBilling,
} from "@/features/billing/billingApi";
import { listProjectEvidence, uploadClosedPermit } from "@/features/field-ops/api";
import { useAuth } from "@/features/auth/AuthContext";
import { fetchPage } from "@/lib/pagination";
import type { Quote } from "@/types/billing";
import { apiErrorMessage, fieldKeys } from "@/features/field-ops/module5Api";
import { CLAIM_STATUS_LABELS, type EligibleProgram } from "@/types/billing";
import type { Project } from "@/types/fieldOps";

/**
 * Paso "Cobro" del acta (módulo 6): qué programas aplican a la dirección en la
 * fecha de la instalación, los cobros que ya existen y crear los que faltan.
 * El seguimiento (checklist, radicar, pago) va en el detalle del cobro.
 */
export function BillingStep({ project, canCreate, canRead, canUploadPermit = false }: {
  project: Project; canCreate: boolean; canRead: boolean; canUploadPermit?: boolean;
}) {
  const { t } = useTranslation("fieldOps");
  const { data: elegibilidad, error: errorElegibilidad } = useQuery({
    queryKey: billingKeys.eligibility(project.id), queryFn: () => getEligibility(project.id), enabled: canRead,
  });
  const { data: cobros } = useQuery({
    queryKey: billingKeys.projectClaims(project.id), queryFn: () => listClaims({ project_id: project.id }),
    enabled: canRead,
  });

  if (!canRead) return <p className="acta-empty">{t("billing.officeOnly")}</p>;
  // El cobro al cliente no espera a los programas (trabajo particular).
  if (errorElegibilidad) return <div className="acta-body"><CustomerBilling project={project} /><p className="form-error">{apiErrorMessage(errorElegibilidad)}</p></div>;
  if (!elegibilidad) return <div className="acta-body"><CustomerBilling project={project} /><p className="acta-empty">{t("billing.loadingPrograms")}</p></div>;

  const vivos = (cobros ?? []).filter((c) => c.status !== "withdrawn");
  const sinCobro = elegibilidad.programs.filter((p) => !p.claim_id);

  return (
    <div className="acta-body">
      <p className="acta-lead">
        {elegibilidad.installation_date
          ? <Trans i18nKey="billing.programsAsOf" ns="fieldOps" values={{ date: shortDay(elegibilidad.installation_date) }} components={{ strong: <strong /> }} />
          : t("billing.notClosedYet")}
      </p>

      {project.case_id && <ClosedPermit projectId={project.id} canUpload={canUploadPermit} />}

      <CustomerBilling project={project} />

      {vivos.length > 0 && (
        <>
          <h4 className="acta-section-title">{t("billing.claimsHeading")}</h4>
          <ul className="billing-claim-list">
            {vivos.map((c) => (
              <li key={c.id}>
                <Link to={`/invoices/claims/${c.id}`} className="billing-claim-row">
                  <span className="billing-claim-program">{c.program_name}</span>
                  <span className="billing-amount">{money(c.amount)}</span>
                  <span className={`billing-chip is-${c.status}`}>{CLAIM_STATUS_LABELS[c.status]}</span>
                  <span className="billing-claim-go" aria-hidden="true">›</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      {sinCobro.length > 0 && (
        <>
          <h4 className="acta-section-title">{elegibilidad.case_program_id ? t("billing.projectProgram") : vivos.length ? t("billing.otherPrograms") : t("billing.programs")}</h4>
          <ul className="billing-claim-list">
            {sinCobro.map((p) => (
              <ProgramRow key={p.program_id} project={project} program={p}
                canCreate={canCreate && elegibilidad.technician_info_confirmed} />
            ))}
          </ul>
        </>
      )}
      {elegibilidad.programs.length === 0 && (
        <p className="acta-empty">{t("billing.noPrograms")}</p>
      )}
      {canCreate && !elegibilidad.technician_info_confirmed && (
        <p className="info-banner">{t("billing.waitConfirm")}</p>
      )}
    </div>
  );
}

/**
 * Cobro al cliente (1 dic 2026): la obra que nace de una cotización se le cobra
 * al cliente, no a un programa. Al aceptar la cotización ya nació su factura;
 * emitirla, mandar el enlace de pago y registrar pagos se hace en la cotización.
 */
function CustomerBilling({ project }: { project: Project }) {
  const { t } = useTranslation("fieldOps");
  const puede = useAuth().hasPermission("quotes.manage");
  const { data } = useQuery({
    queryKey: ["quotes", "project", project.id],
    queryFn: () => fetchPage<Quote>("/billing/quotes", 1, 20, { project_id: project.id }),
    enabled: puede,
  });
  const cotizaciones = data?.items ?? [];
  if (!puede || (project.case_id && cotizaciones.length === 0)) return null;
  return (
    <>
      <h4 className="acta-section-title">{t("billing.customerHeading")}</h4>
      {cotizaciones.length === 0 ? <p className="acta-empty">{t("billing.customerNone")}</p> : (
        <ul className="billing-claim-list">
          {cotizaciones.map((q) => (
            <li key={q.id}>
              <Link to={`/invoices/quotes/${q.id}`} className="billing-claim-row">
                <span className="billing-claim-program">{q.quote_number}{q.title ? ` · ${q.title}` : ""}</span>
                <span className="billing-amount">{money(q.total)}</span>
                <span className={`billing-chip is-${q.status}`}>{q.status_label}</span>
                <span className="billing-claim-go" aria-hidden="true">›</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {cotizaciones.some((q) => q.status === "accepted") && <p className="review-hint">{t("billing.customerHint")}</p>}
    </>
  );
}

function ProgramRow({ project, program, canCreate }: { project: Project; program: EligibleProgram; canCreate: boolean }) {
  const { t } = useTranslation("fieldOps");
  const refresh = useRefreshBilling();
  const [error, setError] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  const [pidiendoMotivo, setPidiendoMotivo] = useState(false);
  const crear = useMutation({
    mutationFn: () => createClaim(project.id, program.program_id, motivo || undefined),
    onSuccess: () => { setError(null); setPidiendoMotivo(false); return refresh(project.id); },
    onError: (err) => setError(apiErrorMessage(err)),
  });
  const preview = useMutation({
    mutationFn: () => openInvoicePreview({ kind: "rebate", project_id: project.id, program_id: program.program_id }),
    onError: (err) => setError(apiErrorMessage(err)),
    meta: { silent: true },  // abre la vista previa, no guarda
  });

  return (
    <li className={`billing-program ${program.applies ? "is-applies" : "is-out"}`}>
      <div className="billing-program-head">
        <div>
          <strong>{program.program_name}</strong>
          <span className="billing-program-why">
            {program.applies ? t("billing.applies", { label: program.jurisdiction_label }) : t("billing.outOfZone")}
          </span>
        </div>
        <span className="billing-amount">{program.rate != null ? money(program.rate) : t("billing.noRate")}</span>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {canCreate && program.rate != null && !pidiendoMotivo && (
        <div className="acta-actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className={`acta-btn ${program.applies ? "is-primary" : ""}`} disabled={crear.isPending}
            onClick={() => (program.applies ? crear.mutate() : setPidiendoMotivo(true))}>
            {crear.isPending ? t("billing.creating") : t("billing.createClaim")}
          </button>
          <button type="button" className="acta-btn is-quiet" disabled={preview.isPending} onClick={() => preview.mutate()}>
            {t("billing.previewInvoice")}
          </button>
        </div>
      )}
      {pidiendoMotivo && (
        <form className="acta-reason" onSubmit={(e) => { e.preventDefault(); crear.mutate(); }}>
          <label htmlFor={`motivo-${program.program_id}`}>{t("billing.whyOutOfZone")}</label>
          <input id={`motivo-${program.program_id}`} required minLength={3} value={motivo} autoFocus
            onChange={(e) => setMotivo(e.target.value)} placeholder={t("billing.exceptionPlaceholder")} />
          <div className="acta-actions">
            <button type="submit" className="acta-btn is-primary" disabled={crear.isPending}>{t("billing.createClaim")}</button>
            <button type="button" className="acta-btn is-quiet" onClick={() => setPidiendoMotivo(false)}>{t("billing.cancel")}</button>
          </div>
        </form>
      )}
    </li>
  );
}

/**
 * El permiso cerrado (firmado por el inspector) se sube siempre antes de
 * cobrar, pero no frena el cobro: a veces se cobra sin haber pasado (cliente,
 * 5 nov 2026). Es la misma evidencia que deja la inspección aprobada.
 */
function ClosedPermit({ projectId, canUpload }: { projectId: string; canUpload: boolean }) {
  const { t } = useTranslation("fieldOps");
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const { data: evidencias } = useQuery({
    queryKey: ["project-evidence", projectId, "all"], queryFn: () => listProjectEvidence(projectId),
  });
  const subir = useMutation({
    mutationFn: (file: File) => uploadClosedPermit(projectId, file),
    // El firmado también aprueba el permiso (20 dic 2026): se refresca su estado.
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: fieldKeys.permits(projectId) });
      return qc.invalidateQueries({ queryKey: ["project-evidence", projectId], exact: false });
    },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const subido = (evidencias ?? []).filter((e) => e.category === "permit_signed");
  return (
    <div className={`info-banner closed-permit${subido.length ? " is-done" : " permit-missing-banner"}`} role="status">
      {subido.length
        ? <Trans i18nKey="billing.permitUploaded" ns="fieldOps" values={{ date: shortDay(subido[subido.length - 1].captured_at ?? subido[subido.length - 1].created_at) }} components={{ strong: <strong /> }} />
        : <Trans i18nKey="billing.permitMissing" ns="fieldOps" components={{ strong: <strong /> }} />}
      {canUpload && (
        <FileDrop className="acta-btn closed-permit-upload" accept={`image/*,${HEIC_ACCEPT}`} capture="environment"
          disabled={subir.isPending} onFile={(f) => subir.mutate(f)}>
          {subir.isPending ? t("billing.uploading") : subido.length ? t("billing.uploadAnother") : t("billing.uploadPermit")}
        </FileDrop>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  );
}
