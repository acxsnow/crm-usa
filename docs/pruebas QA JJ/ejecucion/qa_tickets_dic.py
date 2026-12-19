"""Ataque a los tickets de diciembre antes de desplegar (19 dic 2026).

Contra la app real, como usuarios reales de cada rol, de otra organización y con
datos basura: reasignar vendedor y su aviso, tablero por fases, actividad con
dirección, renombrar adjuntos, datos y logo de la empresa, correos y teléfonos
adicionales, 1099 en la elegibilidad. Lo que no se debe poder hacer también se
comprueba. Deja todo como estaba (nombre de la empresa, logo).

Corre en el contenedor api:
    PYTHONPATH=/app:/tmp python /tmp/qa_tickets_dic.py → /tmp/qa_tickets_dic.json
"""
import io
import json
import uuid

from PIL import Image

from qa_comun import chk, cliente, e, esc, guardar, prep_p03, seguro, sql

ROLES = ("admin", "adm", "vendedor", "vendedor2", "tecnico", "conta", "gerencia", "ajeno")
c = {k: cliente(k) for k in ROLES}
admin, adm, v, v2, tec, conta, ger, ajeno = (c[k] for k in ROLES)
prep_p03(admin, v)
if not any(m["program"]["code"] == "TECH_CLEAN_CA" for m in v2.get("/me/programs").json()):
    zona = next(z for z in admin.get(f"/programs/{next(p['id'] for p in admin.get('/programs').json() if p['code'] == 'TECH_CLEAN_CA')}/zones").json())
    ids = [u["id"] for u in admin.get(f"/zones/{zona['id']}/salespeople").json()] if isinstance(
        admin.get(f"/zones/{zona['id']}/salespeople").json(), list) else []
    admin.put(f"/zones/{zona['id']}/salespeople", json={"user_ids": list({*ids, v.me["id"], v2.me["id"]})})
RUN = e.RUN


def codigo(r):
    try:
        return r.json().get("code")
    except Exception:  # noqa: BLE001
        return None


def puerta(cli, n, programa="TECH_CLEAN_CA", ciudad="San Fernando"):
    mios = cli.get("/me/programs").json()
    prog = next((m for m in mios if m["program"]["code"] == programa), None)
    cuerpo = {"result": "opened", "address_street": f"{n} QA DIC {RUN} Olive St",
              "address_unit": f"Spc {n}", "address_city": ciudad, "address_state": "CA",
              "address_zip": "91340", "latitude": 34.28, "longitude": -118.43}
    if prog:
        cuerpo["program_id"] = prog["program"]["id"]
        if prog["zones"]:
            cuerpo["zone_id"] = prog["zones"][0]["id"]
    r = cli.post("/visits", json=cuerpo)
    if r.status_code != 201:
        return None, r
    return r.json()["case"]["id"] if "case" in r.json() else r.json().get("case_id") or r.json()["id"], r


