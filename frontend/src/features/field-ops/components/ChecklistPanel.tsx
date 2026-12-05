import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { getHomeLayout, listProjectEvidence, uploadEvidence, updateChecklistItem } from "@/features/field-ops/api";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import { EvidenceCard, EvidenceViewer } from "@/features/field-ops/components/ProjectEvidencePanel";
import { apiErrorMessage, useFieldCatalogs, useRefreshProject } from "@/features/field-ops/module5Api";
import { formatDateTimeWith } from "@/lib/format";
import type { Evidence, Project, ProjectChecklistItem } from "@/types/fieldOps";

/** Hasta 10 fotos por línea (una por unidad instalada); el servidor tiene el mismo tope. */
export const MAX_PHOTOS_PER_LINE = 10;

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

/** La línea donde el técnico confirma la distribución de la casa. */
function esDistribucion(item: ProjectChecklistItem): boolean {
  const l = item.label.toLowerCase();
  return l.includes("distribuci") || l.includes("layout");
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
  const cerrado = project.status === "completed";
  const condiciones = project.installation_conditions ?? [];
  const [viendo, setViendo] = useState<Evidence | null>(null);
  const queryClient = useQueryClient();

  // Todas las fotos de la obra en una consulta; cada línea toma las suyas.
  const { data: evidencias = [] } = useQuery({
    queryKey: ["project-evidence", project.id, "all"], queryFn: () => listProjectEvidence(project.id),
  });
  const conDistribucion = items.some(esDistribucion);
  const { data: casa } = useQuery({
    queryKey: ["project-home-layout", project.id], queryFn: () => getHomeLayout(project.id), enabled: conDistribucion,
  });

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
                  photos={evidencias.filter((e) => e.checklist_item_id === item.id)}
                  layoutHint={esDistribucion(item) && casa && (casa.bedrooms != null || casa.bathrooms != null)
                    ? t("checklist.layoutFromSeller", { bedrooms: casa.bedrooms ?? "—", bathrooms: casa.bathrooms ?? "—" })
                    : undefined}
                  applies={!item.condition_code || condiciones.includes(item.condition_code)}
                  conditionLabel={item.condition_code ? catalogs?.installation_conditions[item.condition_code] : undefined}
                  categoryLabel={item.evidence_category ? catalogs?.evidence_categories[item.evidence_category] : undefined}
                  disabled={!canEdit || cerrado}
                  projectId={project.id}
                  coords={coords}
                  onOpen={setViendo}
                  onChanged={() => {
                    queryClient.invalidateQueries({ queryKey: ["project-evidence", project.id], exact: false });
                    return refresh();
                  }}
                />
              );
            })}
          </ol>
        </section>
      ))}
      {viendo && (
        <EvidenceViewer evidence={viendo} onClose={() => setViendo(null)}
          onDeleted={() => {
            setViendo(null);
            queryClient.invalidateQueries({ queryKey: ["project-evidence", project.id], exact: false });
            return refresh();
          }} />
      )}
    </div>
  );
}

interface LineProps {
  number: number;
  item: ProjectChecklistItem;
  photos: Evidence[];
  layoutHint?: string;
  applies: boolean;
  conditionLabel?: string;
  categoryLabel?: string;
  disabled: boolean;
  projectId: string;
  coords: { latitude: number; longitude: number } | null;
  onOpen: (ev: Evidence) => void;
  onChanged: () => Promise<unknown>;
}

