"""Tablero por fases (pedido del cliente, 18 dic 2026): 7 columnas fijas que
agrupan las 15 etapas, con «Instalado», «Inspeccionado» y «Cobrado» aparte."""
import pytest
from sqlalchemy import select

from app.modules.cases import board_phases, stages
from app.modules.cases.models import Case
from tests.field_helpers import headers_for
from tests.test_cases_intake import PUERTA, _abrir, _clean_registries, _tech  # noqa: F401

# Etapa (y sub-estado) de cada puerta → la fase en que debe salir.
CASOS = [
    ("new_prospect", None, "prospect"),
    ("pending_approval", "returned", "approval"),
    ("on_hold", None, "approval"),
    ("permit_in_progress", None, "to_install"),
    ("ready_to_install", "install_scheduled", "to_install"),
    ("installed", None, "installed"),
    ("inspection_pending", None, "installed"),
    ("inspection_pending", "inspection_approved", "inspected"),
    ("billing_in_progress", None, "inspected"),
    ("paid", None, "paid"),
    ("closed", None, "closed"),
]


def test_cada_etapa_tiene_su_fase():
    assert set(board_phases.STAGE_PHASE) == set(stages.STAGES)
    assert board_phases.phase_of("inspection_pending", "inspection_approved") == "inspected"
    assert board_phases.phase_of("inspection_pending", None) == "installed"


async def _puertas(app_client, db, org_id, headers):
    tech = await _tech(db, org_id)
    ids = []
    for i, (etapa, sub, _) in enumerate(CASOS):
        caso = (await _abrir(app_client, headers, tech.id, address_unit=f"Spc {100 + i}"))["case"]
        fila = (await db.execute(select(Case).where(Case.id == caso["id"]))).scalar_one()
        fila.stage_code, fila.substatus_code = etapa, sub
        ids.append(caso["id"])
    await db.commit()
    return ids


async def test_el_tablero_por_fases_agrupa_y_cuenta(app_client, db, seeded_org, active_salesperson_user):
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    ids = await _puertas(app_client, db, seeded_org["org"].id, headers)
    await app_client.post("/api/v1/visits", json={**PUERTA, "address_unit": "Spc 99", "result": "not_interested"},
                          headers=headers)

    r = await app_client.get("/api/v1/case-board?group=phase", headers=headers)
    assert r.status_code == 200, r.text
    columnas = r.json()
    # Las 7 salen siempre y en orden, aunque estén vacías.
    assert [c["code"] for c in columnas] == list(board_phases.PHASES)
    por_fase = {c["code"]: c for c in columnas}
    esperado = {}
    for _, _, fase in CASOS:
        esperado[fase] = esperado.get(fase, 0) + 1
    assert {c: por_fase[c]["count"] for c in board_phases.PHASES} == {f: esperado.get(f, 0) for f in board_phases.PHASES}
    # Cada tarjeta cae en su fase y dice su etapa exacta.
    for caso_id, (etapa, sub, fase) in zip(ids, CASOS):
        tarjeta = next(t for t in por_fase[fase]["cases"] if t["id"] == caso_id)
        assert tarjeta["stage_code"] == etapa
    aprobada = next(t for t in por_fase["inspected"]["cases"] if t["stage_code"] == "inspection_pending")
    assert aprobada["stage_label"] == "Inspección aprobada"

    # La puerta cerrada en el primer toque solo sale si se pide, y en «Cerrado».
    con = {c["code"]: c for c in (await app_client.get(
        "/api/v1/case-board?group=phase&include_early_closes=true", headers=headers)).json()}
    assert con["closed"]["count"] == por_fase["closed"]["count"] + 1

    # La forma por etapa sigue igual (la usa «Mi día»).
    por_etapa = {c["code"] for c in (await app_client.get("/api/v1/case-board", headers=headers)).json()}
    assert "new_prospect" in por_etapa and "prospect" not in por_etapa


async def test_una_fase_se_pagina_sola(app_client, db, seeded_org, active_salesperson_user):
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    await _puertas(app_client, db, seeded_org["org"].id, headers)
    vistos = []
    for offset in (0, 1):
        r = await app_client.get(f"/api/v1/case-board?group=phase&phase=inspected&limit=1&offset={offset}",
                                 headers=headers)
        assert r.status_code == 200, r.text
        [columna] = r.json()
        assert columna["code"] == "inspected" and columna["count"] == 2
        vistos += [t["id"] for t in columna["cases"]]
    assert len(set(vistos)) == 2
    assert (await app_client.get("/api/v1/case-board?group=phase&phase=otra", headers=headers)).status_code == 422
    assert (await app_client.get("/api/v1/case-board?group=otra", headers=headers)).status_code == 422


async def test_el_vendedor_solo_ve_los_suyos_por_fase(app_client, db, seeded_org, active_salesperson_user,
                                                       active_admin_user):
    vendedor = await headers_for(app_client, "vendedor@acme-demo.com")
    await _puertas(app_client, db, seeded_org["org"].id, vendedor)
    admin = await headers_for(app_client, "admin@acme-demo.com")
    mios = {c["code"]: c["count"] for c in (await app_client.get(
        "/api/v1/case-board?group=phase&mine=true", headers=admin)).json()}
    assert sum(mios.values()) == 0
    todos = {c["code"]: c["count"] for c in (await app_client.get(
        "/api/v1/case-board?group=phase", headers=admin)).json()}
    assert sum(todos.values()) == len(CASOS)


@pytest.mark.parametrize("fase", board_phases.PHASES)
def test_cada_fase_tiene_traduccion(fase):
    import json
    from pathlib import Path

    en = json.loads((Path(__file__).resolve().parents[1] / "app" / "locales" / "en.json").read_text(encoding="utf-8"))
    assert board_phases.PHASE_LABELS[fase] in en
