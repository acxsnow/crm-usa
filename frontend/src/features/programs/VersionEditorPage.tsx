import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import i18n from "@/i18n";

import "../billing/billing.css";
import "./programs.css";
import { useAuth } from "@/features/auth/AuthContext";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import type { Condition, DefinitionField, DefinitionStep, Evaluation, FieldOption } from "@/types/programs";
import {
  versionStatusLabel,
  addStep,
  addStepField,
  deleteStep,
  deleteStepField,
  getVersion,
  listFields,
  listPrograms,
  listTerms,
  moveStep,
  moveStepField,
  previewVersion,
  programKeys,
  publishVersion,
  updateStepField,
  updateVersion,
  useProgramCatalogs,
} from "./api";
import { FormRenderer } from "./FormRenderer";
import { confirmAction } from "@/components/ui/ConfirmDialog";

/**
 * Editor de una versión del formulario del vendedor. A la izquierda los pasos
 * en orden con sus campos (subir/bajar, obligatoriedad, condición); a la
 * derecha la vista previa en vivo, evaluada por el mismo motor que usará la
 * pantalla del vendedor. Una versión publicada se ve pero no se edita.
 */
export function VersionEditorPage() {
  const { t } = useTranslation("programs");
  const { versionId } = useParams<{ versionId: string }>();
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const { data, isLoading } = useQuery({ queryKey: programKeys.version(versionId!), queryFn: () => getVersion(versionId!) });
  const { data: programas } = useQuery({ queryKey: programKeys.list, queryFn: listPrograms });
  const [error, setError] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: programKeys.version(versionId!) });
  const publicar = useMutation({
    mutationFn: () => publishVersion(versionId!),
    onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: programKeys.list }); return refresh(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  if (isLoading || !data) return <p>{t("editor.loading")}</p>;
  const v = data.version;
  const programa = programas?.find((p) => p.id === v.program_id);
  const editable = v.status === "draft" && hasPermission("workflows.manage");
  const pasos = data.definition.steps;
  const totalCampos = pasos.reduce((a, s) => a + s.fields.length, 0);

  return (
    <div className="version-page">
      <Link to={`/programs?program=${v.program_id}`} className="acta-back"><span aria-hidden="true">‹</span> {t("editor.back")}</Link>
      <article className="acta version-sheet">
        <header className="acta-header">
          <div className="acta-title-row">
            <h1 className="acta-title">{t("editor.titleForm", { program: programa?.name ?? t("editor.program"), version: v.version })}</h1>
            <span className={`billing-chip ${v.status === "published" ? "is-paid" : v.status === "draft" ? "is-draft" : "is-void"}`}>{versionStatusLabel(v.status)}</span>
          </div>
          <dl className="acta-meta">
            <div><dt>{t("editor.steps")}</dt><dd>{pasos.length}</dd></div>
            <div><dt>{t("editor.fields")}</dt><dd>{totalCampos}</dd></div>
            <div><dt>{t("editor.phase")}</dt><dd>{data.phases.map((p) => p.name).join(", ")}</dd></div>
            <TermsPicker versionId={v.id} programId={v.program_id} termsId={v.terms_id} editable={editable} onChanged={refresh} />
          </dl>
          {v.status !== "draft" && (
            <p className="acta-note">{v.status === "published" ? t("editor.lockedPublished") : t("editor.lockedArchived")}</p>
          )}
        </header>
        {error && <p className="form-error" role="alert">{error}</p>}
        {v.status === "draft" && (
          <div className={`publish-bar${data.problems.length ? " has-problems" : ""}`}>
            {data.problems.length ? (
              <div><strong>{t("editor.beforePublish")}</strong><ul>{data.problems.map((p) => <li key={p}>{p}</li>)}</ul></div>
            ) : <span>{t("editor.readyToPublish")}</span>}
            {hasPermission("workflows.publish") && (
              <button type="button" className="acta-btn is-primary" disabled={data.problems.length > 0 || publicar.isPending}
                onClick={() => publicar.mutate()}>{publicar.isPending ? t("editor.publishing") : t("editor.publish")}</button>
            )}
          </div>
        )}
      </article>

      <div className="version-layout">
        <section className="acta version-editor" aria-label={t("editor.formSteps")}>
          <ol className="acta-steps">
            {pasos.map((paso, n) => (
              <StepCard key={paso.id} step={paso} index={n} total={pasos.length} editable={editable}
                allKeys={pasos.flatMap((s) => s.fields)} onChanged={refresh} onError={setError} />
            ))}
          </ol>
          {editable && data.phases[0] && <AddStep phaseId={data.phases[0].id} onChanged={refresh} onError={setError} />}
        </section>
        <Preview versionId={v.id} definitionKey={JSON.stringify(pasos)} />
      </div>
    </div>
  );
}

