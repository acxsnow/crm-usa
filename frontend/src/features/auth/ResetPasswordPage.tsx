import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { apiClient } from "@/lib/apiClient";
import { NewPasswordFields, newPasswordReady } from "@/components/NewPasswordFields";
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
    if (!newPasswordReady(password, confirmPassword)) {
      setError(password === confirmPassword ? t("common:password.weak") : t("reset.mismatch"));
      return;
    }
    setIsSubmitting(true);
    try {
      await apiClient.post("/auth/password-reset/confirm", { token, new_password: password });
      setSuccess(true);
    } catch (err) {
      const data = (err as { response?: { data?: { code?: string; detail?: string } } })?.response?.data;
      setError(data?.code === "weak_password" && data.detail ? data.detail : t("reset.invalidLink"));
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
            <NewPasswordFields password={password} confirm={confirmPassword}
              onPassword={setPassword} onConfirm={setConfirmPassword}
              label={t("reset.newPassword")} confirmLabel={t("reset.confirm")} />
            {error && <p className="form-error">{error}</p>}
            <button type="submit" disabled={isSubmitting || !token || !newPasswordReady(password, confirmPassword)}>
              {isSubmitting ? t("common:status.saving") : t("reset.save")}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
