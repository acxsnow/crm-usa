import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/features/auth/AuthContext";
import { toast } from "@/lib/toast";
import { ageLabel, geocodeProjects, getMiniMap, setProjectLocation } from "@/features/attendance/api";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { LeafletMap, type MapLine, type MapMarker } from "./LeafletMap";
import "@/features/attendance/attendance.css";

/**
 * Minimapa en la ficha de la obra: su pin, el técnico responsable en su última
 * ubicación conocida y la distancia en línea recta entre los dos. «Cómo llegar»
 * abre Google Maps con la ruta real (gratis, sin llave).
 */
export function ProjectMiniMap({ projectId }: { projectId: string }) {
  const { t } = useTranslation("map");
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const puedeUbicar = hasPermission("projects.update");
  const [ubicando, setUbicando] = useState(false);
  const { data } = useQuery({ queryKey: ["mini-map", projectId], queryFn: () => getMiniMap(projectId), refetchInterval: 60_000 });
  const fijar = useMutation({
    mutationFn: ({ lat, lng }: { lat: number; lng: number }) => setProjectLocation(projectId, lat, lng),
    onSuccess: () => { toast(t("locationSaved")); setUbicando(false); qc.invalidateQueries({ queryKey: ["mini-map", projectId] }); },
  });
  const porDireccion = useMutation({
    mutationFn: () => geocodeProjects([projectId]),
    onSuccess: (r) => {
      toast(r.located.length ? t("mini.located") : t("mini.notFound"));
      if (!r.located.length) setUbicando(true);
      qc.invalidateQueries({ queryKey: ["mini-map", projectId] });
    },
    onError: (e) => toast(apiErrorMessage(e, t("geoFailed"))),
  });

  const { markers, lines } = useMemo(() => {
    const ms: MapMarker[] = [];
    const ls: MapLine[] = [];
    if (data?.located && data.latitude != null && data.longitude != null) {
      ms.push({ id: "obra", lat: data.latitude, lng: data.longitude, kind: "project", tone: "brand",
        lines: [data.title, data.address] });
      const loc = data.technician?.location;
      if (loc) {
        ms.push({ id: "tec", lat: loc.latitude, lng: loc.longitude, kind: "person", tone: loc.fresh ? "ok" : "muted",
          badge: (data.technician?.user_name ?? "T").slice(0, 1).toUpperCase(),
          lines: [data.technician?.user_name ?? t("mini.technician"), `${loc.fresh ? t("freshLocation") : t("lastKnown")} · ${ageLabel(loc.age_minutes)}`] });
        ls.push({ id: "linea", from: [loc.latitude, loc.longitude], to: [data.latitude, data.longitude], dashed: true });
      }
    }
    return { markers: ms, lines: ls };
  }, [data, t]);

  if (!data) return null;
  return (
    <section className="annex-section" aria-labelledby="anexo-mapa">
      <div className="annex-section-head">
        <h3 id="anexo-mapa">{t("mini.title")}</h3>
        {data.directions_url && <a className="att-btn" href={data.directions_url} target="_blank" rel="noreferrer noopener">{t("mini.directions")}</a>}
      </div>
      <p className="acta-lead">{data.address || t("mini.noAddressCap")}
        {data.technician && <>{t("mini.responsible")}<strong>{data.technician.user_name}</strong>
          {data.straight_line_km != null && t("mini.distance", { km: data.straight_line_km })}
          {data.technician.location == null && t("mini.noRecent")}</>}</p>
      {data.located || ubicando ? (
        <LeafletMap label={t("mini.mapOf", { title: data.title })} markers={markers} lines={lines} height={260}
          fit={!ubicando} onMapClick={ubicando ? (lat, lng) => fijar.mutate({ lat, lng }) : undefined} />
      ) : <p className="att-muted">{t("mini.noGps")}</p>}
      {puedeUbicar && (
        <p>{ubicando ? <>{t("mini.tapWhere")} <button type="button" className="att-btn is-link"
          onClick={() => setUbicando(false)}>{t("cancel")}</button></> : <>
          {!data.located && data.address && (
            <button type="button" className="att-btn is-primary" disabled={porDireccion.isPending}
              onClick={() => porDireccion.mutate()}>{porDireccion.isPending ? t("locating") : t("locateByAddress")}</button>
          )}{" "}
          <button type="button" className="att-btn is-link"
            onClick={() => setUbicando(true)}>{data.located ? t("mini.fix") : t("mini.pin")}</button></>}</p>
      )}
    </section>
  );
}
