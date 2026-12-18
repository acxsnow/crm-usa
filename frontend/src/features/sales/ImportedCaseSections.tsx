import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatDateTime as fecha } from "@/lib/format";

import { PaginationControls } from "@/components/PaginationControls";
import { EditableFileName } from "@/components/EditableFileName";
import { useAuth } from "@/features/auth/AuthContext";
import { listPrograms } from "@/features/programs/api";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import {
  thumbBlobUrl,
  importedKeys,
  renameCaseFile,
  openCaseFile,
  setImportedProgram,
  type ImportedFile,
  type ImportedNote,
} from "./api";

const PAGINA_ARCHIVOS = 12;
const PAGINA_NOTAS = 10;



/** Etiqueta que marca un expediente traído de CompanyCam. */
export function ImportedBadge() {
  const { t } = useTranslation("sales");
  return <span className="billing-chip is-withdrawn">{t("common.importedBadge")}</span>;
}

/**
 * Programa de un expediente importado. Administración lo elige aquí (el
 * expediente sigue «En espera» o «Cerrado»; solo se le asigna el programa).
 */
export function ImportedProgram({ caseId, programId, canEdit, onDone }: {
  caseId: string; programId: string | null; canEdit: boolean; onDone: () => void;
}) {
  const { t } = useTranslation("sales");
  const queryClient = useQueryClient();
  const { data: programas } = useQuery({ queryKey: ["board-programs"], queryFn: listPrograms, staleTime: 5 * 60 * 1000, enabled: canEdit });
  const [elegido, setElegido] = useState(programId ?? "");
  const [error, setError] = useState<string | null>(null);
  const guardar = useMutation({
    mutationFn: () => setImportedProgram(caseId, elegido),
    onSuccess: () => {
      setError(null);
      queryClient.invalidateQueries({ queryKey: ["case-programs-detail", caseId] });
      onDone();
    },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  if (!canEdit) return null;
  return (
    <section className="review-section imp-program" aria-labelledby="imp-program">
      <h2 id="imp-program">{t("imported.primaryProgram")}</h2>
      <p className="acta-note">{t("imported.fromCompanycam")} {programId ? t("imported.canChange") : t("imported.pickProgram")}{t("imported.stageUnchanged")}</p>
      <div className="imp-program-row">
        <select aria-label={t("imported.program")} value={elegido} onChange={(e) => setElegido(e.target.value)}>
          <option value="">{t("imported.noProgram")}</option>
          {(programas ?? []).filter((p) => p.active || p.id === programId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button type="button" className="acta-btn is-primary" disabled={!elegido || elegido === programId || guardar.isPending}
          onClick={() => guardar.mutate()}>
          {guardar.isPending ? t("common.saving") : t("imported.saveProgram")}
        </button>
      </div>
      {error && <p className="form-error-text" role="alert">{error}</p>}
    </section>
  );
}

/** Miniatura que solo se pide cuando entra en pantalla (cientos de fotos por expediente). */
function MiniaturaPerezosa({ file }: { file: ImportedFile }) {
  const { t } = useTranslation("sales");
  const esImagen = (file.mime_type ?? "").startsWith("image/");
  const caja = useRef<HTMLButtonElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!esImagen || !caja.current) return;
    const obs = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { setVisible(true); obs.disconnect(); } },
      { rootMargin: "200px" });
    obs.observe(caja.current);
    return () => obs.disconnect();
  }, [esImagen]);
  useEffect(() => {
    if (!visible) return;
    let vivo = true;
    let obj: string | null = null;
    thumbBlobUrl(file.id).then((u) => { obj = u; if (vivo) setUrl(u); }).catch(() => undefined);
    return () => { vivo = false; if (obj) URL.revokeObjectURL(obj); };
  }, [visible, file.id]);
  return (
    <button ref={caja} type="button" className="imp-thumb" onClick={() => openCaseFile(file.id)}
      aria-label={t("imported.viewFile", { name: file.label ?? file.original_filename ?? t("common.file") })}>
      {esImagen ? (url ? <img src={url} alt="" loading="lazy" /> : <span className="is-loading" />)
        : <span>{file.mime_type === "application/pdf" ? "PDF" : t("imported.fileGeneric")}</span>}
    </button>
  );
}

/** Fotos y documentos importados, en cuadrícula paginada de 12. */
export function ImportedFiles({ caseId }: { caseId: string }) {
  const { t } = useTranslation("sales");
  const lista = usePaginatedQuery<ImportedFile>({
    key: importedKeys.files(caseId), path: `/cases/${caseId}/imported-files`, pageSize: PAGINA_ARCHIVOS,
  });
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const puedeRenombrar = hasPermission("cases.review") || hasPermission("documents.manage") || hasPermission("cases.create");
  return (
    <section className="review-section" aria-labelledby="imp-files">
      <div className="review-section-head">
        <h2 id="imp-files">{t("imported.filesTitle")}</h2>
        <span className="review-tally"><span className="billing-chip is-preparing">{t("imported.total", { count: lista.total })}</span></span>
      </div>
      {!lista.isLoading && lista.total === 0 && <p className="acta-empty">{t("imported.noFiles")}</p>}
      <ul className="imp-grid">
        {lista.items.map((f) => (
          <li key={f.id} className="imp-card">
            <MiniaturaPerezosa file={f} />
            <div className="imp-card-body">
              <EditableFileName name={f.label ?? f.original_filename ?? (f.kind === "photo" ? t("imported.photo") : t("imported.document"))}
                current={f.label} canEdit={puedeRenombrar} onSave={(v) => renameCaseFile(f.id, v)}
                onSaved={() => qc.invalidateQueries({ queryKey: importedKeys.files(caseId) })} />
              {f.author_name && <small>{f.author_name}</small>}
              {f.captured_at && <small>{fecha(f.captured_at)}</small>}
              {f.latitude != null && f.longitude != null && <small>{f.latitude.toFixed(4)}, {f.longitude.toFixed(4)}</small>}
              {f.tags.length > 0 && <span className="imp-tags">{f.tags.map((tag) => <span key={tag} className="billing-chip is-withdrawn">{tag}</span>)}</span>}
              <button type="button" className="acta-btn is-line" onClick={() => openCaseFile(f.id)}>{t("common.view")}</button>
            </div>
          </li>
        ))}
      </ul>
      <PaginationControls {...lista.controls} />
    </section>
  );
}

/** Bloc de notas, comentarios y listas de CompanyCam. */
export function ImportedNotes({ caseId }: { caseId: string }) {
  const { t } = useTranslation("sales");
  const lista = usePaginatedQuery<ImportedNote>({
    key: importedKeys.notes(caseId), path: `/cases/${caseId}/notes`, pageSize: PAGINA_NOTAS,
  });
  return (
    <section className="review-section" aria-labelledby="imp-notes">
      <h2 id="imp-notes">{t("imported.notesTitle")}</h2>
      {!lista.isLoading && lista.total === 0 && <p className="acta-empty">{t("imported.noNotes")}</p>}
      <ul className="imp-notes">
        {lista.items.map((n) => (
          <li key={n.id} className="imp-note">
            <div className="imp-note-head">
              <span className="billing-chip is-withdrawn">{t(`imported.noteKind.${n.kind}`)}</span>
              <small>{[n.author_name, n.occurred_at ? fecha(n.occurred_at) : null].filter(Boolean).join(" · ")}</small>
            </div>
            <p className="imp-note-body">{n.body}</p>
          </li>
        ))}
      </ul>
      <PaginationControls {...lista.controls} />
    </section>
  );
}
