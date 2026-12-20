import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import i18n from "@/i18n";
import { formatDateWith } from "@/lib/format";

import { getAttestation, getProjectChecklist, listProjectEvidencePage } from "@/features/field-ops/api";
import {
  fieldKeys,
  getInstallationGaps,
  listEquipment,
  listInspections,
  getPermitState,
  listPermits,
  permitStateKey,
} from "@/features/field-ops/module5Api";
import type { Project } from "@/types/fieldOps";
import { CheckCircleIcon, CheckIcon, ClockIcon, DotIcon, LockIcon } from "./icons";
import { attestationKey } from "./SignaturesPanel";

const STATE_CHIP: Record<StepState, { icon: ReactNode }> = {
  done: { icon: <CheckCircleIcon size={16} /> },
  current: { icon: <DotIcon size={14} /> },
  pending: { icon: <ClockIcon size={16} /> },
  locked: { icon: <LockIcon size={15} /> },
};

export type StepState = "done" | "current" | "pending" | "locked";

export interface RecordStep {
  key: string;
  title: string;
  state: StepState;
  /** Una línea: qué quedó hecho, o qué falta para habilitarlo. */
  summary?: string;
  /** Texto del chip en vez del genérico del estado ("Pagado", "Rechazado"). */
  chip?: string;
  body: ReactNode;
}

const STAGE_ORDER = [
  "approved", "permit_in_progress", "ready_to_install", "installed",
  "inspection_pending", "billing_in_progress", "paid", "closed",
];

function stageAtLeast(project: Project, stage: string): boolean {
  const actual = project.case_stage_code;
  if (!actual) return false;
  return STAGE_ORDER.indexOf(actual) >= STAGE_ORDER.indexOf(stage);
}

function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  return formatDateWith(iso, { day: "numeric", month: "short" });
}

/**
 * Los datos que el acta necesita para saber en qué paso va. Son las mismas
 * consultas que usan los pasos por dentro (misma clave), así que no se piden
 * dos veces.
 */
export function useRecordData(projectId: string, closed: boolean) {
  const permits = useQuery({ queryKey: fieldKeys.permits(projectId), queryFn: () => listPermits(projectId) });
  // Estado del permiso con documentos (20 dic 2026): aprobado = permiso firmado por el inspector.
  const permitState = useQuery({ queryKey: permitStateKey(projectId), queryFn: () => getPermitState(projectId) });
  const equipment = useQuery({ queryKey: fieldKeys.equipment(projectId), queryFn: () => listEquipment(projectId) });
  const inspections = useQuery({ queryKey: fieldKeys.inspections(projectId), queryFn: () => listInspections(projectId) });
  const checklist = useQuery({ queryKey: fieldKeys.checklist(projectId), queryFn: () => getProjectChecklist(projectId) });
  const attestation = useQuery({ queryKey: attestationKey(projectId), queryFn: () => getAttestation(projectId) });
  // La misma consulta que la primera página de «Evidencias»: comparten caché.
  const evidence = useQuery({ queryKey: ["project-evidence", projectId, 1],
    queryFn: () => listProjectEvidencePage(projectId, 1, 12) });
  const gaps = useQuery({
    queryKey: fieldKeys.gaps(projectId),
    queryFn: () => getInstallationGaps(projectId),
    enabled: !closed,
  });
  return {
    permits: permits.data ?? [],
    permitState: permitState.data ?? null,
    equipment: equipment.data ?? [],
    inspections: inspections.data ?? [],
    checklist: checklist.data ?? [],
    attestation: attestation.data ?? null,
    evidenceCount: evidence.data?.total ?? 0,
    gaps: gaps.data,
  };
}

/**
 * Calcula el estado de cada paso a partir de los hechos registrados y la etapa
 * del expediente. El orden del acta es el orden real del trabajo en campo.
 */
