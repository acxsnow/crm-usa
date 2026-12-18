import { DataTable } from "@/components/DataTable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { deleteCustomer, getCustomerTimeline, updateCustomer } from "./api";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { ConsentCheckbox, DataConsentNotice, useConsentNotice } from "@/components/DataConsentNotice";
import { useState, type ReactNode } from "react";
import { useAuth } from "@/features/auth/AuthContext";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon, type IconName } from "@/components/ui/Icon";
import { SkeletonRows } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatDate } from "@/lib/format";
import i18n from "@/i18n";

type Pestana = "resumen" | "expedientes" | "contactos";

const TIPOS = ["individual", "business"] as const;
const ACTIVIDADES = ["call", "email", "meeting", "note", "task", "follow_up"] as const;
const tipo = (v: string) => ((TIPOS as readonly string[]).includes(v) ? i18n.t(`crm:type.${v as (typeof TIPOS)[number]}`) : v);
const actividad = (v: string) =>
  ((ACTIVIDADES as readonly string[]).includes(v) ? i18n.t(`crm:activity.${v as (typeof ACTIVIDADES)[number]}`) : v);

/** Las líneas de correo o teléfono que se llenaron, sin espacios de más. */
const sinVacios = (valores: string[]) => valores.map((v) => v.trim()).filter(Boolean);
/** Las adicionales guardadas, con casillas vacías hasta completar `n`. */
const rellenar = (valores: string[] | null | undefined, n: number) =>
  [...(valores ?? []), ...Array<string>(n).fill("")].slice(0, n);

