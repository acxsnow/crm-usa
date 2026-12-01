import { useTranslation } from "react-i18next";

import { formatTime } from "@/lib/format";
import type { ScheduleConflict } from "@/features/field-ops/module5Api";

/** «08:00» (o «08:00:00») del servidor a la hora local corta: «8:00 a. m.». */
export function shortTime(hhmm: string): string {
  return formatTime(`2000-01-01T${hhmm.slice(0, 5)}:00`);
}

/** El horario de la visita, o «Todo el día» si no tiene hora. */
export function useSlotLabel() {
  const { t } = useTranslation("fieldOps");
  return (start?: string | null, end?: string | null) =>
    start ? (end ? `${shortTime(start)} – ${shortTime(end)}` : shortTime(start)) : t("schedule.allDay");
}

/** Hora de llegada y de fin de la visita (opcionales, 1 dic 2026). */
export function ScheduleTimeFields({ idPrefix, start, end, onStart, onEnd }: {
  idPrefix: string;
  start: string;
  end: string;
  onStart: (v: string) => void;
  onEnd: (v: string) => void;
}) {
  const { t } = useTranslation("fieldOps");
  return (
    <>
      <div className="field">
        <label htmlFor={`${idPrefix}-inicio`}>{t("schedule.start")}</label>
        <input id={`${idPrefix}-inicio`} type="time" value={start} onChange={(e) => onStart(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-fin`}>{t("schedule.end")}</label>
        <input id={`${idPrefix}-fin`} type="time" value={end} min={start || undefined} disabled={!start}
          onChange={(e) => onEnd(e.target.value)} />
      </div>
      <p className="acta-item-note schedule-time-hint">{t("schedule.timeHint")}</p>
    </>
  );
}

/**
 * El horario elegido se cruza con otra obra del responsable o del equipo: la
 * oficina ve con cuál y decide si agenda de todos modos o cambia el horario.
 */
export function ConflictNotice({ conflicts, saving, onCancel, onConfirm }: {
  conflicts: ScheduleConflict[];
  saving: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation("fieldOps");
  return (
    <div className="schedule-conflicts" role="alert">
      <strong>{t("schedule.conflictTitle")}</strong>
      <ul>
        {conflicts.map((c) => (
          <li key={`${c.user_id}-${c.project_id}`}>
            {t("schedule.conflictLine", {
              name: c.user_name ?? "—", job: c.case_number ?? c.title,
              start: shortTime(c.start_time), end: shortTime(c.end_time),
            })}
          </li>
        ))}
      </ul>
      <div className="acta-actions" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="acta-btn is-primary" disabled={saving} onClick={onConfirm}>
          {saving ? t("release.saving") : t("schedule.confirm")}
        </button>
        <button type="button" className="acta-btn is-quiet" onClick={onCancel}>{t("schedule.change")}</button>
      </div>
    </div>
  );
}
