import { useState, type FormEvent } from "react";
import { apiClient } from "@/lib/apiClient";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";

export function ForgotPasswordPage() {
  const { t } = useTranslation("auth");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setIsSubmitting(true);
    try {
      const response = await apiClient.post("/auth/password-reset/request", { email });
      setMessage(response.data.message);
    } catch {
      setMessage(t("forgot.sent"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={handleSubmit}>
        <div className="auth-lang"><LanguageSwitcher /></div>
        <h1>{t("forgot.title")}</h1>
        {message ? (
          <p>{message}</p>
        ) : (
          <>
            <label>
              {t("forgot.email")}
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            </label>
            <button type="submit" disabled={isSubmitting}>
              {isSubmitting ? t("forgot.sending") : t("forgot.send")}
            </button>
          </>
        )}
        <a className="auth-link" href="/login">
          {t("forgot.backToLogin")}
        </a>
      </form>
    </div>
  );
}
