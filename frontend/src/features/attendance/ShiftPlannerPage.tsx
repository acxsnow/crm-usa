import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/ui/PageHeader";
import { askText, confirmAction } from "@/components/ui/ConfirmDialog";
import { useAuth } from "@/features/auth/AuthContext";
import { toast } from "@/lib/toast";
import i18n from "@/i18n";
import { formatDateWith, isoDay } from "@/lib/format";
import { cancelShift, clockTime, copyWeek, createReason, createShifts, getSettings, hm, listPeople, listReasons,
  listShifts, purgeUserLocations, putSettings, updateReason, type Reason,
  SHIFT_STATUS_LABELS, type AttendanceSettings, type Shift } from "./api";
import { useMyAttendance } from "./useAttendance";
import { PaginatedTable } from "@/components/DataTable";
import { useClientPagination } from "@/lib/useClientPagination";
import "./attendance.css";

const DIAS = [0, 1, 2, 3, 4, 5, 6] as const;

function iso(d: Date): string {
  return isoDay(d);
}
function lunesDe(d: Date): Date {
  const c = new Date(d);
  c.setHours(12, 0, 0, 0);
  c.setDate(c.getDate() - ((c.getDay() + 6) % 7));
  return c;
}
function mas(d: Date, n: number): Date {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
}
function apiError(e: unknown): string {
  return (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? i18n.t("attendance:common.saveFailed");
}

/**
 * La malla de turnos: semana por persona, programar por persona o por grupo,
 * copiar la semana y las reglas de asistencia (tolerancias, extras, retención).
 */
export function ShiftPlannerPage() {
  const { t } = useTranslation("attendance");
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const puedeEditar = hasPermission("shifts.manage");
  const puedeReglas = hasPermission("attendance.review");
  // Las horas se muestran en la zona de la organización, no en la del navegador.
  const zona = useMyAttendance().data?.timezone;
  const [lunes, setLunes] = useState(() => lunesDe(new Date()));
  const desde = iso(lunes);
  const hasta = iso(mas(lunes, 6));
  const { data: gente } = useQuery({ queryKey: ["attendance-people"], queryFn: listPeople });
  const { data: turnos, isLoading } = useQuery({ queryKey: ["shifts", desde], queryFn: () => listShifts(desde, hasta) });

  const [form, setForm] = useState({ user_ids: [] as string[], date_from: desde, date_to: hasta,
    weekdays: [0, 1, 2, 3, 4], start_time: "07:00", end_time: "15:30", break_minutes: 30, notes: "" });
  const crear = useMutation({
    mutationFn: () => createShifts({ ...form, notes: form.notes || null }),
    onSuccess: (r) => {
      toast(r.skipped.length
        ? t("planner.shiftsCreated", { created: r.created.length, skipped: r.skipped.length })
        : t("planner.shiftsCreatedOnly", { created: r.created.length }));
      qc.invalidateQueries({ queryKey: ["shifts"] });
    },
    onError: (e) => toast(apiError(e)),
  });
  const copiar = useMutation({
    mutationFn: () => copyWeek(desde, iso(mas(lunes, 7))),
    onSuccess: (r) => {
      toast(r.skipped
        ? t("planner.weekCopied", { created: r.created, skipped: r.skipped })
        : t("planner.weekCopiedOnly", { created: r.created }));
      qc.invalidateQueries({ queryKey: ["shifts"] });
    },
    onError: (e) => toast(apiError(e)),
  });

  const porPersona = useMemo(() => {
    const m = new Map<string, { nombre: string; dias: Shift[][] }>();
    for (const s of turnos ?? []) {
      const fila = m.get(s.user_id) ?? { nombre: s.user_name ?? "—", dias: Array.from({ length: 7 }, () => []) };
      const i = Math.round((new Date(`${s.shift_date}T12:00:00`).getTime() - lunes.getTime()) / 864e5);
      if (i >= 0 && i < 7) fila.dias[i].push(s);
      m.set(s.user_id, fila);
    }
    return [...m.entries()].sort((a, b) => a[1].nombre.localeCompare(b[1].nombre));
  }, [turnos, lunes]);
  // Una fila por persona: con mucho personal se pagina.
  const personas = useClientPagination(porPersona, isLoading);

  const cancelar = async (turno: Shift) => {
    const motivo = await askText({ title: t("planner.cancelTitle", { name: turno.user_name, date: turno.shift_date }),
      label: t("planner.reason"), required: true, confirmLabel: t("planner.cancelShift"), danger: true });
    if (!motivo) return;
    try {
      await cancelShift(turno.id, motivo);
      toast(t("planner.shiftCanceled"));
      qc.invalidateQueries({ queryKey: ["shifts"] });
    } catch (e) {
      toast(apiError(e));
    }
  };

  return (
    <div className="att-page is-wide">
      <PageHeader title={t("planner.title")} description={t("planner.description")}
        actions={puedeEditar ? <button type="button" className="att-btn" disabled={copiar.isPending}
          onClick={async () => {
            if (await confirmAction({ title: t("planner.copyTitle"),
              message: t("planner.copyMessage"), confirmLabel: t("planner.copy") }))
              copiar.mutate();
          }}>{t("planner.copyToNext")}</button> : undefined} />

      <div className="att-weeknav">
        <button type="button" className="att-btn" onClick={() => setLunes(mas(lunes, -7))}>{t("planner.prevWeek")}</button>
        <strong>{formatDateWith(lunes, { day: "numeric", month: "short" })} – {
          formatDateWith(mas(lunes, 6), { day: "numeric", month: "short", year: "numeric" })}</strong>
        <button type="button" className="att-btn" onClick={() => setLunes(mas(lunes, 7))}>{t("planner.nextWeek")}</button>
      </div>

      <PaginatedTable list={personas} getRowKey={([uid]) => uid} className="att-week"
        emptyMessage={t("planner.empty")}
        columns={[
          { key: "persona", header: t("planner.colPerson"), render: ([, fila]) => <strong>{fila.nombre}</strong> },
          ...DIAS.map((d, i) => ({
            key: String(d), header: `${t(`planner.day${d}`)} ${mas(lunes, i).getDate()}`,
            render: ([, fila]: (typeof porPersona)[number]) => fila.dias[i].map((sh) => (
              <div key={sh.id} className={`att-shift is-${sh.compliance}`}>
                <span>{clockTime(sh.starts_at, zona)}–{clockTime(sh.ends_at, zona)}</span>
                {sh.project_title && <small>{sh.project_title}</small>}
                <small>{SHIFT_STATUS_LABELS[sh.compliance ?? ""] ?? ""}</small>
                {puedeEditar && !sh.entry_id && (
                  <button type="button" className="att-x" aria-label={t("planner.cancelAria", { date: sh.shift_date })}
                    onClick={() => void cancelar(sh)}>×</button>
                )}
              </div>
            )),
          })),
        ]} />

      {puedeEditar && (
        <section className="att-card" aria-labelledby="att-programar">
          <h2 id="att-programar">{t("planner.scheduleTitle")}</h2>
          <form className="att-form" onSubmit={(e) => { e.preventDefault(); crear.mutate(); }}>
            <fieldset className="att-people">
              <legend>{t("planner.people", { count: form.user_ids.length })}</legend>
              {(gente ?? []).map((p) => (
                <label key={p.id} className="att-check">
                  <input type="checkbox" checked={form.user_ids.includes(p.id)} onChange={(e) => setForm({ ...form,
                    user_ids: e.target.checked ? [...form.user_ids, p.id] : form.user_ids.filter((x) => x !== p.id) })} />
                  {p.full_name}
                </label>
              ))}
            </fieldset>
            <div className="att-form-row">
              <label>{t("planner.from")}<input type="date" value={form.date_from} onChange={(e) => setForm({ ...form, date_from: e.target.value })} /></label>
              <label>{t("planner.to")}<input type="date" value={form.date_to} onChange={(e) => setForm({ ...form, date_to: e.target.value })} /></label>
            </div>
            <fieldset className="att-days">
              <legend>{t("planner.days")}</legend>
              {DIAS.map((d, i) => (
                <label key={d} className="att-check">
                  <input type="checkbox" checked={form.weekdays.includes(i)} onChange={(e) => setForm({ ...form,
                    weekdays: e.target.checked ? [...form.weekdays, i] : form.weekdays.filter((x) => x !== i) })} />{t(`planner.day${d}`)}
                </label>
              ))}
            </fieldset>
            <div className="att-form-row">
              <label>{t("planner.start")}<input type="time" value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} /></label>
              <label>{t("planner.end")}<input type="time" value={form.end_time} onChange={(e) => setForm({ ...form, end_time: e.target.value })} /></label>
              <label>{t("planner.break")}<input type="number" min={0} max={480} value={form.break_minutes}
                onChange={(e) => setForm({ ...form, break_minutes: Number(e.target.value) })} /></label>
            </div>
            <p className="att-muted">{t("planner.overnight")}</p>
            <label>{t("planner.note")}<input value={form.notes} maxLength={255} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
            <div className="att-actions">
              <button type="submit" className="att-btn is-primary" disabled={!form.user_ids.length || crear.isPending}>
                {crear.isPending ? t("planner.scheduling") : t("planner.schedule")}</button>
            </div>
          </form>
        </section>
      )}

      {puedeReglas && <SettingsPanel />}
      {puedeReglas && <ReasonsPanel />}
      {puedeReglas && <LocationsPanel />}
    </div>
  );
}

