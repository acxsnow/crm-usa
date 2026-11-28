import { useState } from "react";
import { DataTable, RowAction, RowActions } from "@/components/DataTable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatMoney } from "@/lib/format";

import { useAuth } from "@/features/auth/AuthContext";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import {
  approveBudget,
  applyKitToBudget,
  deleteBudget,
  getBudgetVsActual,
  getProjectBudget,
  listKitsPage,
  saveBudget,
  warehouseCatalogs,
  warehouseKeys,
  type BudgetLineInput,
  type BudgetVsActual,
  type ProjectBudget,
  type WarehouseItem,
} from "./api";
import { ItemPicker } from "./ItemPicker";
import { confirmAction } from "@/components/ui/ConfirmDialog";


function dinero(valor: string | null | undefined): string {
  if (valor === null || valor === undefined) return "—";
  return formatMoney(valor);
}

function porcentaje(valor: number | null): string {
  return valor === null ? "—" : `${valor.toFixed(1)}%`;
}

// Estado del presupuesto: `warehouse:budget.status.*`.
const ESTADOS = ["borrador", "aprobado", "reemplazado"] as const;

const RENGLON_VACIO: BudgetLineInput = { category: "materials", item_id: "", quantity: "1", unit: "", unit_cost: "", description: "" };

/**
 * El presupuesto de la obra y su comparación contra el costo real (punto 3 del
 * cuestionario del 19 de octubre).
 *
 * «Le gustaría que en cada proyecto se pueda hacer un presupuesto o un estimado
 * y comparar con los gastos reales». El estimado se arma aquí; el real sale de
 * las salidas de bodega valoradas, los gastos aprobados y las compras cargadas
 * directo a la obra, así que solo se muestra.
 */
