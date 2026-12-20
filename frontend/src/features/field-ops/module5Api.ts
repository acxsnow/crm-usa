/**
 * API del módulo 5 (campo): condiciones, permisos, equipos, materiales,
 * inspecciones, agenda y cierre de instalación.
 *
 * Los mensajes de error vienen traducidos desde el backend (`detail`, según
 * `Accept-Language`), así que la pantalla los muestra tal cual con `apiErrorMessage`.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";

import i18n from "@/i18n";
import { apiClient } from "@/lib/apiClient";
import { shrinkImage } from "@/lib/shrinkImage";
import type {
  AgendaRow,
  CancellationCheck,
  FailedVisit,
  FieldCatalogs,
  Inspection,
  InstallationGaps,
  InstalledEquipment,
  Permit,
  PermitState,
  Project,
  ProjectMaterial,
  ProjectReview,
  ProjectService,
  VisitStatus,
} from "@/types/fieldOps";

export function apiErrorMessage(err: unknown, fallback?: string): string {
  const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback ?? i18n.t("common:errors.generic");
}

/** Claves de consulta: invalidar una refresca todo lo que depende del proyecto. */
export const fieldKeys = {
  project: (id: string) => ["project", id] as const,
  checklist: (id: string) => ["project-checklist", id] as const,
  permits: (id: string) => ["project-permits", id] as const,
  equipment: (id: string) => ["project-equipment", id] as const,
  materials: (id: string) => ["project-materials", id] as const,
  inspections: (id: string) => ["project-inspections", id] as const,
  services: (id: string) => ["project-services", id] as const,
  gaps: (id: string) => ["project-installation-gaps", id] as const,
  reviews: (id: string) => ["project-reviews", id] as const,
};

// --- Catálogos -------------------------------------------------------------

export function useFieldCatalogs() {
  return useQuery({
    queryKey: ["field-catalogs"],
    queryFn: async () => (await apiClient.get<FieldCatalogs>("/field-ops/catalogs")).data,
    staleTime: Infinity, // cambian con un despliegue, no durante la sesión
  });
}

// --- Condiciones -------------------------------------------------------------

export async function setInstallationConditions(projectId: string, conditions: string[]): Promise<Project> {
  return (await apiClient.patch<Project>(`/projects/${projectId}/conditions`, { conditions })).data;
}

// --- Permisos municipales ------------------------------------------------------

export type PermitInput = Partial<Omit<Permit, "id" | "project_id" | "is_expired" | "is_cleared" | "created_at">> & {
  jurisdiction?: string;
};

export async function listPermits(projectId: string): Promise<Permit[]> {
  return (await apiClient.get<Permit[]>(`/projects/${projectId}/permits`)).data;
}

/** Cuelga de `fieldKeys.permits`, así que se refresca junto con todo lo del permiso. */
export const permitStateKey = (projectId: string) => [...fieldKeys.permits(projectId), "state"] as const;

export async function getPermitState(projectId: string): Promise<PermitState> {
  return (await apiClient.get<PermitState>(`/projects/${projectId}/permit-status`)).data;
}

export async function setPermitExpiry(projectId: string, expiresOn: string | null): Promise<PermitState> {
  return (await apiClient.put<PermitState>(`/projects/${projectId}/permit-expiry`, { expires_on: expiresOn })).data;
}

export async function recordPermit(projectId: string, input: PermitInput): Promise<Permit> {
  return (await apiClient.post<Permit>(`/projects/${projectId}/permits`, input)).data;
}

export async function updatePermit(permitId: string, input: PermitInput): Promise<Permit> {
  return (await apiClient.patch<Permit>(`/permits/${permitId}`, input)).data;
}

// --- Equipos y materiales -------------------------------------------------------

export type EquipmentInput = Omit<InstalledEquipment, "id" | "project_id" | "created_at">;

export async function listEquipment(projectId: string): Promise<InstalledEquipment[]> {
  return (await apiClient.get<InstalledEquipment[]>(`/projects/${projectId}/equipment`)).data;
}

export async function addEquipment(projectId: string, input: EquipmentInput): Promise<InstalledEquipment> {
  return (await apiClient.post<InstalledEquipment>(`/projects/${projectId}/equipment`, input)).data;
}

export async function deleteEquipment(equipmentId: string): Promise<void> {
  await apiClient.delete(`/equipment/${equipmentId}`);
}

/** «Guardar equipos instalados»: completa el paso del acta. */
export async function confirmEquipment(projectId: string): Promise<Project> {
  return (await apiClient.post<Project>(`/projects/${projectId}/equipment/confirm`)).data;
}

// --- Servicios del trabajo particular (alimentan el cobro) -----------------

export interface ServiceInput {
  description: string;
  service_code?: string | null;
  quantity: string | number;
  unit_price: string | number;
}

