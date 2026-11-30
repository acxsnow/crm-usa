import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/features/auth/AuthContext";
import { clockTime, SHIFT_STATUS_LABELS } from "./api";
import { formatDateWith } from "@/lib/format";
import { NoveltyForm } from "./NoveltyForm";
import { flush, hasPendingClockIn, LOCATION_REQUIRED, mark, setQueueUser } from "./offlineQueue";
import { LocationHelp } from "./LocationHelp";
import { useMark, useMyAttendance } from "./useAttendance";
import "./attendance.css";

let logoutHandler: ((logout: () => Promise<void> | void) => void) | null = null;

/**
 * Cerrar sesión con el turno abierto pide finalizarlo antes (spec, «Marcación
 * en el celular»). Cerrar sesión no cierra el turno.
 */
export function requestLogout(logout: () => Promise<void> | void) {
  if (logoutHandler) logoutHandler(logout);
  else void logout();
}

/** Minutos que la persona puede seguir sin marcar después de «registrar novedad». */
const SALTO_KEY = "crm.attendance.skip.";

/**
 * Va una sola vez en el layout. Hace tres cosas:
 *
 * 1. La ventana obligatoria: si hay un turno para marcar y no hay marcación,
 *    tapa la app hasta INICIAR TURNO, registrar una novedad o cerrar sesión.
 * 2. La cola sin señal: envía lo pendiente al abrir, al volver la red y cada
 *    30 s, y anota cuándo se pierde y se recupera la señal.
 * 3. El seguimiento cada N minutos con la app abierta, solo si la organización
 *    lo encendió (por defecto está apagado: solo eventos).
 */
