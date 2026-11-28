import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatMoney } from "@/lib/format";

import { PaginationControls } from "@/components/PaginationControls";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import "../billing/billing.css";
import "../programs/programs.css";
import "../notifications/notifications.css";
import "../finance/finance.css";
import {
  deleteCostTemplate,
  saveCostTemplate,
  warehouseKeys,
  type CostTemplate,
  type CostTemplateInput,
  type CostTemplateLine,
} from "./api";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import i18n from "@/i18n";

// Conceptos y a qué aplica: `warehouse:templates.categories.*` y `warehouse:templates.appliesTo.*`.
const CATEGORIAS = ["target_profit", "sales_rep", "permit", "materials", "equipment", "consumables", "labor",
  "contractor", "services", "other"] as const;
const categoria = (c: string) => ((CATEGORIAS as readonly string[]).includes(c)
  ? i18n.t(`warehouse:templates.categories.${c as (typeof CATEGORIAS)[number]}`) : c);
const APLICA = ["both", "rebate", "particular"] as const;
const LINEA_VACIA: CostTemplateLine = { category: "materials", description: "", mode: "percent", value: "" };

/**
 * Plantillas de costo (spec 2026-10-22): cómo se reparte el precio de un tipo de
 * trabajo. Por porcentaje («Trabajo particular ideal»: 40 / 10 / 30 / 20) o por
 * monto fijo (los pedestales de rebate con sus cifras reales). Arman el
 * estimado de cada trabajo; después se ajusta a mano.
 */
export function CostTemplatesPage() {
  const { t } = useTranslation("warehouse");
  const [editando, setEditando] = useState<CostTemplate | "nueva" | null>(null);
  const lista = usePaginatedQuery<CostTemplate>({
    key: warehouseKeys.costTemplates,
    path: "/warehouse/cost-templates",
    pageSize: 20,
  });

  return (
    <div className="billing-page notices-page fin-page">
      <header className="billing-head">
        <div>
          <h1>{t("templates.title")}</h1>
          <p>
            {t("templates.lead")}
          </p>
        </div>
        {!editando && (
          <button type="button" className="acta-btn is-primary" onClick={() => setEditando("nueva")}>{t("templates.new")}</button>
        )}
      </header>

      {editando && (
        <TemplateForm key={editando === "nueva" ? "nueva" : editando.id}
          initial={editando === "nueva" ? null : editando} onClose={() => setEditando(null)} />
      )}

      <article className="acta">
        {lista.isLoading ? <p className="acta-empty">{t("templates.loading")}</p> : (
          <ul className="fin-cards">
            {lista.items.map((tpl) => (
              <li key={tpl.id} className={tpl.active ? undefined : "fin-inactive"}>
                <div className="fin-card-head">
                  <strong>{tpl.name}</strong>
                  <button type="button" className="acta-btn" onClick={() => setEditando(tpl)}>{t("templates.edit")}</button>
                </div>
                <small>{t(`templates.appliesTo.${tpl.applies_to}`)}{tpl.job_type ? ` · ${tpl.job_type}` : ""}{tpl.active ? "" : t("templates.inactive")}</small>
                <small>
                  {tpl.lines.map((l) => `${categoria(l.category)} ${l.mode === "percent" ? `${Number(l.value)}%` : formatMoney(l.value, { decimals: 0 })}`).join(" · ")}
                </small>
              </li>
            ))}
          </ul>
        )}
        <PaginationControls {...lista.controls} />
      </article>
    </div>
  );
}

