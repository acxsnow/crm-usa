# Manual para Mariana: preparar QuickBooks Online

Objetivo: dejar lista la cuenta de QuickBooks y la aplicación de Intuit para que el CRM pueda conectarse.

## 1. QuickBooks Online

Usa la empresa real que ya utiliza el negocio.

Confirma que:

- Es **QuickBooks Online**, no Desktop.
- Es la empresa correcta.
- Los bancos, tarjetas y movimientos oficiales están allí.
- Tienes usuario administrador de esa empresa.

No crees otra empresa si la oficial ya existe.

## 2. Cuenta de desarrollador Intuit

1. Entra a [developer.intuit.com](https://developer.intuit.com/).
2. Crea la cuenta con el correo corporativo.
3. Crea una aplicación para **QuickBooks Online Accounting API**.
4. Crea o habilita el ambiente **Sandbox**.
5. Guarda el `Client ID` y el `Client Secret` en un gestor seguro.

## 3. Configuración de la aplicación

Configura:

- Producto: QuickBooks Online Accounting API.
- Permiso: `com.intuit.quickbooks.accounting`.
- Nombre: `CRM USA`.
- Correo de soporte corporativo.
- URL de privacidad y términos de uso.
- URL OAuth de retorno para el Sandbox local: `http://localhost:8000/api/v1/quickbooks/callback`.
- URL OAuth de Production: `https://crm-usa-frontend-acxsnow.onrender.com/api/v1/quickbooks/callback`.
- URL pública del webhook: `https://crm-usa-frontend-acxsnow.onrender.com/api/v1/quickbooks/webhooks`.

No inventes las URL. No pongas `localhost` en Production.

## 4. Revisión de Production

Inicia la revisión de Production en Intuit. Ten listos:

- Dominio oficial del CRM.
- Política de privacidad.
- Términos de uso.
- Correo de soporte.
- Descripción: el CRM sincroniza clientes, artículos, cotizaciones, facturas y pagos con QuickBooks Online.
- Confirmación de que QuickBooks es la fuente oficial de bancos, tarjetas y contabilidad.

La prueba inicial se hace en Sandbox. La empresa real se conecta después de la aprobación.

## 5. Entregar a Mateo

Entrega por un gestor seguro, nunca por chat o correo normal:

- `Client ID`.
- `Client Secret`.
- Confirmación de que la aplicación fue aprobada para Production.
- Nombre exacto de la empresa de QuickBooks.
- Confirmación de que eres administradora de esa empresa.
- Verifier Token del webhook, si Intuit lo muestra o solicita.

No entregues:

- Contraseña.
- Código MFA.
- Código recibido por correo.
- Tokens copiados del navegador.

## 6. Qué hará Mateo después

1. Configurar las variables seguras del servidor.
2. Conectar primero la empresa Sandbox.
3. Probar clientes, artículos, cotizaciones, facturas y pagos.
4. Revisar errores y duplicados.
5. Conectar la empresa real con autorización de Mariana.
6. Ejecutar un piloto con pocos registros.

Los tokens OAuth los genera el proceso de autorización; Mariana no debe crearlos ni copiarlos manualmente. El CRM los guarda cifrados.

## 7. Estado actual

- La contabilidad interna del CRM ya está oculta y bloqueada.
- QuickBooks queda como la nueva pantalla contable en Administración → QuickBooks.
- Plaid sigue activo por ahora.
- No se borraron datos ni código de la contabilidad anterior.
- La conexión real de QuickBooks y el piloto siguen pendientes de los accesos de Intuit.
