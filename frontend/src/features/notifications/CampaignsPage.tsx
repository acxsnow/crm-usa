import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { DropLabel, FileDrop, HEIC_ACCEPT } from "@/components/FileDrop";

import "../billing/billing.css";
import "../programs/programs.css";
import "./notifications.css";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import i18n from "@/i18n";
import { formatDateTimeWith } from "@/lib/format";
import { listPrograms, programKeys } from "@/features/programs/api";
import { PaginatedTable, RowAction, RowActions } from "@/components/DataTable";
import { PaginationControls } from "@/components/PaginationControls";
import { Icon } from "@/components/ui/Icon";
import { SkeletonRows } from "@/components/ui/Skeleton";
import { useClientPagination } from "@/lib/useClientPagination";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import {
  addOptOut,
  campaignKeys,
  cancelCampaign,
  deleteAutomation,
  deleteOwnContact,
  getAudience,
  getAutomation,
  getCampaign,
  grantConsent,
  importOwnContacts,
  launchCampaign,
  listProducts,
  saveAutomation,
  saveCampaign,
  saveProduct,
  testCampaign,
  timeAgo,
  type Audience,
  type AutomationTrigger,
  type Campaign,
  type CampaignAutomation,
  type OptOut,
  type OwnContact,
  type Recipient,
  type CampaignChannel,
  type ConsentState,
  type Product,
} from "./api";
import { confirmAction } from "@/components/ui/ConfirmDialog";

/** Filas por página en destinatarios, contactos y bajas (los tres pueden ser miles). */
const PAGE_SIZE = 50;

type Tab = "campaigns" | "automations" | "contacts" | "products" | "optouts";
const AUTOMATION_DELAY: Record<AutomationTrigger, number> = { job_completed: 0, maintenance_due: 180 };
const ESTADO: Record<Campaign["status"], string> = {
  draft: "is-draft", scheduled: "is-submitted", sending: "is-submitted", sent: "is-paid", cancelled: "is-void",
};
const AUTOMATION_STATUS = { true: ["active", "is-paid"], false: ["paused", "is-void"] } as const;
const PERMISO: Record<ConsentState, [string | null, string]> = {
  granted: ["granted", "is-paid"], none: ["none", "is-preparing"], revoked: ["revoked", "is-rejected"],
  no_phone: [null, "is-void"], no_email: [null, "is-void"],
};
const tel = (n: string | null) => (n ? n.replace(/(\d{3})(\d{3})(\d{4})/, "($1) $2-$3") : "—");

/**
 * Campañas de productos por SMS y correo. El dueño escoge a quién escribir:
 * clientes del sistema y contactos propios que carga en "Contactos propios".
 * Solo salen a quienes tienen permiso de mercadeo registrado; cada SMS dice
 * cómo darse de baja (STOP) y cada correo lleva enlace de baja y dirección postal.
 */
export function CampaignsPage() {
  const { t } = useTranslation("notifications");
  const [tab, setTab] = useState<Tab>("campaigns");
  const [abierta, setAbierta] = useState<string | "new" | null>(null);
  const [automatizacionAbierta, setAutomatizacionAbierta] = useState<string | "new" | null>(null);
  return (
    <div className="billing-page notices-page campaigns-page">
      <header className="billing-head">
        <div>
          <h1>{t("campaigns.title")}</h1>
          <p>{t("campaigns.subtitle")}</p>
        </div>
        {tab === "campaigns" && abierta === null && (
          <div className="acta-actions"><button type="button" className="acta-btn is-primary" onClick={() => setAbierta("new")}>{t("campaigns.new")}</button></div>
        )}
        {tab === "automations" && automatizacionAbierta === null && (
          <div className="acta-actions"><button type="button" className="acta-btn is-primary" onClick={() => setAutomatizacionAbierta("new")}>{t("campaigns.newAutomation")}</button></div>
        )}
      </header>
      <div className="notices-tabs" role="tablist">
        {(["campaigns", "automations", "contacts", "products", "optouts"] as Tab[]).map((k) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} className={tab === k ? "is-on" : ""}
            onClick={() => { setTab(k); setAbierta(null); setAutomatizacionAbierta(null); }}>{t(`campaigns.tabs.${k}`)}</button>
        ))}
      </div>
      {tab === "campaigns" && (abierta === null ? <CampaignList onOpen={setAbierta} />
        : <CampaignEditor id={abierta === "new" ? null : abierta} onClose={() => setAbierta(null)} onCreated={setAbierta} />)}
      {tab === "automations" && (automatizacionAbierta === null ? <AutomationList onOpen={setAutomatizacionAbierta} />
        : <AutomationEditor id={automatizacionAbierta === "new" ? null : automatizacionAbierta}
            onClose={() => setAutomatizacionAbierta(null)} onCreated={setAutomatizacionAbierta} />)}
      {tab === "contacts" && <OwnContacts />}
      {tab === "products" && <Products />}
      {tab === "optouts" && <OptOuts />}
    </div>
  );
}

