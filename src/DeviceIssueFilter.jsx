import React, { useState } from 'react';
import { Btn, Field } from './ui.jsx';
import { DevicePagination } from './DevicePicker.jsx';
import { deviceIdentity, deviceIdentityDetails, devicePage } from './device-search.mjs';

export function DeviceIssueFilter({ query, onQuery, device, matches, onChoose, onClear,
  relationIndex, includeReleased, onIncludeReleased, issueCount }) {
  const [paging, setPaging] = useState({ query: '', page: 0 });
  const page = devicePage(matches, paging.query === query ? paging.page : 0, 5);
  const active = !!query.trim() || !!device;
  return <section className="device-issue-filter" aria-label="按设备查问题">
    <div className="device-picker-heading"><Field label="按设备查问题"><input value={query} onChange={e => onQuery(e.target.value)}
      placeholder="车号、设备编号或 SN；也可输入型号或批次"/></Field>
      {active && <Btn type="button" small onClick={onClear}>清除设备筛选</Btn>}
    </div>
    {active && <>
      <p className="device-range-summary" role="status">{device ? `已选设备：${deviceIdentity(device)} · ${deviceIdentityDetails(device)}` : `匹配 ${matches.length} 台设备`} · 当前筛选下有 {issueCount} 条问题</p>
      {!device && !!matches.length && <>
        <div className="device-lookup-results">{page.rows.map(e => <button type="button" key={e.id} onClick={() => onChoose(e.id)}>
          <b>{deviceIdentity(e.device)}</b><small>{deviceIdentityDetails(e.device)}</small><span>{relationIndex.byDevice.get(e.id)?.size || 0} 条关联问题 · 只看此设备</span>
        </button>)}</div>
        {page.pages > 1 && <DevicePagination page={page} label="匹配设备分页" onChange={p => setPaging({ query, page: p })}/>}
      </>}
      {!device && !matches.length && <p className="muted">未找到设备，请核对车号、设备编号或 SN。</p>}
      <label className="inline-check"><input type="checkbox" checked={includeReleased} onChange={e => onIncludeReleased(e.target.checked)}/>包含已解除的设备关联（历史关联）</label>
      <small className="muted">默认按有效设备关联查询，包含已解决和已关闭的问题；问题状态仍由“查看”筛选。</small>
    </>}
  </section>;
}
