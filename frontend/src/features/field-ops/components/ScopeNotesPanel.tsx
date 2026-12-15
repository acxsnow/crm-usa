import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";

import { apiErrorMessage, setFieldNotes, useRefreshProject } from "@/features/field-ops/module5Api";
import type { Project } from "@/types/fieldOps";

/**
 * Alcance del trabajo (texto libre que se ve en el acta) y notas internas para
 * el técnico (privadas: NUNCA salen en el acta/PDF ni las ve el cliente). Las
 * editan el técnico y Administración.
 */
export function ScopeNotesPanel({ project, canEdit }: { project: Project; canEdit: boolean }) {
  const { t } = useTranslation("fieldOps");
  const refresh = useRefreshProject(project.id);
  const [scope, setScope] = useState(project.scope_of_work ?? "");
  const [notes, setNotes] = useState(project.technician_notes ?? "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setScope(project.scope_of_work ?? "");
    setNotes(project.technician_notes ?? "");
  }, [project.scope_of_work, project.technician_notes]);

  const save = useMutation({
    mutationFn: () => setFieldNotes(project.id, { scope_of_work: scope, technician_notes: notes }),
    onSuccess: () => { setError(null); return refresh(); },
    onError: (err) => setError(apiErrorMessage(err)),
    meta: { successMessage: t("scope.saved") },
  });

  if (!canEdit) {
    return (
      <div className="acta-body">
        <h4 className="acta-section-title">{t("scope.title")}</h4>
        <p className="acta-lead">{project.scope_of_work || t("scope.empty")}</p>
        {project.technician_notes && (
          <>
            <h4 className="acta-section-title">{t("scope.notesTitle")}</h4>
            <p className="acta-lead">{project.technician_notes}</p>
          </>
        )}
      </div>
    );
  }

  return (
    <form className="acta-body" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="field">
        <label htmlFor="project-scope">{t("scope.title")}</label>
        <textarea id="project-scope" rows={3} value={scope} placeholder={t("scope.placeholder")}
          onChange={(e) => setScope(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="project-tech-notes">{t("scope.notesTitle")}</label>
        <textarea id="project-tech-notes" rows={3} value={notes} placeholder={t("scope.notesPlaceholder")}
          onChange={(e) => setNotes(e.target.value)} />
        <small className="field-hint">{t("scope.notesHint")}</small>
      </div>
      <button type="submit" className="acta-btn is-primary" disabled={save.isPending}>
        {save.isPending ? t("scope.saving") : t("scope.save")}
      </button>
    </form>
  );
}
