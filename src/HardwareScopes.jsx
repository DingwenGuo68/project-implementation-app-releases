import React, { useState } from "react";
import { useApp } from "./store.jsx";
import { Modal, Table, Btn, Field, Notice } from "./ui.jsx";
import { projectChoices } from "./project-options.mjs";
import { DevicePicker,Choices } from './RelationFields.jsx';
import {

  NETWORK_POLICIES,
  isHardwareScope,
  isConstructionScope,
  scopeCategory,
  scopeNetworkPolicy,
  saveHardwareScope,
  scopeDevices,
} from "./hardware.mjs";

// The only editor for project scopes; 项目资料与团队 links here (optionally straight to one scope).
export function HardwareScopes({ onClose, initialScopeId = "" }) {
  const { data, commit, role } = useApp();
  const draftFor = (s) => ({
    ...s,
    hardware_category: scopeCategory(s),
    network_policy: scopeNetworkPolicy(s),
    _deviceIds:scopeDevices(data,s.scope_id).map(v=>v.device_id),
    _taskIds:data.links.filter(l=>l.source_id===s.scope_id&&l.relation==='主计划关联'&&l.status==='有效').map(l=>l.target_id),
  });
  const [draft, setDraft] = useState(() => {
      const initial = initialScopeId && data.scopes.find(s => s.scope_id === initialScopeId && isHardwareScope(s));
      return initial ? draftFor(initial) : null;
    }),
    [error, setError] = useState("");
  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  const edit = (s) => {
    setDraft(draftFor(s));
    setError("");
  };
  return (
    <Modal
      title="硬件分组与施工范围"
      subtitle="PM 按本项目设置分类、数量和入网要求；保存范围不会自动生成任务。"
      onClose={onClose}
      wide
    >
      {draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            try {
              if (role !== "项目经理") throw Error("硬件范围由 PM 维护");
              commit((d) => saveHardwareScope(d, draft), "维护硬件实施范围");
              setDraft(null);
              setError("");
            } catch (e) {
              setError(e.message);
            }
          }}
        >
          <div className="form-body form-grid">
            <Field label="范围名称" required>
              <input
                required
                value={draft.name || ""}
                onChange={(e) => set("name", e.target.value)}
                placeholder="如一期机器人、A区货架、客户输送线"
              />
            </Field>
            <Field label="硬件分类（可自定义）" required>
              <input
                required
                list="hardware-category-list"
                value={draft.hardware_category || ""}
                onChange={(e) => set("hardware_category", e.target.value)}
              />
              <datalist id="hardware-category-list">
                {projectChoices(data,"hardwareGroups").map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </Field>
            <Field label="范围对象">
              <select
                value={draft.kind}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    kind: e.target.value,
                    network_policy:
                      e.target.value === "设备范围" &&
                      d.network_policy === "不适用"
                        ? "待确认"
                        : d.network_policy,
                  }))
                }
              >
                <option>设备范围</option>
                <option>施工范围</option>
              </select>
            </Field>
            {!isConstructionScope(draft) && (
              <>
                <datalist id="scope-device-types">{projectChoices(data,"deviceKinds").map(name=><option key={name} value={name}/>)}</datalist>
                <Field label="设备类型">
                  <input
                    list="scope-device-types"
                    value={draft.device_kind || ""}
                    onChange={(e) => set("device_kind", e.target.value)}
                    placeholder="AGV / 工作站 / 输送线 / 自定义类型"
                  />
                </Field>
                <Field label="型号">
                  <input
                    value={draft.device_model || ""}
                    onChange={(e) => set("device_model", e.target.value)}
                  />
                </Field>
                <Field label="默认入网与记录要求">
                  <select
                    value={draft.network_policy || "待确认"}
                    onChange={(e) => set("network_policy", e.target.value)}
                  >
                    {NETWORK_POLICIES.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </Field>
              </>
            )}
            <Field label="计划数量（设备分组选填）" required={isConstructionScope(draft)}>
              <input
                required={isConstructionScope(draft)}
                type="number"
                min="1"
                step="1"
                value={draft.planned_quantity || ""}
                onChange={(e) => set("planned_quantity", e.target.value)}
              />
            </Field>
            <Field label="单位" required>
              <input
                required
                value={draft.unit || ""}
                onChange={(e) => set("unit", e.target.value)}
                placeholder="台 / 套 / 个 / 组"
              />
            </Field>
            {draft.device_kind !== "AGV" && (
              <Field label="区域（固定对象选填）">
                <input
                  value={draft.work_area || ""}
                  onChange={(e) => set("work_area", e.target.value)}
                />
              </Field>
            )}
            <Field label="说明" wide>
              <textarea
                value={draft.notes || ""}
                onChange={(e) => set("notes", e.target.value)}
                placeholder="可写我方或客户负责的工作边界"
              />
            </Field>
            {!isConstructionScope(draft)&&<div className="wide-field"><DevicePicker label="从实际设备清单选择分组成员" devices={data.devices} selected={draft._deviceIds||[]} onChange={v=>set('_deviceIds',v)}/></div>}
            <div className="wide-field"><Choices label="关联项目节点或动作（可选）" items={data.tasks.filter(t=>t.applicability==='适用').map(t=>({id:t.task_id,label:t.wbs+' '+t.name}))} selected={draft._taskIds||[]} onChange={v=>set('_taskIds',v)}/></div>
            {isConstructionScope(draft) && (
              <Notice>
                施工范围不需要设备编号或网络信息；搭建、贴码、质量检查由人员按实际情况添加任务。
              </Notice>
            )}
            {error && <Notice tone="red">{error}</Notice>}
          </div>
          <footer>
            <Btn type="button" onClick={() => setDraft(null)}>
              返回范围列表
            </Btn>
            <Btn primary type="submit">
              保存范围
            </Btn>
          </footer>
        </form>
      ) : (
        <>
          <div className="form-body">
            <Table
              rows={data.scopes.filter(s=>s.active!==false&&isHardwareScope(s))}
              onRow={edit}
              columns={[
                { key: "name", label: "范围" },
                { label: "硬件分类", render: scopeCategory },
                {
                  label: "对象",
                  render: (s) => (isConstructionScope(s) ? "施工对象" : "设备"),
                },
                {
                  label: "计划数量",
                  render: (s) => `${s.planned_quantity || "—"} ${s.unit || ""}`,
                },
                { label: "入网要求", render: scopeNetworkPolicy },
                {label:'已登记设备',render:s=>isConstructionScope(s)?'施工数量':scopeDevices(data,s.scope_id).length},
                {label:'操作',render:s=><Btn small onClick={e=>{e.stopPropagation();try{if(role!=='项目经理')throw Error('范围由 PM 维护');commit(d=>{d.scopes.find(r=>r.scope_id===s.scope_id).active=false;},'移除范围入口，保留业务记录');}catch(e){setError(e.message);}}}>移除</Btn>},
              ]}
            />
            <p className="section-footnote">
              外部设备如何分类由 PM 决定；客户负责且选择不记录 IP
              时，不会因空白网络数据显示未完成。已有任务的目标不会随这里的范围数量自动改变。
            </p>
            <details><summary>已移除范围（可恢复）</summary>{data.scopes.filter(s=>s.active===false&&isHardwareScope(s)).map(s=><div className="actions" key={s.scope_id}><span>{s.name}</span><Btn small onClick={()=>{try{if(role!=='项目经理')throw Error('范围由 PM 维护');commit(d=>{d.scopes.find(r=>r.scope_id===s.scope_id).active=true;},'恢复硬件范围入口');}catch(e){setError(e.message);}}}>恢复范围</Btn></div>)}</details>
            {error&&<Notice tone="red">{error}</Notice>}
          </div>
          <footer>
            <Btn onClick={onClose}>关闭</Btn>
            <Btn
              primary
              disabled={role !== "项目经理"}
              onClick={() =>
                edit({
                  kind: "设备范围",
                  hardware_category: "",
                  network_policy: "待确认",
                  unit: "台",
                })
              }
            >
              添加硬件范围
            </Btn>
          </footer>
        </>
      )}
    </Modal>
  );
}
