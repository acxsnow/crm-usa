import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatMoney as money } from "@/lib/format";

import "../billing/billing.css";
import "../programs/programs.css";
import "../notifications/notifications.css";
import "../finance/finance.css";
import { PaginatedTable, RowAction, RowActions } from "@/components/DataTable";
import { FilterBar, type FilterFieldDef } from "@/components/FilterBar";
import { useAuth } from "@/features/auth/AuthContext";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { toast } from "@/lib/toast";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import { useSearchTextFromUrl } from "@/lib/useSearchTextFromUrl";
import {
  createCategory,
  findInactiveItem,
  listCategories,
  saveItem,
  setItemActive,
  updateCategory,
  warehouseCatalogs,
  warehouseKeys,
  type WarehouseCatalogs,
  type WarehouseCategory,
  type WarehouseItem,
} from "./api";

const PAGE_SIZE = 25;

/**
 * Catálogo de la bodega: los materiales con su referencia, categoría, unidad,
 * costo y precio de venta. Es el dato que después usan las listas
 * predefinidas, el presupuesto y el price book para cotizar rápido.
 */
export function WarehouseItemsPage() {
  const { t } = useTranslation("warehouse");
  const { hasPermission } = useAuth();
  const puede = hasPermission("warehouse.manage");
  const { data: cat } = useQuery({ queryKey: warehouseKeys.catalogs, queryFn: warehouseCatalogs, staleTime: Infinity });
  const [filtros, setFiltros] = useState<Record<string, string>>({});
  useSearchTextFromUrl((q) => setFiltros((f) => ({ ...f, q })));
  const [editando, setEditando] = useState<WarehouseItem | "new" | null>(null);
  const [categorias, setCategorias] = useState(false);
  const qc = useQueryClient();
  const [errorFila, setErrorFila] = useState<string | null>(null);
  // Inactivar en vez de borrar (30 nov 2026): el historial de obras, compras y
  // contabilidad sigue usando el artículo. Con existencias el servidor no deja.
  const cambiarEstado = useMutation({
    meta: { silent: true },
    mutationFn: (i: WarehouseItem) => setItemActive(i.id, !i.active),
    onSuccess: (i) => {
      setErrorFila(null);
      toast(i.active ? t("items.activatedToast", { name: i.name }) : t("items.deactivatedToast", { name: i.name }));
      [warehouseKeys.items, warehouseKeys.stock, warehouseKeys.summary].forEach((key) =>
        qc.invalidateQueries({ queryKey: key }));
    },
    // También como aviso flotante: en el celular la fila puede estar lejos del mensaje de arriba.
    onError: (e) => { const m = apiErrorMessage(e); setErrorFila(m); toast(m); },
  });

  const params = {
    q: filtros.q || undefined,
    category: filtros.category || undefined,
    active: filtros.active === "1" ? true : filtros.active === "0" ? false : undefined,
  };
  const lista = usePaginatedQuery<WarehouseItem>({
    key: warehouseKeys.items, path: "/warehouse/items", pageSize: PAGE_SIZE, params,
  });

  const campos: FilterFieldDef[] = [
    { key: "q", label: t("items.search"), type: "text", placeholder: t("items.searchPlaceholder") },
    {
      key: "category", label: t("items.category"), type: "select",
      options: Object.entries(cat?.categories ?? {}).map(([value, label]) => ({ value, label })),
    },
    {
      key: "active", label: t("items.status"), type: "select",
      options: [{ value: "1", label: t("items.activePl") }, { value: "0", label: t("items.inactivePl") }],
    },
  ];

  return (
    <div className="billing-page notices-page fin-page">
      <header className="billing-head">
        <div>
          <h1>{t("items.title")}</h1>
          <p>{t("items.lead")}</p>
        </div>
        {puede && editando === null && (
          <div className="acta-actions">
            <button type="button" className="acta-btn" aria-expanded={categorias}
              onClick={() => setCategorias((v) => !v)}>{categorias ? t("items.closeCategories") : t("items.categories")}</button>
            <button type="button" className="acta-btn is-primary" onClick={() => setEditando("new")}>{t("items.new")}</button>
          </div>
        )}
      </header>

      {puede && categorias && <CategoriesPanel />}

      {editando !== null && cat && (
        <ItemForm
          initial={editando === "new" ? null : editando}
          catalogs={cat}
          onClose={() => setEditando(null)}
        />
      )}

      <article className="acta">
        {errorFila && <p className="form-error" role="alert">{errorFila}</p>}
        <FilterBar fields={campos} values={filtros} onApply={setFiltros} onClear={() => setFiltros({})} />
        <PaginatedTable list={lista} getRowKey={(i) => i.id} emptyMessage={t("items.empty")}
          rowClassName={(i) => (i.active ? undefined : "fin-inactive")}
          columns={[
            { key: "articulo", header: t("items.item"), render: (i) => (
              <>
                <strong>{i.name}</strong>
                <small>{[i.sku ? t("items.ref", { sku: i.sku }) : null, i.manufacturer_part ? t("items.mfg", { part: i.manufacturer_part }) : null,
                  i.brand, i.supplier_name].filter(Boolean).join(" · ") || "—"}</small>
                {i.has_serial && <small>{t("items.serialized")}</small>}
              </>
            ) },
            { key: "categoria", header: t("items.category"), render: (i) => i.category_label },
            { key: "unidad", header: t("items.unit"), render: (i) => i.unit_label },
            { key: "costo", header: t("items.cost"), className: "mono", render: (i) => money(i.unit_cost) },
            { key: "venta", header: t("items.sale"), className: "mono", render: (i) => (i.sale_price ? money(i.sale_price) : "—") },
            { key: "margen", header: t("items.margin"), className: "mono", render: (i) => (i.margin_pct == null ? "—" : `${i.margin_pct.toFixed(1)}%`) },
            { key: "minimo", header: t("items.minimum"), className: "mono", render: (i) => i.min_quantity ?? "—" },
            { key: "existencia", header: t("items.stock"), className: "mono", render: (i) => (
              <>{i.total_quantity}{i.below_minimum && <span className="billing-chip is-rejected">{t("items.belowMin")}</span>}</>
            ) },
            { key: "acciones", header: "", render: (i) => puede && (
              <RowActions>
                <RowAction onClick={() => setEditando(i)}>{t("items.edit")}</RowAction>
                <RowAction variant={i.active ? "danger" : "link"} disabled={cambiarEstado.isPending}
                  onClick={() => cambiarEstado.mutate(i)}>
                  {i.active ? t("items.deactivateItem") : t("items.activateItem")}
                </RowAction>
              </RowActions>
            ) },
          ]} />
      </article>
    </div>
  );
}

