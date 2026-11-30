import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PaginatedTable, RowAction, RowActions } from "@/components/DataTable";
import { PaginationControls } from "@/components/PaginationControls";
import { PageHeader } from "@/components/ui/PageHeader";
import { askText } from "@/components/ui/ConfirmDialog";
import { useAuth } from "@/features/auth/AuthContext";
import { toast } from "@/lib/toast";
import i18n from "@/i18n";
import { formatDateTimeWith, isoDay } from "@/lib/format";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import { approveEntries, clockTime, correctEntry, getEntry, hm, OVERTIME_STATUS, reviewNovelty, reviewOvertime,
  type Entry, type Novelty, type OvertimeRow } from "./api";
import { useMyAttendance } from "./useAttendance";
import "./attendance.css";

function iso(d: Date): string {
  return isoDay(d);
}
function apiError(e: unknown): string {
  return (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? i18n.t("attendance:common.saveFailed");
}
const EVENTOS = ["clock_in", "clock_out", "pause_start", "pause_end", "en_route", "arrived", "left_site", "tracking",
  "login", "logout", "connectivity_lost", "connectivity_restored", "location_denied", "location_unavailable"] as const;
const UBICACIONES = ["ok", "denied", "unavailable", "timeout", "purged"] as const;
const eventLabel = (code: string): string => (EVENTOS as readonly string[]).includes(code)
  ? i18n.t(`attendance:review.ev.${code as (typeof EVENTOS)[number]}`) : code;
const locationLabel = (code: string): string => (UBICACIONES as readonly string[]).includes(code)
  ? i18n.t(`attendance:review.loc.${code as (typeof UBICACIONES)[number]}`) : "";

/** Lo que revisa Administración: novedades, marcaciones por aprobar y correcciones. */
export function AttendanceReviewPage() {
  const { t } = useTranslation("attendance");
  const [tab, setTab] = useState<"novedades" | "marcaciones" | "extras">("novedades");
  return (
    <div className="att-page is-wide">
      <PageHeader title={t("review.title")} description={t("review.description")} />
      <div className="att-segment" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "novedades"} className={tab === "novedades" ? "is-on" : ""}
          onClick={() => setTab("novedades")}>{t("review.tabNovelties")}</button>
        <button type="button" role="tab" aria-selected={tab === "marcaciones"} className={tab === "marcaciones" ? "is-on" : ""}
          onClick={() => setTab("marcaciones")}>{t("review.tabEntries")}</button>
        <button type="button" role="tab" aria-selected={tab === "extras"} className={tab === "extras" ? "is-on" : ""}
          onClick={() => setTab("extras")}>{t("review.tabOvertime")}</button>
      </div>
      {tab === "novedades" ? <Novelties /> : tab === "marcaciones" ? <Entries /> : <OvertimeReview />}
    </div>
  );
}

function Novelties() {
  const { t } = useTranslation("attendance");
  const qc = useQueryClient();
  const { user } = useAuth();
  const zona = useMyAttendance().data?.timezone;
  const [estado, setEstado] = useState("pending");
  // Antes se pedían las primeras 200 sin pasar de página.
  const lista = usePaginatedQuery<Novelty>({ key: ["novelties"], path: "/attendance/novelties", pageSize: 25,
    params: { status: estado || undefined } });
  const data = lista.items;
  const revisar = useMutation({
    mutationFn: ({ id, ok, nota }: { id: string; ok: boolean; nota?: string }) => reviewNovelty(id, ok, nota),
    onSuccess: (n) => { toast(n.status === "approved" ? t("review.novelty.approved") : t("review.novelty.rejected"));
      qc.invalidateQueries({ queryKey: ["novelties"] }); qc.invalidateQueries({ queryKey: ["entries"] }); },
    onError: (e) => toast(apiError(e)),
  });
  return (
    <section className="att-card">
      <label className="att-field">{t("review.status")}
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="pending">{t("review.pending")}</option><option value="approved">{t("review.approvedPlural")}</option>
          <option value="rejected">{t("review.rejectedPlural")}</option><option value="">{t("review.allPlural")}</option>
        </select>
      </label>
      {!(data ?? []).length && <p className="att-muted">{t("review.noNovelties")}</p>}
      <ul className="att-cards">
        {(data ?? []).map((n) => (
          <li key={n.id} className="att-novelty">
            <div>
              <strong>{n.user_name}</strong> · {n.kind_label} · {n.work_date}
              {n.reason_name && <span className="att-muted"> · {n.reason_name}</span>}
            </div>
            {n.description && <p>{n.description}</p>}
            {(n.requested_clock_in_at || n.requested_clock_out_at) && (
              <p className="att-muted">{t("review.requests", { from: clockTime(n.requested_clock_in_at, zona), to: clockTime(n.requested_clock_out_at, zona) })}</p>)}
            {n.status === "pending" ? (
              n.user_id === user?.id ? <p className="att-muted">{t("review.mine")}</p> : (
                <div className="att-actions">
                  <button type="button" className="att-btn" disabled={revisar.isPending} onClick={async () => {
                    const nota = await askText({ title: t("review.rejectTitle"), label: t("review.reasonLabel"), required: true,
                      confirmLabel: t("review.reject"), danger: true });
                    if (nota) revisar.mutate({ id: n.id, ok: false, nota });
                  }}>{t("review.reject")}</button>
                  <button type="button" className="att-btn is-primary" disabled={revisar.isPending}
                    onClick={() => revisar.mutate({ id: n.id, ok: true })}>{t("review.approve")}</button>
                </div>)
            ) : <p className="att-muted">{t("review.reviewedBy", { status: n.status === "approved" ? t("review.statusApproved") : t("review.statusRejected"), name: n.reviewed_by_name })}
              {n.review_note ? t("review.reviewedNote", { note: n.review_note }) : ""}</p>}
          </li>
        ))}
      </ul>
      <PaginationControls {...lista.controls} />
    </section>
  );
}

