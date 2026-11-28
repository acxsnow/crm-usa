import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import "../billing/billing.css";
import "../programs/programs.css";
import "./checklists.css";
import { listPrograms, programKeys } from "@/features/programs/api";
import type { ChecklistTemplate, ChecklistTemplateItem } from "@/types/fieldOps";
import {
  createChecklistTemplate,
  deleteChecklistTemplate,
  listChecklistTemplates,
  seedDefaultChecklistTemplate,
  updateChecklistTemplate,
} from "./api";
import { apiErrorMessage, useFieldCatalogs } from "./module5Api";
import { confirmAction } from "@/components/ui/ConfirmDialog";

type Item = Omit<ChecklistTemplateItem, "id">;
const DEFAULT = "__default__";
const KEY = ["checklist-templates"] as const;

/**
 * Checklists de instalación por programa (pendiente del módulo 5). Cada
 * programa puede tener su plantilla; el que no la tiene usa la de la
 * organización. Editar una plantilla no cambia las instalaciones que ya la
 * usaron: al aplicarse, sus ítems se copian al proyecto.
 */
export function ChecklistTemplatesPage() {
  const { t } = useTranslation("fieldOps");
  const { data: plantillas, isLoading } = useQuery({ queryKey: KEY, queryFn: listChecklistTemplates });
  const { data: programas } = useQuery({ queryKey: programKeys.list, queryFn: listPrograms });
  const [sel, setSel] = useState<string>(DEFAULT);

  const porPrograma = (pid: string | null) => (plantillas ?? []).find((x) => (x.program_id ?? null) === pid);
  const defecto = porPrograma(null);
  const activos = (programas ?? []).filter((p) => p.active);

  return (
    <div className="billing-page checklists-page">
      <header className="billing-head">
        <div>
          <h1>{t("checklists.title")}</h1>
          <p>{t("checklists.lead")}</p>
        </div>
      </header>
      {isLoading ? <p className="acta-empty">{t("checklists.loading")}</p> : (
        <div className="checklists-grid">
          <nav className="acta checklists-list" aria-label={t("checklists.templatesAria")}>
            <button type="button" className={sel === DEFAULT ? "is-on" : ""} onClick={() => setSel(DEFAULT)}>
              <strong>{t("checklists.orgDefault")}</strong>
              <small>{defecto ? t("checklists.itemCount", { count: defecto.items.length }) : t("checklists.notCreated")}</small>
            </button>
            <h2 className="acta-section-title">{t("checklists.programs")}</h2>
            {activos.length === 0 && <p className="acta-empty">{t("checklists.noPrograms")}</p>}
            {activos.map((p) => {
              const pl = porPrograma(p.id);
              return (
                <button key={p.id} type="button" className={sel === p.id ? "is-on" : ""} onClick={() => setSel(p.id)}>
                  <strong>{p.name}</strong>
                  <small>{pl ? t("checklists.itemCount", { count: pl.items.length }) : t("checklists.usesDefault")}</small>
                </button>
              );
            })}
          </nav>
          <Editor key={sel} programId={sel === DEFAULT ? null : sel}
            programName={sel === DEFAULT ? null : activos.find((p) => p.id === sel)?.name ?? null}
            template={sel === DEFAULT ? defecto : porPrograma(sel)} fallback={defecto} />
        </div>
      )}
    </div>
  );
}

function sinId(items: ChecklistTemplateItem[]): Item[] {
  return items.map((item) => {
    const resto: Item & { id?: string } = { ...item };
    delete resto.id;
    return resto;
  });
}

const vacio = (n: number): Item => ({ label: "", sort_order: n, is_required: true, requires_evidence: false, section: null,
  evidence_category: null, condition_code: null, allows_not_applicable: false });

