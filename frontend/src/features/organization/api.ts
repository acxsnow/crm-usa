import { apiClient } from "@/lib/apiClient";

/** Datos de la empresa que salen en el acta, la factura y los correos (17 dic 2026). */
export interface OrganizationSettings {
  id: string;
  name: string;
  logo_url: string | null;
  primary_address: string | null;
  timezone: string;
  currency: string;
  contact_email: string | null;
  contact_phone: string | null;
  max_active_users: number;
  license_number: string | null;
  has_logo: boolean;
}

export type CompanyDataUpdate = Partial<Pick<OrganizationSettings,
  "name" | "primary_address" | "contact_email" | "contact_phone" | "license_number">>;

export const organizationKeys = {
  settings: ["organization-settings"] as const,
  logo: ["organization-logo"] as const,
};

export async function getOrganizationSettings(): Promise<OrganizationSettings> {
  return (await apiClient.get<OrganizationSettings>("/organization/settings")).data;
}

export async function updateCompanyData(data: CompanyDataUpdate): Promise<OrganizationSettings> {
  return (await apiClient.patch<OrganizationSettings>("/organization/settings", data)).data;
}

export async function uploadCompanyLogo(file: File): Promise<OrganizationSettings> {
  const formData = new FormData();
  // Sin reducir en el celular: pasaría a JPEG y perdería la transparencia del PNG.
  // El servidor lo deja en PNG de 800 px.
  formData.append("file", file);
  return (await apiClient.post<OrganizationSettings>("/organization/logo", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  })).data;
}

export async function deleteCompanyLogo(): Promise<OrganizationSettings> {
  return (await apiClient.delete<OrganizationSettings>("/organization/logo")).data;
}

/** El logo como URL local (blob) para mostrarlo; null si no hay. */
export async function fetchCompanyLogoUrl(): Promise<string | null> {
  try {
    const res = await apiClient.get("/organization/logo", { responseType: "blob" });
    return URL.createObjectURL(res.data);
  } catch {
    return null;
  }
}
