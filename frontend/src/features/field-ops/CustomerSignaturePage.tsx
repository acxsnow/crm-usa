import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Trans, useTranslation } from "react-i18next";
import { formatDate } from "@/lib/format";
import { getPublicSignatureDetails, submitPublicCustomerSignature } from "./api";
import { DataConsentNotice, useConsentNotice } from "@/components/DataConsentNotice";
import { SignaturePad } from "./SignaturePad";

export function CustomerSignaturePage() {
  const { t } = useTranslation("fieldOps");
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [name, setName] = useState("");
  const [done, setDone] = useState(false);
  const details = useQuery({ queryKey: ["public-signature", token], queryFn: () => getPublicSignatureDetails(token), enabled: Boolean(token), retry: false });
  const aviso = useConsentNotice();
  const submit = useMutation({ mutationFn: (signature: string) => submitPublicCustomerSignature(token, name.trim(), signature), onSuccess: () => setDone(true) });

  if (!token) return <div className="signature-public-page"><div className="signature-card"><h1>{t("sign.incompleteTitle")}</h1><p>{t("sign.invalidLink")}</p></div></div>;
  if (details.isLoading) return <div className="signature-public-page"><div className="signature-card"><p>{t("sign.loading")}</p></div></div>;
  if (details.isError) return <div className="signature-public-page"><div className="signature-card"><div className="public-brand"><span className="brand-mark">P</span> PAP<span className="brand-dot">.</span>CRM</div><h1>{t("sign.unavailableTitle")}</h1><p>{t("sign.unavailableBody")}</p></div></div>;
  if (done) return <div className="signature-public-page"><div className="signature-card success-card"><div className="success-check">✓</div><h1>{t("sign.receivedTitle")}</h1><p>{t("sign.receivedBody", { name })}</p><small>{t("sign.closeWindow")}</small></div></div>;
  const info = details.data!;
  return <div className="signature-public-page"><div className="signature-card"><div className="public-brand"><span className="brand-mark">P</span> PAP<span className="brand-dot">.</span>CRM</div><p className="eyebrow">{t("sign.eyebrow")}</p><h1>{t("sign.title")}</h1><p className="signature-intro"><Trans i18nKey="sign.intro" ns="fieldOps" values={{ title: info.project_title }} components={{ strong: <strong /> }} /></p><div className="signature-notice">{t("sign.installerSigned")}<br /><span>{t("sign.privateLink", { date: formatDate(info.expires_at) })}</span></div>{aviso.data && <DataConsentNotice notice={aviso.data} />}<label className="signature-label">{t("sign.fullName")}<input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("sign.namePlaceholder")} /></label><p className="signature-label">{t("sign.drawInBox")}</p><SignaturePad disabled={!name.trim() || submit.isPending} onCapture={(signature) => submit.mutate(signature)} /><small className="signature-legal">{t("sign.legal")}</small>{submit.isError && <p className="form-error">{t("sign.failed")}</p>}</div></div>;
}
