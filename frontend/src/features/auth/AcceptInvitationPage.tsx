import { useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { apiClient } from "@/lib/apiClient";
import { PasswordInput } from "@/components/PasswordInput";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";

export function AcceptInvitationPage() {
  const { t } = useTranslation("auth");
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < 12) {
      setError(t("reset.tooShort"));
      return;
    }
    setIsSubmitting(true);
    try {
      await apiClient.post("/auth/invitations/accept", { token, password });
      // The accept endpoint doesn't return tokens directly (spec: activation, not auto-login),
      // so we redirect to login with the account now active. If tokens were returned we could
      // guardar la sesión y saltar directo al tablero.
      navigate("/login", { replace: true, state: { activated: true } });
    } catch {
      setError(t("accept.invalidLink"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={handleSubmit}>
        <div className="auth-lang"><LanguageSwitcher /></div>
        <h1>{t("accept.title")}</h1>
        <label>
          {t("accept.choose")}
          <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} required minLength={12} />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button type="submit" disabled={isSubmitting || !token}>
          {isSubmitting ? t("accept.activating") : t("accept.activate")}
        </button>
      </form>
    </div>
  );
}
