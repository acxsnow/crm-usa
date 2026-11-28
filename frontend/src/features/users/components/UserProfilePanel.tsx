import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { getUserProfile } from "../api";
import type { OrgUser } from "@/types/users";
import { formatDate } from "@/lib/format";

const ESTADOS = ["active", "invited", "inactive", "locked"] as const;
const ESTADOS_USA: Record<string, string> = { AZ: "Arizona", CA: "California", NV: "Nevada" };

/** «Nov 8, 2026»: con el mes en letras no se confunde día y mes. */
function fecha(iso: string | null): string {
  return iso ? formatDate(iso) : "—";
}

/**
 * Ficha de solo lectura de una persona del equipo: quién es, cuándo entró y,
 * si vende, en qué programas y zonas. Nada se edita aquí; para eso está
 * «Editar». Antes, para saber las zonas de un vendedor había que revisar los
 * programas uno por uno.
 */
export function UserProfilePanel({ user, onClose }: { user: OrgUser; onClose: () => void }) {
  const { t } = useTranslation("users");
  const { data: ficha, isLoading } = useQuery({ queryKey: ["user-profile", user.id], queryFn: () => getUserProfile(user.id) });
  const estado = (s: string) => ((ESTADOS as readonly string[]).includes(s) ? t(`status.${s as (typeof ESTADOS)[number]}`) : s);

  return (
    <div className="user-edit-panel">
      <div className="user-edit-header">
        <h2>{user.full_name}</h2>
        <button className="ghost-button" onClick={onClose}>
          {t("profile.close")}
        </button>
      </div>
      <p className="user-edit-email">{user.email}</p>

      {isLoading || !ficha ? (
        <p className="page-subtitle">{t("profile.loading")}</p>
      ) : (
        <>
          <dl className="user-profile-data">
            <div><dt>{t("profile.profile")}</dt><dd>{ficha.role_names.join(", ") || "—"}</dd></div>
            <div><dt>{t("profile.status")}</dt><dd>{estado(ficha.status)}</dd></div>
            {ficha.has_invitation ? (
              <>
                <div><dt>{t("profile.invitedOn")}</dt><dd>{fecha(ficha.invited_at)}{ficha.invited_by ? t("profile.by", { name: ficha.invited_by }) : ""}</dd></div>
                <div><dt>{t("profile.joined")}</dt><dd>{ficha.joined_at ? fecha(ficha.joined_at) : t("profile.notAccepted")}</dd></div>
              </>
            ) : (
              <div><dt>{t("profile.joined")}</dt><dd>{fecha(ficha.invited_at)}{t("profile.createdNoInvite")}</dd></div>
            )}
            <div><dt>{t("profile.lastLogin")}</dt><dd>{fecha(ficha.last_login_at)}</dd></div>
          </dl>

          {ficha.zones !== null && ficha.roles.includes("salesperson") && (
            <section className="user-profile-zones">
              <h3>{t("profile.zonesTitle")}</h3>
              {ficha.zones.length === 0 ? (
                <p className="page-subtitle">{t("profile.noZones")}</p>
              ) : (
                <ul>
                  {ficha.zones.map((z) => (
                    <li key={`${z.program_code}-${z.zone_name}`}>
                      <strong>{z.program_name}</strong> · {z.zone_name}
                      {z.city || z.state ? ` (${[z.city, z.state ? ESTADOS_USA[z.state] ?? z.state : null].filter(Boolean).join(", ")})` : ""}
                      {!z.active && <span className="status-pill status-inactive">{t("profile.zoneInactive")}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
