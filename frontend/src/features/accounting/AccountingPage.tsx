import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { DataTable, PaginatedTable, RowAction } from "@/components/DataTable";
import { askText } from "@/components/ui/ConfirmDialog";
import { PageHeader } from "@/components/ui/PageHeader";
import { useAuth } from "@/features/auth/AuthContext";
import { formatDate } from "@/lib/format";
import { toast } from "@/lib/toast";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import {
  createEntry, downloadCsv, getAllAccounts, getBalanceSheet, getIncomeStatement, getLedger, getLock, getTaxSummary, getTrialBalance,
  reverseEntry, saveAccount, setLock, syncAccounting, usd, type Account, type Entry, type StatementRow,
} from "./api";
import "./accounting.css";

const TABS = ["income", "balance", "trial", "journal", "accounts", "tax"] as const;
type Tab = (typeof TABS)[number];

const iso = (d: Date) => d.toLocaleDateString("en-CA");
const mensaje = (e: unknown, t: TFunction<"accounting">) => (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? t("failed");

/**
 * Contabilidad para reemplazar QuickBooks. Los asientos salen solos de facturas,
 * pagos, gastos, proveedores y bodega; aquí se revisan y se agrega lo que el
 * sistema no conoce (nómina, traslados entre cuentas, aportes). Base de causación.
 */
export function AccountingPage() {
  const { t } = useTranslation("accounting");
  const [tab, setTab] = useState<Tab>("income");
  const [cuenta, setCuenta] = useState<string | null>(null);
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const puede = hasPermission("accounting.manage");
  const sync = useMutation({
    mutationFn: syncAccounting,
    onSuccess: (r) => { toast(t("synced", { posted: r.posted, reversed: r.reversed })); return qc.invalidateQueries({ queryKey: ["accounting"] }); },
    onError: (e) => toast(mensaje(e, t)),
  });
  return (
    <div className="acc-page">
      <PageHeader eyebrow={t("eyebrow")} title={t("title")}
        description={t("description")}
        actions={puede ? <button type="button" className="acta-btn" disabled={sync.isPending} onClick={() => sync.mutate()}>{t("refreshNow")}</button> : undefined} />
      <div className="acc-tabs" role="tablist">
        {TABS.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "is-on" : ""}
            onClick={() => { setTab(k); setCuenta(null); }}>{t(`tab.${k}`)}</button>
        ))}
      </div>
      {cuenta ? <LedgerView id={cuenta} onBack={() => setCuenta(null)} /> : (
        <>
          {tab === "income" && <Income onAccount={setCuenta} />}
          {tab === "balance" && <Balance onAccount={setCuenta} />}
          {tab === "trial" && <Trial onAccount={setCuenta} />}
          {tab === "journal" && <Journal puede={puede} />}
          {tab === "accounts" && <Accounts puede={puede} onAccount={setCuenta} />}
          {tab === "tax" && <Tax />}
        </>
      )}
    </div>
  );
}

function Lines({ rows, onAccount }: { rows: StatementRow[]; onAccount: (id: string) => void }) {
  const { t } = useTranslation("accounting");
  if (!rows.length) return <p className="acc-note">{t("noMovements")}</p>;
  return <>{rows.map((r) => (
    <button key={r.account_id} type="button" className="acc-line" onClick={() => onAccount(r.account_id)}>
      <span><small>{r.code}</small>{r.name}</span><span>{usd(r.amount)}</span>
    </button>
  ))}</>;
}
const Total = ({ label, value, net }: { label: string; value: string; net?: boolean }) => (
  <div className={`acc-line ${net ? "acc-net" : "acc-total"}`}><span>{label}</span><span>{usd(value)}</span></div>
);

