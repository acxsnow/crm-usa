import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { apiClient } from "@/lib/apiClient";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { useAuth } from "./AuthContext";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";

/**
 * «Mi perfil»: cada persona corrige su propio nombre (D-014: `profile.manage`
 * existía y no hacía nada). El correo y el rol los cambia el Administrador en
 * Equipo; la clave, con «¿Olvidaste tu contraseña?».
 */
export function ProfilePage() {
  const { t } = useTranslation(["auth", "common"]);
  const { user, hasPermission, refreshCurrentUser } = useAuth();
  const [nombre, setNombre] = useState(user?.full_name ?? "");
  const [error, setError] = useState<string | null>(null);
  const puedeEditar = hasPermission("profile.manage");
  const guardar = useMutation({
    mutationFn: async () => { await apiClient.patch("/auth/me", { full_name: nombre.trim() }); },
    onSuccess: async () => { setError(null); await refreshCurrentUser(); },
    onError: (err) => setError(apiErrorMessage(err)),
    meta: { successMessage: t("profile.saved") },
  });

  function enviar(event: FormEvent) {
    event.preventDefault();
    if (nombre.trim()) guardar.mutate();
  }

  return (
    <div className="billing-page notices-page">
      <header className="billing-head">
        <div>
          <h1>{t("profile.title")}</h1>
          <p>{t("profile.intro")}</p>
        </div>
      </header>
      <article className="acta">
        <form className="fin-form" onSubmit={enviar}>
          <label>
            {t("profile.fullName")}
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={255} required
              disabled={!puedeEditar} />
          </label>
          <p className="notices-hint">
            {t("profile.contact", { email: user?.email, roles: user?.role_names?.join(", ") || "—" })}
          </p>
          <label>
            {t("profile.language")}
            <LanguageSwitcher />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          {puedeEditar ? (
            <button type="submit" className="acta-btn is-primary"
              disabled={guardar.isPending || !nombre.trim() || nombre.trim() === user?.full_name}>
              {guardar.isPending ? t("common:status.saving") : t("common:actions.save")}
            </button>
          ) : (
            <p className="notices-hint">{t("profile.noEdit")}</p>
          )}
        </form>
      </article>
    </div>
  );
}
