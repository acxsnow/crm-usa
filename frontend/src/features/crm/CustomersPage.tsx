import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { createCustomer, listCustomersPage } from "./api";
import { ConsentCheckbox, DataConsentNotice, useConsentNotice } from "@/components/DataConsentNotice";
import { FilterBar, type FilterFieldDef } from "@/components/FilterBar";
import { PaginatedTable, type Column } from "@/components/DataTable";
import { useTableFilters } from "@/lib/useTableFilters";
import type { Customer } from "@/types/crm";
import { useAuth } from "@/features/auth/AuthContext";
import { Avatar } from "@/components/ui/Avatar";
import { Icon } from "@/components/ui/Icon";
import { StatusBadge } from "@/components/ui/StatusBadge";

const PAGE_SIZE = 20;

export function CustomersPage() {
  const { t } = useTranslation("crm");
  // Crear clientes es de quien vende o administra (`customers.create`); el
  // técnico ve la cartera pero veía el formulario y recibía un 403 (17 oct).
  const canCreate = useAuth().hasPermission("customers.create");
  const queryClient = useQueryClient();
  const { filters, page, setFilters, clearFilters, setPage, extraParams } = useTableFilters();
  const { data, isLoading } = useQuery({
    queryKey: ["customers", page, extraParams],
    queryFn: () => listCustomersPage(page, PAGE_SIZE, extraParams),
  });
  const customers = data?.items;
  const [name, setName] = useState("");
  // El alta rápida se abre con «+ Nuevo cliente» (antes estaba siempre a la vista).
  const [alta, setAlta] = useState(false);
  // Sin la autorización de tratamiento de datos no se guarda el cliente.
  const [autoriza, setAutoriza] = useState(false);
  const aviso = useConsentNotice();

  const createMutation = useMutation({
    mutationFn: createCustomer,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      setName("");
      setAutoriza(false);
    },
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !autoriza) return;
    createMutation.mutate({ legal_name: name, data_consent_accepted: autoriza });
  }

  const estado = (s: string) => (s === "active" || s === "inactive" ? t(`status.${s}`) : s);

  const filterFields: FilterFieldDef[] = [
    { key: "q", label: t("list.search"), type: "text", placeholder: t("list.searchPlaceholder") },
    {
      key: "status",
      label: t("list.statusLabel"),
      type: "select",
      options: [
        { value: "active", label: t("status.active") },
        { value: "inactive", label: t("status.inactive") },
      ],
    },
  ];

  const columns: Column<Customer>[] = [
    {
      key: "legal_name", header: t("list.name"), render: (c) => (
        <Link to={`/customers/${c.id}`} className="ui-person">
          <Avatar name={c.legal_name} />
          <span className="ui-person-text">
            <span className="ui-person-name">{c.legal_name}</span>
            {/* En el celular el teléfono y el correo van bajo el nombre, no en filas aparte. */}
            <small className="ui-only-mobile">{[c.main_phone, c.email].filter(Boolean).join(" · ") || t("list.noContact")}</small>
          </span>
        </Link>
      ),
    },
    { key: "main_phone", header: t("list.phone"), className: "is-hide-mobile", render: (c) => c.main_phone ?? "—" },
    { key: "email", header: t("list.email"), className: "is-hide-mobile", render: (c) => c.email ?? "—" },
    {
      key: "status", header: t("list.statusLabel"), className: "is-corner",
      render: (c) => <StatusBadge tone={c.status === "active" ? "ok" : "neutral"}>{estado(c.status)}</StatusBadge>,
    },
  ];

  const abrirAlta = () => {
    setAlta(true);
    // El campo aparece en este mismo render; se enfoca en el siguiente cuadro.
    requestAnimationFrame(() => document.getElementById("new-customer")?.focus());
  };

  return (
    <div className="list-page">
      <div className="page-heading">
        <div><p className="eyebrow">{t("list.eyebrow")}</p><h1>{t("list.title")}</h1><p className="page-subtitle">{t("list.subtitle")}</p></div>
        {canCreate && <button className="primary-button" aria-expanded={alta} aria-controls="alta-cliente" onClick={alta ? () => setAlta(false) : abrirAlta}>{alta ? t("list.close") : t("list.new")}</button>}
      </div>
      {canCreate && alta && (
      <form id="alta-cliente" className="ui-quick-create" onSubmit={handleSubmit}>
        <label htmlFor="new-customer">{t("list.newLabel")}</label>
        <div className="ui-quick-create-row">
          <input id="new-customer" placeholder={t("list.namePlaceholder")} value={name} onChange={(e) => setName(e.target.value)} required />
          <button className="primary-button" type="submit" disabled={createMutation.isPending || !autoriza}>
            {createMutation.isPending ? t("list.saving") : t("list.add")}
          </button>
        </div>
        {aviso.data && <DataConsentNotice notice={aviso.data} />}
        {aviso.data && <ConsentCheckbox notice={aviso.data} checked={autoriza} onChange={setAutoriza} />}
        {createMutation.isError && (
          <p className="form-error" role="alert">{t("list.createFailed")}</p>
        )}
      </form>
      )}

      <FilterBar fields={filterFields} values={filters} onApply={setFilters} onClear={clearFilters} />
      <PaginatedTable columns={columns} getRowKey={(c) => c.id} emptyMessage={t("list.empty")}
        list={{ items: customers ?? [], isLoading, controls: { page, pageSize: PAGE_SIZE, total: data?.total ?? 0, onPageChange: setPage } }} />
      {canCreate && !alta && (
        <button type="button" className="ui-fab" aria-label={t("list.newLabel")} onClick={() => { window.scrollTo({ top: 0 }); abrirAlta(); }}>
          <Icon name="plus" size={24} />
        </button>
      )}
    </div>
  );
}
