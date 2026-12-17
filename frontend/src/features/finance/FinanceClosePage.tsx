import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FileDrop, HEIC_ACCEPT } from "@/components/FileDrop";
import { PaginatedTable } from "@/components/DataTable";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import "../billing/billing.css";
import "../programs/programs.css";
import "../notifications/notifications.css";
import "./finance.css";
import { PaginationControls } from "@/components/PaginationControls";
import { useAuth } from "@/features/auth/AuthContext";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { listPrograms, programKeys } from "@/features/programs/api";
import { useClientPagination } from "@/lib/useClientPagination";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import {
  ignoreLine,
  importStatement,
  lineCandidates,
  matchLine,
  money,
  profitabilityReport,
  reconSummary,
  unmatchLine,
  type BankLine,
} from "./api";
import { Tabs, fecha } from "./common";

type Tab = "profit" | "recon";

/** Rentabilidad por proyecto y conciliación bancaria (Flujo Operativo §4.5). */
export function FinanceClosePage() {
  const { t } = useTranslation("finance");
  const { hasPermission, user } = useAuth();
  const conciliacion = user?.features?.reconciliation !== false;
  const tabs: [Tab, string][] = [
    ...(hasPermission("profitability.read") ? [["profit", t("close.tab.profit")] as [Tab, string]] : []),
    ...(conciliacion && hasPermission("reconciliation.manage") ? [["recon", t("close.tab.recon")] as [Tab, string]] : []),
  ];
  const [tab, setTab] = useState<Tab>(tabs[0]?.[0] ?? "profit");
  return (
    <div className="billing-page notices-page fin-page">
      <header className="billing-head">
        <div>
          <h1>{t("close.title")}</h1>
          <p>{t("close.lead")}</p>
        </div>
      </header>
      {tabs.length > 1 && <Tabs tabs={tabs} value={tab} onChange={setTab} />}
      {tab === "profit" ? <Profit /> : <Recon />}
    </div>
  );
}

