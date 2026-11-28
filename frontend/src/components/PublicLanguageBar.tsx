import type { ReactNode } from "react";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";

/** Páginas públicas sin sesión (firma, pago, cotización por enlace): selector de idioma arriba a la derecha. */
export function PublicLanguageBar({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="public-lang"><LanguageSwitcher /></div>
      {children}
    </>
  );
}
