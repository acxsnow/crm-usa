import "i18next";
import type { resources } from "@/i18n";

// Claves tipadas: una clave que no existe en `en` rompe `tsc -b`.
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "common";
    resources: (typeof resources)["en"];
  }
}