export function ShiftGate() {
  const { t } = useTranslation("attendance");
  const { user, hasPermission, logout } = useAuth();
  const puede = hasPermission("attendance.clock");
  const { data: me } = useMyAttendance();
  const { run, busy } = useMark();
  const navigate = useNavigate();
  const [novedad, setNovedad] = useState(false);
  const [sinPermiso, setSinPermiso] = useState(false);
  const [salto, setSalto] = useState<string | null>(null);
  const [salida, setSalida] = useState<null | (() => Promise<void> | void)>(null);
  const turnoAbierto = useRef(false);
  turnoAbierto.current = me?.entry?.status === "open";

  useEffect(() => {
    if (!puede || !user) return;
    setQueueUser(user.id);
    void flush();
    const enLinea = () => { void mark("connectivity_restored", { withLocation: false }); };
    const sinRed = () => { void mark("connectivity_lost", { withLocation: false }); };
    window.addEventListener("online", enLinea);
    window.addEventListener("offline", sinRed);
    const timer = window.setInterval(() => { void flush(); }, 30_000);
    return () => {
      window.removeEventListener("online", enLinea);
      window.removeEventListener("offline", sinRed);
      window.clearInterval(timer);
      setQueueUser(null);
    };
  }, [puede, user]);

  // Seguimiento con la app abierta (alternativa B), apagado por defecto.
  const intervalo = me?.tracking_interval_minutes ?? 0;
  const enTurno = me?.entry?.status === "open";
  useEffect(() => {
    if (!puede || !enTurno || intervalo <= 0) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void mark("tracking");
    }, intervalo * 60_000);
    return () => window.clearInterval(timer);
  }, [puede, enTurno, intervalo]);

  useEffect(() => {
    logoutHandler = (logout) => {
      if (turnoAbierto.current) setSalida(() => logout);
      else void logout();
    };
    return () => { logoutHandler = null; };
  }, []);

  // Sin turno de la malla, el «no puedo iniciar» vale por ese día.
  // Con el id de la persona: en un celular compartido, que uno se salte la
  // ventana no debe saltársela al siguiente que entre ese día.
  const turnoId = me && user ? `${user.id}.${me.shift?.id ?? `sin-turno-${me.server_time.slice(0, 10)}`}` : null;
  useEffect(() => {
    if (!turnoId) return;
    try { setSalto(sessionStorage.getItem(SALTO_KEY + turnoId)); } catch { setSalto(null); }
  }, [turnoId]);

  /** Deja usar la app por este turno (el inicio ya está en la cola sin señal). */
  const saltarPorAhora = () => {
    try { if (turnoId) sessionStorage.setItem(SALTO_KEY + turnoId, "1"); } catch { /* sin almacenamiento */ }
    setSalto("1");
  };

  const salir = async (logout: () => Promise<void> | void) => {
    setSalida(null);
    await mark("logout", { withLocation: false });
    await logout();
  };

  const avisoSalida = salida && (
    <div className="att-gate" role="dialog" aria-modal="true" aria-labelledby="att-salir-titulo">
      <div className="att-gate-card">
        <h2 id="att-salir-titulo">{t("gate.openShiftTitle")}</h2>
        <p>{t("gate.openShiftBody")}</p>
        <div className="att-actions is-stacked">
          <button type="button" className="att-btn is-primary is-big"
            onClick={() => { setSalida(null); navigate("/my-shift?finalizar=1"); }}>{t("gate.endShift")}</button>
          <button type="button" className="att-btn" onClick={() => void salir(salida)}>{t("gate.leaveAnyway")}</button>
          <button type="button" className="att-btn is-link" onClick={() => setSalida(null)}>{t("gate.stay")}</button>
        </div>
      </div>
    </div>
  );

  if (!puede || !me?.must_clock_in || salto) return avisoSalida || null;

  const zona = me.timezone;
  const ahora = new Date(me.server_time);
  return (
    <>
      <div className="att-gate" role="dialog" aria-modal="true" aria-labelledby="att-gate-titulo">
        <div className="att-gate-card">
          <p className="att-eyebrow">{t("gate.eyebrow")}</p>
          <h2 id="att-gate-titulo">{me.user.full_name}</h2>
          <p className="att-gate-date">
            {formatDateWith(ahora, { weekday: "long", day: "numeric", month: "long", timeZone: zona })}
            {" · "}<strong>{clockTime(me.server_time, zona)}</strong> <small>{t("gate.serverTime")}</small>
          </p>
          <dl className="att-gate-facts">
            <div><dt>{t("gate.shift")}</dt><dd>{me.shift ? t("my.timeRange", { from: clockTime(me.shift.starts_at, zona), to: clockTime(me.shift.ends_at, zona) }) : t("gate.noShiftToday")}</dd></div>
            {me.shift_project && <div><dt>{t("gate.job")}</dt><dd>{me.shift_project.title}</dd></div>}
            <div><dt>{t("gate.state")}</dt><dd>
              {me.late_minutes > 0 ? t("gate.lateBy", { count: me.late_minutes })
                : SHIFT_STATUS_LABELS[me.shift_status ?? ""] ?? t("gate.pending")}</dd></div>
          </dl>
          <p className="att-gate-privacy">
            {t("gate.privacy", { days: me.location_retention_days })}
          </p>
          {sinPermiso && !novedad && <LocationHelp />}
          {novedad ? (
            <NoveltyForm defaultKind="late_arrival" onCancel={() => setNovedad(false)} onDone={() => {
              setNovedad(false);
              try { sessionStorage.setItem(SALTO_KEY + turnoId, "1"); } catch { /* sin almacenamiento */ }
              setSalto("1");
            }} />
          ) : (
            <div className="att-actions is-stacked">
              <button type="button" className="att-btn is-primary is-big" disabled={busy === "clock_in"}
                onClick={async () => {
                  // Ya hay un inicio esperando señal: no se encola otro, se deja pasar.
                  if (hasPendingClockIn()) { saltarPorAhora(); return; }
                  const r = await run("clock_in", { project_id: me.shift_project?.id ?? null });
                  setSinPermiso(r.errors.some((e) => e.code === LOCATION_REQUIRED));
                  // Sin señal la marca quedó en la cola: la ventana se cierra igual
                  // (el servidor la recibe al volver la red) en vez de tapar la app.
                  if (r.offline) saltarPorAhora();
                }}>
                {busy === "clock_in" ? t("my.takingLocation") : sinPermiso ? t("gate.alreadyEnabled") : t("my.clockIn")}
              </button>
              <button type="button" className="att-btn" onClick={() => setNovedad(true)}>
                {t("gate.cantClockIn")}
              </button>
              <button type="button" className="att-btn is-link" onClick={() => void logout()}>
                {t("gate.signOut")}
              </button>
            </div>
          )}
        </div>
      </div>
      {avisoSalida}
    </>
  );
}

