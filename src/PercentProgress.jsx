import React, { useState } from 'react';
import { readPercentProgress } from '../data-model/engineering/rules.mjs';
import { uid } from './data.mjs';
import { describePercentProgress, PERCENT_MODE_LABELS, progressEvents, savePercentProgress } from './percent-progress.mjs';
import { useApp } from './store.jsx';
import { Btn, Field, Notice } from './ui.jsx';
import './percent-progress.css';

export function PercentProgressHistory({ taskId }) {
  const { data } = useApp();
  const history = progressEvents(data, taskId);
  if (!history.length) return null;
  return <details className="percent-history">
    <summary>百分比登记历史（{history.length}）</summary>
    <ul>{history.slice().reverse().map(event => {
      const value = describePercentProgress(event);
      return <li key={event.record_id}>
        <strong>{event.business_date} · {value.label}</strong>
        <span>{event.performer_name}</span>
        {value.regions && <small>{value.regions.map(area => `${area.name} ${area.percent}%`).join('、')}</small>}
      </li>;
    })}</ul>
  </details>;
}

export function PercentProgressEditor({ task, progress, onClose }) {
  const { data, commit, today } = useApp();
  const [latest] = useState(progress?.event);
  const prior = latest ? readPercentProgress(latest) : {};
  const members = data.members.filter(member => member.active !== '否' && member.name?.trim());
  const [mode, setMode] = useState(task.progress_mode || 'percent_overall');
  const [percent, setPercent] = useState(prior.percent ?? '');
  const [areas, setAreas] = useState(() => prior.regions || [{ id: uid('AREA'), name: '', percent: '' }]);
  const [performer, setPerformer] = useState(() =>
    members.length === 1 ? members[0].member_id : members.some(m => m.member_id === latest?.performed_by) ? latest.performed_by : '');
  const [error, setError] = useState('');
  const savedAreas = new Set((prior.regions || []).map(row => row.id));
  const editArea = (id, changes) => setAreas(rows => rows.map(row => row.id === id ? { ...row, ...changes } : row));
  return (
    <form className="percent-editor" onSubmit={event => {
      event.preventDefault();
      try {
        commit(d => savePercentProgress(d, task.task_id, {
          mode, percent, regions: areas, performer, previousId: latest?.record_id,
        }), '登记百分比进度：' + task.name);
        onClose();
      } catch (err) { setError(err.message); }
    }}>
      <div className="form-grid">
        <Field label="百分比登记方式">
          <select value={mode} disabled={!!task.progress_mode} onChange={event => setMode(event.target.value)}>
            {Object.entries(PERCENT_MODE_LABELS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
        </Field>
        <Field label="执行人" required>
          <select required value={performer} onChange={event => setPerformer(event.target.value)}>
            <option value="">{members.length ? '请选择项目成员' : '请先在项目资料与团队添加成员'}</option>
            {members.map(member => <option value={member.member_id} key={member.member_id}>{member.name}</option>)}
          </select>
        </Field>
        {mode === 'percent_overall' && <Field label="整体进度（%）" required hint="填写截至本次登记的累计进度。">
          <input required type="number" min="0" max="100" step="any" value={percent} onChange={e => setPercent(e.target.value)} />
        </Field>}
      </div>
      {mode === 'percent_regions' && <>
        <p className="muted">自行命名区域，填写各区累计进度。每个区域达到 100% 后可确认完成。</p>
        <div className="percent-areas">
          {areas.map((area, index) => <div className="percent-area" key={area.id}>
            <Field label={`区域名称 ${index + 1}`} required>
              <input required value={area.name} placeholder="如 A 区、东侧通道" onChange={e => editArea(area.id, { name: e.target.value })} />
            </Field>
            <Field label={`区域进度（%） ${index + 1}`} required>
              <input required type="number" min="0" max="100" step="any" value={area.percent} onChange={e => editArea(area.id, { percent: e.target.value })} />
            </Field>
            {!savedAreas.has(area.id) && areas.length > 1 && <Btn small type="button" aria-label={`移除未保存区域 ${index + 1}`}
              onClick={() => setAreas(rows => rows.filter(row => row.id !== area.id))}>移除</Btn>}
          </div>)}
        </div>
        <Btn small type="button" onClick={() => setAreas(rows => [...rows, { id: uid('AREA'), name: '', percent: '' }])}>添加区域</Btn>
      </>}
      {error && <Notice tone="red">{error}</Notice>}
      <div className="percent-editor-actions">
        <span className="muted">登记日期 {today}</span>
        <Btn small type="button" onClick={onClose}>取消登记</Btn>
        <Btn small primary type="submit" disabled={!members.length}>保存百分比</Btn>
      </div>
    </form>
  );
}
