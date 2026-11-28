import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { apiClient } from "@/lib/apiClient";
import { PasswordInput } from "@/components/PasswordInput";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";

export function ResetPasswordPage() {
  const { t } = useTranslation(["auth", "common"]);
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < 12) {
      setError(t("reset.tooShort"));
      return;
    }
    if (password !== confirmPassword) {
      setError(t("reset.mismatch"));
      return;
    }
    setIsSubmitting(true);
    try {
      await apiClient.post("/auth/password-reset/confirm", { token, new_password: password });
      setSuccess(true);
    } catch {
      setError(t("reset.invalidLink"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={handleSubmit}>
        <div className="auth-lang"><LanguageSwitcher /></div>
        <h1>{t("reset.title")}</h1>
        {success ? (
          <p>
            {t("reset.changed")} <a href="/login">{t("reset.signIn")}</a>
          </p>
        ) : (
          <>
            <label>
              {t("reset.newPassword")}
              <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} required minLength={12} />
            </label>
            <label>
              {t("reset.confirm")}
              <PasswordInput value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required minLength={12} />
            </label>
            {error && <p className="form-error">{error}</p>}
            <button type="submit" disabled={isSubmitting || !token}>
              {isSubmitting ? t("common:status.saving") : t("reset.save")}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
