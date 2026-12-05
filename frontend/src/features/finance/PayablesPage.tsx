import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DropLabel, FileDrop, HEIC_ACCEPT } from "@/components/FileDrop";
import type { TFunction } from "i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import "../billing/billing.css";
import "../programs/programs.css";
import "../notifications/notifications.css";
import "./finance.css";
import { DataTable, PaginatedTable, RowAction, RowActions } from "@/components/DataTable";
import { useAuth } from "@/features/auth/AuthContext";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { useClientPagination } from "@/lib/useClientPagination";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import { useSearchTextFromUrl } from "@/lib/useSearchTextFromUrl";
import {
  approveInvoice,
  createInvoice,
  downloadFile,
  getFinanceSettings,
  getSupplier,
  importSuppliers,
  money,
  openFile,
  openInvoices,
  payablesAging,
  payablesCatalogs,
  putFinanceSettings,
  recordPayment,
  saveSupplier,
  scheduleInvoice,
  today,
  uploadSupplierDocument,
  voidInvoice,
  type FinanceSettings,
  type InvoiceLine,
  type Supplier,
  type SupplierInvoice,
  type SupplierPayment,
} from "./api";
import { ProjectPicker, Tabs, fecha } from "./common";
import { askText } from "@/components/ui/ConfirmDialog";

type Tab = "invoices" | "payments" | "suppliers" | "aging" | "settings";
const CHIP: Record<SupplierInvoice["status"], string> = {
  pending_approval: "is-preparing", approved: "is-submitted", partially_paid: "is-partial", paid: "is-paid", void: "is-void",
};
const CAPACIDADES = ["approve", "accounting", "paid_now"];
/** Nombre de la capacidad de aprobación (quién falta o quién aprobó). */
const capacidad = (t: TFunction<"finance">, c: string) => (CAPACIDADES.includes(c) ? t(`ap.capacity.${c}` as never) : c);

/**
 * Proveedores y cuentas por pagar. Contabilidad registra facturas y pagos;
 * quien autoriza pagos (Aldo) aprueba y programa. Desde el umbral, la factura
 * necesita las dos aprobaciones (respuesta del cliente 2.1).
 */