export function CustomerDetailPage() {
  const { t } = useTranslation("crm");
  const queryClient = useQueryClient();
  const { customerId } = useParams<{ customerId: string }>();
  const { data, isLoading } = useQuery({
    queryKey: ["customer-timeline", customerId],
    queryFn: () => getCustomerTimeline(customerId!),
    enabled: Boolean(customerId),
  });

  // Los hooks van antes de cualquier `return`: si se llaman después del
  // "Cargando…", React ve menos hooks en el primer render que en el segundo
  // y la página revienta («Rendered more hooks than during the previous render»).
  const [editing, setEditing] = useState(false);
  const [pestana, setPestana] = useState<Pestana>("resumen");
  // Editar es de `customers.update` (Vendedor, Administración, Administrador);
  // técnico, Contabilidad y Gerencia veían el botón y recibían un 403 (17 oct).
  const { hasPermission } = useAuth();
  const canEdit = hasPermission("customers.update");
  // D-014: borrar es de `customers.delete` (Administrador).
  const canDelete = hasPermission("customers.delete");
  const navigate = useNavigate();
  const [errorBorrar, setErrorBorrar] = useState<string | null>(null);
  const borrar = useMutation({
    mutationFn: () => deleteCustomer(customerId!),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["customers"] }); navigate("/customers"); },
    onError: (err) => setErrorBorrar(apiErrorMessage(err)),
    meta: { successMessage: t("detail.deleted") },
  });
  // Hasta 4 correos y 3 teléfonos (pedido del cliente, 17 dic 2026): el principal y los adicionales.
  const [form, setForm] = useState({ legal_name: "", main_phone: "", email: "", billing_address: "", notes: "",
    extra_emails: ["", "", ""], extra_phones: ["", ""],
    preferred_language: "en" as "en" | "es" });
  // La autorización de tratamiento de datos se pide al cambiar los datos
  // personales (el servidor aplica el mismo criterio: `PERSONAL_FIELDS`).
  const [autoriza, setAutoriza] = useState(false);
  const aviso = useConsentNotice();
  const updateMutation = useMutation({
    mutationFn: () => updateCustomer(customerId!, {
      ...form, extra_emails: sinVacios(form.extra_emails), extra_phones: sinVacios(form.extra_phones),
      data_consent_accepted: autoriza,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["customer-timeline", customerId] });
      setEditing(false);
      setAutoriza(false);
    },
  });

  if (isLoading || !data) return <div className="customer-detail-page"><SkeletonRows rows={6} label={t("detail.loading")} /></div>;

  const { customer, cases, activities } = data;
  const PERSONALES = ["legal_name", "main_phone", "email", "billing_address"] as const;
  const cambianPersonales = PERSONALES.some((k) => (form[k] ?? "") !== (customer[k] ?? ""))
    || sinVacios(form.extra_emails).join("|") !== (customer.extra_emails ?? []).join("|")
    || sinVacios(form.extra_phones).join("|") !== (customer.extra_phones ?? []).join("|");
  const alternarEdicion = () => {
    if (!editing) {
      setForm({ legal_name: customer.legal_name, main_phone: customer.main_phone ?? "", email: customer.email ?? "",
        billing_address: customer.billing_address ?? "", notes: customer.notes ?? "",
        extra_emails: rellenar(customer.extra_emails, 3), extra_phones: rellenar(customer.extra_phones, 2),
        preferred_language: customer.preferred_language ?? "en" });
      setAutoriza(false);
    }
    setEditing(!editing);
  };

  const pestanas: { id: Pestana; label: string; count?: number }[] = [
    { id: "resumen", label: t("detail.tabSummary") },
    { id: "expedientes", label: t("detail.tabProjects"), count: cases.length },
    { id: "contactos", label: t("detail.tabContacts"), count: customer.contacts.length },
  ];

  return (
    <div className="customer-detail-page">
      <header className="ui-profile">
        <Avatar name={customer.legal_name} size="lg" />
        <div className="ui-profile-text">
          <p className="eyebrow">{t("detail.eyebrow")}</p>
          <h1>{customer.legal_name}</h1>
          <div className="ui-profile-meta">
            <StatusBadge tone={customer.status === "active" ? "ok" : "neutral"}>{customer.status === "active" ? t("status.active") : t("status.inactive")}</StatusBadge>
            <span>{tipo(customer.customer_type)}</span>
            {customer.source === "companycam" && customer.has_consent === false && (
              <StatusBadge tone="warn">{t("detail.importedNoConsent")}</StatusBadge>
            )}
          </div>
        </div>
        {canEdit && <button className="primary-button ui-profile-action" onClick={alternarEdicion}>{editing ? t("detail.cancel") : t("detail.edit")}</button>}
        {canDelete && (
          <button type="button" className="secondary-button ui-profile-action" disabled={borrar.isPending}
            onClick={async () => {
              setErrorBorrar(null);
              const ok = await confirmAction({
                title: t("detail.deleteTitle", { name: customer.legal_name }),
                message: t("detail.deleteMessage"),
                confirmLabel: t("detail.deleteConfirm"), cancelLabel: t("detail.deleteCancel"),
              });
              if (ok) borrar.mutate();
            }}>{t("detail.delete")}</button>
        )}
      </header>
      {errorBorrar && <p className="form-error" role="alert">{errorBorrar}</p>}
      {canEdit && editing && (
        <form className="edit-card" onSubmit={(e) => { e.preventDefault(); if (cambianPersonales && !autoriza) return; updateMutation.mutate(); }}>
          <div className="edit-grid">
            <label>{t("detail.fullName")}<input value={form.legal_name} onChange={(e) => setForm({ ...form, legal_name: e.target.value })} required /></label>
            <label>{t("detail.phone")}<input value={form.main_phone} onChange={(e) => setForm({ ...form, main_phone: e.target.value })} /></label>
            <label>{t("detail.email")}<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            {form.extra_phones.map((v, i) => (
              <label key={`p${i}`}>{t("detail.phoneN", { n: i + 2 })}<input type="tel" inputMode="tel" maxLength={32} value={v}
                onChange={(e) => setForm({ ...form, extra_phones: form.extra_phones.map((x, n) => (n === i ? e.target.value : x)) })} /></label>
            ))}
            {form.extra_emails.map((v, i) => (
              <label key={`e${i}`}>{t("detail.emailN", { n: i + 2 })}<input type="email" maxLength={255} value={v}
                onChange={(e) => setForm({ ...form, extra_emails: form.extra_emails.map((x, n) => (n === i ? e.target.value : x)) })} /></label>
            ))}
            <label>{t("detail.billingAddress")}<input value={form.billing_address} onChange={(e) => setForm({ ...form, billing_address: e.target.value })} /></label>
            <label>{t("detail.language")}<select value={form.preferred_language} onChange={(e) => setForm({ ...form, preferred_language: e.target.value as "en" | "es" })}><option value="en">{t("detail.langEn")}</option><option value="es">{t("detail.langEs")}</option></select></label>
            <label className="wide-field">{t("detail.notes")}<textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
          </div>
          {cambianPersonales && <div className="ui-consent-block">{aviso.data && <DataConsentNotice notice={aviso.data} />}{aviso.data && <ConsentCheckbox notice={aviso.data} checked={autoriza} onChange={setAutoriza} />}</div>}
          <button className="primary-button" disabled={updateMutation.isPending || (cambianPersonales && !autoriza)}>{updateMutation.isPending ? t("detail.saving") : t("detail.save")}</button>
          {cambianPersonales && !autoriza && <p className="form-help">{t("detail.consentHint")}</p>}
          {updateMutation.isError && <p className="form-error">{t("detail.saveFailed")}</p>}
        </form>
      )}

      <div className="ui-tabs" role="tablist" aria-label={t("detail.sections")}>
        {pestanas.map((p) => (
          <button key={p.id} type="button" role="tab" id={`tab-${p.id}`} aria-controls={`panel-${p.id}`}
            aria-selected={pestana === p.id} className={pestana === p.id ? "ui-tab is-active" : "ui-tab"} onClick={() => setPestana(p.id)}>
            {p.label}{p.count !== undefined && <span className="ui-tab-count">{p.count}</span>}
          </button>
        ))}
      </div>

      {pestana === "resumen" && (
        <div className="ui-profile-grid" role="tabpanel" id="panel-resumen" aria-labelledby="tab-resumen">
          <section className="panel ui-info-card" aria-label={t("detail.contactData")}>
            <Dato icon="phone" label={t("detail.phone")}>{customer.main_phone}</Dato>
            <Dato icon="mail" label={t("detail.email")}>{customer.email}</Dato>
            {(customer.extra_phones ?? []).map((v, i) => <Dato key={`p${i}`} icon="phone" label={t("detail.phoneN", { n: i + 2 })}>{v}</Dato>)}
            {(customer.extra_emails ?? []).map((v, i) => <Dato key={`e${i}`} icon="mail" label={t("detail.emailN", { n: i + 2 })}>{v}</Dato>)}
            <Dato icon="pin" label={t("detail.billingAddress")}>{customer.billing_address}</Dato>
            <Dato icon="mail" label={t("detail.language")}>{customer.preferred_language === "es" ? t("detail.langEs") : t("detail.langEn")}</Dato>
            {customer.notes && <Dato icon="note" label={t("detail.notes")}>{customer.notes}</Dato>}
          </section>
          <section className="panel">
            <h2 className="ui-card-title">{t("detail.activities")}</h2>
            {activities.length === 0 ? (
              <EmptyState title={t("detail.noActivities")} description={t("detail.noActivitiesHint")} />
            ) : (
              <ul className="ui-timeline">
                {activities.map((a) => (
                  <li key={a.id}>
                    <span className="ui-timeline-dot" aria-hidden="true" />
                    <div>
                      <strong>{a.subject}</strong>
                      <small>{actividad(a.type)} · {formatDate(a.created_at)}</small>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {pestana === "expedientes" && (
        <section role="tabpanel" id="panel-expedientes" aria-labelledby="tab-expedientes">
          {cases.length === 0 ? (
            <div className="panel"><EmptyState title={t("detail.noProjects")} description={t("detail.noProjectsHint")} /></div>
          ) : (
            <DataTable rows={cases} isLoading={false} getRowKey={(c) => c.id}
              columns={[
                { key: "expediente", header: t("detail.colProject"), render: (c) => c.case_number },
                { key: "etapa", header: t("detail.colStage"), render: (c) => <StatusBadge tone="info">{c.stage_label}</StatusBadge> },
                { key: "direccion", header: t("detail.colAddress"), render: (c) => [c.address_street, c.address_unit].filter(Boolean).join(", ") },
                { key: "abierto", header: t("detail.colOpened"), render: (c) => formatDate(c.created_at) },
              ]} />
          )}
        </section>
      )}

      {pestana === "contactos" && (
        <section role="tabpanel" id="panel-contactos" aria-labelledby="tab-contactos">
          {customer.contacts.length === 0 ? (
            <div className="panel"><EmptyState title={t("detail.noContacts")} description={t("detail.noContactsHint")} /></div>
          ) : (
            <ul className="ui-contact-list">
              {customer.contacts.map((c) => (
                <li key={c.id} className="panel">
                  <Avatar name={c.full_name} />
                  <div>
                    <strong>{c.full_name}</strong>{c.is_primary && <StatusBadge tone="info">{t("detail.primary")}</StatusBadge>}
                    <small>{[c.role_title, c.phone, c.email].filter(Boolean).join(" · ") || t("detail.noContact")}</small>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

/** Un dato de la ficha con su ícono; «—» si está vacío. */
function Dato({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  return (
    <div className="ui-info-row">
      <span className="ui-info-icon"><Icon name={icon} /></span>
      <div>
        <small>{label}</small>
        <span>{children || "—"}</span>
      </div>
    </div>
  );
}