function Editor({ programId, programName, template, fallback }: {
  programId: string | null; programName: string | null; template?: ChecklistTemplate; fallback?: ChecklistTemplate;
}) {
  const { t } = useTranslation("fieldOps");
  const qc = useQueryClient();
  const { data: cat } = useFieldCatalogs();
  const [nombre, setNombre] = useState(template?.name ?? (programName ? t("checklists.defaultName", { program: programName }) : t("checklists.fallbackName")));
  const [items, setItems] = useState<Item[]>(template ? sinId(template.items) : []);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [editando, setEditando] = useState(!!template);
  useEffect(() => { setAviso(null); }, [items, nombre]);

  const listo = () => qc.invalidateQueries({ queryKey: KEY });
  const guardar = useMutation({
    mutationFn: () => {
      const body = { name: nombre.trim(), program_id: programId,
        items: items.filter((i) => i.label.trim()).map((i, n) => ({ ...i, label: i.label.trim(), sort_order: n + 1 })) };
      return template ? updateChecklistTemplate(template.id, body) : createChecklistTemplate(body);
    },
    onSuccess: async () => { setError(null); await listo(); },
    onError: (e) => setError(apiErrorMessage(e)),
    meta: { successMessage: t("checklists.saved") },
  });
  const borrar = useMutation({
    mutationFn: () => deleteChecklistTemplate(template!.id),
    onSuccess: listo, onError: (e) => setError(apiErrorMessage(e)),
  });
  const sembrar = useMutation({ mutationFn: seedDefaultChecklistTemplate, onSuccess: listo, onError: (e) => setError(apiErrorMessage(e)) });

  const cambiar = (n: number, cambio: Partial<Item>) => setItems((xs) => xs.map((x, i) => (i === n ? { ...x, ...cambio } : x)));
  const mover = (n: number, d: -1 | 1) => setItems((xs) => {
    const m = n + d;
    if (m < 0 || m >= xs.length) return xs;
    const c = [...xs];
    [c[n], c[m]] = [c[m], c[n]];
    return c;
  });

  if (!template && !editando) {
    return (
      <article className="acta checklists-editor">
        <h2>{programName ?? t("checklists.orgDefault")}</h2>
        {programId ? (
          <>
            <p className="acta-lead">{fallback
              ? t("checklists.programUsesDefaultWithCount", { count: fallback.items.length })
              : t("checklists.programUsesDefault")}</p>
            <div className="acta-actions">
              {fallback && <button type="button" className="acta-btn is-primary" onClick={() => { setItems(sinId(fallback.items)); setEditando(true); }}>
                {t("checklists.startFromDefault")}</button>}
              <button type="button" className="acta-btn is-line" onClick={() => { setItems([vacio(1)]); setEditando(true); }}>{t("checklists.startEmpty")}</button>
            </div>
          </>
        ) : (
          <>
            <p className="acta-lead">{t("checklists.noDefault")}</p>
            <div className="acta-actions">
              <button type="button" className="acta-btn is-primary" disabled={sembrar.isPending} onClick={() => sembrar.mutate()}>
                {t("checklists.loadStandard")}</button>
              <button type="button" className="acta-btn is-line" onClick={() => { setItems([vacio(1)]); setEditando(true); }}>{t("checklists.startEmpty")}</button>
            </div>
          </>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
      </article>
    );
  }

  return (
    <article className="acta checklists-editor">
      <form onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
        <div className="checklists-head">
          <div className="form-field">
            <label className="form-label" htmlFor="ck-name">{t("checklists.name")}</label>
            <input id="ck-name" value={nombre} onChange={(e) => setNombre(e.target.value)} required maxLength={255} />
          </div>
          <span className="billing-chip is-submitted">{programName ?? t("checklists.defaultChip")}</span>
        </div>

        <ol className="checklists-items">
          {items.map((it, n) => (
            <li key={n} className="checklists-item">
              <div className="checklists-order">
                <span>{n + 1}</span>
                <button type="button" aria-label={t("checklists.up")} disabled={n === 0} onClick={() => mover(n, -1)}>↑</button>
                <button type="button" aria-label={t("checklists.down")} disabled={n === items.length - 1} onClick={() => mover(n, 1)}>↓</button>
              </div>
              <div className="checklists-fields">
                <input aria-label={t("checklists.itemAria", { n: n + 1 })} value={it.label} placeholder={t("checklists.itemPlaceholder")}
                  onChange={(e) => cambiar(n, { label: e.target.value })} maxLength={500} />
                <div className="checklists-row">
                  <input aria-label={t("checklists.sectionAria")} value={it.section ?? ""} placeholder={t("checklists.sectionPlaceholder")}
                    onChange={(e) => cambiar(n, { section: e.target.value || null })} maxLength={120} />
                  <select aria-label={t("checklists.photoAria")} value={it.evidence_category ?? ""}
                    onChange={(e) => cambiar(n, { evidence_category: e.target.value || null, requires_evidence: !!e.target.value })}>
                    <option value="">{t("checklists.noPhoto")}</option>
                    {Object.entries(cat?.evidence_categories ?? {}).map(([k, v]) => <option key={k} value={k}>{t("checklists.photoOption", { label: v })}</option>)}
                  </select>
                  <select aria-label={t("checklists.onlyIfAria")} value={it.condition_code ?? ""}
                    onChange={(e) => cambiar(n, { condition_code: e.target.value || null })}>
                    <option value="">{t("checklists.always")}</option>
                    {Object.entries(cat?.installation_conditions ?? {}).map(([k, v]) => <option key={k} value={k}>{t("checklists.onlyIfOption", { label: v })}</option>)}
                  </select>
                </div>
                <div className="checklists-row is-checks">
                  <label className="billing-check"><input type="checkbox" checked={it.is_required}
                    onChange={(e) => cambiar(n, { is_required: e.target.checked })} /> {t("checklists.required")}</label>
                  <label className="billing-check"><input type="checkbox" checked={!!it.allows_not_applicable}
                    onChange={(e) => cambiar(n, { allows_not_applicable: e.target.checked })} /> {t("checklists.allowsNa")}</label>
                  <button type="button" className="acta-link checklists-remove" onClick={() => setItems((xs) => xs.filter((_, i) => i !== n))}>{t("checklists.remove")}</button>
                </div>
              </div>
            </li>
          ))}
        </ol>
        <button type="button" className="acta-btn is-quiet" onClick={() => setItems((xs) => [...xs, vacio(xs.length + 1)])}>{t("checklists.addItem")}</button>

        {error && <p className="form-error" role="alert">{error}</p>}
        {aviso && <p className="info-banner" role="status">{aviso}</p>}
        <div className="checklists-footer">
          {template && (
            <button type="button" className="acta-btn is-quiet review-danger" disabled={borrar.isPending}
              onClick={async () => { if (await confirmAction(programId ? { title: t("checklists.deleteTitle"), message: t("checklists.deleteMessage"), confirmLabel: t("checklists.delete"), danger: true } : { title: t("checklists.deleteDefaultTitle"), confirmLabel: t("checklists.delete"), danger: true })) borrar.mutate(); }}>
              {t("checklists.deleteButton")}</button>
          )}
          <button type="submit" className="acta-btn is-primary" disabled={guardar.isPending || !nombre.trim()}>
            {guardar.isPending ? t("checklists.saving") : t("checklists.save")}
          </button>
        </div>
      </form>
    </article>
  );
}
