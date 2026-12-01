import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { getProjectChecklist, listProjectEvidence } from "@/features/field-ops/api";
import { EvidenceCard, EvidenceViewer } from "@/features/field-ops/components/ProjectEvidencePanel";
import { useFieldCatalogs } from "@/features/field-ops/module5Api";
import { listDayLogsPage } from "@/features/warehouse/api";
import { useAuth } from "@/features/auth/AuthContext";
import { formatDate } from "@/lib/format";
import type { Evidence } from "@/types/fieldOps";

/**
 * Todo lo que dejó el técnico en la obra, junto, para que Administración lo
 * revise antes de confirmar el acta (cliente, 1 dic 2026): cada archivo
 * agrupado por categoría y cada observación (de las líneas del checklist,
 * los «No aplica», lo confirmado sin foto y las jornadas del diario).
 */
export function TechnicianRecord({ projectId, conditions = [] }: { projectId: string; conditions?: string[] }) {
  const { t } = useTranslation("fieldOps");
  const { hasPermission } = useAuth();
  const { data: catalogs } = useFieldCatalogs();
  const [viendo, setViendo] = useState<Evidence | null>(null);
  const { data: evidencias = [] } = useQuery({
    queryKey: ["project-evidence", projectId, "all"], queryFn: () => listProjectEvidence(projectId),
  });
  const { data: checklist = [] } = useQuery({
    queryKey: ["project-checklist", projectId], queryFn: () => getProjectChecklist(projectId),
  });
  const veDiario = hasPermission("warehouse.read") || hasPermission("daylogs.manage");
  const { data: jornadas } = useQuery({
    queryKey: ["warehouse-day-logs", projectId, "review"],
    queryFn: () => listDayLogsPage(projectId, 1, 100), enabled: veDiario,
  });

  const porCategoria = new Map<string, Evidence[]>();
  for (const ev of evidencias) porCategoria.set(ev.category, [...(porCategoria.get(ev.category) ?? []), ev]);
  const conFoto = new Set(evidencias.map((e) => e.checklist_item_id).filter(Boolean));

  const observaciones: { label: string; text: string }[] = [];
  for (const item of checklist) {
    // Lo que no aplica a esta casa (por condición) no se exige: no hace ruido.
    if (item.condition_code && !conditions.includes(item.condition_code) && !item.note) continue;
    if (item.note) observaciones.push({ label: item.label, text: item.note });
    if (item.not_applicable) observaciones.push({ label: item.label, text: t("checklist.naStamp", { reason: item.not_applicable_reason }) });
    if (item.is_complete && item.requires_evidence && !conFoto.has(item.id)) {
      observaciones.push({ label: item.label, text: t("review.confirmedWithoutPhoto") });
    }
  }
  for (const j of jornadas?.items ?? []) {
    const texto = [j.work_done, j.progress_note, j.incidents, j.missing_materials && t("review.missing", { what: j.missing_materials })]
      .filter(Boolean).join(" · ");
    if (texto) observaciones.push({ label: t("review.dayLog", { date: j.log_date ? formatDate(j.log_date) : "—", name: j.technician_name ?? "" }), text: texto });
  }

  return (
    <div className="acta-tech-record">
      <h4 className="acta-section-title">{t("review.allFiles", { count: evidencias.length })}</h4>
      {evidencias.length === 0 && <p className="acta-empty">{t("evidence.none")}</p>}
      {[...porCategoria.entries()].map(([cat, lista]) => (
        <section key={cat} className="acta-tech-group">
          <h5>{catalogs?.evidence_categories[cat] ?? cat} <small>({lista.length})</small></h5>
          <div className="annex-thumbs">
            {lista.map((ev) => <EvidenceCard key={ev.id} evidence={ev} onOpen={setViendo} />)}
          </div>
        </section>
      ))}

      <h4 className="acta-section-title">{t("review.observations")}</h4>
      {observaciones.length === 0
        ? <p className="acta-empty">{t("review.noObservations")}</p>
        : (
          <ul className="acta-observations">
            {observaciones.map((o, i) => <li key={i}><strong>{o.label}</strong><p>{o.text}</p></li>)}
          </ul>
        )}

      {viendo && <EvidenceViewer evidence={viendo} onClose={() => setViendo(null)} onDeleted={() => setViendo(null)} />}
    </div>
  );
}