function Income({ onAccount }: { onAccount: (id: string) => void }) {
  const { t, i18n } = useTranslation("accounting");
  const hoy = new Date();
  const [desde, setDesde] = useState(`${hoy.getFullYear()}-01-01`);
  const [hasta, setHasta] = useState(iso(hoy));
  const { data, isError } = useQuery({ queryKey: ["accounting", "income", desde, hasta, i18n.language], queryFn: () => getIncomeStatement(desde, hasta), enabled: !!desde && !!hasta });
  return (
    <>
      <div className="acc-bar">
        <label>{t("from")}<input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
        <label>{t("to")}<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
        <Export path="income-statement" params={{ date_from: desde, date_to: hasta }} nombre={`income-statement-${desde}-${hasta}`} />
      </div>
      {isError && <p className="form-error" role="alert">{t("reportFailed")}</p>}
      {data && (
        <section className="acc-sheet" aria-label={t("tab.income")}>
          <h3>{t("income")}</h3><Lines rows={data.income} onAccount={onAccount} /><Total label={t("totalIncome")} value={data.total_income} />
          <h3>{t("cogs")}</h3><Lines rows={data.cogs} onAccount={onAccount} /><Total label={t("grossProfit")} value={data.gross_profit} />
          <h3>{t("expenses")}</h3><Lines rows={data.expenses} onAccount={onAccount} /><Total label={t("totalExpenses")} value={data.total_expenses} />
          <Total label={t("netIncome")} value={data.net_income} net />
        </section>
      )}
    </>
  );
}

function Balance({ onAccount }: { onAccount: (id: string) => void }) {
  const { t, i18n } = useTranslation("accounting");
  const [fecha, setFecha] = useState(iso(new Date()));
  const { data } = useQuery({ queryKey: ["accounting", "balance", fecha, i18n.language], queryFn: () => getBalanceSheet(fecha), enabled: !!fecha });
  return (
    <>
      <div className="acc-bar">
        <label>{t("asOf")}<input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} /></label>
        {data && <span className={data.balanced ? "acc-ok" : "acc-bad"}>{data.balanced ? t("balances") : t("doesNotBalance")}</span>}
        <Export path="balance-sheet" params={{ as_of: fecha }} nombre={`balance-sheet-${fecha}`} />
      </div>
      {data && (
        <section className="acc-sheet" aria-label={t("tab.balance")}>
          <h3>{t("assets")}</h3><Lines rows={data.assets} onAccount={onAccount} /><Total label={t("totalAssets")} value={data.total_assets} />
          <h3>{t("liabilities")}</h3><Lines rows={data.liabilities} onAccount={onAccount} /><Total label={t("totalLiabilities")} value={data.total_liabilities} />
          <h3>{t("equity")}</h3><Lines rows={data.equity} onAccount={onAccount} />
          <div className="acc-line"><span>{t("retainedEarnings")}</span><span>{usd(data.retained_earnings)}</span></div>
          <Total label={t("totalEquity")} value={data.total_equity} />
          <Total label={t("totalLiabilitiesEquity")} value={data.total_liabilities_equity} net />
        </section>
      )}
    </>
  );
}

function Trial({ onAccount }: { onAccount: (id: string) => void }) {
  const { t, i18n } = useTranslation("accounting");
  const [fecha, setFecha] = useState(iso(new Date()));
  const { data, isLoading } = useQuery({ queryKey: ["accounting", "trial", fecha, i18n.language], queryFn: () => getTrialBalance(fecha), enabled: !!fecha });
  return (
    <>
      <div className="acc-bar">
        <label>{t("asOf")}<input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} /></label>
        {data && <span className={data.balanced ? "acc-ok" : "acc-bad"}>{data.balanced ? t("debitsEqualCredits") : t("doesNotBalance")}</span>}
      </div>
      <DataTable rows={data?.rows ?? []} isLoading={isLoading} getRowKey={(r) => r.account_id} className="billing-table" emptyMessage={t("noMovements")}
        columns={[
          { key: "cuenta", header: t("account"), render: (r) => <button type="button" className="acta-link" onClick={() => onAccount(r.account_id)}>{r.code} {r.name}</button> },
          { key: "tipo", header: t("type"), render: (r) => r.account_type },
          { key: "debe", header: t("debit"), className: "num", render: (r) => Number(r.debit) ? usd(r.debit) : "" },
          { key: "haber", header: t("credit"), className: "num", render: (r) => Number(r.credit) ? usd(r.credit) : "" },
        ]}
        footer={data ? [t("total"), "", usd(data.total_debit), usd(data.total_credit)] : undefined} />
    </>
  );
}

