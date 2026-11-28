import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";

import "./billing.css";
import { useAuth } from "@/features/auth/AuthContext";
import { ActaSteps, type RecordStep, type StepState } from "@/features/field-ops/components/InstallationRecord";
import { apiErrorMessage, localISODate } from "@/features/field-ops/module5Api";
import { CLAIM_STATUS_LABELS, REJECTION_CATEGORIES, type ClaimDetail } from "@/types/billing";
import {
  billingKeys,
  confirmCheck,
  getClaim,
  money,
  openInvoicePdf,
  payClaim,
  reissueClaimInvoice,
  rejectClaim,
  removeCheck,
  shortDay,
  submitClaim,
  useRefreshBilling,
  withdrawClaim,
} from "./billingApi";

/**
 * El cobro de un programa como hoja paso a paso, igual que el acta de
 * instalación: creado → checklist → radicar → respuesta del programa →
 * pagado. El paso actual queda abierto; los demás se abren a mano.
 */
export function ClaimDetailPage() {
  const { claimId } = useParams<{ claimId: string }>();
  const { data: claim, isLoading } = useQuery({ queryKey: billingKeys.claim(claimId!), queryFn: () => getClaim(claimId!) });
  const { hasPermission } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const { t } = useTranslation("billing");

  if (isLoading || !claim) return <p>{t("common.loading")}</p>;
  const puede = hasPermission("billing.submit");
  const pagar = hasPermission("invoices.record_payment");
  const abierto = claim.status === "preparing" || claim.status === "rejected";
  const retirado = claim.status === "withdrawn";
  const cumplidos = claim.requirements.filter((r) => r.met).length;
  const ultimo = claim.attempts[claim.attempts.length - 1];
  const radicado = claim.status === "submitted" || claim.status === "paid";

  const st = (done: boolean, current: boolean, locked = false): StepState =>
    done ? "done" : retirado ? "locked" : current ? "current" : locked ? "locked" : "pending";

  const steps: RecordStep[] = [
    {
      key: "created", title: t("claim.step.created"), state: "done",
      summary: t("claim.step.createdSummary", { date: shortDay(claim.installation_date), invoice: claim.invoice?.invoice_number ?? t("claim.step.voided") }),
      body: <InvoiceStep claim={claim} canReissue={!retirado && claim.status !== "paid" && puede} onError={setError} />,
    },
    {
      key: "checklist", title: t("claim.step.checklist"),
      state: st(radicado || (abierto && claim.ready_to_submit), abierto && !claim.ready_to_submit),
      summary: t("claim.step.checklistSummary", { done: cumplidos, total: claim.requirements.length }),
      body: <Checklist claim={claim} editable={abierto && puede} onError={setError} />,
    },
    {
      key: "submit", title: claim.status === "rejected" ? t("claim.step.resubmit") : t("claim.step.submit"),
      state: st(radicado, abierto && claim.ready_to_submit, !claim.ready_to_submit),
      summary: radicado && ultimo
        ? t("claim.step.submittedSummary", { date: shortDay(ultimo.submitted_on) }) + (ultimo.portal_reference ? ` · ${t("claim.step.ref", { ref: ultimo.portal_reference })}` : "")
        : claim.status === "rejected" ? t("claim.step.fixAndResubmit")
        : claim.ready_to_submit ? t("claim.step.readyToFile") : t("claim.step.unlockedByChecklist"),
      body: abierto && puede
        ? <SubmitStep claim={claim} onError={setError} />
        : <p className="acta-empty">{radicado ? t("claim.step.filedNote") : t("claim.step.filedBy")}</p>,
    },
    {
      key: "response", title: t("claim.step.response"),
      state: st(claim.status === "paid", claim.status === "submitted", !radicado && claim.status !== "rejected"),
      chip: claim.status === "rejected" ? t("claim.step.rejectedChip") : undefined,
      summary: claim.status === "rejected" && ultimo
        ? t("claim.step.rejectedSummary", { date: shortDay(ultimo.resolved_on), reason: ultimo.rejection_reason })
        : claim.status === "submitted" ? t("claim.step.waitingPayOrReject")
        : claim.status === "paid" ? t("claim.step.paidOn", { date: shortDay(claim.paid_on) }) : t("claim.step.afterFiling"),
      body: <ResponseStep claim={claim} canReject={puede} canPay={pagar} onError={setError} />,
    },
    {
      key: "paid", title: t("claim.step.paid"), state: st(claim.status === "paid", false, claim.status !== "paid"),
      summary: claim.status === "paid"
        ? `${money(claim.paid_amount)}${claim.difference && Math.abs(claim.difference) >= 0.01 ? ` · ${t("claim.step.difference", { amount: money(claim.difference) })}` : ""}`
        : t("claim.step.projectPaidNote"),
      body: <PaidStep claim={claim} />,
    },
  ];

  return (
    <div className="acta-page">
      <Link to="/invoices" className="acta-back"><span aria-hidden="true">‹</span> {t("claim.back")}</Link>
      <article className="acta" aria-label={t("claim.title", { program: claim.program_name })}>
        <header className="acta-header">
          <div className="acta-title-row">
            <h1 className="acta-title">{t("claim.title", { program: claim.program_name })}</h1>
            <span className="acta-amount money">{money(claim.amount)}</span>
          </div>
          <dl className="acta-meta">
            <div><dt>{t("claim.customer")}</dt><dd>{claim.customer_name ?? "—"}</dd></div>
            <div><dt>{t("claim.project")}</dt><dd className="acta-data">
              <Link to={`/projects/${claim.project_id}`}>{claim.case_number ?? t("claim.viewCertificate")}</Link></dd></div>
            <div><dt>{t("claim.address")}</dt><dd>{claim.address ?? "—"}</dd></div>
            <div><dt>{t("claim.status")}</dt><dd><span className={`billing-chip is-${claim.status}`}>{CLAIM_STATUS_LABELS[claim.status]}</span></dd></div>
          </dl>
          {!claim.applies && <p className="acta-note">{t("claim.outOfZone", { reason: claim.override_reason })}</p>}
        </header>
        {error && <p className="form-error" role="alert">{error}</p>}
        {retirado && <p className="info-banner">{t("claim.withdrawnBanner", { reason: claim.withdrawn_reason })}</p>}
        <ActaSteps steps={steps} />
        {!retirado && claim.status !== "paid" && puede && <Withdraw claim={claim} onError={setError} />}
      </article>
    </div>
  );
}