export function deriveStates(project: Project, data: ReturnType<typeof useRecordData>) {
  const closed = project.status === "completed";
  const permitsCleared = Boolean(data.permitState?.approved);
  const released = Boolean(project.scheduled_date && project.primary_technician_user_id);
  const required = data.checklist.filter((i) => i.is_required &&
    (!i.condition_code || (project.installation_conditions ?? []).includes(i.condition_code)));
  const confirmed = required.filter((i) => i.is_complete || i.not_applicable).length;
  // Un trabajo particular (sin programa) no trae checklist: no hay nada que confirmar.
  const sinChecklist = data.checklist.length === 0;
  const checklistDone = sinChecklist || (required.length > 0 && confirmed === required.length);
  const lastInspection = data.inspections[data.inspections.length - 1];
  const inspectionPassed = lastInspection?.result === "passed";

  const done = {
    permit: permitsCleared || stageAtLeast(project, "ready_to_install"),
    release: released,
    checklist: checklistDone || closed,
    equipment: (data.equipment.length > 0 && Boolean(project.equipment_confirmed_at)) || closed,
    evidence: data.evidenceCount > 0 || closed,
    // Las firmas no bloquean el cierre (decisión pendiente con Mariana): son
    // el paso actual mientras falten, pero «Cierre» sigue disponible.
    signatures: Boolean(data.attestation?.is_fully_signed),
    close: closed,
    review: Boolean(project.technician_info_confirmed),
    inspection: inspectionPassed,
    billing: stageAtLeast(project, "paid"),
  };
  const order: (keyof typeof done)[] = [
    "permit", "release", "checklist", "equipment", "evidence", "signatures", "close", "review", "inspection", "billing",
  ];
  // El permiso no frena la instalación (cliente, 5 nov 2026): nunca es «el paso
  // actual»; lo recuerda el aviso de la obra y el cierre del expediente lo exige.
  const current = order.find((k) => k !== "permit" && !done[k]);

  const state = (k: keyof typeof done, lockedWhen = false): StepState =>
    done[k] ? "done" : lockedWhen ? "locked" : k === current ? "current" : "pending";

  // El aprobado sale del permiso firmado subido; la fecha de aprobación solo existe
  // en los registros viejos, y el vencimiento puede venir de la obra o de ellos.
  const lastPermit = data.permits[data.permits.length - 1];
  const aprobadoEl = lastPermit?.approved_on ?? null;
  const venceEl = data.permitState?.expires_on ?? null;
  const t = i18n.getFixedT(null, "fieldOps");
  return {
    permit: {
      state: state("permit"),
      summary: permitsCleared
        ? aprobadoEl && venceEl
          ? t("record.permit.approvedOnExpires", { date: shortDate(aprobadoEl), expires: shortDate(venceEl) })
          : aprobadoEl ? t("record.permit.approvedOn", { date: shortDate(aprobadoEl) })
          : venceEl ? t("record.permit.approvedExpires", { expires: shortDate(venceEl) })
          : t("record.permit.approved")
        : data.permitState?.filed ? t("record.permit.waiting") : t("record.permit.none"),
    },
    release: {
      state: state("release"),
      summary: released ? t("record.release.scheduled", { date: shortDate(project.scheduled_date) }) : t("record.release.none"),
    },
    checklist: {
      state: state("checklist"),
      summary: sinChecklist ? t("record.checklist.none") : t("record.checklist.progress", { done: confirmed, total: required.length }),
    },
    equipment: {
      state: state("equipment"),
      summary: !data.equipment.length
        ? t("record.equipment.none")
        : project.equipment_confirmed_at || closed
          ? data.equipment.map((e) => `${e.brand} ${e.model}`).join(", ")
          : t("record.equipment.registered", { count: data.equipment.length }),
    },
    evidence: {
      state: state("evidence"),
      summary: data.evidenceCount
        ? t("record.evidence.files", { count: data.evidenceCount })
        : t("record.evidence.hint"),
    },
    signatures: {
      state: state("signatures"),
      summary: data.attestation?.is_fully_signed
        ? t("record.signatures.full")
        : data.attestation?.technician_signed_at
          ? data.attestation.customer_link_sent_to ? t("record.signatures.waitingCustomerSent") : t("record.signatures.waitingCustomer")
          : data.attestation?.customer_signed_at ? t("record.signatures.waitingTechnician") : t("record.signatures.both"),
    },
    close: {
      state: state("close"),
      summary: closed
        ? t("record.close.closedOn", { date: shortDate(project.completed_date) })
        : project.returned_reason ? t("record.close.returned", { reason: project.returned_reason })
        : data.gaps && !data.gaps.can_close ? t("record.close.missing", { count: data.gaps.missing.length }) : t("record.close.ready"),
    },
    review: {
      state: state("review", !closed),
      summary: project.technician_info_confirmed
        ? t("record.review.confirmed")
        : closed ? t("record.review.waiting") : t("record.review.unlocksOnClose"),
    },
    inspection: {
      state: state("inspection", !closed && !lastInspection),
      summary: inspectionPassed
        ? data.inspections.length > 1 ? t("record.inspection.passedAttempt", { n: data.inspections.length }) : t("record.inspection.passed")
        : lastInspection?.result === "pending" ? t("record.inspection.scheduled", { date: shortDate(lastInspection.scheduled_for) })
        : lastInspection?.result === "failed" ? t("record.inspection.failed")
        : t("record.review.unlocksOnClose"),
    },
    billing: {
      // Sin expediente (trabajo particular) el cobro es al cliente: se abre
      // desde el principio, por ejemplo para un anticipo (1 dic 2026).
      state: state("billing", Boolean(project.case_id) && !project.technician_info_confirmed),
      summary: !project.case_id && project.quote_number ? t("record.billing.customer", { quote: project.quote_number })
        : stageAtLeast(project, "paid") ? t("record.billing.paid")
        : project.case_stage_code === "billing_in_progress"
          ? (billingSubstatus(project.case_substatus_code) ?? t("record.billingDefault"))
          : project.technician_info_confirmed ? t("record.billing.ready") : t("record.billing.unlocks"),
    },
  };
}