function LedgerView({ id, onBack }: { id: string; onBack: () => void }) {
  const { t, i18n } = useTranslation("accounting");
  const { data, isLoading } = useQuery({ queryKey: ["accounting", "ledger", id, i18n.language], queryFn: () => getLedger(id) });
  return (
    <>
      <div className="acc-bar">
        <button type="button" className="acta-btn" onClick={onBack}>‹ {t("back")}</button>
        {data && <strong>{data.account.code} {data.account.name} · {t("balance", { amount: usd(data.closing_balance) })}</strong>}
      </div>
      <DataTable rows={data?.rows ?? []} isLoading={isLoading} getRowKey={(r) => r.id} className="billing-table" emptyMessage={t("noMovements")}
        columns={[
          { key: "fecha", header: t("date"), render: (r) => formatDate(r.entry_date) },
          { key: "asiento", header: t("entry"), render: (r) => r.number },
          { key: "concepto", header: t("memo"), render: (r) => r.memo },
          { key: "debe", header: t("debit"), className: "num", render: (r) => Number(r.debit) ? usd(r.debit) : "" },
          { key: "haber", header: t("credit"), className: "num", render: (r) => Number(r.credit) ? usd(r.credit) : "" },
          { key: "saldo", header: t("balanceCol"), className: "num", render: (r) => usd(r.balance) },
        ]} />
    </>
  );
}

const FUENTES = ["invoice", "invoice-payment", "supplier-invoice", "supplier-payment", "expense", "expense-reimbursement", "warehouse", "extra-charge"];

function Journal({ puede }: { puede: boolean }) {
  const { t, i18n } = useTranslation("accounting");
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [origen, setOrigen] = useState("");
  const [nuevo, setNuevo] = useState(false);
  const hoy = new Date();
  const [desde, setDesde] = useState(`${hoy.getFullYear()}-01-01`);
  const [hasta, setHasta] = useState(iso(hoy));
  const lista = usePaginatedQuery<Entry>({ key: ["accounting", "entries", i18n.language], path: "/accounting/entries", pageSize: 25,
    params: { q: q || undefined, source: origen || undefined, date_from: desde || undefined, date_to: hasta || undefined } });
  const reversar = useMutation({
    mutationFn: (v: { id: string; reason: string }) => reverseEntry(v.id, v.reason),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["accounting"] }),
    onError: (e) => toast(mensaje(e, t)),
  });
  return (
    <>
      <div className="acc-bar">
        <label>{t("from")}<input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
        <label>{t("to")}<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
        <label>{t("source")}<select value={origen} onChange={(e) => setOrigen(e.target.value)}>
          <option value="">{t("all")}</option><option value="automatic">{t("automatic")}</option><option value="manual">{t("manual")}</option></select></label>
        <label>{t("search")}<input type="search" value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} /></label>
        <div className="acc-push">
          <Export path="journal" params={{ date_from: desde, date_to: hasta }} nombre={`journal-${desde}-${hasta}`} inline />
          {puede && <button type="button" className="primary-button" onClick={() => setNuevo((v) => !v)}>{nuevo ? t("close") : t("newEntry")}</button>}
        </div>
      </div>
      {nuevo && <EntryForm onDone={() => setNuevo(false)} />}
      <PaginatedTable list={lista} getRowKey={(e) => e.id} className="billing-table" emptyMessage={t("noEntries")}
        columns={[
          { key: "fecha", header: t("date"), render: (e) => formatDate(e.entry_date) },
          { key: "numero", header: t("entry"), render: (e) => e.number },
          { key: "concepto", header: t("memo"), render: (e) => (
            <div><strong>{e.memo}</strong>
              <div className="acc-subline">{e.lines.map((l, i) => (
                <div key={i}><span>{l.account_code} {l.account_name}</span><span>{Number(l.debit) ? usd(l.debit) : `(${usd(l.credit)})`}</span></div>
              ))}</div></div>
          ) },
          { key: "origen", header: t("source"), render: (e) => e.is_reversal ? t("reversal") : e.automatic ? (FUENTES.includes(e.source_type ?? "") ? t(`sources.${e.source_type}` as never) : t("automatic")) : t("manual") },
          { key: "total", header: t("total"), className: "num", render: (e) => usd(e.total) },
          { key: "accion", header: "", render: (e) => puede && !e.automatic && !e.is_reversal && !e.reversed ? (
            <RowAction variant="danger" disabled={reversar.isPending} onClick={async () => {
              const reason = await askText({ title: t("reverseTitle", { number: e.number }), label: t("reason"), required: true, confirmLabel: t("reverse") });
              if (reason) reversar.mutate({ id: e.id, reason });
            }}>{t("reverse")}</RowAction>
          ) : e.reversed ? t("reversed") : null },
        ]} />
      {puede && <PeriodLock />}
    </>
  );
}

