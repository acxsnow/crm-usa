import { apiClient } from "@/lib/apiClient";
import { shrinkImage } from "@/lib/shrinkImage";
import { fetchPage, type Page } from "@/lib/pagination";
import type {
  Attestation,
  ChecklistTemplate,
  ChecklistTemplateItem,
  Evidence,
  FieldTask,
  Project,
  ProjectChecklistItem,
  TaskComment,
} from "@/types/fieldOps";

// --- Technician monitor -------------------------------------------------

export interface TechnicianMonitorRow {
  user_id: string;
  full_name: string;
  logueado: boolean;
  en_cola: boolean;
  casos_asignados: number;
  casos_gestionados_hoy: number;
  tiempo_gestion_hoy_dias: number | null;
}

export async function listTechnicianMonitor(): Promise<TechnicianMonitorRow[]> {
  const res = await apiClient.get<TechnicianMonitorRow[]>("/technician-monitor");
  return res.data;
}

export async function updateTechnicianAvailability(userId: string, isAvailable: boolean): Promise<void> {
  await apiClient.patch(`/technicians/${userId}/availability`, { is_available: isAvailable });
}

// --- Checklist templates ----------------------------------------------------

export async function seedDefaultChecklistTemplate(): Promise<ChecklistTemplate> {
  const res = await apiClient.post<ChecklistTemplate>("/checklist-templates/seed-default", {});
  return res.data;
}

export async function listChecklistTemplates(): Promise<ChecklistTemplate[]> {
  const res = await apiClient.get<ChecklistTemplate[]>("/checklist-templates");
  return res.data;
}

export type ChecklistTemplateInput = { name: string; program_id: string | null;
  items: Omit<ChecklistTemplateItem, "id">[] };

export async function createChecklistTemplate(body: ChecklistTemplateInput): Promise<ChecklistTemplate> {
  return (await apiClient.post<ChecklistTemplate>("/checklist-templates", body)).data;
}

export async function updateChecklistTemplate(id: string, body: ChecklistTemplateInput): Promise<ChecklistTemplate> {
  return (await apiClient.put<ChecklistTemplate>(`/checklist-templates/${id}`, body)).data;
}

export async function deleteChecklistTemplate(id: string): Promise<void> {
  await apiClient.delete(`/checklist-templates/${id}`);
}

// --- Projects ----------------------------------------------------------

export async function listProjects(): Promise<Project[]> {
  const res = await apiClient.get<Project[]>("/projects");
  return res.data;
}

export async function listProjectsPage(
  page: number,
  pageSize: number,
  extraParams: Record<string, string> = {}
): Promise<Page<Project>> {
  return fetchPage<Project>("/projects", page, pageSize, extraParams);
}

export async function getProject(projectId: string): Promise<Project> {
  const res = await apiClient.get<Project>(`/projects/${projectId}`);
  return res.data;
}

export async function createProject(payload: Partial<Project> & { customer_id: string; title: string; apply_checklist_template_id?: string }): Promise<Project> {
  const res = await apiClient.post<Project>("/projects", payload);
  return res.data;
}

export async function updateProject(projectId: string, payload: Partial<Project>): Promise<Project> {
  const res = await apiClient.patch<Project>(`/projects/${projectId}`, payload);
  return res.data;
}

/** Un turno de técnico responsable en la obra (el personal rota). */
export interface ProjectAssignment {
  technician_user_id: string;
  technician_name: string | null;
  started_on: string;
  ended_on: string | null;
  current: boolean;
}

export async function getProjectAssignments(projectId: string): Promise<ProjectAssignment[]> {
  const res = await apiClient.get<ProjectAssignment[]>(`/projects/${projectId}/assignments`);
  return res.data;
}

export async function getProjectChecklist(projectId: string): Promise<ProjectChecklistItem[]> {
  const res = await apiClient.get<ProjectChecklistItem[]>(`/projects/${projectId}/checklist`);
  return res.data;
}

export async function updateChecklistItem(
  itemId: string,
  change: { is_complete?: boolean; not_applicable?: boolean; reason?: string; note?: string }
): Promise<ProjectChecklistItem> {
  const res = await apiClient.patch<ProjectChecklistItem>(`/checklist-items/${itemId}`, change);
  return res.data;
}

/** Habitaciones y baños que anotó el vendedor (para confirmar la distribución). */
export async function getHomeLayout(projectId: string): Promise<{ bedrooms: number | null; bathrooms: number | null }> {
  const res = await apiClient.get(`/projects/${projectId}/home-layout`);
  return res.data;
}

