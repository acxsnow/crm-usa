import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import "../billing/billing.css";
import "../programs/programs.css";
import "./notifications.css";
import { useAuth } from "@/features/auth/AuthContext";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { PaginatedTable, RowAction, RowActions } from "@/components/DataTable";
import { PaginationControls } from "@/components/PaginationControls";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import {
  getNoticeSettings,
  runAlertsNow,
  getPrefs,
  unreadCount,
  type Notice,
  listTemplates,
  markAllRead,
  markRead,
  noticeKeys,
  resendDelivery,
  type Delivery,
  resetTemplate,
  saveTemplate,
  setNoticeSettings,
  setPrefs,
  timeAgo,
  type TemplateRow,
} from "./api";

type Tab = "mine" | "prefs" | "deliveries" | "templates" | "settings";

/**
 * Notificaciones (módulo 7). Todos ven sus avisos y eligen si quieren correo
 * o SMS; quien tiene `notifications.manage` ve además el historial de envíos
 * con reenvío, edita las plantillas y ajusta las alertas.
 */
export function NotificationsPage() {
  const { hasPermission } = useAuth();
  const { t } = useTranslation("notifications");
  const admin = hasPermission("notifications.manage");
  const [tab, setTab] = useState<Tab>("mine");
  const tabs: [Tab, string][] = [["mine", t("tabs.mine")], ["prefs", t("tabs.prefs")],
    ...(admin ? ([["deliveries", t("tabs.deliveries")], ["templates", t("tabs.templates")], ["settings", t("tabs.settings")]] as [Tab, string][]) : [])];
  return (
    <div className="billing-page notices-page">
      <header className="billing-head">
        <div>
          <h1>{t("page.title")}</h1>
          <p>{t("page.subtitle")}</p>
        </div>
      </header>
      <div className="notices-tabs" role="tablist">
        {tabs.map(([k, l]) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} className={tab === k ? "is-on" : ""} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {tab === "mine" && <MyNotices />}
      {tab === "prefs" && <Prefs />}
      {tab === "deliveries" && <Deliveries />}
      {tab === "templates" && <Templates />}
      {tab === "settings" && <Settings />}
    </div>
  );
}

function MyNotices() {
  const { t } = useTranslation("notifications");
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [soloSinLeer, setSoloSinLeer] = useState(false);
  // Por páginas (spec 2026-10-15-paginar-avisos): antes se pedían los 100 más
  // recientes y los más viejos desaparecían sin aviso.
  const lista = usePaginatedQuery<Notice>({ key: ["notices", "page", soloSinLeer], path: "/notifications", pageSize: 30,
    params: { unread: soloSinLeer } });
  const { data: sinLeer = 0 } = useQuery({ queryKey: noticeKeys.count, queryFn: unreadCount });
  const refrescar = () => { qc.invalidateQueries({ queryKey: ["notices"] }); qc.invalidateQueries({ queryKey: noticeKeys.count }); };
  const leer = useMutation({ mutationFn: markRead, onSuccess: refrescar, meta: { silent: true } });
  const leerTodo = useMutation({ mutationFn: markAllRead, onSuccess: refrescar, meta: { silent: true } });
  return (
    <article className="acta">
      <div className="notices-toolbar">
        <label className="billing-check"><input type="checkbox" checked={soloSinLeer} onChange={(e) => setSoloSinLeer(e.target.checked)} /> {t("mine.unreadOnly")}</label>
        {sinLeer > 0 && <button type="button" className="acta-btn is-quiet" onClick={() => leerTodo.mutate()}>{t("mine.markAllRead")}</button>}
      </div>
      {lista.isLoading ? <p className="acta-empty">{t("mine.loading")}</p> : lista.items.length === 0 ? (
        <p className="acta-empty">{soloSinLeer ? t("mine.nothingUnread") : t("mine.empty")}</p>
      ) : (
        <ul className="notice-list">
          {lista.items.map((n) => (
            <li key={n.id} className={n.read ? "" : "is-unread"}>
              <button type="button" onClick={() => { if (!n.read) leer.mutate(n.id); if (n.link) navigate(n.link); }}>
                <strong>{n.title}</strong>
                <span>{n.body}</span>
                <small>{timeAgo(n.created_at)}{n.link ? t("mine.open") : ""}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <PaginationControls {...lista.controls} />
    </article>
  );
}

function Prefs() {
  const { t } = useTranslation("notifications");
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: noticeKeys.prefs, queryFn: getPrefs });
  const [email, setEmail] = useState(true);
  const [sms, setSms] = useState(false);
  const [tel, setTel] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (data) { setEmail(data.email_enabled); setSms(data.sms_enabled); setTel(data.sms_phone ?? ""); } }, [data]);
  const guardar = useMutation({
    mutationFn: () => setPrefs({ email_enabled: email, sms_enabled: sms, sms_phone: tel || null }),
    onSuccess: (p) => { qc.setQueryData(noticeKeys.prefs, p); setError(null); setMsg(null); },
    onError: (e) => { setMsg(null); setError(apiErrorMessage(e)); },
    meta: { successMessage: t("prefs.saved") },
  });
  return (
    <article className="acta notices-prefs">
      <p className="acta-lead">{t("prefs.lead")}</p>
      <form onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
        <label className="notices-switch">
          <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} />
          <span><strong>{t("prefs.email")}</strong><small>{t("prefs.emailTo", { email: data?.email ?? t("prefs.yourEmail") })}</small></span>
        </label>
        <label className="notices-switch">
          <input type="checkbox" checked={sms} onChange={(e) => setSms(e.target.checked)} />
          <span><strong>{t("prefs.sms")}</strong><small>{t("prefs.smsHint")}</small></span>
        </label>
        {sms && (
          <div className="form-field">
            <label className="form-label" htmlFor="sms-tel">{t("prefs.phone")}</label>
            <input id="sms-tel" type="tel" inputMode="tel" autoComplete="tel" value={tel} onChange={(e) => setTel(e.target.value)} placeholder="(818) 555-0101" />
          </div>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        {msg && <p className="info-banner" role="status">{msg}</p>}
        <div className="acta-actions"><button type="submit" className="acta-btn is-primary" disabled={guardar.isPending}>{t("prefs.save")}</button></div>
      </form>
    </article>
  );
}

const ESTADO: Record<"pending" | "sent" | "failed" | "skipped", string> = {
  pending: "is-preparing", sent: "is-paid", failed: "is-rejected", skipped: "is-void",
};

function Deliveries() {
  const { t } = useTranslation("notifications");
  const qc = useQueryClient();
  const [estado, setEstado] = useState("");
  const lista = usePaginatedQuery<Delivery>({ key: ["notice-deliveries"], path: "/notifications/deliveries", pageSize: 50,
    params: { status: estado || undefined } });
  const [error, setError] = useState<string | null>(null);
  const reenviar = useMutation({
    mutationFn: resendDelivery, onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: ["notice-deliveries"] }); },
    onError: (e) => setError(apiErrorMessage(e)),
    meta: { successMessage: t("deliveries.resent") },
  });
  return (
    <article className="acta">
      <div className="notices-toolbar">
        <label className="form-label" htmlFor="dl-status">{t("deliveries.statusLabel")}</label>
        <select id="dl-status" value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="">{t("deliveries.all")}</option>
          {(Object.keys(ESTADO) as (keyof typeof ESTADO)[]).map((k) => <option key={k} value={k}>{t(`deliveries.status.${k}`)}</option>)}
        </select>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <PaginatedTable list={lista} getRowKey={(d) => d.id} emptyMessage={t("deliveries.empty")}
        columns={[
          { key: "aviso", header: t("deliveries.col.notice"), render: (d) => <><strong>{d.notice_label}</strong><small>{d.title}</small></> },
          { key: "canal", header: t("deliveries.col.channel"), render: (d) => t(`deliveries.channel.${d.channel}`) },
          { key: "para", header: t("deliveries.col.to"), className: "mono", render: (d) => d.to },
          { key: "estado", header: t("deliveries.col.status"), render: (d) => (
            <>
              <span className={`billing-chip ${ESTADO[d.status]}`}>{t(`deliveries.status.${d.status}`)}</span>
              {d.last_error && <small className="notices-error">{d.last_error}</small>}
              {d.attempts > 1 && <small>{t("deliveries.attempts", { count: d.attempts })}</small>}
            </>
          ) },
          { key: "cuando", header: t("deliveries.col.when"), render: (d) => timeAgo(d.sent_at ?? d.created_at) },
          { key: "acciones", header: "", render: (d) => (d.status === "failed" || d.status === "skipped") && (
            <RowActions><RowAction disabled={reenviar.isPending} onClick={() => reenviar.mutate(d.id)}>{t("deliveries.resend")}</RowAction></RowActions>
          ) },
        ]} />
    </article>
  );
}

