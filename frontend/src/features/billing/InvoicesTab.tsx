import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { PaginationControls } from "@/components/PaginationControls";
import { useAuth } from "@/features/auth/AuthContext";
import { listCustomers } from "@/features/crm/api";
import { apiErrorMessage, localISODate } from "@/features/field-ops/module5Api";
import { showFile } from "@/lib/fileViewer";
import { useSearchTextFromUrl } from "@/lib/useSearchTextFromUrl";
import { INVOICE_STATUS_LABELS, type Invoice } from "@/types/billing";
import {
  downloadInvoicesCsv,
  fetchInvoiceAttachmentObjectUrl,
  getFinanceDashboard,
  listInvoicesPage,
  markInvoiceSent,
  recordInvoicePayment,
  uploadInvoiceAttachment,
} from "./api";
import { money, openInvoicePdf, shortDay } from "./billingApi";
import { CollectPayment } from "@/features/payments/CollectPayment";

const PAGE_SIZE = 20;

const TIPOS = ["", "rebate", "particular"] as const;
const ESTADOS = ["", "unpaid", "partial", "overdue", "paid", "draft", "void"] as const;

/**
 * Todas las facturas, las de programas y las de clientes. Una sola hoja: los
 * totales arriba y una fila por factura; tocarla abre su detalle (PDF, pagos,
 * comprobantes). Las de rebate se cobran desde su cobro; las particulares,
 * desde su cotización o aquí mismo.
 */
export function InvoicesTab() {
  const { t } = useTranslation("billing");
  const [tipo, setTipo] = useState("");
  const [estado, setEstado] = useState("");
  const [page, setPage] = useState(1);
  const [abierta, setAbierta] = useState<string | null>(null);
  // Número de factura o cliente; también llega del buscador global (?q=FAC-…).
  const [buscar, setBuscar] = useState("");
  const [q, setQ] = useState("");
  const [abrirSiEsUna, setAbrirSiEsUna] = useState(false);
  useSearchTextFromUrl((texto) => { setBuscar(texto); setQ(texto); setPage(1); setAbrirSiEsUna(true); });
  useEffect(() => {
    const timer = setTimeout(() => { setQ((antes) => (antes === buscar.trim() ? antes : buscar.trim())); setPage(1); }, 350);
    return () => clearTimeout(timer);
  }, [buscar]);
  const params: Record<string, string> = {};
  if (tipo) params.kind = tipo;
  if (estado) params.status = estado;
  if (q) params.q = q;
  const { data, isLoading } = useQuery({
    queryKey: ["invoices", page, params],
    queryFn: () => listInvoicesPage(page, PAGE_SIZE, params),
  });
  // Si el buscador global trajo una sola factura, se abre su detalle de una vez.
  useEffect(() => {
    if (!abrirSiEsUna || !data || params.q !== q) return;
    if (data.items.length === 1) setAbierta(data.items[0].id);
    setAbrirSiEsUna(false);
  }, [abrirSiEsUna, data, q, params.q]);
  // El tablero financiero exige `dashboards.finance` (Contabilidad, Gerencia):
  // Administración ve la lista sin los totales en vez de recibir un 403 (QA-03).
  const { hasPermission } = useAuth();
  const { data: resumen } = useQuery({
    queryKey: ["finance-dashboard"], queryFn: getFinanceDashboard, enabled: hasPermission("dashboards.finance"),
  });
  const { data: customers } = useQuery({ queryKey: ["customers-all"], queryFn: listCustomers });
  const cliente = (id: string) => customers?.find((c) => c.id === id)?.legal_name ?? t("inbox.row.customer");
  const filtrar = (fn: () => void) => { fn(); setPage(1); setAbierta(null); };

  return (
    <section className="acta billing-list" aria-label={t("invoices.title")}>
      <header className="acta-header">
        <div className="acta-title-row">
          <h2 className="acta-title">{t("invoices.title")}</h2>
          <button type="button" className="acta-btn is-line" onClick={() => downloadInvoicesCsv()}>{t("invoices.exportCsv")}</button>
        </div>
        {resumen && (
          <dl className="billing-totals">
            <div><dt>{t("invoices.invoiced")}</dt><dd className="money">{money(resumen.total_invoiced)}</dd><small>{t("invoices.issuedCount", { count: resumen.invoice_count })}</small></div>
            <div><dt>{t("invoices.paid")}</dt><dd className="money is-ok">{money(resumen.total_paid)}</dd></div>
            <div><dt>{t("invoices.receivable")}</dt><dd className="money">{money(resumen.total_outstanding)}</dd><small>{t("invoices.dueSoon", { count: resumen.due_soon_count })}</small></div>
            <div><dt>{t("invoices.overdue")}</dt><dd className={`money${resumen.overdue_count ? " is-late" : ""}`}>{money(resumen.total_overdue)}</dd>
              <small>{t("invoices.overdueCount", { count: resumen.overdue_count })}</small></div>
          </dl>
        )}
      </header>

      <div className="billing-filters">
        <div className="billing-pills" role="group" aria-label={t("invoices.billedTo")}>
          {TIPOS.map((k) => (
            <button key={k} type="button" aria-pressed={tipo === k} className={`billing-pill${tipo === k ? " is-on" : ""}`}
              onClick={() => filtrar(() => setTipo(k))}>{t(`invoices.kind.${k || "all"}`)}</button>
          ))}
        </div>
        <select aria-label={t("invoices.statusLabel")} value={estado} onChange={(e) => filtrar(() => setEstado(e.target.value))}>
          {ESTADOS.map((k) => <option key={k} value={k}>{t(`invoices.filter.${k || "any"}`)}</option>)}
        </select>
        <input type="search" aria-label={t("invoices.searchLabel")} placeholder={t("invoices.searchPlaceholder")} value={buscar}
          onChange={(e) => setBuscar(e.target.value)} />
      </div>

      {isLoading ? <p className="acta-empty">{t("common.loading")}</p> : (data?.items ?? []).length === 0 ? (
        <p className="acta-empty">{t("invoices.empty")}</p>
      ) : (
        <ul className="invoice-rows">
          {(data?.items ?? []).map((inv) => (
            <li key={inv.id} className={abierta === inv.id ? "is-open" : undefined}>
              <button type="button" className="invoice-row" aria-expanded={abierta === inv.id}
                onClick={() => setAbierta(abierta === inv.id ? null : inv.id)}>
                <span className="invoice-row-main">
                  <strong>{cliente(inv.customer_id)}</strong>
                  <span><span className="money">{inv.invoice_number}</span> · {inv.kind === "rebate" ? inv.funder_program ?? t("invoices.program") : t("invoices.particularJob")}</span>
                </span>
                <span className="invoice-row-fig"><small>{t("invoices.amount")}</small><span className="money">{money(inv.amount)}</span></span>
                <span className="invoice-row-fig"><small>{t("invoices.balance")}</small><span className="money">{money(inv.document_status === "issued" ? inv.balance : 0)}</span></span>
                <span className={`billing-chip is-${inv.status}`}>{INVOICE_STATUS_LABELS[inv.status]}</span>
                <span className="invoice-row-fig is-date"><small>{t("invoices.due")}</small><span>{inv.due_date ? shortDay(inv.due_date) : "—"}</span></span>
                <span className="invoice-row-caret" aria-hidden="true">›</span>
              </button>
              {abierta === inv.id && <InvoiceDetail invoice={inv} />}
            </li>
          ))}
        </ul>
      )}
      {data && data.total > PAGE_SIZE && (
        <PaginationControls page={page} pageSize={PAGE_SIZE} total={data.total} onPageChange={setPage} />
      )}
    </section>
  );
}