// --- Tasks ---------------------------------------------------------------

export async function listProjectTasks(projectId: string): Promise<FieldTask[]> {
  const res = await apiClient.get<FieldTask[]>(`/projects/${projectId}/tasks`);
  return res.data;
}

export async function createTask(
  projectId: string,
  payload: { title: string; description?: string; assigned_user_id?: string; due_date?: string }
): Promise<FieldTask> {
  const res = await apiClient.post<FieldTask>(`/projects/${projectId}/tasks`, payload);
  return res.data;
}

/** Tareas vencidas, por páginas (crecen con el atraso). */
export function listOverdueTasksPage(page: number, pageSize: number): Promise<Page<FieldTask & { project_title: string }>> {
  return fetchPage<FieldTask & { project_title: string }>("/tasks/overdue", page, pageSize);
}

export async function listTaskComments(taskId: string): Promise<TaskComment[]> {
  const res = await apiClient.get<TaskComment[]>(`/tasks/${taskId}/comments`);
  return res.data;
}

export async function createTaskComment(taskId: string, body: string): Promise<TaskComment> {
  const res = await apiClient.post<TaskComment>(`/tasks/${taskId}/comments`, { body });
  return res.data;
}

export async function updateTask(taskId: string, payload: Partial<FieldTask>): Promise<FieldTask> {
  const res = await apiClient.patch<FieldTask>(`/tasks/${taskId}`, payload);
  return res.data;
}

// --- Evidence ----------------------------------------------------------

export async function listProjectEvidencePage(
  projectId: string, page: number, pageSize: number, filters: { kind?: "photo" | "document"; q?: string } = {},
): Promise<Page<Evidence>> {
  return fetchPage<Evidence>(`/projects/${projectId}/evidence`, page, pageSize, { kind: filters.kind, q: filters.q || undefined });
}

/** Cambia el nombre que se ve de un archivo de la obra; null vuelve al original. */
export async function renameEvidence(evidenceId: string, displayName: string | null): Promise<Evidence> {
  return (await apiClient.patch<Evidence>(`/evidence/${evidenceId}`, { display_name: displayName })).data;
}

export async function listProjectEvidence(projectId: string): Promise<Evidence[]> {
  // El techo por obra es 500 (service.MAX_EVIDENCE_PER_PROJECT = pagination.MAX_LIMIT): una página las trae todas.
  const res = await apiClient.get<Evidence[]>(`/projects/${projectId}/evidence`, { params: { limit: 500 } });
  return res.data;
}

