import { DataTable } from "@/components/DataTable";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";

import { billingKeys, getBillingDashboard, money, shortDay } from "./billingApi";
import { REJECTION_CATEGORIES, type BillingDashboard } from "@/types/billing";

const dias = (t: TFunction<"billing">, n: number) => (n === 0 ? t("inbox.today") : t("inbox.days", { count: n }));

type StageKey = "to_create" | "to_submit" | "submitted" | "rejected" | "paid";

/**
 * Bandeja de cobros (spec D6.10), con el lenguaje del acta: arriba el camino
 * que recorre cada cobro, con cuántos hay en cada etapa; tocar una etapa
 * muestra su lista. Debajo del camino, lo que deben los programas por
 * antigüedad (la vista de Contabilidad).
 */
export function ClaimsInbox() {
  const { data, isLoading, error } = useQuery({ queryKey: billingKeys.dashboard, queryFn: getBillingDashboard });
  const [params, setParams] = useSearchParams();
  const { t } = useTranslation("billing");
  if (isLoading) return <p className="billing-empty">{t("common.loading")}</p>;
  if (error || !data) return <p className="form-error">{t("inbox.loadFailed")}</p>;

  const alertas = (l: { alert: boolean }[]) => l.filter((i) => i.alert).length;
  const pagadoMes = data.paid_this_month.reduce((a, p) => a + p.paid_amount, 0);
  const etapas: { key: StageKey; title: string; count: number; note: string; alert: boolean; done?: boolean }[] = [
    { key: "to_create", title: t("inbox.stage.to_create"), count: data.to_create.length, alert: alertas(data.to_create) > 0,
      note: data.to_create.length ? (alertas(data.to_create) ? t("inbox.note.sinceYesterday", { count: alertas(data.to_create) }) : t("inbox.note.confirmedToday")) : t("inbox.note.upToDate") },
    { key: "to_submit", title: t("inbox.stage.to_submit"), count: data.to_submit.length, alert: alertas(data.to_submit) > 0,
      note: data.to_submit.length ? t("inbox.note.readyToFile", { count: data.to_submit.filter((i) => i.ready_to_submit).length }) : t("inbox.note.upToDate") },
    { key: "submitted", title: t("inbox.stage.submitted"), count: data.submitted.length, alert: alertas(data.submitted) > 0,
      note: alertas(data.submitted) ? t("inbox.note.overdue", { count: alertas(data.submitted) }) : t("inbox.note.withinTerm") },
    { key: "rejected", title: t("inbox.stage.rejected"), count: data.rejected.length, alert: data.rejected.length > 0,
      note: data.rejected.length ? t("inbox.note.beingCorrected") : t("inbox.note.none") },
    { key: "paid", title: t("inbox.stage.paid"), count: data.paid_this_month.length, alert: false, done: true,
      note: t("inbox.note.thisMonth", { amount: money(pagadoMes) }) },
  ];
  const porDefecto = etapas.find((e) => e.alert && e.key !== "paid")?.key ?? "to_submit";
  const elegida = (etapas.find((e) => e.key === params.get("etapa"))?.key ?? porDefecto) as StageKey;
  const elegir = (key: StageKey) => {
    const next = new URLSearchParams(params);
    next.set("etapa", key);
    setParams(next, { replace: true });
  };

  return (
    <>
      <section className="acta billing-flow" aria-label={t("inbox.flowLabel")}>
        <ol className="flow-rail">
          {etapas.map((e) => (
            <li key={e.key}>
              <button type="button" aria-pressed={elegida === e.key} onClick={() => elegir(e.key)}
                className={`flow-stage${e.alert ? " is-alert" : ""}${e.done && e.count ? " is-done" : ""}${elegida === e.key ? " is-selected" : ""}`}>
                <span className="flow-dot">{e.count}</span>
                <span className="flow-title">{e.title}</span>
                <span className="flow-note">{e.note}</span>
              </button>
            </li>
          ))}
        </ol>
        <Aging data={data} />
      </section>

      <section className="acta billing-list" aria-live="polite">
        <StageList data={data} stage={elegida} />
      </section>

      <ByProgram data={data} />
    </>
  );
}

function Aging({ data }: { data: BillingDashboard }) {
  const { t } = useTranslation("billing");
  const a = data.aging;
  const pct = (v: number) => (a.open_total ? `${(v / a.open_total) * 100}%` : "0%");
  return (
    <div className="flow-aging">
      <div className="flow-aging-total">
        <span>{t("inbox.aging.owed")}</span>
        <strong className="money">{money(a.open_total)}</strong>
      </div>
      <div className="flow-aging-bar">
        <div className="aging-stack" role="img"
          aria-label={t("inbox.aging.aria", { a: money(a.d0_30), b: money(a.d31_45), c: money(a.d46_plus) })}>
          <i className="is-fresh" style={{ width: pct(a.d0_30) }} />
          <i className="is-aging" style={{ width: pct(a.d31_45) }} />
          <i className="is-late" style={{ width: pct(a.d46_plus) }} />
        </div>
        <dl className="aging-legend">
          <div><dt><span className="sw is-fresh" />{t("inbox.aging.d0_30")}</dt><dd className="money">{money(a.d0_30)}</dd></div>
          <div><dt><span className="sw is-aging" />{t("inbox.aging.d31_45")}</dt><dd className="money">{money(a.d31_45)}</dd></div>
          <div><dt><span className="sw is-late" />{t("inbox.aging.d46")}</dt><dd className="money">{money(a.d46_plus)}</dd></div>
        </dl>
      </div>
    </div>
  );
}