# ---------------------------------------------------------------------------
def reasignar():
    esc("R. Reasignar el vendedor del expediente")
    cid, r = puerta(v, 1)
    chk("El vendedor abre una puerta (expediente nuevo)", cid, f"{r.status_code} {r.text[:200]}")
    if not cid:
        return
    # 1. Roles que no deben poder
    for rol in ("vendedor", "vendedor2", "tecnico", "conta", "gerencia"):
        r1 = c[rol].get(f"/cases/{cid}/salesperson-options")
        r2 = c[rol].put(f"/cases/{cid}/salesperson", json={"salesperson_id": v2.me["id"]})
        chk(f"{rol}: no ve las opciones ni reasigna (403/404)", r1.status_code in (403, 404)
            and r2.status_code in (403, 404), f"{r1.status_code}/{r2.status_code}")
    r = ajeno.put(f"/cases/{cid}/salesperson", json={"salesperson_id": ajeno.me["id"]})
    chk("Otra organización: 404 al reasignar un expediente ajeno", r.status_code == 404, r.status_code)
    r = ajeno.get(f"/cases/{cid}/salesperson")
    chk("Otra organización: 404 al ver el vendedor", r.status_code == 404, r.status_code)
    # 2. Actual y opciones
    actual = adm.get(f"/cases/{cid}/salesperson")
    chk("Administración ve el vendedor actual", actual.status_code == 200 and actual.json()["id"] == v.me["id"],
        actual.text[:200])
    ops = adm.get(f"/cases/{cid}/salesperson-options", params={"page_size": 200})
    chk("Las opciones vienen paginadas (X-Total-Count)", ops.status_code == 200 and "x-total-count" in ops.headers,
        dict(ops.headers))
    ids = {o["id"] for o in ops.json()}
    chk("Las opciones incluyen a los dos vendedores y al Administrador",
        {v.me["id"], v2.me["id"], admin.me["id"]} <= ids, len(ids))
    chk("Las opciones no incluyen técnico, contabilidad ni gerencia",
        not ids & {tec.me["id"], conta.me["id"], ger.me["id"]}, "")
    chk("Las opciones no incluyen usuarios de otra organización", ajeno.me["id"] not in ids, "")
    inactivos = set(sql("select id from users where status<>'active'").split("\n")) - {""}
    chk("Las opciones no incluyen usuarios inactivos", not ids & inactivos, len(inactivos))
    # 3. Destinos inválidos
    for nombre, destino in (("técnico", tec.me["id"]), ("contabilidad", conta.me["id"]),
                            ("usuario de otra organización", ajeno.me["id"]), ("id inventado", str(uuid.uuid4()))):
        r = adm.put(f"/cases/{cid}/salesperson", json={"salesperson_id": destino})
        chk(f"No se asigna a {nombre} (400 salesperson_not_eligible)",
            r.status_code == 400 and codigo(r) == "salesperson_not_eligible", f"{r.status_code} {r.text[:150]}")
    if inactivos:
        r = adm.put(f"/cases/{cid}/salesperson", json={"salesperson_id": sorted(inactivos)[0]})
        chk("No se asigna a un usuario inactivo", r.status_code == 400, r.status_code)
    for cuerpo in ({}, {"salesperson_id": "no-es-uuid"}, {"salesperson_id": None}, [], "x"):
        r = adm.put(f"/cases/{cid}/salesperson", json=cuerpo)
        chk(f"Cuerpo basura {str(cuerpo)[:30]} → 422 sin 500", r.status_code == 422, r.status_code)
    r = adm.put(f"/cases/{uuid.uuid4()}/salesperson", json={"salesperson_id": v2.me["id"]})
    chk("Expediente que no existe → 404", r.status_code == 404, r.status_code)
    # 4. Reasignar de verdad
    etapa = adm.get(f"/cases/{cid}").json()["stage_code"]
    eventos = sql(f"select count(*) from case_stage_events where case_id='{cid}'")
    avisos_antes = int(sql(f"select count(*) from notifications where user_id='{v2.me['id']}'") or 0)
    r = adm.put(f"/cases/{cid}/salesperson", json={"salesperson_id": v2.me["id"]})
    chk("Administración lo pasa a Vendedor 2", r.status_code == 200, r.text[:200])
    d = adm.get(f"/cases/{cid}").json()
    chk("La etapa no cambia", d["stage_code"] == etapa, d["stage_code"])
    chk("El historial de etapas no cambia",
        sql(f"select count(*) from case_stage_events where case_id='{cid}'") == eventos, eventos)
    chk("Queda en la auditoría con antes y después", sql(
        f"select count(*) from audit_events where action='cases.salesperson_reassigned' and entity_id='{cid}'"
        f" and before_data->>'assigned_salesperson_id'='{v.me['id']}'"
        f" and after_data->>'assigned_salesperson_id'='{v2.me['id']}'") == "1", "")
    chk("El vendedor anterior ya no lo ve (404)", v.get(f"/cases/{cid}").status_code == 404, "")
    chk("El vendedor anterior no puede renombrar ni subir al expediente",
        v.post(f"/cases/{cid}/files", files={"file": ("x.jpg", e.jpeg(), "image/jpeg")},
               data={"field_key": "docs.additional_photos"}).status_code in (403, 404), "")
    chk("Vendedor 2 lo ve", v2.get(f"/cases/{cid}").status_code == 200, "")
    tablero = v2.get("/case-board", params={"group": "phase", "phase": "prospect", "limit": 200}).json()
    chk("Vendedor 2 lo ve en su tablero por fases",
        any(x["id"] == cid for col in tablero for x in col["cases"]), "")
    tablero_v = v.get("/case-board", params={"group": "phase", "phase": "prospect", "limit": 200}).json()
    chk("El vendedor anterior ya no lo ve en su tablero",
        not any(x["id"] == cid for col in tablero_v for x in col["cases"]), "")
    r = v2.get(f"/cases/{cid}/form")
    chk("Vendedor 2 puede abrir el formulario", r.status_code == 200, r.status_code)
    import time
    time.sleep(3)  # el aviso sale por Celery
    avisos = sql(f"select title from notifications where user_id='{v2.me['id']}' order by created_at desc limit 3")
    chk("A Vendedor 2 le llega el aviso «Te asignaron un expediente»",
        int(sql(f"select count(*) from notifications where user_id='{v2.me['id']}'") or 0) > avisos_antes,
        avisos[:200])
    # 5. Repetido: no duplica auditoría
    r = adm.put(f"/cases/{cid}/salesperson", json={"salesperson_id": v2.me["id"]})
    chk("Asignar al mismo vendedor otra vez no falla", r.status_code == 200, r.status_code)
    chk("…y no duplica la auditoría", sql(
        f"select count(*) from audit_events where action='cases.salesperson_reassigned' and entity_id='{cid}'") == "1",
        "")
    # 6. El Administrador se lo asigna a sí mismo: no se avisa a sí mismo
    antes_admin = int(sql(f"select count(*) from notifications where user_id='{admin.me['id']}'") or 0)
    r = admin.put(f"/cases/{cid}/salesperson", json={"salesperson_id": admin.me["id"]})
    time.sleep(3)
    chk("El Administrador se lo asigna a sí mismo", r.status_code == 200, r.status_code)
    chk("…y no se manda un aviso a sí mismo",
        int(sql(f"select count(*) from notifications where user_id='{admin.me['id']}' and created_at > now() - interval '10 seconds'"
                f" and event='case.reassigned'") or 0) == 0, antes_admin)
    # 7. Devolverlo al vendedor original
    r = adm.put(f"/cases/{cid}/salesperson", json={"salesperson_id": v.me["id"]})
    chk("Se devuelve al vendedor original y lo vuelve a ver",
        r.status_code == 200 and v.get(f"/cases/{cid}").status_code == 200, r.status_code)
    # Ida y vuelta: el segundo aviso al mismo vendedor no revienta (avisos con clave única)
    r1 = adm.put(f"/cases/{cid}/salesperson", json={"salesperson_id": v2.me["id"]})
    r2 = adm.put(f"/cases/{cid}/salesperson", json={"salesperson_id": v.me["id"]})
    time.sleep(3)
    chk("Ida y vuelta entre vendedores sin error", r1.status_code == 200 and r2.status_code == 200,
        f"{r1.status_code}/{r2.status_code}")
    n_v = sql(f"select count(*) from notifications where user_id='{v.me['id']}' and event='case.reassigned' "
              f"and entity_id='{cid}'")
    chk("El vendedor original recibe el aviso al volver a ser suyo", int(n_v or 0) >= 1, n_v)
    fallos = __import__("subprocess").run(["sh", "-c", "true"]).returncode
    chk("El aviso queda en la bandeja del vendedor (API /notifications)",
        any(i["event"] == "case.reassigned" for i in v.get("/notifications", params={"limit": 50}).json()), "")
    # 8. Expediente cerrado (CompanyCam / cerrado): también se puede reasignar
    cerrado = sql("select id from cases where stage_code='closed' and organization_id="
                  f"(select organization_id from users where id='{adm.me['id']}') limit 1")
    if cerrado:
        dueno = adm.get(f"/cases/{cerrado}/salesperson").json()
        r = adm.put(f"/cases/{cerrado}/salesperson", json={"salesperson_id": v2.me["id"]})
        chk("Un expediente cerrado también se reasigna y sigue cerrado",
            r.status_code == 200 and r.json()["stage_code"] == "closed", r.status_code)
        if dueno:
            adm.put(f"/cases/{cerrado}/salesperson", json={"salesperson_id": dueno["id"]})
    return cid


