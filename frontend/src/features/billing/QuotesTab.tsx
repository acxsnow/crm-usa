import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";

import { listCustomers } from "@/features/crm/api";
import { CustomerSearch } from "@/features/crm/CustomerSearch";
import type { Customer } from "@/types/crm";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import type { LineInput, QuoteStatus } from "@/types/billing";
import { billingKeys, createQuote, getQuotesSummary, listQuotesPage, money, shortDay } from "./billingApi";
import { PaginationControls } from "@/components/PaginationControls";
import { LinesEditor, emptyLine } from "./LinesEditor";

// `statuses` vacío = todas. Se filtra en el servidor: la lista va paginada.
const FILTROS: { key: string; statuses: QuoteStatus[] }[] = [
  { key: "all", statuses: [] },
  { key: "draft", statuses: ["draft"] },
  { key: "sent", statuses: ["sent"] },
  { key: "accepted", statuses: ["accepted"] },
  { key: "closed", statuses: ["rejected", "expired"] },
];
const PAGE_SIZE = 20;

/** Trabajo particular: cotizaciones vigentes y crear una nueva. */
export function QuotesTab() {
  const { t } = useTranslation("billing");
  const [nueva, setNueva] = useState(false);
  const [filtro, setFiltro] = useState("all");
  const [page, setPage] = useState(1);
  const activo = FILTROS.find((f) => f.key === filtro)!;
  // Bajo la clave `billingKeys.quotes` para que crear o editar una cotización refresque todo.
  const { data, isLoading } = useQuery({
    queryKey: [...billingKeys.quotes, "page", filtro, page],
    queryFn: () => listQuotesPage(page, PAGE_SIZE, activo.statuses.join(",") || undefined),
  });
  const { data: resumen } = useQuery({ queryKey: [...billingKeys.quotes, "summary"], queryFn: getQuotesSummary });
  const { data: customers } = useQuery({ queryKey: ["customers-all"], queryFn: listCustomers });
  const nombre = (id: string) => customers?.find((c) => c.id === id)?.legal_name ?? t("inbox.row.customer");
  const visibles = data?.items ?? [];
  const contar = (st: QuoteStatus[]) =>
    Object.entries(resumen ?? {}).filter(([s]) => st.length === 0 || st.includes(s as QuoteStatus))
      .reduce((a, [, r]) => ({ count: a.count + r.count, total: a.total + r.total }), { count: 0, total: 0 });
  const totalGeneral = contar([]).count;
  const elegir = (key: string) => { setFiltro(key); setPage(1); };

  return (
    <>
      {nueva && (
        <section className="acta billing-list" aria-label={t("quotes.new")}>
          <header className="billing-list-head"><h2>{t("quotes.new")}</h2>
            <p>{t("quotes.newLead")}</p></header>
          <NewQuote onCancel={() => setNueva(false)} />
        </section>
      )}

      <section className="acta billing-list" aria-label={t("quotes.title")}>
        <header className="acta-header">
          <div className="acta-title-row">
            <h2 className="acta-title">{t("quotes.title")}</h2>
            {!nueva && <button type="button" className="acta-btn is-primary" onClick={() => setNueva(true)}>{t("quotes.new")}</button>}
          </div>
          <dl className="billing-totals">
            {[
              { label: t("quotes.filter.sent"), st: ["sent"] },
              { label: t("quotes.filter.accepted"), st: ["accepted"] },
              { label: t("quotes.inDraft"), st: ["draft"] },
              { label: t("quotes.filter.closed"), st: ["rejected", "expired"] },
            ].map(({ label, st }) => {
              const grupo = contar(st as QuoteStatus[]);
              return (
                <div key={label}><dt>{label}</dt>
                  <dd className={`money${st[0] === "accepted" && grupo.count ? " is-ok" : ""}`}>{money(grupo.total)}</dd>
                  <small>{t("quotes.count", { count: grupo.count })}</small></div>
              );
            })}
          </dl>
        </header>
        <div className="billing-pills" role="group" aria-label={t("quotes.filterByStatus")}>
          {FILTROS.map((f) => (
            <button key={f.key} type="button" aria-pressed={filtro === f.key}
              className={`billing-pill${filtro === f.key ? " is-on" : ""}`} onClick={() => elegir(f.key)}>
              {t(`quotes.filter.${f.key}` as never)} <span>{contar(f.statuses).count}</span>
            </button>
          ))}
        </div>
        {isLoading ? <p className="acta-empty">{t("common.loading")}</p> : visibles.length === 0 ? (
          <p className="acta-empty">{totalGeneral ? t("quotes.noneInStatus") : t("quotes.noneYet")}</p>
        ) : (
          <ul className="invoice-rows">
            {visibles.map((q) => (
              <li key={q.id}>
                <Link to={`/invoices/quotes/${q.id}`} className="quote-row">
                  <span className="invoice-row-main">
                    <strong>{nombre(q.customer_id)}</strong>
                    <span>{q.title ?? t("invoices.particularJob")} · <span className="money">{q.quote_number}</span> v{q.version}</span>
                  </span>
                  <span className="invoice-row-fig"><small>{t("lines.total")}</small><span className="money">{money(q.total)}</span></span>
                  <span className={`billing-chip is-${q.status}`}>{q.status_label}</span>
                  <span className="invoice-row-fig is-date"><small>{t("quotes.validUntil")}</small><span>{q.valid_until ? shortDay(q.valid_until) : t("quotes.noDate")}</span></span>
                  <span className="invoice-row-caret" aria-hidden="true">›</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {data && <PaginationControls page={page} pageSize={PAGE_SIZE} total={data.total} onPageChange={setPage} />}
      </section>
    </>
  );
}

function NewQuote({ onCancel }: { onCancel: () => void }) {
  const { t } = useTranslation("billing");
  const navigate = useNavigate();
  const [cliente, setCliente] = useState<Customer | null>(null);
  const [titulo, setTitulo] = useState("");
  const [vigencia, setVigencia] = useState("");
  const [lineas, setLineas] = useState<LineInput[]>([emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const crear = useMutation({
    mutationFn: () => createQuote({ customer_id: cliente!.id, title: titulo || undefined, valid_until: vigencia || undefined, lines: lineas }),
    onSuccess: (q) => navigate(`/invoices/quotes/${q.id}`),
    onError: (err) => setError(apiErrorMessage(err)),
  });
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      if (!cliente) { setError(t("quotes.pickCustomer")); return; }
      crear.mutate();
    }}>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="panel-form">
        <div className="field"><label htmlFor="cot-cliente">{t("claim.customer")}</label>
          <CustomerSearch id="cot-cliente" value={cliente} onChange={(c) => { setCliente(c); setError(null); }} /></div>
        <div className="field"><label htmlFor="cot-titulo">{t("quotes.job")}</label>
          <input id="cot-titulo" value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder={t("lines.descriptionPlaceholder")} /></div>
        <div className="field"><label htmlFor="cot-vigencia">{t("quotes.validUntil")}</label>
          <input id="cot-vigencia" type="date" value={vigencia} onChange={(e) => setVigencia(e.target.value)} /></div>
      </div>
      <h4 className="acta-section-title">{t("quotes.lines")}</h4>
      <LinesEditor lines={lineas} onChange={setLineas} fromWarehouse />
      <div className="acta-actions" style={{ marginTop: "0.9rem" }}>
        <button type="button" className="acta-btn is-quiet" onClick={onCancel}>{t("common.cancel")}</button>
        <button type="submit" className="acta-btn is-primary" disabled={crear.isPending}>{t("quotes.createDraft")}</button>
      </div>
    </form>
  );
}