function Templates() {
  const { t, i18n } = useTranslation("notifications");
  // Cada idioma tiene sus propios textos: se edita el del idioma de la pantalla.
  const language = i18n.language === "es" ? "es" : "en";
  const { data, isLoading } = useQuery({ queryKey: noticeKeys.templates(language), queryFn: () => listTemplates(language) });
  const [abierto, setAbierto] = useState<string | null>(null);
  if (isLoading) return <p className="acta-empty">{t("templates.loading")}</p>;
  return (
    <article className="acta">
      <p className="acta-lead">{t("templates.lead")} <span className="mono">{"{{expediente}} {{cliente}} {{programa}} {{vendedor}} {{motivo}} {{proyecto}} {{fecha}} {{direccion}} {{monto}} {{dias}} {{permiso}}"}</span>. {t("templates.leadEnd")}</p>
      <p className="notices-hint">{t("templates.languageNote")}</p>
      <ul className="notices-templates">
        {(data ?? []).map((row) => (
          <li key={row.code}>
            <button type="button" className="notices-template-head" aria-expanded={abierto === row.code} onClick={() => setAbierto(abierto === row.code ? null : row.code)}>
              <span><strong>{row.label}</strong><small>{t("templates.audience", { audience: row.audience })}</small></span>
              <span>{Object.values(row.channels).some((c) => c.customized) && <span className="billing-chip is-submitted">{t("templates.edited")}</span>} {abierto === row.code ? "▴" : "▾"}</span>
            </button>
            {abierto === row.code && <TemplateEditor row={row} language={language} />}
          </li>
        ))}
      </ul>
    </article>
  );
}

