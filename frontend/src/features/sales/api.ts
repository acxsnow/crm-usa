/** API del módulo 2: el vendedor en la puerta. */
import { apiClient } from "@/lib/apiClient";
import { fetchPage } from "@/lib/pagination";
import { shrinkImage } from "@/lib/shrinkImage";
import type { ConsentNotice } from "@/components/DataConsentNotice";
import type { Case } from "@/features/cases/api";
import type { DefinitionStep, Evaluation } from "@/types/programs";
import { showFile } from "@/lib/fileViewer";

export interface MyProgram {
  program: { id: string; code: string; name: string };
  version_id: string;
  version: string;
  zones: { id: string; code: string; name: string; state: string | null; city: string | null }[];
}

/** Días hábiles esperando aprobación; lo calcula el servidor (`cases/approval_clock.py`). */
export interface ApprovalWait { business_days: number; overdue: boolean; limit: number }

export interface CaseForm {
  case: Case;
  definition: { steps: DefinitionStep[]; version: string };
  answers: Record<string, unknown>;
  saved_at: Record<string, string>;
  evaluation: Evaluation;
  files: { id: string; field_key: string; original_filename: string | null; display_name?: string | null; mime_type: string | null; watermarked: boolean;
    review_status: "pending" | "accepted" | "rejected"; review_notes: string | null }[];
  terms: { id: string; version: string; language: string; title: string; body: string } | null;
  /** Aviso de tratamiento de datos: se muestra con la firma y queda en la constancia. */
  consent: ConsentNotice | null;
  acceptance: { id: string; customer_name: string; accepted_at: string; terms_version: string | null } | null;
  editable: boolean;
  /** Administración puede completar datos nuevos de un caso CompanyCam. */
  manual_editable?: boolean;
  approval_wait?: ApprovalWait | null;
}

export interface BoardColumn {
  code: string;
  label: string;
  count: number;
  cases: { id: string; case_number: string; customer_name: string | null; address: string;
    program_name: string | null; substatus_code: string | null; updated_at: string | null;
    source?: string; approval_wait?: ApprovalWait | null;
    /** Etapa exacta; en el tablero por fases se muestra en la tarjeta. */
    stage_code?: string; stage_label?: string }[];
}

export const salesKeys = {
  mine: ["me-programs"] as const,
  form: (id: string) => ["case-form", id] as const,
  board: (early: boolean, mine = false) => ["case-board", early, mine] as const,
};

/** Resultado de la puerta; la etiqueta sale de `sales:visit.results.<value>` (y `<value>Hint`). */
export const VISIT_RESULTS = [
  { value: "opened", hint: true },
  { value: "no_contact", hint: true },
  { value: "not_interested", hint: false },
  { value: "not_eligible", hint: false },
] as const;

export type VisitResult = (typeof VISIT_RESULTS)[number]["value"] | "cancelled";

export const myPrograms = async () => (await apiClient.get<MyProgram[]>("/me/programs")).data;

export const recordVisit = async (body: Record<string, unknown>) =>
  (await apiClient.post<{ outcome: string; case: Case }>("/visits", body)).data;

export const setCaseProgram = async (caseId: string, programId: string, zoneId?: string) =>
  (await apiClient.put<Case>(`/cases/${caseId}/program`, { program_id: programId, zone_id: zoneId || undefined })).data;

export const getCaseForm = async (caseId: string) => (await apiClient.get<CaseForm>(`/cases/${caseId}/form`)).data;

export const saveStep = async (caseId: string, step: string, answers: Record<string, unknown>,
  coords?: { latitude: number; longitude: number } | null) =>
  (await apiClient.put<CaseForm>(`/cases/${caseId}/steps/${step}`, { answers, ...(coords ?? {}) })).data;

export async function uploadCaseFile(caseId: string, fieldKey: string, file: File,
  coords?: { latitude: number; longitude: number } | null): Promise<string> {
  const form = new FormData();
  form.append("field_key", fieldKey);
  form.append("file", await shrinkImage(file));
  form.append("captured_at", new Date().toISOString());
  if (coords) {
    form.append("latitude", String(coords.latitude));
    form.append("longitude", String(coords.longitude));
  }
  const r = await apiClient.post<{ id: string }>(`/cases/${caseId}/files`, form,
    { headers: { "Content-Type": "multipart/form-data" } });
  return r.data.id;
}

export const deleteCaseFile = async (caseId: string, fileId: string) => {
  await apiClient.delete(`/cases/${caseId}/files/${fileId}`);
};

export const getImportedFiles = async (caseId: string) =>
  (await apiClient.get<ImportedFile[]>(`/cases/${caseId}/imported-files`, { params: { limit: 200 } })).data;

export const attachImportedFile = async (caseId: string, fileId: string, fieldKey: string) =>
  (await apiClient.post<{ id: string }>(`/cases/${caseId}/imported-files/${fileId}/attach`, { field_key: fieldKey })).data.id;

/** Muestra el archivo encima de la pantalla (ver `lib/fileViewer`). */
export async function openCaseFile(fileId: string, name?: string) {
  const r = await apiClient.get(`/case-files/${fileId}`, { responseType: "blob" });
  showFile(r.data, name);
}

