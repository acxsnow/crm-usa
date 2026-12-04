"""Fotos HEIC/HEIF de la cámara (producción, 4 dic 2026): se guardaban tal cual
y el navegador las mostraba en negro. Ahora se convierten a JPEG con su marca."""
import io
import uuid

from PIL import Image

from app.modules.field_ops.models import Evidence
from app.shared.files.heic import convert_existing
from app.shared.files.storage import read_bytes, save_bytes
from tests.field_helpers import approved_case_with_project, headers_for

API = "/api/v1"


def heic_bytes() -> bytes:
    import pillow_heif

    pillow_heif.register_heif_opener()
    buf = io.BytesIO()
    Image.new("RGB", (160, 120), color=(200, 30, 30)).save(buf, format="HEIF")
    return buf.getvalue()


async def test_la_foto_heic_del_tecnico_queda_en_jpeg_con_marca(app_client, db, seeded_org, active_admin_user):
    _, project = await approved_case_with_project(db, seeded_org["org"].id)
    admin = await headers_for(app_client, active_admin_user.email)

    r = await app_client.post(f"{API}/projects/{project.id}/evidence", headers=admin,
                              files={"file": ("20261204_094512.heic", heic_bytes(), "image/heif")},
                              data={"category": "additional_photo", "latitude": "34.05", "longitude": "-118.24"})
    assert r.status_code == 201, r.text
    cuerpo = r.json()
    assert cuerpo["mime_type"] == "image/jpeg" and cuerpo["watermarked"] is True

    archivo = await app_client.get(f"{API}/evidence/{cuerpo['id']}/file", headers=admin)
    assert archivo.status_code == 200
    assert archivo.headers["content-type"] == "image/jpeg"
    assert archivo.content[:3] == b"\xff\xd8\xff"  # JPEG
    assert Image.open(io.BytesIO(archivo.content)).size == (160, 120)


async def test_las_fotos_heic_que_ya_estaban_se_convierten(db, seeded_org, active_admin_user):
    org_id = seeded_org["org"].id
    _, project = await approved_case_with_project(db, org_id)
    ruta = save_bytes(organization_id=org_id, subfolder=f"projects/{project.id}/evidence",
                      filename="vieja.heic", data=heic_bytes())
    vieja = Evidence(organization_id=org_id, project_id=project.id, category="additional_photo", file_path=ruta,
                     original_filename="vieja.heic", mime_type="image/heif", size_bytes=1,
                     latitude=34.05, longitude=-118.24, uploaded_by_user_id=uuid.uuid4())
    db.add(vieja)
    await db.commit()

    plan = await convert_existing(db, organization_id=org_id)
    assert [f["resultado"] for f in plan if f["id"] == str(vieja.id)] == ["pending"]

    hecho = await convert_existing(db, apply=True, organization_id=org_id)
    assert [f["resultado"] for f in hecho if f["id"] == str(vieja.id)] == ["converted"]
    await db.refresh(vieja)
    assert vieja.mime_type == "image/jpeg" and vieja.watermarked and vieja.file_path.endswith(".jpg")
    assert read_bytes(vieja.file_path)[:3] == b"\xff\xd8\xff"
    assert read_bytes(ruta)  # el original no se borra
    # Una segunda pasada ya no encuentra nada.
    assert not [f for f in await convert_existing(db, organization_id=org_id) if f["id"] == str(vieja.id)]
