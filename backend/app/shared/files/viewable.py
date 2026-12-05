"""Adjuntos de oficina (factura, gasto, proveedor, bodega): si llega una foto
HEIC/HEIF del celular, se guarda como JPEG para que el navegador la muestre
(si no, sale en negro). Solo para que la imagen se vea: sin marca de agua GPS."""
import io

from PIL import Image, ImageOps

from app.shared.files.validation import sniff_mime
from app.shared.files.watermark import jpeg_filename  # también registra el abridor HEIC de pillow-heif

MAX_IMAGE_PIXELS = 40_000_000  # ~40 MP: frena bombas de descompresión


def to_viewable_jpeg(data: bytes, filename: str | None) -> tuple[bytes, str | None, str | None]:
    """(bytes, mime, nombre). Si no es HEIC o falla la conversión, devuelve
    `(data, None, None)` y quien llama conserva su tipo y nombre ya validados."""
    if sniff_mime(data) != "heic":
        return data, None, None
    Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
    try:
        abierta = Image.open(io.BytesIO(data))
        if abierta.width * abierta.height > MAX_IMAGE_PIXELS:  # antes de decodificar
            return data, None, None
        img = ImageOps.exif_transpose(abierta).convert("RGB")
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=85)
    except Exception:
        return data, None, None
    return buf.getvalue(), "image/jpeg", jpeg_filename(filename, "archivo")
