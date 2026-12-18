import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";

import { EditableFileName } from "@/components/EditableFileName";
import { PaginationControls } from "@/components/PaginationControls";
import { useAuth } from "@/features/auth/AuthContext";
import { fileBlobUrl, listCaseFilesPage, openCaseFile, renameCaseFile, type CaseFileRow } from "@/features/sales/api";
import { downloadName, fileTitle, saveAs } from "@/lib/fileNames";
import { formatDateTimeWith } from "@/lib/format";
import { type Evidence } from "@/types/fieldOps";
import { fetchEvidenceObjectUrl, listProjectEvidencePage, renameEvidence } from "../api";
import { useFieldCatalogs } from "../module5Api";
import { EvidenceCard, EvidenceViewer, useCanRenameEvidence } from "./ProjectEvidencePanel";

/**
 * Todos los archivos de la obra en un solo lugar, como la pestaña «Documentos»
 * de CompanyCam (pedido del cliente, 16 dic 2026): fotos, documentos y lo que
 * subió el vendedor en el expediente, con su nombre editable, búsqueda y
 * descarga. Subir sigue en cada paso de la obra, que es donde se clasifica.
 *
 * Carga: va cerrada y no pide nada hasta que se abre; cada pestaña pide una
 * página a la vez (paginada en el servidor) y solo trae miniaturas de la
 * página que se ve.
 */
const PHOTOS_PAGE = 12;
const DOCS_PAGE = 20;

type Tab = "photos" | "documents" | "case";

