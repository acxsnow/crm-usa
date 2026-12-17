import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@/lib/format";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import { PaginatedTable, type Column } from "@/components/DataTable";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { beginQuickBooksConnection, disconnectQuickBooks, getQuickBooksStatus, updateQuickBooksSettings, type QuickBooksPayable, type QuickBooksRemoteRecord, type QuickBooksSyncLog } from "./api";

export function QuickBooksPage() {
  const { t } = useTranslation("quickbooks");
  const qc = useQueryClient();
  const [status, query, remote, payables] = [useQuery({ queryKey: ["quickbooks-status"], queryFn: getQuickBooksStatus }),
    usePaginatedQuery<QuickBooksSyncLog>({ key: ["quickbooks-sync-log"], path: "/quickbooks/sync-log", pageSize: 25 }),
    usePaginatedQuery<QuickBooksRemoteRecord>({ key: ["quickbooks-remote-records"], path: "/quickbooks/remote-records", pageSize: 25 }),
    usePaginatedQuery<QuickBooksPayable>({ key: ["quickbooks-payables"], path: "/quickbooks/payables", pageSize: 25 })];
  const connect = useMutation({
    mutationFn: beginQuickBooksConnection,
    onSuccess: (data) => { window.location.assign(data.authorization_url); },
  });
  const disconnect = useMutation({
    mutationFn: disconnectQuickBooks,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["quickbooks-status"] }),
  });
  const settings = useMutation({
    mutationFn: updateQuickBooksSettings,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["quickbooks-status"] }),
  });
  const error = connect.error ?? disconnect.error;
  const columns: Column<QuickBooksSyncLog>[] = [
    { key: "date", header: t("log.date"), render: (row) => formatDateTime(row.created_at) },
    { key: "direction", header: t("log.direction") },
    { key: "entity", header: t("log.entity"), render: (row) => `${row.entity_type} · ${row.operation}` },
    { key: "status", header: t("log.status") },
    { key: "error", header: t("log.error"), render: (row) => row.error_message ?? "—" },
  ];
  const remoteColumns: Column<QuickBooksRemoteRecord>[] = [
    { key: "entity", header: t("remote.entity"), render: (row) => `${row.entity_type} · ${row.qbo_id}` },
    { key: "updated", header: t("remote.updated"), render: (row) => formatDateTime(row.updated_at) },
    { key: "data", header: t("remote.data"), render: (row) => JSON.stringify(row.payload).slice(0, 180) },
    { key: "status", header: t("remote.status"), render: (row) => row.deleted_at ? t("remote.deleted") : t("remote.active") },
  ];
  const payableColumns: Column<QuickBooksPayable>[] = [
    { key: "entity", header: t("payables.entity") },
    { key: "vendor", header: t("payables.vendor"), render: (row) => row.vendor_name ?? row.vendor_id ?? "—" },
    { key: "number", header: t("payables.number"), render: (row) => row.number ?? "—" },
    { key: "date", header: t("payables.date"), render: (row) => row.transaction_date ?? "—" },
    { key: "due", header: t("payables.due"), render: (row) => row.due_date ?? "—" },
    { key: "total", header: t("payables.total"), render: (row) => row.total ?? "—" },
    { key: "balance", header: t("payables.balance"), render: (row) => row.balance ?? "—" },
    { key: "status", header: t("payables.status"), render: (row) => row.status ?? "—" },
  ];

  if (status.isLoading) return <p className="acta-empty">{t("loading")}</p>;
  const current = status.data;
  return (
    <div className="billing-page">
      <header className="billing-head">
        <h1>{t("title")}</h1>
        <p>{t("lead")}</p>
      </header>
      <section className="acta">
        <div className="acta-header"><h2 className="acta-title">{t("connection.title")}</h2>
          <span className={`billing-chip ${current?.connected ? "is-paid" : "is-void"}`}>
            {current?.connected ? t("connection.connected") : t("connection.disconnected")}
          </span>
        </div>
        <dl className="acta-summary">
          <div><dt>{t("connection.environment")}</dt><dd>{current?.environment ?? "—"}</dd></div>
          <div><dt>{t("connection.company")}</dt><dd>{current?.realm_id ?? "—"}</dd></div>
          <div><dt>{t("connection.tokenExpiry")}</dt><dd>{current?.access_token_expires_at ? formatDateTime(current.access_token_expires_at) : "—"}</dd></div>
        </dl>
        {current?.last_error && <p className="form-error">{current.last_error}</p>}
        {error && <p className="form-error">{apiErrorMessage(error)}</p>}
        {!current?.configured && <p className="form-error">{t("connection.notConfigured")}</p>}
        <div className="acta-actions">
          {!current?.connected ? (
            <button className="acta-btn is-primary" type="button" disabled={!current?.configured || connect.isPending}
              onClick={() => connect.mutate()}>{connect.isPending ? t("loading") : t("connection.connect")}</button>
          ) : (
            <button className="acta-btn is-line" type="button" disabled={disconnect.isPending}
              onClick={() => disconnect.mutate()}>{t("connection.disconnect")}</button>
          )}
        </div>
      </section>
      <section className="acta">
        <h2 className="acta-title">{t("payables.title")}</h2>
        <PaginatedTable columns={payableColumns} getRowKey={(row) => `${row.entity_type}-${row.qbo_id}`} emptyMessage={t("payables.empty")} list={payables} />
      </section>
      {current?.connected && <section className="acta">
        <h2 className="acta-title">{t("mapping.title")}</h2>
        <p>{t("mapping.lead")}</p>
        <form className="form-grid" onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          settings.mutate({
            income_account_id: String(data.get("income_account_id") || "") || null,
            expense_account_id: String(data.get("expense_account_id") || "") || null,
            tax_code_id: String(data.get("tax_code_id") || "") || null,
            deposit_account_id: String(data.get("deposit_account_id") || "") || null,
            default_item_id: String(data.get("default_item_id") || "") || null,
            equipment_item_id: String(data.get("equipment_item_id") || "") || null,
            contractor_account_id: String(data.get("contractor_account_id") || "") || null,
            field_expense_account_id: String(data.get("field_expense_account_id") || "") || null,
            expense_cash_account_id: String(data.get("expense_cash_account_id") || "") || null,
            expense_card_account_id: String(data.get("expense_card_account_id") || "") || null,
          });
        }}>
          {(["income_account_id", "expense_account_id", "tax_code_id", "deposit_account_id", "default_item_id", "equipment_item_id",
            "contractor_account_id", "field_expense_account_id", "expense_cash_account_id", "expense_card_account_id"] as const).map((field) => (
            <label key={field}>{t(`mapping.${field}`)}
              <input name={field} defaultValue={current[field] ?? ""} />
            </label>
          ))}
          <button className="acta-btn is-primary" type="submit" disabled={settings.isPending}>{t("mapping.save")}</button>
        </form>
        {settings.error && <p className="form-error">{apiErrorMessage(settings.error)}</p>}
      </section>}
      <section className="acta">
        <h2 className="acta-title">{t("log.title")}</h2>
        <PaginatedTable columns={columns} getRowKey={(row) => row.id} emptyMessage={t("log.empty")} list={query} />
      </section>
      <section className="acta">
        <h2 className="acta-title">{t("remote.title")}</h2>
        <PaginatedTable columns={remoteColumns} getRowKey={(row) => row.id} emptyMessage={t("remote.empty")} list={remote} />
      </section>
    </div>
  );
}
