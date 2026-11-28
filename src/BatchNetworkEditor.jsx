import React, { useMemo, useRef, useState } from 'react';
import { Btn, Field, Modal, Notice } from './ui.jsx';
import { useApp } from './store.jsx';
import { networkProfiles, profileIpPrefix } from './network-profiles.mjs';
import { NetworkProfiles } from './NetworkProfiles.jsx';
import { BatchNetworkPaste } from './BatchNetworkPaste.jsx';
import { batchNetworkRows, confirmBatchNetwork, fillBatchNetworkIps, networkCompletionPlan, networkDeviceNumber, previewBatchNetwork, saveBatchNetwork } from './batch-network.mjs';
import { currentMember } from './current-member.mjs';
import './batch-network.css';

const EMPTY = {};
const hasGridDraft = drafts => Object.values(drafts).some(values => Object.keys(values).length);

function readDraft(key) {
  try { return JSON.parse(localStorage.getItem(key)) || EMPTY; }
  catch { return EMPTY; }
}

export function BatchNetworkEditor({ taskId, onClose }) {
  const { data, commit, storageKey, today, role } = useApp();
  const draftKey = 'hik-batch-ip-draft:' + JSON.stringify([storageKey, taskId]);
  const [initial] = useState(() => readDraft(draftKey));
  const profiles = networkProfiles(data);
  const [profileId, setProfileId] = useState(initial.profileId || '');
  const profile = profiles.find(row => row.id === profileId) || profiles[0];
  const task = data.tasks.find(row => row.task_id === taskId);
  const [drafts, setDrafts] = useState(initial.drafts || EMPTY);
  const values = drafts[profile?.id] || EMPTY;
  const [start, setStart] = useState(initial.start || '');
  const [error, setError] = useState('');
  const drag = useRef(null);
  const grid = useRef(null);
  const [range, setRange] = useState(null);
  const [pasteOpen, setPasteOpen] = useState(!!initial.pasteOpen);
  const [paste, setPaste] = useState(initial.paste || EMPTY);
  const [returnToGroups, setReturnToGroups] = useState(!!initial.returnToGroups);
  const [exitPrompt, setExitPrompt] = useState(false);
  const snapshot = { profileId, drafts, start, pasteOpen, paste, returnToGroups };
  const requestClose = () => {
    if (exitPrompt) setExitPrompt(false);
    else if (hasGridDraft(drafts) || paste.text?.trim() || start.trim()) setExitPrompt(true);
    else leave(false);
  };
  function leave(keep) {
    try {
      if (keep) localStorage.setItem(draftKey, JSON.stringify(snapshot));
      else localStorage.removeItem(draftKey);
      onClose();
    } catch {
      setError('本机无法保存或清理草稿，请复制清单后再试。');
    }
  }
  const rows = useMemo(() => profile ? batchNetworkRows(data, taskId, profile.id) : [], [data, taskId, profile]);
  const { errors, warnings, pending } = useMemo(
    () => previewBatchNetwork(data, taskId, profile?.id, values), [data, taskId, profile, values]);
  const completion = useMemo(() => networkCompletionPlan(data, taskId, pending.map(row => row.id)), [data, taskId, pending]);
  const members = data.members.filter(member => member.active !== '否' && member.name?.trim());
  const [confirmDone, setConfirmDone] = useState(true);
  const [doneDate, setDoneDate] = useState(today);
  const [performer, setPerformer] = useState(() => currentMember(data, role)?.member_id ||
    (members.some(member => member.member_id === task?.owner_id) ? task.owner_id : ''));
  const willConfirm = !!completion && confirmDone;
  const valueFor = row => values[row.id] ?? row.record?.ip ?? '';
  const setValues = next => setDrafts(previous => ({ ...previous, [profile.id]: next }));
  const fill = (first, last, seed) => {
    if (first < 0) return;
    try {
      setValues(fillBatchNetworkIps(profile, rows, values, first, last, seed));
      setError('');
    } catch (failure) { setError(failure.message); }
  };
  const move = event => {
    if (!drag.current) return;
    const rect = grid.current.getBoundingClientRect();
    if (event.clientY > rect.bottom - 24) grid.current.scrollTop += 26;
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-ip-row]');
    if (!row || !grid.current.contains(row)) return;
    drag.current.last = Math.max(drag.current.first, Number(row.dataset.ipRow));
    setRange({ ...drag.current });
  };
  const stop = event => {
    const current = drag.current;
    if (current && event.type !== 'pointercancel' && current.last > current.first)
      fill(current.first, current.last, valueFor(rows[current.first]));
    drag.current = null;
    setRange(null);
  };
  const firstBlank = rows.findIndex(row => !row.locked && !String(valueFor(row)).trim());
  const focusIssue = () => {
    const index = rows.findIndex(row => errors.has(row.id));
    grid.current.querySelector(`[data-ip-row="${index}"] input`)?.focus();
  };
  return <Modal wide title="批量填写 IP" subtitle={task?.name} onClose={requestClose}>
    <div className="form-body batch-network-body">
      {!profile ? <>
        <Notice>先设置设备使用的网段和可分配 IP 范围。</Notice>
        <NetworkProfiles />
      </> : <>
        <div className="form-grid">
          <Field label="网段"><select value={profile.id} onChange={event => { setProfileId(event.target.value); setStart(''); setError(''); }}>
            {profiles.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select></Field>
          {!pasteOpen && <Field label="起始 IP" hint={profileIpPrefix(profile).length === 3 ? '可填完整地址或最后一段。' : '请填完整地址。'}>
            <input value={start} onChange={event => setStart(event.target.value)} placeholder={profile.start_ip} />
          </Field>}
        </div>
        <div className="batch-network-toolbar">
          <span>{profile.start_ip} – {profile.end_ip} · 网关 {profile.gateway} · 掩码 {profile.subnet}</span>
          <div className="actions">
            <Btn small onClick={() => setPasteOpen(!pasteOpen)}>{pasteOpen ? '收起粘贴' : '粘贴 IP 清单'}</Btn>
            {!pasteOpen && <Btn small disabled={firstBlank < 0} onClick={() => fill(rows.findIndex(row => !row.locked), rows.length - 1, start || profile.start_ip)}>向下填充空白</Btn>}
          </div>
        </div>
        <div hidden={!pasteOpen}>
          <BatchNetworkPaste taskId={taskId} profileId={profile.id} values={values} drafts={drafts} paste={paste} setPaste={setPaste}
            onApply={(next, groupId) => {
              if (groupId) {
                setDrafts(previous => ({ ...previous, [groupId]: next }));
                setProfileId(groupId);
                setStart('');
              } else {
                setValues(next);
                setPaste({ ...paste, appliedProfileId: profile.id });
              }
              setReturnToGroups(!!groupId);
              setPasteOpen(false);
              setError('');
            }} />
        </div>
        {!pasteOpen && <>
        <p className="muted">按设备编号排序。从已填 IP 的右侧手柄向下拖动，或用起始 IP 一次填充空白；已有地址保留。</p>
        <div ref={grid} className="batch-network-grid">
          <table aria-label="逐设备 IP 登记">
            <thead><tr><th scope="col">设备编号</th><th scope="col">IP 地址</th><th scope="col">核对结果</th></tr></thead>
            <tbody>{rows.map((row, index) => {
              const problem = errors.get(row.id), warning = warnings.get(row.id);
              const label = networkDeviceNumber(row.device);
              const value = valueFor(row);
              return <tr key={row.id} data-ip-row={index} className={range && index >= range.first && index <= range.last ? 'ip-fill-range' : undefined}>
                <th scope="row">{label}</th>
                <td><div className="ip-fill-cell">
                  <input aria-label={label + ' IP 地址'} aria-invalid={!!problem} disabled={!!row.locked}
                    value={value} onChange={event => { setValues({ ...values, [row.id]: event.target.value }); setError(''); }} />
                  {!!value && !row.locked && index < rows.length - 1 &&
                    <button type="button" className="ip-fill-handle" aria-label={label + ' 向下填充'} title="向下拖动填充"
                      onClick={event => { if (event.detail === 0) fill(index, rows.length - 1, value); }}
                      onPointerDown={event => {
                        event.currentTarget.setPointerCapture(event.pointerId);
                        drag.current = { first: index, last: index };
                        setRange(drag.current);
                      }} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop}>+</button>}
                </div></td>
                <td className={problem ? 'ip-conflict' : warning ? 'ip-warning' : 'muted'}>
                  {problem || warning || row.locked || (Object.hasOwn(values, row.id) && value !== (row.record?.ip || '') ? '待保存' : row.record ? '已登记' : '待填写')}
                </td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        {!rows.length && <Notice>请先在实施任务设置中关联需要登记网络的台账设备。</Notice>}
        <div className="batch-network-toolbar" aria-live="polite">
          <span>待保存 {pending.length} 项{errors.size ? ` · ${errors.size} 台需修正` : ''}{warnings.size ? ` · ${warnings.size} 台跨网段提示` : ''}</span>
          {!!errors.size && <Btn small onClick={focusIssue}>定位首个问题</Btn>}
        </div>
        {completion && <div className="batch-network-confirm">
          <label className="inline-check">
            <input type="checkbox" checked={confirmDone} onChange={event => setConfirmDone(event.target.checked)} />
            <span>同时确认入网完成：{completion.mode === 'items'
              ? `已有 IP 且未确认的 ${completion.count} 台逐台确认`
              : `本任务 ${completion.ipDevices} 台设备已有 IP，原已完成 ${completion.completed}，补登 ${completion.count} 台`}</span>
          </label>
          {confirmDone && <div className="form-grid">
            <Field label="实际执行人" required><select value={performer} onChange={event => setPerformer(event.target.value)}>
              <option value="">请选择</option>
              {members.map(member => <option key={member.member_id} value={member.member_id}>{member.name}</option>)}
            </select></Field>
            <Field label="完成日期" required><input type="date" max={today} value={doneDate} onChange={event => setDoneDate(event.target.value)} /></Field>
          </div>}
        </div>}
        </>}
      </>}
      {exitPrompt && <Notice tone="amber">还有未保存的填表内容。保留草稿可稍后继续，放弃修改会清除此任务的本机草稿。</Notice>}
      {error && <Notice tone="red">{error}</Notice>}
    </div>
    <footer>
      {exitPrompt ? <>
        <Btn onClick={() => setExitPrompt(false)}>继续编辑</Btn>
        <Btn onClick={() => leave(false)}>放弃修改</Btn>
        <Btn primary onClick={() => leave(true)}>保留草稿</Btn>
      </> : <>
      <Btn onClick={pasteOpen ? () => setPasteOpen(false) : requestClose}>{pasteOpen ? '返回 IP 表格' : '返回'}</Btn>
      {profile && !pasteOpen && <Btn primary disabled={(!pending.length && !willConfirm) || !!errors.size} onClick={() => {
        try {
          commit(next => {
            if (pending.length) saveBatchNetwork(next, taskId, profile.id, values);
            if (willConfirm) confirmBatchNetwork(next, taskId, { date: doneDate, performer }, today);
          }, [pending.length && '批量保存设备 IP', willConfirm && '确认入网完成'].filter(Boolean).join('并'));
          const nextDrafts = { ...drafts };
          delete nextDrafts[profile.id];
          setDrafts(nextDrafts);
          const keepPaste = returnToGroups || !!paste.text?.trim() && paste.appliedProfileId !== profile.id;
          const nextPaste = keepPaste ? paste : EMPTY;
          setReturnToGroups(false);
          setPasteOpen(keepPaste);
          setPaste(nextPaste);
          setStart('');
          if (keepPaste || hasGridDraft(nextDrafts)) {
            if (localStorage.getItem(draftKey)) localStorage.setItem(draftKey, JSON.stringify({
              ...snapshot, drafts: nextDrafts, paste: nextPaste,
              pasteOpen: keepPaste, returnToGroups: false, start: '',
            }));
          } else leave(false);
        } catch (failure) { setError(failure.message); }
      }}>{willConfirm ? (pending.length ? '保存 IP 并确认入网' : `确认入网完成（${completion.count} 台）`) : '保存 IP 配置'}</Btn>}
      </>}
    </footer>
  </Modal>;
}