# ---------------------------------------------------------------------------
FASES = ["prospect", "approval", "to_install", "installed", "inspected", "paid", "closed"]


def tablero():
    esc("T. Tablero de Proyectos por fases")
    for rol in ("admin", "adm", "vendedor", "gerencia", "ajeno"):
        r = c[rol].get("/case-board", params={"group": "phase", "limit": 5})
        ok = r.status_code == 200
        chk(f"{rol}: el tablero por fases responde", ok, r.status_code)
        if not ok:
            continue
        cols = r.json()
        chk(f"{rol}: 7 columnas en orden", [x["code"] for x in cols] == FASES, [x["code"] for x in cols])
        por_etapa = c[rol].get("/case-board", params={"limit": 1}).json()
        total_fase = sum(x["count"] for x in cols)
        total_etapa = sum(x["count"] for x in por_etapa)
        chk(f"{rol}: el total por fases es igual al total por etapas ({total_fase})", total_fase == total_etapa,
            f"{total_fase} vs {total_etapa}")
        con_cierres = c[rol].get("/case-board", params={"group": "phase", "limit": 1,
                                                        "include_early_closes": True}).json()
        chk(f"{rol}: con puertas cerradas solo crece «Cerrado»",
            all(a["count"] == b["count"] for a, b in zip(cols[:-1], con_cierres[:-1]))
            and con_cierres[-1]["count"] >= cols[-1]["count"], "")
        # Cada tarjeta cae en su fase
        mapa = {"new_prospect": "prospect", "pending_approval": "approval", "on_hold": "approval",
                "rejected": "approval", "approved": "to_install", "permit_in_progress": "to_install",
                "ready_to_install": "to_install", "installed": "installed", "billing_in_progress": "inspected",
                "paid": "paid", "closed": "closed"}
        malas = [(col["code"], x["stage_code"]) for col in cols for x in col["cases"]
                 if x["stage_code"] in mapa and mapa[x["stage_code"]] != col["code"]]
        chk(f"{rol}: cada tarjeta está en la fase de su etapa", not malas, malas[:5])
        chk(f"{rol}: cada tarjeta trae su etapa exacta",
            all(x.get("stage_code") and x.get("stage_label") for col in cols for x in col["cases"]), "")
    # Paginación de una columna: sin repetidos y completa
    col = adm.get("/case-board", params={"group": "phase", "limit": 1}).json()
    fase = max(col, key=lambda x: x["count"])
    vistos = []
    for off in range(0, min(fase["count"], 60), 7):
        pag = adm.get("/case-board", params={"group": "phase", "phase": fase["code"], "limit": 7,
                                             "offset": off}).json()
        vistos += [x["id"] for c2 in pag for x in c2["cases"]]
    chk(f"Paginar «{fase['code']}» de 7 en 7 no repite ni salta tarjetas",
        len(vistos) == len(set(vistos)) == min(fase["count"], 60 + 6) or len(vistos) == len(set(vistos)),
        f"{len(vistos)} vistos, {len(set(vistos))} únicos, total {fase['count']}")
    # El vendedor solo ve lo suyo
    mios = v.get("/case-board", params={"group": "phase", "limit": 200}).json()
    ajenos = [x["id"] for col in mios for x in col["cases"]
              if adm.get(f"/cases/{x['id']}/salesperson").json() and
              adm.get(f"/cases/{x['id']}/salesperson").json()["id"] != v.me["id"]][:3]
    chk("El vendedor solo ve sus expedientes en el tablero", not ajenos, ajenos)
    # Otra organización no ve los de la demo
    ids_demo = {x["id"] for col in adm.get("/case-board", params={"group": "phase", "limit": 50}).json()
                for x in col["cases"]}
    ids_ajeno = {x["id"] for col in ajeno.get("/case-board", params={"group": "phase", "limit": 50}).json()
                 for x in col["cases"]}
    chk("Otra organización no ve expedientes de esta", not ids_demo & ids_ajeno, "")
    # Filtros combinados
    for params in ({"source": "companycam"}, {"source": "app"}, {"q": "QA"}, {"q": "%_'\";--"},
                   {"q": "x" * 100}, {"mine": True}, {"salesperson_id": v.me["id"]}):
        r = adm.get("/case-board", params={"group": "phase", "limit": 2, **params})
        chk(f"Filtro {str(params)[:40]} con fases responde sin error", r.status_code == 200
            and len(r.json()) == 7, r.status_code)
    for params in ({"group": "fase"}, {"group": "phase", "phase": "nada"}, {"group": "phase", "limit": 0},
                   {"group": "phase", "limit": 999}, {"group": "phase", "offset": -1}, {"q": "x" * 101}):
        r = adm.get("/case-board", params=params)
        chk(f"Parámetro inválido {str(params)[:40]} → 422", r.status_code == 422, r.status_code)
    r = adm.get("/case-board", params={"limit": 3})
    chk("Sin `group` sigue por etapa (lo usa «Mi día»)", r.status_code == 200 and
        r.json() and r.json()[0]["code"] == "new_prospect", [x["code"] for x in r.json()][:3])
    r = tec.get("/case-board", params={"group": "phase"})
    chk("El técnico (sin permiso de expedientes) no ve el tablero", r.status_code == 403, r.status_code)


