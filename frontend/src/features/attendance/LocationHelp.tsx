/** Cómo activar la ubicación: si se negó, el navegador no vuelve a preguntar solo. */
import { Trans, useTranslation } from "react-i18next";

export function LocationHelp() {
  const { t } = useTranslation("attendance");
  return (
    <div className="att-gate-help" role="alert">
      <strong>{t("locationHelp.title")}</strong>
      <p>{t("locationHelp.body")}</p>
      <ul>
        <li><Trans i18nKey="locationHelp.iphone" ns="attendance" components={{ b: <b /> }} /></li>
        <li><Trans i18nKey="locationHelp.android" ns="attendance" components={{ b: <b /> }} /></li>
        <li><Trans i18nKey="locationHelp.app" ns="attendance" components={{ b: <b /> }} /></li>
      </ul>
    </div>
  );
}
