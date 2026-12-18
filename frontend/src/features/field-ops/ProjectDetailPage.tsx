import { useEffect, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Trans, useTranslation } from "react-i18next";
import {
  getProject,
  getProjectAssignments,
  getProjectChecklist,
} from "./api";
import { ProjectEvidencePanel } from "./components/ProjectEvidencePanel";
import { ProjectFilesView } from "./components/ProjectFilesView";
import { ProjectTaskBoard } from "./components/ProjectTaskBoard";
import { SignaturesPanel } from "./components/SignaturesPanel";
import { useAuth } from "@/features/auth/AuthContext";
import { useInstallers } from "./module5Api";
import { PinIcon } from "./components/icons";
import { ChecklistPanel } from "./components/ChecklistPanel";
import { ConditionsPanel } from "./components/ConditionsPanel";
import { EquipmentPanel } from "./components/EquipmentPanel";
import { ServicesPanel } from "./components/ServicesPanel";
import { ScopeNotesPanel } from "./components/ScopeNotesPanel";
import { InspectionsPanel } from "./components/InspectionsPanel";
import { CloseInstallationStep, ReleaseOrderStep } from "./components/InstallationPanel";
import { VisitOutcomeCard } from "./components/VisitsPanel";
import { InstallationRecord, closeRequirements, deriveStates, openActaStep, useRecordData } from "./components/InstallationRecord";
import { MaterialsPanel } from "./components/MaterialsPanel";
import { PermitsPanel } from "./components/PermitsPanel";
import { ReviewStep } from "./components/ReviewStep";
import { BillingStep } from "./components/BillingStep";
import { JobCostPanel } from "@/features/warehouse/JobCostPanel";
import { ExtraChargeForm } from "@/features/warehouse/ExtraChargeForm";
import { ProjectDayLogPanel } from "@/features/warehouse/ProjectDayLogPanel";
import { ProjectMiniMap } from "@/features/map/ProjectMiniMap";
import { ProjectCollect } from "@/features/payments/ProjectCollect";
import { hasAnyPermission } from "@/config/navigation";
import { formatDateWith } from "@/lib/format";


function useGeolocation() {
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [status, setStatus] = useState<"idle" | "requesting" | "granted" | "denied">("idle");

  const request = () => {
    if (!navigator.geolocation) {
      setStatus("denied");
      return;
    }
    setStatus("requesting");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
        setStatus("granted");
      },
      () => setStatus("denied"),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  return { coords, status, request };
}

