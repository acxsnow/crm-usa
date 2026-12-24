import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Trans, useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { PageHeader } from "@/components/ui/PageHeader";
import { FileDrop, HEIC_ACCEPT } from "@/components/FileDrop";
import { useAuth } from "@/features/auth/AuthContext";
import { apiClient } from "@/lib/apiClient";
import { toast } from "@/lib/toast";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import { formatDateWith } from "@/lib/format";
import {
  INSPECTION_FILE_ACCEPT, assignInspectionTechnician, deleteInspectionFile, fetchInspectionFileObjectUrl,
  listInspectionFilesPage, renameInspectionFile, uploadInspectionFile, type ElectricalInspectionFile,
} from "./api";
import { EditableFileName } from "@/components/EditableFileName";
import { PaginationControls } from "@/components/PaginationControls";
import { fileTitle } from "@/lib/fileNames";
import { apiErrorMessage, localISODate, useInstallers } from "./module5Api";
import "./dispatch.css";

/** GPS de mejor esfuerzo para la marca de agua de la foto; sin él, se sube igual. */
function bestEffortCoords(): Promise<{ latitude?: number; longitude?: number }> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({});
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => resolve({}), { timeout: 4000, maximumAge: 60000 });
  });
}

function InspectionFileItem({ f, canDelete, onDelete, onRenamed }:
  { f: ElectricalInspectionFile; canDelete: boolean; onDelete: () => void; onRenamed: () => void }) {
  const { t } = useTranslation("fieldOps");
  const nombre = fileTitle(f, f.is_pdf ? "PDF" : t("electrical.filesTitle"));
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let hecho: string | null = null;
    void fetchInspectionFileObjectUrl(f.id).then((u) => { if (alive) { setUrl(u); hecho = u; } });
    return () => { alive = false; if (hecho) URL.revokeObjectURL(hecho); };
  }, [f.id]);
  return (
    <li className="electrical-file">
      {f.is_pdf
        ? <a className="electrical-file-pdf" href={url ?? undefined} target="_blank" rel="noreferrer">PDF</a>
        : (url
            ? <a href={url} target="_blank" rel="noreferrer">
                <img className="electrical-file-thumb" src={url} alt={nombre} /></a>
            : <span className="electrical-file-thumb is-loading" />)}
      <EditableFileName name={nombre} current={f.display_name} canEdit={canDelete}
        onSave={(v) => renameInspectionFile(f.id, v)} onSaved={onRenamed} />
      {canDelete && (
        <button type="button" className="acta-btn is-quiet" onClick={() => {
          if (window.confirm(t("electrical.filesRemoveConfirm"))) onDelete();
        }}>{t("electrical.filesRemove")}</button>
      )}
    </li>
  );
}

const MAX_INSPECTION_FILES_PER_UPLOAD = 15;
const INSPECTION_FILES_PAGE_SIZE = 12;
const INSPECTIONS_PAGE_SIZE = 10;

