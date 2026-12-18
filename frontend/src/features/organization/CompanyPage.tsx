import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { confirmAction } from "@/components/ui/ConfirmDialog";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import {
  deleteCompanyLogo,
  fetchCompanyLogoUrl,
  getOrganizationSettings,
  organizationKeys,
  updateCompanyData,
  uploadCompanyLogo,
  type CompanyDataUpdate,
  type OrganizationSettings,
} from "./api";

/**
 * «Datos de la empresa» (pedido del cliente, 17 dic 2026: el acta decía
 * «Demo Organization»). Nombre, dirección, teléfono, correo, licencia y logo
 * que salen en el acta de instalación y en la factura. Solo con
 * `organization.manage`.
 */
export function CompanyPage() {
  const { t } = useTranslation("common");
  const { data, isLoading, error } = useQuery({ queryKey: organizationKeys.settings, queryFn: getOrganizationSettings });

  if (isLoading) return <p className="acta-empty">{t("company.loading")}</p>;
  if (error || !data) return <p className="form-error" role="alert">{apiErrorMessage(error, t("company.loadError"))}</p>;
  return (
    <div className="billing-page company-page">
      <header className="billing-head">
        <div>
          <h1>{t("company.title")}</h1>
          <p>{t("company.lead")}</p>
        </div>
      </header>
      <LogoCard settings={data} />
      <CompanyForm settings={data} />
    </div>
  );
}

function CompanyForm({ settings }: { settings: OrganizationSettings }) {
  const { t } = useTranslation("common");
  const qc = useQueryClient();
  const inicial = (): Required<CompanyDataUpdate> => ({
    name: settings.name,
    primary_address: settings.primary_address ?? "",
    contact_phone: settings.contact_phone ?? "",
    contact_email: settings.contact_email ?? "",
    license_number: settings.license_number ?? "",
  });
  const [form, setForm] = useState(inicial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setForm(inicial()), [settings]); // eslint-disable-line react-hooks/exhaustive-deps

  const guardar = useMutation({
    mutationFn: () => updateCompanyData(form),
    onSuccess: (nuevo) => { setError(null); qc.setQueryData(organizationKeys.settings, nuevo); },
    onError: (err) => setError(apiErrorMessage(err)),
    meta: { successMessage: t("company.saved") },
  });

  const campo = (key: keyof CompanyDataUpdate, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="field">
      <label htmlFor={`company-${key}`}>{label}</label>
      <input id={`company-${key}`} value={form[key] ?? ""} {...extra}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </div>
  );

  return (
    <form className="billing-card company-form" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <h2>{t("company.dataTitle")}</h2>
      <p className="acta-lead">{t("company.dataLead")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="company-grid">
        {campo("name", t("company.name"), { required: true, maxLength: 255 })}
        {campo("license_number", t("company.license"), { maxLength: 64 })}
        {campo("primary_address", t("company.address"), { maxLength: 500 })}
        {campo("contact_phone", t("company.phone"), { maxLength: 64, inputMode: "tel" })}
        {campo("contact_email", t("company.email"), { maxLength: 255, type: "email" })}
      </div>
      <button type="submit" className="acta-btn is-primary" disabled={guardar.isPending || !form.name.trim()}>
        {guardar.isPending ? t("company.saving") : t("company.save")}
      </button>
    </form>
  );
}

function LogoCard({ settings }: { settings: OrganizationSettings }) {
  const { t } = useTranslation("common");
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const logo = useQuery({
    queryKey: [...organizationKeys.logo, settings.has_logo, settings.id],
    queryFn: fetchCompanyLogoUrl,
    enabled: settings.has_logo,
    staleTime: Infinity,
  });
  useEffect(() => () => { if (logo.data) URL.revokeObjectURL(logo.data); }, [logo.data]);

  const listo = (nuevo: OrganizationSettings) => {
    setError(null);
    qc.setQueryData(organizationKeys.settings, nuevo);
    return qc.invalidateQueries({ queryKey: organizationKeys.logo });
  };
  const subir = useMutation({
    mutationFn: uploadCompanyLogo, onSuccess: listo, onError: (err) => setError(apiErrorMessage(err)),
    meta: { successMessage: t("company.logoSaved") },
  });
  const quitar = useMutation({
    mutationFn: deleteCompanyLogo, onSuccess: listo, onError: (err) => setError(apiErrorMessage(err)),
    meta: { successMessage: t("company.logoRemoved") },
  });

  return (
    <section className="billing-card company-logo">
      <h2>{t("company.logoTitle")}</h2>
      <p className="acta-lead">{t("company.logoLead")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="company-logo-row">
        <div className="company-logo-box">
          {settings.has_logo && logo.data
            ? <img src={logo.data} alt={t("company.logoAlt", { name: settings.name })} />
            : <span>{t("company.noLogo")}</span>}
        </div>
        <div className="company-logo-actions">
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/heic,image/heif" hidden
            aria-label={t("company.logoPick")}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) subir.mutate(f); }} />
          <button type="button" className="acta-btn is-primary" disabled={subir.isPending}
            onClick={() => input.current?.click()}>
            {subir.isPending ? t("company.logoUploading") : settings.has_logo ? t("company.logoChange") : t("company.logoUpload")}
          </button>
          {settings.has_logo && (
            <button type="button" className="acta-btn is-line" disabled={quitar.isPending}
              onClick={async () => {
                if (await confirmAction({ title: t("company.logoRemove"), message: t("company.logoRemoveConfirm"),
                  confirmLabel: t("company.logoRemove"), danger: true })) quitar.mutate();
              }}>
              {t("company.logoRemove")}
            </button>
          )}
          <small className="field-hint">{t("company.logoHint")}</small>
        </div>
      </div>
    </section>
  );
}