export function PayablesPage() {
  const { t } = useTranslation("finance");
  const { hasPermission } = useAuth();
  const params = new URLSearchParams(window.location.search);
  const [tab, setTab] = useState<Tab>((params.get("tab") as Tab) || "invoices");
  const tabs: [Tab, string][] = [["invoices", t("ap.tab.invoices")], ["payments", t("ap.tab.payments")], ["suppliers", t("ap.tab.suppliers")], ["aging", t("ap.tab.aging")],
    ...(hasPermission("payables.approve") ? [["settings", t("ap.tab.settings")] as [Tab, string]] : [])];
  return (
    <div className="billing-page notices-page fin-page">
      <header className="billing-head">
        <div>
          <h1>{t("ap.title")}</h1>
          <p>{t("ap.lead")}</p>
        </div>
        {hasPermission("accounting.export") && (
          <div className="acta-actions">
            <button type="button" className="acta-btn is-quiet" onClick={() => downloadFile("/payables/export.csv", "vendor-bills.csv", { kind: "invoices" })}>{t("ap.exportBills")}</button>
            <button type="button" className="acta-btn is-quiet" onClick={() => downloadFile("/payables/export.csv", "vendor-payments.csv", { kind: "payments" })}>{t("ap.exportPayments")}</button>
          </div>
        )}
      </header>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === "invoices" && <Invoices />}
      {tab === "payments" && <Payments />}
      {tab === "suppliers" && <Suppliers />}
      {tab === "aging" && <AgingView />}
      {tab === "settings" && <SettingsView />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Facturas
// ---------------------------------------------------------------------------

function Invoices() {
  const { t, i18n } = useTranslation("finance");
  const { hasPermission } = useAuth();
  const { data: cat } = useQuery({ queryKey: ["payables-catalogs", i18n.language], queryFn: payablesCatalogs, staleTime: Infinity });
  const [filtro, setFiltro] = useState("open");
  const [nueva, setNueva] = useState(false);
  const params = filtro === "overdue" ? { overdue: true } : filtro === "soon" ? { status: "open", due_within_days: 7 } : { status: filtro || undefined };
  const lista = usePaginatedQuery<SupplierInvoice>({ key: ["supplier-invoices"], path: "/payables/invoices", pageSize: 20, params });
  return (
    <>
      <article className="acta">
        <div className="notices-toolbar">
          <select aria-label={t("ap.filter")} value={filtro} onChange={(e) => setFiltro(e.target.value)}>
            <option value="open">{t("ap.f.open")}</option>
            <option value="pending_approval">{t("ap.f.pending_approval")}</option>
            <option value="soon">{t("ap.f.soon")}</option>
            <option value="overdue">{t("ap.f.overdue")}</option>
            <option value="paid">{t("ap.f.paid")}</option>
            <option value="void">{t("ap.f.void")}</option>
            <option value="">{t("ap.f.all")}</option>
          </select>
          {hasPermission("payables.manage") && !nueva && <button type="button" className="acta-btn is-primary" onClick={() => setNueva(true)}>{t("ap.recordBill")}</button>}
        </div>
        {nueva && <NewInvoice onClose={() => setNueva(false)} />}
        <PaginatedTable list={lista} getRowKey={(i) => i.id} emptyMessage={t("ap.noBills")}
          rowClassName={(i) => (i.overdue_days > 0 ? "fin-overdue" : undefined)}
          expandable={{ render: (i) => <InvoiceDetail inv={i} /> }}
          columns={[
            { key: "proveedor", header: t("ap.vendorBill"), render: (i, fila) => (
              <>
                <button type="button" className="acta-link fin-rowlink" aria-expanded={fila.expanded} onClick={fila.toggle}>
                  <strong>{i.supplier_name}</strong></button>
                <small>{t("ap.billNumber", { number: i.number })} · {fecha(i.invoice_date)}</small>
              </>
            ) },
            { key: "vence", header: t("ap.due"), render: (i) => (
              <>
                {fecha(i.due_date)}{i.overdue_days > 0 && <small className="notices-error">{t("ap.overdueAgo", { count: i.overdue_days })}</small>}
                {i.scheduled_payment_date && <small>{t("ap.scheduledPayment", { date: fecha(i.scheduled_payment_date) })}</small>}
              </>
            ) },
            { key: "total", header: t("ap.total"), className: "mono", render: (i) => money(i.total) },
            { key: "saldo", header: t("ap.balance"), className: "mono", render: (i) => money(i.balance) },
            { key: "estado", header: t("ap.status"), render: (i) => (
              <>
                <span className={`billing-chip ${CHIP[i.status]}`}>{cat?.invoice_statuses[i.status] ?? i.status}</span>
                {i.approvals_missing.length > 0 && <small>{t("ap.missing", { who: i.approvals_missing.map((c) => capacidad(t, c)).join(` ${t("ap.and")} `) })}</small>}
              </>
            ) },
            { key: "acciones", header: "", render: (i, fila) => (
              <RowActions>
                <ApproveInvoice inv={i} />
                <RowAction onClick={fila.toggle}>{fila.expanded ? t("ap.hide") : t("ap.detail")}</RowAction>
              </RowActions>
            ) },
          ]} />
      </article>
    </>
  );
}

/** «Aprobar», solo si a esta persona le toca una de las aprobaciones que faltan. */
function ApproveInvoice({ inv }: { inv: SupplierInvoice }) {
  const { t } = useTranslation("finance");
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const aprobar = useMutation({
    mutationFn: () => approveInvoice(inv.id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["supplier-invoices"] }); qc.invalidateQueries({ queryKey: ["payables-aging"] }); },
  });
  const puedeAprobar = inv.status === "pending_approval" && inv.approvals_missing.some((c) =>
    (c === "approve" && hasPermission("payables.approve")) || (c === "accounting" && hasPermission("payables.manage")));
  if (!puedeAprobar) return null;
  return (
    <>
      <RowAction variant="primary" disabled={aprobar.isPending} onClick={() => aprobar.mutate()}>{t("ap.approve")}</RowAction>
      {aprobar.isError && <small className="notices-error">{apiErrorMessage(aprobar.error)}</small>}
    </>
  );
}

/** El detalle desplegado de una factura: sus renglones, aprobaciones y acciones. */
function InvoiceDetail({ inv }: { inv: SupplierInvoice }) {
  const { t, i18n } = useTranslation("finance");
  const qc = useQueryClient();
  const { data: cat } = useQuery({ queryKey: ["payables-catalogs", i18n.language], queryFn: payablesCatalogs, staleTime: Infinity });
  const { hasPermission } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [prog, setProg] = useState(inv.scheduled_payment_date ?? "");
  const listo = () => { setError(null); qc.invalidateQueries({ queryKey: ["supplier-invoices"] }); qc.invalidateQueries({ queryKey: ["payables-aging"] }); };
  const programar = useMutation({ mutationFn: () => scheduleInvoice(inv.id, prog || null), onSuccess: listo, onError: (e) => setError(apiErrorMessage(e)) });
  const anular = useMutation({ mutationFn: (motivo: string) => voidInvoice(inv.id, motivo), onSuccess: listo, onError: (e) => setError(apiErrorMessage(e)) });
  return (
    <>
      {error && <p className="form-error" role="alert">{error}</p>}
      <DataTable rows={inv.lines.map((l, n) => ({ ...l, n }))} isLoading={false} getRowKey={(l) => String(l.n)}
        columns={[
          { key: "detalle", header: t("ap.detail"), render: (l) => l.description },
          { key: "tipo", header: t("ap.type"), render: (l) => cat?.cost_categories[l.category] ?? l.category },
          { key: "cantidad", header: t("ap.qty"), render: (l) => l.quantity },
          { key: "costo", header: t("ap.cost"), className: "mono", render: (l) => money(l.unit_cost) },
          { key: "importe", header: t("ap.amount"), className: "mono", render: (l) => money(l.amount) },
          { key: "proyecto", header: t("ap.project"), render: (l) => l.project_title ?? t("ap.general") },
        ]}
        footer={[t("ap.taxShipping", { tax: money(inv.tax), shipping: money(inv.shipping) }), null, null, null, money(inv.total), t("ap.paidAmount", { amount: money(inv.paid) })]} />
      <p className="notices-hint">{t("ap.approvals")} {inv.approvals.length ? inv.approvals.map((a) => `${a.user_name} (${capacidad(t, a.capacity)}, ${fecha(a.approved_at)})`).join(" · ") : t("ap.none")}
        {inv.void_reason && ` · ${t("ap.voided", { reason: inv.void_reason })}`}{inv.notes && ` · ${inv.notes}`}</p>
      <div className="acta-actions">
        {inv.has_file && <button type="button" className="acta-link" onClick={() => openFile(`/payables/invoices/${inv.id}/file`)}>{t("ap.viewBill")}</button>}
        {hasPermission("payables.approve") && ["approved", "partially_paid"].includes(inv.status) && (
          <form className="fin-inline" onSubmit={(e) => { e.preventDefault(); programar.mutate(); }}>
            <label className="notices-hint" htmlFor={`prog-${inv.id}`}>{t("ap.schedulePayment")}</label>
            <input id={`prog-${inv.id}`} type="date" value={prog} onChange={(e) => setProg(e.target.value)} />
            <button type="submit" className="acta-link">{t("common.save")}</button>
          </form>
        )}
        {inv.status !== "void" && inv.paid === "0.00" && (hasPermission("payables.manage") || hasPermission("payables.approve")) && (
          <button type="button" className="acta-link fin-danger" onClick={async () => { const m = await askText({ title: t("ap.void"), label: t("ap.voidReason"), required: true, confirmLabel: t("ap.void"), danger: true }); if (m?.trim()) anular.mutate(m); }}>{t("ap.void")}</button>
        )}
      </div>
    </>
  );
}

