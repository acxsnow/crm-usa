import { DataTable } from "@/components/DataTable";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import "./billing.css";
import { useAuth } from "@/features/auth/AuthContext";
import { ActaSteps, type RecordStep, type StepState } from "@/features/field-ops/components/InstallationRecord";
import { apiErrorMessage, localISODate } from "@/features/field-ops/module5Api";
import { LINE_KIND_LABELS, type Invoice, type LineInput, type QuoteDetail } from "@/types/billing";
import { recordInvoicePayment } from "./api";
import {
  acceptQuote,
  billingKeys,
  createQuoteLink,
  getQuote,
  importProjectServices,
  issueInvoice,
  money,
  openInvoicePdf,
  rejectQuote,
  replaceInvoiceLines,
  reviseQuote,
  sendQuote,
  shortDay,
  updateQuote,
} from "./billingApi";
import { LinesEditor, toInputs } from "./LinesEditor";

/**
 * Trabajo particular como hoja paso a paso (spec D6.7): armar la cotización →
 * respuesta del cliente → factura → pagos. Un borrador se edita; una enviada
 * se ajusta con una versión nueva y la anterior queda en el historial.
 */
export function QuoteDetailPage() {
  const { t } = useTranslation("billing");
  const { quoteId } = useParams<{ quoteId: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const { data: q } = useQuery({ queryKey: billingKeys.quote(quoteId!), queryFn: () => getQuote(quoteId!) });
  const [error, setError] = useState<string | null>(null);
  const [lineas, setLineas] = useState<LineInput[]>([]);
  const [motivo, setMotivo] = useState("");
  const [rechazando, setRechazando] = useState(false);
  const [opciones, setOpciones] = useState<{ key: string; label: string }[]>([]);
  const [elegida, setElegida] = useState("");
  const [enlace, setEnlace] = useState<string | null>(null);
  useEffect(() => {
    if (!q) return;
    setLineas(toInputs(q.lines));
    setOpciones(q.options.map((o) => ({ key: o.key, label: o.label })));
    setElegida((actual) => actual || q.accepted_option || "");
  }, [q]);

  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ["quote"] }), qc.invalidateQueries({ queryKey: billingKeys.quotes }),
    qc.invalidateQueries({ queryKey: ["invoices"] }), qc.invalidateQueries({ queryKey: billingKeys.dashboard }),
  ]);
  const act = <T, V = void>(fn: (v: V) => Promise<T>, after?: (r: T) => void) => ({
    mutationFn: fn,
    onSuccess: (r: T) => { setError(null); after?.(r); return refresh(); },
    onError: (err: unknown) => setError(apiErrorMessage(err)),
  });
  const cuerpo = () => ({ lines: lineas, options: opciones });
  const guardar = useMutation(act(() => updateQuote(quoteId!, cuerpo())));
  const enviar = useMutation(act(async () => { await updateQuote(quoteId!, cuerpo()); return sendQuote(quoteId!); }));
  const compartir = useMutation(act((porCorreo: boolean) => createQuoteLink(quoteId!, porCorreo), (r) => setEnlace(r.url)));
  const ajustar = useMutation(act(() => reviseQuote(quoteId!), (n) => navigate(`/invoices/quotes/${n.id}`)));
  const aceptar = useMutation(act(() => acceptQuote(quoteId!, elegida || undefined)));
  const rechazar = useMutation(act(() => rejectQuote(quoteId!, motivo), () => setRechazando(false)));

  if (!q) return <p>{t("common.loading")}</p>;
  const puede = hasPermission("quotes.manage");
  const borrador = q.status === "draft";
  const reemplazada = q.status === "superseded";
  const aceptada = q.status === "accepted";
  const f = q.invoice;
  const emitida = f?.document_status === "issued";
  const pagada = emitida && f!.balance <= 0;
  const cliente = q.customer_name ?? t("inbox.row.customer");
  const conOpciones = q.options.length > 0;
  const montoTitulo = conOpciones && !aceptada
    ? t("qd.from", { amount: money(Math.min(...q.options.map((o) => o.total))) }) : money(q.total);
  const nombreOpcion = q.options.find((o) => o.key === q.accepted_option)?.label;
  const agregarOpcion = () => {
    const usadas = new Set(opciones.map((o) => o.key));
    const clave = ["A", "B", "C", "D"].find((k) => !usadas.has(k));
    if (clave) setOpciones([...opciones, { key: clave, label: [t("qd.optionNames.basic"), t("qd.optionNames.better"), t("qd.optionNames.premium"), t("qd.optionNames.other")][opciones.length] }]);
  };
  const quitarOpcion = (clave: string) => {
    setOpciones(opciones.filter((o) => o.key !== clave));
    setLineas(lineas.map((l) => (l.option_key === clave ? { ...l, option_key: null } : l)));
  };
  const renombrar = (clave: string, label: string) =>
    setOpciones(opciones.map((o) => (o.key === clave ? { ...o, label } : o)));
  const st = (done: boolean, current: boolean, locked = false): StepState =>
    done ? "done" : reemplazada ? "locked" : current ? "current" : locked ? "locked" : "pending";

  const steps: RecordStep[] = [
    {
      key: "quote", title: t("qd.step.build"), state: st(!borrador, borrador),
      summary: `${t("qd.lineCount", { count: q.lines.length })} · ${montoTitulo}${q.sent_at ? ` · ${t("qd.sentOn", { date: shortDay(q.sent_at) })}` : ""}`,
      body: borrador && puede ? (
        <form onSubmit={(e) => { e.preventDefault(); enviar.mutate(); }}>
          <fieldset className="quote-options">
            <legend className="acta-section-title">{t("qd.customerOptions")}</legend>
            {opciones.map((o) => (
              <div className="quote-options-row" key={o.key}>
                <input type="text" aria-label={t("qd.optionName", { key: o.key })} required maxLength={60} value={o.label}
                  onChange={(e) => renombrar(o.key, e.target.value)} />
                <button type="button" className="acta-btn is-quiet" onClick={() => quitarOpcion(o.key)}>{t("qd.remove")}</button>
              </div>
            ))}
            <div className="quote-options-row">
              {opciones.length < 4 && (
                <button type="button" className="acta-btn is-line" onClick={() => {
                  if (opciones.length === 0) {
                    setOpciones([{ key: "A", label: t("qd.optionNames.basic") }, { key: "B", label: t("qd.optionNames.better") }]);
                  } else agregarOpcion();
                }}>{opciones.length === 0 ? t("qd.offerOptions") : t("qd.addOption")}</button>
              )}
            </div>
          </fieldset>
          <LinesEditor lines={lineas} onChange={setLineas} options={opciones} fromWarehouse />
          <div className="acta-actions" style={{ marginTop: "0.9rem" }}>
            <button type="button" className="acta-btn" disabled={guardar.isPending} onClick={() => guardar.mutate()}>{t("qd.saveDraft")}</button>
            <button type="submit" className="acta-btn is-primary" disabled={enviar.isPending}>{t("qd.saveAndReady")}</button>
          </div>
        </form>
      ) : <LinesTable lines={q.lines} options={q.options} />,
    },
    {
      key: "answer", title: t("qd.step.answer"),
      state: st(aceptada, ["sent", "expired", "rejected"].includes(q.status), borrador),
      chip: q.status === "rejected" ? t("qd.chip.declined") : q.status === "expired" ? t("qd.chip.expired") : undefined,
      summary: aceptada ? `${t("qd.acceptedOn", { date: shortDay(q.decided_at) })}${nombreOpcion ? ` · ${nombreOpcion}` : ""}${q.decided_by === "customer" ? ` · ${t("qd.signedViaLink", { name: q.signer_name })}` : ""}`
        : q.status === "rejected" ? t("qd.declinedReason", { reason: q.rejection_reason })
        : q.status === "expired" ? t("qd.expiredOn", { date: shortDay(q.valid_until) })
        : q.status === "sent" ? `${t("qd.waiting")}${q.viewed_at ? ` · ${t("qd.openedOn", { date: shortDay(q.viewed_at) })}` : ""}${q.valid_until ? ` · ${t("qd.validUntil", { date: shortDay(q.valid_until) })}` : ""}`
        : reemplazada ? t("qd.replaced") : t("qd.afterSending"),
      body: puede && ["sent", "rejected", "expired"].includes(q.status) ? (
        <div className="acta-body">
          {q.status === "sent" && (
            <div className="quote-share">
              <h4 className="acta-section-title">{t("qd.sendToCustomer")}</h4>
              <p className="acta-lead">{t("qd.shareLead")}
                {q.public_sent_to ? ` ${t("qd.lastSentTo", { email: q.public_sent_to })}` : ""}</p>
              <div className="acta-actions" style={{ justifyContent: "flex-start" }}>
                <button type="button" className="acta-btn is-primary" disabled={compartir.isPending} onClick={() => compartir.mutate(true)}>{t("qd.sendByEmail")}</button>
                <button type="button" className="acta-btn" disabled={compartir.isPending} onClick={() => compartir.mutate(false)}>{t("qd.generateLink")}</button>
              </div>
              {q.has_public_link && !enlace && <small>{t("qd.newLinkWarning")}</small>}
              {enlace && (
                <div className="quote-share-url">
                  <input readOnly aria-label={t("qd.linkLabel")} value={enlace} onFocus={(e) => e.target.select()} />
                  <button type="button" className="acta-btn" onClick={() => void navigator.clipboard?.writeText(enlace)}>{t("qd.copy")}</button>
                </div>
              )}
            </div>
          )}
          {!rechazando ? (
            <div className="acta-actions" style={{ justifyContent: "flex-start" }}>
              {q.status === "sent" && conOpciones && (
                <label className="quote-pick">{t("qd.pickedOption")}
                  <select value={elegida} onChange={(e) => setElegida(e.target.value)}>
                    <option value="">{t("qd.choose")}</option>
                    {q.options.map((o) => <option key={o.key} value={o.key}>{o.label} · {money(o.total)}</option>)}
                  </select>
                </label>
              )}
              {q.status === "sent" && (
                <button type="button" className="acta-btn is-primary" disabled={conOpciones && !elegida} onClick={() => aceptar.mutate()}>{t("qd.customerAccepted")}</button>
              )}
              <button type="button" className="acta-btn" onClick={() => ajustar.mutate()}>{t("qd.revise", { version: q.version + 1 })}</button>
              {q.status === "sent" && <button type="button" className="acta-btn is-quiet" onClick={() => setRechazando(true)}>{t("qd.didNotAccept")}</button>}
            </div>
          ) : (
            <form className="acta-reason" onSubmit={(e) => { e.preventDefault(); rechazar.mutate(); }}>
              <label htmlFor="cot-rechazo">{t("qd.whyNot")}</label>
              <input id="cot-rechazo" required minLength={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus />
              <div className="acta-actions">
                <button type="submit" className="acta-btn is-primary">{t("qd.record")}</button>
                <button type="button" className="acta-btn is-quiet" onClick={() => setRechazando(false)}>{t("common.cancel")}</button>
              </div>
            </form>
          )}
        </div>
      ) : <p className="acta-empty">{aceptada ? t("qd.acceptedNote") : t("qd.recordedWhenAnswers")}</p>,
    },
    {
      key: "invoice", title: t("qd.step.invoice"), state: st(Boolean(emitida), aceptada && !emitida, !aceptada),
      summary: emitida ? `${f!.invoice_number} · ${t("qd.issuedOn", { date: shortDay(f!.issue_date) })} · ${f!.due_date ? t("qd.dueOn", { date: shortDay(f!.due_date) }) : t("qd.noDueDate")}`
        : aceptada ? t("qd.invoiceDraft") : t("qd.builtOnAccept"),
      body: f ? <InvoiceStep invoice={f} onChanged={refresh} onError={setError} /> : <p className="acta-empty">{t("qd.noInvoiceYet")}</p>,
    },
    {
      key: "payments", title: t("qd.step.payments"), state: st(Boolean(pagada), Boolean(emitida && !pagada), !emitida),
      chip: pagada ? t("invoiceStatus.paid") : undefined,
      summary: emitida ? t("qd.paidOf", { paid: money(f!.paid_amount), total: money(f!.amount), balance: money(f!.balance) }) : t("qd.afterIssuing"),
      body: f && emitida ? <PaymentsStep invoice={f} onChanged={refresh} onError={setError} /> : <p className="acta-empty">{t("qd.afterIssuing")}</p>,
    },
  ];

  return (
    <div className="acta-page">
      <Link to="/invoices?tab=quotes" className="acta-back"><span aria-hidden="true">‹</span> {t("qd.back")}</Link>
      <article className="acta" aria-label={t("qd.estimateNumber", { number: q.quote_number })}>
        <header className="acta-header">
          <div className="acta-title-row">
            <h1 className="acta-title">{q.title ?? t("invoices.particularJob")}</h1>
            <span className="acta-amount money">{montoTitulo}</span>
          </div>
          <dl className="acta-meta">
            <div><dt>{t("claim.customer")}</dt><dd>{cliente}</dd></div>
            <div><dt>{t("qd.estimate")}</dt><dd className="acta-data">{q.quote_number} · v{q.version}</dd></div>
            <div><dt>{t("quotes.validUntil")}</dt><dd>{shortDay(q.valid_until)}</dd></div>
            <div><dt>{t("qd.job")}</dt><dd>{q.project_id ? <Link to={`/projects/${q.project_id}`}>{t("qd.viewJob")}</Link> : t("qd.createdOnAccept")}</dd></div>
          </dl>
        </header>
        {error && <p className="form-error" role="alert">{error}</p>}
        {reemplazada && (
          <p className="info-banner">{t("qd.oldVersion")}</p>
        )}
        <ActaSteps steps={steps} />
        {q.versions.length > 1 && (
          <footer className="acta-footer">
            <h4 className="acta-section-title">{t("qd.versions")}</h4>
            <ol className="acta-history">
              {q.versions.map((v) => (
                <li key={v.id} className={v.status === "accepted" ? "is-confirmed" : undefined}>
                  {v.id === q.id ? <strong>{t("qd.versionThis", { version: v.version })}</strong> : <Link to={`/invoices/quotes/${v.id}`}>{t("qd.version", { version: v.version })}</Link>}
                  <span>{money(v.total)} · {shortDay(v.created_at)} · {t(`qd.versionStatus.${v.status}`)}</span>
                </li>
              ))}
            </ol>
          </footer>
        )}
      </article>
    </div>
  );
}

