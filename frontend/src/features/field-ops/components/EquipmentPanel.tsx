import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DataTable, RowAction, RowActions } from "@/components/DataTable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { openActaStep } from "./InstallationRecord";
import { listProjectSerials, serialKeys } from "@/features/warehouse/api";

import {
  addEquipment,
  apiErrorMessage,
  confirmEquipment,
  deleteEquipment,
  fieldKeys,
  listEquipment,
  useFieldCatalogs,
  useRefreshProject,
  type EquipmentInput,
} from "@/features/field-ops/module5Api";

const VACIO: EquipmentInput = {
  equipment_type: "heat_pump_outdoor", brand: "", model: "", serial_number: "",
  quantity: 1, unit_label: "", notes: null, warehouse_serial_id: null,
};

/**
 * Equipos instalados como dato (spec D5.7): el cobro al programa necesita
 * marca, modelo y serial. El paso se completa con «Guardar equipos
 * instalados», no al agregar el primero; agregar o quitar uno pide guardar de
 * nuevo. Cerrar la instalación exige la lista guardada, y después quedan
 * congelados.
 *
 * Los equipos que salieron de bodega para la obra se eligen de su serial
 * (D-007): marca, modelo y serial salen del catálogo y el serial queda
 * «Instalado». Un serial escrito a mano se cruza solo si salió para esta obra;
 * un equipo que no pasó por bodega se registra escribiéndolo.
 */
export function EquipmentPanel({ projectId, canManage, closed, confirmedAt }: {
  projectId: string; canManage: boolean; closed: boolean; confirmedAt: string | null | undefined;
}) {
  const { t } = useTranslation("fieldOps");
  const { data: catalogs } = useFieldCatalogs();
  const { data: equipos } = useQuery({ queryKey: fieldKeys.equipment(projectId), queryFn: () => listEquipment(projectId) });
  const refresh = useRefreshProject(projectId);
  const qc = useQueryClient();
  const [form, setForm] = useState<EquipmentInput>(VACIO);
  const [error, setError] = useState<string | null>(null);
  const editable = canManage && !closed;
  const { data: seriales } = useQuery({
    queryKey: serialKeys.project(projectId), queryFn: () => listProjectSerials(projectId), enabled: editable,
  });
  const porInstalar = (seriales ?? []).filter((s) => s.status === "delivered");
  const elegido = porInstalar.find((s) => s.id === form.warehouse_serial_id) ?? null;
  const refrescarTodo = async () => {
    await qc.invalidateQueries({ queryKey: serialKeys.all });
    return refresh();
  };
  function elegirSerial(id: string) {
    const s = porInstalar.find((x) => x.id === id);
    if (!s) {
      setForm({ ...form, warehouse_serial_id: null });
      return;
    }
    setForm({
      ...form, warehouse_serial_id: s.id, serial_number: s.serial, quantity: 1,
      brand: s.brand ?? form.brand, model: s.manufacturer_part ?? s.item_name ?? form.model,
    });
  }

  const add = useMutation({
    mutationFn: () => addEquipment(projectId, { ...form, serial_number: form.serial_number || null, unit_label: form.unit_label || null }),
    onSuccess: () => {
      setError(null);
      setForm(VACIO);
      return refrescarTodo();
    },
    onError: (err) => setError(apiErrorMessage(err)),
    meta: { successMessage: t("equipment.added") },
  });
  const remove = useMutation({
    mutationFn: deleteEquipment,
    onSuccess: refrescarTodo,
    onError: (err) => setError(apiErrorMessage(err)),
    meta: { successMessage: t("equipment.removed") },
  });
  const confirm = useMutation({
    mutationFn: () => confirmEquipment(projectId),
    onSuccess: async () => { setError(null); await refresh(); openActaStep("signatures"); },
    onError: (err) => setError(apiErrorMessage(err)),
    meta: { successMessage: t("equipment.saved") },
  });
  const hayEquipos = Boolean(equipos && equipos.length > 0);

  return (
    <div className="acta-body">
      {error && <p className="form-error" role="alert">{error}</p>}
      <DataTable rows={equipos ?? []} isLoading={false} getRowKey={(e) => e.id} emptyMessage={t("equipment.empty")}
        columns={[
          { key: "tipo", header: t("equipment.colType"), render: (e) => catalogs?.equipment_types[e.equipment_type] ?? e.equipment_type },
          { key: "modelo", header: t("equipment.colModel"), render: (e) => `${e.brand} ${e.model}` },
          { key: "serial", header: t("equipment.colSerial"), render: (e) => (
            <>{e.serial_number ?? "—"}{e.warehouse_serial_id && <small className="serial-from-stock">{t("equipment.fromWarehouse")}</small>}</>
          ) },
          { key: "cantidad", header: t("equipment.colQty"), render: (e) => e.quantity },
          { key: "unidad", header: t("equipment.colUnit"), render: (e) => e.unit_label ?? "—" },
          ...(editable ? [{ key: "acciones", header: "", render: (e: (typeof equipos & object)[number]) => (
            <RowActions><RowAction variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(e.id)}>{t("equipment.remove")}</RowAction></RowActions>
          ) }] : []),
        ]} />

      {editable && hayEquipos && (
        confirmedAt ? (
          <p className="acta-hint">{t("equipment.listSaved")}</p>
        ) : (
          <div className="equipment-save">
            <p className="acta-hint">{t("equipment.saveHint")}</p>
            <button type="button" className="acta-btn is-primary" disabled={confirm.isPending} onClick={() => confirm.mutate()}>
              {confirm.isPending ? t("equipment.saving") : t("equipment.saveList")}
            </button>
          </div>
        )
      )}

      {editable && (
        <form className="panel-form" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          {porInstalar.length > 0 && (
            <div className="field">
              <label htmlFor="equipment-stock-serial">{t("equipment.fromStock")}</label>
              <select id="equipment-stock-serial" value={form.warehouse_serial_id ?? ""}
                onChange={(e) => elegirSerial(e.target.value)}>
                <option value="">{t("equipment.other")}</option>
                {porInstalar.map((s) => (
                  <option key={s.id} value={s.id}>{s.serial} · {s.item_name ?? t("equipment.defaultName")}</option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <label htmlFor="equipment-type">{t("equipment.type")}</label>
            <select id="equipment-type" value={form.equipment_type}
              onChange={(e) => setForm({ ...form, equipment_type: e.target.value })}>
              {Object.entries(catalogs?.equipment_types ?? {}).map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="equipment-brand">{t("equipment.brand")}</label>
            <input id="equipment-brand" required value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="equipment-model">{t("equipment.model")}</label>
            <input id="equipment-model" required value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="equipment-serial">{t("equipment.serial")}</label>
            <input id="equipment-serial" value={form.serial_number ?? ""} readOnly={Boolean(elegido)}
              onChange={(e) => setForm({ ...form, serial_number: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="equipment-qty">{t("equipment.quantity")}</label>
            <input id="equipment-qty" type="number" min={1} max={50} value={form.quantity} readOnly={Boolean(elegido)}
              onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })} />
          </div>
          <div className="field">
            <label htmlFor="equipment-unit">{t("equipment.unitOrSpace")}</label>
            <input id="equipment-unit" placeholder={t("equipment.unitPlaceholder")} value={form.unit_label ?? ""}
              onChange={(e) => setForm({ ...form, unit_label: e.target.value })} />
          </div>
          <button type="submit" className={`acta-btn${hayEquipos ? "" : " is-primary"}`} disabled={add.isPending}>
            {add.isPending ? t("equipment.saving") : t("equipment.add")}
          </button>
        </form>
      )}
    </div>
  );
}
