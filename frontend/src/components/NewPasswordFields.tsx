import { useTranslation } from "react-i18next";

import { PasswordInput } from "@/components/PasswordInput";
import { PASSWORD_MIN_LENGTH, PASSWORD_RULES, isStrongPassword } from "@/lib/passwordPolicy";

/** Lista para habilitar el botón: cumple la política y las dos coinciden. */
export function newPasswordReady(password: string, confirm: string): boolean {
  return isStrongPassword(password) && password === confirm;
}

/**
 * Contraseña nueva escrita dos veces, con el ojo en cada campo, las reglas que
 * se van marcando mientras se escribe y el aviso de si coinciden (2 dic 2026).
 * Lo usan aceptar la invitación, restablecer la contraseña y la que pone
 * Administración a otra persona.
 */
export function NewPasswordFields({ password, confirm, onPassword, onConfirm, label, confirmLabel }: {
  password: string;
  confirm: string;
  onPassword: (v: string) => void;
  onConfirm: (v: string) => void;
  label?: string;
  confirmLabel?: string;
}) {
  const { t } = useTranslation();
  const coincide = confirm.length > 0 && password === confirm;
  return (
    <div className="new-password">
      <label>
        {label ?? t("password.new")}
        <PasswordInput value={password} onChange={(e) => onPassword(e.target.value)} required
          autoComplete="new-password" aria-describedby="password-rules" />
      </label>
      <ul className="password-rules" id="password-rules" aria-live="polite">
        {PASSWORD_RULES.map((r) => {
          const ok = r.test(password);
          return (
            <li key={r.key} className={ok ? "is-ok" : undefined}>
              <span aria-hidden="true">{ok ? "✓" : "○"}</span>
              {t(`password.rules.${r.key}`, { min: PASSWORD_MIN_LENGTH })}
              <span className="sr-only">{ok ? t("password.ruleOk") : t("password.ruleMissing")}</span>
            </li>
          );
        })}
      </ul>
      <label>
        {confirmLabel ?? t("password.confirm")}
        <PasswordInput value={confirm} onChange={(e) => onConfirm(e.target.value)} required
          autoComplete="new-password" />
      </label>
      {confirm.length > 0 && (
        <p className={`password-match ${coincide ? "is-ok" : "is-bad"}`} role="status">
          {coincide ? `✓ ${t("password.match")}` : t("password.noMatch")}
        </p>
      )}
    </div>
  );
}
