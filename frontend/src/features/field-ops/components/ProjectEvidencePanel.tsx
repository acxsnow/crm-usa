import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FileDrop, HEIC_ACCEPT } from "@/components/FileDrop";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { DOCUMENT_ACCEPT, deleteEvidence, fetchEvidenceObjectUrl, listProjectEvidencePage, renameEvidence, uploadEvidence } from "../api";
import { EditableFileName } from "@/components/EditableFileName";
import { cardTitle, downloadName, fileTitle, saveAs } from "@/lib/fileNames";
import { apiErrorMessage, useFieldCatalogs } from "../module5Api";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import { useAuth } from "@/features/auth/AuthContext";
import { CameraIcon, ClockIcon, PinIcon, VideoIcon } from "./icons";
import { PaginationControls } from "@/components/PaginationControls";
import { formatDateTime, formatDateTimeWith } from "@/lib/format";
import { type Evidence, type EvidenceCategory } from "@/types/fieldOps";

const EVIDENCE_PAGE_SIZE = 12;
// Tope por tanda de subida (14 dic 2026, pedido del cliente): hasta 30 archivos
// y de esos máximo 10 videos. El tope por obra sigue siendo 500 en el servidor.
const MAX_FILES_PER_UPLOAD = 30;
const MAX_VIDEOS_PER_UPLOAD = 10;
/** Las que aceptan PDF (mismo conjunto que `DOCUMENT_EVIDENCE_CATEGORIES` del servidor). */
const DOCUMENT_CATEGORIES = new Set(["permit_signed", "signed_paperwork", "permit_filed", "permit_application", "other_document"]);

const esPdf = (ev: Evidence) => ev.mime_type === "application/pdf";

/** ¿Puede cambiarle el nombre a un archivo de la obra? Quien sube archivos a
 * la obra: el técnico (el servidor revisa que la trabaje) o la oficina. */
export function useCanRenameEvidence(): boolean {
  const { hasPermission } = useAuth();
  return hasPermission("evidence.create") || hasPermission("permits.manage") || hasPermission("projects.update");
}

/** Renombra y refresca todas las listas de archivos de la obra. */
function useRenameEvidence(evidence: Evidence) {
  const queryClient = useQueryClient();
  return async (valor: string | null) => {
    const hecho = await renameEvidence(evidence.id, valor);
    await queryClient.invalidateQueries({ queryKey: ["project-evidence", evidence.project_id], exact: false });
    return hecho;
  };
}