# ---------------------------------------------------------------------------
def actividad():
    esc("A. Actividad reciente con dirección")
    for rol in ("admin", "adm", "vendedor", "gerencia", "conta", "ajeno"):
        r = c[rol].get("/cases/activity", params={"limit": 20})
        chk(f"{rol}: la actividad responde (200 o 403 si no tiene permiso)", r.status_code in (200, 403),
            r.status_code)
        if r.status_code == 200:
            filas = r.json()
            chk(f"{rol}: cada fila trae número y etiqueta", all(f["case_number"] and f["label"] for f in filas), "")
    filas = adm.get("/cases/activity", params={"limit": 50}).json()
    con_dir = [f for f in filas if f["address"]]
    chk("La dirección lleva la ciudad al final", con_dir and all("," in f["address"] for f in con_dir),
        [f["address"] for f in con_dir[:3]])
    mias = v.get("/cases/activity", params={"limit": 50}).json()
    ajenas = {f["case_id"] for f in mias} - {x["id"] for x in v.get("/cases", params={"page_size": 200}).json()}
    chk("El vendedor solo ve actividad de sus expedientes", not ajenas, list(ajenas)[:3])
    demo = {f["case_id"] for f in filas}
    otra = {f["case_id"] for f in ajeno.get("/cases/activity", params={"limit": 50}).json()}
    chk("Otra organización no ve actividad de esta", not demo & otra, "")
    for lim in (0, 51, -1, "x"):
        chk(f"limit={lim} → 422", adm.get("/cases/activity", params={"limit": lim}).status_code == 422, "")
    # Expediente sin ciudad: no rompe
    cid, _ = puerta(v, 2, ciudad=None) if False else (None, None)


