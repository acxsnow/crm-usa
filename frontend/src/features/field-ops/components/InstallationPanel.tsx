import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  apiErrorMessage,
  checkScheduleConflicts,
  closeInstallation,
  fieldKeys,
  getInstallationGaps,
  getVisitStatus,
  hhmm,
  isScheduleConflict,
  localISODate,
  scheduleInstallation,
  useInstallers,
  useRefreshProject,
  visitKeys,
  type ScheduleConflict,
  type ScheduleInput,
} from "@/features/field-ops/module5Api";
import { ConflictNotice, ScheduleTimeFields, useSlotLabel } from "./ScheduleConflicts";
import { listProjectReleases } from "@/features/warehouse/api";
import { formatDateTimeWith, formatDateWith } from "@/lib/format";
import type { Project } from "@/types/fieldOps";
import type { Requirement } from "./InstallationRecord";

/** Paso "Orden liberada": técnico y fecha (spec D5.9). */
export function ReleaseOrderStep({ project, canSchedule }: { project: Project; canSchedule: boolean }) {
  const { t } = useTranslation("fieldOps");
  const refresh = useRefreshProject(project.id);
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const { data: tecnicos } = useInstallers(canSchedule);
  const actual = project.primary_technician_user_id ?? "";
  const [tecnico, setTecnico] = useState(actual);
  const [fecha, setFecha] = useState(project.scheduled_date ?? "");
  // Una visita fallida deja la obra sin fecha: el formulario se vacía para que
  // se elija una nueva, en vez de seguir mostrando la vieja (QA del 31 oct).
  useEffect(() => { setFecha(project.scheduled_date ?? ""); }, [project.scheduled_date]);
  useEffect(() => { setTecnico(actual); }, [actual]);
  // Los que van con el responsable (como en Housecall Pro, 1 dic 2026).
  const equipoActual = (project.helper_user_ids ?? []).join(",");
  const [equipo, setEquipo] = useState<string[]>(project.helper_user_ids ?? []);
  useEffect(() => { setEquipo(equipoActual ? equipoActual.split(",") : []); }, [equipoActual]);
  const alternar = (id: string) => setEquipo((e) => (e.includes(id) ? e.filter((x) => x !== id) : [...e, id]));
  // Horario de la visita (1 dic 2026): sin hora es «Todo el día».
  const [inicio, setInicio] = useState(hhmm(project.scheduled_start_time));
  const [fin, setFin] = useState(hhmm(project.scheduled_end_time));
  useEffect(() => { setInicio(hhmm(project.scheduled_start_time)); }, [project.scheduled_start_time]);
  useEffect(() => { setFin(hhmm(project.scheduled_end_time)); }, [project.scheduled_end_time]);
  // El horario se cruza con otra obra: se muestra con cuál y la oficina decide.
  const [choques, setChoques] = useState<ScheduleConflict[] | null>(null);
  // Con la orden ya liberada solo se ve el resumen: el formulario se abre con
  // «Cambiar técnico o fecha» (QA del 31 oct: parecía que faltaba liberarla).
  const [editando, setEditando] = useState(false);
  const liberada = Boolean(actual && project.scheduled_date);
  function cancelarCambio() {
    setEditando(false); setTecnico(actual); setFecha(project.scheduled_date ?? ""); setError(null);
    setEquipo(project.helper_user_ids ?? []); setChoques(null);
    setInicio(hhmm(project.scheduled_start_time)); setFin(hhmm(project.scheduled_end_time));
  }
  // Cambiar el responsable de una obra ya iniciada (el personal rota): el nuevo
  // sigue desde hoy, y la fecha programada original ya pasó y no se acepta.
  const cambiaTecnico = Boolean(actual) && tecnico !== actual;
  function elegirTecnico(id: string) {
    setTecnico(id);
    if (actual && id !== actual && (!fecha || fecha < localISODate())) setFecha(localISODate());
  }

  const datos = (): ScheduleInput => ({
    technician_user_id: tecnico, scheduled_date: fecha, helper_user_ids: equipo.filter((x) => x !== tecnico),
    start_time: inicio || null, end_time: inicio ? fin || null : null,
  });
  const schedule = useMutation({
    mutationFn: (confirmado: boolean) => scheduleInstallation(project.id, { ...datos(), allow_conflicts: confirmado }),
    onSuccess: () => {
      setError(null);
      setChoques(null);
      setEditando(false);
      // El historial de responsables cambia cuando cambia el técnico.
      queryClient.invalidateQueries({ queryKey: ["project-assignments", project.id] });
      return refresh();
    },
    onError: async (err) => {
      if (isScheduleConflict(err)) {
        setError(null);
        try {
          setChoques(await checkScheduleConflicts(project.id, datos()));
          return;
        } catch { /* sin la lista, se muestra el mensaje del servidor */ }
      }
      setError(apiErrorMessage(err));
    },
  });

  if (project.status === "cancelled") return null;
  if (!canSchedule || project.status === "completed") {
    return <p className="acta-empty">{t("release.onlyOffice")}</p>;
  }
  return (
    <>
    <ReleaseSummary project={project} technicianName={(tecnicos ?? []).find((x) => x.id === actual)?.full_name} />
    {liberada && !editando ? (
      <div className="acta-actions" style={{ justifyContent: "flex-start", marginBottom: 4 }}>
        <button type="button" className="acta-btn is-small" onClick={() => setEditando(true)}>{t("release.changeTechOrDate")}</button>
      </div>
    ) : (
    <form className="panel-form" onSubmit={(e) => { e.preventDefault(); setChoques(null); schedule.mutate(false); }}>
      {liberada && (
        <p className="acta-lead" style={{ gridColumn: "1 / -1", margin: 0 }}>
          {t("release.rescheduleNote")}
        </p>
      )}
      {error && <p className="form-error" role="alert" style={{ gridColumn: "1 / -1" }}>{error}</p>}
      <div className="field">
        <label htmlFor="orden-tecnico">{t("release.technician")}</label>
        <select id="orden-tecnico" required value={tecnico} onChange={(e) => elegirTecnico(e.target.value)}>
          <option value="">{t("release.chooseTech")}</option>
          {(tecnicos ?? []).map((x) => (
            <option key={x.id} value={x.id}>{x.full_name}</option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="orden-fecha">{cambiaTecnico ? t("release.continuesFrom") : t("release.installDate")}</label>
        {/* Sin mínimo: a veces la obra se registra después de hecha (cliente, 1 dic 2026). */}
        <input id="orden-fecha" type="date" required value={fecha}
          onChange={(e) => { setFecha(e.target.value); setChoques(null); }} />
      </div>
      <ScheduleTimeFields idPrefix="orden" start={inicio} end={fin}
        onStart={(v) => { setInicio(v); setChoques(null); if (!v) setFin(""); }}
        onEnd={(v) => { setFin(v); setChoques(null); }} />
      {cambiaTecnico && (
        <p className="acta-lead" style={{ gridColumn: "1 / -1" }}>
          {t("release.handoverNote")}
        </p>
      )}
      <fieldset className="release-crew" style={{ gridColumn: "1 / -1" }}>
        <legend>{t("release.crew")}</legend>
        <p className="acta-item-note">{t("release.crewHint")}</p>
        <div className="release-crew-list">
          {(tecnicos ?? []).filter((x) => x.id !== tecnico).map((x) => (
            <label key={x.id} className={`release-crew-option${equipo.includes(x.id) ? " is-on" : ""}`}>
              <input type="checkbox" checked={equipo.includes(x.id)} onChange={() => alternar(x.id)} />
              {x.full_name}
            </label>
          ))}
        </div>
      </fieldset>
      {choques && choques.length > 0 && (
        <div style={{ gridColumn: "1 / -1" }}>
          <ConflictNotice conflicts={choques} saving={schedule.isPending}
            onCancel={() => setChoques(null)} onConfirm={() => schedule.mutate(true)} />
        </div>
      )}
      <div className="acta-actions" style={{ gridColumn: "1 / -1", justifyContent: "flex-start" }}>
        <button type="submit" className="acta-btn is-primary" disabled={schedule.isPending}>
          {schedule.isPending ? t("release.saving") : cambiaTecnico ? t("release.changeTech") : liberada ? t("release.saveChanges") : t("release.releaseOrder")}
        </button>
        {liberada && <button type="button" className="acta-btn is-quiet" onClick={cancelarCambio}>{t("release.cancel")}</button>}
      </div>
    </form>
    )}
    </>
  );
}

const fechaLarga = (iso: string) => formatDateWith(iso, { weekday: "long", day: "numeric", month: "long" });
const momento = (iso: string) => formatDateTimeWith(iso, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * En qué está la orden, en claro (QA de José, 31 oct): quién instala y cuándo,
 * cuándo y quién la liberó, si fue tras una visita fallida y cómo va el
 * material de bodega. Antes solo se veía el formulario y el chulo verde.
 */
function ReleaseSummary({ project, technicianName }: { project: Project; technicianName?: string }) {
  const { t } = useTranslation("fieldOps");
  const horario = useSlotLabel();
  const { data: estado } = useQuery({ queryKey: visitKeys.status(project.id), queryFn: () => getVisitStatus(project.id) });
  const { data: salidas } = useQuery({
    queryKey: ["warehouse-releases", "obra", project.id], queryFn: () => listProjectReleases(project.id), retry: false,
  });
  const vigentes = (salidas ?? []).filter((s) => s.status !== "anulada" && s.status !== "rechazada");
  const entregadas = vigentes.filter((s) => s.status === "entregada");
  const pendientes = vigentes.filter((s) => s.status !== "entregada");
  const liberada = estado?.last_release;

  if (!project.scheduled_date) {
    if (!project.failed_visits_count) return null;
    return (
      <div className="release-summary is-warning" role="status">
        <strong>{t("release.noDateTitle")}</strong>
        <span>{t("release.noDateBody")}</span>
      </div>
    );
  }
  return (
    <div className="release-summary" role="status">
      <strong>
        {t("release.installsOn", { name: technicianName ?? t("release.theTechnician"), date: fechaLarga(project.scheduled_date) })}
        {liberada?.after_failed_visit ? t("release.afterFailed") : ""}.
      </strong>
      <span>{t("schedule.at", { slot: horario(project.scheduled_start_time, project.scheduled_end_time) })}</span>
      {(project.crew_members ?? []).length > 0 && (
        <span>{t("release.withCrew", { names: project.crew_members!.map((m) => m.name ?? "—").join(", ") })}</span>
      )}
      {liberada && <span>{liberada.by_name ? t("release.releasedAtBy", { when: momento(liberada.at), who: liberada.by_name }) : t("release.releasedAt", { when: momento(liberada.at) })}</span>}
      {salidas && (
        vigentes.length === 0 ? (
          <span className="is-pending">{t("release.noMaterial")}</span>
        ) : (
          <span>
            {t("release.material", { detail: [
              entregadas.length ? t("release.materialDelivered", { count: entregadas.length }) : null,
              pendientes.length ? t("release.materialPending", { numbers: pendientes.map((s) => s.number ?? t("release.draft")).join(", ") }) : null,
            ].filter(Boolean).join(" · ") })}
          </span>
        )
      )}
    </div>
  );
}

/**
 * Paso "Cierre": todos los requisitos del cierre, cada uno marcado en verde
 * cuando se cumple, para ver el avance y no solo lo que falta. El botón se
 * habilita cuando el backend confirma que no falta nada.
 */
export function CloseInstallationStep({ project, canClose, requirements }: {
  project: Project; canClose: boolean; requirements: Requirement[];
}) {
  const { t } = useTranslation("fieldOps");
  const refresh = useRefreshProject(project.id);
  const [error, setError] = useState<string | null>(null);
  const [observaciones, setObservaciones] = useState("");
  const cerrada = project.status === "completed";
  const { data: gaps } = useQuery({
    queryKey: fieldKeys.gaps(project.id),
    queryFn: () => getInstallationGaps(project.id),
    enabled: !cerrada,
  });

  const close = useMutation({
    mutationFn: () => closeInstallation(project.id, observaciones || undefined),
    onSuccess: () => {
      setError(null);
      return refresh();
    },
    onError: (err) => setError(apiErrorMessage(err)),
  });

  const cumplidos = requirements.filter((r) => r.done).length;
  return (
    <div className="acta-body">
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="acta-requirements">
        <div className="acta-progress">
          <span>{t("close.progress", { done: cumplidos, total: requirements.length })}</span>
          <span className="acta-progress-bar" aria-hidden="true">
            <span style={{ width: `${requirements.length ? (cumplidos / requirements.length) * 100 : 0}%` }} />
          </span>
        </div>
        <ul>
          {requirements.map((r) => (
            <li key={r.label} className={r.done ? "is-done" : undefined}>
              <span className="acta-tick" aria-hidden="true">{r.done ? "✓" : ""}</span>
              <span>{r.label}</span>
              <span className="visually-hidden">{r.done ? t("close.met") : t("close.pending")}</span>
            </li>
          ))}
        </ul>
      </div>
      {cerrada ? (
        <p className="acta-empty">{t("close.closedFrozen")}</p>
      ) : canClose && (
        <form className="acta-reason" onSubmit={(e) => { e.preventDefault(); close.mutate(); }}>
          <label htmlFor="cierre-observaciones">{t("close.notesLabel")}</label>
          <input id="cierre-observaciones" value={observaciones} onChange={(e) => setObservaciones(e.target.value)}
            placeholder={t("close.notesPlaceholder")} />
          <div className="acta-actions">
            <button type="submit" className="acta-btn is-primary" disabled={!gaps?.can_close || close.isPending}>
              {close.isPending ? t("close.closing") : t("close.close")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