function LinesTable({ lines, options }: { lines: QuoteDetail["lines"]; options: QuoteDetail["options"] }) {
  const { t } = useTranslation("billing");
  return (
    <DataTable rows={lines} isLoading={false} getRowKey={(l) => l.id} className="billing-table"
      columns={[
        { key: "tipo", header: t("lines.type"), render: (l) => LINE_KIND_LABELS[l.kind] ?? l.kind },
        { key: "descripcion", header: t("lines.description"), render: (l) => l.description },
        ...(options.length ? [{ key: "opcion", header: t("lines.appliesTo"), render: (l: QuoteDetail["lines"][number]) =>
          options.find((o) => o.key === l.option_key)?.label ?? t("qd.all") }] : []),
        { key: "cantidad", header: t("lines.qty"), className: "num", render: (l) => l.quantity },
        { key: "precio", header: t("lines.price"), className: "num", render: (l) => money(l.unit_price) },
        { key: "importe", header: t("lines.amount"), className: "num", render: (l) => money(l.amount) },
      ]} />
  );
}

type InvoiceProps = { invoice: Invoice; onChanged: () => Promise<unknown>; onError: (m: string | null) => void };

/** La factura que salió de la cotización: borrador ajustable y emitir. */
function InvoiceStep({ invoice, onChanged, onError }: InvoiceProps) {
  const { t } = useTranslation("billing");
  const { hasPermission } = useAuth();
  const [lineas, setLineas] = useState<LineInput[]>(toInputs(invoice.lines));
  const [vence, setVence] = useState("");
  useEffect(() => setLineas(toInputs(invoice.lines)), [invoice]);
  const handlers = { onSuccess: () => { onError(null); return onChanged(); }, onError: (e: unknown) => onError(apiErrorMessage(e)) };
  const guardar = useMutation({ mutationFn: () => replaceInvoiceLines(invoice.id, lineas), ...handlers });
  const importar = useMutation({ mutationFn: () => importProjectServices(invoice.id), ...handlers });
  const emitir = useMutation({
    mutationFn: async () => { await replaceInvoiceLines(invoice.id, lineas); return issueInvoice(invoice.id, vence || undefined); },
    ...handlers,
  });

  if (invoice.document_status !== "draft") {
    return (
      <div className="billing-invoice-line">
        <div><strong>{invoice.invoice_number}</strong><span>{t("qd.invoiceLocked", { total: money(invoice.amount) })}</span></div>
        <button type="button" className="acta-btn" onClick={() => openInvoicePdf(invoice.id)}>{t("claim.invoice.viewPdf")}</button>
      </div>
    );
  }
  if (!hasPermission("invoices.update")) return <p className="acta-empty">{t("qd.accountingIssues")}</p>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); emitir.mutate(); }}>
      <LinesEditor lines={lineas} onChange={setLineas} />
      <div className="panel-form" style={{ marginTop: "0.9rem" }}>
        <div className="field"><label htmlFor="fac-vence">{t("invoices.due")}</label>
          <input id="fac-vence" type="date" min={localISODate()} value={vence} onChange={(e) => setVence(e.target.value)} /></div>
        <button type="button" className="acta-btn" disabled={importar.isPending} onClick={() => importar.mutate()}>{t("qd.importServices")}</button>
        <button type="button" className="acta-btn" disabled={guardar.isPending} onClick={() => guardar.mutate()}>{t("qd.saveDraft")}</button>
        <button type="submit" className="acta-btn is-primary" disabled={!hasPermission("invoices.create") || emitir.isPending}>
          {emitir.isPending ? t("qd.issuing") : t("qd.issueInvoice")}
        </button>
      </div>
    </form>
  );
}