export function ProjectBudgetPanel({ projectId, embedded = false }: { projectId: string; embedded?: boolean }) {
  const { t } = useTranslation("warehouse");
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const puedeArmar = hasPermission("budgets.manage");
  const puedeAprobar = hasPermission("budgets.approve");
  const [editando, setEditando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: cat } = useQuery({ queryKey: warehouseKeys.catalogs, queryFn: warehouseCatalogs, staleTime: Infinity });
  const { data: presupuesto, isLoading } = useQuery({
    queryKey: warehouseKeys.projectBudget(projectId),
    queryFn: () => getProjectBudget(projectId),
  });
  const { data: comparacion } = useQuery({
    queryKey: warehouseKeys.budgetVsActual(projectId),
    queryFn: () => getBudgetVsActual(projectId),
  });

  function refrescar() {
    qc.invalidateQueries({ queryKey: warehouseKeys.projectBudget(projectId) });
    qc.invalidateQueries({ queryKey: warehouseKeys.budgetVsActual(projectId) });
    qc.invalidateQueries({ queryKey: warehouseKeys.budgets });
    qc.invalidateQueries({ queryKey: warehouseKeys.purchasing });
    qc.invalidateQueries({ queryKey: warehouseKeys.jobCosting(projectId) });
  }

  const aprobar = useMutation({
    mutationFn: (id: string) => approveBudget(id),
    onSuccess: () => { setError(null); refrescar(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const borrar = useMutation({
    mutationFn: (id: string) => deleteBudget(id),
    onSuccess: () => { setError(null); setEditando(false); refrescar(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  const esBorrador = presupuesto?.status === "borrador";
  const etiqueta = presupuesto
    ? ((ESTADOS as readonly string[]).includes(presupuesto.status) ? t(`budget.status.${presupuesto.status as (typeof ESTADOS)[number]}`) : presupuesto.status)
    : t("budget.none");

  return (
    <section className={embedded ? "jobcost-detail" : "annex-section"} aria-labelledby="anexo-presupuesto">
      <div className="annex-section-head">
        <h3 id="anexo-presupuesto">{embedded ? t("budget.detailTitle") : t("budget.title")}</h3>
        <span className="annex-count">{etiqueta}</span>
      </div>
      {!embedded && (
        <p className="acta-lead">
          {t("budget.lead")}
        </p>
      )}

      {error && <p className="form-error" role="alert">{error}</p>}

      {isLoading ? (
        <p className="acta-empty">{t("budget.loading")}</p>
      ) : editando || (esBorrador && puedeArmar) ? (
        <BudgetForm
          key={presupuesto?.id ?? "nuevo"}
          projectId={projectId}
          initial={presupuesto ?? null}
          catalogs={cat}
          onClose={() => setEditando(false)}
          onSaved={refrescar}
        />
      ) : !presupuesto ? (
        <>
          <p className="acta-empty">{t("budget.noBudget")}</p>
          {puedeArmar && (
            <div className="acta-actions">
              <button type="button" className="acta-btn is-primary" onClick={() => setEditando(true)}>{t("budget.build")}</button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="acta-actions">
            {esBorrador && puedeArmar && (
              <button type="button" className="acta-btn" onClick={() => setEditando(true)}>{t("budget.editDraft")}</button>
            )}
            {esBorrador && puedeAprobar && (
              <button type="button" className="acta-btn is-primary" disabled={aprobar.isPending}
                onClick={() => aprobar.mutate(presupuesto.id)}>
                {aprobar.isPending ? t("budget.approving") : t("budget.approve")}
              </button>
            )}
            {esBorrador && puedeArmar && (
              <button type="button" className="acta-btn is-quiet" disabled={borrar.isPending}
                onClick={async () => { if (await confirmAction({ title: t("budget.deleteTitle"), confirmLabel: t("budget.delete"), danger: true })) borrar.mutate(presupuesto.id); }}>
                {t("budget.delete")}
              </button>
            )}
          </div>

          <DataTable rows={presupuesto.lines} isLoading={false} getRowKey={(r) => r.id}
            columns={[
              { key: "categoria", header: t("budget.category"), render: (r) => cat?.budget_categories?.[r.category] ?? r.category },
              { key: "descripcion", header: t("budget.description"), render: (r) => <>{r.item_name ?? r.description}{r.notes ? <small>{r.notes}</small> : null}</> },
              { key: "cantidad", header: t("budget.quantity"), render: (r) => `${r.quantity} ${r.unit_label ?? ""}` },
              { key: "unitario", header: t("budget.unitCost"), className: "mono", render: (r) => dinero(r.unit_cost) },
              { key: "monto", header: t("budget.amount"), className: "mono", render: (r) => dinero(r.amount) },
            ]}
            footer={[t("budget.totalEstimated"), null, null, null, dinero(presupuesto.total)]} />
          {presupuesto.expected_revenue && (
            <p className="acta-lead">{t("budget.expected", { price: dinero(presupuesto.expected_revenue), profit: dinero(presupuesto.expected_profit) })}</p>
          )}
        </>
      )}

      {!embedded && presupuesto && comparacion && <ComparisonTable comparacion={comparacion} />}
    </section>
  );
}

/** Estimado contra real, por categoría. Se muestra siempre que haya presupuesto. */
function ComparisonTable({ comparacion }: { comparacion: BudgetVsActual }) {
  const { t } = useTranslation("warehouse");
  return (
    <>
      <h4 className="acta-section-title">{t("budget.vsTitle")}</h4>
      <DataTable rows={comparacion.rows} isLoading={false} getRowKey={(f) => f.category}
        columns={[
          { key: "categoria", header: t("budget.category"), render: (f) => f.label },
          { key: "estimado", header: t("budget.estimated"), className: "mono", render: (f) => dinero(f.estimated) },
          { key: "real", header: t("budget.actual"), className: "mono", render: (f) => dinero(f.actual) },
          { key: "desviacion", header: t("budget.deviation"), className: "mono", render: (f) => (
            <span className={Number(f.deviation) > 0 ? "is-negative" : undefined}>{dinero(f.deviation)}</span>
          ) },
          { key: "pct", header: "%", render: (f) => porcentaje(f.deviation_pct) },
        ]}
        footer={[t("budget.total"), dinero(comparacion.totals.estimated), dinero(comparacion.totals.actual),
          dinero(comparacion.totals.deviation), porcentaje(comparacion.totals.deviation_pct)]} />
      <p className="acta-lead">
        {t("budget.vsLead")}
      </p>
    </>
  );
}

/**
 * Armar o editar el borrador: los renglones con categoría, cantidad y costo, y
 * el atajo para cargar de golpe una lista predefinida por tipo de trabajo.
 */
function BudgetForm({ projectId, initial, catalogs, onClose, onSaved }: {
  projectId: string;
  initial: ProjectBudget | null;
  catalogs: { budget_categories?: Record<string, string>; units?: Record<string, string> } | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const qc = useQueryClient();
  const { t } = useTranslation("warehouse");
  const [notas, setNotas] = useState(initial?.notes ?? "");
  const [precio, setPrecio] = useState(initial?.expected_revenue ?? "");
  const [kitId, setKitId] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renglones, setRenglones] = useState<BudgetLineInput[]>(
    initial?.lines.length
      ? initial.lines.map((r) => ({
          category: r.category, item_id: r.item_id ?? "", description: r.description,
          quantity: r.quantity, unit: r.unit ?? "", unit_cost: r.unit_cost, notes: r.notes ?? "",
        }))
      : [{ ...RENGLON_VACIO }],
  );

  const { data: listas } = useQuery({
    queryKey: [...warehouseKeys.kits, "para-presupuesto"],
    queryFn: () => listKitsPage(1, 100, { active: true }).then((p) => p.items),
  });

  const categorias = catalogs?.budget_categories ?? {};
  const unidades = catalogs?.units ?? {};

  const guardar = useMutation({
    mutationFn: () => saveBudget(initial?.id ?? null, {
      project_id: projectId,
      notes: notas.trim() || null,
      expected_revenue: precio.trim() || null,
      lines: renglones.map((r) => ({
        category: r.category, item_id: r.item_id || null, description: r.description?.trim() || null,
        quantity: r.quantity, unit: r.unit || null, unit_cost: r.unit_cost || null, notes: r.notes?.trim() || null,
      })),
    }),
    onSuccess: () => { onSaved(); onClose(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  /** Cargar desde una lista: primero el borrador (si aún no existe) y luego la copia. */
  const cargarLista = useMutation({
    mutationFn: async () => {
      let id = initial?.id ?? null;
      if (!id) {
        const creado = await saveBudget(null, {
          project_id: projectId, notes: notas.trim() || null, expected_revenue: precio.trim() || null,
          lines: renglones.map((r) => ({ ...r, item_id: r.item_id || null, unit: r.unit || null, unit_cost: r.unit_cost || null })),
        });
        id = creado.id;
      }
      return applyKitToBudget(id, kitId);
    },
    onSuccess: (resultado) => {
      setError(null);
      setAviso(t("budget.kitLoaded", { kit: resultado.kit_name, added: resultado.agregadas, skipped: resultado.omitidas }));
      setRenglones(resultado.lines.map((r) => ({
        category: r.category, item_id: r.item_id ?? "", description: r.description,
        quantity: r.quantity, unit: r.unit ?? "", unit_cost: r.unit_cost, notes: r.notes ?? "",
      })));
      qc.invalidateQueries({ queryKey: warehouseKeys.projectBudget(projectId) });
      onSaved();
      // El borrador ya existe: se sigue editando sobre sus renglones.
    },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  function cambiar(i: number, campos: Partial<BudgetLineInput>) {
    setRenglones((actuales) => actuales.map((r, j) => (j === i ? { ...r, ...campos } : r)));
  }

  /** Al elegir un artículo se traen su nombre y su costo del catálogo. */
  function elegirArticulo(i: number, articulo: WarehouseItem | null) {
    cambiar(i, {
      item_id: articulo?.id ?? "",
      description: articulo ? articulo.name : "",
      unit: articulo ? articulo.unit : "",
      unit_cost: articulo ? articulo.unit_cost : "",
    });
  }

  const total = renglones.reduce(
    (suma, r) => suma + Number(r.quantity || 0) * Number(r.unit_cost || 0), 0);

  return (
    <div className="fin-form fin-box">
      <h3 className="acta-section-title">{initial ? t("budget.editTitle") : t("budget.buildTitle")}</h3>
      <p className="acta-lead">
        {t("budget.formLead")}
      </p>

      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="pres-lista">{t("budget.loadKit")}</label>
          <select id="pres-lista" value={kitId} onChange={(e) => setKitId(e.target.value)}>
            <option value="">{t("budget.pickKit")}</option>
            {(listas ?? []).map((k) => (
              <option key={k.id} value={k.id}>{k.name}{k.project_type ? ` · ${k.project_type}` : ""}</option>
            ))}
          </select>
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="pres-notas">{t("budget.notes")}</label>
          <input id="pres-notas" value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={2000} />
        </div>
      </div>
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="pres-precio">{t("budget.expectedPrice")}</label>
          <input id="pres-precio" inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value)}
            placeholder={t("budget.pricePlaceholder")} />
        </div>
      </div>

      {aviso && <p className="acta-lead" role="status">{aviso}</p>}

      <DataTable rows={renglones.map((r, i) => ({ ...r, i }))} isLoading={false} getRowKey={(r) => String(r.i)}
        columns={[
          { key: "categoria", header: t("budget.category"), render: (r) => (
            <select aria-label={t("budget.categoryRow", { n: r.i + 1 })} value={r.category}
              onChange={(e) => cambiar(r.i, { category: e.target.value })}>
              {Object.entries(categorias).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          ) },
          { key: "articulo", header: t("budget.item"), render: (r) => (
            <ItemPicker label={t("budget.itemRow", { n: r.i + 1 })} itemId={r.item_id ?? ""}
              clearLabel={t("budget.clearRow", { n: r.i + 1 })} onChange={(a) => elegirArticulo(r.i, a)} />
          ) },
          { key: "descripcion", header: t("budget.description"), render: (r) => (
            <input aria-label={t("budget.descRow", { n: r.i + 1 })} value={r.description ?? ""}
              onChange={(e) => cambiar(r.i, { description: e.target.value })} maxLength={255} placeholder={t("budget.descPlaceholder")} />
          ) },
          { key: "cantidad", header: t("budget.quantity"), render: (r) => (
            <input aria-label={t("budget.qtyRow", { n: r.i + 1 })} inputMode="decimal" value={r.quantity}
              onChange={(e) => cambiar(r.i, { quantity: e.target.value })} />
          ) },
          { key: "unidad", header: t("budget.unit"), render: (r) => (
            <select aria-label={t("budget.unitRow", { n: r.i + 1 })} value={r.unit ?? ""} onChange={(e) => cambiar(r.i, { unit: e.target.value })}>
              <option value="">—</option>
              {Object.entries(unidades).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          ) },
          { key: "unitario", header: t("budget.unitCost"), render: (r) => (
            <input aria-label={t("budget.costRow", { n: r.i + 1 })} inputMode="decimal" value={r.unit_cost ?? ""}
              onChange={(e) => cambiar(r.i, { unit_cost: e.target.value })} />
          ) },
          { key: "monto", header: t("budget.amount"), className: "mono", render: (r) => dinero(String((Number(r.quantity || 0) * Number(r.unit_cost || 0)).toFixed(2))) },
          { key: "acciones", header: "", render: (r) => renglones.length > 1 && (
            <RowActions><RowAction variant="danger" onClick={() => setRenglones((a) => a.filter((_, j) => j !== r.i))}>{t("budget.remove")}</RowAction></RowActions>
          ) },
        ]}
        footer={[t("budget.totalEstimated"), null, null, null, null, null, dinero(total.toFixed(2)), null]} />

      <div className="acta-actions">
        <button type="button" className="acta-btn is-quiet"
          onClick={() => setRenglones((a) => [...a, { ...RENGLON_VACIO }])}>{t("budget.addRow")}</button>
        <button type="button" className="acta-btn" disabled={!kitId || cargarLista.isPending}
          onClick={() => cargarLista.mutate()}>
          {cargarLista.isPending ? t("budget.loadingKit") : t("budget.loadKitBtn")}
        </button>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="acta-actions">
        <button type="button" className="acta-btn is-primary" disabled={guardar.isPending || renglones.length === 0}
          onClick={() => guardar.mutate()}>
          {guardar.isPending ? t("budget.saving") : t("budget.saveDraft")}
        </button>
        <button type="button" className="acta-btn is-quiet" onClick={onClose}>{t("budget.close")}</button>
      </div>
    </div>
  );
}
