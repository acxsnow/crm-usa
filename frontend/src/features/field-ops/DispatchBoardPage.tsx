import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { PageHeader } from "@/components/ui/PageHeader";
import { apiClient } from "@/lib/apiClient";
import { toast } from "@/lib/toast";
import { formatDateWith } from "@/lib/format";
import {
  apiErrorMessage, checkScheduleConflicts, hhmm, isScheduleConflict, localISODate, scheduleInstallation,
  type ScheduleConflict, type ScheduleInput,
} from "./module5Api";
import { ConflictNotice, ScheduleTimeFields, useSlotLabel } from "./components/ScheduleConflicts";
import "./dispatch.css";

interface Job {
  project_id: string;
  title: string;
  status: string;
  scheduled_date: string | null;
  technician_id: string | null;
  address: string | null;
  case_number: string | null;
  days_late: number | null;
  /** El equipo asignado además del responsable, y si esta fila es la del responsable o la de un ayudante. */
  helper_ids?: string[];
  crew?: { user_id: string; name: string | null }[];
  role?: "lead" | "helper";
  /** Horario «HH:MM» (sin hora: «Todo el día») y si se cruza con otra obra de la misma persona. */
  start_time?: string | null;
  end_time?: string | null;
  conflict?: boolean;
}
interface Asignacion { job: Job; technician: string; date: string; helpers?: string[]; start?: string | null; end?: string | null }
interface Shift { starts_at: string; ends_at: string }
interface Board {
  days: string[];
  today: string;
  technicians: { id: string; name: string; jobs: Record<string, Job[]>; shifts: Record<string, Shift[]> }[];
  unassigned_in_range: Record<string, Job[]>;
  unscheduled: Job[];
}
type Vista = "day" | "week";