function PaymentsStep({ invoice, onChanged, onError }: InvoiceProps) {
  const { t } = useTranslation("billing");
  const { hasPermission } = useAuth();
  const [monto, setMonto] = useState("");
  const [fecha, setFecha] = useState(localISODate());
  const [ref, setRef] = useState("");
  const pagar = useMutation({
    mutationFn: () => recordInvoicePayment(invoice.id, { amount: Number(monto), paid_at: fecha, reference: ref || undefined }),
    onSuccess: () => { setMonto(""); setRef(""); onError(null); return onChanged(); },
    onError: (e: unknown) => onError(apiErrorMessage(e)),
  });
  return (
    <div className="acta-body">
      <dl className="billing-paid">
        <div><dt>{t("lines.total")}</dt><dd className="money">{money(invoice.amount)}</dd></div>
        <div><dt>{t("invoices.paid")}</dt><dd className="money">{money(invoice.paid_amount)}</dd></div>
        <div><dt>{t("invoices.balance")}</dt><dd className={`money${invoice.status === "overdue" ? " billing-diff is-short" : ""}`}>{money(invoice.balance)}</dd></div>
        <div><dt>{t("invoices.due")}</dt><dd>{invoice.due_date ? shortDay(invoice.due_date) : t("quotes.noDate")}{invoice.status === "overdue" ? ` · ${t("qd.overdue")}` : ""}</dd></div>
      </dl>
      {invoice.payments.length > 0 && (
        <ol className="acta-history">
          {invoice.payments.map((p) => (
            <li key={p.id} className="is-confirmed"><strong>{money(p.amount)}</strong><span>{shortDay(p.paid_at)}{p.reference ? ` · ${p.reference}` : ""}</span></li>
          ))}
        </ol>
      )}
      {invoice.balance > 0 && hasPermission("invoices.record_payment") && (
        <form className="panel-form" style={{ marginTop: "0.9rem" }} onSubmit={(e) => { e.preventDefault(); pagar.mutate(); }}>
          <div className="field"><label htmlFor="pp-monto">{t("invoices.paymentReceived")}</label>
            <input id="pp-monto" type="number" step="0.01" min="0.01" required value={monto}
              onChange={(e) => setMonto(e.target.value)} placeholder={String(invoice.balance)} /></div>
          <div className="field"><label htmlFor="pp-fecha">{t("claim.response.date")}</label>
            <input id="pp-fecha" type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} /></div>
          <div className="field"><label htmlFor="pp-ref">{t("claim.paidStep.reference")}</label>
            <input id="pp-ref" value={ref} onChange={(e) => setRef(e.target.value)} placeholder={t("invoices.refPlaceholder")} /></div>
          <button type="submit" className="acta-btn is-primary" disabled={pagar.isPending}>{t("claim.response.recordPayment")}</button>
        </form>
      )}
    </div>
  );
}
