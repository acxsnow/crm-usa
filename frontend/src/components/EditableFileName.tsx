import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";

import { MAX_DISPLAY_NAME } from "@/lib/fileNames";

/**
 * Nombre de un adjunto que se puede cambiar en la app, como en CompanyCam
 * (pedido del cliente, 16 dic 2026): lápiz → campo → ✓ / ✗. Enter guarda,
 * Escape cancela; vacío vuelve al nombre original. Sirve para cualquier
 * adjunto: quien lo usa pasa cómo se guarda (`onSave`).
 */
export function EditableFileName({ name, current, canEdit, onSave, onSaved, className }: {
  /** Lo que se muestra. */
  name: string;
  /** El nombre puesto hoy (vacío si no tiene), para empezar a editar desde ahí. */
  current?: string | null;
  canEdit: boolean;
  onSave: (value: string | null) => Promise<unknown>;
  onSaved?: () => void;
  className?: string;
}) {
  const { t } = useTranslation("common");
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState("");
  const [error, setError] = useState<string | null>(null);
  const guardar = useMutation({
    mutationFn: (v: string | null) => onSave(v),
    meta: { successMessage: t("file.renamed") },
    onSuccess: () => { setEditando(false); setError(null); onSaved?.(); },
    onError: (e) => {
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      setError(typeof detail === "string" ? detail : t("errors.saveFailed"));
    },
  });

  if (!editando) {
    return (
      <div className={`file-name ${className ?? ""}`}>
        <strong className="file-name-text" title={name}>{name}</strong>
        {canEdit && (
          <button type="button" className="file-name-edit" aria-label={t("file.renameAria", { name })}
            title={t("file.rename")}
            onClick={(e) => { e.stopPropagation(); setValor(current ?? name); setError(null); setEditando(true); }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          </button>
        )}
      </div>
    );
  }
  const enviar = () => guardar.mutate(valor.trim() ? valor.trim() : null);
  return (
    <form className={`file-name is-editing ${className ?? ""}`}
      onClick={(e) => e.stopPropagation()}
      onSubmit={(e) => { e.preventDefault(); enviar(); }}>
      <input value={valor} maxLength={MAX_DISPLAY_NAME} autoFocus aria-label={t("file.newName")}
        disabled={guardar.isPending} onChange={(e) => setValor(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setEditando(false); } }} />
      <button type="submit" className="file-name-ok" aria-label={t("actions.save")} disabled={guardar.isPending}>✓</button>
      <button type="button" className="file-name-cancel" aria-label={t("actions.cancel")}
        disabled={guardar.isPending} onClick={() => setEditando(false)}>✕</button>
      <small className={error ? "file-name-hint is-error" : "file-name-hint"} role={error ? "alert" : undefined}>
        {error ?? t("file.renameHint")}
      </small>
    </form>
  );
}