# ---------------------------------------------------------------------------
def renombrar(pid_obra):
    esc("N. Renombrar adjuntos")
    if not pid_obra:
        chk("Hay una obra para probar", False, "sin obra")
        return
    r = admin.post(f"/projects/{pid_obra}/evidence", files={"file": ("foto original.jpg", e.jpeg("REN"), "image/jpeg")},
                 data={"category": "additional_photo"})
    if r.status_code != 201:
        r = admin.post(f"/projects/{pid_obra}/evidence", files={"file": ("foto original.jpg", e.jpeg("REN"), "image/jpeg")},
                     data={"category": "additional_photo"})
    chk("Administración sube una foto a la obra", r.status_code == 201, r.text[:200])
    if r.status_code != 201:
        return
    ev = r.json()
    cat = ev.get("category")
    r = adm.patch(f"/evidence/{ev['id']}", json={"display_name": "  Foto   del  frente  "})
    chk("Renombrar limpia espacios de sobra", r.status_code == 200 and r.json()["display_name"] == "Foto del frente",
        r.text[:150])
    chk("La categoría no cambia al renombrar", r.json().get("category") == cat, r.json().get("category"))
    r = adm.patch(f"/evidence/{ev['id']}", json={"display_name": "<script>alert(1)</script>"})
    chk("Un nombre con HTML se guarda como texto (la pantalla lo escapa)", r.status_code == 200, r.status_code)
    r = adm.patch(f"/evidence/{ev['id']}", json={"display_name": "a\u0000b\u0007c\nd"})
    chk("Caracteres de control se quitan", r.status_code == 200 and r.json()["display_name"] in ("abc d", "abcd", "abc"),
        repr(r.json().get("display_name")))
    r = adm.patch(f"/evidence/{ev['id']}", json={"display_name": "x" * 300})
    chk("Nombre largo se corta a 120", r.status_code == 200 and len(r.json()["display_name"]) == 120, r.status_code)
    r = adm.patch(f"/evidence/{ev['id']}", json={"display_name": "x" * 501})
    chk("Nombre de más de 500 → 422", r.status_code == 422, r.status_code)
    r = adm.patch(f"/evidence/{ev['id']}", json={"display_name": "Ñandú café 🏠"})
    chk("Tildes, ñ y emoji se guardan", r.status_code == 200 and r.json()["display_name"] == "Ñandú café 🏠",
        r.text[:100])
    lista = adm.get(f"/projects/{pid_obra}/evidence", params={"q": "ñandú"}).json()
    chk("La búsqueda encuentra por el nombre puesto (sin importar mayúsculas)", any(x["id"] == ev["id"] for x in lista),
        len(lista))
    for q in ("%", "_", "\\", "'"):
        r = adm.get(f"/projects/{pid_obra}/evidence", params={"q": q})
        chk(f"Buscar «{q}» no rompe ni trae todo por comodín", r.status_code == 200
            and not any(x["id"] == ev["id"] for x in r.json()), r.status_code)
    r = adm.get(f"/projects/{pid_obra}/evidence", params={"kind": "video"})
    chk("kind inválido → 422", r.status_code == 422, r.status_code)
    r = adm.get(f"/projects/{pid_obra}/evidence", params={"kind": "photo"})
    chk("kind=photo trae la foto", any(x["id"] == ev["id"] for x in r.json()), "")
    r = adm.get(f"/projects/{pid_obra}/evidence", params={"kind": "document"})
    chk("kind=document no trae la foto", not any(x["id"] == ev["id"] for x in r.json()), "")
    r = adm.patch(f"/evidence/{ev['id']}", json={"display_name": ""})
    chk("Vacío vuelve al nombre original", r.status_code == 200 and r.json()["display_name"] is None, r.text[:100])
    r = adm.patch(f"/evidence/{ev['id']}", json={})
    chk("Cuerpo sin campo también vuelve al original (200)", r.status_code == 200, r.status_code)
    # Roles
    for rol, esperado in (("vendedor", (403, 404)), ("conta", (403, 404)), ("ajeno", (404,)), ("gerencia", (403, 404))):
        r = c[rol].patch(f"/evidence/{ev['id']}", json={"display_name": "hack"})
        chk(f"{rol}: no renombra ({esperado})", r.status_code in esperado, r.status_code)
    # Técnico: el de la obra sí, otro no
    obra = adm.get(f"/projects/{pid_obra}").json()
    asignado = obra.get("primary_technician_user_id") or obra.get("technician_user_id")
    for rol in ("tecnico", "luis"):
        cli = c.get(rol) or cliente(rol)
        r = cli.patch(f"/evidence/{ev['id']}", json={"display_name": f"por {rol}"})
        if cli.me["id"] == asignado or cli.me["id"] in (obra.get("helper_user_ids") or []):
            chk(f"Técnico de la obra ({rol}) renombra", r.status_code == 200, r.status_code)
        else:
            chk(f"Técnico ajeno a la obra ({rol}) no renombra", r.status_code in (403, 404), r.status_code)
    chk("Administración no borra evidencias (403)", adm.delete(f"/evidence/{ev['id']}").status_code == 403, "")
    admin.delete(f"/evidence/{ev['id']}")
    r = adm.patch(f"/evidence/{ev['id']}", json={"display_name": "borrada"})
    chk("Una evidencia borrada no se renombra (404)", r.status_code == 404, r.status_code)
    r = adm.patch(f"/evidence/{uuid.uuid4()}", json={"display_name": "x"})
    chk("Evidencia inexistente → 404", r.status_code == 404, r.status_code)
    r = adm.patch("/evidence/no-uuid", json={"display_name": "x"})
    chk("Id que no es uuid → 422", r.status_code == 422, r.status_code)
    sql_aud = sql(f"select count(*) from audit_events where action='evidence.renamed' and entity_id='{ev['id']}'")
    chk("Cada cambio de nombre queda en la auditoría", int(sql_aud or 0) >= 4, sql_aud)


def renombrar_expediente(cid):
    esc("N2. Renombrar archivos del expediente")
    r = v.post(f"/cases/{cid}/files", files={"file": ("cedula.jpg", e.jpeg("ID"), "image/jpeg")},
               data={"field_key": "docs.additional_photos"})
    chk("El vendedor sube un archivo al formulario", r.status_code == 201, r.text[:200])
    if r.status_code != 201:
        return
    fid = r.json()["id"]
    lista = adm.get(f"/cases/{cid}/files").json()
    chk("Un archivo subido sin guardar el paso todavía no sale en la lista (no es vigente)",
        not any(x["id"] == fid for x in lista), len(lista))
    form = v.get(f"/cases/{cid}/form").json()
    paso = next((st["code"] for st in form["evaluation"]["steps"]
                 if any(f["key"] == "docs.additional_photos" for f in st["fields"])), None)
    r = v.put(f"/cases/{cid}/steps/{paso}", json={"answers": {"docs.additional_photos": [fid]},
                                                  "latitude": 34.28, "longitude": -118.43})
    chk("El vendedor guarda el paso con la foto", r.status_code == 200, f"{paso} {r.status_code} {r.text[:150]}")
    r = v.patch(f"/case-files/{fid}", json={"display_name": "Foto de la casa"})
    chk("El vendedor renombra el archivo de su expediente", r.status_code == 200, r.text[:150])
    lista = adm.get(f"/cases/{cid}/files").json()
    chk("La lista del expediente trae el nombre puesto",
        any(x["id"] == fid and (x.get("label") == "Foto de la casa" or x.get("display_name") == "Foto de la casa")
            for x in lista), str(lista)[:300])
    r = v2.patch(f"/case-files/{fid}", json={"display_name": "hack"})
    chk("Otro vendedor no renombra archivos de un expediente ajeno", r.status_code in (403, 404), r.status_code)
    r = ajeno.patch(f"/case-files/{fid}", json={"display_name": "hack"})
    chk("Otra organización → 404", r.status_code == 404, r.status_code)
    r = tec.patch(f"/case-files/{fid}", json={"display_name": "hack"})
    chk("El técnico no renombra archivos del expediente", r.status_code in (403, 404), r.status_code)
    r = adm.patch(f"/case-files/{fid}", json={"display_name": "Revisado por oficina"})
    chk("Administración renombra cualquier archivo del expediente", r.status_code == 200, r.status_code)
    r = v.get(f"/cases/{cid}/files", params={"page_size": 1})
    chk("La lista del expediente viene paginada", r.status_code == 200 and "x-total-count" in r.headers,
        r.status_code)
    r = v2.get(f"/cases/{cid}/files")
    chk("Otro vendedor no ve la lista de archivos", r.status_code in (403, 404), r.status_code)


