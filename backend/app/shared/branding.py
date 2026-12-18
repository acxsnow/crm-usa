"""Datos de la empresa en los documentos (pedido del cliente, 17 dic 2026).

El acta salía con «Demo Organization» y sin logo. Los datos viven en la
organización (`name`, `primary_address`, `contact_phone`, `contact_email`,
`license_number`, `logo_path`) y se llenan en «Datos de la empresa»; aquí está
lo que comparten los PDF (acta, factura y reporte de nómina):

- `normalize_logo`: el logo subido se guarda como PNG de máximo 800 px, para que
  pese poco y cualquier PDF lo pueda dibujar.
- `company_info`: lo que va en el encabezado, sacado de la organización.
- `logo_flowable`: el logo listo para ReportLab, o None si no hay o no se lee
  (un logo dañado nunca impide generar el documento).
"""
import io
import logging
from dataclasses import dataclass

from PIL import Image, UnidentifiedImageError

from app.shared.errors import InvalidInputError

logger = logging.getLogger(__name__)

LOGO_MAX_BYTES = 5 * 1024 * 1024
LOGO_MAX_SIDE = 800
LOGO_MIME_TYPES = {"image/png", "image/jpeg", "image/jpg", "image/webp", "image/heic", "image/heif"}
# Un logo de 25 000 x 25 000 px descomprimido agota la memoria: tope razonable.
_MAX_PIXELS = 40_000_000


def normalize_logo(data: bytes) -> bytes:
    """PNG con transparencia, lado mayor de máximo 800 px."""
    Image.MAX_IMAGE_PIXELS = _MAX_PIXELS
    try:
        from app.shared.files import watermark  # noqa: F401  (registra el abridor de HEIC)
    except Exception:  # pragma: no cover - sin pillow-heif el HEIC simplemente no abre
        pass
    try:
        with Image.open(io.BytesIO(data)) as img:
            img.load()
            img = img.convert("RGBA")
            img.thumbnail((LOGO_MAX_SIDE, LOGO_MAX_SIDE))
            salida = io.BytesIO()
            img.save(salida, format="PNG", optimize=True)
            return salida.getvalue()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise InvalidInputError("No se pudo leer la imagen del logo. Sube un PNG o JPG.",
                                code="invalid_logo") from exc


@dataclass(frozen=True)
class CompanyInfo:
    name: str
    address: str | None = None
    phone: str | None = None
    email: str | None = None
    license_number: str | None = None
    logo_path: str | None = None

    def contact_lines(self) -> list[str]:
        """Dirección, teléfono · correo y licencia, sin renglones vacíos."""
        lineas = []
        if self.address:
            lineas.append(self.address)
        contacto = " · ".join(x for x in (self.phone, self.email) if x)
        if contacto:
            lineas.append(contacto)
        if self.license_number:
            from app.shared.i18n import t
            lineas.append(f"{t('Licencia')} {self.license_number}")
        return lineas


def company_info(org) -> CompanyInfo:
    if org is None:
        return CompanyInfo(name="")
    return CompanyInfo(
        name=org.name or "", address=org.primary_address, phone=org.contact_phone,
        email=org.contact_email, license_number=getattr(org, "license_number", None),
        logo_path=getattr(org, "logo_path", None),
    )


def logo_flowable(logo_path: str | None, *, max_width: float, max_height: float):
    """El logo como imagen de ReportLab ajustada a la caja, o None."""
    if not logo_path:
        return None
    try:
        from reportlab.platypus import Image as RLImage

        from app.shared.files.storage import absolute_path

        ruta = absolute_path(logo_path)
        with Image.open(ruta) as img:
            ancho, alto = img.size
        escala = min(max_width / ancho, max_height / alto)
        return RLImage(str(ruta), width=ancho * escala, height=alto * escala)
    except Exception:  # un logo que no se lee no frena el documento
        logger.warning("No se pudo dibujar el logo %s", logo_path, exc_info=True)
        return None


def company_block(company: CompanyInfo, *, width: float, logo_height: float = 0.8 * 72, title: str | None = None,
                  name_size: int = 12, text_size: float = 8.5):
    """Logo a la izquierda y nombre con datos de contacto a su lado, como una
    tabla de ReportLab; None si no hay nada que mostrar."""
    from xml.sax.saxutils import escape

    from reportlab.lib import colors
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.platypus import Paragraph, Table, TableStyle

    if not company.name and not company.logo_path:
        return None
    # Sin el espacio antes de cada párrafo que trae BodyText: el bloque queda compacto.
    base = ParagraphStyle("company-base", parent=getSampleStyleSheet()["BodyText"], spaceBefore=0, spaceAfter=0)
    nombre = ParagraphStyle("company-name", parent=base, fontName="Helvetica-Bold", fontSize=name_size,
                            leading=name_size + 3, textColor=colors.HexColor("#111827"))
    datos = ParagraphStyle("company-data", parent=base, fontSize=text_size, leading=text_size + 2.5,
                           textColor=colors.HexColor("#4b5563"))
    texto = []
    if title:
        # El título del documento junto al logo: ahorra un renglón y el acta cabe en una hoja.
        texto.append(Paragraph(escape(title), ParagraphStyle(
            "company-title", parent=base, fontName="Helvetica-Bold", fontSize=17, leading=21, spaceAfter=3,
            textColor=colors.HexColor("#111827"))))
    if company.name:
        texto.append(Paragraph(escape(company.name), nombre))
    texto += [Paragraph(escape(linea), datos) for linea in company.contact_lines()]
    logo = logo_flowable(company.logo_path, max_width=logo_height * 1.6, max_height=logo_height)
    if logo is None:
        fila, anchos = [texto], [width]
    else:
        ancho_logo = logo.drawWidth + 10
        fila, anchos = [logo, texto], [ancho_logo, width - ancho_logo]
    tabla = Table([fila], colWidths=anchos, hAlign="LEFT")
    tabla.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))
    return tabla