type StepProps = { claim: ClaimDetail; onError: (m: string | null) => void };

function useClaimAction<T>(claim: ClaimDetail, fn: (v: T) => Promise<unknown>, onError: StepProps["onError"], after?: () => void) {
  const refresh = useRefreshBilling();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { onError(null); after?.(); return refresh(claim.project_id); },
    onError: (err) => onError(apiErrorMessage(err)),
  });
}

function InvoiceStep({ claim, canReissue, onError }: StepProps & { canReissue: boolean }) {
  const { t } = useTranslation("billing");
  const [motivo, setMotivo] = useState("");
  const [abierto, setAbierto] = useState(false);
  const reissue = useClaimAction(claim, () => reissueClaimInvoice(claim.id, motivo), onError, () => { setAbierto(false); setMotivo(""); });
  const f = claim.invoice;
  if (!f) return <p className="acta-empty">{t("claim.invoice.none")}</p>;
  return (
    <div className="acta-body">
      <div className="billing-invoice-line">
        <div>
          <strong>{f.invoice_number}</strong>
          <span>{t("claim.invoice.issued", { issued: shortDay(f.issue_date), due: shortDay(f.due_date) })}</span>
          <span>{t("claim.invoice.split", { program: money(f.amount), customer: money(f.customer_total) })}</span>
        </div>
        <div className="acta-actions">
          <button type="button" className="acta-btn" onClick={() => openInvoicePdf(f.id)}>{t("claim.invoice.viewPdf")}</button>
          {canReissue && !abierto && <button type="button" className="acta-btn is-quiet" onClick={() => setAbierto(true)}>{t("claim.invoice.reissue")}</button>}
        </div>
      </div>
      {abierto && (
        <form className="acta-reason" onSubmit={(e) => { e.preventDefault(); reissue.mutate(undefined); }}>
          <label htmlFor="refacturar">{t("claim.invoice.reasonLabel")}</label>
          <input id="refacturar" required minLength={3} value={motivo} onChange={(e) => setMotivo(e.target.value)}
            placeholder={t("claim.invoice.reasonPlaceholder")} autoFocus />
          <div className="acta-actions">
            <button type="submit" className="acta-btn is-primary" disabled={reissue.isPending}>{t("claim.invoice.voidAndReissue")}</button>
            <button type="button" className="acta-btn is-quiet" onClick={() => setAbierto(false)}>{t("common.cancel")}</button>
          </div>
        </form>
      )}
    </div>
  );
}