/** Documento de la radicación del permiso (`permits.manage`, lo usa Administración). */
export async function uploadPermitDocument(projectId: string, file: File, category: string): Promise<Evidence> {
  const formData = new FormData();
  formData.append("file", await shrinkImage(file));
  formData.append("category", category);
  const res = await apiClient.post<Evidence>(`/projects/${projectId}/permit-documents`, formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data;
}

/** Fotos, videos y PDF que acepta la app al subir evidencia. */
export const EVIDENCE_ACCEPT = "image/*,video/mp4,video/quicktime,video/webm";
export const DOCUMENT_ACCEPT = `${EVIDENCE_ACCEPT},application/pdf`;

export async function uploadEvidence(
  projectId: string,
  file: File,
  options: { category?: string; latitude?: number; longitude?: number; checklistItemId?: string }
): Promise<Evidence> {
  const formData = new FormData();
  formData.append("file", await shrinkImage(file));
  // Sin categoría, el backend usa la del ítem del checklist o la genérica.
  if (options.category) formData.append("category", options.category);
  if (options.latitude !== undefined) formData.append("latitude", String(options.latitude));
  if (options.longitude !== undefined) formData.append("longitude", String(options.longitude));
  if (options.checklistItemId) formData.append("checklist_item_id", options.checklistItemId);
  const res = await apiClient.post<Evidence>(`/projects/${projectId}/evidence`, formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data;
}

/** Quita una evidencia subida por error (`evidence.delete`, solo con la instalación abierta). */
export async function deleteEvidence(evidenceId: string): Promise<void> {
  await apiClient.delete(`/evidence/${evidenceId}`);
}

export async function fetchEvidenceObjectUrl(evidenceId: string): Promise<string> {
  const res = await apiClient.get(`/evidence/${evidenceId}/file`, { responseType: "blob" });
  return URL.createObjectURL(res.data);
}

// --- Adjuntos de la inspección eléctrica (fotos de cualquier formato y PDF) ---

export interface ElectricalInspectionFile {
  id: string;
  inspection_id: string;
  original_filename: string | null;
  display_name?: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  is_pdf: boolean;
  captured_at: string | null;
  created_at: string;
  uploaded_by_user_id: string;
}

/** Fotos (cualquier formato) y PDF que acepta la inspección eléctrica. */
export const INSPECTION_FILE_ACCEPT = "image/*,application/pdf";

/** Adjuntos de la inspección, paginados (X-Total-Count). */
export async function listInspectionFilesPage(
  inspectionId: string, page: number, pageSize: number,
): Promise<Page<ElectricalInspectionFile>> {
  return fetchPage<ElectricalInspectionFile>(`/electrical-inspections/${inspectionId}/files`, page, pageSize);
}

export async function renameInspectionFile(fileId: string, displayName: string | null): Promise<ElectricalInspectionFile> {
  return (await apiClient.patch<ElectricalInspectionFile>(`/electrical-inspection-files/${fileId}`,
    { display_name: displayName })).data;
}

export async function uploadInspectionFile(
  inspectionId: string, file: File, options?: { latitude?: number; longitude?: number }
): Promise<ElectricalInspectionFile> {
  const formData = new FormData();
  formData.append("file", await shrinkImage(file));
  if (options?.latitude !== undefined) formData.append("latitude", String(options.latitude));
  if (options?.longitude !== undefined) formData.append("longitude", String(options.longitude));
  const res = await apiClient.post<ElectricalInspectionFile>(
    `/electrical-inspections/${inspectionId}/files`, formData,
    { headers: { "Content-Type": "multipart/form-data" } });
  return res.data;
}

export async function deleteInspectionFile(fileId: string): Promise<void> {
  await apiClient.delete(`/electrical-inspection-files/${fileId}`);
}

/** Despacho asigna el técnico a una inspección que el vendedor dejó sin asignar. */
export async function assignInspectionTechnician(inspectionId: string, technicianUserId: string): Promise<void> {
  await apiClient.post(`/electrical-inspections/${inspectionId}/assign`, { technician_user_id: technicianUserId });
}

export async function fetchInspectionFileObjectUrl(fileId: string): Promise<string> {
  const res = await apiClient.get(`/electrical-inspection-files/${fileId}/file`, { responseType: "blob" });
  return URL.createObjectURL(res.data);
}

// --- Attestation -----------------------------------------------------------

export async function getAttestation(projectId: string): Promise<Attestation | null> {
  try {
    const res = await apiClient.get<Attestation>(`/projects/${projectId}/attestation`);
    return res.data;
  } catch {
    return null;
  }
}

export async function signAsTechnician(projectId: string, signatureBase64: string): Promise<Attestation> {
  const res = await apiClient.post<Attestation>(`/projects/${projectId}/attestation/technician-sign`, {
    signature_base64: signatureBase64,
  });
  return res.data;
}

export async function signAsCustomer(projectId: string, customerName: string, signatureBase64: string): Promise<Attestation> {
  const res = await apiClient.post<Attestation>(`/projects/${projectId}/attestation/customer-sign`, {
    customer_name: customerName,
    signature_base64: signatureBase64,
  });
  return res.data;
}

export async function requestCustomerSignature(projectId: string): Promise<{ status: string; recipient_email: string; expires_at: string }> {
  const res = await apiClient.post(`/projects/${projectId}/attestation/customer-signature-request`, {});
  return res.data;
}

export interface PublicSignatureDetails {
  project_title: string;
  customer_name?: string | null;
  expires_at: string;
  technician_signed: boolean;
}

export async function getPublicSignatureDetails(token: string): Promise<PublicSignatureDetails> {
  const res = await apiClient.get<PublicSignatureDetails>("/public/customer-signature", { params: { token } });
  return res.data;
}

export async function submitPublicCustomerSignature(token: string, customerName: string, signatureBase64: string): Promise<Attestation> {
  const res = await apiClient.post<Attestation>("/public/customer-signature", { token, customer_name: customerName, signature_base64: signatureBase64 });
  return res.data;
}

export async function fetchAttestationPdfObjectUrl(attestationId: string): Promise<string> {
  const res = await apiClient.get(`/attestations/${attestationId}/pdf`, { responseType: "blob" });
  return URL.createObjectURL(res.data);
}

/** El permiso cerrado, para cobrar (cliente, 5 nov 2026). Queda como evidencia «permit_signed». */
export async function uploadClosedPermit(projectId: string, file: File): Promise<Evidence> {
  const formData = new FormData();
  formData.append("file", await shrinkImage(file));
  const res = await apiClient.post<Evidence>(`/projects/${projectId}/closed-permit`, formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data;
}
