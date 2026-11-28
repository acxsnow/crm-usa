import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/ui/PageHeader";
import { askText, confirmAction } from "@/components/ui/ConfirmDialog";
import { useAuth } from "@/features/auth/AuthContext";
import { toast } from "@/lib/toast";
import i18n from "@/i18n";
import { formatMoney, isoDay } from "@/lib/format";
import { createPeriod, downloadPayroll, getPayroll, hm, listPeriods, PAY_TYPE_LABELS, setPayType, setPeriodStatus,
  type PaySetting, type PayType } from "./api";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import { PaginatedTable } from "@/components/DataTable";
import { useClientPagination } from "@/lib/useClientPagination";
import "./attendance.css";

function iso(d: Date): string {
  return isoDay(d);
}
function apiError(e: unknown): string {
  return (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? i18n.t("attendance:common.saveFailed");
}

const usd = (v: number) => formatMoney(v);

/** Por día o por hora el almuerzo va incluido; por trabajo, no (Don Aldo). */
function FormaDePago() {
  const { t } = useTranslation("attendance");
  const qc = useQueryClient();
  const lista = usePaginatedQuery<PaySetting>({ key: ["pay-settings"], path: "/attendance/pay-settings", pageSize: 20 });
  const guardar = useMutation({
    mutationFn: (v: { id: string; tipo: PayType | null }) => setPayType(v.id, v.tipo),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["pay-settings"] }); qc.invalidateQueries({ queryKey: ["payroll"] }); },
    onError: (e) => toast(apiError(e)),
  });
  return (
    <section className="att-card" aria-labelledby="att-forma-pago">
      <h2 id="att-forma-pago">{t("pay.formTitle")}</h2>
      <p className="att-muted">{t("pay.formLead")}</p>
      <PaginatedTable list={lista} getRowKey={(r) => r.user_id} className="att-table" emptyMessage={t("pay.noPeople")}
        columns={[
          { key: "persona", header: t("pay.colPerson"), render: (r) => <strong>{r.name}</strong> },
          { key: "forma", header: t("pay.colPayType"), render: (r) => (
            <select aria-label={t("pay.payTypeOf", { name: r.name })} value={r.pay_type ?? ""} disabled={guardar.isPending}
              onChange={(e) => guardar.mutate({ id: r.user_id, tipo: (e.target.value || null) as PayType | null })}>
              <option value="">{t("pay.generalRule")}</option>
              {(Object.keys(PAY_TYPE_LABELS) as PayType[]).map((k) => <option key={k} value={k}>{PAY_TYPE_LABELS[k]}</option>)}
            </select>
          ) },
          { key: "almuerzo", header: t("pay.colLunch"), render: (r) => r.lunch_included === null ? t("pay.lunchGeneral") : r.lunch_included ? t("pay.lunchIncluded") : t("pay.lunchNot") },
        ]} />
    </section>
  );
}

/**
 * Lo que Don Aldo revisa antes de cruzarlo con la nómina: horas programadas,
 * registradas, aprobadas, extras, ausencias y novedades por persona. No calcula
 * pagos ni descuentos.
 */