export const acceptTerms = async (caseId: string, body: { customer_name: string; signature: string;
  latitude?: number; longitude?: number }) => (await apiClient.post<Case>(`/cases/${caseId}/terms-acceptance`, body)).data;

export const submitCase = async (caseId: string) => (await apiClient.post<Case>(`/cases/${caseId}/submit`)).data;

/** Filtros del tablero; se aplican en el servidor, también a los totales. */
export interface BoardFilters {
  q?: string;
  salesperson_id?: string;
  program_id?: string;
  /** Origen del expediente: `companycam` (importados) o `app` (el resto). */
  source?: "companycam" | "app";
}

/** Columnas del tablero: el total de cada etapa (o de cada fase, con
 * `porFase`) y su primera página de `limit`. */
export const getBoard = async (early: boolean, mine = false, limit?: number, filtros: BoardFilters = {}, porFase = false) =>
  (await apiClient.get<BoardColumn[]>("/case-board",
    { params: { include_early_closes: early, mine, limit, ...filtros, ...(porFase ? { group: "phase" } : {}) } })).data;

/** Una página de una sola columna (etapa, o fase con `porFase`), desde `offset`. */
export const getBoardColumn = async (code: string, early: boolean, offset: number, limit: number,
                                     filtros: BoardFilters = {}, porFase = false) => {
  const columna = porFase ? { group: "phase", phase: code } : { stage: code };
  const columnas = (await apiClient.get<BoardColumn[]>("/case-board",
    { params: { include_early_closes: early, ...columna, offset, limit, ...filtros } })).data;
  return columnas[0]?.cases ?? [];
};

// ---------------------------------------------------------------------------
// Documentos (módulo 3) y revisión de Administración (módulo 4)
// ---------------------------------------------------------------------------

export interface CaseDocument {
  id: string; field_key: string; step_title: string; label: string; original_filename: string | null;
  display_name?: string | null;
  mime_type: string | null; size_bytes: number | null; watermarked: boolean; latitude: number | null;
  longitude: number | null; captured_at: string | null; uploaded_at: string | null;
  review_status: "pending" | "accepted" | "rejected"; review_label: string; review_notes: string | null;
  reviewed_by: string | null; reviewed_at: string | null;
}

export interface QueueRow {
  case_id: string; case_number: string; customer_name: string | null; program_name: string | null;
  stage_label: string; substatus_code: string | null; submitted_at: string | null;
  pending: number; accepted: number; rejected: number;
  approval_wait?: ApprovalWait | null;
}

export interface StageEvent {
  id: string; from_stage_code: string | null; to_stage_code: string; from_substatus_code: string | null;
  to_substatus_code: string | null; reason: string | null; actor_user_id: string | null; occurred_at: string;
  /** Etiquetas en español que manda el backend (QA-REG-08). */
  to_stage_label: string; to_substatus_label: string | null;
}

export const docKeys = {
  list: (caseId: string) => ["case-documents", caseId] as const,
  queue: ["document-queue"] as const,
  events: (caseId: string) => ["case-events", caseId] as const,
};

export const listDocuments = async (caseId: string) =>
  (await apiClient.get<CaseDocument[]>(`/cases/${caseId}/documents`)).data;

export const reviewDocument = async (fileId: string, status: "accepted" | "rejected", notes?: string) =>
  (await apiClient.post(`/case-files/${fileId}/review`, { status, notes: notes || undefined })).data;

export async function uploadExtraDocument(caseId: string, label: string, file: File) {
  const form = new FormData();
  form.append("label", label);
  form.append("file", await shrinkImage(file));
  return (await apiClient.post(`/cases/${caseId}/documents`, form, { headers: { "Content-Type": "multipart/form-data" } })).data;
}


export const caseEvents = async (caseId: string) =>
  (await apiClient.get<StageEvent[]>(`/cases/${caseId}/events`)).data;

export const transitionCase = async (caseId: string, body: { to_stage: string; reason?: string; substatus?: string;
  approval_code?: string; application_number?: string }) =>
  (await apiClient.post<Case>(`/cases/${caseId}/transition`, body)).data;

export const setSubstatus = async (caseId: string, substatus: string, reason?: string) =>
  (await apiClient.post<Case>(`/cases/${caseId}/substatus`, { substatus, reason: reason || undefined })).data;

/** Una imagen o PDF protegido como URL local (el archivo exige el token). */
export async function fileBlobUrl(fileId: string): Promise<string> {
  const r = await apiClient.get(`/case-files/${fileId}`, { responseType: "blob" });
  return URL.createObjectURL(r.data);
}

// ---------------------------------------------------------------------------
// Expediente sin formulario y su proyecto
// ---------------------------------------------------------------------------

export interface ProgramOptions { assigned: boolean; options: MyProgram[] }
export const programOptions = async () => (await apiClient.get<ProgramOptions>("/me/program-options")).data;
export const getCase = async (caseId: string) => (await apiClient.get<Case>(`/cases/${caseId}`)).data;
export const caseProject = async (caseId: string) =>
  (await apiClient.get<{ id: string; title: string; status: string }>(`/cases/${caseId}/project`)).data;
