import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { toast } from "@/lib/toast";
import { createPaymentLink, getPaymentsStatus, listPaymentLinks, revokePaymentLink, usd, type PaymentLink } from "./api";
import "./payments.css";

const ESTADOS = ["active", "processing", "paid", "failed", "revoked"];

function apiError(e: unknown, fallback: string): string {
  return (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? fallback;
}

/**
 * «Cobrar» de una factura, como en Housecall Pro: se elige cuánto (el saldo,
 * un anticipo del 50 % u otro monto) y cómo (correo, SMS o QR en la obra). El
 * cliente paga con tarjeta o desde su banco y el pago entra solo.
 */
export function CollectPayment({ invoiceId, balance, onPaid }: { invoiceId: string; balance: number; onPaid?: () => void }) {
  const { t } = useTranslation("payments");
  const qc = useQueryClient();
  const { data: estado } = useQuery({ queryKey: ["payments-status"], queryFn: getPaymentsStatus, staleTime: 300_000 });
  const { data: enlaces } = useQuery({ queryKey: ["payment-links", invoiceId], queryFn: () => listPaymentLinks(invoiceId),
    refetchInterval: 15_000 });
  const [abierto, setAbierto] = useState(false);
  const [modo, setModo] = useState<"full" | "half" | "other">("full");
  const [otro, setOtro] = useState("");
  const [email, setEmail] = useState(true);
  const [sms, setSms] = useState(false);
  const [creado, setCreado] = useState<PaymentLink | null>(null);
  const [qr, setQr] = useState<string | null>(null);

  const ultimo = enlaces?.[0];
  useEffect(() => {
    if (ultimo?.status === "paid") onPaid?.();
  }, [ultimo?.status, onPaid]);

  const monto = modo === "full" ? balance : modo === "half" ? Math.round(balance * 50) / 100 : Number(otro || 0);
  const crear = useMutation({
    mutationFn: (como: "send" | "qr") => createPaymentLink(invoiceId, {
      kind: modo === "full" ? "full" : "deposit", amount: modo === "full" ? undefined : monto.toFixed(2),
      send_email: como === "send" && email, send_sms: como === "send" && sms }),
    onSuccess: async (link, como) => {
      setCreado(link);
      setQr(como === "qr" && link.url ? await QRCode.toDataURL(link.url, { margin: 1, width: 320 }) : null);
      toast(como === "send" ? t("collect.sent") : t("collect.linkReady"));
      qc.invalidateQueries({ queryKey: ["payment-links", invoiceId] });
    },
    onError: (e) => toast(apiError(e, t("collect.createFailed"))),
  });
  const anular = useMutation({
    mutationFn: (id: string) => revokePaymentLink(id),
    onSuccess: () => { toast(t("collect.linkVoided")); qc.invalidateQueries({ queryKey: ["payment-links", invoiceId] }); },
  });

  if (estado && !estado.online_payments) {
    return <p className="pay-note">{t("collect.notConfigured")}</p>;
  }

  return (
    <section className="pay-collect" aria-label={t("collect.title")}>
      {!abierto ? (
        <button type="button" className="primary-button pay-cta" onClick={() => setAbierto(true)}>
          {t("collect.collect", { amount: usd(balance) })}
        </button>
      ) : (
        <div className="pay-box">
          <div className="pay-box-head">
            <strong>{t("collect.title")}</strong>
            <button type="button" className="link-button" onClick={() => { setAbierto(false); setCreado(null); setQr(null); }}>{t("collect.close")}</button>
          </div>
          <fieldset className="pay-amounts">
            <legend>{t("collect.howMuch")}</legend>
            <label className={modo === "full" ? "is-on" : ""}><input type="radio" name={`m-${invoiceId}`} checked={modo === "full"}
              onChange={() => setModo("full")} /> {t("collect.balance")} <b>{usd(balance)}</b></label>
            <label className={modo === "half" ? "is-on" : ""}><input type="radio" name={`m-${invoiceId}`} checked={modo === "half"}
              onChange={() => setModo("half")} /> {t("collect.deposit50")} <b>{usd(balance / 2)}</b></label>
            <label className={modo === "other" ? "is-on" : ""}><input type="radio" name={`m-${invoiceId}`} checked={modo === "other"}
              onChange={() => setModo("other")} /> {t("collect.otherAmount")}
              {modo === "other" && <input type="number" min="1" step="0.01" max={balance} value={otro} aria-label={t("collect.amount")}
                onChange={(e) => setOtro(e.target.value)} placeholder="0.00" />}</label>
          </fieldset>
          <div className="pay-send">
            <label><input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} /> {t("collect.email")}</label>
            <label><input type="checkbox" checked={sms} onChange={(e) => setSms(e.target.checked)} /> {t("collect.sms")}</label>
          </div>
          <div className="pay-actions">
            <button type="button" className="primary-button" disabled={crear.isPending || monto <= 0 || (!email && !sms)}
              onClick={() => crear.mutate("send")}>{t("collect.sendLink")}</button>
            <button type="button" className="acta-btn" disabled={crear.isPending || monto <= 0}
              onClick={() => crear.mutate("qr")}>{t("collect.collectQr")}</button>
          </div>
          <p className="pay-note">{t("collect.note")}</p>
          {creado?.url && (
            <div className="pay-result">
              {qr && <img src={qr} alt={t("collect.qrAlt")} width={200} height={200} />}
              <div className="pay-url">
                <input readOnly value={creado.url} aria-label={t("collect.paymentLink")} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className="acta-btn" onClick={async () => {
                  try { await navigator.clipboard.writeText(creado.url!); toast(t("collect.copied")); } catch { toast(t("collect.copyManually")); }
                }}>{t("collect.copy")}</button>
              </div>
            </div>
          )}
        </div>
      )}
      {!!enlaces?.length && (
        <ul className="pay-links">
          {enlaces.slice(0, 5).map((l) => (
            <li key={l.id}>
              <span className={`status-pill pay-${l.status}`}>{ESTADOS.includes(l.status) ? t(`collect.status.${l.status}`) : l.status}</span>
              <span>{l.kind === "deposit" ? t("collect.depositOf", { amount: usd(l.amount) }) : t("collect.balanceOf", { amount: usd(l.amount_due) })}</span>
              <span className="pay-muted">{[l.sent_to_email, l.sent_to_phone].filter(Boolean).join(" · ") || t("collect.qrOrLink")}
                {l.opened_at ? ` · ${t("collect.opened")}` : ""}</span>
              {l.status === "active" && <button type="button" className="link-button" onClick={() => anular.mutate(l.id)}>{t("collect.void")}</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
