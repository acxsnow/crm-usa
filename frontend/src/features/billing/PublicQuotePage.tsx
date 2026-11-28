import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { SignaturePad } from "@/features/field-ops/SignaturePad";
import { formatDateWith, formatMoney } from "@/lib/format";
import "@/features/payments/payments.css";
import { acceptPublicQuote, getPublicQuote, rejectPublicQuote } from "./billingApi";

const usd = (v: string | number) => formatMoney(Number(v));
const fecha = (iso: string | null) => formatDateWith(iso, { day: "numeric", month: "long", year: "numeric" });

/**
 * La cotización que recibe el cliente (como en Housecall Pro): sin sesión, la
 * ve, elige la opción, firma y acepta, o la rechaza con un motivo.
 */
export function PublicQuotePage() {
  const { t } = useTranslation("billing");
  const { token = "" } = useParams();
  const qc = useQueryClient();
  const { data: q, isLoading, isError } = useQuery({ queryKey: ["public-quote", token], queryFn: () => getPublicQuote(token), retry: false });
  const [opcion, setOpcion] = useState<string | null>(null);
  const [nombre, setNombre] = useState("");
  const [firma, setFirma] = useState<string | null>(null);
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const listo = { onSuccess: () => { setError(null); return qc.invalidateQueries({ queryKey: ["public-quote", token] }); },
    onError: (e: unknown) => setError(apiErrorMessage(e)) };
  const aceptar = useMutation({ mutationFn: () => acceptPublicQuote(token, { option: opcion, signer_name: nombre.trim(), signature_base64: firma! }), ...listo });
  const rechazar = useMutation({ mutationFn: () => rejectPublicQuote(token, motivo.trim()), ...listo });

  if (isLoading) return <main className="payp"><div className="payp-card"><p>{t("public.loading")}</p></div></main>;
  if (isError || !q) {
    return (
      <main className="payp"><div className="payp-card">
        <h1>{t("public.invalidTitle")}</h1>
        <p className="payp-muted">{t("public.invalidBody")}</p>
      </div></main>
    );
  }

  const conOpciones = q.options.length > 0;
  const visible = q.accepted_option ?? opcion;
  const lineas = q.lines.filter((l) => !l.option_key || !conOpciones || l.option_key === visible);
  const total = conOpciones ? q.options.find((o) => o.key === visible)?.total ?? null : q.total;
  const puedeAceptar = (!conOpciones || !!opcion) && nombre.trim().length >= 3 && !!firma && !aceptar.isPending;

  return (
    <main className="payp">
      <div className="payp-card">
        <header className="payp-head">
          <span className="payp-logo" aria-hidden="true">{(q.company || "P").charAt(0)}</span>
          <div><strong>{q.company}</strong><span className="payp-muted">{t("public.header", { number: q.quote_number, customer: q.customer_name })}</span></div>
        </header>
        <h1>{q.title ?? t("public.yourEstimate")}</h1>

        {q.status === "accepted" && <div className="payp-done"><span aria-hidden="true">✓</span><strong>{t("public.accepted")}</strong>
          <p className="payp-muted">{t("public.signedBy", { name: q.signer_name ?? t("public.theCompany"), date: fecha(q.decided_at) })}</p></div>}
        {q.status === "rejected" && <p className="payp-info">{t("public.declined")}</p>}
        {q.status === "expired" && <p className="payp-info">{t("public.expired", { date: fecha(q.valid_until) })}</p>}

        {conOpciones && (
          <fieldset className="pay-amounts">
            <legend>{q.can_decide ? t("public.chooseOption") : t("public.options")}</legend>
            {q.options.map((o) => (
              <label key={o.key} className={visible === o.key ? "is-on" : undefined}>
                <input type="radio" name="opcion" value={o.key} checked={visible === o.key} disabled={!q.can_decide}
                  onChange={() => setOpcion(o.key)} />
                {o.label}<b>{usd(o.total)}</b>
              </label>
            ))}
          </fieldset>
        )}

        {(!conOpciones || visible) && (
          <section className="payp-detail">
            <h2>{t("public.detail")}</h2>
            <ul>
              {lineas.map((l, i) => (
                <li key={i}><span>{l.description}{Number(l.quantity) !== 1 ? ` × ${Number(l.quantity)}` : ""}</span><span>{usd(l.amount)}</span></li>
              ))}
            </ul>
            {total !== null && <dl><div className="is-balance"><dt>{t("lines.total")}</dt><dd>{usd(total)}</dd></div></dl>}
          </section>
        )}
        {q.notes && <p className="payp-muted">{q.notes}</p>}
        {q.valid_until && q.can_decide && <p className="payp-muted">{t("public.validUntil", { date: fecha(q.valid_until) })}</p>}
        {error && <p className="payp-error" role="alert">{error}</p>}

        {q.can_decide && !rechazando && (
          <>
            <label className="signature-label">{t("public.fullName")}
              <input value={nombre} maxLength={255} autoComplete="name" onChange={(e) => setNombre(e.target.value)} />
            </label>
            <p className="signature-label">{t("public.signInBox")}</p>
            <SignaturePad hideCapture onCapture={setFirma} onDraw={setFirma} />
            <button type="button" className="payp-pay" disabled={!puedeAceptar} onClick={() => aceptar.mutate()}>
              {aceptar.isPending ? t("public.saving") : t("public.acceptAndSign")}</button>
            <button type="button" className="link-button" onClick={() => setRechazando(true)}>{t("public.notInterested")}</button>
          </>
        )}
        {q.can_decide && rechazando && (
          <form onSubmit={(e) => { e.preventDefault(); rechazar.mutate(); }}>
            <label className="signature-label">{t("public.tellWhy")}
              <textarea required minLength={3} maxLength={2000} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            </label>
            <button type="submit" className="payp-pay" disabled={rechazar.isPending}>{t("public.sendResponse")}</button>
            <button type="button" className="link-button" onClick={() => setRechazando(false)}>{t("public.back")}</button>
          </form>
        )}
      </div>
    </main>
  );
}