/** El código de error de la API (p. ej. "program_required"), si lo hay. */
export const errorCode = (e: unknown) => (e as { response?: { data?: { code?: string } } })?.response?.data?.code;

/** Miniatura liviana (cuadrículas); sin miniatura, el servidor devuelve el original. */
export async function thumbBlobUrl(fileId: string): Promise<string> {
  const r = await apiClient.get(`/case-files/${fileId}/thumbnail`, { responseType: "blob" });
  return URL.createObjectURL(r.data);
}

// ---------------------------------------------------------------------------
// Importados de CompanyCam
// ---------------------------------------------------------------------------

/** Foto o documento traído de CompanyCam; el binario sale por `fileBlobUrl(id)`. */
export interface ImportedFile {
  id: string;
  kind: "photo" | "document";
  label: string | null;
  original_filename: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  author_name: string | null;
  tags: string[];
  latitude: number | null;
  longitude: number | null;
  captured_at: string | null;
}

/** Nota, comentario o lista de verificación de CompanyCam. */
export interface ImportedNote {
  id: string;
  kind: "notepad" | "comment" | "checklist" | "labels";
  body: string;
  author_name: string | null;
  occurred_at: string | null;
}

export const importedKeys = {
  files: (caseId: string) => ["imported-files", caseId] as const,
  notes: (caseId: string) => ["imported-notes", caseId] as const,
};

/** Administración elige el programa de un expediente importado (no cambia la etapa). */
export const setImportedProgram = async (caseId: string, programId: string) =>
  (await apiClient.put<Case>(`/cases/${caseId}/imported-program`, { program_id: programId })).data;

export interface CaseProgramItem {
  program_id: string;
  code: string;
  name: string;
  is_primary: boolean;
  source: string;
}

/** Los programas del expediente: el principal primero y los adicionales. */
export const getCasePrograms = async (caseId: string) =>
  (await apiClient.get<{ programs: CaseProgramItem[] }>(`/cases/${caseId}/programs`)).data.programs;

export interface CaseProgramDetail extends CaseProgramItem {
  status: "pending" | "approved" | "rejected";
  approval_code: string | null;
  application_number: string | null;
  decision_reason: string | null;
  decided_at: string | null;
  missing: string[];
}

export const getCaseProgramsDetail = async (caseId: string) =>
  (await apiClient.get<{ programs: CaseProgramDetail[] }>(`/cases/${caseId}/programs`)).data.programs;

/** Deja los programas adicionales del expediente (el principal no cambia). */
export const setAdditionalPrograms = async (caseId: string, programIds: string[]) =>
  (await apiClient.put<{ programs: CaseProgramDetail[] }>(`/cases/${caseId}/programs`, { program_ids: programIds }))
    .data.programs;

/** Aprobación o rechazo de un programa adicional. */
export const decideProgram = async (caseId: string, programId: string, body: {
  decision: "approved" | "rejected" | "pending"; approval_code?: string; reason?: string;
}) => (await apiClient.post<{ programs: CaseProgramDetail[] }>(`/cases/${caseId}/programs/${programId}/decision`, body))
  .data.programs;

/** Un archivo vigente del expediente en la vista «Archivos» (formulario, adicionales e importados). */
export interface CaseFileRow {
  id: string; case_id: string; field_key: string; source: "form" | "extra" | "companycam"; section: string;
  display_name: string | null; original_filename: string | null; mime_type: string | null; size_bytes: number | null;
  review_status: string | null; captured_at: string | null; uploaded_at: string | null;
}

export const listCaseFilesPage = (caseId: string, page: number, pageSize: number,
  filters: { kind?: "photo" | "document"; q?: string } = {}) =>
  fetchPage<CaseFileRow>(`/cases/${caseId}/files`, page, pageSize, { kind: filters.kind, q: filters.q || undefined });

/** Cambia el nombre que se ve de un archivo del expediente; null vuelve al original. */
export const renameCaseFile = async (fileId: string, displayName: string | null) =>
  (await apiClient.patch(`/case-files/${fileId}`, { display_name: displayName })).data;

// ---------------------------------------------------------------------------
// Vendedor del expediente (pedido de Mariana, 18 dic 2026; `cases/reassign.py`)
// ---------------------------------------------------------------------------

export interface SalespersonOption { id: string; full_name: string; email: string | null; active: boolean }

/** Quién tiene hoy el expediente (puede estar inactivo). */
export const caseSalesperson = async (caseId: string) =>
  (await apiClient.get<SalespersonOption | null>(`/cases/${caseId}/salesperson`)).data;

/** A quién se le puede pasar: usuarios activos que pueden abrir expedientes. */
export const salespersonOptions = async (caseId: string) =>
  (await apiClient.get<SalespersonOption[]>(`/cases/${caseId}/salesperson-options`, { params: { limit: 200 } })).data;

export const reassignSalesperson = async (caseId: string, salespersonId: string) =>
  (await apiClient.put<Case>(`/cases/${caseId}/salesperson`, { salesperson_id: salespersonId })).data;