/** Los motivos que se eligen al registrar una novedad («cita médica», «sin vehículo»…). */
function ReasonsPanel() {
  const { t } = useTranslation("attendance");
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["novelty-reasons", "todas"], queryFn: () => listReasons(true) });
  const [nombre, setNombre] = useState("");
  const refrescar = () => qc.invalidateQueries({ queryKey: ["novelty-reasons"] });
  const crear = useMutation({
    mutationFn: () => createReason(nombre.trim()),
    onSuccess: () => { toast(t("reasons.added")); setNombre(""); refrescar(); },
    onError: (e) => toast(apiError(e)),
  });
  const cambiar = useMutation({
    mutationFn: (r: Reason) => updateReason(r.id, r.name, !r.active),
    onSuccess: refrescar,
    onError: (e) => toast(apiError(e)),
  });
  return (
    <section className="att-card" aria-labelledby="att-motivos">
      <h2 id="att-motivos">{t("reasons.title")}</h2>
      <p className="att-muted">{t("reasons.lead")}</p>
      <ul className="att-list">{(data ?? []).map((r) => (
        <li key={r.id}>{r.name}{!r.active && <span className="att-muted">{t("reasons.inactive")}</span>}{" "}
          <button type="button" className="att-btn is-link" disabled={cambiar.isPending}
            onClick={() => cambiar.mutate(r)}>{r.active ? t("reasons.deactivate") : t("reasons.activate")}</button></li>
      ))}</ul>
      <form className="att-form" onSubmit={(e) => { e.preventDefault(); if (nombre.trim()) crear.mutate(); }}>
        <div className="att-form-row">
          <label>{t("reasons.newReason")}<input value={nombre} maxLength={120} onChange={(e) => setNombre(e.target.value)}
            placeholder={t("reasons.placeholder")} /></label>
        </div>
        <div className="att-actions">
          <button type="submit" className="att-btn" disabled={!nombre.trim() || crear.isPending}>{t("reasons.add")}</button>
        </div>
      </form>
    </section>
  );
}

