# Espacio en disco por las evidencias (5 dic 2026, José, para Mateo)

## Qué cambió

- En el paso 5 de la obra («Evidencias de la instalación», `ProjectEvidencePanel.tsx`) ahora se suben **varios archivos a la vez**, uno detrás de otro.
- El tope por obra pasa de 200 a **500 archivos** (`field_ops/service.MAX_EVIDENCE_PER_PROJECT`, igual a `pagination.MAX_LIMIT`). Incluye las fotos del checklist.
- Cada archivo sigue con tope de 15 MB. El checklist sigue con 10 por línea.
- Lo pidió Mariana el 5 dic: «que se puedan subir bastantes cosas para que complementen los documentos adicionales de los otros programas».

## Cuánto pesa cada cosa

- **Fotos:** desde el 4 dic el celular las reduce antes de subirlas (`lib/shrinkImage.ts`: 2560 px, JPEG 85 %) y quedan en 0,5 a 1 MB. Las HEIC de Android llegan sin reducir y el servidor las convierte a JPEG. Del archivo HEIC original queda una copia.
- **PDF y videos:** no se reducen; llegan hasta 15 MB cada uno.
- **Obra típica:** de 40 a 60 fotos más algunos PDF, entre **40 y 80 MB**.
- **Peor caso por obra:** 500 archivos × 15 MB = **7,5 GB**. No es realista, pero hoy nada lo impide.

## Estado del disco

- La API tiene 20 GB y la migración de CompanyCam ocupa cerca de 11 GB.
- Quedan unos **9 GB libres**, menos lo que ocupen la caché `/app/storage/companycam_export` y los originales HEIC.
- Con 100 obras al mes de unos 50 MB son unos **5 GB al mes**: el disco se llena en **1 o 2 meses**, y antes si suben videos.

## Qué hacer, en orden

1. Medir en la Shell de la API: `df -h /app/storage` y `du -sh /app/storage/*`.
2. Borrar la caché de CompanyCam (`/app/storage/companycam_export`). Ya estaba pendiente y además guarda datos personales.
3. Poner una alerta en Render cuando el disco pase del 80 %.
4. Poner un tope de MB por obra (por ejemplo 1 GB) además del de cantidad, para que una sola obra no pueda llenar el disco. Va en `field_ops/service.py`, junto a `MAX_EVIDENCE_PER_PROJECT`.
5. Antes de producción, decidir dónde se guardan los archivos (en CLAUDE.md sigue «por definir»):

   | Opción | Costo aproximado | Límite |
   |---|---|---|
   | Almacenamiento de objetos: Cloudflare R2 o S3 | 0,015 a 0,023 USD por GB al mes | Ninguno fijo |
   | Seguir ampliando el disco de Render | Cerca de 0,25 USD por GB al mes | El tamaño del disco |

   Todo pasa por `app/shared/files/storage.py`, así que el cambio se hace en un solo lugar.
6. Comprimir los videos en el celular, o bajar su tope si no hace falta tanto.