export async function listServices(projectId: string): Promise<ProjectService[]> {
  return (await apiClient.get<ProjectService[]>(`/projects/${projectId}/services`)).data;
}

export async function addService(projectId: string, input: ServiceInput): Promise<ProjectService> {
  return (await apiClient.post<ProjectService>(`/projects/${projectId}/services`, input)).data;
}

export async function updateService(serviceId: string, input: Partial<ServiceInput>): Promise<ProjectService> {
  return (await apiClient.patch<ProjectService>(`/services/${serviceId}`, input)).data;
}

export async function deleteService(serviceId: string): Promise<void> {
  await apiClient.delete(`/services/${serviceId}`);
}

/** Alcance del trabajo y notas internas del técnico (privadas, nunca en el acta). */
export async function setFieldNotes(
  projectId: string, input: { scope_of_work?: string; technician_notes?: string },
): Promise<Project> {
  return (await apiClient.patch<Project>(`/projects/${projectId}/field-notes`, input)).data;
}

export type MaterialInput = Omit<ProjectMaterial, "id" | "project_id">;

export async function listMaterials(projectId: string): Promise<ProjectMaterial[]> {
  return (await apiClient.get<ProjectMaterial[]>(`/projects/${projectId}/materials`)).data;
}

export async function addMaterial(projectId: string, input: MaterialInput): Promise<ProjectMaterial> {
  return (await apiClient.post<ProjectMaterial>(`/projects/${projectId}/materials`, input)).data;
}

export async function deleteMaterial(materialId: string): Promise<void> {
  await apiClient.delete(`/materials/${materialId}`);
}

// --- Inspecciones -------------------------------------------------------------

export async function listInspections(projectId: string): Promise<Inspection[]> {
  return (await apiClient.get<Inspection[]>(`/projects/${projectId}/inspections`)).data;
}

export async function scheduleInspection(
  projectId: string, input: { scheduled_for: string; inspector_name?: string }
): Promise<Inspection> {
  return (await apiClient.post<Inspection>(`/projects/${projectId}/inspections`, input)).data;
}

export async function recordInspectionResult(
  inspectionId: string, input: { result: "passed" | "failed"; observations?: string }
): Promise<Inspection> {
  return (await apiClient.post<Inspection>(`/inspections/${inspectionId}/result`, input)).data;
}

/** Aprobar la inspección exige el permiso firmado por el inspector (módulo 6). */
export async function uploadSignedPermit(inspectionId: string, file: File): Promise<void> {
  const form = new FormData();
  form.append("file", await shrinkImage(file));
  await apiClient.post(`/inspections/${inspectionId}/signed-permit`, form, {
    headers: { "Content-Type": "multipart/form-data" },
  });
}

// --- Confirmación del acta (módulo 6) ------------------------------------------------

export async function listReviews(projectId: string): Promise<ProjectReview[]> {
  return (await apiClient.get<ProjectReview[]>(`/projects/${projectId}/reviews`)).data;
}

export async function confirmTechnicianInfo(projectId: string): Promise<Project> {
  return (await apiClient.post<Project>(`/projects/${projectId}/review/confirm`, {})).data;
}

export async function returnToTechnician(projectId: string, reason: string): Promise<Project> {
  return (await apiClient.post<Project>(`/projects/${projectId}/review/return`, { reason })).data;
}

// --- Agenda y cierre --------------------------------------------------------------

export interface ScheduleInput {
  technician_user_id: string;
  scheduled_date: string;
  helper_user_ids?: string[];
  /** «HH:MM». Sin los campos el horario queda igual; con null, «Todo el día». */
  start_time?: string | null;
  end_time?: string | null;
  /** La oficina vio el choque de horario y agenda de todos modos. */
  allow_conflicts?: boolean;
}

export interface ScheduleConflict {
  user_id: string;
  user_name: string | null;
  project_id: string;
  title: string;
  case_number: string | null;
  start_time: string;
  end_time: string;
}

export async function scheduleInstallation(projectId: string, input: ScheduleInput): Promise<Project> {
  return (await apiClient.patch<Project>(`/projects/${projectId}/schedule`, input)).data;
}

/** Con qué otras obras del mismo día se cruza el horario (responsable y equipo). */
export async function checkScheduleConflicts(projectId: string, input: ScheduleInput): Promise<ScheduleConflict[]> {
  return (await apiClient.post<ScheduleConflict[]>(`/projects/${projectId}/schedule/conflicts`, input)).data;
}

/** El servidor frenó el agendamiento porque el horario choca con otra obra (409). */
export function isScheduleConflict(err: unknown): boolean {
  const r = (err as { response?: { status?: number; data?: { code?: string } } })?.response;
  return r?.status === 409 && r.data?.code === "schedule_conflict";
}

