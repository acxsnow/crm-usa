import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import { isoDay } from "@/lib/format";
import { createNovelty, listReasons, NOVELTY_KINDS } from "./api";

/** Hora local `HH:MM` de hoy (o de `dia`) como ISO, para pedir una corrección. */
function aIso(dia: string, hora: string): string | null {
  if (!hora) return null;
  return new Date(`${dia}T${hora}:00`).toISOString();
}

/**
 * Registrar una novedad: lo que el empleado declara (llegué tarde por X,
 * olvidé marcar). No cambia nada por sí sola: Administración la aprueba o la
 * rechaza, y solo una corrección aprobada cambia las horas.
 */
export function NoveltyForm({ entryId, defaultKind = "other", onDone, onCancel }: {
  entryId?: string | null;
  defaultKind?: string;
  onDone?: () => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslation("attendance");
  const qc = useQueryClient();
  const hoy = isoDay(new Date());
  const [kind, setKind] = useState(defaultKind);
  const [reasonId, setReasonId] = useState("");
  const [dia, setDia] = useState(hoy);
  const [entrada, setEntrada] = useState("");
  const [salida, setSalida] = useState("");
  const [texto, setTexto] = useState("");
  const { data: motivos } = useQuery({ queryKey: ["novelty-reasons"], queryFn: () => listReasons() });
  const pideHoras = ["missed_clock_in", "missed_clock_out", "correction"].includes(kind);

  const guardar = useMutation({
    mutationFn: () => createNovelty({
      kind, reason_id: reasonId || null, work_date: dia, description: texto || undefined,
      time_entry_id: entryId ?? null, requested_clock_in_at: aIso(dia, entrada),
      requested_clock_out_at: aIso(dia, salida),
    }),
    onSuccess: () => {
      toast(t("novelty.sent"));
      qc.invalidateQueries({ queryKey: ["my-novelties"] });
      onDone?.();
    },
  });

  return (
    <form className="att-form" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <label>{t("novelty.whatHappened")}
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          {Object.entries(NOVELTY_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <label>{t("novelty.reason")}
        <select value={reasonId} onChange={(e) => setReasonId(e.target.value)}>
          <option value="">{t("novelty.chooseReason")}</option>
          {(motivos ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      <label>{t("novelty.day")}
        <input type="date" value={dia} max={hoy} onChange={(e) => setDia(e.target.value)} />
      </label>
      {pideHoras && (
        <div className="att-form-row">
          {kind !== "missed_clock_out" && (
            <label>{t("novelty.realIn")}
              <input type="time" value={entrada} onChange={(e) => setEntrada(e.target.value)} />
            </label>
          )}
          {/* Para la entrada olvidada también: la marcación que se crea necesita las dos horas. */}
          <label>{t("novelty.realOut")}
            <input type="time" value={salida} onChange={(e) => setSalida(e.target.value)} />
          </label>
        </div>
      )}
      <label>{t("novelty.notes")}
        <textarea value={texto} maxLength={2000} onChange={(e) => setTexto(e.target.value)}
          placeholder={t("novelty.notesPlaceholder")} />
      </label>
      {guardar.isError && <p className="att-error" role="alert">
        {(guardar.error as { response?: { data?: { detail?: string } } })?.response?.data?.detail
          ?? t("novelty.sendFailed")}</p>}
      <div className="att-actions">
        {onCancel && <button type="button" className="att-btn" onClick={onCancel}>{t("novelty.cancel")}</button>}
        <button type="submit" className="att-btn is-primary" disabled={guardar.isPending}>
          {guardar.isPending ? t("novelty.sending") : t("novelty.send")}
        </button>
      </div>
    </form>
  );
}
