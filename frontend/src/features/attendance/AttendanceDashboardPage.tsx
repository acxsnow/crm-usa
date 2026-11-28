import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/ui/PageHeader";
import { KpiCard } from "@/components/ui/KpiCard";
import { ageLabel, clockTime, getDashboard, getLive, hm, hmCorto, listPeople, SHIFT_STATUS_LABELS,
  type Dashboard } from "./api";
import { useAuth } from "@/features/auth/AuthContext";
import { useMyAttendance } from "./useAttendance";
import { PaginatedTable } from "@/components/DataTable";
import { useClientPagination } from "@/lib/useClientPagination";
import { isoDay } from "@/lib/format";
import "./attendance.css";

function iso(d: Date): string {
  return isoDay(d);
}
function rango(tipo: string): [string, string] {
  const hoy = new Date();
  if (tipo === "hoy") return [iso(hoy), iso(hoy)];
  if (tipo === "semana") {
    const l = new Date(hoy);
    l.setDate(hoy.getDate() - ((hoy.getDay() + 6) % 7));
    const d = new Date(l);
    d.setDate(l.getDate() + 6);
    return [iso(l), iso(d)];
  }
  return [iso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), iso(new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0))];
}

const COLORES = { programadas: "#98a2b3", registradas: "#2563eb", aprobadas: "#16845b" };

/** Barras por persona: programadas, registradas y aprobadas, lado a lado. */
function HoursByPerson({ rows }: { rows: Dashboard["by_person"] }) {
  const { t } = useTranslation("attendance");
  if (!rows.length) return <p className="att-muted">{t("dash.noRows")}</p>;
  const max = Math.max(60, ...rows.flatMap((r) => [r.scheduled_minutes, r.recorded_minutes, r.approved_minutes]));
  const alto = 22;
  const izq = 150;
  const ancho = 520;
  const h = rows.length * (alto * 3 + 14) + 30;
  return (
    <figure className="att-chart">
      <svg viewBox={`0 0 ${izq + ancho + 70} ${h}`} role="img"
        aria-label={t("dash.hoursChartAria")}>
        {rows.map((r, i) => {
          const y = 10 + i * (alto * 3 + 14);
          const barras: [string, number, string][] = [[t("dash.scheduled"), r.scheduled_minutes, COLORES.programadas],
            [t("dash.recorded"), r.recorded_minutes, COLORES.registradas], [t("dash.approved"), r.approved_minutes, COLORES.aprobadas]];
          return (
            <g key={r.user_id}>
              <text x={0} y={y + alto * 1.5 + 4} fontSize="13" fill="var(--ink)">{r.user_name.slice(0, 20)}</text>
              {barras.map(([nombre, v, c], j) => (
                <g key={nombre}>
                  <rect x={izq} y={y + j * alto} width={Math.max(1, (v / max) * ancho)} height={alto - 6} rx="3" fill={c}>
                    <title>{`${r.user_name} · ${nombre}: ${hm(v)}`}</title>
                  </rect>
                  <text x={izq + (v / max) * ancho + 6} y={y + j * alto + alto - 10} fontSize="11" fill="var(--ink-soft)">
                    {(v / 60).toFixed(1)} h</text>
                </g>
              ))}
            </g>
          );
        })}
      </svg>
      <figcaption className="att-legend">
        <span><i style={{ background: COLORES.programadas }} />{t("dash.scheduled")}</span>
        <span><i style={{ background: COLORES.registradas }} />{t("dash.recorded")}</span>
        <span><i style={{ background: COLORES.aprobadas }} />{t("dash.approved")}</span>
      </figcaption>
    </figure>
  );
}