function ChecklistLine({ number, item, photos, layoutHint, applies, conditionLabel, categoryLabel, disabled, projectId,
  coords, onOpen, onChanged }: LineProps) {
  const { t } = useTranslation("fieldOps");
  const [askingReason, setAskingReason] = useState(false);
  const [reason, setReason] = useState("");
  const [editingNote, setEditingNote] = useState(false);
  const [note, setNote] = useState(item.note ?? "");
  const [error, setError] = useState<string | null>(null);

  const update = useMutation({
    mutationFn: (change: { is_complete?: boolean; not_applicable?: boolean; reason?: string; note?: string }) =>
      updateChecklistItem(item.id, change),
    meta: { silent: true },
    onSuccess: () => {
      setError(null);
      setAskingReason(false);
      setReason("");
      setEditingNote(false);
      return onChanged();
    },
    onError: (err) => setError(apiErrorMessage(err, t("checklist.updateFailed"))),
  });

  // Varias fotos a la vez (una por unidad), una detrás de otra para no saturar
  // la señal del parque. Con la primera arriba, la línea se confirma sola.
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) {
        await uploadEvidence(projectId, file, { checklistItemId: item.id, latitude: coords?.latitude, longitude: coords?.longitude });
      }
    },
    meta: { silent: true },
    onSuccess: () => {
      setError(null);
      if (!item.is_complete) update.mutate({ is_complete: true });
      else void onChanged();
    },
    onError: (err) => {
      setError(apiErrorMessage(err, t("checklist.uploadFailed")));
      void onChanged();
    },
  });

  const resolved = item.is_complete || item.not_applicable;
  const estado = !applies ? "is-inactive" : item.is_complete ? "is-confirmed" : item.not_applicable ? "is-na" : "is-open";
  const actionable = !disabled && applies;
  const quedan = MAX_PHOTOS_PER_LINE - photos.length;
  const puedeSubir = actionable && item.requires_evidence && !item.not_applicable && quedan > 0 && !askingReason;

  // Lo secundario (No aplica, confirmar sin foto, observación, deshacer) va
  // como enlaces bajo el texto; la columna derecha tiene siempre UNA acción.
  const links: { label: string; onClick: () => void }[] = [];
  if (actionable && !askingReason && !editingNote) {
    if (!resolved && item.allows_not_applicable) links.push({ label: t("checklist.notApplicableHere"), onClick: () => setAskingReason(true) });
    if (!resolved && item.requires_evidence) {
      links.push({ label: photos.length ? t("checklist.confirm") : t("checklist.confirmNoPhoto"), onClick: () => update.mutate({ is_complete: true }) });
    }
    links.push({ label: item.note ? t("checklist.editNote") : t("checklist.addNote"), onClick: () => { setNote(item.note ?? ""); setEditingNote(true); } });
    // Deshacer deja la línea como al principio: sin marca y sin sus fotos.
    if (resolved || photos.length) links.push({ label: t("checklist.undo"), onClick: () => void deshacer() });
  }

  async function deshacer() {
    if (photos.length) {
      const ok = await confirmAction({
        title: t("checklist.undoTitle"),
        message: t("checklist.undoPhotos", { count: photos.length }),
        confirmLabel: t("checklist.undo"),
        danger: true,
      });
      if (!ok) return;
    }
    update.mutate({ is_complete: false });
  }

  const elegirFotos = (lista: FileList | null) => {
    const files = Array.from(lista ?? []);
    if (files.length > quedan) setError(t("checklist.tooManyPhotos", { max: MAX_PHOTOS_PER_LINE, left: quedan }));
    if (files.length) upload.mutate(files.slice(0, quedan));
  };

  return (
    <li className={`acta-item ${estado}`}>
      <span className="acta-item-num">{number}</span>
      <div className="acta-item-main">
        <p className="acta-item-label">{item.label}</p>
        {layoutHint && applies && <p className="acta-item-hint">{layoutHint}</p>}
        {!applies && conditionLabel && <p className="acta-item-note">{t("checklist.notRequired", { label: conditionLabel.toLowerCase() })}</p>}
        {applies && !resolved && item.requires_evidence && categoryLabel && (
          <p className="acta-item-note">{t("checklist.requiresPhoto", { label: categoryLabel.toLowerCase() })}</p>
        )}
        {item.is_complete && <p className="acta-stamp">{t("checklist.confirmedOn", { time: stampTime(item.completed_at) })}
          {item.requires_evidence && photos.length === 0 && <> · {t("checklist.noPhotoStamp")}</>}</p>}
        {item.not_applicable && <p className="acta-stamp is-na">{t("checklist.naStamp", { reason: item.not_applicable_reason })}</p>}
        {item.note && !editingNote && <p className="acta-item-observation">{t("checklist.noteLabel")}: {item.note}</p>}

        {photos.length > 0 && (
          <div className="acta-line-photos">
            {photos.map((ev) => <EvidenceCard key={ev.id} evidence={ev} onOpen={onOpen} />)}
            {item.requires_evidence && <small className="acta-line-photos-count">{t("checklist.photoCount", { count: photos.length, max: MAX_PHOTOS_PER_LINE })}</small>}
          </div>
        )}

        {links.length > 0 && (
          <p className="acta-item-links">
            {links.map((l) => (
              <button key={l.label} type="button" className="acta-link" disabled={update.isPending || upload.isPending} onClick={l.onClick}>
                {l.label}
              </button>
            ))}
          </p>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}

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

        {editingNote && (
          <form className="acta-reason" onSubmit={(e) => { e.preventDefault(); update.mutate({ note }); }}>
            <label htmlFor={`nota-${item.id}`}>{t("checklist.noteLabel")}</label>
            <textarea id={`nota-${item.id}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)}
              placeholder={esDistribucion(item) ? t("checklist.layoutPlaceholder") : t("checklist.notePlaceholder")} autoFocus />
            <div className="acta-actions">
              <button type="submit" className="acta-btn is-primary" disabled={update.isPending}>{t("checklist.saveNote")}</button>
              <button type="button" className="acta-btn is-quiet" onClick={() => setEditingNote(false)}>{t("checklist.cancel")}</button>
            </div>
          </form>
        )}
      </div>

      <div className="acta-item-action">
        {resolved && applies && !puedeSubir && <span className="acta-check" aria-label={t("checklist.lineConfirmed")}>✓</span>}
        {puedeSubir ? (
          <label className="acta-btn is-line">
            <span aria-hidden="true">📷</span>{" "}
            {upload.isPending ? t("checklist.uploading") : photos.length ? t("checklist.addPhoto") : t("checklist.takePhoto")}
            <input type="file" multiple accept="image/*,video/mp4,video/quicktime,video/webm" hidden
              disabled={upload.isPending}
              onChange={(e) => { elegirFotos(e.target.files); e.target.value = ""; }} />
          </label>
        ) : actionable && !resolved && !askingReason && !item.requires_evidence && (
          <button type="button" className="acta-btn is-line" disabled={update.isPending}
            onClick={() => update.mutate({ is_complete: true })}>
            {t("checklist.confirm")}
          </button>
        )}
      </div>
    </li>
  );
}