function EntryForm({ onDone }: { onDone: () => void }) {
  const { t, i18n } = useTranslation("accounting");
  const qc = useQueryClient();
  const { data: cuentas } = useQuery({ queryKey: ["accounting", "accounts-all", i18n.language], queryFn: getAllAccounts });
  const vacia = () => ({ account_id: "", debit: "", credit: "" });
  const [fecha, setFecha] = useState(iso(new Date()));
  const [memo, setMemo] = useState("");
  const [lineas, setLineas] = useState([vacia(), vacia()]);
  const [error, setError] = useState<string | null>(null);
  const suma = (k: "debit" | "credit") => lineas.reduce((a, l) => a + Math.round(Number(l[k] || 0) * 100), 0) / 100;
  const cuadra = suma("debit") > 0 && suma("debit") === suma("credit");
  const guardar = useMutation({
    mutationFn: () => createEntry({ entry_date: fecha, memo, lines: lineas.map((l) => ({ account_id: l.account_id, debit: l.debit || "0", credit: l.credit || "0" })) }),
    onSuccess: () => { onDone(); return qc.invalidateQueries({ queryKey: ["accounting"] }); },
    onError: (e) => setError(mensaje(e, t)),
  });
  const set = (i: number, patch: Partial<ReturnType<typeof vacia>>) => setLineas(lineas.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  return (
    <form className="acc-box" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <p className="acc-note">{t("entryNote")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="acc-bar">
        <label>{t("date")}<input type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} /></label>
        <label style={{ flex: "1 1 16rem" }}>{t("memo")}<input required maxLength={500} value={memo} onChange={(e) => setMemo(e.target.value)} /></label>
      </div>
      <div className="acc-entry-lines">
        {lineas.map((l, i) => (
          <div className="acc-entry-line" key={i}>
            <select aria-label={t("account")} required value={l.account_id} onChange={(e) => set(i, { account_id: e.target.value })}>
              <option value="">{t("accountDots")}</option>
              {(cuentas ?? []).filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}
            </select>
            <input aria-label={t("debit")} placeholder={t("debit")} type="number" min="0" step="0.01" value={l.debit} onChange={(e) => set(i, { debit: e.target.value, credit: "" })} />
            <input aria-label={t("credit")} placeholder={t("credit")} type="number" min="0" step="0.01" value={l.credit} onChange={(e) => set(i, { credit: e.target.value, debit: "" })} />
            <button type="button" className="acta-btn is-quiet" aria-label={t("removeLine")} disabled={lineas.length <= 2} onClick={() => setLineas(lineas.filter((_, n) => n !== i))}>✕</button>
          </div>
        ))}
      </div>
      <div className="acc-actions">
        <button type="button" className="acta-btn is-line" onClick={() => setLineas([...lineas, vacia()])}>{t("addLine")}</button>
        <span className={cuadra ? "acc-ok" : "acc-bad"}>{t("debitsCredits", { debits: usd(suma("debit")), credits: usd(suma("credit")) })}</span>
        <button type="submit" className="primary-button" disabled={!cuadra || guardar.isPending}>{t("recordEntry")}</button>
      </div>
    </form>
  );
}

function PeriodLock() {
  const { t } = useTranslation("accounting");
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["accounting", "lock"], queryFn: getLock });
  const [fecha, setFecha] = useState("");
  const guardar = useMutation({
    mutationFn: (v: string | null) => setLock(v),
    onSuccess: () => { setFecha(""); return qc.invalidateQueries({ queryKey: ["accounting"] }); },
    onError: (e) => toast(mensaje(e, t)),
  });
  return (
    <section className="acc-box" aria-label={t("lock.title")}>
      <strong>{t("lock.title")}</strong>
      <p className="acc-note">{data?.locked_through ? `${t("lock.closedThrough", { date: formatDate(data.locked_through) })} ` : `${t("lock.none")} `}
        {t("lock.note")}</p>
      <div className="acc-bar">
        <label>{t("lock.closeThrough")}<input type="date" value={fecha} max={iso(new Date())} onChange={(e) => setFecha(e.target.value)} /></label>
        <button type="button" className="acta-btn" disabled={!fecha || guardar.isPending} onClick={() => guardar.mutate(fecha)}>{t("lock.close")}</button>
        {data?.locked_through && <button type="button" className="acta-btn is-quiet" disabled={guardar.isPending} onClick={() => guardar.mutate(null)}>{t("lock.reopen")}</button>}
      </div>
    </section>
  );
}