function InvoiceDetail({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation("billing");
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [monto, setMonto] = useState("");
  const [fecha, setFecha] = useState(localISODate());
  const [ref, setRef] = useState("");
  const archivo = useRef<HTMLInputElement>(null);
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ["invoices"] }), qc.invalidateQueries({ queryKey: ["finance-dashboard"] }),
  ]);
  const handlers = { onSuccess: () => { setError(null); return refresh(); }, onError: (e: unknown) => setError(apiErrorMessage(e)) };
  const pagar = useMutation({
    mutationFn: () => recordInvoicePayment(invoice.id, { amount: Number(monto), paid_at: fecha, reference: ref || undefined }),
    ...handlers, onSuccess: () => { setMonto(""); setRef(""); setError(null); return refresh(); },
  });
  const enviada = useMutation({ mutationFn: () => markInvoiceSent(invoice.id), ...handlers });
  const subir = useMutation({
    mutationFn: (f: File) => uploadInvoiceAttachment(invoice.id, f),
    ...handlers, onSettled: () => { if (archivo.current) archivo.current.value = ""; },
  });
  // Dentro de la app: abrir una pestaña después de esperar la descarga lo
  // bloquea el celular (lib/fileViewer.ts).
  const verAdjunto = async (id: string) => {
    const url = await fetchInvoiceAttachmentObjectUrl(id);
    const blob = await (await fetch(url)).blob();
    URL.revokeObjectURL(url);
    showFile(blob);
  };
  const emitida = invoice.document_status === "issued";
  // Las de rebate se cobran desde su cobro: allí queda el intento, la
  // diferencia y el paso del expediente a «Pagado».
  const cobraAqui = emitida && invoice.kind === "particular" && invoice.balance > 0 && hasPermission("invoices.record_payment");

  return (
    <div className="invoice-detail">
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="invoice-detail-actions">
        {invoice.document_status !== "draft" && <button type="button" className="acta-btn" onClick={() => openInvoicePdf(invoice.id)}>{t("claim.invoice.viewPdf")}</button>}
        {invoice.claim_id && <Link className="acta-btn" to={`/invoices/claims/${invoice.claim_id}`}>{t("invoices.goToClaim")}</Link>}
        {invoice.quote_id && <Link className="acta-btn" to={`/invoices/quotes/${invoice.quote_id}`}>{t("invoices.goToQuote")}</Link>}
        {emitida && !invoice.sent_at && invoice.status !== "paid" && (
          <button type="button" className="acta-btn is-quiet" onClick={() => enviada.mutate()}>{t("invoices.markSent")}</button>
        )}
      </div>
      <dl className="billing-paid">
        <div><dt>{t("invoices.issued")}</dt><dd>{invoice.issue_date ? shortDay(invoice.issue_date) : t("invoiceStatus.draft")}</dd></div>
        <div><dt>{t("invoices.sent")}</dt><dd>{invoice.sent_at ? shortDay(invoice.sent_at) : t("invoices.no")}</dd></div>
        <div><dt>{t("invoices.paid")}</dt><dd className="money">{money(invoice.paid_amount)}</dd></div>
        <div><dt>{t("invoices.balance")}</dt><dd className="money">{money(emitida ? invoice.balance : 0)}</dd></div>
      </dl>
      {invoice.void_reason && <p className="acta-note">{t("invoices.voidedReason", { reason: invoice.void_reason })}</p>}
      {invoice.payments.length > 0 && (
        <ol className="acta-history">
          {invoice.payments.map((p) => (
            <li key={p.id} className="is-confirmed"><strong>{money(p.amount)}</strong><span>{shortDay(p.paid_at)}{p.method ? ` · ${p.method}` : ""}
              {p.provider ? "" : p.reference ? ` · ${p.reference}` : ""}{p.fee_amount ? ` · ${t("invoices.fee", { amount: money(p.fee_amount) })}` : ""}</span></li>
          ))}
        </ol>
      )}
      {/* Cobro en línea (como Housecall Pro): enlace por correo o SMS, o QR en la obra. */}
      {emitida && invoice.kind === "particular" && invoice.balance > 0 && hasPermission("payments.collect") && (
        <CollectPayment invoiceId={invoice.id} balance={Number(invoice.balance)} onPaid={() => { void refresh(); }} />
      )}
      {cobraAqui && (
        <form className="panel-form" onSubmit={(e) => { e.preventDefault(); pagar.mutate(); }}>
          <div className="field"><label htmlFor={`pago-${invoice.id}`}>{t("invoices.paymentReceived")}</label>
            <input id={`pago-${invoice.id}`} type="number" step="0.01" min="0.01" required value={monto}
              onChange={(e) => setMonto(e.target.value)} placeholder={String(invoice.balance)} /></div>
          <div className="field"><label htmlFor={`fecha-${invoice.id}`}>{t("claim.response.date")}</label>
            <input id={`fecha-${invoice.id}`} type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} /></div>
          <div className="field"><label htmlFor={`ref-${invoice.id}`}>{t("claim.paidStep.reference")}</label>
            <input id={`ref-${invoice.id}`} value={ref} onChange={(e) => setRef(e.target.value)} placeholder={t("invoices.refPlaceholder")} /></div>
          <button type="submit" className="acta-btn is-primary" disabled={pagar.isPending}>{t("claim.response.recordPayment")}</button>
        </form>
      )}
      <div className="invoice-attachments">
        <span>{t("invoices.vouchers")}</span>
        {invoice.attachments.map((a) => (
          <button key={a.id} type="button" className="billing-file" onClick={() => verAdjunto(a.id)}>{a.original_filename ?? t("invoices.file")}</button>
        ))}
        {hasPermission("invoices.update") && (
          <label className="acta-btn is-line">
            <input ref={archivo} type="file" accept="image/*,application/pdf" className="visually-hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) subir.mutate(f); }} />
            {subir.isPending ? t("invoices.uploading") : t("invoices.attachVoucher")}
          </label>
        )}
        {invoice.attachments.length === 0 && !hasPermission("invoices.update") && <span className="acta-empty">{t("invoices.noVouchers")}</span>}
      </div>
    </div>
  );
}
