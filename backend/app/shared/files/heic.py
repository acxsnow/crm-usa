"""Fotos HEIC/HEIF que ya se subieron sin convertir (producción, 4 dic 2026).

Antes de esa fecha el servidor aceptaba HEIC (cámara de Samsung y iPhone) pero
no lo sabía abrir: la foto quedaba guardada tal cual, sin marca de agua, y el
navegador la mostraba en negro. Desde el arreglo, lo que se sube se convierte
a JPEG con su marca (`watermark.py`). Esto convierte lo que ya estaba: evidencias
del técnico y archivos del expediente.

El original no se borra: el registro apunta al JPEG nuevo, con la marca hecha
con la ubicación y la hora que se guardaron al subirlo.
"""
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.shared.files.storage import read_bytes, save_bytes
from app.shared.files.watermark import apply_gps_watermark, jpeg_filename

HEIC_MIME = ("image/heic", "image/heif")


def _es_heic(modelo):
    return or_(modelo.mime_type.in_(HEIC_MIME), modelo.file_path.ilike("%.heic"), modelo.file_path.ilike("%.heif"))


async def convert_existing(db: AsyncSession, *, apply: bool = False, organization_id=None) -> list[dict]:
    """Lo que hay por convertir (y, con `apply`, lo convierte). Devuelve una fila
    por archivo con su resultado: `converted`, `pending` o `failed`."""
    from app.modules.cases.models import CaseFile
    from app.modules.field_ops.models import Evidence

    filas = []
    for modelo, carpeta in ((Evidence, "evidence"), (CaseFile, "cases")):
        stmt = select(modelo).where(_es_heic(modelo))
        if hasattr(modelo, "deleted_at"):
            stmt = stmt.where(modelo.deleted_at.is_(None))
        if organization_id is not None:
            stmt = stmt.where(modelo.organization_id == organization_id)
        for f in (await db.execute(stmt)).scalars().all():
            fila = {"tipo": carpeta, "id": str(f.id), "archivo": f.file_path, "resultado": "pending"}
            if apply:
                try:
                    datos = apply_gps_watermark(read_bytes(f.file_path), latitude=f.latitude,
                                                longitude=f.longitude, captured_at=f.captured_at)
                    subcarpeta = f.file_path.split("/", 1)[1].rsplit("/", 1)[0] if "/" in f.file_path else carpeta
                    f.file_path = save_bytes(organization_id=f.organization_id, subfolder=subcarpeta,
                                             filename=jpeg_filename(f.original_filename, "foto"), data=datos)
                    f.mime_type, f.size_bytes, f.watermarked = "image/jpeg", len(datos), True
                    fila.update(resultado="converted", nuevo=f.file_path)
                except Exception as exc:  # un archivo dañado no frena a los demás
                    fila.update(resultado="failed", error=str(exc)[:200])
            filas.append(fila)
    if apply:
        await db.commit()
    return filas
