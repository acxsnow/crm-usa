/** API del módulo 7: avisos, preferencias y administración. */
import i18n from "@/i18n";
import { apiClient } from "@/lib/apiClient";
import { formatRelative } from "@/lib/format";
import { fetchPage } from "@/lib/pagination";

export interface Notice { id: string; event: string; title: string; body: string; link: string | null; read: boolean; created_at: string }
export interface Preferences { email_enabled: boolean; sms_enabled: boolean; sms_phone: string | null; email: string }
export interface Delivery {
  id: string; channel: "email" | "sms"; to: string; subject: string | null; status: "pending" | "sent" | "failed" | "skipped";
  attempts: number; last_error: string | null; event: string; notice_label: string; title: string; created_at: string; sent_at: string | null;
}
export interface ChannelText { subject: string; body: string; active: boolean; customized: boolean }
export interface TemplateRow { code: string; label: string; audience: string; language: string; channels: Record<"in_app" | "email" | "sms", ChannelText> }
export interface NoticeSettings {
  approval_alert_business_days: number; permit_expiry_alert_days: number; customer_sms_enabled: boolean;
  email_provider: string; sms_provider: string;
}

export const noticeKeys = {
  count: ["notices-count"] as const,
  list: (unread: boolean) => ["notices", unread] as const,
  prefs: ["notice-prefs"] as const,
  templates: (language: string) => ["notice-templates", language] as const,
  settings: ["notice-settings"] as const,
};

export const unreadCount = async () => (await apiClient.get<{ unread: number }>("/notifications/unread-count")).data.unread;
/** Una página de mis avisos, del más nuevo al más viejo (la campana pide la primera de 8). */
export const listNotices = (unread = false, limit = 8) => fetchPage<Notice>("/notifications", 1, limit, { unread });
export const markRead = async (id: string) => (await apiClient.post<Notice>(`/notifications/${id}/read`)).data;
export const markAllRead = async () => (await apiClient.post("/notifications/read-all")).data;
export const getPrefs = async () => (await apiClient.get<Preferences>("/notifications/preferences")).data;
export const setPrefs = async (body: Omit<Preferences, "email">) =>
  (await apiClient.put<Preferences>("/notifications/preferences", body)).data;
export const resendDelivery = async (id: string) => (await apiClient.post(`/notifications/deliveries/${id}/resend`)).data;
/** Las plantillas se editan por idioma: cada persona recibe el aviso en el suyo (`users.language`). */
export const listTemplates = async (language: string) =>
  (await apiClient.get<TemplateRow[]>("/notifications/templates", { params: { language } })).data;
export const saveTemplate = async (code: string, channel: string, language: string, body: { subject?: string; body: string; active: boolean }) =>
  (await apiClient.put(`/notifications/templates/${code}/${channel}`, body, { params: { language } })).data;
export const resetTemplate = async (code: string, channel: string, language: string) =>
  (await apiClient.delete(`/notifications/templates/${code}/${channel}`, { params: { language } })).data;
export const getNoticeSettings = async () => (await apiClient.get<NoticeSettings>("/notifications/settings")).data;
/** «Revisar ahora»: corre en el momento la revisión diaria de alertas de la organización. */
export const runAlertsNow = async () => (await apiClient.post<{ created: number }>("/notifications/alerts/run")).data;
export const setNoticeSettings = async (body: { approval_alert_business_days: number; permit_expiry_alert_days: number }) =>
  (await apiClient.put<NoticeSettings>("/notifications/settings", body)).data;

export function timeAgo(iso: string): string {
  return formatRelative(iso, i18n.t("notifications:time.justNow"));
}

// ---------------------------------------------------------------------------
// Campañas de productos por SMS y correo
// ---------------------------------------------------------------------------

export type CampaignChannel = "sms" | "email" | "both";
export type ConsentState = "granted" | "none" | "revoked" | "no_phone" | "no_email";
export interface Product { id: string; name: string; description: string | null; price: string | null; active: boolean }
export interface Audience { selected?: string[]; program_ids?: string[]; states?: string[]; search?: string; include_contacts?: boolean }
export interface Contact {
  key: string; kind: "customer" | "contact"; customer_id: string | null; contact_id: string | null;
  name: string; phone: string | null; email: string | null; state: string | null; city: string | null;
  program: string | null; stage: string | null; consent: ConsentState; email_consent: ConsentState;
}
export interface AudienceSummary { total: number; with_consent: number; without_consent: number; opted_out: number; no_address: number }
export interface CampaignStats { pending: number; sent: number; failed: number; skipped: number }
export type AutomationTrigger = "job_completed" | "maintenance_due";
export interface Campaign {
  id: string; name: string; product_id: string | null; channel: CampaignChannel; subject: string | null; preview_subject: string;
  message: string; audience: Audience & { launch_summary?: { queued: number; without_consent: number; opted_out: number } };
  status: "draft" | "scheduled" | "sending" | "sent" | "cancelled"; scheduled_at: string | null; finished_at: string | null;
  created_at: string | null; preview: string; stats: CampaignStats;
}
export interface CampaignAutomation {
  id: string;
  name: string;
  trigger: AutomationTrigger;
  trigger_label: string;
  delay_days: number;
  channel: CampaignChannel;
  subject: string | null;
  message: string;
  active: boolean;
  starts_on: string;
  campaign_id: string;
  stats: { jobs: Record<string, number>; messages: CampaignStats };
}
export interface Recipient { id: string; name: string | null; channel: "sms" | "email"; address: string; status: string; attempts: number;
  last_error: string | null; next_attempt_at: string | null; sent_at: string | null }