export function EvidenceViewer({ evidence, onClose, onDeleted }: {
  evidence: Evidence; onClose: () => void; onDeleted: () => void;
}) {
  const { t } = useTranslation("fieldOps");
  const { data: categoryLabels } = useFieldCatalogs();
  // D-014: quitar una evidencia es de `evidence.delete` (Administrador).
  const puedeQuitar = useAuth().hasPermission("evidence.delete");
  const [errorQuitar, setErrorQuitar] = useState<string | null>(null);
  const quitar = useMutation({
    mutationFn: () => deleteEvidence(evidence.id),
    onSuccess: onDeleted,
    onError: (err) => setErrorQuitar(apiErrorMessage(err)),
    meta: { successMessage: t("evidence.removed") },
  });
  const [url, setUrl] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const puedeRenombrar = useCanRenameEvidence();
  const renombrar = useRenameEvidence(evidence);
  // El visor recibe una copia: el nombre nuevo se guarda aquí para verlo sin cerrarlo.
  const [nombrePuesto, setNombrePuesto] = useState(evidence.display_name ?? null);
  const categoriaVisor = categoryLabels?.evidence_categories[evidence.category] ?? evidence.category;
  const titulo = fileTitle({ ...evidence, display_name: nombrePuesto }, t("evidence.default"));
  const isVideo = evidence.mime_type?.startsWith("video/");
  // Ampliar la foto con pellizco (pinch), doble toque y rueda del ratón, además
  // de los botones −/+ (14 dic 2026: «las fotos no dejan ampliar»).
  const ZOOM_MIN = 1, ZOOM_MAX = 4;
  const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
  const punteros = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);
  const dist2 = () => {
    const [a, b] = [...punteros.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const onPointerDown = (e: React.PointerEvent) => {
    punteros.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (punteros.current.size === 2) pinch.current = { dist: dist2(), zoom };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!punteros.current.has(e.pointerId)) return;
    punteros.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (punteros.current.size === 2 && pinch.current) {
      const d = dist2();
      if (pinch.current.dist > 0) setZoom(clampZoom(pinch.current.zoom * (d / pinch.current.dist)));
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    punteros.current.delete(e.pointerId);
    if (punteros.current.size < 2) pinch.current = null;
  };

  useEffect(() => {
    let active = true;
    fetchEvidenceObjectUrl(evidence.id).then((value) => { if (active) setUrl(value); }).catch(() => undefined);
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      active = false;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [evidence.id, onClose]);

  return (
    <div
      className="evidence-viewer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t("evidence.viewerAria")}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="evidence-viewer">
        <header className="evidence-viewer-header">
          <div>
            <EditableFileName name={titulo} current={nombrePuesto} canEdit={puedeRenombrar}
              onSave={async (v) => { const r = await renombrar(v); setNombrePuesto(r.display_name ?? null); }} />
            <small>
              {categoriaVisor}
              {" · "}
              {evidence.watermarked ? t("evidence.watermarked") : t("evidence.noWatermark")}
            </small>
          </div>
          <button type="button" className="evidence-viewer-close" onClick={onClose} aria-label={t("evidence.closeViewer")}>×</button>
        </header>
        <div className="evidence-viewer-stage">
          {url ? (
            esPdf(evidence)
              ? <object data={url} type="application/pdf" className="evidence-viewer-pdf" aria-label={titulo}>
                  <a className="acta-btn" href={url} target="_blank" rel="noreferrer">{t("evidence.openPdf")}</a>
                </object>
              : isVideo
              ? <video controls autoPlay preload="metadata" src={url} />
              : <img src={url} alt={titulo || t("evidence.zoomedAlt")}
                  className="evidence-zoom-img" style={{ transform: `scale(${zoom})`, touchAction: "none" }}
                  draggable={false}
                  onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2.5))}
                  onWheel={(e) => setZoom((z) => clampZoom(z - e.deltaY * 0.002))}
                  onPointerDown={onPointerDown} onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp} onPointerCancel={onPointerUp} />
          ) : (
            <div className="evidence-placeholder">{t("evidence.loading")}</div>
          )}
        </div>
        <footer className="evidence-viewer-footer">
          {esPdf(evidence) && url && (
            <a className="acta-btn" href={url} target="_blank" rel="noreferrer">{t("evidence.openPdf")}</a>
          )}
          {url && (
            <button type="button" className="acta-btn is-quiet"
              onClick={() => saveAs(url, downloadName({ ...evidence, display_name: nombrePuesto }, categoriaVisor))}>
              {t("files.download")}
            </button>
          )}
          {!isVideo && !esPdf(evidence) && (
            <div className="evidence-zoom-controls">
              <button type="button" onClick={() => setZoom((value) => clampZoom(value - 0.25))}>−</button>
              <span>{Math.round(zoom * 100)}%</span>
              <button type="button" onClick={() => setZoom((value) => clampZoom(value + 0.25))}>+</button>
              <button type="button" onClick={() => setZoom(1)}>{t("evidence.reset")}</button>
            </div>
          )}
          {puedeQuitar && (
            <button type="button" className="acta-btn is-quiet" disabled={quitar.isPending}
              onClick={async () => {
                setErrorQuitar(null);
                const ok = await confirmAction({
                  title: t("evidence.removeTitle"),
                  message: t("evidence.removeMessage"),
                  confirmLabel: t("evidence.remove"), cancelLabel: t("evidence.keep"),
                });
                if (ok) quitar.mutate();
              }}>{t("evidence.removeButton")}</button>
          )}
          {errorQuitar && <p className="form-error" role="alert">{errorQuitar}</p>}
          <div className="evidence-watermark-detail">
            <strong>{t("evidence.stampTitle")}</strong>
            <span>{evidence.latitude != null && evidence.longitude != null ? t("evidence.gps", { coords: `${evidence.latitude.toFixed(6)}, ${evidence.longitude.toFixed(6)}` }) : t("evidence.gpsNA")}</span>
            <span>{evidence.captured_at ? t("evidence.dateLine", { date: formatDateTime(evidence.captured_at) }) : t("evidence.dateNA")}</span>
          </div>
        </footer>
      </div>
    </div>
  );
}

