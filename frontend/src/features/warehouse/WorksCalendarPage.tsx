import { useMemo, useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { currentLocale } from "@/lib/format";

import "../billing/billing.css";
import "../finance/finance.css";
import { useAuth } from "@/features/auth/AuthContext";
import { localISODate, useInstallers } from "@/features/field-ops/module5Api";
import { useSlotLabel } from "@/features/field-ops/components/ScheduleConflicts";
import { apiClient } from "@/lib/apiClient";

/** Un turno: de cuándo a cuándo un técnico fue el responsable de la obra. */
interface Turno {
  project_id: string;
  project_title: string;
  project_status: string;
  technician_user_id: string;
  technician_name: string | null;
  started_on: string;
  ended_on: string | null;
}

/** Una jornada registrada en el diario de la obra. */
interface JornadaCal {
  id: string;
  project_id: string;
  project_title: string;
  log_date: string;
  technician_user_id: string | null;
  technician_name: string | null;
  helpers: { user_id: string; name: string | null }[];
  progress_note: string | null;
  work_done: string | null;
  next_day_plan: string | null;
}

/** Una instalación agendada, en su día. */
interface Agendada {
  project_id: string;
  project_title: string;
  scheduled_date: string;
  /** Horario «HH:MM» (sin hora: «Todo el día») y si se cruza con otra obra de quien va. */
  start_time?: string | null;
  end_time?: string | null;
  conflict?: boolean;
  technician_user_id: string | null;
  technician_name: string | null;
}

/** Lo que se ve al tocar una obra del calendario (sin montos). */
interface FichaObra {
  case_number: string | null;
  program_name: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  address: string | null;
  scheduled_date: string | null;
  start_time?: string | null;
  end_time?: string | null;
  status: string;
  team: { user_id: string; name: string | null; role: "lead" | "helper" }[];
}

interface Calendario {
  date_from: string;
  date_to: string;
  assignments: Turno[];
  day_logs: JornadaCal[];
  scheduled?: Agendada[];
  projects?: Record<string, FichaObra>;
}

/** «Mon»…«Sun» (o «lun»…«dom») en el idioma activo, de lunes a domingo. */
const diasSemana = () => Array.from({ length: 7 }, (_, i) =>
  new Date(2024, 0, 1 + i, 12).toLocaleDateString(currentLocale(), { weekday: "short" }));
const TONOS = 6;

function iso(d: Date): string {
  return localISODate(d);
}
function desdeIso(s: string): Date {
  return new Date(`${s}T12:00:00`);
}
function sumarDias(d: Date, n: number): Date {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
}
/** Lunes de la semana de `d`. */
function lunes(d: Date): Date {
  return sumarDias(d, -((d.getDay() + 6) % 7));
}
/** El mismo técnico siempre en el mismo color. */
function tono(id: string | null): number {
  let h = 0;
  for (const c of id ?? "") h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % TONOS;
}

/**
 * Calendario de obras (plan bodega-cierre, fase 5): quién estuvo en qué obra y
 * qué se hizo cada día. Sale de lo real: el turno de cada técnico responsable
 * (la «Orden liberada»; el personal rota) y las jornadas del diario, con sus
 * ayudantes. El técnico ve lo suyo; la oficina, todo y por técnico.
 */
export function WorksCalendarPage() {
  const { t } = useTranslation("warehouse");
  const { t: tf } = useTranslation("fieldOps");
  const horario = useSlotLabel();
  const { hasPermission } = useAuth();
  const DIAS = diasSemana();
  const oficina = hasPermission("projects.read_all");
  const { data: tecnicos } = useInstallers(hasPermission("dispatch.manage"));
  const [vista, setVista] = useState<"mes" | "semana">(() =>
    typeof window !== "undefined" && window.innerWidth < 768 ? "semana" : "mes");
  const [ancla, setAncla] = useState(() => new Date());
  const [tecnico, setTecnico] = useState("");

  // Mes: de lunes a domingo, cubriendo el mes completo. Semana: lunes a domingo.
  const { desde, hasta, dias } = useMemo(() => {
    const inicio = vista === "mes" ? lunes(new Date(ancla.getFullYear(), ancla.getMonth(), 1, 12)) : lunes(ancla);
    const fin = vista === "mes"
      ? sumarDias(lunes(new Date(ancla.getFullYear(), ancla.getMonth() + 1, 0, 12)), 6)
      : sumarDias(inicio, 6);
    const lista: Date[] = [];
    for (let d = inicio; d <= fin; d = sumarDias(d, 1)) lista.push(d);
    return { desde: iso(inicio), hasta: iso(fin), dias: lista };
  }, [vista, ancla]);

  const { data, isLoading, isError } = useQuery({
    queryKey: ["works-calendar", desde, hasta, tecnico],
    queryFn: async () => (await apiClient.get<Calendario>("/warehouse/calendar", {
      params: { date_from: desde, date_to: hasta, technician_user_id: tecnico || undefined },
    })).data,
  });

  const hoy = iso(new Date());
  const delDia = (dia: string) => {
    const jornadas = (data?.day_logs ?? []).filter((j) => j.log_date === dia);
    // El día en que un técnico toma la obra (la primera vez o cuando el personal
    // rota). Lo demás lo cuentan las jornadas: repetir el turno todos los días
    // llenaba el mes de lo mismo.
    const turnos = (data?.assignments ?? []).filter((x) => x.started_on === dia);
    const agendadas = (data?.scheduled ?? []).filter((x) => x.scheduled_date === dia);
    return { jornadas, turnos, agendadas };
  };
  const [abierta, setAbierta] = useState<{ id: string; title: string } | null>(null);
  const abrir = (id: string, title: string) => (e: MouseEvent) => { e.preventDefault(); setAbierta({ id, title }); };

  function mover(paso: number) {
    setAncla((a) => vista === "mes" ? new Date(a.getFullYear(), a.getMonth() + paso, 1, 12) : sumarDias(a, 7 * paso));
  }
  const titulo = vista === "mes"
    ? ancla.toLocaleDateString(currentLocale(), { month: "long", year: "numeric" })
    : t("calendar.weekOf", { from: desdeIso(desde).toLocaleDateString(currentLocale(), { day: "numeric", month: "short" }), to: desdeIso(hasta).toLocaleDateString(currentLocale(), { day: "numeric", month: "short" }) });
  const mesActual = ancla.getMonth();

  return (
    <div className="billing-page fin-page works-calendar">
      <header className="billing-head">
        <div>
          <h1>{t("calendar.title")}</h1>
          <p>
            {t("calendar.lead")}
          </p>
        </div>
        {/* Mapa del día: lee este mismo calendario (turnos, spec 2026-10-24). */}
        {hasPermission("locations.view") && <Link className="acta-btn" to={`/operations-map?date=${hoy}`}>{t("calendar.seeMap")}</Link>}
      </header>

      <div className="works-calendar-bar">
        <div className="works-calendar-nav">
          <button type="button" className="acta-btn is-quiet" onClick={() => mover(-1)} aria-label={t("calendar.previous")}>‹</button>
          <button type="button" className="acta-btn" onClick={() => setAncla(new Date())}>{t("calendar.today")}</button>
          <button type="button" className="acta-btn is-quiet" onClick={() => mover(1)} aria-label={t("calendar.next")}>›</button>
          <strong className="works-calendar-title">{titulo}</strong>
        </div>
        <div className="works-calendar-filters">
          <div className="billing-tabs" role="tablist" aria-label={t("calendar.view")}>
            {(["mes", "semana"] as const).map((v) => (
              <button key={v} type="button" role="tab" aria-selected={vista === v}
                className={`billing-tab${vista === v ? " is-active" : ""}`} onClick={() => setVista(v)}>
                {v === "mes" ? t("calendar.month") : t("calendar.week")}
              </button>
            ))}
          </div>
          {oficina && (tecnicos ?? []).length > 0 && (
            <select aria-label={t("calendar.technician")} value={tecnico} onChange={(e) => setTecnico(e.target.value)}>
              <option value="">{t("calendar.allTechs")}</option>
              {(tecnicos ?? []).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </select>
          )}
        </div>
      </div>

      {isError && <p className="form-error" role="alert">{t("calendar.loadFailed")}</p>}
      {isLoading ? <p className="acta-empty">{t("calendar.loading")}</p> : (
        <div className={`works-calendar-grid is-${vista}`} role="grid" aria-label={titulo}>
          {DIAS.map((d) => <div key={d} className="works-calendar-head" role="columnheader">{d}</div>)}
          {dias.map((d) => {
            const dia = iso(d);
            const { jornadas, turnos, agendadas } = delDia(dia);
            const vacio = jornadas.length === 0 && turnos.length === 0 && agendadas.length === 0;
            return (
              <div key={dia} role="gridcell"
                className={["works-calendar-day", dia === hoy ? "is-today" : "",
                  vista === "mes" && d.getMonth() !== mesActual ? "is-other-month" : "", vacio ? "is-empty" : ""]
                  .filter(Boolean).join(" ")}>
                <span className="works-calendar-date">
                  <span className="works-calendar-weekday">{DIAS[(d.getDay() + 6) % 7]}</span> {d.getDate()}
                </span>
                {agendadas.map((a) => (
                  <Link key={`ag-${a.project_id}`} to={`/projects/${a.project_id}`} onClick={abrir(a.project_id, a.project_title)}
                    className={`works-chip is-scheduled is-t${tono(a.technician_user_id)}${a.conflict ? " is-conflict" : ""}`}>
                    <small className="works-chip-slot">{horario(a.start_time, a.end_time)}</small>
                    <strong>{a.project_title}</strong>
                    {a.conflict && <small className="works-chip-conflict">{tf("schedule.conflictTag")}</small>}
                    <span>{t("calendar.scheduledFor", { name: a.technician_name ?? t("calendar.noTech") })}</span>
                  </Link>
                ))}
                {jornadas.map((j) => (
                  <Link key={j.id} to={`/projects/${j.project_id}`} onClick={abrir(j.project_id, j.project_title)}
                    className={`works-chip is-log is-t${tono(j.technician_user_id)}`}
                    title={[j.work_done, j.next_day_plan ? t("calendar.tomorrow", { plan: j.next_day_plan }) : null].filter(Boolean).join(" · ")}>
                    <strong>{j.project_title}</strong>
                    <span>
                      {j.technician_name ?? t("calendar.noTech")}
                      {j.helpers.length > 0 ? ` + ${j.helpers.map((h) => h.name ?? "").join(", ")}` : ""}
                    </span>
                    {j.progress_note && <small>{j.progress_note}</small>}
                  </Link>
                ))}
                {turnos.map((tu) => (
                  <Link key={`${tu.project_id}-${tu.technician_user_id}`} to={`/projects/${tu.project_id}`}
                    onClick={abrir(tu.project_id, tu.project_title)}
                    className={`works-chip is-turn is-t${tono(tu.technician_user_id)}`}>
                    <strong>{tu.project_title}</strong>
                    <span>{t("calendar.takesJob", { name: tu.technician_name ?? t("calendar.techFallback") })}</span>
                  </Link>
                ))}
              </div>
            );
          })}
        </div>
      )}
      {abierta && (
        <FichaDeObra id={abierta.id} title={abierta.title} ficha={data?.projects?.[abierta.id]} onClose={() => setAbierta(null)} />
      )}
    </div>
  );
}

/** La ficha de la obra al tocarla en el calendario (cliente, 1 dic 2026). */
function FichaDeObra({ id, title, ficha, onClose }: { id: string; title: string; ficha?: FichaObra; onClose: () => void }) {
  const { t } = useTranslation("warehouse");
  const horario = useSlotLabel();
  const mapa = ficha?.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ficha.address)}` : null;
  return (
    <div className="evidence-viewer-backdrop" role="dialog" aria-modal="true" aria-label={title}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="works-job-card">
        <header>
          <div>
            <strong>{title}</strong>
            {ficha?.case_number && <small>{[ficha.case_number, ficha.program_name].filter(Boolean).join(" · ")}</small>}
          </div>
          <button type="button" className="evidence-viewer-close" onClick={onClose} aria-label={t("calendar.close")}>×</button>
        </header>
        <dl>
          {ficha?.scheduled_date && <><dt>{t("calendar.card.date")}</dt><dd>{desdeIso(ficha.scheduled_date).toLocaleDateString(currentLocale(), { weekday: "long", day: "numeric", month: "long" })}
            {" · "}{horario(ficha.start_time, ficha.end_time)}</dd></>}
          {ficha?.customer_name && <><dt>{t("calendar.card.customer")}</dt><dd>{ficha.customer_name}
            {ficha.customer_phone && <> · <a href={`tel:${ficha.customer_phone}`}>{ficha.customer_phone}</a></>}</dd></>}
          {ficha?.address && <><dt>{t("calendar.card.address")}</dt><dd>{ficha.address}
            {mapa && <> · <a href={mapa} target="_blank" rel="noreferrer">{t("calendar.card.map")}</a></>}</dd></>}
          <dt>{t("calendar.card.team")}</dt>
          <dd>
            {(ficha?.team ?? []).length === 0 ? t("calendar.noTech") : (
              <ul className="works-job-team">
                {ficha!.team.map((p) => <li key={p.user_id}>{p.name ?? "—"} <small>{p.role === "lead" ? t("calendar.card.lead") : t("calendar.card.helper")}</small></li>)}
              </ul>
            )}
          </dd>
        </dl>
        <Link className="acta-btn is-primary" to={`/projects/${id}`}>{t("calendar.card.open")}</Link>
      </div>
    </div>
  );
}
