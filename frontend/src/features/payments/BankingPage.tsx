import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PaginatedTable, RowAction, RowActions } from "@/components/DataTable";
import { PageHeader } from "@/components/ui/PageHeader";
import { SearchPicker } from "@/components/SearchPicker";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import { apiClient } from "@/lib/apiClient";
import { formatDateTimeWith, formatDateWith } from "@/lib/format";
import { toast } from "@/lib/toast";
import { useClientPagination } from "@/lib/useClientPagination";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import {
  acceptTx, addTx, connectBank, deleteRule, disconnectBank, EXPENSE_CATEGORIES, excludeTx, getCandidates, getCounts,
  getLinkToken, getPaymentsStatus, listConnections, listRules, setAccountVisible, matchTx, saveRule, syncConnection, undoTx, usd,
  type BankRule, type BankTx,
} from "./api";
import "./payments.css";

type Obra = { id: string; title: string };
const TABS = ["review", "categorized", "excluded"] as const;

function apiError(e: unknown, tr: TFunction<"payments">): string {
  return (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? tr("banking.saveFailed");
}
const buscarObras = (q: string) =>
  apiClient.get<Obra[]>("/projects", { params: { q: q || undefined, limit: 20 } }).then((r) => r.data);

/** Carga el script oficial de Plaid Link (la ventana segura donde la persona entra a su banco). */
function cargarPlaid(): Promise<{ create: (o: object) => { open: () => void } }> {
  const w = window as unknown as { Plaid?: { create: (o: object) => { open: () => void } } };
  if (w.Plaid) return Promise.resolve(w.Plaid);
  return new Promise((ok, mal) => {
    const s = document.createElement("script");
    s.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
    s.onload = () => (w.Plaid ? ok(w.Plaid) : mal(new Error("Plaid failed to load")));
    s.onerror = () => mal(new Error("Plaid failed to load"));
    document.head.appendChild(s);
  });
}

/**
 * Banca conectada, como «Banking» de QuickBooks: las cuentas y tarjetas de la
 * empresa arriba, y sus movimientos en «Por revisar», «Categorizados» y
 * «Excluidos». Cada compra se agrega como gasto de una obra, coincide con algo
 * ya registrado o se excluye; las reglas hacen solo lo que se repite.
 */
export function BankingPage() {
  const { t: tr } = useTranslation("payments");
  const qc = useQueryClient();
  const [tab, setTab] = useState<(typeof TABS)[number]>("review");
  const [cuenta, setCuenta] = useState("");
  const [q, setQ] = useState("");
  const [marcados, setMarcados] = useState<string[]>([]);
  const [reglas, setReglas] = useState(false);
  const [elegir, setElegir] = useState(false);
  const { data: estado } = useQuery({ queryKey: ["payments-status"], queryFn: getPaymentsStatus });
  const { data: conexiones } = useQuery({ queryKey: ["bank-connections"], queryFn: listConnections });
  const { data: conteo } = useQuery({ queryKey: ["bank-counts"], queryFn: getCounts });
  // Antes se pedía solo la primera página de 50: lo demás nunca se veía.
  const lista = usePaginatedQuery<BankTx>({ key: ["bank-tx"], path: "/bank-feeds/transactions", pageSize: 50,
    params: { status: tab, q: q || undefined, account_id: cuenta || undefined } });
  const refrescar = () => ["bank-tx", "bank-counts", "bank-connections"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

  const conectar = useMutation({
    mutationFn: async () => {
      const [Plaid, token] = await Promise.all([cargarPlaid(), getLinkToken()]);
      await new Promise<void>((ok, mal) => {
        Plaid.create({
          token,
          onSuccess: async (public_token: string, meta: { institution?: { name?: string; institution_id?: string } }) => {
            try {
              await connectBank({ public_token, institution_name: meta.institution?.name ?? tr("banking.bank"),
                institution_id: meta.institution?.institution_id });
              ok();
            } catch (e) { mal(e); }
          },
          onExit: () => ok(),
        }).open();
      });
    },
    onSuccess: () => { refrescar(); },
    onError: (e) => toast(apiError(e, tr)),
  });
  const sincronizar = useMutation({
    mutationFn: (id: string) => syncConnection(id),
    onSuccess: (r) => { toast(tr("banking.newTransactions", { count: r.added })); refrescar(); },
    onError: (e) => toast(apiError(e, tr)),
  });
  const aceptar = useMutation({
    mutationFn: () => acceptTx(marcados),
    onSuccess: (r) => { toast(tr("banking.addedCount", { count: r.accepted })); setMarcados([]); refrescar(); },
  });

  const cuentas = (conexiones ?? []).flatMap((c) => c.accounts.map((a) => ({ ...a, banco: c.institution_name, conexion: c })));
  const visibles = cuentas.filter((a) => a.active);
  const ocultas = cuentas.length - visibles.length;
  const filas = lista.items;
  const sugeridos = filas.filter((t) => t.suggested_category && !t.pending && t.spent);

  return (
    <div className="bank-page">
      <PageHeader eyebrow={tr("banking.eyebrow")} title={tr("banking.title")} description={tr("banking.description")}
        actions={<>
          <button type="button" className="acta-btn" onClick={() => setReglas((v) => !v)}>{reglas ? tr("banking.viewTransactions") : tr("banking.rules")}</button>
          <button type="button" className="primary-button" disabled={!estado?.bank_feeds || conectar.isPending}
            onClick={() => conectar.mutate()}>{conectar.isPending ? tr("banking.connecting") : tr("banking.connect")}</button>
        </>} />

      {estado && !estado.bank_feeds && (
        <p className="pay-note">{tr("banking.notConfigured")}</p>
      )}

      <div className="bank-accounts" role="list" aria-label={tr("banking.connectedAccounts")}>
        {visibles.map((a) => (
          <button key={a.id} type="button" role="listitem" className={`bank-account${cuenta === a.id ? " is-on" : ""}`}
            onClick={() => setCuenta(cuenta === a.id ? "" : a.id)}>
            <span className="bank-account-top">
              <span className="bank-chip">{a.type === "credit" ? tr("banking.card") : tr("banking.account")}</span>
              <span className="pay-muted">{a.banco}</span>
            </span>
            <strong>{a.name} ····{a.mask}</strong>
            <span className="bank-balance">{usd(a.current_balance)}<small>{a.type === "credit" ? ` ${tr("banking.cardBalance")}` : ` ${tr("banking.inBank")}`}</small></span>
            <span className="pay-muted">
              {a.conexion.status === "needs_login" ? tr("banking.needsLogin")
                : a.conexion.last_synced_at ? tr("banking.updated", { when: formatDateTimeWith(a.conexion.last_synced_at, { dateStyle: "short", timeStyle: "short" }) }) : tr("banking.notSynced")}
            </span>
          </button>
        ))}
        {!cuentas.length && <p className="pay-muted">{tr("banking.noAccounts")}</p>}
      </div>
      {!!conexiones?.length && (
        <div className="bank-conn-actions">
          {conexiones.map((c) => (
            <span key={c.id}>
              <b>{c.institution_name}</b>
              <button type="button" className="link-button" onClick={() => sincronizar.mutate(c.id)}>{tr("banking.refresh")}</button>
              <button type="button" className="link-button" aria-expanded={elegir} onClick={() => setElegir((v) => !v)}>
                {tr("banking.chooseAccounts")}{ocultas ? ` (${tr("banking.hiddenCount", { count: ocultas })})` : ""}</button>
              <button type="button" className="link-button" onClick={async () => {
                if (await confirmAction({ title: tr("banking.disconnectTitle", { name: c.institution_name }), danger: true, confirmLabel: tr("banking.disconnect"),
                  message: tr("banking.disconnectMessage") })) {
                  await disconnectBank(c.id); refrescar();
                }
              }}>{tr("banking.disconnect")}</button>
            </span>
          ))}
        </div>
      )}
      {elegir && (
        <fieldset className="bank-pick">
          <legend>{tr("banking.followedAccounts")}</legend>
          <p className="pay-muted">{tr("banking.followedHelp")}</p>
          {cuentas.map((a) => (
            <label key={a.id}>
              <input type="checkbox" checked={a.active} onChange={async (e) => {
                try {
                  await setAccountVisible(a.id, e.target.checked);
                  if (!e.target.checked && cuenta === a.id) setCuenta("");
                  refrescar();
                } catch (err) { toast(apiError(err, tr)); }
              }} />
              <span>{a.name} ····{a.mask}</span>
              <span className="pay-muted">{a.banco}</span>
            </label>
          ))}
        </fieldset>
      )}

      {reglas ? <RulesPanel /> : (
        <section className="bank-feed">
          <div className="bank-tabs" role="tablist">
            {TABS.map((k) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "is-on" : ""}
                onClick={() => { setTab(k); setMarcados([]); }}>
                {tr(`banking.tab.${k}`)}{conteo?.[k] ? <span className={`bank-count${k === "review" ? "" : " is-quiet"}`}>{conteo[k]}</span> : null}
              </button>
            ))}
            <input className="bank-search" type="search" placeholder={tr("banking.searchPlaceholder")} value={q}
              aria-label={tr("banking.searchLabel")} onChange={(e) => setQ(e.target.value)} />
          </div>
          {tab === "review" && sugeridos.length > 0 && (
            <div className="bank-batch">
              <label><input type="checkbox" checked={marcados.length === sugeridos.length && marcados.length > 0}
                onChange={(e) => setMarcados(e.target.checked ? sugeridos.map((t) => t.id) : [])} /> {tr("banking.selectProposed", { count: sugeridos.length })}</label>
              <button type="button" className="primary-button" disabled={!marcados.length || aceptar.isPending}
                onClick={() => aceptar.mutate()}>{tr("banking.accept")} {marcados.length || ""}</button>
            </div>
          )}
          <PaginatedTable list={lista} getRowKey={(t) => t.id} className="bank-table"
            emptyMessage={tab === "review" ? tr("banking.nothingToReview") : tr("banking.noTransactions")}
            rowClassName={(t) => (t.pending ? "is-pending" : undefined)}
            expandable={tab === "review" ? { render: (t) => <TxEditor t={t} onDone={refrescar} /> } : undefined}
            columns={[
              ...(tab === "review" ? [{ key: "elegir", header: tr("banking.pick"), render: (t: BankTx) => t.suggested_category && t.spent && !t.pending && (
                <input type="checkbox" checked={marcados.includes(t.id)} aria-label={tr("banking.select", { description: t.description })}
                  onChange={(e) => setMarcados(e.target.checked ? [...marcados, t.id] : marcados.filter((x) => x !== t.id))} />
              ) }] : []),
              { key: "fecha", header: tr("banking.date"), className: "bank-date", render: (t) => formatDateWith(t.date, { month: "short", day: "numeric" }) },
              { key: "descripcion", header: tr("banking.descriptionCol"), render: (t) => (
                <>
                  <strong>{t.merchant_name ?? t.description}</strong>{t.merchant_name && <small className="pay-muted">{t.description}</small>}
                  {t.pending && <small className="bank-pending">{tr("banking.pendingAtBank")}</small>}
                </>
              ) },
              { key: "cuenta", header: tr("banking.account"), className: "pay-muted", render: (t) => (t.account ? `${t.account.name} ····${t.account.mask}` : "—") },
              { key: "gastado", header: tr("banking.spent"), className: "num", render: (t) => (t.spent ? usd(t.spent) : "") },
              { key: "recibido", header: tr("banking.received"), className: "num is-in", render: (t) => (t.received ? usd(t.received) : "") },
              { key: "quedo", header: tab === "review" ? tr("banking.categoryOrMatch") : tr("banking.endedAs"), render: (t) => (tab === "review"
                ? (t.suggested_category ? <span className="bank-suggest">{t.suggested_by_rule ? `${tr("banking.rulePrefix")} ` : ""}{EXPENSE_CATEGORIES[t.suggested_category]}{t.project_title ? ` · ${t.project_title}` : ""}</span>
                  : <span className="pay-muted">{tr("banking.noCategory")}</span>)
                : quedoComo(t, tr)) },
              { key: "acciones", header: "", render: (t, fila) => (
                <RowActions>
                  {tab === "review"
                    ? <RowAction variant={fila.expanded ? "link" : "primary"} onClick={fila.toggle} disabled={t.pending}>
                        {fila.expanded ? tr("banking.closeRow") : t.spent ? tr("banking.add") : tr("banking.review")}</RowAction>
                    : <UndoTx t={t} onDone={refrescar} />}
                </RowActions>
              ) },
            ]} />
        </section>
      )}
    </div>
  );
}