function Accounts({ puede, onAccount }: { puede: boolean; onAccount: (id: string) => void }) {
  const { t, i18n } = useTranslation("accounting");
  const qc = useQueryClient();
  const lista = usePaginatedQuery<Account>({ key: ["accounting", "accounts", i18n.language], path: "/accounting/accounts", pageSize: 50 });
  const [codigo, setCodigo] = useState("");
  const [nombre, setNombre] = useState("");
  const [tipo, setTipo] = useState("expense");
  const listo = () => qc.invalidateQueries({ queryKey: ["accounting"] });
  const crear = useMutation({
    mutationFn: () => saveAccount({ code: codigo.trim(), name: nombre.trim(), account_type: tipo }),
    onSuccess: () => { setCodigo(""); setNombre(""); return listo(); },
    onError: (e) => toast(mensaje(e, t)),
  });
  const cambiar = useMutation({
    mutationFn: (v: { id: string; body: Partial<Account> }) => saveAccount(v.body, v.id),
    onSuccess: listo,
    onError: (e) => toast(mensaje(e, t)),
  });
  return (
    <>
      {puede && (
        <form className="acc-bar" onSubmit={(e) => { e.preventDefault(); crear.mutate(); }}>
          <label>{t("code")}<input required maxLength={20} value={codigo} onChange={(e) => setCodigo(e.target.value)} /></label>
          <label>{t("name")}<input required maxLength={120} value={nombre} onChange={(e) => setNombre(e.target.value)} /></label>
          <label>{t("type")}<select value={tipo} onChange={(e) => setTipo(e.target.value)}>
            {(["asset", "liability", "equity", "income", "cogs", "expense"] as const).map((k) => <option key={k} value={k}>{t(`accountType.${k}`)}</option>)}</select></label>
          <button type="submit" className="acta-btn" disabled={crear.isPending}>{t("addAccount")}</button>
        </form>
      )}
      <PaginatedTable list={lista} getRowKey={(a) => a.id} className="billing-table" emptyMessage={t("noAccounts")}
        columns={[
          { key: "codigo", header: t("code"), render: (a) => a.code },
          { key: "nombre", header: t("name"), render: (a) => <button type="button" className="acta-link" onClick={() => onAccount(a.id)}>{a.name}</button> },
          { key: "tipo", header: t("type"), render: (a) => a.account_type_label },
          { key: "renglon", header: t("taxLine"), render: (a) => a.tax_category ?? "—" },
          { key: "uso", header: t("usage"), render: (a) => a.system_key ? t("usageAutomatic") : a.active ? t("manual") : t("inactive") },
          { key: "accion", header: "", render: (a) => !puede ? null : (
            <div className="row-actions">
              <RowAction onClick={async () => {
                const n = await askText({ title: t("renameTitle", { code: a.code }), label: t("renameLabel", { name: a.name }), required: true, confirmLabel: t("save") });
                if (n) cambiar.mutate({ id: a.id, body: { name: n } });
              }}>{t("rename")}</RowAction>
              {!a.system_key && <RowAction onClick={() => cambiar.mutate({ id: a.id, body: { active: !a.active } })}>{a.active ? t("deactivate") : t("activate")}</RowAction>}
            </div>
          ) },
        ]} />
    </>
  );
}

