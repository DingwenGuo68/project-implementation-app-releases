import React, { useMemo, useState } from 'react';
import { useApp } from './store.jsx';
import { Btn, Field, Tag } from './ui.jsx';
import { DevicePagination } from './DevicePicker.jsx';
import { buildDeviceIndex, searchDevices, devicePage, deviceIdentity, deviceIdentityDetails } from './device-search.mjs';

export function IssueDeviceRelations({ issueId, onRelease, onCorrect }) {
  const { data, role } = useApp();
  const [open, setOpen] = useState(false), [query, setQuery] = useState(''), [status, setStatus] = useState('');
  const [paging, setPaging] = useState({ key: '', page: 0 });
  const index = useMemo(() => buildDeviceIndex(data.devices), [data.devices]);
  const links = data.links.filter(l => ['关联', '影响'].includes(l.relation) &&
    (l.source_type === 'issues' && l.source_id === issueId && l.target_type === 'devices' ||
     l.target_type === 'issues' && l.target_id === issueId && l.source_type === 'devices'));
  const getDeviceId = l => l.source_type === 'devices' ? l.source_id : l.target_id;
  const matches = new Set(searchDevices(index, { query }).map(e => e.id));
  const filtered = links.filter(l => (!status || l.status === status) && (!query.trim() || matches.has(getDeviceId(l))));
  const key = JSON.stringify([query, status]), page = devicePage(filtered, paging.key === key ? paging.page : 0);
  if (!links.length) return null;
  return <details className="issue-device-review" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>核对设备关联与历史（{links.length} 条）</summary>
    {open && <div>
      <div className="device-picker-filters"><Field label="查找关联设备"><input value={query} placeholder="车号、设备编号或 SN" onChange={e => setQuery(e.target.value)}/></Field>
        <Field label="关联状态"><select value={status} onChange={e => setStatus(e.target.value)}><option value="">全部关联</option><option>有效</option><option>已解除</option></select></Field></div>
      <div className="issue-device-relations">{page.rows.map(l => {
        const device = index.byId.get(getDeviceId(l))?.device || { device_id: getDeviceId(l) };
        return <div className="impact-item" key={l.link_id}><div><b>{deviceIdentity(device)}</b><small>{deviceIdentityDetails(device)}</small>
          <small>{l.release_method || l.relation} · {l.release_basis || l.description || '未填说明'}</small></div><Tag>{l.status}</Tag>
          {l.status === '有效' && <div className="actions">
            {onRelease && <Btn type="button" small disabled={role === '项目总监'} onClick={() => onRelease(l)}>解除关联</Btn>}
            {onCorrect && <Btn type="button" small disabled={role === '项目总监'} onClick={() => onCorrect(l)}>更正误关联</Btn>}
          </div>}
        </div>;
      })}{!page.total && <p className="muted">没有符合条件的设备关联。</p>}</div>
      <DevicePagination page={page} label="设备关联历史分页" onChange={p => setPaging({ key, page: p })}/>
    </div>}
  </details>;
}