export interface OwnContact { id: string; name: string | null; phone: string | null; email: string | null }

export const campaignKeys = {
  list: ["campaigns"] as const, one: (id: string) => ["campaign", id] as const, products: ["products"] as const,
  recipients: (id: string) => ["campaign-recipients", id] as const, optOuts: ["opt-outs"] as const,
  contacts: ["own-contacts"] as const, automations: ["campaign-automations"] as const,
  automation: (id: string) => ["campaign-automation", id] as const,
};
export const listProducts = async () => (await apiClient.get<Product[]>("/products")).data;
export const saveProduct = async (p: Partial<Product> & { name: string }) =>
  (p.id ? await apiClient.put<Product>(`/products/${p.id}`, p) : await apiClient.post<Product>("/products", p)).data;
export const getAudience = async (a: Audience) =>
  (await apiClient.post<{ summary: AudienceSummary; email_summary: AudienceSummary; contacts: Contact[] }>("/campaigns/audience", a)).data;
export const grantConsent = async (keys: string[], source: string, channel: CampaignChannel) =>
  (await apiClient.post<{ granted: number }>("/campaigns/consents", { keys, source, channel, confirm: true })).data;
export const listCampaigns = async () => (await apiClient.get<Campaign[]>("/campaigns")).data;
export const getCampaign = async (id: string) => (await apiClient.get<Campaign>(`/campaigns/${id}`)).data;
export const saveCampaign = async (id: string | null, body: { name: string; product_id: string | null; channel: CampaignChannel;
  subject: string | null; message: string; audience: Audience }) =>
  (id ? await apiClient.put<Campaign>(`/campaigns/${id}`, body) : await apiClient.post<Campaign>("/campaigns", body)).data;
export const getAutomation = async (id: string) =>
  (await apiClient.get<CampaignAutomation>(`/campaign-automations/${id}`)).data;
export const saveAutomation = async (id: string | null, body: {
  name?: string | null; trigger?: AutomationTrigger | null; delay_days?: number | null; channel?: CampaignChannel | null;
  subject?: string | null; message?: string | null; active?: boolean | null;
}) => (id
  ? await apiClient.patch<CampaignAutomation>(`/campaign-automations/${id}`, body)
  : await apiClient.post<CampaignAutomation>("/campaign-automations", body)).data;
export const deleteAutomation = async (id: string) => (await apiClient.delete(`/campaign-automations/${id}`)).data;
export const launchCampaign = async (id: string, scheduled_at?: string) =>
  (await apiClient.post<{ summary: { queued: number }; campaign: Campaign }>(`/campaigns/${id}/launch`, { scheduled_at: scheduled_at || null })).data;
export const cancelCampaign = async (id: string) => (await apiClient.post<Campaign>(`/campaigns/${id}/cancel`)).data;
export const testCampaign = async (id: string, channel: "sms" | "email", phone?: string) =>
  (await apiClient.post<{ result: string; text: string; to?: string }>(`/campaigns/${id}/test`, { channel, phone: phone || null })).data;
/** Una baja de SMS o de correo (`GET /campaigns/opt-outs`, paginado). */
export interface OptOut { channel: "sms" | "email"; address: string; reason: string | null; at: string | null }
export const addOptOut = async (value: string, reason: string) =>
  (await apiClient.post("/campaigns/opt-outs", value.includes("@") ? { email: value, reason } : { phone: value, reason })).data;
export const importOwnContacts = async (text: string, source: string) =>
  (await apiClient.post<{ created: number; updated: number; invalid: string[]; already_opted_out: number }>(
    "/campaigns/contacts/import", { text, source, confirm: true })).data;
export const deleteOwnContact = async (id: string) => (await apiClient.delete(`/campaigns/contacts/${id}`)).data;