function TemplateForm({ initial, onClose }: { initial: CostTemplate | null; onClose: () => void }) {
  const { t } = useTranslation("warehouse");
  const qc = useQueryClient();
  const [datos, setDatos] = useState<CostTemplateInput>({
    name: initial?.name ?? "", job_type: initial?.job_type ?? "", applies_to: initial?.applies_to ?? "both",
    active: initial?.active ?? true, lines: initial?.lines.map((l) => ({ ...l })) ?? [{ ...LINEA_VACIA }],
  });
  const [error, setError] = useState<string | null>(null);

  const porcentaje = datos.lines.filter((l) => l.mode === "percent").reduce((s, l) => s + Number(l.value || 0), 0);
  function cambiar(i: number, parcial: Partial<CostTemplateLine>) {
    setDatos((d) => ({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...parcial } : l)) }));
  }
  function listo() {
    qc.invalidateQueries({ queryKey: warehouseKeys.costTemplates });
    onClose();
  }

  const guardar = useMutation({
    mutationFn: () => saveCostTemplate(initial?.id ?? null, {
      ...datos, job_type: datos.job_type?.trim() || null,
      lines: datos.lines.filter((l) => l.value !== "").map((l) => ({ ...l, description: l.description.trim() })),
    }),
    onSuccess: listo,
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const borrar = useMutation({
    mutationFn: () => deleteCostTemplate(initial!.id),
    onSuccess: listo,
    onError: (e) => setError(apiErrorMessage(e)),
  });

  return (
    <article className="acta fin-form">
      <h2 className="fin-h2">{initial ? t("templates.editTitle", { name: initial.name }) : t("templates.newTitle")}</h2>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="ct-nombre">{t("templates.name")}</label>
          <input id="ct-nombre" value={datos.name} maxLength={120} onChange={(e) => setDatos({ ...datos, name: e.target.value })} />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="ct-tipo">{t("templates.jobType")}</label>
          <input id="ct-tipo" value={datos.job_type ?? ""} maxLength={100} placeholder={t("templates.jobTypePlaceholder")}
            onChange={(e) => setDatos({ ...datos, job_type: e.target.value })} />
        </div>
      </div>
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="ct-aplica">{t("templates.appliesLabel")}</label>
          <select id="ct-aplica" value={datos.applies_to}
            onChange={(e) => setDatos({ ...datos, applies_to: e.target.value as CostTemplate["applies_to"] })}>
            {APLICA.map((k) => <option key={k} value={k}>{t(`templates.appliesTo.${k}`)}</option>)}
          </select>
        </div>
        <label className="fin-checks">
          <input type="checkbox" checked={datos.active} onChange={(e) => setDatos({ ...datos, active: e.target.checked })} /> {t("templates.active")}
        </label>
      </div>

      <div className="fin-lines-edit">
        {datos.lines.map((l, i) => (
          <div key={i} className="fin-line">
            <div className="form-field">
              <label className="form-label" htmlFor={`ct-cat-${i}`}>{t("templates.concept")}</label>
              <select id={`ct-cat-${i}`} value={l.category}
                onChange={(e) => cambiar(i, { category: e.target.value, mode: e.target.value === "target_profit" ? "percent" : l.mode })}>
                {CATEGORIAS.map((k) => <option key={k} value={k}>{t(`templates.categories.${k}`)}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label className="form-label" htmlFor={`ct-modo-${i}`}>{t("templates.how")}</label>
              <select id={`ct-modo-${i}`} value={l.mode} disabled={l.category === "target_profit"}
                onChange={(e) => cambiar(i, { mode: e.target.value as CostTemplateLine["mode"] })}>
                <option value="percent">{t("templates.percentOfPrice")}</option>
                <option value="amount">{t("templates.fixedAmount")}</option>
              </select>
            </div>
            <div className="form-field">
              <label className="form-label" htmlFor={`ct-valor-${i}`}>{l.mode === "percent" ? "%" : "USD"}</label>
              <input id={`ct-valor-${i}`} inputMode="decimal" value={l.value} onChange={(e) => cambiar(i, { value: e.target.value })} />
            </div>
            <div className="form-field">
              <label className="form-label" htmlFor={`ct-desc-${i}`}>{t("templates.detail")}</label>
              <input id={`ct-desc-${i}`} value={l.description} maxLength={255} onChange={(e) => cambiar(i, { description: e.target.value })} />
            </div>
            <button type="button" className="acta-btn is-quiet fin-center"
              onClick={() => setDatos((d) => ({ ...d, lines: d.lines.filter((_, j) => j !== i) }))}>{t("templates.remove")}</button>
          </div>
        ))}
      </div>
      <p className={`fin-note${porcentaje > 100 ? " is-bad" : ""}`}>{t("templates.percentages", { pct: porcentaje })}</p>
      <div className="acta-actions">
        <button type="button" className="acta-btn is-quiet" onClick={() => setDatos((d) => ({ ...d, lines: [...d.lines, { ...LINEA_VACIA }] }))}>
          {t("templates.addRow")}
        </button>
      </div>
      <div className="acta-actions">
        <button type="button" className="acta-btn is-primary" disabled={!datos.name.trim() || guardar.isPending}
          onClick={() => guardar.mutate()}>{guardar.isPending ? t("templates.saving") : t("templates.save")}</button>
        {initial && (
          <button type="button" className="acta-btn is-quiet" disabled={borrar.isPending}
            onClick={async () => { if (await confirmAction({ title: t("templates.deleteTitle"), message: t("templates.deleteMessage"), confirmLabel: t("templates.delete"), danger: true })) borrar.mutate(); }}>
            {t("templates.delete")}
          </button>
        )}
        <button type="button" className="acta-btn is-quiet" onClick={onClose}>{t("templates.close")}</button>
      </div>
    </article>
  );
}
