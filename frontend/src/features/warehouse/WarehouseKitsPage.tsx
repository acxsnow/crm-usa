import { Fragment, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@/lib/format";

import "../billing/billing.css";
import "../programs/programs.css";
import "../notifications/notifications.css";
import "../finance/finance.css";
import { FilterBar, type FilterFieldDef } from "@/components/FilterBar";
import { DataTable, ExpandToggle, PaginatedTable, RowAction, RowActions } from "@/components/DataTable";
import { useAuth } from "@/features/auth/AuthContext";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import { ItemPicker } from "./ItemPicker";
import {
  deleteKit,
  saveKit,
  warehouseKeys,
  type KitInput,
  type KitItemInput,
  type WarehouseKit,
} from "./api";
import { confirmAction } from "@/components/ui/ConfirmDialog";

const PAGE_SIZE = 25;

/**
 * Listas predefinidas por tipo de trabajo (punto 2 del cuestionario del 19 de
 * octubre).
 *
 * «Aires y pedestales siempre llevan el mismo material, a veces cambian algunas
 * cantidades o calibres». Aquí se arma esa lista base; el técnico la aplica al
 * pedir la salida y ajusta la copia, así que editar la lista no cambia nada de
 * lo que ya se pidió.
 */
export function WarehouseKitsPage() {
  const { t } = useTranslation("warehouse");
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const puede = hasPermission("warehouse.kits_manage");
  const [filtros, setFiltros] = useState<Record<string, string>>({});
  const [editando, setEditando] = useState<WarehouseKit | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const params = {
    q: filtros.q || undefined,
    active: filtros.active === "1" ? true : filtros.active === "0" ? false : undefined,
  };
  const lista = usePaginatedQuery<WarehouseKit>({
    key: warehouseKeys.kits, path: "/warehouse/kits", pageSize: PAGE_SIZE, params,
  });

  const borrar = useMutation({
    mutationFn: deleteKit,
    onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: warehouseKeys.kits }); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  const campos: FilterFieldDef[] = [
    { key: "q", label: t("kits.search"), type: "text", placeholder: t("kits.searchPlaceholder") },
    {
      key: "active", label: t("kits.status"), type: "select",
      options: [{ value: "1", label: t("kits.activePl") }, { value: "0", label: t("kits.inactivePl") }],
    },
  ];

  return (
    <div className="billing-page notices-page fin-page">
      <header className="billing-head">
        <div>
          <h1>{t("kits.title")}</h1>
          <p>{t("kits.lead")}</p>
        </div>
        {puede && editando === null && (
          <div className="acta-actions">
            <button type="button" className="acta-btn is-primary" onClick={() => setEditando("new")}>{t("kits.new")}</button>
          </div>
        )}
      </header>

      {editando !== null && (
        <KitForm
          key={editando === "new" ? "nueva" : editando.id}
          initial={editando === "new" ? null : editando}
          onClose={() => setEditando(null)}
        />
      )}

      {error && <p className="form-error" role="alert">{error}</p>}

      <article className="acta">
        <FilterBar fields={campos} values={filtros} onApply={setFiltros} onClear={() => setFiltros({})} />
        <PaginatedTable list={lista} getRowKey={(k) => k.id}
          emptyMessage={t("kits.empty")}
          expandable={{ render: (k) => <KitLines kit={k} /> }}
          columns={[
            { key: "lista", header: t("kits.kit"), render: (k) => (
              <>
                <strong>{k.name}</strong>
                {k.description && <small>{k.description}</small>}
              </>
            ) },
            { key: "tipo", header: t("kits.jobType"), render: (k) => k.project_type ?? "—" },
            { key: "material", header: t("kits.material"), render: (k, fila) => (
              <ExpandToggle expanded={fila.expanded} onToggle={fila.toggle}>{t("kits.rows", { count: k.items.length })}</ExpandToggle>
            ) },
            { key: "estado", header: t("kits.status"), render: (k) => (k.active ? t("kits.active") : t("kits.inactive")) },
            { key: "acciones", header: "", render: (k) => puede && (
              <RowActions>
                <RowAction onClick={() => setEditando(k)}>{t("kits.edit")}</RowAction>
                <RowAction variant="danger" disabled={borrar.isPending} onClick={() => {
                  void confirmAction({ title: t("kits.deleteTitle", { name: k.name }), message: t("kits.deleteMessage"), confirmLabel: t("kits.delete"), danger: true })
                    .then((ok) => { if (ok) borrar.mutate(k.id); });
                }}>{t("kits.delete")}</RowAction>
              </RowActions>
            ) },
          ]} />
      </article>
    </div>
  );
}

/**
 * Armar la lista: el nombre, para qué tipo de trabajo es y los renglones con su
 * cantidad y su calibre. La cantidad que se escribe aquí es la sugerida; cada
 * trabajo la ajusta después en su propia copia.
 */
function KitForm({ initial, onClose }: { initial: WarehouseKit | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { t } = useTranslation("warehouse");
  const [nombre, setNombre] = useState(initial?.name ?? "");
  const [tipo, setTipo] = useState(initial?.project_type ?? "");
  const [descripcion, setDescripcion] = useState(initial?.description ?? "");
  const [activa, setActiva] = useState(initial?.active ?? true);
  const [renglones, setRenglones] = useState<KitItemInput[]>(
    initial?.items.length
      ? initial.items.map((r) => ({
          item_id: r.item_id, quantity: r.quantity, spec_label: r.spec_label,
          section: r.section, is_required: r.is_required, notes: r.notes,
        }))
      : [{ item_id: "", quantity: "1", spec_label: "", section: "", notes: "" }],
  );
  const [error, setError] = useState<string | null>(null);

  const guardar = useMutation({
    mutationFn: () => {
      const body: KitInput = {
        name: nombre.trim(),
        project_type: tipo.trim() || null,
        description: descripcion.trim() || null,
        active: activa,
        items: renglones.filter((r) => r.item_id).map((r) => ({
          item_id: r.item_id, quantity: r.quantity,
          spec_label: r.spec_label?.trim() || null, section: r.section?.trim() || null,
          is_required: r.is_required !== false, notes: r.notes?.trim() || null,
        })),
      };
      return saveKit(initial?.id ?? null, body);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: warehouseKeys.kits }); onClose(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  function cambiar(i: number, campos: Partial<KitItemInput>) {
    setRenglones((actuales) => actuales.map((r, j) => (j === i ? { ...r, ...campos } : r)));
  }

  const conMaterial = renglones.filter((r) => r.item_id);

  return (
    <form className="acta fin-form fin-box" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <h3 className="acta-section-title">{initial ? t("kits.editTitle", { name: initial.name }) : t("kits.newTitle")}</h3>
      <p className="acta-lead">
        {t("kits.formLead")}
      </p>
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="kit-nombre">{t("kits.name")}</label>
          <input id="kit-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} required maxLength={255}
            placeholder={t("kits.namePlaceholder")} />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="kit-tipo">{t("kits.jobType")}</label>
          <input id="kit-tipo" value={tipo} onChange={(e) => setTipo(e.target.value)} maxLength={100}
            placeholder="hvac_install" />
        </div>
      </div>
      <div className="form-field">
        <label className="form-label" htmlFor="kit-desc">{t("kits.purpose")}</label>
        <input id="kit-desc" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} maxLength={500} />
      </div>

      <DataTable rows={renglones.map((r, i) => ({ ...r, i }))} isLoading={false} getRowKey={(r) => String(r.i)}
        columns={[
          { key: "articulo", header: t("kits.item"), render: (r) => (
            <ItemPicker label={t("kits.itemRow", { n: r.i + 1 })} itemId={r.item_id}
              onChange={(a) => cambiar(r.i, { item_id: a?.id ?? "" })} />
          ) },
          { key: "cantidad", header: t("kits.quantity"), render: (r) => (
            <input aria-label={t("kits.qtyRow", { n: r.i + 1 })} inputMode="decimal" value={r.quantity}
              onChange={(e) => cambiar(r.i, { quantity: e.target.value })} />
          ) },
          { key: "medida", header: t("kits.size"), render: (r) => (
            <input aria-label={t("kits.sizeRow", { n: r.i + 1 })} placeholder={t("kits.sizePlaceholder")}
              value={r.spec_label ?? ""} onChange={(e) => cambiar(r.i, { spec_label: e.target.value })} />
          ) },
          { key: "seccion", header: t("kits.section"), render: (r) => (
            <input aria-label={t("kits.sectionRow", { n: r.i + 1 })} placeholder={t("kits.sectionPlaceholder")}
              value={r.section ?? ""} onChange={(e) => cambiar(r.i, { section: e.target.value })} />
          ) },
          { key: "notas", header: t("kits.notes"), render: (r) => (
            <input aria-label={t("kits.notesRow", { n: r.i + 1 })} value={r.notes ?? ""}
              onChange={(e) => cambiar(r.i, { notes: e.target.value })} />
          ) },
          { key: "acciones", header: "", render: (r) => renglones.length > 1 && (
            <RowActions>
              <RowAction variant="danger" onClick={() => setRenglones((a) => a.filter((_, j) => j !== r.i))}>{t("kits.remove")}</RowAction>
            </RowActions>
          ) },
        ]} />

      <div className="acta-actions">
        <button type="button" className="acta-btn is-quiet"
          onClick={() => setRenglones((a) => [...a, { item_id: "", quantity: "1", spec_label: "", section: "", notes: "" }])}>
          {t("kits.addRow")}
        </button>
        <label className="billing-check">
          <input type="checkbox" checked={activa} onChange={(e) => setActiva(e.target.checked)} /> {t("kits.activeKit")}
        </label>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="acta-actions">
        <button type="submit" className="acta-btn is-primary" disabled={guardar.isPending || !nombre.trim() || conMaterial.length === 0}>
          {guardar.isPending ? t("kits.saving") : t("kits.save")}
        </button>
        <button type="button" className="acta-btn is-quiet" onClick={onClose}>{t("kits.cancel")}</button>
      </div>
    </form>
  );
}

/** Los renglones de una lista, por sección (mismo formato que los de una salida). */
function KitLines({ kit }: { kit: WarehouseKit }) {
  const { t } = useTranslation("warehouse");
  return (
    <div className="release-lines">
      <ul>
        {kit.items.map((r, i) => (
          <Fragment key={r.id}>
            {r.section && r.section !== (i > 0 ? kit.items[i - 1].section : null) && (
              <li className="release-lines-section">{r.section}</li>
            )}
            <li>
              <span className="release-line-text">
                <strong>{r.item_name ?? t("kits.itemFallback")}</strong>{r.spec_label ? ` (${r.spec_label})` : ""}
                <span className="release-qty">
                  {formatNumber(r.quantity, { maximumFractionDigits: 2 })} {r.unit_label ?? ""}
                </span>
                {r.is_required
                  ? <span className="billing-chip is-required">{t("kits.required")}</span>
                  : <span className="billing-chip">{t("kits.optional")}</span>}
              </span>
            </li>
          </Fragment>
        ))}
      </ul>
    </div>
  );
}