function TermsPicker({ versionId, programId, termsId, editable, onChanged }: {
  versionId: string; programId: string; termsId: string | null; editable: boolean; onChanged: () => void;
}) {
  const { t } = useTranslation("programs");
  const { data } = useQuery({ queryKey: programKeys.part(programId, "terms"), queryFn: () => listTerms(programId) });
  const cambiar = useMutation({ mutationFn: (id: string) => updateVersion(versionId, { terms_id: id || null }), onSuccess: onChanged });
  const actual = data?.find((x) => x.id === termsId);
  return (
    <div><dt>{t("editor.terms")}</dt><dd>
      {editable ? (
        <select aria-label={t("editor.termsOfVersion")} value={termsId ?? ""} onChange={(e) => cambiar.mutate(e.target.value)}>
          <option value="">{t("editor.noTerms")}</option>
          {(data ?? []).filter((x) => x.published_at).map((x) => <option key={x.id} value={x.id}>{x.version} · {x.language}</option>)}
        </select>
      ) : actual ? `${actual.version} · ${actual.language}` : t("editor.noTerms")}
    </dd></div>
  );
}


function conditionText(c: Condition | null, campos: DefinitionField[]): string {
  if (!c) return "";
  const campo = campos.find((f) => f.key === c.field);
  const nombre = campo?.label ?? c.field;
  const etiqueta = (v: unknown) => campo?.options?.find((o) => o.value === v)?.label ?? String(v);
  if ("not_empty" in c) return i18n.t("programs:editor.condNotEmpty", { name: nombre });
  if ("in" in c) return i18n.t("programs:editor.condIs", { name: nombre, value: (c.in ?? []).map(etiqueta).join(i18n.t("programs:editor.or")) });
  return i18n.t("programs:editor.condIs", { name: nombre, value: etiqueta(c.eq) });
}

function StepCard({ step, index, total, editable, allKeys, onChanged, onError }: {
  step: DefinitionStep; index: number; total: number; editable: boolean; allKeys: DefinitionField[];
  onChanged: () => void; onError: (m: string | null) => void;
}) {
  const { t } = useTranslation("programs");
  const [abierto, setAbierto] = useState(index === 0);
  const act = <T,>(fn: (v: T) => Promise<unknown>) => ({
    mutationFn: fn, onSuccess: () => { onError(null); onChanged(); }, onError: (e: unknown) => onError(apiErrorMessage(e)),
  });
  const mover = useMutation(act((d: "up" | "down") => moveStep(step.id, d)));
  const quitar = useMutation(act(() => deleteStep(step.id)));
  const obligatorios = step.fields.filter((f) => f.requirement === "required").length;
  return (
    <li className={`acta-step ${abierto ? "is-current" : "is-pending"}`}>
      <span className="acta-step-marker" aria-hidden="true">{index + 1}</span>
      <div className="acta-step-head version-step-head">
        <button type="button" className="version-step-toggle" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>
          <span className="acta-step-title">{step.title}</span>
          <span className="acta-step-summary">{t("editor.stepSummary", { fields: step.fields.length, required: obligatorios })}</span>
        </button>
        {editable && (
          <span className="acta-actions">
            <button type="button" className="icon-btn" aria-label={t("editor.moveStepUp")} disabled={index === 0} onClick={() => mover.mutate("up")}>↑</button>
            <button type="button" className="icon-btn" aria-label={t("editor.moveStepDown")} disabled={index === total - 1} onClick={() => mover.mutate("down")}>↓</button>
            <button type="button" className="icon-btn" aria-label={t("editor.removeStep")}
              onClick={async () => { if (await confirmAction({ title: t("editor.removeStepTitle", { title: step.title }), message: t("editor.removeStepMessage"), confirmLabel: t("editor.remove"), danger: true })) quitar.mutate(undefined); }}>✕</button>
          </span>
        )}
      </div>
      {abierto && (
        <div className="acta-step-body"><div className="acta-step-card">
          <ul className="step-fields">
            {step.fields.map((f, i) => (
              <StepFieldRow key={f.id} field={f} index={i} total={step.fields.length} editable={editable}
                allKeys={allKeys} onChanged={onChanged} onError={onError} />
            ))}
          </ul>
          {step.fields.length === 0 && <p className="acta-empty">{t("editor.noFields")}</p>}
          {editable && <AddField stepId={step.id} usedIds={allKeys.map((f) => f.field_id)} onChanged={onChanged} onError={onError} />}
        </div></div>
      )}
    </li>
  );
}