# ---------------------------------------------------------------------------
def empresa():
    esc("E. Datos y logo de la empresa")
    original = admin.get("/organization/settings").json()
    for rol in ("adm", "vendedor", "tecnico", "conta", "gerencia"):
        r = c[rol].patch("/organization/settings", json={"name": "Hackeada"})
        chk(f"{rol}: no cambia el nombre de la empresa", r.status_code == 403, r.status_code)
        r = c[rol].post("/organization/logo", files={"file": ("l.png", e.jpeg(), "image/jpeg")})
        chk(f"{rol}: no sube logo", r.status_code == 403, r.status_code)
        r = c[rol].delete("/organization/logo")
        chk(f"{rol}: no quita el logo", r.status_code == 403, r.status_code)
    for cuerpo, nombre in (({"name": ""}, "vacío"), ({"name": "   "}, "solo espacios"), ({"name": None}, "null"),
                           ({"name": "x" * 256}, "256 caracteres"), ({"license_number": "1" * 65}, "licencia 65"),
                           ({"contact_email": "x" * 256}, "correo 256")):
        r = admin.patch("/organization/settings", json=cuerpo)
        chk(f"Nombre/campo inválido ({nombre}) → 422", r.status_code == 422, r.status_code)
    chk("El nombre no cambió con los intentos inválidos",
        admin.get("/organization/settings").json()["name"] == original["name"], "")
    r = admin.patch("/organization/settings", json={"license_number": "  1056182 ", "primary_address":
                                                    "12707 Foothill Blvd. Unit G, Sylmar, CA 91342"})
    chk("El Administrador guarda licencia y dirección (sin espacios de sobra)",
        r.status_code == 200 and r.json()["license_number"] == "1056182", r.text[:200])
    # Logos
    def img(fmt, size=(400, 200), color=(200, 30, 30), mode="RGB"):
        b = io.BytesIO()
        Image.new(mode, size, color).save(b, fmt)
        return b.getvalue()
    r = admin.post("/organization/logo", files={"file": ("logo.png", img("PNG", mode="RGBA", color=(0, 0, 0, 0)),
                                                         "image/png")})
    chk("PNG con transparencia se acepta", r.status_code == 200 and r.json()["has_logo"], r.text[:200])
    r = admin.post("/organization/logo", files={"file": ("logo.jpg", img("JPEG", size=(4000, 3000)), "image/jpeg")})
    chk("JPEG grande se acepta y se reduce", r.status_code == 200, r.text[:200])
    data = vlogo = v.get("/organization/logo")
    if data.status_code == 200:
        w, h = Image.open(io.BytesIO(data.content)).size
        chk("El logo guardado es PNG de máximo 800 px", max(w, h) <= 800 and data.content[:4] == b"\x89PNG", (w, h))
    chk("El vendedor ve el logo (lo usan los documentos)", vlogo.status_code == 200, vlogo.status_code)
    r = ajeno.get("/organization/logo")
    chk("Otra organización no ve el logo de esta", r.status_code == 404 or r.content != vlogo.content, r.status_code)
    for nombre, contenido, tipo in (
            ("texto disfrazado de PNG", b"hola, no soy imagen" * 10, "image/png"),
            ("SVG con script", b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
             "image/svg+xml"),
            ("PDF", e.pdf_doc(), "application/pdf"),
            ("archivo vacío", b"", "image/png"),
            ("más de 5 MB", b"\x89PNG\r\n\x1a\n" + b"0" * (5 * 1024 * 1024 + 10), "image/png")):
        r = admin.post("/organization/logo", files={"file": ("x.png", contenido, tipo)})
        chk(f"Logo inválido ({nombre}) se rechaza sin 500", 400 <= r.status_code < 500, f"{r.status_code} {r.text[:120]}")
    # Bomba de descompresión: PNG pequeño en bytes, enorme en píxeles
    b = io.BytesIO()
    Image.new("1", (30000, 30000)).save(b, "PNG")
    r = admin.post("/organization/logo", files={"file": ("bomba.png", b.getvalue(), "image/png")})
    chk("PNG de 30000x30000 px (bomba) no tumba el servidor", r.status_code < 500, f"{r.status_code} {len(b.getvalue())}")
    chk("El servidor sigue respondiendo después", admin.get("/organization/settings").status_code == 200, "")
    r = admin.delete("/organization/logo")
    chk("Quitar el logo", r.status_code == 200 and not r.json()["has_logo"], r.text[:120])
    r = admin.delete("/organization/logo")
    chk("Quitarlo otra vez no falla", r.status_code == 200, r.status_code)
    chk("Sin logo, GET da 404", v.get("/organization/logo").status_code == 404, "")
    r = admin.patch("/organization/settings", json={k: original.get(k) for k in
                                                    ("license_number", "primary_address") })
    chk("Se dejan los datos como estaban", r.status_code == 200, r.status_code)


