import React, { useMemo, useState } from 'react';
import { buildDeviceIndex, deviceIdentity, matchDeviceIdentifiers } from './device-search.mjs';
import { Btn, Field } from './ui.jsx';

export function DeploymentNumberPaste({ data, devices, selected, onChange }) {
  const [text, setText] = useState('');
  const [checked, setChecked] = useState(false);
  const index = useMemo(() => buildDeviceIndex(data.devices), [data.devices]);
  const allowed = useMemo(() => new Set(devices.map(device => device.device_id)), [devices]);
  const preview = useMemo(() => checked ? matchDeviceIdentifiers(index, text, allowed) : null, [checked, index, text, allowed]);
  const additions = preview?.ids.filter(id => !selected.includes(id)) || [];
  return <details className="batch-shared">
    <summary>粘贴设备编号选设备</summary>
    <Field label="粘贴编号清单" hint="可粘贴 Excel 的一列设备编号、车号或 SN。">
      <textarea value={text} rows={3} onChange={event => { setText(event.target.value); setChecked(false); }} />
    </Field>
    <Btn type="button" small disabled={!text.trim()} onClick={() => setChecked(true)}>核对设备编号</Btn>
    {preview && <div className="device-paste-preview" role="status">
      <strong>匹配 {preview.ids.length} 台 · 本次可加入 {additions.length} 台</strong>
      {preview.missing.length > 0 && <p>未找到 {preview.missing.length} 项 · {preview.missing.join('、')}</p>}
      {preview.outside.length > 0 && <p>范围外 {preview.outside.length} 项 · {preview.outside.join('、')}</p>}
      {preview.ambiguous.length > 0 && <p>编号有歧义 · {preview.ambiguous.map(row =>
        `${row.token}（${row.ids.map(id => deviceIdentity(index.byId.get(id)?.device)).join('、')}）`).join('、')}</p>}
      {preview.duplicates.length > 0 && <p>重复 {preview.duplicates.length} 项 · {preview.duplicates.join('、')}</p>}
      <Btn type="button" small primary disabled={!additions.length} onClick={() => onChange([...selected, ...additions])}>
        加入匹配的 {additions.length} 台
      </Btn>
    </div>}
  </details>;
}
