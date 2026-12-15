import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DataTable, RowAction, RowActions } from "@/components/DataTable";

import {
  addService,
  apiErrorMessage,
  deleteService,
  fieldKeys,
  listServices,
  type ServiceInput,
} from "@/features/field-ops/module5Api";
import { formatMoney } from "@/lib/format";

const VACIO = { description: "", quantity: "1", unit_price: "" };

/**
 * Servicios del trabajo particular (reparar, mantenimiento, cambiar algo): el
 * técnico o Administración los van agregando en campo con nombre, precio y
 * cantidad. Alimentan el cobro cuando la oficina los importa al borrador de la
 * factura particular (botón «Importar servicios» en Cobro).
 */
export function ServicesPanel({ projectId, canManage, closed }: {
  projectId: string; canManage: boolean; closed: boolean;
}) {
  const { t } = useTranslation("fieldOps");
  const qc = useQueryClient();
  const { data: servicios } = useQuery({ queryKey: fieldKeys.services(projectId), queryFn: () => listServices(projectId) });
  const [form, setForm] = useState(VACIO);
  const [error, setError] = useState<string | null>(null);
  const editable = canManage && !closed;
  const refrescar = () => qc.invalidateQueries({ queryKey: fieldKeys.services(projectId) });

  const add = useMutation({
    mutationFn: () => addService(projectId, form as ServiceInput),
    onSuccess: () => { setError(null); setForm(VACIO); return refrescar(); },
    onError: (err) => setError(apiErrorMessage(err)),
    meta: { successMessage: t("services.added") },
  });
  const remove = useMutation({
    mutationFn: deleteService,
    onSuccess: refrescar,
    onError: (err) => setError(apiErrorMessage(err)),
    meta: { successMessage: t("services.removed") },
  });

  const total = (servicios ?? []).reduce((sum, s) => sum + Number(s.amount), 0);

  return (
    <div className="acta-body">
      <p className="acta-lead">{t("services.lead")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <DataTable rows={servicios ?? []} isLoading={false} getRowKey={(s) => s.id} emptyMessage={t("services.empty")}
        columns={[
          { key: "desc", header: t("services.colName"), render: (s) => s.description },
          { key: "qty", header: t("services.colQty"), render: (s) => s.quantity },
          { key: "price", header: t("services.colPrice"), render: (s) => formatMoney(Number(s.unit_price)) },
          { key: "amount", header: t("services.colAmount"), render: (s) => formatMoney(Number(s.amount)) },
          ...(editable ? [{ key: "acc", header: "", render: (s: NonNullable<typeof servicios>[number]) => (
            <RowActions><RowAction variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(s.id)}>{t("services.remove")}</RowAction></RowActions>
          ) }] : []),
        ]} />

      {(servicios ?? []).length > 0 && (
        <p className="acta-total">{t("services.total")}: <strong>{formatMoney(total)}</strong></p>
      )}

      {editable && (
        <form className="panel-form" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <div className="field">
            <label htmlFor="service-name">{t("services.name")}</label>
            <input id="service-name" required value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="service-price">{t("services.price")}</label>
            <input id="service-price" type="number" min={0} step="0.01" required value={form.unit_price}
              onChange={(e) => setForm({ ...form, unit_price: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="service-qty">{t("services.qty")}</label>
            <input id="service-qty" type="number" min="0.01" step="0.01" value={form.quantity}
              onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
          </div>
          <button type="submit" className="acta-btn is-primary" disabled={add.isPending}>
            {add.isPending ? t("services.saving") : t("services.add")}
          </button>
        </form>
      )}
    </div>
  );
}
