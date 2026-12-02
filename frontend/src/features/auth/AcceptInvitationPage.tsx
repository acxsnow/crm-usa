import { useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { apiClient } from "@/lib/apiClient";
import { NewPasswordFields, newPasswordReady } from "@/components/NewPasswordFields";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";

/** El servidor dice `weak_password` si la clave no cumple la política. */
function serverError(err: unknown): { code?: string; detail?: string } {
  return (err as { response?: { data?: { code?: string; detail?: string } } })?.response?.data ?? {};
}

export function AcceptInvitationPage() {
  const { t } = useTranslation(["auth", "common"]);
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!newPasswordReady(password, confirm)) {
      setError(password === confirm ? t("common:password.weak") : t("reset.mismatch"));
      return;
    }
    setIsSubmitting(true);
    try {
      await apiClient.post("/auth/invitations/accept", { token, password });
      // The accept endpoint doesn't return tokens directly (spec: activation, not auto-login),
      // so we redirect to login with the account now active. If tokens were returned we could
      // guardar la sesión y saltar directo al tablero.
      navigate("/login", { replace: true, state: { activated: true } });
    } catch (err) {
      const e = serverError(err);
      setError(e.code === "weak_password" && e.detail ? e.detail : t("accept.invalidLink"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={handleSubmit}>
        <div className="auth-lang"><LanguageSwitcher /></div>
        <h1>{t("accept.title")}</h1>
        <NewPasswordFields password={password} confirm={confirm} onPassword={setPassword} onConfirm={setConfirm}
          label={t("accept.choose")} />
        {error && <p className="form-error">{error}</p>}
        <button type="submit" disabled={isSubmitting || !token || !newPasswordReady(password, confirm)}>
          {isSubmitting ? t("accept.activating") : t("accept.activate")}
        </button>
      </form>
    </div>
  );
}