function Entries() {
  const { t } = useTranslation("attendance");
  const qc = useQueryClient();
  const { user } = useAuth();
  const zona = useMyAttendance().data?.timezone;
  const hoy = new Date();
  const [desde, setDesde] = useState(iso(new Date(hoy.getTime() - 6 * 864e5)));
  const [hasta, setHasta] = useState(iso(hoy));
  const [estado, setEstado] = useState("closed");
  const [marcadas, setMarcadas] = useState<string[]>([]);
  // Antes se pedían las primeras 500 sin pasar de página.
  const lista = usePaginatedQuery<Entry>({ key: ["entries"], path: "/attendance/entries", pageSize: 25,
    params: { date_from: desde, date_to: hasta, status: estado || undefined } });
  const data = lista.items;
  const aprobar = useMutation({
    mutationFn: () => approveEntries(marcadas),
    onSuccess: (r) => {
      toast(r.errors.length
        ? t("review.approvedCountErrors", { count: r.approved.length, errors: r.errors.length, message: r.errors[0].message })
        : t("review.approvedCount", { count: r.approved.length }));
      setMarcadas([]);
      qc.invalidateQueries({ queryKey: ["entries"] });
    },
  });
  const ajenas = (data ?? []).filter((e) => e.user_id !== user?.id && e.status === "closed");
  return (
    <section className="att-card">
      <div className="att-filters">
        <label className="att-field">{t("review.from")}<input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
        <label className="att-field">{t("review.to")}<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
        <label className="att-field">{t("review.status")}
          <select value={estado} onChange={(e) => setEstado(e.target.value)}>
            <option value="closed">{t("review.toApprove")}</option><option value="open">{t("review.openNoOut")}</option>
            <option value="approved">{t("review.approvedPlural")}</option><option value="">{t("review.allPlural")}</option>
          </select>
        </label>
        {estado === "closed" && (
          <button type="button" className="att-btn is-primary" disabled={!marcadas.length || aprobar.isPending}
            onClick={() => aprobar.mutate()}>{t("review.approveN", { n: marcadas.length || "" })}</button>
        )}
      </div>
      <PaginatedTable list={lista} getRowKey={(e) => e.id} className="att-table" emptyMessage={t("review.noEntries")}
        expandable={{ render: (e) => <EntryDetailPanel id={e.id} zona={zona} propia={e.user_id === user?.id} /> }}
        columns={[
          ...(estado === "closed" ? [{ key: "marcar", header: t("review.colMark"), render: (e: Entry) => e.user_id !== user?.id && (
            <input type="checkbox" checked={marcadas.includes(e.id)} aria-label={t("review.markAria", { name: e.user_name })}
              onChange={(ev) => setMarcadas(ev.target.checked ? [...marcadas, e.id] : marcadas.filter((x) => x !== e.id))} />
          ) }] : []),
          { key: "persona", header: t("review.colPerson"), render: (e) => <strong>{e.user_name}</strong> },
          { key: "dia", header: t("review.colDay"), render: (e) => e.work_date },
          { key: "entrada", header: t("review.colIn"), render: (e) => <>{clockTime(e.clock_in_at, zona)}{e.clock_in_offline && <small>{t("review.offline")}</small>}</> },
          { key: "salida", header: t("review.colOut"), render: (e) => <>{clockTime(e.clock_out_at, zona)}{e.closed_by === "admin" && <small>{t("review.regularized")}</small>}</> },
          { key: "pausas", header: t("review.colBreaks"), render: (e) => hm(e.pause_minutes) },
          { key: "efectivas", header: t("review.colEffective"), render: (e) => hm(e.status === "approved" ? e.approved_minutes : e.effective_minutes) },
          { key: "estado", header: t("review.colStatus"), render: (e) => (
            <span className={`att-pill is-${e.status}`}>{e.status === "approved" ? t("review.entryApproved") : e.status === "closed" ? t("review.entryToApprove") : t("review.entryOpen")}</span>
          ) },
          { key: "acciones", header: "", render: (_e, fila) => (
            <RowActions><RowAction onClick={fila.toggle}>{fila.expanded ? t("review.close") : t("review.detail")}</RowAction></RowActions>
          ) },
        ]} />
      {estado === "closed" && ajenas.length > 0 && (
        <label className="att-field att-check-all">
          <input type="checkbox" checked={marcadas.length === ajenas.length}
            onChange={(e) => setMarcadas(e.target.checked ? ajenas.map((x) => x.id) : [])} /> {t("review.selectAll")}
        </label>
      )}
    </section>
  );
}

