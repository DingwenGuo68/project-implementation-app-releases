import React, { useMemo, useRef, useState } from 'react';
import { useApp } from './store.jsx';
import { Btn, Field } from './ui.jsx';
import { previewNetworkGroups, previewNetworkPaste, retainNetworkGroupSelections } from './network-paste.mjs';
import { networkProfiles } from './network-profiles.mjs';

export function BatchNetworkPaste({ taskId, profileId, values, drafts, paste, setPaste, onApply }) {
  const { data } = useApp();
  const { text = '', review = false, mixed = false, selections = {} } = paste;
  const [problemsOnly, setProblemsOnly] = useState(false);
  const input = useRef(null);
  const profiles = networkProfiles(data);
  const preview = useMemo(() => review ? (mixed ? previewNetworkGroups(data, taskId, drafts, text, selections) :
    previewNetworkPaste(data, taskId, profileId, values, text)) : null,
    [review, mixed, data, taskId, profileId, values, drafts, text, selections]);
  const blocking = preview?.rows.filter(row => row.error).length || 0;
  const hints = preview?.rows.filter(row => row.warning).length || 0;
  const visible = preview?.rows.filter(row => !problemsOnly || row.error || row.warning) || [];
  const selectLine = line => {
    const parts = text.split('\n');
    const start = parts.slice(0, line - 1).reduce((length, part) => length + part.length + 1, 0);
    input.current.focus();
    input.current.setSelectionRange(start, start + parts[line - 1].length);
  };
  return <section className="batch-ip-paste" aria-label="Excel IP 清单">
    <Field label="设备编号和 IP" hint="从 Excel 复制这两列后粘贴，表头可保留。">
      <textarea ref={input} rows={4} value={text} onChange={event => {
        const nextText = event.target.value;
        setPaste({ ...paste, text: nextText, appliedProfileId: '', selections: retainNetworkGroupSelections(text, nextText, selections) });
      }}
        placeholder={'设备编号\tIP\nQ1P-DEMO-001\t192.0.2.18'} spellCheck={false} />
    </Field>
    <div className="batch-network-toolbar">
      <Btn small disabled={!text.trim()} onClick={() => { setPaste({ ...paste, review: true }); setProblemsOnly(false); }}>核对粘贴清单</Btn>
      {profiles.length > 1 && <label className="inline-check"><input type="checkbox" checked={mixed}
        onChange={event => { setPaste({ ...paste, mixed: event.target.checked }); setProblemsOnly(false); }} />按 IP 建议网段</label>}
    </div>
    {preview && <>
      <div className="batch-network-toolbar" aria-live="polite">
        <span>共 {preview.rows.length} 行 · {blocking} 行需修正{hints ? ` · ${hints} 行有提示` : ''}</span>
        <div className="actions">
          <label className="inline-check"><input type="checkbox" checked={problemsOnly}
            onChange={event => setProblemsOnly(event.target.checked)} />只看问题行</label>
          {!mixed && <Btn small primary disabled={!preview.rows.length || !!blocking} onClick={() => onApply(preview.values)}>应用到 IP 表格</Btn>}
        </div>
      </div>
      {mixed && !!preview.groups.length && <div className="actions">
        {preview.groups.map(group => <Btn small key={group.profileId}
          disabled={!group.pending || group.rows.some(row => row.error)}
          onClick={() => onApply(group.values, group.profileId)}>
          {profiles.find(profile => profile.id === group.profileId)?.name} · {group.pending ? `应用 ${group.pending} 项` : '无变更'}
        </Btn>)}
      </div>}
      <div className="batch-network-grid batch-ip-paste-preview">
        <table aria-label="粘贴清单核对结果">
          <thead><tr><th scope="col">原行</th><th scope="col">设备编号</th><th scope="col">当前 IP</th><th scope="col">粘贴 IP</th>{mixed && <th scope="col">建议网段</th>}<th scope="col">核对结果</th></tr></thead>
          <tbody>{visible.map(row => <tr key={row.line}>
            <td>{row.error || row.warning ? <button className="link-btn" type="button" aria-label={`定位原行 ${row.line}`}
              onClick={() => selectLine(row.line)}>{row.line}</button> : row.line}</td>
            <td>{row.number || '—'}</td>
            <td>{row.previous || '—'}</td>
            <td>{row.resolved || row.ip || '—'}</td>
            {mixed && <td>{row.profileChoices && row.profileChoices.length !== 1 ?
              <select aria-label={`原行 ${row.line} 的网段`} value={selections[row.line] || ''}
                onChange={event => setPaste({ ...paste, selections: { ...selections, [row.line]: event.target.value } })}>
                <option value="">请选择</option>
                {profiles.filter(profile => !row.profileChoices.length || row.profileChoices.includes(profile.id))
                  .map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
              </select> : profiles.find(profile => profile.id === row.profileId)?.name || '—'}</td>}
            <td className={row.error ? 'ip-conflict' : row.warning ? 'ip-warning' : 'muted'}>
              {row.error || row.warning || (row.previous === row.resolved ? '地址相同' : row.previous ? '待更新' : '待登记')}
            </td>
          </tr>)}</tbody>
        </table>
        {!visible.length && <p className="muted">{problemsOnly ? '没有问题行' : '没有可核对的数据行'}</p>}
      </div>
    </>}
  </section>;
}
