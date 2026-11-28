import { useState, type FormEvent } from "react";
import axios from "axios";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import i18n from "@/i18n";
import { useAuth } from "./AuthContext";
import { PasswordInput } from "@/components/PasswordInput";
import { Icon } from "@/components/ui/Icon";

/** D-005: el bloqueo por intentos y la falta de conexión no son una clave
 * errada; si se dicen igual, quien está bloqueado sigue probando claves. */
function loginErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    if (!err.response) return i18n.t("errors.network");
    if (err.response.status === 429) {
      const detail = (err.response.data as { detail?: unknown } | undefined)?.detail;
      return typeof detail === "string" ? detail : i18n.t("auth:login.tooMany");
    }
  }
  return i18n.t("auth:login.invalid");
}

export function LoginPage() {
  const { t } = useTranslation("auth");
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const redirectTo = (location.state as { from?: string } | null)?.from ?? "/";

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await login(email, password);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(loginErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={handleSubmit}>
        <div className="auth-lang"><LanguageSwitcher /></div>
        <div className="auth-brand"><span className="auth-logo" aria-hidden="true">P</span><span className="auth-brand-name">PAP CRM</span></div>
        <h1>{t("login.title")}</h1>
        <label>
          {t("login.email")}
          <span className="auth-input"><Icon name="mail" /><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></span>
        </label>
        <label>
          {t("login.password")}
          <span className="auth-input"><Icon name="lock" /><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} required /></span>
        </label>
        {error && <p className="form-error">{error}</p>}
        <button type="submit" disabled={isSubmitting}>
          {isSubmitting ? t("login.submitting") : t("login.submit")}
        </button>
        <a className="auth-link" href="/forgot-password">
          {t("login.forgot")}
        </a>
      </form>
    </div>
  );
}
