"""«Eliminar» en el listado de Obras (1 dic 2026, pedido del cliente).

Es «Cancelar obra»: borrado lógico con motivo. La obra sale del listado (se ve
filtrando por «Cancelado») y su expediente queda cerrado con ese motivo."""
import pytest

from app.modules.cases import stages
from app.modules.field_ops import case_hooks
from app.shared import events as domain_events
from tests.field_helpers import approved_case_with_project, headers_for, refreshed_case


@pytest.fixture(autouse=True)
def _clean_registries():
    yield
    stages.clear_guards()
    stages.clear_effects()
    case_hooks._reset_for_tests()
    domain_events.clear_subscribers()


async def test_la_obra_eliminada_sale_del_listado_y_cierra_el_expediente(app_client, db, seeded_org,
                                                                         active_admin_user):
    case, obra = await approved_case_with_project(db, seeded_org["org"].id)
    adm = await headers_for(app_client, active_admin_user.email)
    r = await app_client.post(f"/api/v1/projects/{obra.id}/cancel", json={"reason": "Se creó por error"},
                              headers=adm)
    assert r.status_code == 200, r.text

    ids = [p["id"] for p in (await app_client.get("/api/v1/projects", headers=adm)).json()]
    assert str(obra.id) not in ids
    canceladas = (await app_client.get("/api/v1/projects?status=cancelled", headers=adm)).json()
    assert [p["cancel_reason"] for p in canceladas if p["id"] == str(obra.id)] == ["Se creó por error"]
    assert (await refreshed_case(db, case)).stage_code == "closed"