/** Evidencias de la inspección: fotos de cualquier formato y PDF. */
function InspectionFiles({ inspectionId, canUpload }: { inspectionId: string; canUpload: boolean }) {
  const { t } = useTranslation("fieldOps");
  const qc = useQueryClient();
  const key = ["electrical-inspection-files", inspectionId];
  const [pagina, setPagina] = useState(1);
  const { data } = useQuery({
    queryKey: [...key, pagina], queryFn: () => listInspectionFilesPage(inspectionId, pagina, INSPECTION_FILES_PAGE_SIZE),
  });
  const [error, setError] = useState<string | null>(null);
  const subir = useMutation({
    mutationFn: async (files: File[]) => {
      for (const f of files) {
        const coords = await bestEffortCoords();
        await uploadInspectionFile(inspectionId, f, coords);
      }
    },
    onSuccess: () => { setError(null); return qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const elegir = (fs: File[]) => {
    if (fs.length > MAX_INSPECTION_FILES_PER_UPLOAD) {
      setError(t("electrical.filesTooMany", { max: MAX_INSPECTION_FILES_PER_UPLOAD }));
      return;
    }
    if (fs.length) { setError(null); subir.mutate(fs); }
  };
  const borrar = useMutation({
    mutationFn: (id: string) => deleteInspectionFile(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
    onError: (e) => toast(apiErrorMessage(e)),
  });
  const files = data?.items ?? [];
  const total = data?.total ?? 0;
  if (!canUpload && total === 0) return null;
  return (
    <section className="electrical-files">
      <h4>{t("electrical.filesTitle")} <span className="annex-count">{total}</span></h4>
      {canUpload && (
        <FileDrop className="annex-drop" accept={`${INSPECTION_FILE_ACCEPT},${HEIC_ACCEPT}`} multiple
          disabled={subir.isPending} onFiles={elegir}>
          <strong>{subir.isPending ? t("electrical.filesUploading") : t("electrical.filesDrop")}</strong>
          <span className="annex-note">{t("electrical.filesAllowed")}</span>
        </FileDrop>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      {files.length > 0 && (
        <ul className="electrical-files-list">
          {files.map((f) => (
            <InspectionFileItem key={f.id} f={f} canDelete={canUpload} onDelete={() => borrar.mutate(f.id)}
              onRenamed={() => qc.invalidateQueries({ queryKey: key })} />
          ))}
        </ul>
      )}
      {total > INSPECTION_FILES_PAGE_SIZE && (
        <PaginationControls page={pagina} pageSize={INSPECTION_FILES_PAGE_SIZE} total={total} onPageChange={setPagina} />
      )}
    </section>
  );
}

/**
 * Inspección eléctrica (cliente, 5 nov 2026): la visita del técnico antes de la
 * instalación que dice si la casa es viable y a qué beneficios aplica. La
 * agenda Administración desde el expediente; el técnico registra el resultado
 * desde «Inspecciones eléctricas».
 */
export interface ElectricalInspection {
  id: string;
  case_id: string | null;
  independent_label: string | null;
  independent_address: string | null;
  case_number: string | null;
  address: string | null;
  customer_name: string | null;
  customer_phone?: string | null;
  can_edit?: boolean;
  archived_at?: string | null;
  technician_user_id: string | null;
  technician_name: string | null;
  scheduled_date: string;
  status: "scheduled" | "done" | "cancelled" | "not_required";
  status_label: string;
  notes: string | null;
  panel_amperage: string | null;
  viability: "adequate" | "needs_upgrade" | "not_viable" | null;
  viability_label: string | null;
  tons: string | null;
  water_heater_eligible: boolean | null;
  induction_eligible: boolean | null;
  result_notes: string | null;
  completed_at: string | null;
  cancel_reason: string | null;
}

const amperajes = (t: TFunction<"fieldOps">): [string, string][] => [["50", "50 A"], ["70", "70 A"], ["100", "100 A"],
  ["125", "125 A"], ["150", "150 A"], ["200", "200 A"], ["other", t("electrical.amperageOther")]];
const VIABILIDAD = ["adequate", "needs_upgrade", "not_viable"] as const;

const caseKey = (caseId: string) => ["electrical-inspections", "case", caseId];
const dia = (iso: string) => formatDateWith(iso, { weekday: "short", day: "numeric", month: "short" });

function Resultado({ ins }: { ins: ElectricalInspection }) {
  const { t } = useTranslation("fieldOps");
  const siNo = (v: boolean | null) => (v === null ? "—" : v ? t("electrical.yes") : t("electrical.no"));
  return (
    <dl className="electrical-result">
      <div><dt>{t("electrical.viabilityLabel")}</dt><dd className={ins.viability === "not_viable" ? "is-bad" : undefined}>{ins.viability_label}</dd></div>
      <div><dt>{t("electrical.panel")}</dt><dd>{amperajes(t).find(([v]) => v === ins.panel_amperage)?.[1] ?? "—"}</dd></div>
      <div><dt>{t("electrical.tons")}</dt><dd>{ins.tons ?? "—"}</dd></div>
      <div><dt>{t("electrical.waterHeater")}</dt><dd>{siNo(ins.water_heater_eligible)}</dd></div>
      <div><dt>{t("electrical.inductionRange")}</dt><dd>{siNo(ins.induction_eligible)}</dd></div>
      {ins.result_notes && <div className="is-wide"><dt>{t("electrical.notes")}</dt><dd>{ins.result_notes}</dd></div>}
    </dl>
  );
}

/** La tarjeta del expediente (revisión): agendar, ver el resultado y cancelar. */
export function CaseElectricalInspection({ caseId, canSchedule }: { caseId: string; canSchedule: boolean }) {
  const { t } = useTranslation("fieldOps");
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: caseKey(caseId),
    queryFn: async () => (await apiClient.get<ElectricalInspection[]>(`/cases/${caseId}/electrical-inspections`)).data,
  });
  const { data: tecnicos } = useInstallers(canSchedule);
  const [tecnico, setTecnico] = useState("");
  const [fecha, setFecha] = useState(localISODate());
  const [notas, setNotas] = useState("");
  const [error, setError] = useState<string | null>(null);
  const refrescar = () => qc.invalidateQueries({ queryKey: ["electrical-inspections"] });
  const agendar = useMutation({
    mutationFn: async () => (await apiClient.post(`/cases/${caseId}/electrical-inspections`, {
      technician_user_id: tecnico, scheduled_date: fecha, notes: notas || null })).data,
    onSuccess: () => { setError(null); setNotas(""); return refrescar(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const cancelar = useMutation({
    mutationFn: async (v: { id: string; reason: string }) =>
      (await apiClient.post(`/electrical-inspections/${v.id}/cancel`, { reason: v.reason })).data,
    onSuccess: refrescar,
    onError: (e) => toast(apiErrorMessage(e)),
  });
  const lista = data ?? [];
  const abierta = lista.find((i) => i.status === "scheduled");
  const ultima = [...lista].reverse().find((i) => i.status === "done");

  return (
    <article className="acta electrical-card">
      <h2>{t("electrical.title")}</h2>
      <p className="review-hint">{t("electrical.hint")}</p>
      {ultima && (
        <>
          {ultima.viability === "not_viable" && (
            <p className="form-error" role="alert">{t("electrical.notViableAlert")}</p>
          )}
          <p className="electrical-meta">{t("electrical.doneBy", { name: ultima.technician_name, date: dia(ultima.scheduled_date) })}</p>
          <Resultado ins={ultima} />
        </>
      )}
      {abierta && (
        <div className="electrical-open">
          <p><Trans i18nKey="electrical.scheduledFor" ns="fieldOps" values={{ date: dia(abierta.scheduled_date), name: abierta.technician_name }} components={{ strong: <strong /> }} /></p>
          {canSchedule && (
            <button type="button" className="acta-btn is-quiet" disabled={cancelar.isPending} onClick={() => {
              const motivo = window.prompt(t("electrical.cancelPrompt"));
              if (motivo) cancelar.mutate({ id: abierta.id, reason: motivo });
            }}>{t("electrical.cancel")}</button>
          )}
        </div>
      )}
      {!abierta && canSchedule && (
        <form className="review-form" onSubmit={(e) => { e.preventDefault(); agendar.mutate(); }}>
          <div className="form-field">
            <label className="form-label" htmlFor="ei-tecnico">{ultima ? t("electrical.scheduleAnother") : t("electrical.technician")}</label>
            <select id="ei-tecnico" required value={tecnico} onChange={(e) => setTecnico(e.target.value)}>
              <option value="">{t("electrical.choose")}</option>
              {(tecnicos ?? []).map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}
            </select>
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="ei-fecha">{t("electrical.date")}</label>
            <input id="ei-fecha" type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="ei-notas">{t("electrical.technicianNotes")} <span className="optional">{t("electrical.optional")}</span></label>
            <input id="ei-notas" value={notas} onChange={(e) => setNotas(e.target.value)} />
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button type="submit" className="acta-btn is-primary" disabled={agendar.isPending || !tecnico}>
            {agendar.isPending ? t("electrical.scheduling") : t("electrical.schedule")}</button>
        </form>
      )}
      {!abierta && !ultima && !canSchedule && <p className="acta-empty">{t("electrical.none")}</p>}
    </article>
  );
}

/** Inspección sin expediente: nombre y dirección propios. `selfOnly`: el técnico
 *  se agenda a sí mismo (sin elegir técnico; el servidor lo asigna). */
function IndependentForm({ onDone, selfOnly }: { onDone: () => void; selfOnly: boolean }) {
  const { t } = useTranslation("fieldOps");
  const qc = useQueryClient();
  const { data: tecnicos } = useInstallers(!selfOnly);
  const [tecnico, setTecnico] = useState("");
  const [fecha, setFecha] = useState(localISODate());
  const [nombre, setNombre] = useState("");
  const [direccion, setDireccion] = useState("");
  const [notas, setNotas] = useState("");
  const [error, setError] = useState<string | null>(null);
  const agendar = useMutation({
    mutationFn: async () => (await apiClient.post("/electrical-inspections", {
      technician_user_id: selfOnly ? undefined : tecnico, scheduled_date: fecha, label: nombre, address: direccion,
      notes: notas || null })).data,
    onSuccess: () => { setError(null); void qc.invalidateQueries({ queryKey: ["electrical-inspections"] }); onDone(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  return (
    <form className="acta review-form" onSubmit={(e) => { e.preventDefault(); agendar.mutate(); }}>
      <h2>{t("electrical.independentTitle")}</h2>
      <div className="form-field">
        <label className="form-label" htmlFor="eii-nombre">{t("electrical.independentName")}</label>
        <input id="eii-nombre" required maxLength={200} value={nombre} onChange={(e) => setNombre(e.target.value)} />
      </div>
      <div className="form-field">
        <label className="form-label" htmlFor="eii-direccion">{t("electrical.independentAddress")}</label>
        <input id="eii-direccion" required maxLength={2000} value={direccion} onChange={(e) => setDireccion(e.target.value)} />
      </div>
      {!selfOnly && (
        <div className="form-field">
          <label className="form-label" htmlFor="eii-tecnico">{t("electrical.technician")}</label>
          <select id="eii-tecnico" required value={tecnico} onChange={(e) => setTecnico(e.target.value)}>
            <option value="">{t("electrical.choose")}</option>
            {(tecnicos ?? []).map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}
          </select>
        </div>
      )}
      <div className="form-field">
        <label className="form-label" htmlFor="eii-fecha">{t("electrical.date")}</label>
        <input id="eii-fecha" type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} />
      </div>
      <div className="form-field">
        <label className="form-label" htmlFor="eii-notas">{t("electrical.technicianNotes")} <span className="optional">{t("electrical.optional")}</span></label>
        <input id="eii-notas" value={notas} onChange={(e) => setNotas(e.target.value)} />
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="acta-actions" style={{ justifyContent: "flex-start" }}>
        <button type="submit" className="acta-btn is-primary" disabled={agendar.isPending || (!selfOnly && !tecnico)}>
          {agendar.isPending ? t("electrical.scheduling") : t("electrical.independentSave")}</button>
        <button type="button" className="acta-btn is-quiet" onClick={onDone}>{t("electrical.independentClose")}</button>
      </div>
    </form>
  );
}

function ResultForm({ ins, onDone }: { ins: ElectricalInspection; onDone: () => void }) {
  const { t } = useTranslation("fieldOps");
  const [viabilidad, setViabilidad] = useState(ins.viability ?? "");
  const [amperaje, setAmperaje] = useState(ins.panel_amperage ?? "");
  const [toneladas, setToneladas] = useState(ins.tons ?? "");
  const [calentador, setCalentador] = useState<boolean | null>(ins.water_heater_eligible);
  const [induccion, setInduccion] = useState<boolean | null>(ins.induction_eligible);
  const [notas, setNotas] = useState(ins.result_notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const guardar = useMutation({
    mutationFn: async () => (await apiClient.post(`/electrical-inspections/${ins.id}/result`, {
      viability: viabilidad, panel_amperage: amperaje || null, tons: toneladas || null,
      water_heater_eligible: calentador, induction_eligible: induccion, result_notes: notas || null })).data,
    onSuccess: () => { setError(null); onDone(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const SiNo = ({ name, value, onChange }: { name: string; value: boolean | null; onChange: (v: boolean) => void }) => (
    <div className="electrical-yesno" role="radiogroup">
      {([[true, t("electrical.yes")], [false, t("electrical.no")]] as [boolean, string][]).map(([v, l]) => (
        <label key={l}><input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} /> {l}</label>
      ))}
    </div>
  );
  return (
    <form className="electrical-form" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <fieldset className="form-field">
        <legend className="form-label">{t("electrical.isViable")}</legend>
        <div className="electrical-yesno">
          {VIABILIDAD.map((v) => (
            <label key={v}><input type="radio" name={`via-${ins.id}`} checked={viabilidad === v} onChange={() => setViabilidad(v)} /> {t(`electrical.viability.${v}`)}</label>
          ))}
        </div>
      </fieldset>
      <div className="form-field">
        <label className="form-label" htmlFor={`amp-${ins.id}`}>{t("electrical.panelAmperage")}</label>
        <select id={`amp-${ins.id}`} value={amperaje} onChange={(e) => setAmperaje(e.target.value)}>
          <option value="">{t("electrical.choose")}</option>
          {amperajes(t).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      <div className="form-field">
        <label className="form-label" htmlFor={`ton-${ins.id}`}>{t("electrical.acTons")}</label>
        <input id={`ton-${ins.id}`} type="number" min="0.5" max="10" step="0.5" inputMode="decimal" value={toneladas}
          onChange={(e) => setToneladas(e.target.value)} />
      </div>
      <fieldset className="form-field">
        <legend className="form-label">{t("electrical.qualifiesWaterHeater")}</legend>
        <SiNo name={`cal-${ins.id}`} value={calentador} onChange={setCalentador} />
      </fieldset>
      <fieldset className="form-field">
        <legend className="form-label">{t("electrical.qualifiesInduction")}</legend>
        <SiNo name={`ind-${ins.id}`} value={induccion} onChange={setInduccion} />
      </fieldset>
      <div className="form-field">
        <label className="form-label" htmlFor={`not-${ins.id}`}>
          {t("electrical.notes")} {viabilidad === "not_viable" ? t("electrical.notesNotViable") : <span className="optional">{t("electrical.optional")}</span>}</label>
        <textarea id={`not-${ins.id}`} rows={3} value={notas} onChange={(e) => setNotas(e.target.value)} />
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="submit" className="acta-btn is-primary" disabled={!viabilidad || guardar.isPending}>
        {guardar.isPending ? t("electrical.saving") : t("electrical.saveResult")}</button>
    </form>
  );
}

/** Despacho asigna el técnico a una inspección que el vendedor dejó sin asignar. */
/** Corregir nombre y dirección de una independiente (pedido de Mariana, 24 dic
 *  2026): quien la creó o Administración, en cualquier estado. Queda en Auditoría. */
function EditIndependent({ ins, onDone }: { ins: ElectricalInspection; onDone: () => void }) {
  const { t } = useTranslation("fieldOps");
  const qc = useQueryClient();
  const [nombre, setNombre] = useState(ins.independent_label ?? "");
  const [direccion, setDireccion] = useState(ins.independent_address ?? "");
  const [error, setError] = useState<string | null>(null);
  const guardar = useMutation({
    mutationFn: async () => (await apiClient.patch(`/electrical-inspections/${ins.id}`,
      { label: nombre, address: direccion })).data,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["electrical-inspections"] }); onDone(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  return (
    <form className="acta review-form electrical-edit" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <div className="form-field">
        <label className="form-label" htmlFor={`eie-nombre-${ins.id}`}>{t("electrical.independentName")}</label>
        <input id={`eie-nombre-${ins.id}`} required maxLength={200} value={nombre} onChange={(e) => setNombre(e.target.value)} />
      </div>
      <div className="form-field">
        <label className="form-label" htmlFor={`eie-direccion-${ins.id}`}>{t("electrical.independentAddress")}</label>
        <input id={`eie-direccion-${ins.id}`} required maxLength={2000} value={direccion} onChange={(e) => setDireccion(e.target.value)} />
      </div>
      <p className="review-hint">{t("electrical.editHint")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="acta-actions" style={{ justifyContent: "flex-start" }}>
        <button type="submit" className="acta-btn is-primary" disabled={guardar.isPending || !nombre.trim() || !direccion.trim()}>
          {guardar.isPending ? t("electrical.editSaving") : t("electrical.editSave")}</button>
        <button type="button" className="acta-btn is-quiet" onClick={onDone}>{t("electrical.editCancel")}</button>
      </div>
    </form>
  );
}

function AssignTechnician({ inspectionId }: { inspectionId: string }) {
  const { t } = useTranslation("fieldOps");
  const qc = useQueryClient();
  const { data: tecnicos } = useInstallers(true);
  const [tecnico, setTecnico] = useState("");
  const asignar = useMutation({
    mutationFn: () => assignInspectionTechnician(inspectionId, tecnico),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["electrical-inspections"] }),
    onError: (e) => toast(apiErrorMessage(e)),
  });
  return (
    <form className="electrical-assign" onSubmit={(e) => { e.preventDefault(); asignar.mutate(); }}>
      <label className="form-label" htmlFor={`asig-${inspectionId}`}>{t("electrical.assignTechnician")}</label>
      <div className="acta-actions" style={{ justifyContent: "flex-start" }}>
        <select id={`asig-${inspectionId}`} required value={tecnico} onChange={(e) => setTecnico(e.target.value)}>
          <option value="">{t("electrical.choose")}</option>
          {(tecnicos ?? []).map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}
        </select>
        <button type="submit" className="acta-btn is-primary" disabled={!tecnico || asignar.isPending}>
          {t("electrical.assign")}</button>
      </div>
    </form>
  );
}

/** «Inspecciones eléctricas»: el técnico ve las suyas; quien despacha, todas. */
export function ElectricalInspectionsPage() {
  const { t } = useTranslation("fieldOps");
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const verExpediente = hasPermission("cases.review");
  // La casa no necesita la visita (1 dic 2026): sale de «Por hacer».
  const puedeDespachar = hasPermission("dispatch.manage");
  // El técnico se autoagenda una inspección independiente (15 dic 2026); quien
  // despacha también agenda, eligiendo el técnico.
  const puedeAgendarIndep = puedeDespachar || hasPermission("electrical_inspections.schedule");
  // Sube y registra evidencias quien registra el resultado: el técnico de la
  // inspección (checklists.complete) o quien despacha.
  const puedeAdjuntar = hasPermission("checklists.complete") || puedeDespachar;
  const noRequiere = useMutation({
    mutationFn: (id: string) => apiClient.post(`/electrical-inspections/${id}/not-required`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["electrical-inspections"] }),
  });
  const archivar = useMutation({
    mutationFn: (v: { id: string; archivar: boolean }) =>
      apiClient.post(`/electrical-inspections/${v.id}/${v.archivar ? "archive" : "unarchive"}`, {}),
    meta: { silent: true },
    onSuccess: (_r, v) => {
      toast(t(v.archivar ? "electrical.archivedToast" : "electrical.unarchivedToast"));
      void qc.invalidateQueries({ queryKey: ["electrical-inspections"] });
    },
    onError: (e) => toast(apiErrorMessage(e)),
  });
  // El buscador general llega con ?q= y ?status=all (22 dic 2026).
  const [params] = useSearchParams();
  const [estado, setEstado] = useState(() => {
    const s = params.get("status");
    return s === "all" ? "" : s ?? "scheduled";
  });
  const [texto, setTexto] = useState(() => params.get("q") ?? "");
  const [buscar, setBuscar] = useState(() => (params.get("q") ?? "").trim());
  const [pagina, setPagina] = useState(1);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [nuevaIndep, setNuevaIndep] = useState(false);
  const [editando, setEditando] = useState<string | null>(null);
  // Si el buscador general vuelve a abrir esta pantalla con otra búsqueda.
  const qUrl = params.get("q");
  const statusUrl = params.get("status");
  useEffect(() => {
    if (qUrl === null) return;
    setTexto(qUrl);
    setBuscar(qUrl.trim());
    setEstado(statusUrl === "all" ? "" : statusUrl ?? "scheduled");
    setPagina(1);
  }, [qUrl, statusUrl]);
  // Espera a que se deje de escribir: una consulta por búsqueda, no por letra.
  useEffect(() => {
    const id = window.setTimeout(() => { setBuscar(texto.trim()); setPagina(1); }, 350);
    return () => window.clearTimeout(id);
  }, [texto]);
  // Por páginas: cada tarjeta carga sus fotos, así que no se piden cientos a la vez.
  const { data, isLoading, isFetching } = useQuery({
    queryKey: ["electrical-inspections", "list", estado, buscar, pagina],
    queryFn: async () => {
      const r = await apiClient.get<ElectricalInspection[]>("/electrical-inspections",
        { params: { status: estado && estado !== "archived" ? estado : undefined,
                    archived: estado === "archived" || undefined, q: buscar || undefined, limit: INSPECTIONS_PAGE_SIZE,
                    offset: (pagina - 1) * INSPECTIONS_PAGE_SIZE } });
      return { items: r.data, total: Number(r.headers["x-total-count"] ?? r.data.length) };
    },
    placeholderData: keepPreviousData,
  });
  const lista = data?.items;
  return (
    <div className="electrical-page">
      <PageHeader eyebrow={t("electrical.eyebrow")} title={t("electrical.pageTitle")}
        description={t("electrical.pageDescription")} />
      <div className="notices-toolbar">
        <input type="search" className="electrical-search" aria-label={t("electrical.searchAria")}
          aria-describedby="electrical-search-hint" placeholder={t("electrical.searchPlaceholder")} value={texto} maxLength={100}
          onChange={(e) => setTexto(e.target.value)} />
        <select aria-label={t("electrical.statusAria")} value={estado}
          onChange={(e) => { setEstado(e.target.value); setPagina(1); }}>
          <option value="scheduled">{t("electrical.toDo")}</option><option value="done">{t("electrical.donePlural")}</option>
          <option value="cancelled">{t("electrical.canceledPlural")}</option><option value="not_required">{t("electrical.notRequiredPlural")}</option><option value="">{t("electrical.allPlural")}</option>
          {puedeDespachar && <option value="archived">{t("electrical.archivedPlural")}</option>}
        </select>
        {puedeAgendarIndep && !nuevaIndep && (
          <button type="button" className="acta-btn is-quiet" onClick={() => setNuevaIndep(true)}>
            {t("electrical.scheduleIndependent")}</button>
        )}
      </div>
      {/* Qué se puede buscar, a la vista (22 dic 2026): quien busca no sabía
          por qué dato hacerlo. */}
      <p id="electrical-search-hint" className="electrical-search-hint">{t("electrical.searchHint")}</p>
      {nuevaIndep && <IndependentForm selfOnly={!puedeDespachar} onDone={() => setNuevaIndep(false)} />}
      {isLoading && <p className="acta-empty">{t("electrical.loading")}</p>}
      {lista?.length === 0 && !isFetching && (
        <p className="acta-empty">{buscar ? t(estado ? "electrical.emptySearchInStatus" : "electrical.emptySearch", { q: buscar }) : t("electrical.emptyFilter")}</p>
      )}
      <ul className={`electrical-list${isFetching ? " is-loading" : ""}`} aria-busy={isFetching}>
        {(lista ?? []).map((i) => (
          <li key={i.id} className="acta electrical-item">
            <header>
              <div>
                <strong>{i.customer_name ?? i.independent_label ?? i.case_number}</strong>
                <span>{i.address}</span>
                {i.customer_phone && (
                  <span><a href={`tel:${i.customer_phone}`} aria-label={t("electrical.callCustomer", { phone: i.customer_phone })}>
                    {i.customer_phone}</a></span>
                )}
                <span>{dia(i.scheduled_date)} · {i.technician_name ?? t("electrical.unassigned")} · {i.case_number ?? t("electrical.independentTag")}</span>
              </div>
              <div className="electrical-head-side">
                <span className={`electrical-chip is-${i.status}`}>{i.status_label}</span>
                {i.can_edit && editando !== i.id && (
                  <button type="button" className="acta-btn is-quiet electrical-edit-btn" onClick={() => setEditando(i.id)}
                    aria-label={t("electrical.editAria", { name: i.independent_label })}>{t("electrical.edit")}</button>
                )}
                {/* Archivar: solo limpia la lista, en cualquier estado (24 dic 2026). */}
                {puedeDespachar && (
                  <button type="button" className="acta-btn is-quiet electrical-edit-btn" disabled={archivar.isPending}
                    onClick={async () => {
                      // Agendada: el técnico deja de verla en su lista; se confirma antes.
                      if (!i.archived_at && i.status === "scheduled" && !(await confirmAction({
                        title: t("electrical.archiveScheduledTitle"), message: t("electrical.archiveScheduledMessage"),
                        confirmLabel: t("electrical.archive"),
                      }))) return;
                      archivar.mutate({ id: i.id, archivar: !i.archived_at });
                    }}>
                    {i.archived_at ? t("electrical.unarchive") : t("electrical.archive")}</button>
                )}
              </div>
            </header>
            {editando === i.id && <EditIndependent ins={i} onDone={() => setEditando(null)} />}
            {i.notes && <p className="review-hint">{i.notes}</p>}
            {i.status === "done" && <Resultado ins={i} />}
            {i.status === "cancelled" && <p className="review-hint">{t("electrical.canceledReason", { reason: i.cancel_reason })}</p>}
            {i.status === "not_required" && i.cancel_reason && <p className="review-hint">{i.cancel_reason}</p>}
            {i.status !== "cancelled" && i.status !== "not_required" && (abierta === i.id
              ? <ResultForm ins={i} onDone={() => { setAbierta(null); void qc.invalidateQueries({ queryKey: ["electrical-inspections"] }); }} />
              : (
                <>
                  {i.status === "scheduled" && !i.technician_user_id && puedeDespachar && (
                    <AssignTechnician inspectionId={i.id} />
                  )}
                  <div className="acta-actions" style={{ justifyContent: "flex-start" }}>
                    {puedeAdjuntar && i.technician_user_id && (
                      <button type="button" className="acta-btn is-primary" onClick={() => setAbierta(i.id)}>
                        {i.status === "done" ? t("electrical.fixResult") : t("electrical.recordResult")}</button>
                    )}
                    {i.status === "scheduled" && puedeDespachar && (
                      <button type="button" className="acta-btn is-quiet" disabled={noRequiere.isPending}
                        onClick={() => { if (window.confirm(t("electrical.notRequiredConfirm"))) noRequiere.mutate(i.id); }}>
                        {t("electrical.notRequired")}</button>
                    )}
                    {verExpediente && i.case_id && <Link className="acta-btn is-quiet" to={`/cases/${i.case_id}/review`}>{t("electrical.viewProject")}</Link>}
                  </div>
                </>
              ))}
            <InspectionFiles inspectionId={i.id} canUpload={puedeAdjuntar && i.status !== "cancelled"} />
          </li>
        ))}
      </ul>
      {data && <PaginationControls page={pagina} pageSize={INSPECTIONS_PAGE_SIZE} total={data.total} onPageChange={setPagina} />}
    </div>
  );
}
