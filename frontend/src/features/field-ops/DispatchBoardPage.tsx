import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { PageHeader } from "@/components/ui/PageHeader";
import { apiClient } from "@/lib/apiClient";
import { toast } from "@/lib/toast";
import { formatDateWith, formatTime } from "@/lib/format";
import { apiErrorMessage, localISODate, scheduleInstallation } from "./module5Api";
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
}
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
const hora = (iso: string) => formatTime(iso);

/**
 * Despacho (como el «Dispatch» de Housecall Pro): una fila por técnico y una
 * columna por día, con su turno de la malla. Se arrastra una obra a la celda,
 * o se toca para elegir técnico y fecha (en el celular no hay arrastre).
 */
export function DispatchBoardPage() {
  const { t } = useTranslation("fieldOps");
  const qc = useQueryClient();
  const [vista, setVista] = useState<Vista>(() => (window.innerWidth < 768 ? "day" : "week"));
  const [ancla, setAncla] = useState(localISODate());
  const [abierta, setAbierta] = useState<Job | null>(null);
  // Tocar una celda vacía: elegir qué obra sin agendar va ahí (cliente, 5 nov 2026).
  const [celda, setCelda] = useState<{ technician: string; date: string } | null>(null);
  const desde = vista === "week" ? lunes(ancla) : ancla;
  const hasta = vista === "week" ? sumar(desde, 6) : ancla;
  const { data, isLoading, isError } = useQuery({
    queryKey: ["dispatch-board", desde, hasta],
    queryFn: async () => (await apiClient.get<Board>("/dispatch/board", { params: { date_from: desde, date_to: hasta } })).data,
  });
  const asignar = useMutation({
    // Sin `helpers` (arrastrar o tocar una celda) el equipo de la obra queda igual.
    mutationFn: (v: { job: Job; technician: string; date: string; helpers?: string[] }) =>
      scheduleInstallation(v.job.project_id, { technician_user_id: v.technician, scheduled_date: v.date,
        ...(v.helpers ? { helper_user_ids: v.helpers } : {}) }),
    onSuccess: () => { setAbierta(null); setCelda(null); return qc.invalidateQueries({ queryKey: ["dispatch-board"] }); },
    onError: (e) => toast(apiErrorMessage(e)),
  });
  const soltar = (e: React.DragEvent, technician: string, date: string) => {
    e.preventDefault();
    const crudo = e.dataTransfer.getData("application/json");
    if (crudo) asignar.mutate({ job: JSON.parse(crudo) as Job, technician, date });
  };
  const sinTecnico = useMemo(() => Object.values(data?.unassigned_in_range ?? {}).flat(), [data]);
  const bandeja = useMemo(() => {
    const vistos = new Set(sinTecnico.map((j) => j.project_id));
    return [...sinTecnico, ...(data?.unscheduled ?? []).filter((j) => !vistos.has(j.project_id))];
  }, [data, sinTecnico]);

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
        <>
          {data.technicians.length === 0 ? <p className="acta-empty">{t("dispatch.noTechnicians")}</p> : (
            <div className="dispatch-scroll">
              <table className="dispatch-grid">
                <thead>
                  <tr>
                    <th scope="col">{t("dispatch.technician")}</th>
                    {data.days.map((d) => <th scope="col" key={d} className={d === data.today ? "is-today" : undefined}>{cabecera(d)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {data.technicians.map((tech) => (
                    <tr key={tech.id}>
                      <th scope="row">{tech.name}</th>
                      {data.days.map((d) => (
                        <td key={d} className={d === data.today ? "is-today" : undefined}
                          onDragOver={(e) => e.preventDefault()} onDrop={(e) => soltar(e, tech.id, d)}
                          onClick={() => setCelda({ technician: tech.id, date: d })}>
                          {(tech.shifts[d] ?? []).map((s, i) => <small key={i} className="dispatch-shift">{hora(s.starts_at)} – {hora(s.ends_at)}</small>)}
                          {(tech.jobs[d] ?? []).map((j) => <JobChip key={j.project_id} job={j} onOpen={setAbierta} />)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <section className="dispatch-tray" aria-labelledby="dispatch-sin-agendar">
            <h3 id="dispatch-sin-agendar">{t("dispatch.unscheduled")} <span className="annex-count">{bandeja.length}</span></h3>
            {bandeja.length === 0 ? <p className="acta-empty">{t("dispatch.allScheduled")}</p> : (
              <div className="dispatch-tray-list">
                {bandeja.map((j) => <JobChip key={j.project_id} job={j} onOpen={setAbierta} />)}
              </div>
            )}
          </section>
        </>
      )}
      {celda && data && (
        <PickJobDialog jobs={bandeja} technician={data.technicians.find((x) => x.id === celda.technician)?.name ?? ""}
          date={celda.date} saving={asignar.isPending} onClose={() => setCelda(null)}
          onPick={(job) => asignar.mutate({ job, technician: celda.technician, date: celda.date })} />
      )}
      {abierta && data && (
        <AssignDialog job={abierta} technicians={data.technicians} defaultDate={ancla} saving={asignar.isPending}
          onClose={() => setAbierta(null)}
          onSave={(technician, date, helpers) => asignar.mutate({ job: abierta, technician, date, helpers })} />
      )}
    </div>
  );
}

function JobChip({ job, onOpen }: { job: Job; onOpen: (j: Job) => void }) {
  const { t } = useTranslation("fieldOps");
  // En la fila de un ayudante la obra se ve pero no se arrastra: moverla desde
  // ahí cambiaría al responsable. Se mueve desde la fila del responsable.
  const ayudante = job.role === "helper";
  const equipo = job.crew ?? [];
  return (
    <button type="button" draggable={!ayudante}
      className={`dispatch-job${job.days_late ? " is-late" : ""}${ayudante ? " is-helper" : ""}`}
      onClick={(e) => { e.stopPropagation(); onOpen(job); }}
      onDragStart={(e) => { if (!ayudante) e.dataTransfer.setData("application/json", JSON.stringify(job)); }}>
      <strong>{job.title}</strong>
      {job.address && <small>{job.address}</small>}
      {ayudante && <small className="dispatch-crew">{t("dispatch.asHelper")}</small>}
      {!ayudante && equipo.length > 0 && (
        <small className="dispatch-crew">{t("dispatch.withCrew", { names: equipo.map((m) => m.name ?? "—").join(", ") })}</small>
      )}
      {!!job.days_late && <small className="dispatch-late">{t("dispatch.lateBy", { count: job.days_late })}</small>}
    </button>
  );
}

function AssignDialog({ job, technicians, defaultDate, saving, onClose, onSave }: {
  job: Job;
  technicians: Board["technicians"];
  defaultDate: string;
  saving: boolean;
  onClose: () => void;
  onSave: (technician: string, date: string, helpers: string[]) => void;
}) {
  const { t } = useTranslation("fieldOps");
  const [tecnico, setTecnico] = useState(job.technician_id ?? "");
  const [fecha, setFecha] = useState(job.scheduled_date ?? defaultDate);
  // Como en Housecall Pro: la obra puede llevar varios técnicos.
  const [equipo, setEquipo] = useState<string[]>(job.helper_ids ?? []);
  const alternar = (id: string) => setEquipo((e) => (e.includes(id) ? e.filter((x) => x !== id) : [...e, id]));
  // Una fecha que ya pasó se deja tal cual (cambiar el equipo de una obra en curso).
  const minimo = job.scheduled_date && job.scheduled_date < localISODate() ? job.scheduled_date : localISODate();
  return (
    <div className="dispatch-dialog" role="dialog" aria-modal="true" aria-labelledby="dispatch-dialog-title">
      <form className="dispatch-dialog-card"
        onSubmit={(e) => { e.preventDefault(); onSave(tecnico, fecha, equipo.filter((x) => x !== tecnico)); }}>
        <h3 id="dispatch-dialog-title">{job.title}</h3>
        {job.address && <p className="acta-lead">{job.address}</p>}
        <label className="form-label" htmlFor="dispatch-tecnico">{t("dispatch.technician")}</label>
        <select id="dispatch-tecnico" required value={tecnico} onChange={(e) => setTecnico(e.target.value)}>
          <option value="">{t("dispatch.choose")}</option>
          {technicians.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <label className="form-label" htmlFor="dispatch-fecha">{t("dispatch.date")}</label>
        <input id="dispatch-fecha" type="date" required min={minimo} value={fecha} onChange={(e) => setFecha(e.target.value)} />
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
        <div className="acta-actions">
          <Link className="acta-btn is-quiet" to={`/projects/${job.project_id}`}>{t("dispatch.viewJob")}</Link>
          <button type="button" className="acta-btn" onClick={onClose}>{t("dispatch.cancel")}</button>
          <button type="submit" className="acta-btn is-primary" disabled={saving}>{saving ? t("dispatch.saving") : t("dispatch.schedule")}</button>
        </div>
      </form>
    </div>
  );
}

/** Qué obra sin agendar va en la celda que se tocó (técnico y día ya elegidos). */
function PickJobDialog({ jobs, technician, date, saving, onClose, onPick }: {
  jobs: Job[];
  technician: string;
  date: string;
  saving: boolean;
  onClose: () => void;
  onPick: (job: Job) => void;
}) {
  const { t } = useTranslation("fieldOps");
  return (
    <div className="dispatch-dialog" role="dialog" aria-modal="true" aria-labelledby="dispatch-pick-title">
      <div className="dispatch-dialog-card">
        <h3 id="dispatch-pick-title">{technician} · {cabecera(date)}</h3>
        {jobs.length === 0 ? (
          <p className="acta-empty">
            {t("dispatch.noUnscheduled")}
          </p>
        ) : (
          <>
            <p className="acta-lead">{t("dispatch.pickJob")}</p>
            <div className="dispatch-tray-list">
              {jobs.map((j) => (
                <button key={j.project_id} type="button" className="dispatch-job" disabled={saving} onClick={() => onPick(j)}>
                  <strong>{j.title}</strong>
                  {j.address && <small>{j.address}</small>}
                </button>
              ))}
            </div>
          </>
        )}
        <div className="acta-actions">
          <button type="button" className="acta-btn" onClick={onClose}>{t("dispatch.close")}</button>
        </div>
      </div>
    </div>
  );
}