const fecha = (iso?: string | null) => iso
  ? formatDateTimeWith(iso, { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  : "";

const tamano = (bytes?: number | null) => {
  if (!bytes) return "";
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

export function ProjectFilesView({ projectId, caseId }: { projectId: string; caseId?: string | null }) {
  const { t } = useTranslation("fieldOps");
  const [abierta, setAbierta] = useState(false);
  return (
    <details className="annex-section files-view" onToggle={(e) => setAbierta(e.currentTarget.open)}>
      <summary className="annex-section-head">
        <h3>{t("files.title")}</h3>
        <span className="acta-btn is-line">{abierta ? t("files.hide") : t("files.show")}</span>
      </summary>
      <p className="acta-lead">{t("files.lead")}</p>
      {abierta && <FilesBody projectId={projectId} caseId={caseId} />}
    </details>
  );
}

function FilesBody({ projectId, caseId }: { projectId: string; caseId?: string | null }) {
  const { t } = useTranslation("fieldOps");
  const { hasPermission } = useAuth();
  const veExpediente = Boolean(caseId) && (hasPermission("cases.read_all") || hasPermission("cases.read_own"));
  const [tab, setTab] = useState<Tab>("documents");
  const [texto, setTexto] = useState("");
  const [q, setQ] = useState("");
  const [paginas, setPaginas] = useState<Record<Tab, number>>({ photos: 1, documents: 1, case: 1 });
  // Busca cuando se deja de escribir, no con cada tecla.
  useEffect(() => {
    const id = window.setTimeout(() => { setQ(texto.trim()); setPaginas({ photos: 1, documents: 1, case: 1 }); }, 350);
    return () => window.clearTimeout(id);
  }, [texto]);
  const irA = (p: number) => setPaginas((x) => ({ ...x, [tab]: p }));

  const fotos = useQuery({
    queryKey: ["project-evidence", projectId, "files", "photo", paginas.photos, q],
    queryFn: () => listProjectEvidencePage(projectId, paginas.photos, PHOTOS_PAGE, { kind: "photo", q }),
    placeholderData: keepPreviousData,
  });
  const docs = useQuery({
    queryKey: ["project-evidence", projectId, "files", "document", paginas.documents, q],
    queryFn: () => listProjectEvidencePage(projectId, paginas.documents, DOCS_PAGE, { kind: "document", q }),
    placeholderData: keepPreviousData,
  });
  const delCaso = useQuery({
    queryKey: ["case-files", caseId, paginas.case, q],
    queryFn: () => listCaseFilesPage(caseId as string, paginas.case, DOCS_PAGE, { q }),
    enabled: veExpediente,
    placeholderData: keepPreviousData,
  });

  const tabs: { key: Tab; label: string; total?: number }[] = [
    { key: "documents", label: t("files.tabDocuments"), total: docs.data?.total },
    { key: "photos", label: t("files.tabPhotos"), total: fotos.data?.total },
    ...(veExpediente ? [{ key: "case" as const, label: t("files.tabCase"), total: delCaso.data?.total }] : []),
  ];
  const actual = tab === "photos" ? fotos : tab === "documents" ? docs : delCaso;

  return (
    <div>
      <div className="files-tabs" role="group" aria-label={t("files.tabsAria")}>
        {tabs.map((p) => (
          <button key={p.key} type="button" aria-pressed={tab === p.key} onClick={() => setTab(p.key)}>
            {p.label}{p.total != null ? ` (${p.total})` : ""}
          </button>
        ))}
      </div>
      <input className="files-search" type="search" value={texto} onChange={(e) => setTexto(e.target.value)}
        placeholder={t("files.search")} aria-label={t("files.search")} maxLength={120} />

      {actual.isLoading && <p className="acta-empty">{t("files.loading")}</p>}
      {actual.isError && <p className="form-error" role="alert">{t("files.loadError")}</p>}
      {actual.data && actual.data.total === 0 && (
        <p className="acta-empty">{q ? t("files.noMatch", { q }) : t("files.empty")}</p>
      )}

      {tab === "photos" && fotos.data && <PhotosGrid items={fotos.data.items} projectId={projectId} />}
      {tab === "documents" && docs.data && <DocumentsList items={docs.data.items} projectId={projectId} />}
      {tab === "case" && delCaso.data && caseId && <CaseFilesList items={delCaso.data.items} caseId={caseId} />}

      {actual.data && actual.data.total > (tab === "photos" ? PHOTOS_PAGE : DOCS_PAGE) && (
        <PaginationControls page={paginas[tab]} pageSize={tab === "photos" ? PHOTOS_PAGE : DOCS_PAGE}
          total={actual.data.total} onPageChange={irA} />
      )}
    </div>
  );
}

function useViewer(projectId: string) {
  const queryClient = useQueryClient();
  const [viendo, setViendo] = useState<Evidence | null>(null);
  const visor = viendo && (
    <EvidenceViewer evidence={viendo} onClose={() => setViendo(null)} onDeleted={() => {
      setViendo(null);
      queryClient.invalidateQueries({ queryKey: ["project-evidence", projectId], exact: false });
      queryClient.invalidateQueries({ queryKey: ["project-checklist", projectId], exact: false });
    }} />
  );
  return { abrir: setViendo, visor };
}

function PhotosGrid({ items, projectId }: { items: Evidence[]; projectId: string }) {
  const { abrir, visor } = useViewer(projectId);
  return (
    <>
      <div className="annex-thumbs">{items.map((ev) => <EvidenceCard key={ev.id} evidence={ev} onOpen={abrir} />)}</div>
      {visor}
    </>
  );
}

function DocumentsList({ items, projectId }: { items: Evidence[]; projectId: string }) {
  const { t } = useTranslation("fieldOps");
  const { data: catalogs } = useFieldCatalogs();
  const queryClient = useQueryClient();
  const puedeRenombrar = useCanRenameEvidence();
  const { abrir, visor } = useViewer(projectId);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      {error && <p className="form-error" role="alert">{error}</p>}
      <ul className="files-list">
        {items.map((ev) => {
          const categoria = catalogs?.evidence_categories[ev.category] ?? ev.category;
          const nombre = fileTitle(ev, categoria);
          return (
            <li key={ev.id} className="files-row">
              <EditableFileName name={nombre} current={ev.display_name} canEdit={puedeRenombrar}
                onSave={(v) => renameEvidence(ev.id, v)}
                onSaved={() => queryClient.invalidateQueries({ queryKey: ["project-evidence", projectId], exact: false })} />
              <span className="files-row-meta">
                {[categoria, fecha(ev.captured_at ?? ev.created_at), tamano(ev.size_bytes)].filter(Boolean).join(" · ")}
              </span>
              <span className="files-row-actions">
                <button type="button" className="acta-btn is-line" onClick={() => abrir(ev)}>{t("files.view")}</button>
                <button type="button" className="acta-btn is-quiet" onClick={async () => {
                  setError(null);
                  try {
                    const url = await fetchEvidenceObjectUrl(ev.id);
                    saveAs(url, downloadName(ev, categoria));
                    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
                  } catch {
                    setError(t("files.downloadError"));
                  }
                }}>{t("files.download")}</button>
              </span>
            </li>
          );
        })}
      </ul>
      {visor}
    </>
  );
}

function CaseFilesList({ items, caseId }: { items: CaseFileRow[]; caseId: string }) {
  const { t } = useTranslation("fieldOps");
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const puedeRenombrar = hasPermission("cases.review") || hasPermission("documents.manage") || hasPermission("cases.create");
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      {error && <p className="form-error" role="alert">{error}</p>}
      <ul className="files-list">
        {items.map((f) => {
          const nombre = fileTitle(f, f.section);
          return (
            <li key={f.id} className="files-row">
              <EditableFileName name={nombre} current={f.display_name} canEdit={puedeRenombrar}
                onSave={(v) => renameCaseFile(f.id, v)}
                onSaved={() => queryClient.invalidateQueries({ queryKey: ["case-files", caseId], exact: false })} />
              <span className="files-row-meta">
                {[f.section, fecha(f.captured_at ?? f.uploaded_at), tamano(f.size_bytes)].filter(Boolean).join(" · ")}
              </span>
              <span className="files-row-actions">
                <button type="button" className="acta-btn is-line"
                  onClick={() => { setError(null); openCaseFile(f.id, nombre).catch(() => setError(t("files.downloadError"))); }}>
                  {t("files.view")}
                </button>
                <button type="button" className="acta-btn is-quiet" onClick={async () => {
                  setError(null);
                  try {
                    const url = await fileBlobUrl(f.id);
                    saveAs(url, downloadName(f, f.section));
                    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
                  } catch {
                    setError(t("files.downloadError"));
                  }
                }}>{t("files.download")}</button>
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
