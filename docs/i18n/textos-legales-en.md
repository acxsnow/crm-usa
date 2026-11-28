# Textos legales en inglés: T&C de los programas y aviso de datos

Preparado el 28 de noviembre de 2026 por José Javier Miranda (adelanto de la F5 de `docs/plan-ingles-espanol.md`,
mientras Mateo termina la F1). Todavía no está conectado al código: cuando la F1 esté en `main`, estos textos entran
como `ProgramTerms(language="en")` (F5, José) y como `notice("en")` del aviso de privacidad (F4, Mateo).

## Qué encontré

- **Ningún programa tiene hoy un texto oficial en el repositorio.** Los siete T&C que firma el cliente son el texto
  provisional de `programs/templates.py` (`authorization_text`, una sola frase, marcado «pendiente del cliente»).
  `install_defaults` lo copia como cuerpo del T&C (`programs/service.py:770`). Lo que ve el cliente es eso.
- El **aviso de tratamiento de datos** (`crm/privacy.py`, versión `2026.1`, `es`) sí es un texto completo, redactado
  con CCPA/CPRA, SB 220 y SB 370 de Nevada, A.R.S. § 18-552 y TCPA.
- Por eso **no hay textos oficiales en inglés que copiar**: abajo va una traducción cuidada de lo que el cliente firma
  hoy, con el glosario. Lo marqué como provisional, igual que el español.

## Lo que hay que pedirle al cliente (Delta HVAC)

| Programa | Qué pedir |
|---|---|
| Eficiencia de Arizona (Desert Alliance Properties LLC) | El texto de autorización y los T&C que exige Desert Alliance, en inglés. |
| TECH Clean California | La autorización o el acuerdo de participación del propietario que exige TECH al contratista (si lo hay), en inglés. |
| LADWP | Igual: el texto que pide LADWP al propietario, si existe. |
| GoZero | Igual. |
| HEERA | Igual (programa nuevo del 28 nov). |
| Pedestales | Si es un programa con financiador propio o un trabajo de Delta HVAC; de eso depende quién firma y el nombre que ve el cliente. |
| Quality Services | Igual que Pedestales. |
| Aviso de datos | Que su abogado o su asesor revise la versión en inglés antes de usarla con clientes (el cliente firma lo que ve). |

Mientras no lleguen, se usa la versión provisional de abajo. Cuando llegue el texto oficial, entra como versión nueva
del T&C (no se edita la publicada) y lo firmado antes queda con el texto y el idioma que vio el cliente
(`case_terms_acceptances.terms_language`, `data_consents.document_language`).

## T&C de los programas (provisional)

Título y cuerpo en inglés por programa. La frase «(Provisional text: pending from the customer.)» va solo mientras el
texto sea provisional, igual que hoy en español.

| Código | `customer_facing_name` (en) | Título (en) | Cuerpo (en) |
|---|---|---|---|
| `AZ_EFFICIENCY` | Arizona Efficiency Program | Authorization and Terms – Arizona Efficiency Program | I authorize the use of this information solely to verify my eligibility for the Arizona Efficiency Program. (Provisional text: pending from the customer.) |
| `TECH_CLEAN_CA` | TECH Clean California | Authorization and Terms – TECH Clean California | I authorize the use of this information solely to verify my potential eligibility for TECH Clean California. (Provisional text: pending from the customer.) |
| `LADWP` | LADWP | Authorization and Terms – LADWP Program | I authorize the use of this information solely to verify my potential eligibility for the LADWP program. (Provisional text: pending from the customer.) |
| `GOZERO` | GoZero | Authorization and Terms – GoZero Program | I authorize the use of this information solely to verify my potential eligibility for the GoZero program. (Provisional text: pending from the customer.) |
| `HEERA` | HEERA | Authorization and Terms – HEERA Program | I authorize the use of this information solely to verify my potential eligibility for the HEERA program. (Provisional text: pending from the customer.) |
| `PEDESTALES` | Meter Pedestal Program | Authorization and Terms – Meter Pedestal Program | I authorize the use of this information solely to verify my potential eligibility for the meter pedestal program. (Provisional text: pending from the customer.) |
| `QUALITY_SERVICES` | Quality Services | Authorization and Terms – Quality Services Program | I authorize the use of this information solely to verify my potential eligibility for the Quality Services program. (Provisional text: pending from the customer.) |

Nota: hoy `customer_facing_name` de Pedestales dice «Pedestales» en español y eso lo ve el cliente final. Propongo
«Meter Pedestal Program» (glosario: pedestal = meter pedestal); confirmar con el cliente cómo lo llaman ellos.

### Textos de la firma (formulario del vendedor y firma pública)

| Español | Inglés |
|---|---|
| Autorización y firma (paso) | Authorization and signature |
| Nombre de quien firma | Name of signer |
| Lo escribe el cliente al firmar. No crea al cliente… | The customer types it when signing. It does not create the customer: use «Full name» in the Customer section. |
| Acepto la autorización y los términos y condiciones | I accept the authorization and the Terms & Conditions |
| Firma del cliente | Customer signature |
| Fecha y hora de firma | Date and time signed |

## Aviso de tratamiento de datos (`crm/privacy.py`, versión 2026.1, `en`)

Mismo contenido y mismos siete puntos que la versión en español; el número de versión no cambia, cambia el idioma
(`document_language = "en"`).

**Título:** Personal Data Consent

**Etiqueta (cuando la marca el vendedor frente al cliente):** The customer consented to the processing of their
personal data

**Cuerpo:**

> I authorize the company providing this service to collect, use, store, and share my personal information in order
> to handle my request, verify whether I qualify, and perform the work.
>
> 1. Information collected. Full name, phone number, email address, service address (street, unit, city, state, and
> ZIP code), the location of the home, photos of the property and of the identification document I provide, and the
> technical information about the home recorded during the visit.
>
> 2. How it is used. (a) To verify whether I qualify and to submit my application to the program or entity funding
> the work; (b) to coordinate the site visit, the installation, and follow-up service; (c) to comply with legal,
> accounting, warranty, and program audit obligations; and (d) to handle complaints.
>
> 3. Who it is shared with. The program, its administrator, or the entity paying for the work; the contractors and
> installers who perform the work; and the technology providers that store the information. My information is not
> sold or shared for advertising purposes.
>
> 4. How long it is kept. For as long as the service relationship lasts and up to seven (7) years afterward, for
> audits, accounting, and warranties. Eligibility information is kept for the same period and is used only to verify
> the benefit.
>
> 5. My rights. I may request access to, a copy of, correction of, or deletion of my information, and request that it
> not be shared, at the office where I requested the service or from the person who assisted me. I will not be denied
> service or charged differently for exercising these rights, which apply if I live in California, Arizona, or Nevada.
>
> 6. What this consent does not cover. It does not require me to receive marketing calls or text messages: the
> company does not send automated or promotional messages without separate consent, and I may withdraw this consent
> at any time.
>
> 7. Record. A copy of this text is kept with its version, the date and time, the IP address, the device used to sign,
> and the signature of the person giving consent.

**Error cuando falta la casilla** (`consent_required`): Customer data consent is missing: check the box before saving.

Términos usados a propósito (vocabulario de CCPA/CPRA en EE. UU.): *personal information*, *right to know / delete /
correct*, *sold or shared*, *will not be denied service*. «Autorización de datos» = **Data consent** (glosario).