function ItemForm({ initial, catalogs, onClose }: {
  initial: WarehouseItem | null;
  catalogs: WarehouseCatalogs;
  onClose: () => void;
}) {
  const { t } = useTranslation("warehouse");
  const qc = useQueryClient();
  const [item, setItem] = useState<Partial<WarehouseItem>>(initial ?? {
    name: "", sku: "", brand: "", manufacturer_part: "", category: "other", unit: "unit", unit_cost: "0",
    sale_price: "", supplier_name: "", has_serial: false, min_quantity: "", notes: "", active: true,
  });
  const [error, setError] = useState<string | null>(null);
  // Al crear: si ya existe uno inactivo con ese código o nombre, se ofrece
  // activarlo en vez de duplicarlo. `revisado` = ya se preguntó y eligieron crear.
  const [inactivo, setInactivo] = useState<WarehouseItem | null>(null);
  const [revisado, setRevisado] = useState(false);
  const refrescar = () => [warehouseKeys.items, warehouseKeys.stock, warehouseKeys.summary].forEach((key) =>
    qc.invalidateQueries({ queryKey: key }));
  const activar = useMutation({
    meta: { silent: true },
    mutationFn: (id: string) => setItemActive(id, true),
    onSuccess: (i) => { toast(t("items.activatedToast", { name: i.name })); refrescar(); onClose(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  // Las categorías que se pueden elegir, más la que el artículo ya tiene aunque
  // esté desactivada: editarlo no lo obliga a cambiar de categoría.
  const opcionesCategoria = { ...catalogs.categories };
  if (initial && !(initial.category in opcionesCategoria)) {
    opcionesCategoria[initial.category] = t("items.inactiveCat", { label: initial.category_label });
  }
  const guardar = useMutation({
    // El aviso verde solo cuando de verdad se guardó (no al encontrar un inactivo).
    meta: { silent: true },
    mutationFn: async () => {
      if (!initial && !revisado) {
        const existente = await findInactiveItem(item.sku, item.name);
        if (existente) return { inactivo: existente };
      }
      return { guardado: await guardarArticulo() };
    },
    onSuccess: (r) => {
      if ("inactivo" in r && r.inactivo) { setError(null); setInactivo(r.inactivo); return; }
      toast(t("toast.saved", { ns: "common" }));
      setError(null);
      refrescar();
      onClose();
    },
    onError: async (e) => {
      // Por si el aviso no alcanzó a salir: el servidor tampoco duplica el código.
      if ((e as { response?: { data?: { code?: string } } }).response?.data?.code === "inactive_item_exists") {
        const existente = await findInactiveItem(item.sku, null).catch(() => null);
        if (existente) { setError(null); setInactivo(existente); return; }
      }
      setError(apiErrorMessage(e));
    },
  });
  const guardarArticulo = () => saveItem(initial?.id ?? null, {
      name: item.name ?? "",
      sku: item.sku || null,
      brand: item.brand || null,
      manufacturer_part: item.manufacturer_part || null,
      category: item.category || "other",
      unit: item.unit || "unit",
      unit_cost: item.unit_cost || "0",
      sale_price: item.sale_price || null,
      supplier_name: item.supplier_name || null,
      has_serial: !!item.has_serial,
      min_quantity: item.min_quantity || null,
      notes: item.notes || null,
      active: item.active ?? true,
    });
  const mismoCodigo = !!inactivo?.sku && inactivo.sku === (item.sku ?? "").trim();
  return (
    <form className="acta fin-form fin-box" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <h3 className="acta-section-title">{initial ? t("items.editTitle", { name: initial.name }) : t("items.newTitle")}</h3>
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="it-name">{t("items.name")}</label>
          <input id="it-name" value={item.name ?? ""} onChange={(e) => setItem({ ...item, name: e.target.value })} required />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="it-sku">{t("items.sku")}</label>
          <input id="it-sku" value={item.sku ?? ""} placeholder={t("items.skuPlaceholder")} maxLength={80}
            onChange={(e) => setItem({ ...item, sku: e.target.value })} />
        </div>
      </div>
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="it-mfg">{t("items.mfgNumber")}</label>
          <input id="it-mfg" value={item.manufacturer_part ?? ""} placeholder={t("items.mfgPlaceholder")} maxLength={80}
            onChange={(e) => setItem({ ...item, manufacturer_part: e.target.value })} />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="it-brand">{t("items.brand")}</label>
          <input id="it-brand" value={item.brand ?? ""} placeholder={t("items.brandPlaceholder")} maxLength={120}
            onChange={(e) => setItem({ ...item, brand: e.target.value })} />
        </div>
      </div>
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="it-cat">{t("items.category")}</label>
          <select id="it-cat" value={item.category ?? "other"} onChange={(e) => setItem({ ...item, category: e.target.value })}>
            {Object.entries(opcionesCategoria).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="it-unit">{t("items.unit")}</label>
          <select id="it-unit" value={item.unit ?? "unit"} onChange={(e) => setItem({ ...item, unit: e.target.value })}>
            {Object.entries(catalogs.units).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
      </div>
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="it-cost">{t("items.unitCost")}</label>
          <input id="it-cost" inputMode="decimal" value={item.unit_cost ?? "0"} onChange={(e) => setItem({ ...item, unit_cost: e.target.value })} />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="it-sale">{t("items.salePrice")}</label>
          <input id="it-sale" inputMode="decimal" placeholder={t("items.salePlaceholder")} value={item.sale_price ?? ""}
            onChange={(e) => setItem({ ...item, sale_price: e.target.value })} />
        </div>
      </div>
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="it-min">{t("items.minQty")}</label>
          <input id="it-min" inputMode="decimal" placeholder={t("items.minPlaceholder")} value={item.min_quantity ?? ""} onChange={(e) => setItem({ ...item, min_quantity: e.target.value })} />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="it-margin">{t("items.estMargin")}</label>
          <input id="it-margin" value={marginLabel(item.unit_cost, item.sale_price)} readOnly />
        </div>
      </div>
      <div className="form-field">
        <label className="form-label" htmlFor="it-sup">{t("items.supplier")}</label>
        <input id="it-sup" value={item.supplier_name ?? ""} onChange={(e) => setItem({ ...item, supplier_name: e.target.value })} />
      </div>
      <div className="form-field">
        <label className="form-label" htmlFor="it-notes">{t("items.notes")}</label>
        <textarea id="it-notes" rows={2} value={item.notes ?? ""} onChange={(e) => setItem({ ...item, notes: e.target.value })} />
      </div>
      <label className="billing-check">
        <input type="checkbox" checked={!!item.has_serial} onChange={(e) => setItem({ ...item, has_serial: e.target.checked })} />
        {t("items.hasSerial")}
      </label>
      <label className="billing-check">
        <input type="checkbox" checked={item.active ?? true} onChange={(e) => setItem({ ...item, active: e.target.checked })} />
        {t("items.activeCheck")}
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      {inactivo && (
        <div className="acta-lead is-warning" role="alertdialog" aria-labelledby="it-inactivo">
          <p id="it-inactivo">
            <strong>{t("items.inactiveFoundTitle")}</strong>{" "}
            {t("items.inactiveFoundBody", { name: inactivo.name, sku: inactivo.sku || t("items.noSku") })}
          </p>
          <div className="acta-actions">
            <button type="button" className="acta-btn is-primary" disabled={activar.isPending}
              onClick={() => activar.mutate(inactivo.id)}>
              {activar.isPending ? t("items.saving") : t("items.activateIt")}
            </button>
            {!mismoCodigo && (
              <button type="button" className="acta-btn"
                onClick={() => { setInactivo(null); setRevisado(true); }}>{t("items.createAnyway")}</button>
            )}
            <button type="button" className="acta-btn is-quiet" onClick={onClose}>{t("items.cancel")}</button>
          </div>
        </div>
      )}
      <div className="acta-actions">
        <button type="submit" className="acta-btn is-primary" disabled={guardar.isPending || !!inactivo || !item.name?.trim()}>
          {guardar.isPending ? t("items.saving") : t("items.save")}
        </button>
        <button type="button" className="acta-btn is-quiet" onClick={onClose}>{t("items.cancel")}</button>
      </div>
    </form>
  );
}

function marginLabel(cost?: string | null, sale?: string | null): string {
  const costo = Number(cost || 0);
  const venta = Number(sale || 0);
  if (!Number.isFinite(venta) || venta <= 0) return "—";
  const margen = ((venta - costo) / venta) * 100;
  return `${margen.toFixed(1)}%`;
}

/**
 * Las categorías del catálogo (plan bodega-cierre, fase 3): se agregan, se
 * renombran y se desactivan. No se borran, porque los artículos guardan su
 * categoría; desactivarla solo la saca de las opciones para artículos nuevos.
 */
function CategoriesPanel() {
  const { t } = useTranslation("warehouse");
  const qc = useQueryClient();
  const { data: categorias, isLoading } = useQuery({ queryKey: warehouseKeys.categories, queryFn: listCategories });
  const [nueva, setNueva] = useState("");
  const [renombrando, setRenombrando] = useState<{ id: string; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  function refrescar() {
    setError(null);
    [warehouseKeys.categories, warehouseKeys.catalogs, warehouseKeys.items, warehouseKeys.stock].forEach((key) =>
      qc.invalidateQueries({ queryKey: key }));
  }
  const crear = useMutation({
    mutationFn: () => createCategory(nueva.trim()),
    onSuccess: () => { setNueva(""); refrescar(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const cambiar = useMutation({
    mutationFn: ({ id, data }: { id: string; data: { label?: string; active?: boolean } }) => updateCategory(id, data),
    onSuccess: () => { setRenombrando(null); refrescar(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  return (
    <article className="acta fin-form fin-box">
      <h3 className="acta-section-title">{t("items.catTitle")}</h3>
      <p className="acta-lead">
        {t("items.catLead")}
      </p>
      <form className="fin-row" onSubmit={(e) => { e.preventDefault(); if (nueva.trim()) crear.mutate(); }}>
        <div className="form-field">
          <label className="form-label" htmlFor="cat-nueva">{t("items.newCat")}</label>
          <input id="cat-nueva" value={nueva} maxLength={80} placeholder={t("items.newCatPlaceholder")}
            onChange={(e) => setNueva(e.target.value)} />
        </div>
        <div className="acta-actions">
          <button type="submit" className="acta-btn is-primary" disabled={!nueva.trim() || crear.isPending}>
            {crear.isPending ? t("items.adding") : t("items.add")}
          </button>
        </div>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
      {isLoading ? <p className="acta-empty">{t("items.loading")}</p> : (
        <ul className="category-list">
            {(categorias ?? []).map((c: WarehouseCategory) => (
              <li key={c.id} className={c.active ? "" : "is-inactive"}>
                <div className="category-main">
                  {renombrando?.id === c.id ? (
                    <form className="category-rename" onSubmit={(e) => {
                      e.preventDefault();
                      if (renombrando.label.trim()) cambiar.mutate({ id: c.id, data: { label: renombrando.label.trim() } });
                    }}>
                      <input aria-label={t("items.newNameOf", { label: c.label })} value={renombrando.label} maxLength={80} autoFocus
                        onChange={(e) => setRenombrando({ id: c.id, label: e.target.value })} />
                      <button type="submit" className="acta-btn is-primary" disabled={cambiar.isPending}>{t("items.save")}</button>
                      <button type="button" className="acta-btn is-quiet" onClick={() => setRenombrando(null)}>{t("items.cancel")}</button>
                    </form>
                  ) : (
                    <>
                      <strong>{c.label}</strong>
                      <small>{t("items.itemCount", { count: c.item_count })} · {c.active ? t("items.catActive") : t("items.catInactive")}</small>
                    </>
                  )}
                </div>
                <div className="category-actions">
                  {renombrando?.id !== c.id && (
                    <>
                      <button type="button" className="acta-link" onClick={() => setRenombrando({ id: c.id, label: c.label })}>
                        {t("items.rename")}
                      </button>
                      {c.code !== "other" && (
                        <button type="button" className="acta-link" disabled={cambiar.isPending}
                          onClick={() => cambiar.mutate({ id: c.id, data: { active: !c.active } })}>
                          {c.active ? t("items.deactivate") : t("items.activate")}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </li>
            ))}
        </ul>
      )}
    </article>
  );
}
