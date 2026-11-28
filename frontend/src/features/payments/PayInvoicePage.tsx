import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { formatDateWith } from "@/lib/format";
import { getPublicInvoice, startCheckout, usd } from "./api";
import "./payments.css";

const fecha = (iso: string | null): string => formatDateWith(iso, { day: "numeric", month: "long", year: "numeric" });

/**
 * La factura en línea que recibe el cliente (como «View & Pay» de Housecall
 * Pro): sin sesión, solo su factura. Pagar abre la página segura de Stripe;
 * aquí nunca se escribe una tarjeta.
 */
export function PayInvoicePage() {
  const { t } = useTranslation("payments");
  const { token = "" } = useParams();
  const [params] = useSearchParams();
  const recienPagado = params.get("pagado") === "1";
  const [error, setError] = useState<string | null>(null);
  const [yendo, setYendo] = useState(false);
  const { data, isLoading, isError } = useQuery({ queryKey: ["public-invoice", token], queryFn: () => getPublicInvoice(token),
    retry: false, refetchInterval: recienPagado ? 4000 : false });

  const pagar = async () => {
    setYendo(true);
    setError(null);
    try {
      const { url } = await startCheckout(token);
      window.location.assign(url);
    } catch (e) {
      setError((e as { response?: { data?: { detail?: string } } })?.response?.data?.detail
        ?? t("pay.openFailed"));
      setYendo(false);
    }
  };

  if (isLoading) return <main className="payp"><div className="payp-card"><p>{t("pay.loading")}</p></div></main>;
  if (isError || !data) {
    return (
      <main className="payp"><div className="payp-card">
        <h1>{t("pay.invalidTitle")}</h1>
        <p className="payp-muted">{t("pay.invalidBody")}</p>
      </div></main>
    );
  }

  const pagada = data.status === "paid";
  return (
    <main className="payp">
      <div className="payp-card">
        <header className="payp-head">
          <span className="payp-logo" aria-hidden="true">{data.company.charAt(0)}</span>
          <div><strong>{data.company}</strong><span className="payp-muted">{t("pay.invoice", { number: data.invoice_number })}</span></div>
        </header>

        {pagada || recienPagado ? (
          <div className="payp-done" role="status">
            <span aria-hidden="true">✓</span>
            <h1>{pagada ? t("pay.paidTitle") : t("pay.receivedTitle")}</h1>
            <p className="payp-muted">{pagada ? t("pay.paidBody") : t("pay.receivedBody")}</p>
          </div>
        ) : (
          <>
            <p className="payp-muted">{t("pay.hello", { name: data.customer_name })}</p>
            <div className="payp-amount">
              <span>{data.kind === "deposit" ? t("pay.depositDue") : t("pay.totalDue")}</span>
              <strong>{usd(data.amount_requested)}</strong>
              {data.due_date && <span className="payp-muted">{t("pay.dueOn", { date: fecha(data.due_date) })}</span>}
            </div>
            {data.status === "processing" && (
              <p className="payp-info">{t("pay.processing")}</p>
            )}
            {data.online_enabled && data.status === "open" ? (
              <button type="button" className="payp-pay" onClick={pagar} disabled={yendo}>
                {yendo ? t("pay.opening") : t("pay.pay", { amount: usd(data.amount_requested) })}
              </button>
            ) : data.status === "open" && <p className="payp-info">{t("pay.unavailable")}</p>}
            {error && <p className="payp-error" role="alert">{error}</p>}
            <p className="payp-methods">{t("pay.methods")}</p>
          </>
        )}

        <section className="payp-detail" aria-label={t("pay.detailLabel")}>
          <h2>{t("pay.detail")}</h2>
          <ul>
            {data.lines.map((l, i) => (
              <li key={i} className={l.kind === "rebate" ? "is-rebate" : ""}>
                <span>{l.description}{Number(l.quantity) !== 1 ? ` × ${Number(l.quantity)}` : ""}</span>
                <span>{l.kind === "rebate" ? "−" : ""}{usd(l.amount)}</span>
              </li>
            ))}
          </ul>
          <dl>
            {Number(data.rebates) > 0 && <div><dt>{t("pay.rebates")}</dt><dd>−{usd(data.rebates)}</dd></div>}
            <div><dt>{t("pay.total")}</dt><dd>{usd(data.total)}</dd></div>
            {Number(data.paid) > 0 && <div><dt>{t("pay.paid")}</dt><dd>−{usd(data.paid)}</dd></div>}
            <div className="is-balance"><dt>{t("pay.balance")}</dt><dd>{usd(data.balance)}</dd></div>
          </dl>
          <p className="payp-muted">{t("pay.issuedOn", { date: fecha(data.issue_date) })}</p>
        </section>
      </div>
    </main>
  );
}
