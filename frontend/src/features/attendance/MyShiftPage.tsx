import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trans, useTranslation } from "react-i18next";
import { PaginatedTable } from "@/components/DataTable";
import { PageHeader } from "@/components/ui/PageHeader";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import { formatDateWith, isoDay } from "@/lib/format";
import { clockTime, declareOvertime, deleteOvertime, getClockOutSummary, hm, listMyEntries, listMyShifts, OVERTIME_STATUS,
  SHIFT_STATUS_LABELS, type ClockOutSummary, type OvertimeRow } from "./api";
import { NoveltyForm } from "./NoveltyForm";
import { ME_KEY, useMark, useMyAttendance, usePendingMarks } from "./useAttendance";
import "./attendance.css";

function isoDia(d: Date): string {
  return isoDay(d);
}

/**
 * «Mi turno»: el reloj del turno, en camino / llegué / salida de obra, pausas,
 * novedades y FINALIZAR TURNO con su resumen. Pensada para el celular en el
 * parque, con botones grandes.
 */
/** Las horas extras se declaran; el jefe define cuánto valen (Don Aldo). */
function MisExtras() {
  const { t } = useTranslation("attendance");
  const qc = useQueryClient();
  const [dia, setDia] = useState(isoDia(new Date()));
  const [horas, setHoras] = useState("");
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const lista = usePaginatedQuery<OvertimeRow>({ key: ["my-overtime"], path: "/attendance/me/overtime", pageSize: 5 });
  const mensaje = (e: unknown) => (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? t("common.saveFailed");
  const listo = () => { setError(null); return qc.invalidateQueries({ queryKey: ["my-overtime"] }); };
  const declarar = useMutation({
    mutationFn: () => declareOvertime({ work_date: dia, hours: horas, notes: nota.trim() || undefined }),
    onSuccess: () => { setHoras(""); setNota(""); return listo(); },
    onError: (e) => setError(mensaje(e)),
  });
  const borrar = useMutation({ mutationFn: deleteOvertime, onSuccess: listo, onError: (e) => setError(mensaje(e)) });
  return (
    <section className="att-card" aria-labelledby="att-extras-mias">
      <h2 id="att-extras-mias">{t("my.extrasTitle")}</h2>
      <p className="att-muted">{t("my.extrasLead")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <form className="att-form" onSubmit={(e) => { e.preventDefault(); declarar.mutate(); }}>
        <div className="att-form-row">
          <label>{t("my.day")}<input type="date" required max={isoDia(new Date())} value={dia} onChange={(e) => setDia(e.target.value)} /></label>
          <label>{t("my.hours")}<input type="number" required min="0.25" max="24" step="0.25" inputMode="decimal" value={horas} onChange={(e) => setHoras(e.target.value)} /></label>
        </div>
        <label>{t("my.noteOptional")}<input maxLength={500} value={nota} onChange={(e) => setNota(e.target.value)} /></label>
        <div className="att-actions"><button type="submit" className="att-btn is-primary" disabled={declarar.isPending}>{t("my.declare")}</button></div>
      </form>
      <PaginatedTable list={lista} getRowKey={(r) => r.id} className="att-table" emptyMessage={t("my.noExtras")}
        columns={[
          { key: "dia", header: t("my.day"), render: (r) => r.work_date },
          { key: "horas", header: t("my.hours"), render: (r) => r.hours },
          { key: "estado", header: t("my.colStatus"), render: (r) => OVERTIME_STATUS[r.status] },
          { key: "valor", header: t("my.colValue"), render: (r) => r.value_amount ? `$${r.value_amount}` : r.review_notes ?? "—" },
          { key: "accion", header: "", render: (r) => r.status === "pending"
            ? <button type="button" className="att-btn is-link" onClick={() => borrar.mutate(r.id)}>{t("my.delete")}</button> : null },
        ]} />
    </section>
  );
}

export function MyShiftPage() {
  const { t } = useTranslation("attendance");
  const qc = useQueryClient();
  const { data: me, isLoading } = useMyAttendance();
  const { run, busy } = useMark();
  const pendientes = usePendingMarks();
  const [params, setParams] = useSearchParams();
  const [obra, setObra] = useState("");
  const [motivoPausa, setMotivoPausa] = useState("");
  const [resumen, setResumen] = useState<ClockOutSummary | null>(null);
  const [nota, setNota] = useState("");
  const [novedad, setNovedad] = useState(false);
  const [, tick] = useState(0);

  const hoy = new Date();
  const desde = isoDia(new Date(hoy.getTime() - 13 * 864e5));
  const hasta = isoDia(new Date(hoy.getTime() + 6 * 864e5));
  const { data: entradas } = useQuery({ queryKey: ["my-entries", desde], queryFn: () => listMyEntries(desde, isoDia(hoy)) });
  const { data: turnos } = useQuery({ queryKey: ["my-shifts", desde], queryFn: () => listMyShifts(isoDia(hoy), hasta) });

  // El reloj del turno avanza solo cada 30 s; los datos se refrescan cada minuto.
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!obra && me?.projects_today?.length) setObra(me.shift_project?.id ?? me.projects_today[0].id);
  }, [me, obra]);

  const abrirResumen = async () => {
    try {
      setResumen(await getClockOutSummary());
    } catch {
      setResumen(null);
    }
  };
  useEffect(() => {
    if (params.get("finalizar") === "1" && me?.entry?.status === "open" && !resumen) {
      void abrirResumen();
      params.delete("finalizar");
      setParams(params, { replace: true });
    }
  }, [params, me, resumen, setParams]);

  if (isLoading) return <div className="att-page"><p>{t("my.loading")}</p></div>;
  if (!me) return <div className="att-page"><p>{t("my.loadFailed")}</p></div>;

  const zona = me.timezone;
  const entry = me.entry;
  const abierta = entry?.status === "open";
  const transcurrido = entry ? Math.max(0, Math.floor((Date.now() - new Date(entry.clock_in_at).getTime()) / 60000)) : 0;
  // Las pausas vienen del servidor (se refrescan cada minuto).
  const efectivas = entry ? transcurrido - entry.pause_minutes : 0;

  return (
    <div className="att-page">
      <PageHeader title={t("my.title")} description={t("my.description")} />
      {pendientes > 0 && (
        <p className="att-banner is-warn" role="status">
          {t("my.unsent", { count: pendientes })}{t("my.unsentHint")}
        </p>
      )}

      <section className="att-card att-clock" aria-label={t("my.statusAria")}>
        {abierta && entry ? (
          <>
            <p className="att-eyebrow">{entry.paused ? t("my.onBreak") : t("my.onShift")}{t("my.since", { time: clockTime(entry.clock_in_at, zona) })}
              {entry.clock_in_offline && t("my.markedOffline")}</p>
            <strong className="att-clock-big">{hm(Math.max(0, efectivas))}</strong>
            <p className="att-muted">{t("my.effectiveHours", { duration: hm(entry.pause_minutes) })}</p>
          </>
        ) : (
          <>
            <p className="att-eyebrow">{t("my.noShiftStarted")}</p>
            <strong className="att-clock-big">{clockTime(me.server_time, zona)}</strong>
            <p className="att-muted">
              {me.shift ? <>{t("my.todayShift", { from: clockTime(me.shift.starts_at, zona), to: clockTime(me.shift.ends_at, zona) })}
                {me.shift_status ? ` · ${SHIFT_STATUS_LABELS[me.shift_status] ?? me.shift_status}` : ""}</>
                : t("my.noShiftNow")}
            </p>
          </>
        )}
        {me.shift_project && <p className="att-muted"><Trans i18nKey="my.shiftJob" ns="attendance" values={{ title: me.shift_project.title }} components={{ strong: <strong /> }} /></p>}
      </section>

      {!abierta && (
        <button type="button" className="att-btn is-primary is-big is-block" disabled={busy === "clock_in"}
          onClick={() => void run("clock_in", { project_id: me.shift_project?.id ?? null })}>
          {busy === "clock_in" ? t("my.takingLocation") : t("my.clockIn")}
        </button>
      )}

      {abierta && entry && (
        <>
          <section className="att-card" aria-labelledby="att-desplazamientos">
            <h2 id="att-desplazamientos">{t("my.tripsTitle")}</h2>
            {me.projects_today.length ? (
              <>
                <label className="att-field">{t("my.job")}
                  <select value={obra} onChange={(e) => setObra(e.target.value)}>
                    {me.projects_today.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                  </select>
                </label>
                <div className="att-grid-3">
                  <button type="button" className="att-btn is-big" disabled={!!busy}
                    onClick={() => void run("en_route", { project_id: obra })}>{t("my.enRoute")}</button>
                  <button type="button" className="att-btn is-big" disabled={!!busy}
                    onClick={() => void run("arrived", { project_id: obra })}>{t("my.arrived")}</button>
                  <button type="button" className="att-btn is-big" disabled={!!busy}
                    onClick={() => void run("left_site", { project_id: obra })}>{t("my.leftSite")}</button>
                </div>
              </>
            ) : <p className="att-muted">{t("my.noOpenJobs")}</p>}
          </section>

          <section className="att-card" aria-labelledby="att-pausas">
            <h2 id="att-pausas">{t("my.breaksTitle")}</h2>
            {entry.paused ? (
              <button type="button" className="att-btn is-big is-block" disabled={!!busy}
                onClick={() => void run("pause_end")}>{t("my.resume")}</button>
            ) : (
              <div className="att-form-row">
                <label className="att-field">{t("my.reason")}
                  <select value={motivoPausa} onChange={(e) => setMotivoPausa(e.target.value)}>
                    <option value="">{t("my.lunchOrBreak")}</option>
                    <option value={t("my.reasonMaterial")}>{t("my.reasonMaterial")}</option>
                    <option value={t("my.reasonPersonal")}>{t("my.reasonPersonal")}</option>
                    <option value={t("my.reasonOther")}>{t("my.reasonOther")}</option>
                  </select>
                </label>
                <button type="button" className="att-btn is-big" disabled={!!busy}
                  onClick={() => void run("pause_start", { note: motivoPausa || t("my.lunchOrBreak") })}>{t("my.break")}</button>
              </div>
            )}
          </section>

          <button type="button" className="att-btn is-danger is-big is-block" onClick={() => void abrirResumen()}>
            {t("my.clockOut")}
          </button>
        </>
      )}

      <section className="att-card" aria-labelledby="att-novedad">
        <div className="att-card-head">
          <h2 id="att-novedad">{t("my.noveltiesTitle")}</h2>
          {!novedad && <button type="button" className="att-btn" onClick={() => setNovedad(true)}>{t("my.registerNovelty")}</button>}
        </div>
        {novedad ? <NoveltyForm entryId={entry?.id} onCancel={() => setNovedad(false)} onDone={() => setNovedad(false)} />
          : <p className="att-muted">{t("my.noveltiesHint")}</p>}
      </section>

      <MisExtras />

      <section className="att-card" aria-labelledby="att-proximos">
        <h2 id="att-proximos">{t("my.upcomingTitle")}</h2>
        {(turnos ?? []).length ? (
          <ul className="att-list">
            {(turnos ?? []).map((s) => (
              <li key={s.id}><strong>{formatDateWith(s.starts_at, { weekday: "short", day: "numeric",
                month: "short", timeZone: zona })}</strong> {t("my.timeRange", { from: clockTime(s.starts_at, zona), to: clockTime(s.ends_at, zona) })}
                {s.project_title ? ` · ${s.project_title}` : ""}</li>
            ))}
          </ul>
        ) : <p className="att-muted">{t("my.noUpcoming")}</p>}
      </section>

      <section className="att-card" aria-labelledby="att-historial">
        <h2 id="att-historial">{t("my.historyTitle")}</h2>
        {(entradas ?? []).length ? (
          <ul className="att-list">
            {(entradas ?? []).map((e) => (
              <li key={e.id}><strong>{e.work_date}</strong> {t("my.timeRange", { from: clockTime(e.clock_in_at, zona), to: clockTime(e.clock_out_at, zona) })}
                {" · "}{hm(e.effective_minutes)}{" · "}
                <span className={`att-pill is-${e.status}`}>{e.status === "approved" ? t("my.entryApproved")
                  : e.status === "closed" ? t("my.entryToApprove") : t("my.entryOpen")}</span></li>
            ))}
          </ul>
        ) : <p className="att-muted">{t("my.noHistory")}</p>}
      </section>

      {resumen && (
        <div className="att-gate" role="dialog" aria-modal="true" aria-labelledby="att-resumen-titulo">
          <div className="att-gate-card">
            <h2 id="att-resumen-titulo">{t("my.summaryTitle")}</h2>
            <dl className="att-gate-facts">
              <div><dt>{t("my.sumIn")}</dt><dd>{clockTime(resumen.clock_in_at, zona)}</dd></div>
              <div><dt>{t("my.sumOut")}</dt><dd>{clockTime(resumen.clock_out_at, zona)}</dd></div>
              <div><dt>{t("my.sumElapsed")}</dt><dd>{hm(resumen.elapsed_minutes)}</dd></div>
              <div><dt>{t("my.sumPauses")}</dt><dd>{resumen.pauses} · {hm(resumen.pause_minutes)}</dd></div>
              <div><dt>{t("my.sumEffective")}</dt><dd><strong>{hm(resumen.effective_minutes)}</strong></dd></div>
              <div><dt>{t("my.sumScheduled")}</dt><dd>{resumen.shift ? `${t("my.timeRange", { from: clockTime(resumen.shift.starts_at, zona), to: clockTime(resumen.shift.ends_at, zona) })} · ${hm(resumen.scheduled_minutes)}` : t("dash.noShift")}</dd></div>
              {resumen.difference_minutes != null && (
                <div><dt>{t("my.sumDifference")}</dt><dd>{hm(resumen.difference_minutes)}</dd></div>)}
              <div><dt>{t("my.sumJobs")}</dt><dd>{resumen.projects.length
                ? resumen.projects.map((p) => p.title).join(", ") : t("my.sumNoJobs")}</dd></div>
            </dl>
            {resumen.early_leave_minutes > 0 && (
              <p className="att-banner is-warn">{t("my.earlyLeave", { count: resumen.early_leave_minutes })}</p>
            )}
            <label className="att-field">{t("my.notes")}
              <textarea value={nota} maxLength={2000} onChange={(e) => setNota(e.target.value)} />
            </label>
            <div className="att-actions">
              <button type="button" className="att-btn" onClick={() => setResumen(null)}>{t("my.back")}</button>
              <button type="button" className="att-btn is-danger" disabled={busy === "clock_out"}
                onClick={async () => {
                  await run("clock_out", { note: nota || null });
                  setResumen(null);
                  setNota("");
                  qc.invalidateQueries({ queryKey: ["my-entries"] });
                  qc.invalidateQueries({ queryKey: ME_KEY });
                }}>
                {busy === "clock_out" ? t("my.finishing") : t("my.confirmFinish")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