function TemplateEditor({ row, language }: { row: TemplateRow; language: string }) {
  const { t } = useTranslation("notifications");
  const qc = useQueryClient();
  const [canal, setCanal] = useState<"in_app" | "email" | "sms">("in_app");
  const actual = row.channels[canal];
  const [asunto, setAsunto] = useState(actual.subject);
  const [cuerpo, setCuerpo] = useState(actual.body);
  const [activa, setActiva] = useState(actual.active);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setAsunto(actual.subject); setCuerpo(actual.body); setActiva(actual.active); setError(null); }, [canal, actual]);
  const listo = () => qc.invalidateQueries({ queryKey: noticeKeys.templates(language) });
  const guardar = useMutation({ mutationFn: () => saveTemplate(row.code, canal, language, { subject: asunto, body: cuerpo, active: activa }),
    onSuccess: listo, onError: (e) => setError(apiErrorMessage(e)) });
  const restaurar = useMutation({ mutationFn: () => resetTemplate(row.code, canal, language), onSuccess: listo });
  return (
    <form className="notices-template-form" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <div className="notices-channels" role="tablist">
        {(["in_app", "email", "sms"] as const).map((c) => (
          <button key={c} type="button" role="tab" aria-selected={canal === c} className={canal === c ? "is-on" : ""} onClick={() => setCanal(c)}>
            {t(`templates.channel.${c}`)}{row.channels[c].customized ? " ·" : ""}
          </button>
        ))}
      </div>
      {canal !== "sms" && (
        <div className="form-field">
          <label className="form-label" htmlFor={`t-sub-${row.code}`}>{canal === "email" ? t("templates.subject") : t("templates.titleLabel")}</label>
          <input id={`t-sub-${row.code}`} value={asunto} onChange={(e) => setAsunto(e.target.value)} maxLength={255} />
        </div>
      )}
      <div className="form-field">
        <label className="form-label" htmlFor={`t-body-${row.code}`}>{canal === "sms" ? t("templates.smsMessage") : t("templates.text")}</label>
        <textarea id={`t-body-${row.code}`} rows={canal === "sms" ? 2 : 3} value={cuerpo} onChange={(e) => setCuerpo(e.target.value)} maxLength={2000} />
        {canal === "sms" && <small className="notices-hint">{t("templates.smsCount", { count: cuerpo.length })}</small>}
      </div>
      {canal !== "in_app" && (
        <label className="billing-check"><input type="checkbox" checked={activa} onChange={(e) => setActiva(e.target.checked)} /> {t("templates.sendVia", { channel: t(`templates.channel.${canal}`).toLowerCase() })}</label>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="acta-actions">
        <button type="submit" className="acta-btn is-primary" disabled={!cuerpo.trim() || guardar.isPending}>{t("templates.save")}</button>
        {actual.customized && <button type="button" className="acta-btn is-quiet" onClick={() => restaurar.mutate()}>{t("templates.reset")}</button>}
      </div>
    </form>
  );
}

function Settings() {
  const { t } = useTranslation("notifications");
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: noticeKeys.settings, queryFn: getNoticeSettings });
  const [dias, setDias] = useState(3);
  const [permiso, setPermiso] = useState(7);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (data) { setDias(data.approval_alert_business_days); setPermiso(data.permit_expiry_alert_days); } }, [data]);
  const guardar = useMutation({
    mutationFn: () => setNoticeSettings({ approval_alert_business_days: dias, permit_expiry_alert_days: permiso }),
    onSuccess: (s) => { qc.setQueryData(noticeKeys.settings, s); setError(null); setMsg(null); },
    onError: (e) => { setMsg(null); setError(apiErrorMessage(e)); },
    meta: { successMessage: t("settings.saved") },
  });
  // Sin esperar a la revisión de las 14:00 UTC: útil al cambiar un umbral.
  const revisar = useMutation({
    mutationFn: runAlertsNow,
    onSuccess: ({ created }) => {
      setError(null);
      setMsg(created ? t("settings.created", { count: created }) : t("settings.nothingNew"));
      qc.invalidateQueries({ queryKey: noticeKeys.count });
      qc.invalidateQueries({ queryKey: ["notices"] });
    },
    onError: (e) => { setMsg(null); setError(apiErrorMessage(e)); },
    meta: { silent: true },  // ya muestra cuántos avisos creó
  });
  return (
    <article className="acta notices-prefs">
      <form onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
        <div className="form-field">
          <label className="form-label" htmlFor="s-dias">{t("settings.approvalDays")}</label>
          <input id="s-dias" type="number" min={1} max={30} value={dias} onChange={(e) => setDias(Number(e.target.value))} />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="s-perm">{t("settings.permitDays")}</label>
          <input id="s-perm" type="number" min={1} max={90} value={permiso} onChange={(e) => setPermiso(Number(e.target.value))} />
        </div>
        <dl className="acta-meta notices-providers">
          <div><dt>{t("settings.email")}</dt><dd>{data?.email_provider === "smtp" ? t("settings.smtpOn") : t("settings.testMode")}</dd></div>
          <div><dt>{t("settings.sms")}</dt><dd>{data?.sms_provider === "masiv" ? t("settings.masivOn") : t("settings.testMode")}</dd></div>
          <div><dt>{t("settings.customerSms")}</dt><dd>{t("settings.customerSmsOff")}</dd></div>
        </dl>
        {error && <p className="form-error" role="alert">{error}</p>}
        {msg && <p className="info-banner" role="status">{msg}</p>}
        <div className="acta-actions">
          <button type="button" className="acta-btn is-quiet" disabled={revisar.isPending} onClick={() => revisar.mutate()}>
            {revisar.isPending ? t("settings.checking") : t("settings.checkNow")}</button>
          <button type="submit" className="acta-btn is-primary" disabled={guardar.isPending}>{t("settings.save")}</button>
        </div>
      </form>
    </article>
  );
}