const BILLING_SUBSTATUSES = ["invoice_pending", "submitted", "rejected_by_program"] as const;

/** El sub-estado del cobro en el idioma activo (undefined si no es de cobro). */
function billingSubstatus(code: string | null | undefined): string | undefined {
  const known = BILLING_SUBSTATUSES.find((c) => c === code);
  return known ? i18n.t(`fieldOps:record.substatus.${known}`) : undefined;
}

const OPEN_STEP_EVENT = "acta:open-step";

/** Abre un paso del acta y baja hasta él (lo usa «Guardar equipos instalados»). */
export function openActaStep(key: string) {
  window.dispatchEvent(new CustomEvent(OPEN_STEP_EVENT, { detail: key }));
}

/**
 * La lista de pasos con riel numerado del acta. La usan el acta de instalación
 * y las hojas del módulo 6 (cobro y cotización): el mismo lenguaje visual para
 * todo lo que es un proceso en orden.
 */
export function ActaSteps({ steps }: { steps: RecordStep[] }) {
  const { t } = useTranslation("fieldOps");
  // Abierto por defecto: el paso actual. Los demás se abren a mano.
  const [open, setOpen] = useState<Set<string>>(() => new Set(steps.filter((s) => s.state === "current").map((s) => s.key)));
  // Al completarse un paso, el siguiente se abre solo: el acta guía sin que
  // haya que buscar dónde sigue.
  const currentKey = steps.find((s) => s.state === "current")?.key;
  useEffect(() => {
    if (currentKey) setOpen((prev) => (prev.has(currentKey) ? prev : new Set(prev).add(currentKey)));
  }, [currentKey]);
  // Un paso puede invitar al siguiente aunque los anteriores no estén completos
  // (al guardar los equipos se abren las firmas): ver `openActaStep`.
  useEffect(() => {
    const abrir = (e: Event) => {
      const key = (e as CustomEvent<string>).detail;
      setOpen((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
      window.setTimeout(() => document.getElementById(`acta-step-${key}`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
    };
    window.addEventListener(OPEN_STEP_EVENT, abrir);
    return () => window.removeEventListener(OPEN_STEP_EVENT, abrir);
  }, []);

  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });

  return (
    <ol className="acta-steps">
      {steps.map((step, n) => {
        const isOpen = open.has(step.key) && step.state !== "locked";
        return (
          <li key={step.key} id={`acta-step-${step.key}`} className={`acta-step is-${step.state}`}>
            <span className="acta-step-marker" aria-hidden="true">
              {step.state === "done" ? <CheckIcon size={16} strokeWidth={2.6} /> : n + 1}
            </span>
            <button
              type="button"
              className="acta-step-head"
              aria-expanded={isOpen}
              disabled={step.state === "locked"}
              onClick={() => toggle(step.key)}
            >
              <span className="acta-step-text">
                <span className="acta-step-title">{step.title}</span>
                {step.summary && <span className="acta-step-summary">{step.summary}</span>}
              </span>
              <span className={`acta-chip is-${step.state}`}>
                {STATE_CHIP[step.state].icon}
                {step.chip ?? t(`record.state.${step.state}`)}
              </span>
            </button>
            {isOpen && <div className="acta-step-body"><div className="acta-step-card">{step.body}</div></div>}
          </li>
        );
      })}
    </ol>
  );
}

export function InstallationRecord({ project, technicianName, steps }: {
  project: Project;
  technicianName: string | null;
  steps: RecordStep[];
}) {
  const { t } = useTranslation("fieldOps");
  return (
    <article className="acta" aria-label={t("record.aria")}>
      <header className="acta-header">
        <div className="acta-title-row">
          <h1 className="acta-title">{t("record.title")}</h1>
          {project.case_stage_label && (
            <span className="acta-stage">
              {/* El sub-estado dice más que la etapa cuando existe. */}
              {project.case_substatus_code === "install_scheduled" ? t("record.stage.install_scheduled")
                : project.case_substatus_code === "inspection_approved" ? t("record.stage.inspection_approved")
                : billingSubstatus(project.case_substatus_code) ?? project.case_stage_label}
            </span>
          )}
        </div>
        <dl className="acta-meta">
          {project.case_number || !project.quote_number
            ? <div><dt>{t("record.project")}</dt><dd className="acta-data">{project.case_number ?? t("record.noProject")}</dd></div>
            : <div><dt>{t("record.quote")}</dt><dd className="acta-data">{project.quote_number}</dd></div>}
          <div>
            <dt>{t("record.address")}</dt>
            <dd>{[project.address_street, project.address_unit, project.address_city].filter(Boolean).join(", ")}</dd>
          </div>
          <div><dt>{t("record.technician")}</dt><dd>{technicianName ?? t("record.unassigned")}</dd></div>
          <div><dt>{t("record.date")}</dt><dd>{project.scheduled_date ? shortDate(project.scheduled_date) : t("record.unscheduled")}</dd></div>
        </dl>
      </header>
      <ActaSteps steps={steps} />
    </article>
  );
}

export interface Requirement {
  label: string;
  done: boolean;
}

/**
 * Todo lo que exige el cierre, cumplido o no, en el orden del acta. Misma
 * regla que el backend (`installation_gaps`): las líneas obligatorias que
 * aplican a esta casa, más al menos un equipo registrado. El backend sigue
 * siendo quien decide si se puede cerrar; esto es para ver el avance.
 */
export function closeRequirements(project: Project, data: ReturnType<typeof useRecordData>): Requirement[] {
  const condiciones = project.installation_conditions ?? [];
  const lineas = data.checklist
    .filter((i) => i.is_required && (!i.condition_code || condiciones.includes(i.condition_code)))
    .map((i) => ({ label: i.label, done: i.is_complete || i.not_applicable }));
  const equipo = data.equipment[0];
  const t = i18n.getFixedT(null, "fieldOps");
  return [
    ...lineas,
    {
      label: equipo
        ? t("record.req.equipmentRecorded", { name: `${equipo.brand} ${equipo.model}` })
        : t("record.req.recordEquipment"),
      done: data.equipment.length > 0,
    },
    ...(data.equipment.length > 0
      ? [{ label: t("record.req.saveList"), done: Boolean(project.equipment_confirmed_at) }]
      : []),
  ];
}