/** Desfase (ms) de una zona horaria en un instante dado. */
function zoneOffset(zone: string, ts: number): number {
  const partes = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ts)).map((p) => [p.type, p.value]));
  const comoUtc = Date.UTC(+partes.year, +partes.month - 1, +partes.day, +partes.hour, +partes.minute, +partes.second);
  return comoUtc - ts;
}

/** «2026-11-30T08:00» leído como hora de `zone` → ISO en UTC. Sin zona, la del navegador. */
function zonedLocalToISO(local: string, zone?: string): string {
  if (!zone) return new Date(local).toISOString();
  const [d, h = "00:00"] = local.split("T");
  const [y, m, dia] = d.split("-").map(Number);
  const [hh, mm] = h.split(":").map(Number);
  const supuesto = Date.UTC(y, m - 1, dia, hh, mm);
  let ts = supuesto - zoneOffset(zone, supuesto);
  ts = supuesto - zoneOffset(zone, ts); // segundo paso por si cae en el cambio de horario
  return new Date(ts).toISOString();
}

function EntryDetailPanel({ id, zona, propia }: { id: string; zona?: string; propia: boolean }) {
  const { t } = useTranslation("attendance");
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["entry", id], queryFn: () => getEntry(id) });
  const [entrada, setEntrada] = useState("");
  const [salida, setSalida] = useState("");
  const [motivo, setMotivo] = useState("");
  const corregir = useMutation({
    // La hora que se escribe es la de la organización (la misma con que se
    // muestra la línea de tiempo), no la del navegador: un revisor en Colombia
    // corrigiendo a un técnico de Arizona guardaba la hora corrida.
    mutationFn: () => correctEntry(id, {
      clock_in_at: entrada ? zonedLocalToISO(entrada, zona) : null,
      clock_out_at: salida ? zonedLocalToISO(salida, zona) : null, reason: motivo }),
    onSuccess: () => { toast(t("review.corrected")); setMotivo(""); qc.invalidateQueries({ queryKey: ["entry", id] });
      qc.invalidateQueries({ queryKey: ["entries"] }); },
    onError: (err) => toast(apiError(err)),
  });
  if (!data) return <p>{t("review.loading")}</p>;
  return (
    <div className="att-detail">
      <h3>{t("review.logTitle")}</h3>
      <ol className="att-timeline">
        {data.events.map((ev) => (
          <li key={ev.id}><strong>{clockTime(ev.occurred_at, zona)}</strong> {eventLabel(ev.event_type)}
            {locationLabel(ev.location_status) ? ` · ${locationLabel(ev.location_status)}` : ""}
            {ev.distance_km != null && t("review.kmEstimate", { km: ev.distance_km.toFixed(1) })}
            {ev.offline && t("review.sentOffline", { at: clockTime(ev.received_at, zona) })}
            {ev.note && <em> · {ev.note}</em>}</li>
        ))}
      </ol>
      {!!data.corrections.length && (
        <>
          <h3>{t("review.correctionsTitle")}</h3>
          <ul className="att-list">{data.corrections.map((c, i) => (
            <li key={i}>{formatDateTimeWith(c.at, { dateStyle: "short", timeStyle: "medium", timeZone: zona })} · {c.by}: {c.reason}
              <br /><small>{t("review.beforeAfter", {
                beforeIn: clockTime(String(c.before.clock_in_at ?? ""), zona), beforeOut: clockTime((c.before.clock_out_at as string) ?? null, zona),
                afterIn: clockTime(String(c.after.clock_in_at ?? ""), zona), afterOut: clockTime((c.after.clock_out_at as string) ?? null, zona) })}</small></li>
          ))}</ul>
        </>
      )}
      {!propia && data.status !== "approved" && (
        <form className="att-form" onSubmit={(ev) => { ev.preventDefault(); corregir.mutate(); }}>
          <h3>{t("review.correctTitle")}</h3>
          <div className="att-form-row">
            <label>{t("review.colIn")}<input type="datetime-local" value={entrada} onChange={(ev) => setEntrada(ev.target.value)} /></label>
            <label>{t("review.colOut")}<input type="datetime-local" value={salida} onChange={(ev) => setSalida(ev.target.value)} /></label>
          </div>
          <label>{t("review.reasonRequired")}<input value={motivo} required maxLength={2000} onChange={(ev) => setMotivo(ev.target.value)} /></label>
          <div className="att-actions"><button type="submit" className="att-btn is-primary"
            disabled={!motivo.trim() || (!entrada && !salida) || corregir.isPending}>{t("review.saveCorrection")}</button></div>
        </form>
      )}
    </div>
  );
}


