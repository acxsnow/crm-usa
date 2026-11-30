import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import "../billing/billing.css";
import "../programs/programs.css";
import "./sales.css";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { useGeolocation } from "@/lib/useGeolocation";
import { VISIT_RESULTS, myPrograms, recordVisit, salesKeys, type VisitResult } from "./api";
import { useStates } from "@/features/programs/api";
import { CitySuggestions } from "@/components/CitySuggestions";

// Qué pasó con la visita según el servidor (`outcome`). «recorded» dice lo mismo que «updated».
const OUTCOMES = ["created", "reopened", "updated", "in_progress"] as const;
type Outcome = (typeof OUTCOMES)[number];
const outcomeKey = (o: string): Outcome => (o === "recorded" ? "updated" : (OUTCOMES as readonly string[]).includes(o) ? o as Outcome : "created");

/**
 * Tocar una puerta (D6): dirección con el GPS del teléfono y el resultado en
 * botones grandes, para usar con una mano en el parque. Si abren, sigue
 * directo al formulario del programa.
 */
export function VisitPage() {
  const { t } = useTranslation("sales");
  const navigate = useNavigate();
  const geo = useGeolocation();
  const { data: mios } = useQuery({ queryKey: salesKeys.mine, queryFn: myPrograms });
  const [programa, setPrograma] = useState("");
  const [zona, setZona] = useState("");
  const [dir, setDir] = useState({ address_street: "", address_unit: "", address_city: "", address_state: "", address_zip: "" });
  const estados = useStates();
  const [notas, setNotas] = useState("");
  const [cancelando, setCancelando] = useState(false);
  const [motivoCancelacion, setMotivoCancelacion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<string | null>(null);

  useEffect(() => { geo.request(); }, [geo.request]);
  useEffect(() => {
    if (mios?.length === 1 && !programa) {
      setPrograma(mios[0].program.id);
      if (mios[0].zones.length === 1) {
        setZona(mios[0].zones[0].id);
        setDir((d) => ({ ...d, address_city: d.address_city || mios[0].zones[0].city || "",
          address_state: d.address_state || mios[0].zones[0].state || "" }));
      }
    }
  }, [mios, programa]);
  const zonas = mios?.find((m) => m.program.id === programa)?.zones ?? [];

  const registrar = useMutation({
    mutationFn: (action: { result: VisitResult; notes?: string }) => recordVisit({
      ...dir, result: action.result, notes: action.notes ?? (notas || undefined), program_id: action.result === "opened" && programa ? programa : undefined,
      zone_id: action.result === "opened" && zona ? zona : undefined, ...(geo.coords ?? {}),
    }),
    onSuccess: (r, action) => {
      setError(null);
      if (action.result === "opened" && r.case.stage_code === "new_prospect") navigate(`/cases/${r.case.id}/form`);
      else {
        setHecho(t(`visit.outcome.${outcomeKey(r.outcome)}`));
        setDir((d) => ({ ...d, address_street: "", address_unit: "" }));
        setNotas("");
        setMotivoCancelacion("");
        setCancelando(false);
      }
    },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const listo = dir.address_street.trim().length > 0;

  return (
    <div className="sales-page">
      <Link to="/sales" className="acta-back"><span aria-hidden="true">‹</span> {t("common.myDay")}</Link>
      <article className="acta sales-visit">
        <header className="acta-header">
          <h1 className="acta-title">{t("visit.title")}</h1>
          <p className={`sales-gps is-${geo.status}`}>
            {geo.status === "granted" && geo.coords
              ? t("visit.gpsReady", { lat: geo.coords.latitude.toFixed(4), lng: geo.coords.longitude.toFixed(4) })
              : geo.status === "requesting" ? t("visit.gpsSearching") : t("visit.gpsNone")}
          </p>
        </header>
        {hecho && <p className="info-banner" role="status">{hecho} {t("visit.nextDoor")}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}

        {(mios ?? []).length > 0 && (
          <div className="sales-fields">
            <div className="form-field"><label className="form-label" htmlFor="v-prog">{t("visit.program")}</label>
              <select id="v-prog" value={programa} onChange={(e) => { setPrograma(e.target.value); setZona(""); }}>
                <option value="">{t("visit.pickLater")}</option>
                {(mios ?? []).map((m) => <option key={m.program.id} value={m.program.id}>{m.program.name}</option>)}
              </select></div>
            {zonas.length > 0 && (
              <div className="form-field"><label className="form-label" htmlFor="v-zona">{t("visit.zone")}</label>
                <select id="v-zona" value={zona} onChange={(e) => {
                  setZona(e.target.value);
                  const z = zonas.find((x) => x.id === e.target.value);
                  if (z) setDir((d) => ({ ...d, address_city: z.city ?? d.address_city, address_state: z.state ?? d.address_state }));
                }}>
                  <option value="">{t("visit.choose")}</option>
                  {zonas.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
                </select></div>
            )}
          </div>
        )}

        <div className="sales-fields">
          <div className="form-field is-wide"><label className="form-label" htmlFor="v-calle">{t("visit.street")} <span className="form-req">*</span></label>
            <input id="v-calle" autoComplete="street-address" value={dir.address_street} placeholder="1200 W Sunrise Dr"
              onChange={(e) => setDir({ ...dir, address_street: e.target.value })} /></div>
          <div className="form-field"><label className="form-label" htmlFor="v-unidad">{t("visit.unit")}</label>
            <input id="v-unidad" value={dir.address_unit} placeholder="Spc 14" onChange={(e) => setDir({ ...dir, address_unit: e.target.value })} /></div>
          {/* El estado va primero: las ciudades sugeridas dependen de él. */}
          <div className="form-field"><label className="form-label" htmlFor="v-estado">{t("visit.state")}</label>
            <select id="v-estado" value={dir.address_state} onChange={(e) => setDir({ ...dir, address_state: e.target.value })}>
              <option value="">—</option>
              {estados.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select></div>
          <div className="form-field"><label className="form-label" htmlFor="v-ciudad">{t("visit.city")}</label>
            <input id="v-ciudad" list="v-ciudad-options" value={dir.address_city} onChange={(e) => setDir({ ...dir, address_city: e.target.value })} />
            <CitySuggestions id="v-ciudad-options" state={dir.address_state || undefined} value={dir.address_city} /></div>
          <div className="form-field"><label className="form-label" htmlFor="v-zip">{t("visit.zip")}</label>
            <input id="v-zip" inputMode="numeric" value={dir.address_zip} onChange={(e) => setDir({ ...dir, address_zip: e.target.value })} /></div>
          <div className="form-field is-wide"><label className="form-label" htmlFor="v-notas">{t("visit.notes")}</label>
            <input id="v-notas" value={notas} placeholder={t("visit.notesPlaceholder")} onChange={(e) => setNotas(e.target.value)} /></div>
        </div>

        <h2 className="sales-question">{t("visit.question")}</h2>
        <div className="sales-results">
          {VISIT_RESULTS.map((r) => (
            <button key={r.value} type="button" className={`sales-result is-${r.value}`} disabled={!listo || registrar.isPending}
              onClick={() => registrar.mutate({ result: r.value })}>
              <strong>{t(`visit.results.${r.value}`)}</strong>
              {r.hint && <small>{t(r.value === "opened" ? "visit.results.openedHint" : "visit.results.no_contactHint")}</small>}
            </button>
          ))}
        </div>
        {!cancelando ? (
          <button type="button" className="sales-cancel-link" disabled={!listo || registrar.isPending}
            onClick={() => { setCancelando(true); setError(null); }}>
            {t("visit.cancelRecord")}
          </button>
        ) : (
          <div className="sales-cancel-box">
            <strong>{t("visit.cancelTitle")}</strong>
            <p>{t("visit.cancelHint")}</p>
            <textarea aria-label={t("visit.cancelReason")} rows={3} value={motivoCancelacion}
              placeholder={t("visit.cancelPlaceholder")} onChange={(e) => setMotivoCancelacion(e.target.value)} autoFocus />
            <div className="acta-actions">
              <button type="button" className="acta-btn is-line review-danger"
                disabled={!motivoCancelacion.trim() || registrar.isPending}
                onClick={() => registrar.mutate({ result: "cancelled", notes: motivoCancelacion.trim() })}>
                {registrar.isPending ? t("common.saving") : t("visit.confirmCancel")}
              </button>
              <button type="button" className="acta-btn is-quiet" onClick={() => setCancelando(false)}>
                {t("common.cancel")}
              </button>
            </div>
          </div>
        )}
        {!listo && <p className="acta-empty">{t("visit.needAddress")}</p>}
      </article>
    </div>
  );
}