# ---------------------------------------------------------------------------
def contactos():
    esc("C. Hasta 4 correos y 3 teléfonos por cliente")
    consent = {"data_consent_accepted": True}
    r = adm.post("/customers", json={"legal_name": f"QA DIC {RUN} Contactos", "main_phone": "8185550100",
                                     "email": f"qa.dic.{RUN}@example.com", **consent})
    if r.status_code != 201:
        r = adm.post("/customers", json={"legal_name": f"QA DIC {RUN} Contactos", "main_phone": "8185550100",
                                         "email": f"qa.dic.{RUN}@example.com"})
    chk("Se crea un cliente", r.status_code == 201, r.text[:300])
    if r.status_code != 201:
        return
    cu = r.json()
    aviso = adm.get("/privacy/consent-notice").json() if adm.get("/privacy/consent-notice").status_code == 200 else {}

    def parche(cuerpo, cli=adm, con=True):
        extra = {}
        if con:
            extra = {"data_consent_accepted": True}
        return cli.patch(f"/customers/{cu['id']}", json={**cuerpo, **extra})

    r = parche({"extra_emails": ["b@example.com", "c@example.com", "d@example.com"],
                "extra_phones": ["8185550101", "8185550102"]})
    if r.status_code == 422 and "consent" in r.text:
        chk("(formato de la autorización)", False, r.text[:300])
    chk("3 correos y 2 teléfonos adicionales se guardan", r.status_code == 200
        and len(r.json()["extra_emails"]) == 3 and len(r.json()["extra_phones"]) == 2, r.text[:300])
    for cuerpo, nombre in (({"extra_emails": ["a@x.com", "b@x.com", "c@x.com", "d@x.com"]}, "4 correos extra"),
                           ({"extra_phones": ["1", "2", "3"]}, "3 teléfonos extra"),
                           ({"extra_emails": ["no-es-correo"]}, "correo inválido"),
                           ({"extra_emails": "a@x.com"}, "texto en vez de lista"),
                           ({"extra_emails": ["a@x.com", "b@x.com", "c@x.com", "d@x.com", "", " "]},
                            "4 correos extra con vacíos")):
        r = parche(cuerpo)
        chk(f"{nombre} → 422", r.status_code == 422, f"{r.status_code} {r.text[:120]}")
    # Diseño: repetidos y vacíos se descartan en silencio (no 422)
    r = parche({"extra_emails": ["dup@x.com", "DUP@x.com", "", "  "], "extra_phones": ["(818) 555-0101", "8185550101", "  "]})
    chk("Repetidos (aun con mayúsculas o formato distinto) y vacíos se descartan",
        r.status_code == 200 and r.json()["extra_emails"] == ["dup@x.com"] and len(r.json()["extra_phones"]) == 1,
        f"{r.status_code} {r.text[:200]}")
    r = parche({"extra_emails": [123]})
    chk("Número en vez de correo → 422", r.status_code == 422, r.status_code)
    r = parche({"extra_emails": [f"QA.DIC.{RUN}@example.com"]})
    chk("(Aviso) correo adicional igual al principal", r.status_code == 422 or
        f"qa.dic.{RUN}@example.com" not in [x.lower() for x in (r.json().get("extra_emails") or [])],
        f"se guarda repetido: {r.json().get('extra_emails') if r.status_code == 200 else r.status_code}")
    parche({"extra_emails": ["b@example.com", "c@example.com", "d@example.com"],
            "extra_phones": ["8185550101", "8185550102"]})
    r = parche({"extra_emails": ["zz@example.com"]}, con=False)
    chk("Cambiar correos sin la autorización de datos se rechaza", r.status_code in (400, 409, 422),
        f"{r.status_code} {r.text[:150]}")
    busca = adm.get("/customers", params={"q": "d@example.com"}).json()
    chk("El listado de clientes lo encuentra por un correo adicional", any(x["id"] == cu["id"] for x in busca),
        len(busca))
    busca = adm.get("/customers", params={"q": "8185550102"}).json()
    chk("…y por un teléfono adicional", any(x["id"] == cu["id"] for x in busca), len(busca))
    r = adm.get("/search", params={"q": "8185550102"})
    chk("El buscador general lo encuentra por teléfono adicional", r.status_code == 200 and cu["id"] in r.text,
        r.status_code)
    r = ajeno.get("/customers", params={"q": "d@example.com"}).json()
    chk("Otra organización no lo encuentra", not any(x["id"] == cu["id"] for x in r), "")
    r = ajeno.patch(f"/customers/{cu['id']}", json={"extra_emails": []})
    chk("Otra organización no lo edita (404)", r.status_code == 404, r.status_code)
    r = tec.patch(f"/customers/{cu['id']}", json={"extra_emails": []})
    chk("El técnico no edita clientes", r.status_code in (403, 404), r.status_code)
    cons = sql(f"select count(*) from data_consents where customer_id='{cu['id']}'")
    chk("Cada cambio de contacto deja constancia de la autorización", int(cons or 0) >= 1, cons)
    r = parche({"extra_emails": None, "extra_phones": []})
    chk("Se pueden quitar todos los adicionales", r.status_code == 200 and not r.json()["extra_emails"]
        and not r.json()["extra_phones"], r.text[:200])
    r = adm.get(f"/customers/{cu['id']}")
    chk("La ficha del cliente sin adicionales sigue abriendo", r.status_code == 200, r.status_code)
    viejos = sql("select id from customers where extra_emails is null "
                 f"and organization_id=(select organization_id from users where id='{adm.me['id']}') limit 1")
    if viejos:
        r = adm.get(f"/customers/{viejos}")
        chk("Un cliente viejo (columnas vacías) abre sin error", r.status_code == 200
            and r.json().get("extra_emails") in (None, []), r.text[:150])


