import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { caseSalesperson, reassignSalesperson, salespersonOptions } from "./api";

/**
 * El vendedor del expediente y, para quien revisa (`cases.review`), «Cambiar»:
 * Mariana abre en la app los expedientes que le pasan los vendedores y luego se
 * los pasa a cada uno para que los vea en su tablero (pedido del 18 dic 2026).
 */
export function CaseSalesperson({ caseId, canEdit, onDone }: { caseId: string; canEdit: boolean; onDone: () => void }) {
  const { t } = useTranslation("sales");
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState(false);
  const [elegido, setElegido] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { data: actual } = useQuery({ queryKey: ["case-salesperson", caseId], queryFn: () => caseSalesperson(caseId) });
  const { data: opciones } = useQuery({
    queryKey: ["case-salesperson-options", caseId], queryFn: () => salespersonOptions(caseId), enabled: abierto,
  });
  const guardar = useMutation({
    mutationFn: () => reassignSalesperson(caseId, elegido),
    onSuccess: async () => {
      // El nombre nuevo se ve en cuanto se cierra el formulario, sin esperar la
      // recarga (antes se alcanzaba a ver el anterior junto a «Cambios guardados»).
      const nuevo = opciones?.find((o) => o.id === elegido);
      if (nuevo) qc.setQueryData(["case-salesperson", caseId], nuevo);
      setAbierto(false); setError(null);
      await qc.invalidateQueries({ queryKey: ["case-salesperson", caseId] });
      onDone();
    },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  const nombre = actual ? `${actual.full_name}${actual.active ? "" : ` (${t("caseReview.salespersonInactive")})`}` : "—";
  if (!abierto) {
    return (
      <span className="case-salesperson">
        <span>{nombre}</span>
        {canEdit && (
          <button type="button" className="acta-link case-salesperson-change"
            onClick={() => { setElegido(actual?.id ?? ""); setError(null); setAbierto(true); }}>
            {t("caseReview.salespersonChange")}
          </button>
        )}
      </span>
    );
  }
  return (
    <form className="case-salesperson-form" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <select aria-label={t("caseReview.salespersonPick")} value={elegido} onChange={(e) => setElegido(e.target.value)} autoFocus>
        {!opciones && <option value="">{t("common.loading")}</option>}
        {opciones && !opciones.some((o) => o.id === elegido) && <option value="">{t("caseReview.salespersonPick")}</option>}
        {(opciones ?? []).map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}
      </select>
      <p className="review-hint">{t("caseReview.salespersonHint")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="acta-actions">
        <button type="submit" className="acta-btn is-primary"
          disabled={!elegido || elegido === actual?.id || guardar.isPending}>
          {guardar.isPending ? t("caseReview.salespersonSaving") : t("caseReview.salespersonSave")}
        </button>
        <button type="button" className="acta-btn is-quiet" onClick={() => setAbierto(false)}>{t("common.cancel")}</button>
      </div>
    </form>
  );
}