export function PayrollPage() {
  const { t } = useTranslation("attendance");
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const puedeCerrar = hasPermission("payroll.close");
  const hoy = new Date();
  const lunes = new Date(hoy);
  lunes.setDate(hoy.getDate() - ((hoy.getDay() + 6) % 7) - 7);
  const [desde, setDesde] = useState(iso(lunes));
  const [hasta, setHasta] = useState(iso(new Date(lunes.getTime() + 13 * 864e5)));
  const { data, isLoading } = useQuery({ queryKey: ["payroll", desde, hasta], queryFn: () => getPayroll(desde, hasta) });
  const { data: periodos } = useQuery({ queryKey: ["payroll-periods"], queryFn: listPeriods });
  // La nómina del rango llega calculada completa: se pagina aquí y el total suma a todos.
  const empleados = useClientPagination(data?.rows, isLoading);
  const refrescar = () => { qc.invalidateQueries({ queryKey: ["payroll"] }); qc.invalidateQueries({ queryKey: ["payroll-periods"] }); };
  const crear = useMutation({ mutationFn: () => createPeriod(desde, hasta), onSuccess: () => { toast(t("pay.periodCreated")); refrescar(); },
    onError: (e) => toast(apiError(e)) });
  const estado = useMutation({
    mutationFn: ({ id, cerrar, motivo }: { id: string; cerrar: boolean; motivo?: string }) => setPeriodStatus(id, cerrar, motivo),
    onSuccess: (p) => { toast(p.status === "closed" ? t("pay.periodClosed") : t("pay.periodReopened")); refrescar(); },
    onError: (e) => toast(apiError(e)),
  });
  const total = (k: keyof NonNullable<typeof data>["rows"][number]) =>
    (data?.rows ?? []).reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const actual = (periodos ?? []).find((p) => p.start_date === desde && p.end_date === hasta);

  return (
    <div className="att-page is-wide">
      <PageHeader title={t("pay.title")} description={t("pay.description")}
        actions={<>
          <button type="button" className="att-btn" onClick={() => void downloadPayroll("xlsx", desde, hasta)}>Excel</button>
          <button type="button" className="att-btn" onClick={() => void downloadPayroll("pdf", desde, hasta)}>PDF</button>
        </>} />
      <div className="att-filters">
        <label className="att-field">{t("pay.from")}<input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
        <label className="att-field">{t("pay.to")}<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
        <p className="att-muted">{t("pay.period")}: <strong>{data?.period_status ?? "—"}</strong>
          {data && t("pay.rules", { daily: hm(data.rules.daily_overtime_after_minutes), weekly: hm(data.rules.weekly_overtime_after_minutes),
            paid: data.rules.paid_pauses ? t("pay.paid") : t("pay.unpaid") })}</p>
        {puedeCerrar && !actual && <button type="button" className="att-btn" onClick={() => crear.mutate()}>{t("pay.createPeriod")}</button>}
        {puedeCerrar && actual && actual.status === "open" && (
          <button type="button" className="att-btn is-primary" onClick={async () => {
            if (await confirmAction({ title: t("pay.closeTitle"), message: t("pay.closeMessage"),
              confirmLabel: t("pay.closePeriod") })) estado.mutate({ id: actual.id, cerrar: true });
          }}>{t("pay.closePeriod")}</button>
        )}
        {puedeCerrar && actual && actual.status === "closed" && (
          <button type="button" className="att-btn" onClick={async () => {
            const motivo = await askText({ title: t("pay.reopenTitle"), label: t("pay.reason"), required: true, confirmLabel: t("pay.reopenConfirm") });
            if (motivo) estado.mutate({ id: actual.id, cerrar: false, motivo });
          }}>{t("pay.reopen")}</button>
        )}
      </div>

      <section className="att-card">
        <PaginatedTable list={empleados} getRowKey={(r) => r.user_id} className="att-table is-numbers" emptyMessage={t("pay.noData")}
          columns={[
            { key: "empleado", header: t("pay.col.employee"), render: (r) => <strong>{r.user_name}</strong> },
            { key: "programadas", header: t("pay.col.scheduled"), render: (r) => hm(r.scheduled_minutes) },
            { key: "registradas", header: t("pay.col.recorded"), render: (r) => hm(r.recorded_minutes) },
            { key: "pausas", header: t("pay.col.breaks"), render: (r) => hm(r.pause_minutes) },
            { key: "aprobadas", header: t("pay.col.approved"), render: (r) => <strong>{hm(r.approved_minutes)}</strong> },
            { key: "extras_declaradas", header: t("pay.col.declaredOt"), render: (r) => `${r.declared_overtime_hours} h` },
            { key: "extras_aprobadas", header: t("pay.col.approvedOt"), render: (r) => `${r.approved_overtime_hours} h` },
            { key: "valor_extras", header: t("pay.col.otValue"), render: (r) => usd(r.overtime_value) },
            { key: "extras_marcas", header: t("pay.col.byMarks"), render: (r) => hm(r.marked_overtime_minutes) },
            { key: "ausencias", header: t("pay.col.absences"), render: (r) => r.absences },
            { key: "tarde", header: t("pay.col.late"), render: (r) => r.late_arrivals },
            { key: "antes", header: t("pay.col.leftEarly"), render: (r) => r.early_departures },
            { key: "correcciones", header: t("pay.col.corrections"), render: (r) => r.corrections },
            { key: "novedades", header: t("pay.col.novelties"), render: (r) => r.novelties },
            { key: "sin_salida", header: t("pay.col.noOut"), render: (r) => <span className={r.open_entries ? "att-warn" : ""}>{r.open_entries}</span> },
            { key: "sin_aprobar", header: t("pay.col.unapproved"), render: (r) => <span className={r.unapproved_entries ? "att-warn" : ""}>{r.unapproved_entries}</span> },
          ]}
          footer={[t("pay.total"), hm(total("scheduled_minutes")), hm(total("recorded_minutes")), hm(total("pause_minutes")),
            hm(total("approved_minutes")), `${total("declared_overtime_hours")} h`, `${total("approved_overtime_hours")} h`,
            usd(total("overtime_value")), hm(total("marked_overtime_minutes")),
            total("absences"), total("late_arrivals"), total("early_departures"), total("corrections"), total("novelties"),
            total("open_entries"), total("unapproved_entries")]} />
        <p className="att-muted">{t("pay.footnote")}</p>
      </section>

      {hasPermission("attendance.review") && <FormaDePago />}

      <section className="att-card" aria-labelledby="att-periodos">
        <h2 id="att-periodos">{t("pay.periodsTitle")}</h2>
        {!(periodos ?? []).length && <p className="att-muted">{t("pay.noPeriods")}</p>}
        <ul className="att-list">
          {(periodos ?? []).map((p) => (
            <li key={p.id}><button type="button" className="att-btn is-link" onClick={() => { setDesde(p.start_date); setHasta(p.end_date); }}>
              {t("pay.rangeText", { from: p.start_date, to: p.end_date })}</button> · <span className={`att-pill is-${p.status}`}>{p.status === "closed" ? t("pay.statusClosed") : t("pay.statusOpen")}</span>
              <small>{p.history.map((h) => t("pay.history.entry", {
                action: h.action === "created" ? t("pay.history.created") : h.action === "closed" ? t("pay.history.closed") : t("pay.history.reopened"),
                by: h.by, reason: h.reason ? ` (${h.reason})` : "" })).join("")}</small></li>
          ))}
        </ul>
      </section>
    </div>
  );
}