export function ProjectDetailPage() {
  const { t } = useTranslation("fieldOps");
  const { projectId } = useParams<{ projectId: string }>();
  const { hasPermission, user } = useAuth();
  // Contabilidad abre el acta para cobrar pero no ve evidencias: sin esto la
  // pantalla las pedía igual y recibía 403 (QA-REG-10).
  const puedeVerEvidencias = hasPermission("evidence.read_all") || hasPermission("evidence.read_assigned");
  // El presupuesto de la obra: lo ve quien lo arma, quien lo aprueba y quien solo
  // tiene lectura de bodega (Gerencia). Los mismos permisos que exige la API.
  const puedeVerPresupuesto = hasAnyPermission(["budgets.manage", "budgets.approve", "warehouse.read"], user);
  // El diario de obra: lo escribe el técnico y lo lee quien mira la bodega.
  const puedeVerDiario = hasAnyPermission(["daylogs.manage", "warehouse.read"], user);
  // El técnico anota el cobro adicional que recibió en la obra; la oficina lo ve en «Costo del trabajo».
  const puedeAnotarExtra = !puedeVerPresupuesto && hasAnyPermission(["daylogs.manage"], user);
  // De dónde se llegó (la Agenda o la lista de proyectos lo pasan al abrir).
  // Sin eso, por ejemplo con un enlace directo, se vuelve a Proyectos.
  const volver = (useLocation().state as { backTo?: string; backLabel?: string } | null) ?? {};
  const backTo = volver.backTo ?? "/projects";
  const backLabel = volver.backLabel ?? t("detail.backLabel");
  const geo = useGeolocation();

  const { data: project, isLoading: projectLoading } = useQuery({
    queryKey: ["project", projectId],
    queryFn: () => getProject(projectId!),
    enabled: !!projectId,
  });
  const { data: checklist } = useQuery({
    queryKey: ["project-checklist", projectId],
    queryFn: () => getProjectChecklist(projectId!),
    enabled: !!projectId,
  });
  useEffect(() => {
    geo.request();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const recordData = useRecordData(projectId!, project?.status === "completed");
  const paso = useSearchParams()[0].get("paso");
  const proyectoListo = Boolean(project);
  useEffect(() => {
    if (paso && proyectoListo) openActaStep(paso);
  }, [paso, proyectoListo]);
  const { data: installers } = useInstallers(hasPermission("dispatch.manage"));
  const { data: turnos } = useQuery({
    queryKey: ["project-assignments", projectId],
    queryFn: () => getProjectAssignments(projectId!),
    enabled: !!projectId,
  });

  if (projectLoading || !project) return <p>{t("detail.loading")}</p>;
  const cerrada = project.status === "completed";
  // Trabajo particular: nace de una cotización. Solo ahí se agregan servicios.
  const esParticular = Boolean(project.quote_id) || project.project_type === "particular";
  // El técnico que fue responsable antes o va de ayudante ve la obra sin
  // llenarla: el personal rota y el nuevo sigue donde el otro terminó.
  const trabaja = project.my_access !== "read_only";
  const estados = deriveStates(project, recordData);
  // Se instala sin el permiso aprobado, o sin permiso registrado, pero el expediente
  // no se cierra sin él (cliente, 5 nov 2026). Solo aplica a la obra de un expediente.
  const faltaPermiso = project.status !== "cancelled" && Boolean(project.case_id)
    && !(recordData.permits.length > 0 && recordData.permits.every((p) => p.is_cleared));
  const technicianName = project.primary_technician_user_id
    ? project.primary_technician_user_id === user?.id
      ? user.full_name
      : installers?.find((x) => x.id === project.primary_technician_user_id)?.full_name
        ?? turnos?.find((x) => x.current)?.technician_name ?? t("detail.assigned")
    : null;

  return (
    <div className="acta-page">
      <Link to={backTo} className="acta-back">
        <span aria-hidden="true">‹</span> {t("detail.backTo", { label: backLabel })}
      </Link>
      {project.status === "cancelled" && (
        <div className="info-banner read-only-banner" role="status">
          <Trans i18nKey="detail.canceledBanner" ns="fieldOps" values={{ reason: project.cancel_reason ?? "" }} components={{ strong: <strong /> }} />
        </div>
      )}
      {faltaPermiso && (
        <div className="info-banner permit-missing-banner" role="status">
          <Trans i18nKey="detail.permitMissing" ns="fieldOps" components={{ strong: <strong /> }} />{" "}
          <button type="button" className="acta-link" onClick={() => openActaStep("permit")}>{t("detail.viewPermit")}</button>
        </div>
      )}
      {!trabaja && project.status !== "cancelled" && (
        <div className="info-banner read-only-banner" role="status">
          <Trans i18nKey="detail.readOnlyBanner" ns="fieldOps" components={{ strong: <strong /> }}
            values={{ name: turnos?.find((x) => x.current)?.technician_name ?? t("detail.anotherTechnician") }} />
        </div>
      )}
      <InstallationRecord
        project={project}
        technicianName={technicianName && (project.crew_members ?? []).length > 0
          ? `${technicianName} + ${project.crew_members!.map((m) => m.name ?? "—").join(", ")}`
          : technicianName}
        steps={[
          {
            key: "permit", title: t("detail.step.permit"), ...estados.permit,
            body: <PermitsPanel projectId={project.id} canManage={hasPermission("permits.manage")} />,
          },
          {
            key: "release", title: t("detail.step.release"), ...estados.release,
            body: (
              <>
                <ReleaseOrderStep project={project} canSchedule={hasPermission("dispatch.manage")} />
                <VisitOutcomeCard project={project} coords={geo.coords}
                  canReport={hasPermission("checklists.complete") && trabaja}
                  canSchedule={hasPermission("dispatch.manage")} canCancel={hasPermission("projects.close")} />
                <h4 className="acta-section-title">{t("detail.materialsHeading")}</h4>
                <MaterialsPanel projectId={project.id} canManage={hasPermission("projects.update") && trabaja} closed={cerrada}
                  hasTechnician={Boolean(project.primary_technician_user_id && project.scheduled_date)} />
                <AssignmentsHistory projectId={project.id} />
              </>
            ),
          },
          {
            key: "checklist", title: t("detail.step.checklist"), ...estados.checklist,
            body: (
              <>
                {(checklist ?? []).length > 0 && (
                  <ConditionsPanel project={project} canEdit={hasPermission("checklists.complete") && trabaja} />
                )}
                <ChecklistPanel project={project} items={checklist ?? []}
                  canEdit={hasPermission("checklists.complete") && trabaja} coords={geo.coords} />
              </>
            ),
          },
          {
            key: "scope", title: t("detail.step.scope"),
            state: project.scope_of_work ? "done" : "current",
            body: <ScopeNotesPanel project={project} canEdit={hasPermission("equipment.manage") && trabaja} />,
          },
          {
            key: "equipment", title: t("detail.step.equipment"), ...estados.equipment,
            body: <EquipmentPanel projectId={project.id} canManage={hasPermission("equipment.manage") && trabaja} closed={cerrada}
              confirmedAt={project.equipment_confirmed_at} />,
          },
          // Servicios (trabajo particular): el técnico agrega lo que hizo con su
          // precio; alimentan el cobro cuando la oficina los importa a la factura.
          ...(esParticular ? [{
            key: "services", title: t("detail.step.services"), state: "current" as const,
            body: <ServicesPanel projectId={project.id} canManage={hasPermission("equipment.manage") && trabaja} closed={cerrada} />,
          }] : []),
          // Todas las evidencias de la instalación van en el acta (cliente, 5 nov 2026).
          ...(puedeVerEvidencias ? [{
            key: "evidence", title: t("detail.step.evidence"), ...estados.evidence,
            body: <ProjectEvidencePanel projectId={project.id} canUpload={trabaja} geoStatus={geo.status} coords={geo.coords} />,
          }] : []),
          {
            key: "signatures", title: t("detail.step.signatures"), ...estados.signatures,
            body: <SignaturesPanel projectId={project.id} canSign={hasPermission("evidence.create") && trabaja} />,
          },
          {
            key: "close", title: t("detail.step.close"), ...estados.close,
            body: (
              <CloseInstallationStep project={project} canClose={hasPermission("checklists.complete") && trabaja}
                requirements={closeRequirements(project, recordData)} />
            ),
          },
          {
            key: "review", title: t("detail.step.review"), ...estados.review,
            body: <ReviewStep project={project} canReview={hasPermission("checklists.approve")} />,
          },
          {
            key: "inspection", title: t("detail.step.inspection"), ...estados.inspection,
            body: (
              <InspectionsPanel projectId={project.id} canManage={hasPermission("inspections.manage")}
                installationClosed={cerrada} />
            ),
          },
          {
            key: "billing", title: t("detail.step.billing"), ...estados.billing,
            body: (
              <BillingStep project={project} canCreate={hasPermission("billing.submit")}
                canRead={hasPermission("invoices.read")} canUploadPermit={hasPermission("permits.manage")} />
            ),
          },
        ]}
      />

      <section className="acta acta-annex" aria-label={t("detail.annexAria")}>
        <header className="annex-header">
          <div>
            <h2 className="acta-title">{t("detail.annexTitle")}</h2>
            <p className="acta-lead">{t("detail.annexLead")}</p>
          </div>
          <span className={`annex-gps ${geo.status === "granted" && geo.coords ? "is-on" : "is-off"}`}>
            <PinIcon size={16} />
            {geo.status === "granted" && geo.coords
              ? <Trans i18nKey="detail.gpsOn" ns="fieldOps" values={{ coords: `${geo.coords.latitude.toFixed(4)}, ${geo.coords.longitude.toFixed(4)}` }} components={{ strong: <strong /> }} />
              : geo.status === "denied" ? t("detail.gpsDenied") : t("detail.gpsSearching")}
          </span>
        </header>

        <ProjectMiniMap projectId={project.id} />

        <ProjectFilesView projectId={project.id} caseId={project.case_id} />

        <ProjectCollect projectId={project.id} />

        <ProjectTaskBoard projectId={project.id} />

        {puedeVerPresupuesto && <JobCostPanel projectId={project.id} />}
        {puedeAnotarExtra && trabaja && (
          <section className="annex-section" aria-labelledby="anexo-extra">
            <div className="annex-section-head"><h3 id="anexo-extra">{t("detail.extraTitle")}</h3></div>
            <p className="acta-lead">{t("detail.extraLead")}</p>
            <ExtraChargeForm projectId={project.id} />
          </section>
        )}

        {puedeVerDiario && <ProjectDayLogPanel projectId={project.id} soloLectura={!trabaja}
          equipo={[project.primary_technician_user_id, ...(project.helper_user_ids ?? [])].filter((x): x is string => Boolean(x))} />}
      </section>
    </div>
  );
}

/**
 * Quién fue el técnico responsable de la obra (plan bodega-cierre, fase 5).
 * El personal rota: la «Orden liberada» se vuelve a guardar con otro técnico y
 * el nuevo sigue donde el otro terminó. Solo se muestra cuando ya hubo cambio.
 */
function AssignmentsHistory({ projectId }: { projectId: string }) {
  const { t } = useTranslation("fieldOps");
  const { data: turnos } = useQuery({
    queryKey: ["project-assignments", projectId],
    queryFn: () => getProjectAssignments(projectId),
  });
  if (!turnos || turnos.length < 2) return null;
  const fecha = (iso: string) => formatDateWith(iso, { day: "numeric", month: "short" });
  return (
    <div className="assignments-history">
      <h4 className="acta-section-title">{t("detail.assignmentsTitle")}</h4>
      <ol>
        {turnos.map((x, i) => (
          <li key={`${x.technician_user_id}-${i}`} className={x.current ? "is-current" : undefined}>
            <strong>{x.technician_name ?? t("detail.technician")}</strong>
            <span>
              {x.current ? t("detail.since", { date: fecha(x.started_on) })
                : t("detail.range", { from: fecha(x.started_on), to: fecha(x.ended_on ?? x.started_on) })}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