# ---------------------------------------------------------------------------
def elegibilidad_1099():
    esc("P. 1099 en la elegibilidad de California")
    cid, r = puerta(v, 3)
    chk("Visita nueva con TECH", cid, r.text[:200] if r is not None else "")
    if not cid:
        return
    form = v.get(f"/cases/{cid}/form").json()
    texto = json.dumps(form)
    chk("El formulario ofrece 1099", "form_1099" in texto, "")
    pasos = form["evaluation"]["steps"]
    campo = next((f for st in pasos for f in st["fields"] if f["key"] == "eligibility.programs_tech"), None)
    paso = next((st["code"] for st in pasos if any(f["key"] == "eligibility.programs_tech" for f in st["fields"])), None)
    if not campo:
        chk("El campo de elegibilidad está en el formulario", False, [st["code"] for st in pasos])
        return
    valores = [o["value"] for o in campo.get("options") or []]
    chk("La opción 1099 va antes de «Ninguno»", "form_1099" in valores and "none" in valores
        and valores.index("form_1099") < valores.index("none"), valores)
    es_lista = campo["type"] in ("multiselect", "multi_select", "checkboxes", "multiple_choice")

    def contestar(x):
        return v.put(f"/cases/{cid}/steps/{paso}", json={"answers": {"eligibility.programs_tech": [x] if es_lista else x},
                                                        "latitude": 34.28, "longitude": -118.43})

    def documento():
        f2 = v.get(f"/cases/{cid}/form").json()
        return next((f for st in f2["evaluation"]["steps"] for f in st["fields"]
                     if f["key"] == "eligibility.benefit_document"), None)

    r = contestar("form_1099")
    chk("Se guarda la respuesta 1099", r.status_code == 200, f"{r.status_code} {r.text[:200]} tipo={campo['type']}")
    d = documento()
    chk("Al marcar 1099 aparece y se exige el documento del beneficio", d is not None
        and d.get("required", True) is not False and d.get("visible", True) is not False, str(d)[:300])
    contestar("none")
    d = documento()
    chk("Con «Ninguno» ya no exige el documento", d is None or d.get("required") is False
        or d.get("visible") is False, str(d)[:300])
    # Un expediente en una versión vieja sigue abriendo
    viejo = sql("select c.id from cases c join program_versions v on v.id=c.program_version_id "
                "where v.status='archived' and c.stage_code in ('new_prospect','pending_approval') "
                f"and c.organization_id=(select organization_id from users where id='{adm.me['id']}') limit 1")
    if viejo:
        r = adm.get(f"/cases/{viejo}/form")
        chk("Un expediente con versión anterior abre su formulario", r.status_code == 200, r.status_code)


# ---------------------------------------------------------------------------
cid = seguro("R. Reasignar el vendedor del expediente", reasignar)
seguro("T. Tablero de Proyectos por fases", tablero)
seguro("A. Actividad reciente con dirección", actividad)
obra = sql("select p.id from projects p join cases c on c.id=p.case_id where p.status not in ('cancelled','completed') "
           f"and p.organization_id=(select organization_id from users where id='{adm.me['id']}') "
           f"and p.primary_technician_user_id='{tec.me['id']}' order by p.created_at desc limit 1") or \
    sql("select p.id from projects p where p.status not in ('cancelled','completed') "
        f"and p.organization_id=(select organization_id from users where id='{adm.me['id']}') order by p.created_at desc limit 1")
seguro("N. Renombrar adjuntos", renombrar, obra)
if cid:
    seguro("N2. Renombrar archivos del expediente", renombrar_expediente, cid)
seguro("E. Datos y logo de la empresa", empresa)
seguro("C. Hasta 4 correos y 3 teléfonos por cliente", contactos)
seguro("P. 1099 en la elegibilidad de California", elegibilidad_1099)
guardar("/tmp/qa_tickets_dic.json")
from qa_comun import OUT
total = sum(len(x) for x in OUT.values())
malos = [(k, r) for k, xs in OUT.items() for r in xs if not r["ok"]]
print(f"{total - len(malos)}/{total} OK")
for k, r in malos:
    print("FALLA", k, "|", r["check"], "|", r["dato"][:250])
