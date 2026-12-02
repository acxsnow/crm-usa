import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { setUserPassword } from "../api";
import type { OrgUser } from "@/types/users";

const MIN_LENGTH = 12;

/**
 * Contraseña nueva para otra persona, sin enlace (permiso
 * `users.set_password`, 1 dic 2026). La persona queda fuera de todas sus
 * sesiones y entra con la contraseña nueva.
 */
export function UserPasswordPanel({ user, onClose }: { user: OrgUser; onClose: () => void }) {
  const { t } = useTranslation("users");
  const [clave, setClave] = useState("");
  const [repetida, setRepetida] = useState("");
  const [ver, setVer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);

  const mutation = useMutation({
    mutationFn: () => setUserPassword(user.id, clave),
    onSuccess: () => { setError(null); setListo(true); setClave(""); setRepetida(""); },
    onError: (err: unknown) => {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      setError(typeof detail === "string" ? detail : t("password.failed"));
    },
  });

  function guardar(e: FormEvent) {
    e.preventDefault();
    setListo(false);
    if (clave.length < MIN_LENGTH) return setError(t("password.tooShort", { min: MIN_LENGTH }));
    if (clave !== repetida) return setError(t("password.mismatch"));
    setError(null);
    mutation.mutate();
  }

  return (
    <form className="invite-link-box user-password-panel" onSubmit={guardar} aria-label={t("password.title", { name: user.full_name })}>
      <p>
        <strong>{t("password.title", { name: user.full_name })}</strong> {t("password.help")}
      </p>
      <div className="invite-link-row">
        <input type={ver ? "text" : "password"} autoComplete="new-password" aria-label={t("password.new")}
          placeholder={t("password.new")} value={clave} onChange={(e) => setClave(e.target.value)} />
        <input type={ver ? "text" : "password"} autoComplete="new-password" aria-label={t("password.repeat")}
          placeholder={t("password.repeat")} value={repetida} onChange={(e) => setRepetida(e.target.value)} />
      </div>
      <label className="user-password-show">
        <input type="checkbox" checked={ver} onChange={(e) => setVer(e.target.checked)} /> {t("password.show")}
      </label>
      {error && <p className="warning-banner">{error}</p>}
      {listo && <p className="form-success" role="status">{t("password.saved", { name: user.full_name })}</p>}
      <div className="invite-link-row">
        <button type="submit" className="acta-btn is-primary" disabled={mutation.isPending}>
          {mutation.isPending ? t("password.saving") : t("password.save")}
        </button>
        <button type="button" className="link-button" onClick={onClose}>{t("page.close")}</button>
      </div>
    </form>
  );
}