function CampaignList({ onOpen }: { onOpen: (id: string) => void }) {
  const { t } = useTranslation("notifications");
  const lista = usePaginatedQuery<Campaign>({ key: campaignKeys.list, path: "/campaigns", pageSize: 20 });
  const { items: data, isLoading } = lista;
  if (isLoading) return <article className="acta"><SkeletonRows rows={5} label={t("campaigns.loadingCampaigns")} /></article>;
  return (
    <article className="acta">
      {data.length === 0 ? <p className="acta-empty">{t("campaigns.noCampaigns")}</p> : (
        <ul className="campaigns-list">
          {data.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onOpen(c.id)}>
                <span className="campaign-main"><span className="campaign-thumb" aria-hidden="true"><Icon name="megaphone" /></span><span className="campaign-text"><strong>{c.name}</strong><small>{t(`campaigns.channel.${c.channel}`)} · {c.preview}</small></span></span>
                <span className="queue-counts">
                  <span className={`billing-chip ${ESTADO[c.status]}`}>{t(`campaigns.status.${c.status}`)}</span>
                  {c.status !== "draft" && <small>{t("campaigns.sentQueued", { sent: c.stats.sent, pending: c.stats.pending })}</small>}
                  <span aria-hidden="true">›</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <PaginationControls {...lista.controls} />
    </article>
  );
}

function renderAutomationPreview(text: string, trigger: AutomationTrigger) {
  return text
    .replace(/\{\{\s*nombre\s*\}\}/g, i18n.t("notifications:campaigns.preview.name"))
    .replace(/\{\{\s*obra\s*\}\}/g, i18n.t("notifications:campaigns.preview.job"))
    .replace(/\{\{\s*fecha_cierre\s*\}\}/g, trigger === "maintenance_due"
      ? i18n.t("notifications:campaigns.preview.maintenanceDate") : i18n.t("notifications:campaigns.preview.closeDate"))
    .trim();
}

function AutomationList({ onOpen }: { onOpen: (id: string) => void }) {
  const { t } = useTranslation("notifications");
  const lista = usePaginatedQuery<CampaignAutomation>({
    key: campaignKeys.automations,
    path: "/campaign-automations",
    pageSize: 20,
  });
  const { items: data, isLoading } = lista;
  if (isLoading) return <article className="acta"><SkeletonRows rows={5} label={t("campaigns.loadingAutomations")} /></article>;
  return (
    <article className="acta">
      {data.length === 0 ? <p className="acta-empty">{t("campaigns.noAutomations")}</p> : (
        <ul className="campaigns-list">
          {data.map((a) => {
            const jobs = a.stats.jobs;
            return (
              <li key={a.id}>
                <button type="button" onClick={() => onOpen(a.id)}>
                  <span className="campaign-main">
                    <span className="campaign-thumb" aria-hidden="true"><Icon name="bolt" /></span>
                    <span className="campaign-text">
                      <strong>{a.name}</strong>
                      <small>{t("campaigns.automationLine", { trigger: t(`campaigns.trigger.${a.trigger}`), channel: t(`campaigns.channel.${a.channel}`), count: a.delay_days })}</small>
                    </span>
                  </span>
                  <span className="queue-counts">
                    <span className={`billing-chip ${AUTOMATION_STATUS[String(a.active) as "true" | "false"][1]}`}>
                      {t(`campaigns.automationStatus.${AUTOMATION_STATUS[String(a.active) as "true" | "false"][0]}`)}
                    </span>
                    <small>{t("campaigns.queuedSent", { queued: jobs.queued ?? 0, sent: a.stats.messages.sent })}</small>
                    <span aria-hidden="true">›</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <PaginationControls {...lista.controls} />
    </article>
  );
}

function AutomationEditor({
  id,
  onClose,
  onCreated,
}: { id: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation("notifications");
  const qc = useQueryClient();
  const { data: a } = useQuery({ queryKey: campaignKeys.automation(id ?? ""), queryFn: () => getAutomation(id!), enabled: !!id });
  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState<AutomationTrigger>("job_completed");
  const [delayDays, setDelayDays] = useState(0);
  const [channel, setChannel] = useState<CampaignChannel>("sms");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState(() => t("campaigns.defaultAutomationMessage"));
  const [active, setActive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (a) {
      setName(a.name);
      setTrigger(a.trigger);
      setDelayDays(a.delay_days);
      setChannel(a.channel);
      setSubject(a.subject ?? "");
      setMessage(a.message);
      setActive(a.active);
    }
  }, [a]);

  const preview = renderAutomationPreview(message, trigger);
  const previewSms = /stop/i.test(preview) ? preview : `${preview} ${t("campaigns.optOutFooter")}`;
  const withSms = channel !== "email";
  const withEmail = channel !== "sms";
  const refresh = () => {
    qc.invalidateQueries({ queryKey: campaignKeys.automations });
    if (id) qc.invalidateQueries({ queryKey: campaignKeys.automation(id) });
  };
  const save = useMutation({
    mutationFn: () => saveAutomation(id, {
      name,
      trigger,
      delay_days: delayDays,
      channel,
      subject: subject || null,
      message,
      active,
    }),
    onSuccess: (row) => {
      setError(null);
      setNotice(t("campaigns.automation.saved"));
      refresh();
      if (!id) onCreated(row.id);
    },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => deleteAutomation(id!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: campaignKeys.automations });
      onClose();
    },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  if (id && !a) return <p className="acta-empty">{t("campaigns.loading")}</p>;
  return (
    <article className="acta">
      <button type="button" className="acta-back" onClick={onClose}><span aria-hidden="true">‹</span> {t("campaigns.automation.back")}</button>
      <form className="campaign-form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="campaign-row">
          <div className="form-field">
            <label className="form-label" htmlFor="auto-name">{t("campaigns.automation.name")}</label>
            <input id="auto-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("campaigns.automation.namePlaceholder")} required />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="auto-trigger">{t("campaigns.automation.event")}</label>
            <select id="auto-trigger" value={trigger} onChange={(e) => {
              const next = e.target.value as AutomationTrigger;
              setTrigger(next);
              setDelayDays(AUTOMATION_DELAY[next]);
            }}>
              <option value="job_completed">{t("campaigns.trigger.job_completed")}</option>
              <option value="maintenance_due">{t("campaigns.trigger.maintenance_due")}</option>
            </select>
          </div>
        </div>
        <div className="campaign-row">
          <div className="form-field">
            <label className="form-label" htmlFor="auto-delay">{t("campaigns.automation.delay")}</label>
            <input id="auto-delay" type="number" min={0} max={730} value={delayDays} onChange={(e) => setDelayDays(Number(e.target.value || 0))} />
          </div>
          <div className="form-field">
            <span className="form-label">{t("campaigns.channel.label")}</span>
            <div className="notices-channels" role="radiogroup" aria-label={t("campaigns.automation.channelAria")}>
              {(["sms", "email", "both"] as CampaignChannel[]).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={channel === k} className={channel === k ? "is-on" : ""}
                  onClick={() => setChannel(k)}>{t(`campaigns.channel.${k}`)}</button>
              ))}
            </div>
          </div>
        </div>
        {withEmail && (
          <div className="form-field">
            <label className="form-label" htmlFor="auto-subject">{t("campaigns.automation.subject")}</label>
            <input id="auto-subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={255}
              placeholder={t("campaigns.automation.subjectPlaceholder")} />
          </div>
        )}
        <div className="form-field">
          <label className="form-label" htmlFor="auto-message">{t("campaigns.message")}</label>
          <textarea id="auto-message" rows={withEmail ? 6 : 4} maxLength={1600} value={message} onChange={(e) => setMessage(e.target.value)} />
          <small className="notices-hint">{t("campaigns.variables")} {"{{nombre}} {{obra}} {{fecha_cierre}}"}</small>
        </div>
        <div className="campaign-previews">
          {withSms && <div className="campaign-preview" aria-label={t("campaigns.previewSmsAria")}><small>{t("campaigns.previewSms")}</small><p>{previewSms}</p></div>}
          {withEmail && (
            <div className="campaign-preview is-email" aria-label={t("campaigns.previewEmailAria")}>
              <small>{t("campaigns.previewEmail")}</small>
              <strong>{renderAutomationPreview(subject || name, trigger) || t("campaigns.noSubject")}</strong>
              <p>{preview}</p>
              <small>{t("campaigns.emailFooter")}</small>
            </div>
          )}
        </div>
        <label className="billing-check">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          {t("campaigns.automation.active")}
        </label>
        <p className="notices-hint">{t("campaigns.automation.hint")}</p>
        {a && (
          <dl className="acta-meta">
            <div><dt>{t("campaigns.automation.jobsProcessed")}</dt><dd>{Object.values(a.stats.jobs).reduce((sum, value) => sum + value, 0)}</dd></div>
            <div><dt>{t("campaigns.queued")}</dt><dd>{a.stats.messages.pending}</dd></div>
            <div><dt>{t("campaigns.sent")}</dt><dd>{a.stats.messages.sent}</dd></div>
            <div><dt>{t("campaigns.automation.noConsent")}</dt><dd>{(a.stats.jobs.no_consent ?? 0) + (a.stats.jobs.no_contact ?? 0)}</dd></div>
          </dl>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        {notice && <p className="info-banner" role="status">{notice}</p>}
        <div className="acta-actions">
          <button type="submit" className="acta-btn is-primary" disabled={!name.trim() || !message.trim() || save.isPending}>{t("campaigns.automation.save")}</button>
          {id && (
            <button type="button" className="acta-btn is-quiet" disabled={remove.isPending}
              onClick={async () => {
                if (await confirmAction({ title: t("campaigns.automation.deleteTitle"), message: t("campaigns.automation.deleteMessage"), confirmLabel: t("campaigns.delete"), danger: true })) remove.mutate();
              }}>
              {t("campaigns.delete")}
            </button>
          )}
        </div>
      </form>
    </article>
  );
}

function CampaignEditor({ id, onClose, onCreated }: { id: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation("notifications");
  const qc = useQueryClient();
  const { data: c } = useQuery({ queryKey: campaignKeys.one(id ?? ""), queryFn: () => getCampaign(id!), enabled: !!id });
  const { data: productos } = useQuery({ queryKey: campaignKeys.products, queryFn: listProducts });
  const [nombre, setNombre] = useState("");
  const [producto, setProducto] = useState("");
  const [canal, setCanal] = useState<CampaignChannel>("sms");
  const [asunto, setAsunto] = useState("");
  const [mensaje, setMensaje] = useState("Hola {{nombre}}, ");
  const [publico, setPublico] = useState<Audience>({});
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  useEffect(() => {
    if (c) { setNombre(c.name); setProducto(c.product_id ?? ""); setCanal(c.channel); setAsunto(c.subject ?? ""); setMensaje(c.message); setPublico(c.audience ?? {}); }
  }, [c]);
  const borrador = !c || c.status === "draft";
  const prod = productos?.find((p) => p.id === producto);
  const llenar = (texto: string) => texto.replace(/\{\{\s*nombre\s*\}\}/g, t("campaigns.preview.name")).replace(/\{\{\s*producto\s*\}\}/g, prod?.name ?? "")
    .replace(/\{\{\s*precio\s*\}\}/g, prod?.price ?? "").trim();
  const vista = llenar(mensaje);
  const vistaSms = /stop/i.test(vista) ? vista : `${vista} ${t("campaigns.optOutFooter")}`;
  const conSms = canal !== "email";
  const conCorreo = canal !== "sms";
  const refrescar = () => { qc.invalidateQueries({ queryKey: campaignKeys.list }); if (id) qc.invalidateQueries({ queryKey: campaignKeys.one(id) }); };

  const guardar = useMutation({
    mutationFn: () => saveCampaign(id, { name: nombre, product_id: producto || null, channel: canal, subject: asunto || null, message: mensaje, audience: publico }),
    onSuccess: (r) => { setError(null); setAviso(t("campaigns.draftSaved")); refrescar(); if (!id) onCreated(r.id); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  if (id && !c) return <p className="acta-empty">{t("campaigns.loading")}</p>;
  return (
    <article className="acta">
      <button type="button" className="acta-back" onClick={onClose}><span aria-hidden="true">‹</span> {t("campaigns.back")}</button>
      {c && !borrador ? <CampaignResult c={c} onChange={refrescar} /> : (
        <form className="campaign-form" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
          <div className="campaign-row">
            <div className="form-field">
              <label className="form-label" htmlFor="cp-name">{t("campaigns.editor.name")}</label>
              <input id="cp-name" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder={t("campaigns.editor.namePlaceholder")} required />
            </div>
            <div className="form-field">
              <label className="form-label" htmlFor="cp-prod">{t("campaigns.editor.product")}</label>
              <select id="cp-prod" value={producto} onChange={(e) => setProducto(e.target.value)}>
                <option value="">{t("campaigns.editor.noProduct")}</option>
                {(productos ?? []).filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}{p.price ? ` · ${p.price}` : ""}</option>)}
              </select>
            </div>
          </div>
          <div className="form-field">
            <span className="form-label">{t("campaigns.editor.sendBy")}</span>
            <div className="notices-channels" role="radiogroup" aria-label={t("campaigns.editor.channelAria")}>
              {(["sms", "email", "both"] as CampaignChannel[]).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={canal === k} className={canal === k ? "is-on" : ""} onClick={() => setCanal(k)}>{t(`campaigns.channel.${k}`)}</button>
              ))}
            </div>
          </div>
          {conCorreo && (
            <div className="form-field">
              <label className="form-label" htmlFor="cp-subj">{t("campaigns.automation.subject")}</label>
              <input id="cp-subj" value={asunto} onChange={(e) => setAsunto(e.target.value)} maxLength={255} placeholder={t("campaigns.editor.subjectPlaceholder")} />
            </div>
          )}
          <div className="form-field">
            <label className="form-label" htmlFor="cp-msg">{t("campaigns.message")}</label>
            <textarea id="cp-msg" rows={conCorreo ? 6 : 4} maxLength={conSms ? 480 : 5000} value={mensaje} onChange={(e) => setMensaje(e.target.value)} />
            <small className="notices-hint">{t("campaigns.variables")} {"{{nombre}} {{producto}} {{precio}}"}
              {conSms && t("campaigns.editor.smsCount", { count: vistaSms.length, sms: Math.ceil(vistaSms.length / 160) })}</small>
          </div>
          <div className="campaign-previews">
            {conSms && <div className="campaign-preview" aria-label={t("campaigns.previewSmsAria")}><small>{t("campaigns.previewSms")}</small><p>{vistaSms}</p></div>}
            {conCorreo && (
              <div className="campaign-preview is-email" aria-label={t("campaigns.previewEmailAria")}>
                <small>{t("campaigns.previewEmail")}</small>
                <strong>{llenar(asunto) || t("campaigns.noSubject")}</strong>
                <p>{vista}</p>
                <small>{t("campaigns.emailFooter")}</small>
              </div>
            )}
          </div>
          <AudiencePicker value={publico} onChange={setPublico} canal={canal} />
          {error && <p className="form-error" role="alert">{error}</p>}
          {aviso && <p className="info-banner" role="status">{aviso}</p>}
          <div className="acta-actions">
            <button type="submit" className="acta-btn is-line" disabled={!nombre.trim() || !mensaje.trim() || guardar.isPending}>{t("campaigns.editor.saveDraft")}</button>
          </div>
          {id && <Launch id={id} canal={canal} beforeLaunch={() => guardar.mutateAsync()} onDone={refrescar} />}
        </form>
      )}
    </article>
  );
}

function AudiencePicker({ value, onChange, canal }: { value: Audience; onChange: (a: Audience) => void; canal: CampaignChannel }) {
  const { t } = useTranslation("notifications");
  const qc = useQueryClient();
  const { data: programas } = useQuery({ queryKey: programKeys.list, queryFn: listPrograms });
  const filtros = { search: value.search, program_ids: value.program_ids, states: value.states, include_contacts: value.include_contacts ?? true };
  const { data } = useQuery({ queryKey: ["audience", filtros], queryFn: () => getAudience(filtros) });
  const elegidos = useMemo(() => new Set(value.selected ?? []), [value.selected]);
  const manual = elegidos.size > 0;
  const [fuente, setFuente] = useState("");
  const [confirmo, setConfirmo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const contactos = data?.contacts ?? [];
  // La audiencia llega completa: se pagina aquí (antes se cortaba en los primeros 500).
  const audiencia = useClientPagination(contactos, !data);
  const enPublico = manual ? contactos.filter((x) => elegidos.has(x.key)) : contactos;
  const conSms = canal !== "email";
  const conCorreo = canal !== "sms";
  const reciben = enPublico.filter((x) => (conSms && x.consent === "granted") || (conCorreo && x.email_consent === "granted")).length;
  const sinPermiso = enPublico.filter((x) => (conSms && x.consent === "none") || (conCorreo && x.email_consent === "none"));
  const permitir = useMutation({
    mutationFn: () => grantConsent(sinPermiso.map((x) => x.key), fuente, canal),
    onSuccess: () => { setFuente(""); setConfirmo(false); setError(null); qc.invalidateQueries({ queryKey: ["audience"] }); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const alternar = (k: string) => {
    const n = new Set(elegidos);
    if (n.has(k)) n.delete(k); else n.add(k);
    onChange({ ...value, selected: [...n] });
  };
  return (
    <fieldset className="campaign-audience">
      <legend>{t("audience.legend")}</legend>
      <div className="campaign-filters">
        <input aria-label={t("audience.search")} placeholder={t("audience.searchPlaceholder")} value={value.search ?? ""}
          onChange={(e) => onChange({ ...value, search: e.target.value || undefined })} />
        <select aria-label={t("audience.program")} value={value.program_ids?.[0] ?? ""} onChange={(e) => onChange({ ...value, program_ids: e.target.value ? [e.target.value] : [] })}>
          <option value="">{t("audience.allPrograms")}</option>
          {(programas ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select aria-label={t("audience.state")} value={value.states?.[0] ?? ""} onChange={(e) => onChange({ ...value, states: e.target.value ? [e.target.value] : [] })}>
          <option value="">{t("audience.allStates")}</option><option value="CA">{t("audience.california")}</option><option value="AZ">{t("audience.arizona")}</option><option value="NV">{t("audience.nevada")}</option>
        </select>
        <label className="billing-check"><input type="checkbox" checked={value.include_contacts ?? true}
          onChange={(e) => onChange({ ...value, include_contacts: e.target.checked })} /> {t("audience.includeContacts")}</label>
      </div>
      <p className="notices-hint">
        {manual ? t("audience.manual", { count: elegidos.size }) : t("audience.all", { count: contactos.length })} · {t("audience.receive", { count: reciben })}
        {manual && <> <button type="button" className="acta-link" onClick={() => onChange({ ...value, selected: [] })}>{t("audience.clearSelection")}</button></>}
        {" "}{t("audience.filtersNote")}
      </p>
      <PaginatedTable list={audiencia} getRowKey={(x) => x.key} className="campaign-contacts"
        emptyMessage={t("audience.empty")}
        columns={[
          { key: "elegir", header: t("audience.col.pick"), render: (x) => (
            <input type="checkbox" aria-label={t("audience.pickAria", { name: x.name })} checked={elegidos.has(x.key)} onChange={() => alternar(x.key)} />
          ) },
          { key: "nombre", header: t("audience.col.name"), render: (x) => (
            <><strong>{x.name}</strong><small>{x.kind === "contact" ? t("audience.ownContact") : [x.program ?? t("audience.customer"), x.city, x.state].filter(Boolean).join(" · ")}</small></>
          ) },
          ...(conSms ? [{ key: "telefono", header: t("audience.col.phone"), render: (x: (typeof contactos)[number]) => (
            <><span className="mono">{tel(x.phone)}</span>{x.phone && <span className={`billing-chip ${PERMISO[x.consent][1]}`}>{PERMISO[x.consent][0] ? t(`campaigns.consent.${PERMISO[x.consent][0]}` as "campaigns.consent.granted") : "—"}</span>}</>
          ) }] : []),
          ...(conCorreo ? [{ key: "correo", header: t("audience.col.email"), render: (x: (typeof contactos)[number]) => (
            <><span className="mono">{x.email ?? "—"}</span>{x.email && <span className={`billing-chip ${PERMISO[x.email_consent][1]}`}>{PERMISO[x.email_consent][0] ? t(`campaigns.consent.${PERMISO[x.email_consent][0]}` as "campaigns.consent.granted") : "—"}</span>}</>
          ) }] : []),
        ]} />
      {sinPermiso.length > 0 && (
        <div className="campaign-consent">
          <strong>{t("audience.noConsentTitle", { count: sinPermiso.length })}</strong>
          <p>{t("audience.noConsentLaw")}</p>
          <div className="form-field">
            <label className="form-label" htmlFor="cs-src">{t("audience.howConsent")}</label>
            <input id="cs-src" value={fuente} onChange={(e) => setFuente(e.target.value)} placeholder={t("audience.howConsentPlaceholder")} />
          </div>
          <label className="billing-check"><input type="checkbox" checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} /> {t("audience.confirm", { count: sinPermiso.length, channel: t(`campaigns.channel.${canal}`).toLowerCase() })}</label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="acta-actions">
            <button type="button" className="acta-btn is-line" disabled={!confirmo || fuente.trim().length < 5 || permitir.isPending} onClick={() => permitir.mutate()}>{t("audience.recordConsent")}</button>
          </div>
        </div>
      )}
    </fieldset>
  );
}

function Launch({ id, canal, beforeLaunch, onDone }: { id: string; canal: CampaignChannel; beforeLaunch: () => Promise<unknown>; onDone: () => void }) {
  const { t } = useTranslation("notifications");
  const [telefono, setTelefono] = useState("");
  const [cuando, setCuando] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const probar = useMutation({
    mutationFn: async (c: "sms" | "email") => { await beforeLaunch(); return testCampaign(id, c, telefono); },
    onSuccess: (r, c) => {
      setError(null);
      setMsg(r.result === "test" ? t(c === "sms" ? "launch.testModeSms" : "launch.testModeEmail")
        : c === "sms" ? t("launch.testSentSms") : t("launch.testSentEmail", { to: r.to }));
    },
    onError: (e) => setError(apiErrorMessage(e)),
    meta: { silent: true },  // ya dice si la prueba salió o no
  });
  const lanzar = useMutation({
    mutationFn: async () => { await beforeLaunch(); return launchCampaign(id, cuando ? new Date(cuando).toISOString() : undefined); },
    onSuccess: (r) => { setError(null); setMsg(t("launch.queued", { count: r.summary.queued })); onDone(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  return (
    <div className="campaign-launch">
      <h3 className="acta-section-title">{t("launch.title")}</h3>
      <div className="campaign-filters">
        {canal !== "email" && <>
          <input aria-label={t("launch.phoneAria")} type="tel" placeholder={t("launch.phonePlaceholder")} value={telefono} onChange={(e) => setTelefono(e.target.value)} />
          <button type="button" className="acta-btn is-quiet" disabled={telefono.length < 7 || probar.isPending} onClick={() => probar.mutate("sms")}>{t("launch.testSms")}</button>
        </>}
        {canal !== "sms" && <button type="button" className="acta-btn is-quiet" disabled={probar.isPending} onClick={() => probar.mutate("email")}>{t("launch.testEmail")}</button>}
      </div>
      <div className="form-field">
        <label className="form-label" htmlFor="cp-when">{t("launch.schedule")}</label>
        <input id="cp-when" type="datetime-local" value={cuando} onChange={(e) => setCuando(e.target.value)} />
      </div>
      <p className="notices-hint">{t("launch.hint")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      {msg && <p className="info-banner" role="status">{msg}</p>}
      <div className="acta-actions">
        <button type="button" className="acta-btn is-primary" disabled={lanzar.isPending}
          onClick={async () => { if (await confirmAction({ title: t("launch.confirmTitle"), message: t("launch.confirmMessage"), confirmLabel: t("launch.confirmLabel") })) lanzar.mutate(); }}>{t("launch.launch")}</button>
      </div>
    </div>
  );
}

function CampaignResult({ c, onChange }: { c: Campaign; onChange: () => void }) {
  const { t } = useTranslation("notifications");
  const lista = usePaginatedQuery<Recipient>({ key: campaignKeys.recipients(c.id), path: `/campaigns/${c.id}/recipients`,
    pageSize: PAGE_SIZE, refetchInterval: c.status === "sending" || c.status === "scheduled" ? 15_000 : false });
  const cancelar = useMutation({ mutationFn: () => cancelCampaign(c.id), onSuccess: onChange });
  const s = c.audience.launch_summary;
  return (
    <div className="campaign-result">
      <div className="acta-title-row">
        <h2 className="acta-title">{c.name}</h2>
        <span className={`billing-chip ${ESTADO[c.status]}`}>{t(`campaigns.status.${c.status}`)}</span>
      </div>
      <div className="campaign-preview">
        <small>{t(`campaigns.channel.${c.channel}`)}</small>
        {c.channel !== "sms" && <strong>{c.preview_subject}</strong>}
        <p>{c.preview}</p>
      </div>
      <dl className="acta-meta">
        <div><dt>{t("result.sent")}</dt><dd>{c.stats.sent}</dd></div>
        <div><dt>{t("result.pending")}</dt><dd>{c.stats.pending}</dd></div>
        <div><dt>{t("result.failed")}</dt><dd>{c.stats.failed}</dd></div>
        <div><dt>{t("result.skipped")}</dt><dd>{c.stats.skipped}</dd></div>
        {s && <div><dt>{t("result.excluded")}</dt><dd>{s.without_consent + s.opted_out}</dd></div>}
      </dl>
      {(c.status === "scheduled" || c.status === "sending") && (
        <div className="acta-actions"><button type="button" className="acta-btn is-quiet" onClick={async () => { if (await confirmAction({ title: t("result.cancelTitle"), confirmLabel: t("result.cancelLabel"), cancelLabel: t("result.back"), danger: true })) cancelar.mutate(); }}>{t("result.cancelLabel")}</button></div>
      )}
      <PaginatedTable list={lista} getRowKey={(r) => r.id} emptyMessage={t("result.empty")}
        columns={[
          { key: "nombre", header: t("result.col.name"), render: (r) => r.name },
          { key: "canal", header: t("result.col.channel"), render: (r) => t(`deliveries.channel.${r.channel}`) },
          { key: "para", header: t("result.col.to"), className: "mono", render: (r) => (r.channel === "sms" ? tel(r.address) : r.address) },
          { key: "estado", header: t("result.col.status"), render: (r) => (
            <>
              {(["pending", "sent", "failed", "skipped"] as string[]).includes(r.status) ? t(`result.status.${r.status as "pending"}`) : r.status}
              {r.status === "pending" && r.next_attempt_at && <small>{t("result.goesOut", { when: formatDateTimeWith(r.next_attempt_at, { dateStyle: "short", timeStyle: "short" }) })}</small>}
              {r.last_error && <small className="notices-error">{r.last_error}</small>}
            </>
          ) },
        ]} />
    </div>
  );
}

function OwnContacts() {
  const { t } = useTranslation("notifications");
  const qc = useQueryClient();
  const lista = usePaginatedQuery<OwnContact>({ key: campaignKeys.contacts, path: "/campaigns/contacts", pageSize: PAGE_SIZE });
  const [texto, setTexto] = useState("");
  const [fuente, setFuente] = useState("");
  const [confirmo, setConfirmo] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refrescar = () => { qc.invalidateQueries({ queryKey: campaignKeys.contacts }); qc.invalidateQueries({ queryKey: ["audience"] }); };
  const cargar = useMutation({
    mutationFn: () => importOwnContacts(texto, fuente),
    onSuccess: (r) => {
      setError(null); setTexto(""); setConfirmo(false); refrescar();
      setMsg(t("contacts.result", { created: r.created, updated: r.updated })
        + (r.already_opted_out ? t("contacts.resultOptedOut", { count: r.already_opted_out }) : "")
        + (r.invalid.length ? t("contacts.resultInvalid", { count: r.invalid.length, lines: r.invalid.slice(0, 3).join(" | ") }) : ""));
    },
    onError: (e) => { setMsg(null); setError(apiErrorMessage(e)); },
  });
  const borrar = useMutation({ mutationFn: deleteOwnContact, onSuccess: refrescar });
  const leerArchivo = async (f: File | undefined) => { if (f) setTexto(await f.text()); };
  return (
    <article className="acta">
      <p className="acta-lead">{t("contacts.lead")}</p>
      <form className="campaign-form" onSubmit={(e) => { e.preventDefault(); cargar.mutate(); }}>
        <div className="form-field">
          <label className="form-label" htmlFor="oc-text">{t("contacts.contacts")}</label>
          <textarea id="oc-text" rows={6} value={texto} onChange={(e) => setTexto(e.target.value)}
            placeholder={t("contacts.placeholder")} />
        </div>
        <div className="form-field">
          <span className="form-label">{t("contacts.csv")}</span>
          <FileDrop className="file-drop" accept=".csv,.txt,text/csv,text/plain" shrink={false} onFile={leerArchivo}>
            <DropLabel />
          </FileDrop>
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="oc-src">{t("contacts.how")}</label>
          <input id="oc-src" value={fuente} onChange={(e) => setFuente(e.target.value)} placeholder={t("contacts.howPlaceholder")} />
        </div>
        <label className="billing-check"><input type="checkbox" checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} /> {t("contacts.confirm")}</label>
        {error && <p className="form-error" role="alert">{error}</p>}
        {msg && <p className="info-banner" role="status">{msg}</p>}
        <div className="acta-actions">
          <button type="submit" className="acta-btn is-primary" disabled={!texto.trim() || !confirmo || fuente.trim().length < 5 || cargar.isPending}>
            {cargar.isPending ? t("contacts.loading") : t("contacts.upload")}</button>
        </div>
      </form>
      <h3 className="acta-section-title">{t("contacts.yourList", { count: lista.total })}</h3>
      <PaginatedTable list={lista} getRowKey={(k) => k.id} className="campaign-contacts" emptyMessage={t("contacts.empty")}
        columns={[
          { key: "nombre", header: t("contacts.col.name"), render: (k) => k.name ?? "—" },
          { key: "telefono", header: t("contacts.col.phone"), className: "mono", render: (k) => tel(k.phone) },
          { key: "correo", header: t("contacts.col.email"), className: "mono", render: (k) => k.email ?? "—" },
          { key: "acciones", header: "", render: (k) => (
            <RowActions>
              <RowAction variant="danger" onClick={async () => { if (await confirmAction({ title: t("contacts.removeTitle"), confirmLabel: t("contacts.remove"), danger: true })) borrar.mutate(k.id); }}>{t("contacts.remove")}</RowAction>
            </RowActions>
          ) },
        ]} />
    </article>
  );
}

function Products() {
  const { t } = useTranslation("notifications");
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: campaignKeys.products, queryFn: listProducts });
  const [edit, setEdit] = useState<Partial<Product> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const guardar = useMutation({ mutationFn: () => saveProduct(edit as Product),
    onSuccess: () => { setEdit(null); setError(null); qc.invalidateQueries({ queryKey: campaignKeys.products }); },
    onError: (e) => setError(apiErrorMessage(e)) });
  return (
    <article className="acta">
      <div className="notices-toolbar">
        <p className="acta-lead">{t("products.lead")}</p>
        {!edit && <button type="button" className="acta-btn is-primary" onClick={() => setEdit({ name: "", active: true })}>{t("products.new")}</button>}
      </div>
      {edit && (
        <form className="campaign-form campaign-product-form" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
          <div className="form-field"><label className="form-label" htmlFor="pd-n">{t("products.name")}</label>
            <input id="pd-n" value={edit.name ?? ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required /></div>
          <div className="form-field"><label className="form-label" htmlFor="pd-p">{t("products.price")}</label>
            <input id="pd-p" value={edit.price ?? ""} placeholder={t("products.pricePlaceholder")} onChange={(e) => setEdit({ ...edit, price: e.target.value || null })} /></div>
          <div className="form-field"><label className="form-label" htmlFor="pd-d">{t("products.description")}</label>
            <textarea id="pd-d" rows={2} value={edit.description ?? ""} onChange={(e) => setEdit({ ...edit, description: e.target.value || null })} /></div>
          <label className="billing-check"><input type="checkbox" checked={edit.active ?? true} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> {t("products.active")}</label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="acta-actions">
            <button type="submit" className="acta-btn is-primary" disabled={!edit.name?.trim() || guardar.isPending}>{t("products.save")}</button>
            <button type="button" className="acta-btn is-quiet" onClick={() => setEdit(null)}>{t("products.cancel")}</button>
          </div>
        </form>
      )}
      {(data ?? []).length === 0 && !edit ? <p className="acta-empty">{t("products.empty")}</p> : (
        <ul className="sales-programs">
          {(data ?? []).map((p) => (
            <li key={p.id} className={p.active ? "" : "is-inactive"}>
              <button type="button" className="campaign-product" onClick={() => setEdit(p)}>
                <strong>{p.name}{p.price ? ` · ${p.price}` : ""}</strong>
                <span>{p.description ?? (p.active ? "" : t("products.inactive"))}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function OptOuts() {
  const { t } = useTranslation("notifications");
  const qc = useQueryClient();
  const lista = usePaginatedQuery<OptOut>({ key: campaignKeys.optOuts, path: "/campaigns/opt-outs", pageSize: PAGE_SIZE });
  const [valor, setValor] = useState("");
  const [error, setError] = useState<string | null>(null);
  const agregar = useMutation({ mutationFn: () => addOptOut(valor, t("optouts.manualReason")),
    onSuccess: () => { setValor(""); setError(null); qc.invalidateQueries({ queryKey: campaignKeys.optOuts }); },
    onError: (e) => setError(apiErrorMessage(e)) });
  return (
    <article className="acta">
      <p className="acta-lead">{t("optouts.lead")}</p>
      <form className="campaign-filters" onSubmit={(e) => { e.preventDefault(); agregar.mutate(); }}>
        <input aria-label={t("optouts.phoneOrEmail")} placeholder={t("optouts.phoneOrEmail")} value={valor} onChange={(e) => setValor(e.target.value)} />
        <button type="submit" className="acta-btn is-line" disabled={valor.length < 5 || agregar.isPending}>{t("optouts.unsubscribe")}</button>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
      <PaginatedTable list={lista} getRowKey={(o) => `${o.channel}-${o.address}`} emptyMessage={t("optouts.empty")}
        columns={[
          { key: "canal", header: t("optouts.col.channel"), render: (o) => t(`deliveries.channel.${o.channel}`) },
          { key: "direccion", header: t("optouts.col.address"), className: "mono", render: (o) => (o.channel === "sms" ? tel(o.address) : o.address) },
          { key: "motivo", header: t("optouts.col.reason"), render: (o) => o.reason },
          { key: "cuando", header: t("optouts.col.when"), render: (o) => (o.at ? timeAgo(o.at) : "—") },
        ]} />
    </article>
  );
}