export function EvidenceCard({ evidence, onOpen }: { evidence: Evidence; onOpen: (evidence: Evidence) => void }) {
  const { t } = useTranslation("fieldOps");
  const { data: categoryLabels } = useFieldCatalogs();
  const [url, setUrl] = useState<string | null>(null);
  const isVideo = evidence.mime_type?.startsWith("video/");

  useEffect(() => {
    let active = true;
    fetchEvidenceObjectUrl(evidence.id).then((value) => { if (active) setUrl(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [evidence.id]);

  const categoria = categoryLabels?.evidence_categories[evidence.category] ?? evidence.category;
  const titulo = cardTitle(evidence, categoria);
  const cuando = evidence.captured_at ?? evidence.created_at;
  const puedeRenombrar = useCanRenameEvidence();
  const renombrar = useRenameEvidence(evidence);

  return (
    <figure className="annex-thumb">
      <button type="button" className="annex-thumb-img" onClick={() => onOpen(evidence)} aria-label={t("evidence.viewAria", { label: titulo })}>
        {esPdf(evidence) ? <span className="annex-thumb-pdf">PDF</span>
          : url ? (isVideo ? <video muted preload="metadata" src={url} /> : <img src={url} alt={categoria} />) : <span className="annex-thumb-loading">{t("evidence.thumbLoading")}</span>}
        {isVideo && <span className="annex-thumb-play" aria-hidden="true">▶</span>}
      </button>
      <figcaption>
        <EditableFileName name={titulo} current={evidence.display_name} canEdit={puedeRenombrar} onSave={renombrar} />
        <span><ClockIcon size={11} /> {formatDateTimeWith(cuando, { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}</span>
        <span><PinIcon size={11} /> {evidence.latitude != null && evidence.longitude != null ? `${evidence.latitude.toFixed(4)}, ${evidence.longitude.toFixed(4)}` : t("evidence.noGps")}</span>
      </figcaption>
    </figure>
  );
}

interface ProjectEvidencePanelProps {
  projectId: string;
  canUpload: boolean;
  geoStatus: "idle" | "requesting" | "granted" | "denied";
  coords: { latitude: number; longitude: number } | null;
}

export function ProjectEvidencePanel({ projectId, canUpload, geoStatus, coords }: ProjectEvidencePanelProps) {
  const { t } = useTranslation("fieldOps");
  const queryClient = useQueryClient();
  const { data: catalogs } = useFieldCatalogs();
  const [evidencePage, setEvidencePage] = useState(1);
  const [selectedEvidence, setSelectedEvidence] = useState<Evidence | null>(null);
  const [category, setCategory] = useState<EvidenceCategory>("additional_photo");
  const [files, setFiles] = useState<File[]>([]);

  const { data: evidenceData } = useQuery({
    queryKey: ["project-evidence", projectId, evidencePage],
    queryFn: () => listProjectEvidencePage(projectId, evidencePage, EVIDENCE_PAGE_SIZE),
  });
  const evidence = evidenceData?.items ?? [];

  const [uploadError, setUploadError] = useState<string | null>(null);
  const [subidos, setSubidos] = useState(0);
  // Varios archivos a la vez (5 dic 2026, Mariana: «que se puedan subir
  // bastantes cosas»), uno detrás de otro para no saturar la señal. Si uno
  // falla, se para ahí y quedan en la lista los que faltan.
  const uploadMutation = useMutation({
    mutationFn: async () => {
      setSubidos(0);
      for (const f of files) {
        try {
          await uploadEvidence(projectId, f, { category, latitude: coords?.latitude, longitude: coords?.longitude });
        } catch (err) {
          throw new Error(`${f.name}: ${apiErrorMessage(err)}`);
        }
        setFiles((resto) => resto.filter((x) => x !== f));
        setSubidos((n) => n + 1);
      }
    },
    meta: { silent: true },
    onSuccess: () => setUploadError(null),
    // Antes no se mostraba nada y parecía que «Subir evidencia» no hacía nada
    // (5 dic 2026: un PDF en «Fotos adicionales»).
    onError: (err) => setUploadError(err instanceof Error ? err.message : apiErrorMessage(err)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["project-evidence", projectId], exact: false }),
  });

  // Un PDF solo entra en las categorías de documentos: si la elegida no lo
  // acepta, se pasa sola a «Documentos adicionales».
  const elegirArchivos = (fs: File[]) => {
    if (fs.length > MAX_FILES_PER_UPLOAD) {
      setFiles([]);
      setUploadError(t("evidence.tooManyFiles", { max: MAX_FILES_PER_UPLOAD }));
      return;
    }
    const videos = fs.filter((f) => f.type.startsWith("video/")).length;
    if (videos > MAX_VIDEOS_PER_UPLOAD) {
      setFiles([]);
      setUploadError(t("evidence.tooManyVideos", { max: MAX_VIDEOS_PER_UPLOAD }));
      return;
    }
    setFiles(fs);
    setUploadError(null);
    const hayPdf = fs.some((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
    if (hayPdf && !DOCUMENT_CATEGORIES.has(category)) setCategory("other_document");
  };
  const total = files.length + (uploadMutation.isPending ? subidos : 0);

  return (
    <section className="annex-section" aria-labelledby="anexo-evidencias">
      <div className="annex-section-head">
        <h3 id="anexo-evidencias">{t("evidence.title")}</h3>
        <span className="annex-count">{t("evidence.count", { count: evidenceData?.total ?? 0 })}</span>
      </div>
      <p className="acta-lead">{t("evidence.lead")}</p>

      {canUpload && (
        <form
          className="annex-evidence"
          onSubmit={(e) => {
            e.preventDefault();
            if (files.length) uploadMutation.mutate();
          }}
        >
          <FileDrop className={`annex-drop ${files.length ? "has-file" : ""}`} accept={`${DOCUMENT_ACCEPT},${HEIC_ACCEPT}`}
            multiple onFiles={elegirArchivos} disabled={uploadMutation.isPending}>
            <strong>
              {files.length === 0 ? t("evidence.drop")
                : files.length === 1 ? files[0].name
                  : t("evidence.selectedFiles", { count: files.length })}
            </strong>
            <span className="annex-drop-icons"><CameraIcon size={26} /> <span>{t("evidence.or")}</span> <VideoIcon size={26} /></span>
          </FileDrop>

          <div className="annex-evidence-controls">
            <label htmlFor="evidencia-categoria" className="visually-hidden">{t("evidence.category")}</label>
            <select id="evidencia-categoria" value={category} onChange={(e) => setCategory(e.target.value)}>
              {Object.entries(catalogs?.evidence_categories ?? {}).map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </select>
            <button type="submit" className="acta-btn is-primary" disabled={!files.length || uploadMutation.isPending}>
              {uploadMutation.isPending ? t("evidence.uploadingProgress", { done: subidos + 1, total }) : t("evidence.upload")}
            </button>
          </div>
          <p className="annex-note">
            {DOCUMENT_CATEGORIES.has(category) ? t("evidence.allowedDocs") : t("evidence.allowedPhotos")}
          </p>
          {uploadError && <p className="form-error" role="alert">{uploadError}</p>}
        </form>
      )}

      <p className="annex-note">
        <PinIcon size={14} />{" "}
        {geoStatus === "denied"
          ? t("evidence.gpsDenied")
          : t("evidence.gpsAuto")}
      </p>

      <div className="annex-thumbs">
        {evidence.length > 0
          ? evidence.map((ev) => <EvidenceCard key={ev.id} evidence={ev} onOpen={setSelectedEvidence} />)
          : <p className="acta-empty">{t("evidence.none")}</p>}
      </div>

      {selectedEvidence && (
        <EvidenceViewer evidence={selectedEvidence} onClose={() => setSelectedEvidence(null)}
          onDeleted={() => {
            setSelectedEvidence(null);
            queryClient.invalidateQueries({ queryKey: ["project-evidence", projectId], exact: false });
            queryClient.invalidateQueries({ queryKey: ["project-checklist", projectId], exact: false });
          }} />
      )}
      {evidenceData && evidenceData.total > EVIDENCE_PAGE_SIZE && (
        <PaginationControls page={evidencePage} pageSize={EVIDENCE_PAGE_SIZE} total={evidenceData.total} onPageChange={setEvidencePage} />
      )}
    </section>
  );
}