function NewInvoice({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation("finance");
  const qc = useQueryClient();
  const { data: cat } = useQuery({ queryKey: ["payables-catalogs", i18n.language], queryFn: payablesCatalogs, staleTime: Infinity });
  const proveedores = usePaginatedQuery<Supplier>({ key: ["suppliers", "select"], path: "/payables/suppliers", pageSize: 200, params: { active: true } });
  const [proveedor, setProveedor] = useState("");
  const [numero, setNumero] = useState("");
  const [fechaF, setFechaF] = useState(today());
  const [vence, setVence] = useState("");
  const [conLineas, setConLineas] = useState(true);
  const [lineas, setLineas] = useState<InvoiceLine[]>([{ description: "", category: "equipment", quantity: "1", unit_cost: "", project_id: null }]);
  const [total, setTotal] = useState("");
  const [proyecto, setProyecto] = useState<string | null>(null);
  const [impuesto, setImpuesto] = useState("");
  const [envio, setEnvio] = useState("");
  const [pagadaYa, setPagadaYa] = useState(false);
  const [metodo, setMetodo] = useState("card");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const subtotal = conLineas ? lineas.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unit_cost || 0), 0) : Number(total || 0) - Number(impuesto || 0) - Number(envio || 0);
  const totalCalc = conLineas ? subtotal + Number(impuesto || 0) + Number(envio || 0) : Number(total || 0);
  const crear = useMutation({
    mutationFn: () => createInvoice({
      supplier_id: proveedor, number: numero, invoice_date: fechaF, due_date: vence || null, notes: null,
      ...(conLineas ? { lines: lineas.filter((l) => l.description && l.unit_cost) } : { total, project_id: proyecto, category: "materials" }),
      tax: impuesto || null, shipping: envio || null, paid_now: pagadaYa, paid_method: pagadaYa ? metodo : null,
    }, archivo),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["supplier-invoices"] }); qc.invalidateQueries({ queryKey: ["payables-aging"] }); onClose(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const cambiar = (n: number, c: Partial<InvoiceLine>) => setLineas((xs) => xs.map((x, i) => (i === n ? { ...x, ...c } : x)));
  return (
    <form className="fin-form fin-box" onSubmit={(e) => { e.preventDefault(); crear.mutate(); }}>
      <h3 className="acta-section-title">{t("ap.newBill")}</h3>
      <div className="fin-row">
        <div className="form-field"><label className="form-label" htmlFor="ni-sup">{t("ap.vendor")}</label>
          <select id="ni-sup" value={proveedor} onChange={(e) => setProveedor(e.target.value)} required>
            <option value="">{t("ap.choose")}</option>
            {proveedores.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></div>
        <div className="form-field"><label className="form-label" htmlFor="ni-num">{t("ap.billNumberLabel")}</label>
          <input id="ni-num" value={numero} onChange={(e) => setNumero(e.target.value)} required /></div>
      </div>
      <div className="fin-row">
        <div className="form-field"><label className="form-label" htmlFor="ni-date">{t("ap.date")}</label>
          <input id="ni-date" type="date" value={fechaF} onChange={(e) => setFechaF(e.target.value)} required /></div>
        <div className="form-field"><label className="form-label" htmlFor="ni-due">{t("ap.dueBlank")}</label>
          <input id="ni-due" type="date" value={vence} onChange={(e) => setVence(e.target.value)} /></div>
      </div>
      <label className="billing-check"><input type="checkbox" checked={conLineas} onChange={(e) => setConLineas(e.target.checked)} /> {t("ap.byLines")}</label>
      {conLineas ? (
        <div className="fin-lines-edit">
          {lineas.map((l, n) => (
            <div key={n} className="fin-line">
              <input aria-label={t("ap.detail")} placeholder={t("ap.detailPlaceholder")} value={l.description} onChange={(e) => cambiar(n, { description: e.target.value })} />
              <select aria-label={t("ap.costType")} value={l.category} onChange={(e) => cambiar(n, { category: e.target.value })}>
                {Object.entries(cat?.cost_categories ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <input aria-label={t("ap.quantity")} inputMode="decimal" value={l.quantity} onChange={(e) => cambiar(n, { quantity: e.target.value })} />
              <input aria-label={t("ap.unitCost")} inputMode="decimal" placeholder={t("ap.cost")} value={l.unit_cost} onChange={(e) => cambiar(n, { unit_cost: e.target.value })} />
              <ProjectPicker id={`ln-${n}`} label={t("ap.project")} value={l.project_id} onChange={(id) => cambiar(n, { project_id: id })} />
              <button type="button" className="acta-link fin-danger" onClick={() => setLineas((xs) => xs.filter((_, i) => i !== n))} disabled={lineas.length === 1}>{t("ap.remove")}</button>
            </div>
          ))}
          <button type="button" className="acta-btn is-quiet" onClick={() => setLineas((xs) => [...xs, { description: "", category: "materials", quantity: "1", unit_cost: "", project_id: null }])}>{t("ap.addLine")}</button>
        </div>
      ) : (
        <div className="fin-row">
          <div className="form-field"><label className="form-label" htmlFor="ni-total">{t("ap.billTotal")}</label>
            <input id="ni-total" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} required /></div>
          <ProjectPicker id="ni-proj" value={proyecto} onChange={setProyecto} />
        </div>
      )}
      <div className="fin-row">
        <div className="form-field"><label className="form-label" htmlFor="ni-tax">{t("ap.taxes")}</label>
          <input id="ni-tax" inputMode="decimal" placeholder="0.00" value={impuesto} onChange={(e) => setImpuesto(e.target.value)} /></div>
        <div className="form-field"><label className="form-label" htmlFor="ni-ship">{t("ap.shipping")}</label>
          <input id="ni-ship" inputMode="decimal" placeholder="0.00" value={envio} onChange={(e) => setEnvio(e.target.value)} /></div>
      </div>
      <p className="notices-hint">{t("ap.totalLabel")} <strong>{money(totalCalc)}</strong></p>
      <div className="form-field"><span className="form-label">{t("ap.billFile")}</span>
        <FileDrop className={`file-drop${archivo ? " has-file" : ""}`} accept={`image/*,${HEIC_ACCEPT},application/pdf`} onFile={setArchivo}>
          <DropLabel file={archivo} />
        </FileDrop></div>
      <label className="billing-check"><input type="checkbox" checked={pagadaYa} onChange={(e) => setPagadaYa(e.target.checked)} /> {t("ap.paidAtPurchase")}</label>
      {pagadaYa && (
        <select aria-label={t("ap.paymentMethod")} value={metodo} onChange={(e) => setMetodo(e.target.value)}>
          {Object.entries(cat?.payment_methods ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="acta-actions">
        <button type="submit" className="acta-btn is-primary" disabled={crear.isPending || !proveedor || !numero.trim()}>{crear.isPending ? t("ap.saving") : t("ap.recordBill")}</button>
        <button type="button" className="acta-btn is-quiet" onClick={onClose}>{t("common.cancel")}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Pagos
// ---------------------------------------------------------------------------

function Payments() {
  const { t } = useTranslation("finance");
  const { hasPermission } = useAuth();
  const lista = usePaginatedQuery<SupplierPayment>({ key: ["supplier-payments"], path: "/payables/payments", pageSize: 20 });
  const [nuevo, setNuevo] = useState(false);
  return (
    <article className="acta">
      <div className="notices-toolbar">
        <p className="acta-lead">{t("ap.platformNote")}</p>
        {hasPermission("payables.manage") && !nuevo && <button type="button" className="acta-btn is-primary" onClick={() => setNuevo(true)}>{t("ap.recordPayment")}</button>}
      </div>
      {nuevo && <NewPayment onClose={() => setNuevo(false)} />}
      <PaginatedTable list={lista} getRowKey={(p) => p.id} emptyMessage={t("ap.noPayments")}
        columns={[
          { key: "fecha", header: t("ap.date"), render: (p) => fecha(p.paid_on) },
          { key: "proveedor", header: t("ap.vendor"), render: (p) => p.supplier_name },
          { key: "monto", header: t("ap.amountCol"), className: "mono", render: (p) => money(p.amount) },
          { key: "forma", header: t("ap.method"), render: (p) => <>{p.method_label}{p.reference && <small>{p.reference}</small>}</> },
          { key: "facturas", header: t("ap.bills"), render: (p) => p.allocations.length },
          { key: "acciones", header: "", render: (p) => p.has_file && (
            <RowActions><RowAction onClick={() => openFile(`/payables/payments/${p.id}/file`)}>{t("ap.voucher")}</RowAction></RowActions>
          ) },
        ]} />
    </article>
  );
}

function NewPayment({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation("finance");
  const qc = useQueryClient();
  const { data: cat } = useQuery({ queryKey: ["payables-catalogs", i18n.language], queryFn: payablesCatalogs, staleTime: Infinity });
  const proveedores = usePaginatedQuery<Supplier>({ key: ["suppliers", "select"], path: "/payables/suppliers", pageSize: 200, params: { active: true } });
  const [proveedor, setProveedor] = useState("");
  const { data: facturas } = useQuery({ queryKey: ["open-invoices", proveedor], queryFn: () => openInvoices(proveedor), enabled: !!proveedor });
  const pagables = (facturas ?? []).filter((f) => f.status === "approved" || f.status === "partially_paid");
  const [montos, setMontos] = useState<Record<string, string>>({});
  const [fechaP, setFechaP] = useState(today());
  const [metodo, setMetodo] = useState("ach");
  const [ref, setRef] = useState("");
  const [cuenta, setCuenta] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setMontos({}); }, [proveedor]);
  const total = Object.values(montos).reduce((s, v) => s + Number(v || 0), 0);
  const guardar = useMutation({
    mutationFn: () => recordPayment({ supplier_id: proveedor, paid_on: fechaP, amount: total.toFixed(2), method: metodo, reference: ref || null,
      bank_account: cuenta || null, allocations: Object.entries(montos).filter(([, v]) => Number(v) > 0).map(([invoice_id, amount]) => ({ invoice_id, amount })) }, archivo),
    onSuccess: () => { ["supplier-payments", "supplier-invoices", "payables-aging"].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); onClose(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  return (
    <form className="fin-form fin-box" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <h3 className="acta-section-title">{t("ap.recordPayment")}</h3>
      <div className="fin-row">
        <div className="form-field"><label className="form-label" htmlFor="np-sup">{t("ap.vendor")}</label>
          <select id="np-sup" value={proveedor} onChange={(e) => setProveedor(e.target.value)} required>
            <option value="">{t("ap.choose")}</option>
            {proveedores.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></div>
        <div className="form-field"><label className="form-label" htmlFor="np-date">{t("ap.paymentDate")}</label>
          <input id="np-date" type="date" max={today()} value={fechaP} onChange={(e) => setFechaP(e.target.value)} required /></div>
      </div>
      {proveedor && (pagables.length === 0 ? <p className="acta-empty">{t("ap.noPayableBills")}</p> : (
        <DataTable rows={pagables} isLoading={false} getRowKey={(f) => f.id}
          columns={[
            { key: "factura", header: t("ap.bill"), render: (f) => f.number },
            { key: "vence", header: t("ap.due"), render: (f) => fecha(f.due_date) },
            { key: "saldo", header: t("ap.balance"), className: "mono", render: (f) => money(f.balance) },
            { key: "pagar", header: t("ap.payNow"), render: (f) => (
              <div className="fin-inline">
                <input aria-label={t("ap.amountFor", { number: f.number })} inputMode="decimal" value={montos[f.id] ?? ""} onChange={(e) => setMontos({ ...montos, [f.id]: e.target.value })} />
                <RowAction onClick={() => setMontos({ ...montos, [f.id]: f.balance })}>{t("ap.all")}</RowAction>
              </div>
            ) },
          ]} />
      ))}
      <div className="fin-row">
        <div className="form-field"><label className="form-label" htmlFor="np-met">{t("ap.paymentMethod")}</label>
          <select id="np-met" value={metodo} onChange={(e) => setMetodo(e.target.value)}>
            {Object.entries(cat?.payment_methods ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
        <div className="form-field"><label className="form-label" htmlFor="np-ref">{t("ap.checkOrRef")}</label>
          <input id="np-ref" value={ref} onChange={(e) => setRef(e.target.value)} /></div>
      </div>
      <div className="fin-row">
        <div className="form-field"><label className="form-label" htmlFor="np-acc">{t("ap.fromAccount")}</label>
          <input id="np-acc" value={cuenta} placeholder={t("ap.fromAccountPlaceholder")} onChange={(e) => setCuenta(e.target.value)} /></div>
        <div className="form-field"><span className="form-label">{t("ap.voucherOptional")}</span>
          <FileDrop className={`file-drop${archivo ? " has-file" : ""}`} accept={`image/*,${HEIC_ACCEPT},application/pdf`} onFile={setArchivo}>
            <DropLabel file={archivo} />
          </FileDrop></div>
      </div>
      <p className="notices-hint">{t("ap.paymentTotal")} <strong>{money(total)}</strong></p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="acta-actions">
        <button type="submit" className="acta-btn is-primary" disabled={guardar.isPending || total <= 0}>{guardar.isPending ? t("ap.saving") : t("ap.recordPayment")}</button>
        <button type="button" className="acta-btn is-quiet" onClick={onClose}>{t("common.cancel")}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Proveedores
// ---------------------------------------------------------------------------

function Suppliers() {
  const { t } = useTranslation("finance");
  const { hasPermission } = useAuth();
  const puede = hasPermission("suppliers.manage") || hasPermission("payables.approve");
  const [q, setQ] = useState("");
  useSearchTextFromUrl(setQ);
  const lista = usePaginatedQuery<Supplier>({ key: ["suppliers", "list"], path: "/payables/suppliers", pageSize: 20, params: { q: q || undefined } });
  const [edit, setEdit] = useState<Partial<Supplier> | "new" | null>(null);
  const [importar, setImportar] = useState(false);
  return (
    <article className="acta">
      <div className="notices-toolbar">
        <input aria-label={t("ap.searchVendor")} placeholder={t("ap.searchVendorPlaceholder")} value={q} onChange={(e) => setQ(e.target.value)} />
        {puede && <div className="acta-actions">
          <button type="button" className="acta-btn is-quiet" onClick={() => setImportar(!importar)}>{t("ap.importCsv")}</button>
          <button type="button" className="acta-btn is-primary" onClick={() => setEdit("new")}>{t("ap.newVendor")}</button>
        </div>}
      </div>
      {importar && <ImportSuppliers onClose={() => setImportar(false)} />}
      {edit && <SupplierForm initial={edit === "new" ? {} : edit} onClose={() => setEdit(null)} />}
      <PaginatedTable list={lista} getRowKey={(s) => s.id} emptyMessage={t("ap.noVendors")}
        rowClassName={(s) => (s.active ? undefined : "fin-inactive")}
        columns={[
          { key: "proveedor", header: t("ap.vendor"), render: (s) => <><strong>{s.name}</strong><small>{s.legal_name ?? ""}{s.tax_id ? ` · EIN ${s.tax_id}` : ""}</small></> },
          { key: "contacto", header: t("ap.contact"), render: (s) => <>{s.contact_name}<small>{[s.phone, s.email].filter(Boolean).join(" · ")}</small></> },
          { key: "condiciones", header: t("ap.terms"), render: (s) => (s.payment_terms_days === 0 ? t("ap.cash") : `Net ${s.payment_terms_days}`) },
          { key: "documentos", header: t("ap.documents"), render: (s) => (
            <>
              <small>W-9 {s.w9_on_file ? "✓" : "—"}</small>
              {s.license_expires_on && <small>{t("ap.licenseExpires", { date: fecha(s.license_expires_on) })}</small>}
              {s.insurance_expires_on && <small>{t("ap.insuranceExpires", { date: fecha(s.insurance_expires_on) })}</small>}
            </>
          ) },
          { key: "saldo", header: t("ap.balance"), className: "mono", render: (s) => money(s.balance) },
          { key: "acciones", header: "", render: (s) => puede && <RowActions><RowAction onClick={() => setEdit(s)}>{t("ap.edit")}</RowAction></RowActions> },
        ]} />
    </article>
  );
}

function SupplierForm({ initial, onClose }: { initial: Partial<Supplier>; onClose: () => void }) {
  const { t, i18n } = useTranslation("finance");
  const qc = useQueryClient();
  const { data: cat } = useQuery({ queryKey: ["payables-catalogs", i18n.language], queryFn: payablesCatalogs, staleTime: Infinity });
  const { data: detalle } = useQuery({ queryKey: ["supplier", initial.id], queryFn: () => getSupplier(initial.id!), enabled: !!initial.id });
  const [s, setS] = useState<Partial<Supplier>>({ payment_terms_days: 30, kinds: [], states: [], active: true, w9_on_file: false, ...initial });
  const { hasPermission } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [doc, setDoc] = useState<{ kind: string; file: File | null; expires: string }>({ kind: "w9", file: null, expires: "" });
  const guardar = useMutation({ mutationFn: () => saveSupplier(s), onSuccess: () => { qc.invalidateQueries({ queryKey: ["suppliers"] }); onClose(); },
    onError: (e) => setError(apiErrorMessage(e)) });
  const subir = useMutation({ mutationFn: () => uploadSupplierDocument(initial.id!, doc.kind, doc.file!, doc.expires || undefined),
    onSuccess: () => { setDoc({ kind: "w9", file: null, expires: "" }); qc.invalidateQueries({ queryKey: ["supplier", initial.id] }); qc.invalidateQueries({ queryKey: ["suppliers"] }); },
    onError: (e) => setError(apiErrorMessage(e)) });
  const alternar = (campo: "kinds" | "states", v: string) =>
    setS({ ...s, [campo]: (s[campo] ?? []).includes(v) ? (s[campo] ?? []).filter((x) => x !== v) : [...(s[campo] ?? []), v] });
  const txt = (campo: keyof Supplier, label: string, extra: Record<string, unknown> = {}) => (
    <div className="form-field"><label className="form-label" htmlFor={`sf-${campo}`}>{label}</label>
      <input id={`sf-${campo}`} value={(s[campo] as string) ?? ""} onChange={(e) => setS({ ...s, [campo]: e.target.value || null })} {...extra} /></div>
  );
  return (
    <form className="fin-form fin-box" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <h3 className="acta-section-title">{initial.id ? t("ap.editVendor", { name: initial.name }) : t("ap.newVendor")}</h3>
      <div className="fin-row">{txt("name", t("ap.tradeName"), { required: true })}{txt("legal_name", t("ap.legalName"))}</div>
      <div className="fin-row">{txt("tax_id", "Tax ID / EIN")}{txt("contact_name", t("ap.contactPerson"))}</div>
      <div className="fin-row">{txt("phone", t("ap.phone"))}{txt("email", t("ap.email"))}</div>
      {txt("address", t("ap.address"))}
      <div className="form-field"><span className="form-label">{t("ap.type")}</span>
        <div className="fin-checks">{Object.entries(cat?.supplier_kinds ?? {}).map(([k, v]) => (
          <label key={k} className="billing-check"><input type="checkbox" checked={(s.kinds ?? []).includes(k)} onChange={() => alternar("kinds", k)} /> {v}</label>))}</div></div>
      <div className="form-field"><span className="form-label">{t("ap.states")}</span>
        <div className="fin-checks">{["CA", "AZ", "NV"].map((st) => (
          <label key={st} className="billing-check"><input type="checkbox" checked={(s.states ?? []).includes(st)} onChange={() => alternar("states", st)} /> {st}</label>))}</div></div>
      <div className="fin-row">
        <div className="form-field"><label className="form-label" htmlFor="sf-terms">{t("ap.paymentTerms")}</label>
          <input id="sf-terms" type="number" min={0} max={180} value={s.payment_terms_days ?? 30} onChange={(e) => setS({ ...s, payment_terms_days: Number(e.target.value) })} /></div>
        <div className="form-field"><label className="form-label" htmlFor="sf-method">{t("ap.usualMethod")}</label>
          <select id="sf-method" value={s.payment_method ?? ""} onChange={(e) => setS({ ...s, payment_method: e.target.value || null })}>
            <option value="">—</option>{Object.entries(cat?.payment_methods ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
      </div>
      {hasPermission("payables.manage") ? (
        <div className="form-field"><label className="form-label" htmlFor="sf-bank">{t("ap.bankDetails")}</label>
          <textarea id="sf-bank" rows={2} value={s.bank_details ?? ""} onChange={(e) => setS({ ...s, bank_details: e.target.value || null })} /></div>
      ) : (
        <p className="fin-note">{t("ap.bankDetailsNote", { status: s.bank_details ? t("ap.recorded") : t("ap.notRecorded") })}</p>
      )}
      <div className="fin-row">{txt("license_number", t("ap.contractorLicense"))}
        <div className="form-field"><label className="form-label" htmlFor="sf-lic">{t("ap.licenseExpiry")}</label>
          <input id="sf-lic" type="date" value={s.license_expires_on ?? ""} onChange={(e) => setS({ ...s, license_expires_on: e.target.value || null })} /></div></div>
      <div className="fin-row">
        <div className="form-field"><label className="form-label" htmlFor="sf-ins">{t("ap.insuranceExpiry")}</label>
          <input id="sf-ins" type="date" value={s.insurance_expires_on ?? ""} onChange={(e) => setS({ ...s, insurance_expires_on: e.target.value || null })} /></div>
        <label className="billing-check fin-center"><input type="checkbox" checked={!!s.w9_on_file} onChange={(e) => setS({ ...s, w9_on_file: e.target.checked })} /> {t("ap.w9Received")}</label></div>
      <div className="form-field"><label className="form-label" htmlFor="sf-notes">{t("ap.notes")}</label>
        <textarea id="sf-notes" rows={2} value={s.notes ?? ""} onChange={(e) => setS({ ...s, notes: e.target.value || null })} /></div>
      <label className="billing-check"><input type="checkbox" checked={s.active ?? true} onChange={(e) => setS({ ...s, active: e.target.checked })} /> {t("ap.active")}</label>
      {initial.id && (
        <div className="fin-box fin-docs">
          <strong>{t("ap.documents")}</strong>
          {(detalle?.documents ?? []).length === 0 ? <p className="acta-empty">{t("ap.noDocuments")}</p> : (
            <ul>{detalle!.documents!.map((d) => (
              <li key={d.id}><button type="button" className="acta-link" onClick={() => openFile(`/payables/supplier-documents/${d.id}/file`)}>{d.kind_label}</button>
                {d.expires_on && ` · ${t("ap.expires", { date: fecha(d.expires_on) })}`} <small>{d.filename}</small></li>))}</ul>
          )}
          <div className="fin-inline">
            <select aria-label={t("ap.documentType")} value={doc.kind} onChange={(e) => setDoc({ ...doc, kind: e.target.value })}>
              {Object.entries(cat?.document_kinds ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <input aria-label={t("ap.due")} type="date" value={doc.expires} onChange={(e) => setDoc({ ...doc, expires: e.target.value })} />
            <FileDrop className={`file-drop${doc.file ? " has-file" : ""}`} accept={`image/*,${HEIC_ACCEPT},application/pdf`}
              onFile={(f) => setDoc({ ...doc, file: f })}>
              <strong>{doc.file ? doc.file.name : t("ap.file")}</strong>
            </FileDrop>
            <button type="button" className="acta-btn is-quiet" disabled={!doc.file || subir.isPending} onClick={() => subir.mutate()}>{t("ap.upload")}</button>
          </div>
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="acta-actions">
        <button type="submit" className="acta-btn is-primary" disabled={guardar.isPending || !s.name?.trim()}>{t("common.save")}</button>
        <button type="button" className="acta-btn is-quiet" onClick={onClose}>{t("common.cancel")}</button>
      </div>
    </form>
  );
}

function ImportSuppliers({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("finance");
  const qc = useQueryClient();
  const [texto, setTexto] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cargar = useMutation({ mutationFn: () => importSuppliers(texto),
    onSuccess: (r) => { setError(null); setMsg(`${t("ap.importResult", { created: r.created, skipped: r.skipped })}${r.invalid.length ? ` ${t("ap.noName", { rows: r.invalid.join(", ") })}` : ""}`); qc.invalidateQueries({ queryKey: ["suppliers"] }); },
    onError: (e) => setError(apiErrorMessage(e)) });
  return (
    <div className="fin-box fin-form">
      <p className="acta-lead">{t("ap.importHelp")}</p>
      <FileDrop className="file-drop" accept=".csv,text/csv" shrink={false} onFile={async (f) => setTexto(await f.text())}>
        <strong>{t("ap.csvFile")}</strong>
      </FileDrop>
      <textarea rows={4} aria-label={t("ap.csvContent")} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={t("ap.csvPlaceholder")} />
      {error && <p className="form-error" role="alert">{error}</p>}
      {msg && <p className="info-banner" role="status">{msg}</p>}
      <div className="acta-actions">
        <button type="button" className="acta-btn is-primary" disabled={!texto.trim() || cargar.isPending} onClick={() => cargar.mutate()}>{t("ap.import")}</button>
        <button type="button" className="acta-btn is-quiet" onClick={onClose}>{t("ap.close")}</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Antigüedad y ajustes
// ---------------------------------------------------------------------------

function AgingView() {
  const { t, i18n } = useTranslation("finance");
  const { data } = useQuery({ queryKey: ["payables-aging", i18n.language], queryFn: payablesAging });
  // Reporte calculado completo: se pagina aquí y los totales de arriba suman todo.
  const proveedores = useClientPagination(data?.rows, !data);
  if (!data) return <p className="acta-empty">{t("common.loading")}</p>;
  return (
    <article className="acta">
      <div className="fin-kpis">
        {data.buckets.map((b) => <div key={b.key} className={`fin-kpi${b.key !== "current" && Number(data.totals[b.key]) > 0 ? " is-alert" : ""}`}>
          <small>{b.label}</small><strong>{money(data.totals[b.key])}</strong></div>)}
        <div className="fin-kpi is-total"><small>{t("ap.totalPayable")}</small><strong>{money(data.totals.total)}</strong></div>
      </div>
      <PaginatedTable list={proveedores} getRowKey={(r) => r.supplier_id} emptyMessage={t("ap.owedNothing")}
        columns={[
          { key: "proveedor", header: t("ap.vendor"), render: (r) => <><strong>{r.supplier_name}</strong><small>{t("ap.billsCount", { count: r.invoices })}</small></> },
          ...data.buckets.map((b) => ({ key: b.key, header: b.label, className: "mono",
            render: (r: (typeof data.rows)[number]) => (Number(r[b.key]) ? money(r[b.key] as string) : "—") })),
          { key: "total", header: t("ap.total"), className: "mono", render: (r) => <strong>{money(r.total)}</strong> },
        ]} />
      <p className="notices-hint">{t("ap.asOf", { date: fecha(data.as_of) })}</p>
    </article>
  );
}

function SettingsView() {
  const { t } = useTranslation("finance");
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["finance-settings"], queryFn: getFinanceSettings });
  const [s, setS] = useState<FinanceSettings | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (data) setS(data); }, [data]);
  const guardar = useMutation({ mutationFn: () => putFinanceSettings(s!), onSuccess: (r) => { qc.setQueryData(["finance-settings"], r); setError(null); setMsg(null); },
    onError: (e) => { setMsg(null); setError(apiErrorMessage(e)); }, meta: { successMessage: t("ap.settingsSaved") } });
  if (!s) return <p className="acta-empty">{t("common.loading")}</p>;
  return (
    <article className="acta">
      <form className="fin-form fin-narrow" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
        <div className="form-field"><label className="form-label" htmlFor="fs-th">{t("ap.thresholdLabel")}</label>
          <input id="fs-th" inputMode="decimal" value={s.two_approval_threshold} onChange={(e) => setS({ ...s, two_approval_threshold: e.target.value })} /></div>
        <div className="form-field"><label className="form-label" htmlFor="fs-due">{t("ap.dueAlertLabel")}</label>
          <input id="fs-due" type="number" min={1} max={60} value={s.due_alert_days} onChange={(e) => setS({ ...s, due_alert_days: Number(e.target.value) })} /></div>
        <div className="form-field"><label className="form-label" htmlFor="fs-doc">{t("ap.docAlertLabel")}</label>
          <input id="fs-doc" type="number" min={1} max={120} value={s.document_alert_days} onChange={(e) => setS({ ...s, document_alert_days: Number(e.target.value) })} /></div>
        <div className="form-field"><label className="form-label" htmlFor="fs-max">{t("ap.maxExpenseLabel")}</label>
          <input id="fs-max" inputMode="decimal" value={s.max_expense_amount} onChange={(e) => setS({ ...s, max_expense_amount: e.target.value })} /></div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {msg && <p className="info-banner" role="status">{msg}</p>}
        <div className="acta-actions"><button type="submit" className="acta-btn is-primary" disabled={guardar.isPending}>{t("common.save")}</button></div>
      </form>
    </article>
  );
}