function StepFieldRow({ field: f, index, total, editable, allKeys, onChanged, onError }: {
  field: DefinitionField; index: number; total: number; editable: boolean; allKeys: DefinitionField[];
  onChanged: () => void; onError: (m: string | null) => void;
}) {
  const { t } = useTranslation("programs");
  const [editando, setEditando] = useState(false);
  const { data: cat } = useProgramCatalogs();
  const act = <T,>(fn: (v: T) => Promise<unknown>) => ({
    mutationFn: fn, onSuccess: () => { onError(null); onChanged(); }, onError: (e: unknown) => onError(apiErrorMessage(e)),
  });
  const mover = useMutation(act((d: "up" | "down") => moveStepField(f.id, d)));
  const quitar = useMutation(act(() => deleteStepField(f.id)));
  return (
    <li className="step-field">
      <div className="step-field-main">
        <strong>{f.label}</strong>
        <span className="step-field-meta">
          <span className="money">{f.key}</span> · {cat?.field_types[f.type] ?? f.type}
          {f.condition && <> · <em>{conditionText(f.condition, allKeys)}</em></>}
        </span>
      </div>
      <span className={`req-chip is-${f.requirement}`}>{t(`editor.req.${f.requirement}`)}</span>
      {editable && (
        <span className="acta-actions">
          <button type="button" className="icon-btn" aria-label={t("editor.up")} disabled={index === 0} onClick={() => mover.mutate("up")}>↑</button>
          <button type="button" className="icon-btn" aria-label={t("editor.down")} disabled={index === total - 1} onClick={() => mover.mutate("down")}>↓</button>
          <button type="button" className="icon-btn" aria-label={t("editor.edit")} onClick={() => setEditando(!editando)}>✎</button>
          <button type="button" className="icon-btn" aria-label={t("editor.remove")} onClick={() => quitar.mutate(undefined)}>✕</button>
        </span>
      )}
      {editando && <FieldRules field={f} allKeys={allKeys} onDone={() => { setEditando(false); onChanged(); }} onError={onError} />}
    </li>
  );
}

/** Obligatoriedad, condición y etiqueta propias del programa. */
function FieldRules({ field: f, allKeys, onDone, onError }: {
  field: DefinitionField; allKeys: DefinitionField[]; onDone: () => void; onError: (m: string | null) => void;
}) {
  const { t } = useTranslation("programs");
  const [req, setReq] = useState(f.requirement);
  const [label, setLabel] = useState(f.label);
  const [cond, setCond] = useState<Condition | null>(f.condition);
  const guardar = useMutation({
    mutationFn: () => updateStepField(f.id, { requirement: req, condition: req === "conditional" ? cond : null,
      label_override: label !== f.label ? label : undefined }),
    onSuccess: onDone, onError: (e) => onError(apiErrorMessage(e)),
  });
  return (
    <form className="program-inline-form field-rules" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <div className="field"><label htmlFor={`r-${f.id}`}>{t("editor.requirement")}</label>
        <select id={`r-${f.id}`} value={req} onChange={(e) => setReq(e.target.value as DefinitionField["requirement"])}>
          <option value="required">{t("editor.req.required")}</option><option value="optional">{t("editor.req.optional")}</option><option value="conditional">{t("editor.req.conditional")}</option>
        </select></div>
      <div className="field"><label htmlFor={`l-${f.id}`}>{t("editor.labelInProgram")}</label>
        <input id={`l-${f.id}`} value={label} onChange={(e) => setLabel(e.target.value)} /></div>
      {req === "conditional" && <ConditionEditor value={cond} onChange={setCond} fields={allKeys.filter((x) => x.key !== f.key)} />}
      <div className="acta-actions program-span">
        <button type="button" className="acta-btn is-quiet" onClick={onDone}>{t("editor.cancel")}</button>
        <button type="submit" className="acta-btn is-primary" disabled={guardar.isPending}>{t("editor.save")}</button>
      </div>
    </form>
  );
}