/** Línea de puntualidad: % de entradas a tiempo por día (solo días con entradas). */
function PunctualityLine({ points }: { points: Dashboard["punctuality"] }) {
  const { t } = useTranslation("attendance");
  const con = points.filter((p) => p.pct != null);
  if (con.length < 2) return <p className="att-muted">{t("dash.noTrend")}</p>;
  const w = 640, h = 180, pad = 32;
  const x = (i: number) => pad + (i / Math.max(1, points.length - 1)) * (w - pad * 2);
  const y = (pct: number) => h - pad - (pct / 100) * (h - pad * 2);
  const linea = points.map((p, i) => (p.pct == null ? null : `${x(i)},${y(p.pct)}`)).filter(Boolean).join(" ");
  return (
    <figure className="att-chart">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={t("dash.punctualityAria")}>
        {[0, 50, 100].map((v) => (
          <g key={v}>
            <line x1={pad} x2={w - pad} y1={y(v)} y2={y(v)} stroke="var(--line)" />
            <text x={4} y={y(v) + 4} fontSize="11" fill="var(--ink-soft)">{v}%</text>
          </g>
        ))}
        <polyline points={linea} fill="none" stroke={COLORES.registradas} strokeWidth="2" />
        {points.map((p, i) => p.pct != null && (
          <circle key={p.date} cx={x(i)} cy={y(p.pct)} r="3.5" fill={COLORES.registradas}>
            <title>{t("dash.punctualityPoint", { date: p.date, pct: p.pct, onTime: p.on_time, withEntry: p.with_entry })}</title>
          </circle>
        ))}
        <text x={pad} y={h - 8} fontSize="11" fill="var(--ink-soft)">{points[0].date.slice(5)}</text>
        <text x={w - pad} y={h - 8} fontSize="11" fill="var(--ink-soft)" textAnchor="end">
          {points[points.length - 1].date.slice(5)}</text>
      </svg>
    </figure>
  );
}

/**
 * Panel de Don Aldo. Separa tres cosas: si el turno está activo, si hay
 * ubicación reciente y si el cumplimiento está verificado (aprobado). Una
 * persona sin señal no aparece como ausente.
 */