function Checklist({ claim, editable, onError }: StepProps & { editable: boolean }) {
  const { t } = useTranslation("billing");
  const confirmar = useClaimAction(claim, (code: string) => confirmCheck(claim.id, code), onError);
  const quitar = useClaimAction(claim, (code: string) => removeCheck(claim.id, code), onError);
  const cumplidos = claim.requirements.filter((r) => r.met).length;
  return (
    <div className="acta-requirements">
      <div className="acta-progress">
        <span>{t("claim.checklist.progress", { done: cumplidos, total: claim.requirements.length })}</span>
        <span className="acta-progress-bar" aria-hidden="true">
          <span style={{ width: `${claim.requirements.length ? (cumplidos / claim.requirements.length) * 100 : 0}%` }} />
        </span>
      </div>
      <ul className="billing-req">
        {claim.requirements.map((r) => (
          <li key={r.code} className={r.met ? "is-met" : undefined}>
            <span className="acta-tick" aria-hidden="true">{r.met ? "✓" : ""}</span>
            <span className="billing-req-label">
              {r.label}
              {!r.met && r.detail && <small>{r.detail}</small>}
              {r.kind === "auto" && <small className="is-auto">{t("claim.checklist.auto")}</small>}
              {r.met && r.kind === "manual" && r.confirmed_at && <small className="is-auto">{t("claim.checklist.confirmedOn", { date: shortDay(r.confirmed_at) })}</small>}
            </span>
            {editable && r.kind === "manual" && (
              r.met
                ? <button type="button" className="acta-btn is-quiet" onClick={() => quitar.mutate(r.code)}>{t("claim.checklist.undo")}</button>
                : <button type="button" className="acta-btn is-line" onClick={() => confirmar.mutate(r.code)}>{t("claim.checklist.confirm")}</button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SubmitStep({ claim, onError }: StepProps) {
  const { t } = useTranslation("billing");
  const [ref, setRef] = useState("");
  const [fecha, setFecha] = useState(localISODate());
  const radicar = useClaimAction(claim, () => submitClaim(claim.id, { portal_reference: ref || undefined, submitted_on: fecha }), onError);
  if (!claim.ready_to_submit) return <p className="acta-empty">{t("claim.submit.completeChecklist")}</p>;
  return (
    <form className="panel-form" onSubmit={(e) => { e.preventDefault(); radicar.mutate(undefined); }}>
      <div className="field"><label htmlFor="rad-ref">{t("claim.submit.portalRef")}</label>
        <input id="rad-ref" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="LADWP-88231" /></div>
      <div className="field"><label htmlFor="rad-fecha">{t("claim.submit.filingDate")}</label>
        <input id="rad-fecha" type="date" max={localISODate()} value={fecha} onChange={(e) => setFecha(e.target.value)} /></div>
      <button type="submit" className="acta-btn is-primary" disabled={radicar.isPending}>
        {radicar.isPending ? t("claim.submit.filing") : t("claim.submit.file")}
      </button>
    </form>
  );
}

function ResponseStep({ claim, canReject, canPay, onError }: StepProps & { canReject: boolean; canPay: boolean }) {
  const { t } = useTranslation("billing");
  const [monto, setMonto] = useState(String(claim.amount));
  const [fecha, setFecha] = useState(localISODate());
  const [ref, setRef] = useState("");
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [categoria, setCategoria] = useState("documentary");
  const [devolver, setDevolver] = useState(false);
  const pagar = useClaimAction(claim, () => payClaim(claim.id, { amount: Number(monto), paid_on: fecha, reference: ref || undefined }), onError);
  const rechazar = useClaimAction(claim, () => rejectClaim(claim.id, {
    reason: motivo, category: categoria, return_to_technician: categoria === "technical" && devolver,
  }), onError, () => setRechazando(false));
  const diferencia = Number(monto) - claim.amount;

  return (
    <div className="acta-body">
      {claim.status === "submitted" && canPay && !rechazando && (
        <>
          <h4 className="acta-section-title">{t("claim.response.paymentArrived")}</h4>
          <form className="panel-form" onSubmit={(e) => { e.preventDefault(); pagar.mutate(undefined); }}>
            <div className="field"><label htmlFor="pago-monto">{t("claim.response.amountReceived")}</label>
              <input id="pago-monto" type="number" step="0.01" min="0.01" required value={monto} onChange={(e) => setMonto(e.target.value)} /></div>
            <div className="field"><label htmlFor="pago-fecha">{t("claim.response.date")}</label>
              <input id="pago-fecha" type="date" max={localISODate()} required value={fecha} onChange={(e) => setFecha(e.target.value)} /></div>
            <div className="field"><label htmlFor="pago-ref">{t("claim.response.checkOrTransfer")}</label>
              <input id="pago-ref" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="CHK-10442" /></div>
            <button type="submit" className="acta-btn is-primary" disabled={pagar.isPending}>{t("claim.response.recordPayment")}</button>
          </form>
          {Math.abs(diferencia) >= 0.01 && (
            <p className={`billing-diff ${diferencia < 0 ? "is-short" : "is-over"}`}>
              {diferencia < 0 ? t("claim.response.shortBy", { amount: money(-diferencia) }) : t("claim.response.overBy", { amount: money(diferencia) })}
            </p>
          )}
        </>
      )}
      {claim.status === "submitted" && canReject && (
        rechazando ? (
          <form className="panel-form" onSubmit={(e) => { e.preventDefault(); rechazar.mutate(undefined); }}>
            <div className="field"><label htmlFor="rech-cat">{t("claim.response.rejectionType")}</label>
              <select id="rech-cat" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
                {Object.entries(REJECTION_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></div>
            <div className="field billing-span"><label htmlFor="rech-motivo">{t("claim.response.programSaid")}</label>
              <input id="rech-motivo" required minLength={3} value={motivo} onChange={(e) => setMotivo(e.target.value)}
                placeholder={t("claim.response.programSaidPlaceholder")} /></div>
            {categoria === "technical" && (
              <label className="billing-check billing-span">
                <input type="checkbox" checked={devolver} onChange={(e) => setDevolver(e.target.checked)} />
                {t("claim.response.returnToTechnician")}
              </label>
            )}
            <div className="acta-actions billing-span" style={{ justifyContent: "flex-start" }}>
              <button type="submit" className="acta-btn is-primary" disabled={rechazar.isPending}>{t("claim.response.recordRejection")}</button>
              <button type="button" className="acta-btn is-quiet" onClick={() => setRechazando(false)}>{t("common.cancel")}</button>
            </div>
          </form>
        ) : (
          <div className="acta-actions" style={{ justifyContent: "flex-start", marginTop: "0.75rem" }}>
            <button type="button" className="acta-btn is-quiet" onClick={() => setRechazando(true)}>{t("claim.response.programRejected")}</button>
          </div>
        )
      )}
      {claim.attempts.length > 0 && (
        <>
          <h4 className="acta-section-title">{t("claim.response.filings")}</h4>
          <ol className="acta-history">
            {claim.attempts.map((a, n) => (
              <li key={a.id} className={a.result === "rejected" ? "is-returned" : a.result === "paid" ? "is-confirmed" : undefined}>
                <strong>{t("claim.response.attempt", { n: n + 1 })}</strong>
                <span>{t("claim.response.filedOn", { date: shortDay(a.submitted_on) })}{a.portal_reference ? ` · ${t("claim.step.ref", { ref: a.portal_reference })}` : ""}</span>
                <p>{a.result === "pending" ? t("claim.response.waiting")
                  : a.result === "paid" ? t("claim.response.paidOn", { date: shortDay(a.resolved_on) })
                  : t("claim.response.rejectedOn", { date: shortDay(a.resolved_on), category: REJECTION_CATEGORIES[a.rejection_category ?? ""]?.toLowerCase(), reason: a.rejection_reason })}</p>
              </li>
            ))}
          </ol>
        </>
      )}
      {claim.attempts.length === 0 && <p className="acta-empty">{t("claim.response.notFiledYet")}</p>}
    </div>
  );
}

function PaidStep({ claim }: { claim: ClaimDetail }) {
  const { t } = useTranslation("billing");
  if (claim.status !== "paid") return <p className="acta-empty">{t("claim.paidStep.pending")}</p>;
  const d = claim.difference ?? 0;
  return (
    <dl className="billing-paid">
      <div><dt>{t("claim.paidStep.received")}</dt><dd className="money">{money(claim.paid_amount)}</dd></div>
      <div><dt>{t("claim.response.date")}</dt><dd>{shortDay(claim.paid_on)}</dd></div>
      <div><dt>{t("claim.paidStep.reference")}</dt><dd>{claim.payment_reference ?? "—"}</dd></div>
      <div><dt>{t("claim.paidStep.difference")}</dt>
        <dd className={`money ${Math.abs(d) >= 0.01 ? (d < 0 ? "billing-diff is-short" : "billing-diff is-over") : ""}`}>{money(d)}</dd></div>
    </dl>
  );
}

function Withdraw({ claim, onError }: StepProps) {
  const { t } = useTranslation("billing");
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const retirar = useClaimAction(claim, () => withdrawClaim(claim.id, motivo), onError, () => setAbierto(false));
  return (
    <footer className="acta-footer">
      {!abierto ? (
        <button type="button" className="acta-btn is-quiet" onClick={() => setAbierto(true)}>{t("claim.withdraw.open")}</button>
      ) : (
        <form className="acta-reason" onSubmit={(e) => { e.preventDefault(); retirar.mutate(undefined); }}>
          <label htmlFor="retirar">{t("claim.withdraw.reasonLabel")}</label>
          <input id="retirar" required minLength={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus />
          <div className="acta-actions">
            <button type="submit" className="acta-btn is-primary" disabled={retirar.isPending}>{t("claim.withdraw.confirm")}</button>
            <button type="button" className="acta-btn is-quiet" onClick={() => setAbierto(false)}>{t("common.cancel")}</button>
          </div>
        </form>
      )}
    </footer>
  );
}