/** Las extras que declaró cada persona: el jefe escribe cuánto valen y las aprueba. */
export function OvertimeReview() {
  const { t } = useTranslation("attendance");
  const qc = useQueryClient();
  const { user } = useAuth();
  const [estado, setEstado] = useState<OvertimeRow["status"]>("pending");
  const lista = usePaginatedQuery<OvertimeRow>({ key: ["overtime", estado], path: "/attendance/overtime", params: { status: estado }, pageSize: 20 });
  const revisar = useMutation({
    mutationFn: (v: { id: string; approve: boolean; value_amount?: string; notes?: string }) =>
      reviewOvertime(v.id, { approve: v.approve, value_amount: v.value_amount, notes: v.notes }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["overtime"] }); qc.invalidateQueries({ queryKey: ["payroll"] }); },
    onError: (e) => toast(apiError(e)),
  });
  return (
    <section className="att-card" aria-labelledby="att-extras">
      <div className="att-card-head">
        <h2 id="att-extras">{t("review.overtimeTitle")}</h2>
        <select aria-label={t("review.status")} value={estado} onChange={(e) => setEstado(e.target.value as OvertimeRow["status"])}>
          {(Object.keys(OVERTIME_STATUS) as OvertimeRow["status"][]).map((k) => <option key={k} value={k}>{OVERTIME_STATUS[k]}</option>)}
        </select>
      </div>
      <PaginatedTable list={lista} getRowKey={(r) => r.id} className="att-table" emptyMessage={t("review.nothingHere")}
        columns={[
          { key: "persona", header: t("review.colPerson"), render: (r) => <strong>{r.user_name}</strong> },
          { key: "dia", header: t("review.colDay"), render: (r) => r.work_date },
          { key: "horas", header: t("review.colHours"), render: (r) => r.hours },
          { key: "nota", header: t("review.colNote"), render: (r) => r.notes ?? "—" },
          { key: "valor", header: t("review.colValue"), render: (r) => r.value_amount ? `$${r.value_amount}` : r.review_notes ?? "—" },
          { key: "acciones", header: t("review.colAction"), render: (r) => r.status !== "pending" || r.user_id === user?.id ? (r.reviewed_by ?? "—") : (
            <RowActions>
              <RowAction variant="primary" disabled={revisar.isPending} onClick={async () => {
                const valor = await askText({ title: t("review.valueTitle", { hours: r.hours, name: r.user_name }), label: t("review.valueLabel"), required: true, confirmLabel: t("review.approve") });
                if (valor) revisar.mutate({ id: r.id, approve: true, value_amount: valor.replace(/[$,\s]/g, "") });
              }}>{t("review.setValue")}</RowAction>
              <RowAction disabled={revisar.isPending} onClick={async () => {
                const motivo = await askText({ title: t("review.notApprove"), label: t("review.reasonLabel"), required: true, confirmLabel: t("review.notApprove") });
                if (motivo) revisar.mutate({ id: r.id, approve: false, notes: motivo });
              }}>{t("review.notApprove")}</RowAction>
            </RowActions>
          ) },
        ]} />
    </section>
  );
}