export function AttendanceDashboardPage() {
  const { t } = useTranslation("attendance");
  const { hasPermission } = useAuth();
  const [tipo, setTipo] = useState("semana");
  const [persona, setPersona] = useState("");
  const [desde, hasta] = rango(tipo);
  const zona = useMyAttendance().data?.timezone;
  const { data: gente } = useQuery({ queryKey: ["attendance-people"], queryFn: listPeople });
  const { data, isLoading } = useQuery({ queryKey: ["attendance-dashboard", desde, hasta, persona],
    queryFn: () => getDashboard(desde, hasta, persona || undefined), refetchInterval: 30_000 });
  const { data: vivo } = useQuery({ queryKey: ["attendance-live"], queryFn: getLive, refetchInterval: 30_000 });
  // Listas por persona que llegan completas: se paginan aquí.
  const enVivo = useClientPagination(vivo, !vivo);
  const puntualidad = useClientPagination(data?.by_person, isLoading);
  const k = data?.kpis ?? {};
  const n = (key: string) => (k[key] ?? 0) as number;

  return (
    <div className="att-page is-wide">
      <PageHeader title={t("dash.title")} description={t("dash.description")}
        actions={<Link className="att-btn" to="/payroll">{t("dash.payrollReport")}</Link>} />
      <div className="att-filters">
        <div className="att-segment" role="group" aria-label={t("dash.rangeAria")}>
          {[["hoy", t("dash.today")], ["semana", t("dash.thisWeek")], ["mes", t("dash.thisMonth")]].map(([v, l]) => (
            <button key={v} type="button" aria-pressed={tipo === v} className={tipo === v ? "is-on" : ""}
              onClick={() => setTipo(v)}>{l}</button>
          ))}
        </div>
        <label className="att-field">{t("dash.person")}
          <select value={persona} onChange={(e) => setPersona(e.target.value)}>
            <option value="">{t("dash.all")}</option>
            {(gente ?? []).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </label>
      </div>

      <div className="att-kpis">
        <KpiCard label={t("dash.kpi.scheduledPeople")} value={n("scheduled_people")} loading={isLoading} />
        <KpiCard label={t("dash.kpi.started")} value={n("started")} loading={isLoading} />
        <KpiCard label={t("dash.kpi.pendingClockIn")} value={n("pending_clock_in")} loading={isLoading}
          note={t("dash.kpi.pendingClockInNote")} />
        <KpiCard label={t("dash.kpi.late")} value={n("late_arrivals")} loading={isLoading}
          note={t("dash.kpi.lateNote", { minutes: data?.settings.late_tolerance_minutes ?? 10 })} />
        <KpiCard label={t("dash.kpi.early")} value={n("early_departures")} loading={isLoading} />
        <KpiCard label={t("dash.kpi.completed")} value={n("completed")} loading={isLoading} />
        <KpiCard label={t("dash.kpi.incomplete")} value={n("incomplete")} loading={isLoading} note={t("dash.kpi.incompleteNote")} />
        <KpiCard label={t("dash.kpi.missed")} value={n("missed")} loading={isLoading} note={t("dash.kpi.missedNote")} />
        <KpiCard label={t("dash.kpi.scheduledHours")} value={hmCorto(n("scheduled_minutes"))} loading={isLoading} />
        <KpiCard label={t("dash.kpi.recordedHours")} value={hmCorto(n("recorded_minutes"))} loading={isLoading}
          note={n("open_minutes") ? t("dash.kpi.openNote", { duration: hm(n("open_minutes")) }) : t("dash.kpi.closedShifts")} />
        <KpiCard label={t("dash.kpi.approvedHours")} value={hmCorto(n("approved_minutes"))} loading={isLoading} />
        <KpiCard label={t("dash.kpi.pendingNovelties")} value={n("pending_novelties")} loading={isLoading} to="/attendance-review" />
        <KpiCard label={t("dash.kpi.compliance")} value={k.compliance_pct == null ? "—" : `${k.compliance_pct}%`}
          loading={isLoading} note={t("dash.kpi.complianceNote")} />
        <KpiCard label={t("dash.kpi.offline")} value={n("offline_marks")} loading={isLoading} note={t("dash.kpi.offlineNote")} />
      </div>

      <section className="att-card" aria-labelledby="att-vivo">
        <div className="att-card-head">
          <h2 id="att-vivo">{t("dash.live")}</h2>
          {hasPermission("locations.view") && <Link to="/operations-map" className="att-btn">{t("dash.viewMap")}</Link>}
        </div>
        <PaginatedTable list={enVivo} getRowKey={(f) => f.user_id} className="att-table" emptyMessage={t("dash.nobodyToday")}
          columns={[
            { key: "persona", header: t("dash.colPerson"), render: (f) => <strong>{f.user_name}</strong> },
            { key: "turno", header: t("dash.colShift"), render: (f) => (
              <>
                {f.shift ? `${clockTime(f.shift.starts_at, zona)}–${clockTime(f.shift.ends_at, zona)}` : t("dash.noShift")}
                {f.clock_in_at && <small>{t("dash.clockedIn", { time: clockTime(f.clock_in_at, zona) })}</small>}
              </>
            ) },
            { key: "estado", header: t("dash.colStatus"), render: (f) => (
              <>
                <span className={`att-pill is-${f.shift_status}`}>{SHIFT_STATUS_LABELS[f.shift_status] ?? f.shift_status}</span>
                {f.paused && <small>{t("dash.paused")}</small>}{f.offline && <small>{t("dash.clockedOffline")}</small>}
              </>
            ) },
            { key: "ubicacion", header: t("dash.colLocation"), render: (f) => (f.location
              ? <span className={f.location.fresh ? "att-fresh" : "att-stale"}>{f.location.fresh ? t("dash.fresh") : t("dash.lastKnown")} · {ageLabel(f.location.age_minutes)}</span>
              : <span className="att-muted">{t("dash.noLocation")}</span>) },
            { key: "verificado", header: t("dash.colVerified"), render: (f) => (f.verified ? t("dash.verifiedApproved") : f.entry_status === "closed" ? t("dash.verifiedToApprove") : "—") },
          ]} />
      </section>

      <div className="att-two">
        <section className="att-card" aria-labelledby="att-por-persona">
          <h2 id="att-por-persona">{t("dash.hoursByPerson")}</h2>
          {data && <HoursByPerson rows={data.by_person} />}
        </section>
        <section className="att-card" aria-labelledby="att-puntualidad">
          <h2 id="att-puntualidad">{t("dash.punctualityByDay")}</h2>
          {data && <PunctualityLine points={data.punctuality} />}
          {data && (
            <PaginatedTable list={puntualidad} getRowKey={(r) => r.user_id} className="att-table" emptyMessage={t("dash.noShiftsRange")}
              columns={[
                { key: "persona", header: t("dash.colPerson"), render: (r) => <strong>{r.user_name}</strong> },
                { key: "turnos", header: t("dash.colShifts"), render: (r) => r.shifts },
                { key: "tarde", header: t("dash.colLate"), render: (r) => r.late },
                { key: "cumplimiento", header: t("dash.colCompliance"), render: (r) => (r.compliance_pct == null ? "—" : `${r.compliance_pct}%`) },
              ]} />
          )}
        </section>
      </div>
    </div>
  );
}