function Tax() {
  const { t, i18n } = useTranslation("accounting");
  const actual = new Date().getFullYear();
  const [anio, setAnio] = useState(actual);
  const { data, isLoading } = useQuery({ queryKey: ["accounting", "tax", anio, i18n.language], queryFn: () => getTaxSummary(anio) });
  return (
    <>
      <div className="acc-bar">
        <label>{t("year")}<select value={anio} onChange={(e) => setAnio(Number(e.target.value))}>
          {[actual, actual - 1, actual - 2].map((a) => <option key={a} value={a}>{a}</option>)}</select></label>
        <Export path="tax-summary" params={{ year: anio }} nombre={`tax-summary-${anio}`} />
      </div>
      <p className="acc-note">{t("tax.note")}</p>
      <DataTable rows={data?.lines ?? []} isLoading={isLoading} getRowKey={(l) => `${l.group}-${l.tax_category}`} className="billing-table" emptyMessage={t("tax.noMovements")}
        columns={[
          { key: "grupo", header: t("tax.group"), render: (l) => l.group },
          { key: "renglon", header: t("tax.line"), render: (l) => <div><strong>{l.tax_category}</strong><div className="acc-subline">{l.accounts.join(" · ")}</div></div> },
          { key: "valor", header: t("tax.value"), className: "num", render: (l) => usd(l.amount) },
        ]}
        footer={data ? [t("netIncome"), "", usd(data.net_income)] : undefined} />
      <section className="acc-box" aria-label="1099-NEC">
        <strong>{t("tax.vendors1099", { year: anio })}</strong>
        <p className="acc-note">{t("tax.note1099", { threshold: data ? usd(data.threshold_1099) : "—" })}</p>
        <DataTable rows={data?.contractors_1099 ?? []} isLoading={isLoading} getRowKey={(c) => c.supplier_id} className="billing-table" emptyMessage={t("tax.noneReach")}
          columns={[
            { key: "nombre", header: t("tax.vendor"), render: (c) => c.name },
            { key: "tin", header: "TIN", render: (c) => c.tax_id ?? "—" },
            { key: "pagado", header: t("tax.paid"), className: "num", render: (c) => usd(c.total_paid) },
            { key: "falta", header: t("tax.missing"), render: (c) => c.missing.length ? <span className="acc-bad">{c.missing.join(", ")}</span> : t("tax.complete") },
          ]} />
      </section>
    </>
  );
}

function Export({ path, params, nombre, inline }: { path: string; params: Record<string, string | number>; nombre: string; inline?: boolean }) {
  const { t } = useTranslation("accounting");
  const { hasPermission } = useAuth();
  if (!hasPermission("accounting.export")) return null;
  const boton = <button type="button" className="acta-btn" onClick={() => void downloadCsv(path, params, nombre).catch((e) => toast(mensaje(e, t)))}>{t("exportCsv")}</button>;
  return inline ? boton : <div className="acc-push">{boton}</div>;
}
