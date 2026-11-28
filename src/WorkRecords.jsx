import React, { useState } from 'react';
import { useApp } from './store.jsx';
import { Btn, Field, Table, Notice } from './ui.jsx';
import { Choices } from './RelationFields.jsx';
import { deviceName } from './deployment.mjs';
import { taskDevices } from './linked-work.mjs';
import { workRecords, workRecordDevices, workRecordTasks, saveWorkRecord, linkWorkRecord } from './work-content.mjs';
import { quickWorkRecord, workRecordDraft } from './work-entry.mjs';

export function WorkRecords({ taskId, kind, initialDeviceId }) {
  const { data, commit, role } = useApp();
  const [edit, setEdit] = useState(() => role === '项目总监' ? null : quickWorkRecord(data, taskId, kind, initialDeviceId)), [device, setDevice] = useState(initialDeviceId || ''), [type, setType] = useState(''), [linking, setLinking] = useState(false), [selected, setSelected] = useState([]), [error, setError] = useState('');
  const all = workRecords(data, taskId, kind), rows = workRecords(data, taskId, kind, device);
  const devices = taskDevices(data, taskId);
  const types = [...new Set(devices.map(v => v.kind || '未填写类型'))];
  const visibleDevices = devices.filter(v => !type || (v.kind || '未填写类型') === type);
  const field = (key, value) => setEdit(current => ({ ...current, [key]: value }));
  const openEdit = r => { setEdit(workRecordDraft(data, kind, r, device)); setError(''); setLinking(false); };
  if (edit) {
    const editingDevice = data.devices.find(v => v.device_id === edit._deviceId);
    const choices = editingDevice && !devices.some(v => v.device_id === editingDevice.device_id) ? [...devices, editingDevice] : devices;
    const linkedDevices = workRecordDevices(data, edit);
    const sharedDevices = linkedDevices.length > 1;
    return <>
      <h3>{edit.custom_value_id ? '编辑' : '新增'}{kind}</h3>
      <div className="form-grid">
        {sharedDevices ? <Field label="记录对象"><input readOnly value={linkedDevices.map(deviceName).join('、')}/></Field> : <Field label="记录对象" hint="可记录整个任务，也可选择具体设备。"><select value={edit._deviceId} onChange={e => field('_deviceId', e.target.value)}><option value="">整个任务 / 施工工作</option>{choices.map(v => <option key={v.device_id} value={v.device_id}>{deviceName(v)} · {v.kind || '未填写类型'}</option>)}</select></Field>}
        <Field required label={kind === '参数配置' ? '参数名称' : kind === '检查与质量记录' ? '检查项名称' : '记录名称'}><input value={edit.label} onChange={e => field('label', e.target.value)} placeholder={kind === '参数配置' ? '如：最大速度、避障距离' : kind === '检查与质量记录' ? '如：货架垂直度、贴码质量' : '填写实际工作信息名称'}/></Field>
        <Field label="数据类型"><select value={edit.value_type} onChange={e => field('value_type', e.target.value)}>{['文本','数值','日期','是非','链接'].map(v => <option key={v}>{v}</option>)}</select></Field>
        <Field label="单位（选填）"><input value={edit.unit || ''} onChange={e => field('unit', e.target.value)} placeholder="如：m/s、mm"/></Field>
        <Field required wide label={kind === '参数配置' ? '实际配置值' : '实际结果 / 内容'}><textarea rows={3} value={edit.value} onChange={e => field('value', e.target.value)} placeholder={kind === '检查与质量记录' ? '填写检查结果，例如合格、待整改及实际测量值' : '填写实际数据'}/></Field>
        <Field wide label="说明（选填）"><textarea rows={2} value={edit.notes || ''} onChange={e => field('notes', e.target.value)}/></Field>
      </div>
      {edit.custom_value_id && workRecordTasks(data, edit).length > 1 && <Notice>此记录由多个动作共用；保存后各入口显示同一份数据。</Notice>}
      {error && <Notice tone="red">{error}</Notice>}
      <div className="actions linked-section"><Btn onClick={() => { setEdit(null); setError(''); }}>查看记录列表</Btn><Btn primary disabled={role === '项目总监'} onClick={() => { try { commit(d => saveWorkRecord(d, { ...edit, _keepDeviceLinks: sharedDevices, _taskId: taskId, _updatedBy: role }), '保存工作记录'); setEdit(null); setError(''); } catch (e) { setError(e.message); } }}>保存工作记录</Btn></div>
    </>;
  }
  const candidates = (data.custom_fields || []).filter(r => r.work_kind === kind && !all.some(x => x.custom_value_id === r.custom_value_id));
  return <>
    <div className="section-heading"><h3>{kind}</h3><div className="actions"><Btn disabled={role === '项目总监'} onClick={() => { setLinking(!linking); setError(''); }}>关联现有记录</Btn><Btn primary disabled={role === '项目总监'} onClick={() => openEdit(null)}>新增{kind}</Btn></div></div>
    <p className="section-footnote">由项目人员定义实际参数或检查项；记录数据不会自动确认动作完成。</p>
    {linking && <div className="linked-section"><Choices label="可关联的工作记录" items={candidates.map(r => ({ id: r.custom_value_id, label: `${r.label} · ${r.value} · ${workRecordDevices(data,r).map(deviceName).join('、') || '整个任务'}` }))} selected={selected} onChange={setSelected}/><Btn disabled={!selected.length || role === '项目总监'} onClick={() => { try { commit(d => selected.forEach(id => linkWorkRecord(d, taskId, id)), '关联工作记录'); setSelected([]); setLinking(false); setError(''); } catch (e) { setError(e.message); } }}>保存记录关联</Btn></div>}
    <div className="form-grid">
      <Field label="设备类型"><select value={type} onChange={e => { setType(e.target.value); setDevice(''); }}><option value="">全部设备类型</option>{types.map(t => <option key={t}>{t}</option>)}</select></Field>
      <Field label="按设备查看"><select value={device} onChange={e => setDevice(e.target.value)}><option value="">全部设备及任务记录</option>{visibleDevices.map(v => <option key={v.device_id} value={v.device_id}>{deviceName(v)}</option>)}</select></Field>
    </div>
    <Table rows={rows.filter(r => !type || workRecordDevices(data,r).some(v => (v.kind || '未填写类型') === type))} onRow={openEdit} columns={[
      { label: '对象', render: r => workRecordDevices(data,r).map(deviceName).join('、') || '整个任务 / 施工工作' },
      { key: 'label', label: kind === '参数配置' ? '参数名称' : '检查项 / 记录名称' },
      { key: 'value', label: kind === '参数配置' ? '实际配置值' : '实际结果 / 内容' },
      { key: 'unit', label: '单位' },
      { key: 'notes', label: '说明' },
      { label: '操作', render: r => <Btn small onClick={e => { e.stopPropagation(); openEdit(r); }}>查看 / 编辑</Btn> },
    ]}/>
    {error && <Notice tone="red">{error}</Notice>}
  </>;
}