function ConditionEditor({ value, onChange, fields }: {
  value: Condition | null; onChange: (c: Condition | null) => void; fields: DefinitionField[];
}) {
  const { t } = useTranslation("programs");
  const campo = fields.find((f) => f.key === value?.field);
  const opciones: FieldOption[] = campo?.type === "yes_no" ? [{ value: "yes", label: t("editor.yes") }, { value: "no", label: t("editor.no") }] : campo?.options ?? [];
  const modo = value && "not_empty" in value ? "not_empty" : "eq";
  return (
    <div className="field program-span condition-editor">
      <label>{t("editor.showIf")}</label>
      <div className="condition-row">
        <select aria-label={t("editor.dependsOn")} value={value?.field ?? ""}
          onChange={(e) => onChange(e.target.value ? { field: e.target.value, eq: "" } : null)}>
          <option value="">{t("editor.pickField")}</option>
          {fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
        </select>
        {value && (
          <select aria-label={t("editor.condition")} value={modo}
            onChange={(e) => onChange(e.target.value === "not_empty" ? { field: value.field, not_empty: true } : { field: value.field, eq: "" })}>
            <option value="eq">{t("editor.is")}</option><option value="not_empty">{t("editor.hasAnswer")}</option>
          </select>
        )}
        {value && modo === "eq" && (opciones.length ? (
          <select aria-label={t("editor.value")} value={String(value.eq ?? "")} onChange={(e) => onChange({ field: value.field, eq: e.target.value })}>
            <option value="">{t("editor.choose")}</option>
            {opciones.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ) : (
          <input aria-label={t("editor.value")} value={String(value.eq ?? "")} onChange={(e) => onChange({ field: value.field, eq: e.target.value })} />
        ))}
      </div>
    </div>
  );
}

function AddField({ stepId, usedIds, onChanged, onError }: {
  stepId: string; usedIds: string[]; onChanged: () => void; onError: (m: string | null) => void;
}) {
  const { t } = useTranslation("programs");
  const { data: campos } = useQuery({ queryKey: programKeys.fields, queryFn: listFields });
  const [abierto, setAbierto] = useState(false);
  const [campo, setCampo] = useState("");
  const [req, setReq] = useState("optional");
  const libres = (campos ?? []).filter((c) => c.active && !usedIds.includes(c.id));
  const agregar = useMutation({
    mutationFn: () => addStepField(stepId, { field_id: campo, requirement: req }),
    onSuccess: () => { onError(null); setCampo(""); setAbierto(false); onChanged(); },
    onError: (e) => onError(apiErrorMessage(e)),
  });
  if (!abierto) return <button type="button" className="acta-btn is-line" onClick={() => setAbierto(true)}>{t("editor.addFromLibrary")}</button>;
  return (
    <form className="program-inline-form" onSubmit={(e) => { e.preventDefault(); agregar.mutate(); }}>
      <div className="field program-span"><label htmlFor={`af-${stepId}`}>{t("editor.field")}</label>
        <select id={`af-${stepId}`} required value={campo} onChange={(e) => setCampo(e.target.value)}>
          <option value="">{t("editor.pickAField")}</option>
          {libres.map((c) => <option key={c.id} value={c.id}>{c.section ? `${c.section} · ` : ""}{c.label}</option>)}
        </select></div>
      <div className="field"><label htmlFor={`ar-${stepId}`}>{t("editor.requirement")}</label>
        <select id={`ar-${stepId}`} value={req} onChange={(e) => setReq(e.target.value)}>
          <option value="required">{t("editor.req.required")}</option><option value="optional">{t("editor.req.optional")}</option>
        </select></div>
      <div className="acta-actions">
        <button type="button" className="acta-btn is-quiet" onClick={() => setAbierto(false)}>{t("editor.cancel")}</button>
        <button type="submit" className="acta-btn is-primary" disabled={agregar.isPending}>{t("editor.add")}</button>
      </div>
    </form>
  );
}

function AddStep({ phaseId, onChanged, onError }: { phaseId: string; onChanged: () => void; onError: (m: string | null) => void }) {
  const [abierto, setAbierto] = useState(false);
  const { t } = useTranslation("programs");
  const [titulo, setTitulo] = useState("");
  const crear = useMutation({
    mutationFn: () => addStep(phaseId, { title: titulo }),
    onSuccess: () => { setTitulo(""); setAbierto(false); onError(null); onChanged(); },
    onError: (e) => onError(apiErrorMessage(e)),
  });
  if (!abierto) return <button type="button" className="acta-btn is-line" onClick={() => setAbierto(true)}>{t("editor.addStep")}</button>;
  return (
    <form className="program-inline-form" onSubmit={(e) => { e.preventDefault(); crear.mutate(); }}>
      <div className="field program-span"><label htmlFor="ns-title">{t("editor.stepTitle")}</label>
        <input id="ns-title" required value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder={t("editor.stepExample")} autoFocus /></div>
      <div className="acta-actions">
        <button type="button" className="acta-btn is-quiet" onClick={() => setAbierto(false)}>{t("editor.cancel")}</button>
        <button type="submit" className="acta-btn is-primary" disabled={crear.isPending}>{t("editor.addStepBtn")}</button>
      </div>
    </form>
  );
}

/** Vista previa en vivo: lo que vería el vendedor con estas respuestas. */
function Preview({ versionId, definitionKey }: { versionId: string; definitionKey: string }) {
  const { t } = useTranslation("programs");
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [cliente, setCliente] = useState(false);
  const [evaluacion, setEvaluacion] = useState<Evaluation | null>(null);
  const [paso, setPaso] = useState<string | null>(null);
  const firma = useMemo(() => JSON.stringify(answers), [answers]);
  useEffect(() => {
    let vivo = true;
    const timer = setTimeout(() => previewVersion(versionId, answers, !cliente).then((r) => vivo && setEvaluacion(r)).catch(() => undefined), 250);
    return () => { vivo = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionId, firma, cliente, definitionKey]);
  const actual = paso ?? evaluacion?.steps[0]?.code ?? null;
  return (
    <aside className="acta version-preview" aria-label={t("editor.previewLabel")}>
      <div className="preview-head">
        <h2>{t("editor.preview")}</h2>
        <label className="billing-check"><input type="checkbox" checked={cliente} onChange={(e) => setCliente(e.target.checked)} /> {t("editor.asCustomer")}</label>
      </div>
      {evaluacion && (
        <>
          <ol className="preview-steps">
            {evaluacion.steps.map((s, n) => (
              <li key={s.code}>
                <button type="button" className={`${s.code === actual ? "is-on" : ""}${s.complete ? " is-complete" : ""}`} onClick={() => setPaso(s.code)}>
                  {s.complete ? "✓" : n + 1}<span>{s.title}</span>
                </button>
              </li>
            ))}
          </ol>
          {actual && <FormRenderer evaluation={evaluacion} answers={answers} stepCode={actual} mediaPlaceholder
            onChange={(k, v) => setAnswers((a) => ({ ...a, [k]: v }))} />}
          <div className={`preview-status${evaluacion.can_submit ? " is-ok" : ""}`}>
            {evaluacion.can_submit ? t("editor.allComplete") : t("editor.missing", { count: evaluacion.missing.length })}
            <button type="button" className="acta-btn is-quiet" onClick={() => setAnswers({})}>{t("editor.restart")}</button>
          </div>
        </>
      )}
    </aside>
  );
}
