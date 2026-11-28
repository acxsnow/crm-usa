import { useTranslation } from "react-i18next";
import { useAuth } from "@/features/auth/AuthContext";
import { apiClient } from "@/lib/apiClient";
import { applyLanguage, isLanguage, type Language } from "@/i18n";
import { toast } from "@/lib/toast";

/**
 * Selector English / Español. Con sesión guarda la preferencia en la cuenta
 * (`PATCH /auth/me`) para que valga en celular y computador; sin sesión (login
 * y páginas públicas) queda en el navegador.
 */
export function LanguageSwitcher({ className = "" }: { className?: string }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const active: Language = isLanguage(i18n.language) ? i18n.language : "en";

  async function choose(lang: Language) {
    if (lang === active) return;
    applyLanguage(lang);
    if (!user) return;
    try {
      await apiClient.patch("/auth/me", { language: lang });
    } catch {
      toast(t("language.saveFailed"));
    }
  }

  return (
    <div className={`language-switcher ${className}`.trim()} role="group" aria-label={t("language.label")}>
      {(["en", "es"] as const).map((lang) => (
        <button key={lang} type="button" lang={lang} aria-pressed={active === lang}
          className={active === lang ? "is-active" : undefined} onClick={() => void choose(lang)}>
          {lang === "en" ? t("language.english") : t("language.spanish")}
        </button>
      ))}
    </div>
  );
}