/** Cómo quedó un movimiento ya revisado. */
function quedoComo(t: BankTx, tr: TFunction<"payments">): string {
  return t.matched_type ? tr("banking.matchesWith", { what: t.matched_type === "expense" ? tr("banking.matchExpense") : t.matched_type === "invoice_payment" ? tr("banking.matchInvoicePayment") : tr("banking.matchVendorPayment") })
    : t.category ? `${EXPENSE_CATEGORIES[t.category] ?? t.category}${t.project_title ? ` · ${t.project_title}` : ""}` : t.memo ?? "—";
}

/** «Deshacer» un movimiento ya revisado: vuelve a «Por revisar». */
function UndoTx({ t, onDone }: { t: BankTx; onDone: () => void }) {
  const { t: tr } = useTranslation("payments");
  const deshacer = useMutation({ mutationFn: () => undoTx(t.id), onSuccess: onDone, onError: (e) => toast(apiError(e, tr)) });
  return <RowAction disabled={deshacer.isPending} onClick={() => deshacer.mutate()}>{tr("banking.undo")}</RowAction>;
}

function TxEditor({ t, onDone }: { t: BankTx; onDone: () => void }) {
  const { t: tr } = useTranslation("payments");
  const [modo, setModo] = useState<"add" | "match">(t.spent ? "add" : "match");
  const [categoria, setCategoria] = useState(t.suggested_category ?? "small_materials");
  const [obra, setObra] = useState<Obra | null>(t.suggested_project_id ? { id: t.suggested_project_id, title: t.project_title ?? tr("banking.job") } : null);
  const [memo, setMemo] = useState("");
  const [elegido, setElegido] = useState("");
  const { data: cands } = useQuery({ queryKey: ["bank-cands", t.id], queryFn: () => getCandidates(t.id) });
  const agregar = useMutation({ mutationFn: () => addTx(t.id, { category: categoria, project_id: obra?.id ?? null, memo: memo || null }),
    onSuccess: () => { toast(tr("banking.added")); onDone(); }, onError: (e) => toast(apiError(e, tr)) });
  const coincidir = useMutation({
    mutationFn: () => {
      const c = cands?.find((x) => x.id === elegido);
      if (!c) throw new Error(tr("banking.chooseMatch"));
      return matchTx(t.id, c.type, c.id);
    },
    onSuccess: () => { toast(tr("banking.matchSaved")); onDone(); }, onError: (e) => toast(apiError(e, tr)) });
  const excluir = useMutation({ mutationFn: () => excludeTx(t.id, memo || undefined),
    onSuccess: () => { toast(tr("banking.excluded")); onDone(); }, onError: (e) => toast(apiError(e, tr)) });

  return (
    <div className="bank-editor">
      <div className="bank-mode" role="radiogroup" aria-label={tr("banking.whatToDo")}>
        {t.spent && <label><input type="radio" checked={modo === "add"} onChange={() => setModo("add")} /> {tr("banking.categorizeAsExpense")}</label>}
        <label><input type="radio" checked={modo === "match"} onChange={() => setModo("match")} /> {tr("banking.findMatch")}
          {cands?.length ? <span className="bank-count">{cands.length}</span> : null}</label>
      </div>
      {modo === "add" ? (
        <div className="bank-form">
          <label>{tr("banking.category")}
            <select value={categoria} onChange={(e) => setCategoria(e.target.value)}>
              {Object.entries(EXPENSE_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>
          <label>{tr("banking.jobOptional")}
            <SearchPicker<Obra> label={tr("banking.job")} value={obra} onChange={setObra} search={buscarObras} queryKey={["bank-obras"]}
              getKey={(o) => o.id} getLabel={(o) => o.title} pageSize={20} placeholder={tr("banking.searchJob")} clearLabel={tr("banking.removeJob")} /></label>
          <label>{tr("banking.note")}<input value={memo} maxLength={500} onChange={(e) => setMemo(e.target.value)} placeholder={tr("banking.notePlaceholder")} /></label>
          <div className="bank-form-actions">
            <button type="button" className="link-button" onClick={() => excluir.mutate()}>{tr("banking.exclude")}</button>
            <button type="button" className="primary-button" disabled={agregar.isPending} onClick={() => agregar.mutate()}>{tr("banking.add")}</button>
          </div>
        </div>
      ) : (
        <div className="bank-form">
          {!cands?.length && <p className="pay-muted">{tr("banking.noCandidates")}
            {t.received ? ` ${tr("banking.noCandidatesDeposit")}` : ""}</p>}
          {cands?.map((c) => (
            <label key={c.id} className="bank-cand">
              <input type="radio" name={`c-${t.id}`} checked={elegido === c.id} onChange={() => setElegido(c.id)} />
              <span>{c.label}</span><span className="pay-muted">{c.date}</span><b>{usd(c.amount)}</b>
              {c.has_receipt && <span className="bank-chip">{tr("banking.withReceipt")}</span>}
            </label>
          ))}
          <div className="bank-form-actions">
            <button type="button" className="link-button" onClick={() => excluir.mutate()}>{tr("banking.exclude")}</button>
            <button type="button" className="primary-button" disabled={!elegido || coincidir.isPending} onClick={() => coincidir.mutate()}>{tr("banking.match")}</button>
          </div>
        </div>
      )}
    </div>
  );
}

function RulesPanel() {
  const { t: tr } = useTranslation("payments");
  const qc = useQueryClient();
  const { data: reglas, isLoading: cargandoReglas } = useQuery({ queryKey: ["bank-rules"], queryFn: listRules });
  const listaReglas = useClientPagination(reglas, cargandoReglas);
  type Form = Partial<BankRule> & { name: string; contains: string; category: string; direction: BankRule["direction"]; auto_add: boolean };
  const vacia: Form = { name: "", contains: "", direction: "out", category: "small_materials", auto_add: false };
  const [form, setForm] = useState<Form>(vacia);
  const [editando, setEditando] = useState<string | undefined>();
  const guardar = useMutation({
    mutationFn: () => saveRule(form, editando),
    onSuccess: () => { toast(tr("banking.ruleSaved")); setForm(vacia); setEditando(undefined);
      ["bank-rules", "bank-tx"].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); },
    onError: (e) => toast(apiError(e, tr)),
  });
  return (
    <section className="bank-rules">
      <div className="panel">
        <h2>{editando ? tr("banking.editRule") : tr("banking.newRule")}</h2>
        <p className="pay-muted">{tr("banking.ruleHelp")}</p>
        <form className="bank-form" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
          <label>{tr("banking.name")}<input required value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Home Depot" /></label>
          <label>{tr("banking.descriptionContains")}<input required minLength={2} value={form.contains} maxLength={120}
            onChange={(e) => setForm({ ...form, contains: e.target.value })} placeholder="HOME DEPOT" /></label>
          <label>{tr("banking.transactions")}
            <select value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value as BankRule["direction"] })}>
              <option value="out">{tr("banking.expenses")}</option><option value="in">{tr("banking.deposits")}</option><option value="any">{tr("banking.all")}</option>
            </select></label>
          <label>{tr("banking.category")}
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {Object.entries(EXPENSE_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>
          <label className="bank-check"><input type="checkbox" checked={!!form.auto_add}
            onChange={(e) => setForm({ ...form, auto_add: e.target.checked })} /> {tr("banking.autoAdd")}</label>
          <div className="bank-form-actions">
            {editando && <button type="button" className="link-button" onClick={() => { setForm(vacia); setEditando(undefined); }}>{tr("common.cancel")}</button>}
            <button type="submit" className="primary-button" disabled={guardar.isPending}>{tr("banking.saveRule")}</button>
          </div>
        </form>
      </div>
      <PaginatedTable list={listaReglas} getRowKey={(r) => r.id} className="bank-table" emptyMessage={tr("banking.noRules")}
        columns={[
          { key: "regla", header: tr("banking.rule"), render: (r) => <strong>{r.name}</strong> },
          { key: "contiene", header: tr("banking.contains"), className: "pay-muted", render: (r) => `«${r.contains}»` },
          { key: "categoria", header: tr("banking.category"), render: (r) => EXPENSE_CATEGORIES[r.category] ?? r.category },
          { key: "modo", header: tr("banking.mode"), render: (r) => (r.auto_add ? tr("banking.addsAlone") : tr("banking.proposes")) },
          { key: "acciones", header: "", render: (r) => (
            <RowActions>
              <RowAction onClick={() => { setEditando(r.id); setForm({ ...r }); }}>{tr("banking.edit")}</RowAction>
              <RowAction variant="danger" onClick={async () => { await deleteRule(r.id); qc.invalidateQueries({ queryKey: ["bank-rules"] }); }}>{tr("banking.delete")}</RowAction>
            </RowActions>
          ) },
        ]} />
    </section>
  );
}