const sumar = (iso: string, dias: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + dias);
  return localISODate(d);
};
const lunes = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`);
  return sumar(iso, -((d.getDay() + 6) % 7));
};
const cabecera = (iso: string) => formatDateWith(iso, { weekday: "short", day: "numeric", month: "short" });

/**
 * Despacho: el calendario de las obras agendadas, una columna por día y cada
 * obra una sola vez, con su técnico y su equipo en la tarjeta. Pedido del
 * cliente (3 dic 2026): sin filas por técnico (la obra con equipo salía
 * repetida) y sin la bandeja «Sin agendar» con arrastre (lo arrastrado no se
 * podía quitar). Al tocar una obra se cambia técnico, fecha, horario y equipo,
 * o se quita de la agenda; las obras se agendan desde la obra.
 */
export function DispatchBoardPage() {
  const { t } = useTranslation("fieldOps");
  const qc = useQueryClient();
  const [vista, setVista] = useState<Vista>(() => (window.innerWidth < 768 ? "day" : "week"));
  const [ancla, setAncla] = useState(localISODate());
  const [abierta, setAbierta] = useState<Job | null>(null);
  const desde = vista === "week" ? lunes(ancla) : ancla;
  const hasta = vista === "week" ? sumar(desde, 6) : ancla;
  const { data, isLoading, isError } = useQuery({
    queryKey: ["dispatch-board", desde, hasta],
    queryFn: async () => (await apiClient.get<Board>("/dispatch/board", { params: { date_from: desde, date_to: hasta } })).data,
  });
  // El horario se cruza con otra obra: se muestra con cuál y la oficina decide (1 dic 2026).
  const [choque, setChoque] = useState<{ v: Asignacion; conflicts: ScheduleConflict[] } | null>(null);
  // Sin `helpers` ni horario (arrastrar o tocar una celda) el equipo y la hora de la obra quedan igual.
  const datos = (v: Asignacion): ScheduleInput => ({
    technician_user_id: v.technician, scheduled_date: v.date,
    ...(v.helpers ? { helper_user_ids: v.helpers } : {}),
    ...(v.start !== undefined ? { start_time: v.start, end_time: v.end ?? null } : {}),
  });
  const asignar = useMutation({
    mutationFn: ({ v, confirmado }: { v: Asignacion; confirmado?: boolean }) =>
      scheduleInstallation(v.job.project_id, { ...datos(v), allow_conflicts: Boolean(confirmado) }),
    onSuccess: () => {
      setAbierta(null); setChoque(null);
      return qc.invalidateQueries({ queryKey: ["dispatch-board"] });
    },
    onError: async (e, { v }) => {
      if (isScheduleConflict(e)) {
        try {
          setChoque({ v, conflicts: await checkScheduleConflicts(v.job.project_id, datos(v)) });
          return;
        } catch { /* sin la lista, se muestra el mensaje del servidor */ }
      }
      toast(apiErrorMessage(e));
    },
  });
  // Quitar de la agenda (3 dic 2026): vuelve a «Por agendar» y se agenda desde la obra.
  const quitar = useMutation({
    mutationFn: (job: Job) => apiClient.delete(`/projects/${job.project_id}/schedule`),
    onSuccess: () => {
      setAbierta(null);
      toast(t("dispatch.unscheduledDone"));
      return qc.invalidateQueries({ queryKey: ["dispatch-board"] });
    },
    onError: (e) => toast(apiErrorMessage(e)),
  });
  // Cada obra una sola vez por día (pedido del cliente, 3 dic 2026): la del
  // responsable; la fila del ayudante es la misma obra repetida. Las agendadas
  // sin técnico también salen.
  const porDia = useMemo(() => {
    const dias: Record<string, { job: Job; lead: string | null }[]> = {};
    if (!data) return dias;
    const nombres = new Map(data.technicians.map((x) => [x.id, x.name]));
    for (const d of data.days) {
      const vistos = new Set<string>();
      const lista: { job: Job; lead: string | null }[] = [];
      const poner = (j: Job) => {
        if (vistos.has(j.project_id)) return;
        vistos.add(j.project_id);
        lista.push({ job: j, lead: j.technician_id ? nombres.get(j.technician_id) ?? null : null });
      };
      for (const tech of data.technicians) (tech.jobs[d] ?? []).filter((j) => j.role !== "helper").forEach(poner);
      for (const tech of data.technicians) (tech.jobs[d] ?? []).forEach(poner);
      (data.unassigned_in_range[d] ?? []).forEach(poner);
      lista.sort((a, b) => (a.job.start_time ?? "").localeCompare(b.job.start_time ?? ""));
      dias[d] = lista;
    }
    return dias;
  }, [data]);

  return (
    <div className="dispatch-page">
      <PageHeader eyebrow={t("dispatch.eyebrow")} title={t("dispatch.title")}
        description={t("dispatch.description")} />
      <div className="dispatch-toolbar">
        <div className="dispatch-nav">
          <button type="button" className="acta-btn" aria-label={t("dispatch.previous")} onClick={() => setAncla(sumar(ancla, vista === "week" ? -7 : -1))}>‹</button>
          <button type="button" className="acta-btn" onClick={() => setAncla(localISODate())}>{t("dispatch.today")}</button>
          <button type="button" className="acta-btn" aria-label={t("dispatch.next")} onClick={() => setAncla(sumar(ancla, vista === "week" ? 7 : 1))}>›</button>
          <input type="date" aria-label={t("dispatch.goToDate")} value={ancla} onChange={(e) => e.target.value && setAncla(e.target.value)} />
        </div>
        <div className="dispatch-views" role="group" aria-label={t("dispatch.view")}>
          {([["day", t("dispatch.day")], ["week", t("dispatch.week")]] as [Vista, string][]).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={vista === k} className={vista === k ? "is-on" : undefined} onClick={() => setVista(k)}>{l}</button>
          ))}
        </div>
      </div>

      {isLoading && <p className="acta-empty">{t("dispatch.loading")}</p>}
      {isError && <p className="form-error" role="alert">{t("dispatch.loadFailed")}</p>}
      {data && (
        <div className={`dispatch-calendar${vista === "day" ? " is-day" : ""}`}>
          {data.days.map((d) => (
            <section key={d} className={`dispatch-day${d === data.today ? " is-today" : ""}`} aria-label={cabecera(d)}>
              <h3>{cabecera(d)}</h3>
              {(porDia[d] ?? []).length === 0
                ? <p className="dispatch-empty">{t("dispatch.noJobs")}</p>
                : porDia[d].map(({ job, lead }) => <JobChip key={job.project_id} job={job} lead={lead} onOpen={setAbierta} />)}
            </section>
          ))}
        </div>
      )}
      {abierta && data && (
        <AssignDialog job={abierta} technicians={data.technicians} defaultDate={ancla} saving={asignar.isPending}
          removing={quitar.isPending} onRemove={() => quitar.mutate(abierta)}
          onClose={() => setAbierta(null)}
          onSave={(technician, date, helpers, start, end) =>
            asignar.mutate({ v: { job: abierta, technician, date, helpers, start, end } })} />
      )}
      {choque && (
        <div className="dispatch-dialog" role="dialog" aria-modal="true" aria-labelledby="dispatch-conflict-title">
          <div className="dispatch-dialog-card">
            <h3 id="dispatch-conflict-title">{choque.v.job.title}</h3>
            <ConflictNotice conflicts={choque.conflicts} saving={asignar.isPending}
              onCancel={() => setChoque(null)} onConfirm={() => asignar.mutate({ v: choque.v, confirmado: true })} />
          </div>
        </div>
      )}
    </div>
  );
}

function JobChip({ job, lead, onOpen }: { job: Job; lead: string | null; onOpen: (j: Job) => void }) {
  const { t } = useTranslation("fieldOps");
  const horario = useSlotLabel();
  const equipo = (job.crew ?? []).filter((m) => m.user_id !== job.technician_id);
  return (
    <button type="button"
      className={`dispatch-job${job.days_late ? " is-late" : ""}${job.conflict ? " is-conflict" : ""}`}
      onClick={() => onOpen(job)}>
      {job.scheduled_date && <small className="dispatch-slot">{horario(job.start_time, job.end_time)}</small>}
      <strong>{job.title}</strong>
      {job.address && <small>{job.address}</small>}
      <small className="dispatch-crew">{lead ? t("dispatch.lead", { name: lead }) : t("dispatch.noLead")}</small>
      {job.conflict && <small className="dispatch-conflict">{t("schedule.conflictTag")}</small>}
      {equipo.length > 0 && (
        <small className="dispatch-crew">{t("dispatch.withCrew", { names: equipo.map((m) => m.name ?? "—").join(", ") })}</small>
      )}
      {!!job.days_late && <small className="dispatch-late">{t("dispatch.lateBy", { count: job.days_late })}</small>}
    </button>
  );
}

function AssignDialog({ job, technicians, defaultDate, saving, removing, onRemove, onClose, onSave }: {
  job: Job;
  technicians: Board["technicians"];
  defaultDate: string;
  saving: boolean;
  removing: boolean;
  onRemove: () => void;
  onClose: () => void;
  onSave: (technician: string, date: string, helpers: string[], start: string | null, end: string | null) => void;
}) {
  const { t } = useTranslation("fieldOps");
  const [tecnico, setTecnico] = useState(job.technician_id ?? "");
  const [fecha, setFecha] = useState(job.scheduled_date ?? defaultDate);
  // Como en Housecall Pro: la obra puede llevar varios técnicos.
  const [equipo, setEquipo] = useState<string[]>(job.helper_ids ?? []);
  const alternar = (id: string) => setEquipo((e) => (e.includes(id) ? e.filter((x) => x !== id) : [...e, id]));
  const [inicio, setInicio] = useState(hhmm(job.start_time));
  const [fin, setFin] = useState(hhmm(job.end_time));
  return (
    <div className="dispatch-dialog" role="dialog" aria-modal="true" aria-labelledby="dispatch-dialog-title">
      <form className="dispatch-dialog-card"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(tecnico, fecha, equipo.filter((x) => x !== tecnico), inicio || null, inicio ? fin || null : null);
        }}>
        <h3 id="dispatch-dialog-title">{job.title}</h3>
        {job.address && <p className="acta-lead">{job.address}</p>}
        <label className="form-label" htmlFor="dispatch-tecnico">{t("dispatch.technician")}</label>
        <select id="dispatch-tecnico" required value={tecnico} onChange={(e) => setTecnico(e.target.value)}>
          <option value="">{t("dispatch.choose")}</option>
          {technicians.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <label className="form-label" htmlFor="dispatch-fecha">{t("dispatch.date")}</label>
        {/* Sin mínimo: a veces la obra se registra después de hecha (cliente, 1 dic 2026). */}
        <input id="dispatch-fecha" type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} />
        <div className="dispatch-times">
          <ScheduleTimeFields idPrefix="dispatch" start={inicio} end={fin}
            onStart={(v) => { setInicio(v); if (!v) setFin(""); }} onEnd={setFin} />
        </div>
        <fieldset className="release-crew">
          <legend>{t("dispatch.crew")}</legend>
          <div className="release-crew-list">
            {technicians.filter((x) => x.id !== tecnico).map((x) => (
              <label key={x.id} className={`release-crew-option${equipo.includes(x.id) ? " is-on" : ""}`}>
                <input type="checkbox" checked={equipo.includes(x.id)} onChange={() => alternar(x.id)} />
                {x.name}
              </label>
            ))}
          </div>
        </fieldset>
        {job.scheduled_date && (
          <div className="dispatch-remove">
            <button type="button" className="acta-btn is-danger" disabled={saving || removing} onClick={onRemove}>
              {removing ? t("dispatch.saving") : t("dispatch.unschedule")}
            </button>
            <small>{t("dispatch.unscheduleHint")}</small>
          </div>
        )}
        <div className="acta-actions">
          <Link className="acta-btn is-quiet" to={`/projects/${job.project_id}`}>{t("dispatch.viewJob")}</Link>
          <button type="button" className="acta-btn" onClick={onClose}>{t("dispatch.cancel")}</button>
          <button type="submit" className="acta-btn is-primary" disabled={saving}>{saving ? t("dispatch.saving") : t("dispatch.schedule")}</button>
        </div>
      </form>
    </div>
  );
}