function StageList({ data, stage }: { data: BillingDashboard; stage: StageKey }) {
  const { t } = useTranslation("billing");
  const copy = { title: t(`inbox.copy.${stage}.title`), lead: t(`inbox.copy.${stage}.lead`), empty: t(`inbox.copy.${stage}.empty`) };
  const filas: ReactNode[] = (() => {
    switch (stage) {
      case "to_create":
        return data.to_create.map((i) => (
          <Row key={i.project_id} to={`/projects/${i.project_id}`} main={i.customer_name} sub={[i.case_number, i.address]}
            status={<span className="billing-chip">{t("inbox.row.installed", { date: shortDay(i.installation_date) })}</span>} days={i.days} alert={i.alert} />
        ));
      case "to_submit":
        return data.to_submit.map((i) => (
          <Row key={i.claim_id} to={`/invoices/claims/${i.claim_id}`} main={i.customer_name} sub={[i.case_number, i.address]}
            program={i.program_name} amount={i.amount} days={i.days} alert={i.alert}
            status={i.ready_to_submit ? <span className="billing-chip is-paid">{t("inbox.row.readyToFile")}</span>
              : <span className="billing-chip is-preparing">{t("inbox.row.missing", { count: i.pending_requirements })}</span>} />
        ));
      case "submitted":
        return data.submitted.map((i) => (
          <Row key={i.claim_id} to={`/invoices/claims/${i.claim_id}`} main={i.customer_name}
            sub={[i.case_number, t("inbox.row.filedOn", { date: shortDay(i.submitted_on) })]} program={i.program_name} amount={i.amount}
            status={<span className="billing-chip is-submitted">{t("inbox.row.daysOf", { days: i.days, expected: i.expected_payment_days })}</span>}
            days={i.days} alert={i.alert} />
        ));
      case "rejected":
        return data.rejected.map((i) => (
          <Row key={i.claim_id} to={`/invoices/claims/${i.claim_id}`} main={i.customer_name}
            sub={[`${REJECTION_CATEGORIES[i.rejection_category ?? ""] ?? t("inbox.row.rejection")}: ${i.rejection_reason ?? ""}`]}
            program={i.program_name} amount={i.amount} status={<span className="billing-chip is-rejected">{t("inbox.row.rejected")}</span>}
            days={i.days} alert />
        ));
      case "paid":
        return data.paid_this_month.map((i) => (
          <Row key={i.claim_id} to={`/invoices/claims/${i.claim_id}`} main={i.customer_name}
            sub={[i.case_number, t("inbox.row.paidOn", { date: shortDay(i.paid_on) })]} program={i.program_name} amount={i.paid_amount}
            status={i.difference && Math.abs(i.difference) >= 0.01
              ? <span className="billing-chip is-rejected">{money(i.difference)}</span>
              : <span className="billing-chip is-paid">{t("inbox.row.complete")}</span>}
            days={i.days} alert={false} />
        ));
    }
  })();
  return (
    <>
      <header className="billing-list-head">
        <h2>{copy.title}</h2>
        <p>{copy.lead}</p>
      </header>
      {filas.length === 0 ? <p className="acta-empty">{copy.empty}</p> : <ul className="billing-rows">{filas}</ul>}
    </>
  );
}

function Row({ to, main, sub, program, amount, status, days, alert }: {
  to: string; main: string | null; sub: (string | null)[]; program?: string; amount?: number;
  status?: ReactNode; days: number; alert: boolean;
}) {
  const { t } = useTranslation("billing");
  return (
    <li>
      <Link to={to} className="billing-row">
        <span className="billing-row-main"><strong>{main ?? t("inbox.row.customer")}</strong><span>{sub.filter(Boolean).join(" · ")}</span></span>
        {program ? <span className="billing-row-program">{program}</span> : <span />}
        {amount != null ? <span className="billing-amount">{money(amount)}</span> : <span />}
        {status ?? <span />}
        <span className={`billing-days${alert ? " is-alert" : ""}`}>{dias(t, days)}</span>
      </Link>
    </li>
  );
}

function ByProgram({ data }: { data: BillingDashboard }) {
  const { t } = useTranslation("billing");
  const p = data.particular;
  if (data.by_program.length === 0 && !p.outstanding_total && !p.draft_count) return null;
  return (
    <section className="acta billing-list" aria-label={t("inbox.byProgram.title")}>
      <header className="billing-list-head">
        <h2>{t("inbox.byProgram.title")}</h2>
        <p>{t("inbox.byProgram.lead")}</p>
      </header>
      {data.by_program.length > 0 && (
        <DataTable rows={data.by_program} isLoading={false} getRowKey={(r) => r.program_id} className="billing-table"
          columns={[
            { key: "programa", header: t("inbox.byProgram.program"), render: (r) => r.program_name },
            { key: "radicados", header: t("inbox.byProgram.filed"), className: "num", render: (r) => r.submitted_count },
            { key: "esperado", header: t("inbox.byProgram.expected"), className: "num", render: (r) => money(r.expected) },
            { key: "pagado", header: t("inbox.byProgram.paidThisMonth"), className: "num", render: (r) => money(r.paid_this_month) },
          ]} />
      )}
      <p className="billing-row-note" style={{ marginTop: "0.9rem" }}>
        {t("inbox.byProgram.particular", {
          overdue: p.overdue_count, overdueTotal: money(p.overdue_total), dueSoon: p.due_soon_count,
          balance: money(p.outstanding_total),
        })}{p.draft_count ? `, ${t("inbox.byProgram.drafts", { count: p.draft_count })}` : ""}.
      </p>
    </section>
  );
}