function Profit() {
  const { t } = useTranslation("finance");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [programa, setPrograma] = useState("");
  const { data: programas } = useQuery({ queryKey: programKeys.list, queryFn: listPrograms });
  const { data, isLoading } = useQuery({
    queryKey: ["profitability", desde, hasta, programa],
    queryFn: () => profitabilityReport({ date_from: desde || undefined, date_to: hasta || undefined, program_id: programa || undefined }),
  });
  const tot = data?.totals;
  // Reporte calculado completo: se pagina aquí y los totales de arriba suman todo.
  const proyectos = useClientPagination(data?.rows, isLoading);
  return (
    <article className="acta">
      <div className="notices-toolbar fin-filters">
        <label className="notices-hint">{t("close.closedFrom")} <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
        <label className="notices-hint">{t("close.to")} <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
        <select aria-label={t("close.program")} value={programa} onChange={(e) => setPrograma(e.target.value)}>
          <option value="">{t("close.allPrograms")}</option>
          {(programas ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      {tot && (
        <div className="fin-kpis">
          <div className="fin-kpi"><small>{t("close.expected")}</small><strong>{money(tot.expected as string)}</strong></div>
          <div className="fin-kpi"><small>{t("close.collected")}</small><strong>{money(tot.collected as string)}</strong></div>
          <div className="fin-kpi"><small>{t("close.costs")}</small><strong>{money(tot.costs as string)}</strong></div>
          <div className={`fin-kpi is-total${Number(tot.margin) < 0 ? " is-alert" : ""}`}><small>{t("close.margin")}</small>
            <strong>{money(tot.margin as string)}</strong>{tot.margin_pct !== null && <small>{tot.margin_pct}%</small>}</div>
        </div>
      )}
      <PaginatedTable list={proyectos} getRowKey={(r) => r.project_id} emptyMessage={t("close.noProjects")}
        rowClassName={(r) => (Number(r.margin) < 0 ? "fin-overdue" : undefined)}
        columns={[
          { key: "proyecto", header: t("close.project"), render: (r) => (
            <>
              <Link to={`/projects/${r.project_id}`} className="acta-link"><strong>{r.title}</strong></Link>
              <small>{[r.case_number, r.program, r.completed_date ? t("close.closedOn", { date: fecha(r.completed_date) }) : t("close.notClosed")].filter(Boolean).join(" · ")}</small>
            </>
          ) },
          { key: "esperado", header: t("close.expected"), className: "mono", render: (r) => money(r.expected) },
          { key: "cobrado", header: t("close.collected"), className: "mono", render: (r) => money(r.collected) },
          { key: "costos", header: t("close.costs"), className: "mono", render: (r) => (
            <>
              {money(r.costs)}
              <small>{Object.entries(r.cost_breakdown).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${data!.cost_labels[k]} ${money(v)}`).join(" · ")}</small>
            </>
          ) },
          { key: "margen", header: t("close.collectedMargin"), className: "mono", render: (r) => (
            <><strong>{money(r.margin)}</strong>{r.margin_pct !== null && <small>{r.margin_pct}%</small>}</>
          ) },
          { key: "estimado", header: t("close.estimatedMargin"), className: "mono", render: (r) => {
            const debajo = r.estimated_margin_pct !== null && r.margin_pct !== null && r.margin_pct < r.estimated_margin_pct;
            return (
              <span className={debajo ? "fin-danger" : undefined}>
                {r.estimated_margin_pct !== null ? `${r.estimated_margin_pct}%` : "—"}
                {debajo && <small>{t("close.below")}</small>}
              </span>
            );
          } },
        ]} />
      <p className="notices-hint">{t("close.marginNote")}</p>
    </article>
  );
}

function Recon() {
  const { t } = useTranslation("finance");
  const qc = useQueryClient();
  const { data: resumen } = useQuery({ queryKey: ["recon-summary"], queryFn: reconSummary });
  const [estado, setEstado] = useState("unmatched");
  const lineas = usePaginatedQuery<BankLine>({ key: ["recon-lines"], path: "/reconciliation/lines", pageSize: 25, params: { status: estado || undefined } });
  const [cuenta, setCuenta] = useState(t("close.mainAccount"));
  const [archivo, setArchivo] = useState<File | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refrescar = () => { qc.invalidateQueries({ queryKey: ["recon-lines"] }); qc.invalidateQueries({ queryKey: ["recon-summary"] }); };
  const importar = useMutation({ mutationFn: () => importStatement(cuenta, archivo!),
    onSuccess: (r) => { setError(null); setArchivo(null); setMsg(`${t("close.imported", { lines: r.lines, auto: r.auto_matched })}${r.invalid.length ? ` ${t("close.unreadRows", { rows: r.invalid.join(", ") })}` : ""}`); refrescar(); },
    onError: (e) => { setMsg(null); setError(apiErrorMessage(e)); }, meta: { silent: true } });
  return (
    <>
      <article className="acta">
        <form className="fin-inline fin-import" onSubmit={(e) => { e.preventDefault(); importar.mutate(); }}>
          <input aria-label={t("close.account")} value={cuenta} onChange={(e) => setCuenta(e.target.value)} placeholder={t("close.account")} />
          <FileDrop className={`file-drop${archivo ? " has-file" : ""}`} accept=".csv,text/csv" shrink={false} onFile={setArchivo}>
            <strong>{archivo ? archivo.name : t("close.statementCsv")}</strong>
          </FileDrop>
          <button type="submit" className="acta-btn is-primary" disabled={!archivo || importar.isPending}>{importar.isPending ? t("close.importing") : t("close.import")}</button>
        </form>
        <p className="notices-hint">{t("close.csvHelp")}</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        {msg && <p className="info-banner" role="status">{msg}</p>}
        {resumen && (
          <div className="fin-kpis">
            <div className={`fin-kpi${resumen.unmatched ? " is-alert" : ""}`}><small>{t("close.toReconcile")}</small><strong>{resumen.unmatched}</strong></div>
            <div className="fin-kpi"><small>{t("close.reconciled")}</small><strong>{resumen.matched}</strong></div>
            <div className="fin-kpi"><small>{t("close.others")}</small><strong>{resumen.ignored}</strong></div>
          </div>
        )}
      </article>
      <article className="acta">
        <div className="notices-toolbar">
          <select aria-label={t("close.status")} value={estado} onChange={(e) => setEstado(e.target.value)}>
            <option value="unmatched">{t("close.toReconcile")}</option><option value="matched">{t("close.reconciled")}</option>
            <option value="ignored">{t("close.other")}</option><option value="">{t("close.all")}</option>
          </select>
        </div>
        {lineas.items.length === 0 ? <p className="acta-empty">{t("close.nothingHere")}</p> : (
          <ul className="fin-bank">{lineas.items.map((l) => <BankLineItem key={l.id} l={l} onDone={refrescar} />)}</ul>
        )}
        <PaginationControls {...lineas.controls} />
      </article>
    </>
  );
}

function BankLineItem({ l, onDone }: { l: BankLine; onDone: () => void }) {
  const { t } = useTranslation("finance");
  const [abierta, setAbierta] = useState(false);
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { data: cands } = useQuery({ queryKey: ["recon-cands", l.id], queryFn: () => lineCandidates(l.id), enabled: abierta && l.status === "unmatched" });
  const ok = () => { setError(null); setAbierta(false); onDone(); };
  const casar = useMutation({ mutationFn: (c: { type: string; id: string }) => matchLine(l.id, c.type, c.id), onSuccess: ok, onError: (e) => setError(apiErrorMessage(e)) });
  const ignorar = useMutation({ mutationFn: () => ignoreLine(l.id, nota), onSuccess: ok, onError: (e) => setError(apiErrorMessage(e)) });
  const deshacer = useMutation({ mutationFn: () => unmatchLine(l.id), onSuccess: ok, onError: (e) => setError(apiErrorMessage(e)) });
  const entra = Number(l.amount) > 0;
  return (
    <li className={`fin-bank-line is-${l.status}`}>
      <div className="fin-bank-head">
        <span><strong>{l.description}</strong><small>{fecha(l.date)}{l.reference ? ` · ${l.reference}` : ""}</small></span>
        <span className={`mono ${entra ? "fin-in" : "fin-out"}`}>{entra ? "+" : "−"}{money(Math.abs(Number(l.amount)))}</span>
      </div>
      {l.status === "matched" && <small>✓ {l.matched_label}{l.auto_matched ? ` ${t("close.automatic")}` : ""} · <button type="button" className="acta-link" onClick={() => deshacer.mutate()}>{t("close.undo")}</button></small>}
      {l.status === "ignored" && <small>{t("close.otherNote", { notes: l.notes })} · <button type="button" className="acta-link" onClick={() => deshacer.mutate()}>{t("close.undo")}</button></small>}
      {l.status === "unmatched" && (abierta ? (
        <div className="fin-cands">
          {cands === undefined ? <small>{t("close.searching")}</small> : cands.length === 0 ? <small>{t("close.noCandidate", { amount: money(Math.abs(Number(l.amount))) })}</small> : (
            <ul>{cands.map((c) => (
              <li key={c.id}><span>{c.label} · {fecha(c.date)} · {money(c.amount)}</span>
                <button type="button" className="acta-btn is-line" onClick={() => casar.mutate(c)}>{t("close.reconcile")}</button></li>))}</ul>
          )}
          <form className="fin-inline" onSubmit={(e) => { e.preventDefault(); ignorar.mutate(); }}>
            <input aria-label={t("close.whatIsIt")} placeholder={t("close.otherPlaceholder")} value={nota} onChange={(e) => setNota(e.target.value)} />
            <button type="submit" className="acta-link" disabled={!nota.trim()}>{t("close.markOther")}</button>
            <button type="button" className="acta-link" onClick={() => setAbierta(false)}>{t("close.closeButton")}</button>
          </form>
        </div>
      ) : <button type="button" className="acta-link" onClick={() => setAbierta(true)}>{t("close.reconcileDots")}</button>)}
      {error && <p className="form-error" role="alert">{error}</p>}
    </li>
  );
}
