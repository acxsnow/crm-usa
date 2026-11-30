import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { uploadEvidence, updateChecklistItem } from "@/features/field-ops/api";
import { apiErrorMessage, useFieldCatalogs, useRefreshProject } from "@/features/field-ops/module5Api";
import { formatDateTimeWith } from "@/lib/format";
import type { Project, ProjectChecklistItem } from "@/types/fieldOps";

interface Props {
  project: Project;
  items: ProjectChecklistItem[];
  canEdit: boolean;
  coords: { latitude: number; longitude: number } | null;
}

function stampTime(iso: string | null | undefined): string {
  if (!iso) return "";
  return formatDateTimeWith(iso, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

/**
 * El checklist como líneas de acta (requerimientos §8): cada línea se
 * confirma y queda sellada con la hora, o se marca "No aplica" con su motivo.
 * La numeración corre por todo el acta, no por sección: es la referencia que
 * Administración usa al hablar con el técnico ("la línea 9").
 */
export function ChecklistPanel({ project, items, canEdit, coords }: Props) {
  const { t } = useTranslation("fieldOps");
  const { data: catalogs } = useFieldCatalogs();
  const refresh = useRefreshProject(project.id);
  const [error, setError] = useState<string | null>(null);
  const cerrado = project.status === "completed";
  const condiciones = project.installation_conditions ?? [];

  const secciones: [string, ProjectChecklistItem[]][] = [];
  for (const item of items) {
    const nombre = item.section ?? t("checklist.defaultSection");
    const ultima = secciones[secciones.length - 1];
    if (ultima && ultima[0] === nombre) ultima[1].push(item);
    else secciones.push([nombre, [item]]);
  }
  let linea = 0;

  return (
    <div className="acta-body">
      {error && <p className="form-error" role="alert">{error}</p>}
      {items.length === 0 && <p className="acta-empty">{t("checklist.none")}</p>}
      {secciones.map(([seccion, lista]) => (
        <section key={seccion} className="acta-section">
          <h4 className="acta-section-title">{seccion}</h4>
          <ol className="acta-items">
            {lista.map((item) => {
              linea += 1;
              return (
                <ChecklistLine
                  key={item.id}
                  number={linea}
                  item={item}
                  applies={!item.condition_code || condiciones.includes(item.condition_code)}
                  conditionLabel={item.condition_code ? catalogs?.installation_conditions[item.condition_code] : undefined}
                  categoryLabel={item.evidence_category ? catalogs?.evidence_categories[item.evidence_category] : undefined}
                  disabled={!canEdit || cerrado}
                  projectId={project.id}
                  coords={coords}
                  onError={setError}
                  onChanged={() => {
                    setError(null);
                    return refresh();
                  }}
                />
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

interface LineProps {
  number: number;
  item: ProjectChecklistItem;
  applies: boolean;
  conditionLabel?: string;
  categoryLabel?: string;
  disabled: boolean;
  projectId: string;
  coords: { latitude: number; longitude: number } | null;
  onError: (message: string) => void;
  onChanged: () => Promise<unknown>;
}

function ChecklistLine({ number, item, applies, conditionLabel, categoryLabel, disabled, projectId, coords, onError, onChanged }: LineProps) {
  const { t } = useTranslation("fieldOps");
  const [askingReason, setAskingReason] = useState(false);
  const [reason, setReason] = useState("");

  const update = useMutation({
    mutationFn: (change: { is_complete?: boolean; not_applicable?: boolean; reason?: string }) =>
      updateChecklistItem(item.id, change),
    onSuccess: () => {
      setAskingReason(false);
      setReason("");
      return onChanged();
    },
    onError: (err) => onError(apiErrorMessage(err, t("checklist.updateFailed"))),
  });

  const upload = useMutation({
    mutationFn: (file: File) =>
      uploadEvidence(projectId, file, { checklistItemId: item.id, latitude: coords?.latitude, longitude: coords?.longitude }),
    // Con la foto arriba, la línea se confirma sola: un toque para el técnico.
    onSuccess: () => update.mutate({ is_complete: true }),
    onError: (err) => onError(apiErrorMessage(err, t("checklist.uploadFailed"))),
  });

  const resolved = item.is_complete || item.not_applicable;
  const estado = !applies ? "is-inactive" : item.is_complete ? "is-confirmed" : item.not_applicable ? "is-na" : "is-open";
  const actionable = !disabled && applies;

  // Lo secundario (No aplica, confirmar sin foto, deshacer) va como enlaces
  // bajo el texto; la columna derecha tiene siempre UNA acción, del mismo
  // ancho en todas las líneas, para que el ojo la encuentre en el mismo lugar.
  const links: { label: string; onClick: () => void }[] = [];
  if (actionable && !askingReason) {
    if (!resolved && item.allows_not_applicable) links.push({ label: t("checklist.notApplicableHere"), onClick: () => setAskingReason(true) });
    if (!resolved && item.requires_evidence) links.push({ label: t("checklist.confirmNoPhoto"), onClick: () => update.mutate({ is_complete: true }) });
    if (resolved) links.push({ label: t("checklist.undo"), onClick: () => update.mutate({ is_complete: false }) });
  }

  return (
    <li className={`acta-item ${estado}`}>
      <span className="acta-item-num">{number}</span>
      <div className="acta-item-main">
        <p className="acta-item-label">{item.label}</p>
        {!applies && conditionLabel && <p className="acta-item-note">{t("checklist.notRequired", { label: conditionLabel.toLowerCase() })}</p>}
        {applies && !resolved && item.requires_evidence && categoryLabel && (
          <p className="acta-item-note">{t("checklist.requiresPhoto", { label: categoryLabel.toLowerCase() })}</p>
        )}
        {item.is_complete && <p className="acta-stamp">{t("checklist.confirmedOn", { time: stampTime(item.completed_at) })}</p>}
        {item.not_applicable && <p className="acta-stamp is-na">{t("checklist.naStamp", { reason: item.not_applicable_reason })}</p>}
        {links.length > 0 && (
          <p className="acta-item-links">
            {links.map((l) => (
              <button key={l.label} type="button" className="acta-link" disabled={update.isPending} onClick={l.onClick}>
                {l.label}
              </button>
            ))}
          </p>
        )}

        {askingReason && (
          <form className="acta-reason" onSubmit={(e) => { e.preventDefault(); update.mutate({ not_applicable: true, reason }); }}>
            <label htmlFor={`motivo-${item.id}`}>{t("checklist.whyNa")}</label>
            <input id={`motivo-${item.id}`} value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder={t("checklist.naPlaceholder")} autoFocus />
            <div className="acta-actions">
              <button type="submit" className="acta-btn is-primary" disabled={update.isPending}>{t("checklist.saveReason")}</button>
              <button type="button" className="acta-btn is-quiet" onClick={() => setAskingReason(false)}>{t("checklist.cancel")}</button>
            </div>
          </form>
        )}
      </div>

      <div className="acta-item-action">
        {resolved && applies && <span className="acta-check" aria-label={t("checklist.lineConfirmed")}>✓</span>}
        {actionable && !resolved && !askingReason && (
          item.requires_evidence ? (
            <label className="acta-btn is-line">
              <span aria-hidden="true">📷</span> {upload.isPending ? t("checklist.uploading") : t("checklist.takePhoto")}
              <input type="file" accept="image/*,video/mp4,video/quicktime,video/webm" capture="environment" hidden
                disabled={upload.isPending}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) upload.mutate(file);
                  e.target.value = "";
                }} />
            </label>
          ) : (
            <button type="button" className="acta-btn is-line" disabled={update.isPending}
              onClick={() => update.mutate({ is_complete: true })}>
              {t("checklist.confirm")}
            </button>
          )
        )}
      </div>
    </li>
  );
}