/** Privacidad: borrar antes de los días de retención las coordenadas de una persona (sus horas quedan). */
function LocationsPanel() {
  const { t } = useTranslation("attendance");
  const { data: gente } = useQuery({ queryKey: ["attendance-people"], queryFn: listPeople });
  const [persona, setPersona] = useState("");
  const borrar = useMutation({
    mutationFn: () => purgeUserLocations(persona),
    onSuccess: (r) => { toast(t("locations.purged", { count: r.purged })); setPersona(""); },
    onError: (e) => toast(apiError(e)),
  });
  const nombre = gente?.find((p) => p.id === persona)?.full_name ?? "";
  return (
    <section className="att-card" aria-labelledby="att-ubicaciones">
      <h2 id="att-ubicaciones">{t("locations.title")}</h2>
      <p className="att-muted">{t("locations.lead")}</p>
      <div className="att-form-row">
        <label>{t("locations.person")}<select value={persona} onChange={(e) => setPersona(e.target.value)}>
          <option value="">{t("locations.choose")}</option>
          {(gente ?? []).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
        </select></label>
      </div>
      <div className="att-actions">
        <button type="button" className="att-btn" disabled={!persona || borrar.isPending} onClick={async () => {
          if (await confirmAction({ title: t("locations.confirmTitle", { name: nombre }),
            message: t("locations.confirmMessage"),
            confirmLabel: t("locations.confirm"), danger: true }))
            borrar.mutate();
        }}>{t("locations.confirm")}</button>
      </div>
    </section>
  );
}

function SettingsPanel() {
  const { t } = useTranslation("attendance");
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["attendance-settings"], queryFn: getSettings });
  const [draft, setDraft] = useState<Partial<AttendanceSettings>>({});
  const v = { ...data, ...draft } as AttendanceSettings;
  const guardar = useMutation({
    mutationFn: () => putSettings(draft),
    onSuccess: () => { toast(t("rules.saved")); setDraft({}); qc.invalidateQueries({ queryKey: ["attendance-settings"] }); },
    onError: (e) => toast(apiError(e)),
  });
  if (!data) return null;
  const num = (k: keyof AttendanceSettings, label: string, max: number, nota?: string) => (
    <label>{label}<input type="number" min={0} max={max} value={Number(v[k])}
      onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value) })} />{nota && <small>{nota}</small>}</label>
  );
  return (
    <section className="att-card" aria-labelledby="att-reglas">
      <h2 id="att-reglas">{t("rules.title")}</h2>
      <p className="att-muted">{t("rules.lead")}</p>
      <form className="att-form" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
        <div className="att-form-row">
          {num("late_tolerance_minutes", t("rules.lateTolerance"), 240)}
          {num("early_leave_tolerance_minutes", t("rules.earlyTolerance"), 240)}
        </div>
        <div className="att-form-row">
          {num("daily_overtime_after_minutes", t("rules.dailyOt"), 1440, t("rules.zeroOff", { duration: hm(v.daily_overtime_after_minutes) }))}
          {num("weekly_overtime_after_minutes", t("rules.weeklyOt"), 10080, t("rules.zeroOff", { duration: hm(v.weekly_overtime_after_minutes) }))}
        </div>
        <div className="att-form-row">
          {num("location_retention_days", t("rules.retention"), 730)}
        </div>
        <label className="att-check"><input type="checkbox" checked={v.tracking_interval_minutes > 0}
          onChange={(e) => setDraft({ ...draft, tracking_interval_minutes: e.target.checked ? 60 : 0 })} />
          {t("rules.tracking")}</label>
        <label className="att-check"><input type="checkbox" checked={v.paid_pauses}
          onChange={(e) => setDraft({ ...draft, paid_pauses: e.target.checked })} /> {t("rules.paidPauses")}</label>
        <label className="att-check"><input type="checkbox" checked={v.require_clock_in_for_field_work}
          onChange={(e) => setDraft({ ...draft, require_clock_in_for_field_work: e.target.checked })} />
          {t("rules.requireClockIn")}</label>
        <div className="att-actions">
          <button type="submit" className="att-btn is-primary" disabled={!Object.keys(draft).length || guardar.isPending}>
            {t("rules.save")}</button>
        </div>
      </form>
    </section>
  );
}