/** «08:00:00» del servidor a «08:00» para un campo de hora. */
export const hhmm = (v?: string | null) => (v ? v.slice(0, 5) : "");

export async function listAgenda(params: { date_from: string; date_to: string; technician_id?: string }): Promise<AgendaRow[]> {
  return (await apiClient.get<AgendaRow[]>("/dispatch/agenda", { params })).data;
}

export async function getInstallationGaps(projectId: string): Promise<InstallationGaps> {
  return (await apiClient.get<InstallationGaps>(`/projects/${projectId}/installation/gaps`)).data;
}

export async function closeInstallation(projectId: string, observations?: string): Promise<Project> {
  return (await apiClient.post<Project>(`/projects/${projectId}/installation/close`, { observations })).data;
}

// --- Visitas fallidas, límite y cancelación (D-001) ---------------------------------

export const visitKeys = {
  status: (id: string) => ["project-visit-status", id] as const,
  list: (id: string) => ["project-failed-visits", id] as const,
  cancellation: (id: string) => ["project-cancellation-check", id] as const,
  settings: ["field-ops-settings"] as const,
};

export async function getVisitStatus(projectId: string): Promise<VisitStatus> {
  return (await apiClient.get<VisitStatus>(`/projects/${projectId}/visit-status`)).data;
}

export async function listFailedVisits(projectId: string): Promise<FailedVisit[]> {
  return (await apiClient.get<FailedVisit[]>(`/projects/${projectId}/failed-visits`)).data;
}

export async function recordFailedVisit(
  projectId: string,
  input: { reason_code: string; notes: string; latitude?: number; longitude?: number },
): Promise<VisitStatus> {
  return (await apiClient.post<VisitStatus>(`/projects/${projectId}/failed-visits`, input)).data;
}

export async function authorizeExtraVisit(projectId: string, reason: string): Promise<VisitStatus> {
  return (await apiClient.post<VisitStatus>(`/projects/${projectId}/extra-visit`, { reason })).data;
}

export async function getCancellationCheck(projectId: string): Promise<CancellationCheck> {
  return (await apiClient.get<CancellationCheck>(`/projects/${projectId}/cancellation-check`)).data;
}

export async function cancelProject(projectId: string, reason: string, materialNote?: string,
  technicianConfirmed = false): Promise<Project> {
  return (await apiClient.post<Project>(`/projects/${projectId}/cancel`, {
    reason, material_note: materialNote || undefined, technician_confirmed: technicianConfirmed,
  })).data;
}

export interface FieldOpsSettings {
  max_failed_visits: number;
  min_failed_visits: number;
  max_allowed: number;
}

export async function getFieldOpsSettings(): Promise<FieldOpsSettings> {
  return (await apiClient.get<FieldOpsSettings>("/field-ops/settings")).data;
}

export async function saveFieldOpsSettings(maxFailedVisits: number): Promise<FieldOpsSettings> {
  return (await apiClient.put<FieldOpsSettings>("/field-ops/settings", { max_failed_visits: maxFailedVisits })).data;
}

/**
 * Un comando de campo puede cambiar varias cosas a la vez (cerrar la
 * instalación congela el checklist y cambia el estado del proyecto), así que
 * cada acción refresca todo lo que cuelga del proyecto.
 */
export function useRefreshProject(projectId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [
        fieldKeys.project(projectId),
        fieldKeys.checklist(projectId),
        fieldKeys.permits(projectId),
        fieldKeys.equipment(projectId),
        fieldKeys.materials(projectId),
        fieldKeys.inspections(projectId),
        fieldKeys.gaps(projectId),
        fieldKeys.reviews(projectId),
        ["project-evidence", projectId],
        ["project-billing", projectId],
        ["project-claims", projectId],
        visitKeys.status(projectId),
        visitKeys.list(projectId),
        visitKeys.cancellation(projectId),
        // Cancelar la obra anula sus salidas: el resumen y el panel de materiales se recargan.
        ["warehouse-releases", "obra", projectId],
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
}

/**
 * La fecha local del navegador en formato AAAA-MM-DD. `toISOString()` da la
 * fecha UTC: a partir de las 7 p. m. en Bogotá ya es "mañana" y la agenda
 * ofrecía como mínimo el día siguiente.
 */
export function localISODate(d: Date = new Date()): string {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** A quién se le puede asignar una orden (solo con `dispatch.manage`). */
export function useInstallers(enabled: boolean) {
  return useQuery({
    queryKey: ["dispatch-technicians"],
    queryFn: async () => (await apiClient.get<{ id: string; full_name: string }[]>("/dispatch/technicians")).data,
    enabled,
    staleTime: 5 * 60_000,
  });
}
