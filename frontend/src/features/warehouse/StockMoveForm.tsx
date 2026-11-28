import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import "./receipts.css";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { warehouseCatalogs, warehouseKeys, type WarehouseItem } from "./api";
import { createMovement, listActiveLocations, receiptKeys } from "./receiptsApi";
import { hasComma, parseQuantity } from "./quantity";


/**
 * Traslado entre la bodega y una camioneta, o ajuste con motivo (dañado,
 * pérdida, sobrante, entrada sin factura…). Las dos cosas quedan en el libro
 * de movimientos; el saldo nunca se escribe a mano.
 */
export function StockMoveForm({ item, mode, onClose }: { item: WarehouseItem; mode: "traslado" | "ajuste"; onClose: () => void }) {
  const qc = useQueryClient();
  const { t } = useTranslation("warehouse");
  const { data: cat } = useQuery({ queryKey: warehouseKeys.catalogs, queryFn: warehouseCatalogs, staleTime: Infinity });
  const { data: lugares = [] } = useQuery({ queryKey: receiptKeys.locations, queryFn: listActiveLocations, staleTime: 60_000 });
  const bodega = lugares.find((l) => l.kind === "warehouse")?.id ?? "";
  const [origen, setOrigen] = useState("");
  const [destino, setDestino] = useState("");
  const [cantidad, setCantidad] = useState("");
  const [sentido, setSentido] = useState<"restar" | "sumar">("restar");
  const [motivo, setMotivo] = useState("");
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<string | null>(null);

  const desde = origen || bodega;
  const hay = Number(item.by_location.find((l) => l.location_id === desde)?.quantity ?? 0);

  const guardar = useMutation({
    mutationFn: () => {
      if (hasComma(cantidad)) throw new Error(t("move.noComma"));
      const n = parseQuantity(cantidad);
      if (!(n > 0)) throw new Error(t("move.qtyPositive"));
      if (mode === "traslado") {
        if (!destino || destino === desde) throw new Error(t("move.pickDest"));
        if (n > hay) throw new Error(t("move.onlyHave", { count: hay }));
        return createMovement({ item_id: item.id, movement_type: "traslado", quantity: cantidad, location_id: desde,
          to_location_id: destino, note: nota.trim() || null });
      }
      if (!motivo) throw new Error(t("move.pickReason"));
      if (motivo === "other" && !nota.trim()) throw new Error(t("move.explainReason"));
      return createMovement({ item_id: item.id, movement_type: "ajuste", quantity: sentido === "restar" ? `-${cantidad}` : cantidad,
        location_id: desde, reason: motivo, note: nota.trim() || null });
    },
    onSuccess: () => {
      setError(null);
      setHecho(mode === "traslado" ? t("move.transferDone") : t("move.adjustDone"));
      setCantidad(""); setNota("");
      [warehouseKeys.stock, warehouseKeys.items, warehouseKeys.movements, warehouseKeys.summary].forEach((k) =>
        qc.invalidateQueries({ queryKey: k }));
      qc.invalidateQueries({ queryKey: ["warehouse-count-sheet"] });
    },
    onError: (e) => { setHecho(null); setError(e instanceof Error && !("response" in e) ? e.message : apiErrorMessage(e)); },
  });

  return (
    <article className="acta fin-form fin-box move-form" aria-label={mode === "traslado" ? t("move.transfer") : t("move.adjust")}>
      <h3 className="acta-section-title">{mode === "traslado" ? t("move.transfer") : t("move.adjustStock")}: {item.name}</h3>
      <p className="acta-lead">
        {t("move.totalHave", { qty: item.total_quantity, unit: item.unit_label })}
        {item.by_location.length > 0 && ` (${item.by_location.map((l) => `${l.name}: ${l.quantity}`).join(", ")})`}.
      </p>
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="mv-origen">{mode === "traslado" ? t("move.from") : t("move.where")}</label>
          <select id="mv-origen" value={desde} onChange={(e) => setOrigen(e.target.value)}>
            {lugares.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        {mode === "traslado" ? (
          <div className="form-field">
            <label className="form-label" htmlFor="mv-destino">{t("move.to")}</label>
            <select id="mv-destino" value={destino} onChange={(e) => setDestino(e.target.value)}>
              <option value="">{t("move.choose")}</option>
              {lugares.filter((l) => l.id !== desde).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
        ) : (
          <div className="form-field">
            <label className="form-label" htmlFor="mv-sentido">{t("move.whatHappens")}</label>
            <select id="mv-sentido" value={sentido} onChange={(e) => setSentido(e.target.value as "restar" | "sumar")}>
              <option value="restar">{t("move.subtract")}</option>
              <option value="sumar">{t("move.add")}</option>
            </select>
          </div>
        )}
        <div className="form-field">
          <label className="form-label" htmlFor="mv-cant">{t("move.quantity", { unit: item.unit_label })}</label>
          <input id="mv-cant" inputMode="decimal" value={cantidad} onChange={(e) => setCantidad(e.target.value)}
            placeholder={mode === "traslado" ? t("move.have", { count: hay }) : ""} />
        </div>
      </div>
      {mode === "ajuste" && (
        <div className="form-field">
          <label className="form-label" htmlFor="mv-motivo">{t("move.reason")}</label>
          <select id="mv-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
            <option value="">{t("move.pickReasonOpt")}</option>
            {Object.entries(cat?.adjustment_reasons ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
      )}
      <div className="form-field">
        <label className="form-label" htmlFor="mv-nota">{t("move.note")}{mode === "ajuste" && motivo === "other" ? "" : t("move.optional")}</label>
        <input id="mv-nota" value={nota} maxLength={2000} onChange={(e) => setNota(e.target.value)} />
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {hecho && <div className="info-banner" role="status">{hecho}</div>}
      <div className="acta-actions">
        <button type="button" className="acta-btn is-primary" disabled={guardar.isPending} onClick={() => guardar.mutate()}>
          {guardar.isPending ? t("move.saving") : mode === "traslado" ? t("move.transfer") : t("move.saveAdjust")}
        </button>
        <button type="button" className="acta-btn is-quiet" onClick={onClose}>{t("move.close")}</button>
      </div>
    </article>
  );
}
