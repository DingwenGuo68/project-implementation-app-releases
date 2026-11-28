import React, { useMemo, useRef, useState } from 'react';
import { useApp } from './store.jsx';
import { ganttAlignmentCandidates, ganttDraggedDates, nearestGanttAlignment } from './gantt-view.mjs';
import { preparePlanDateChange, savePlanDateChange } from './plan-schedule.mjs';
import { PlanDateNotice } from './PlanDateNotice.jsx';
import { Btn, Field, Modal, Notice } from './ui.jsx';

const alignmentText = alignment => ({
  after: `接在 ${alignment.task} 之后 · ${alignment.date} 开始`,
  before: `接在 ${alignment.task} 之前 · ${alignment.date} 完成`,
  start: `与 ${alignment.task} 同时开始 · ${alignment.date}`,
  finish: `与 ${alignment.task} 同时完成 · ${alignment.date}`,
})[alignment.direction];

export function GanttLane({ item, table, days, label, onSelect, onPropose, alignmentContext, children }) {
  const gesture = useRef(null);
  const suppressClick = useRef(false);
  const [preview, setPreview] = useState(null);

  function dragPosition(event, drag) {
    const pixels = event.clientX - event.currentTarget.getBoundingClientRect().left - drag.x;
    drag.moved ||= Math.abs(pixels) >= 4;
    const offset = pixels * drag.daysPerPixel;
    const delta = drag.moved ? Math.round(offset) : 0;
    const alignment = drag.moved && !event.altKey
      ? nearestGanttAlignment(drag.candidates, offset, drag.daysPerPixel)
      : null;
    return { delta, alignment };
  }

  function stop(event) {
    const drag = gesture.current;
    gesture.current = null;
    setPreview(null);
    if (drag && event.currentTarget.hasPointerCapture(drag.pointerId))
      event.currentTarget.releasePointerCapture(drag.pointerId);
  }

  return <button type="button" className="gantt-lane" aria-label={label}
    onClick={event => {
      if (!suppressClick.current || event.detail === 0) onSelect();
      suppressClick.current = false;
    }}
    onPointerDown={event => {
      suppressClick.current = false;
      const part = event.target.closest('[data-gantt-drag]')?.dataset.ganttDrag;
      if (!item || !part || event.button !== 0 || !event.isPrimary) return;
      const lane = event.currentTarget.getBoundingClientRect();
      if (!lane.width) return;
      const candidates = alignmentContext
        ? ganttAlignmentCandidates(item, part, alignmentContext.visible, alignmentContext.tasksById, alignmentContext.timeline)
        : [];
      gesture.current = { pointerId: event.pointerId, part, x: event.clientX - lane.left,
        daysPerPixel: days / lane.width, delta: 0, alignment: null, candidates };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const drag = gesture.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const { delta, alignment } = dragPosition(event, drag);
      if (delta === drag.delta && alignment === drag.alignment) return;
      drag.delta = delta;
      drag.alignment = alignment;
      setPreview(delta || alignment ? { dates: alignment?.dates || ganttDraggedDates(item, drag.part, delta), alignment } : null);
    }}
    onPointerUp={event => {
      const drag = gesture.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const { delta, alignment } = dragPosition(event, drag);
      suppressClick.current = drag.moved;
      stop(event);
      if (!delta && !alignment) return;
      const free = ganttDraggedDates(item, drag.part, delta);
      const after = alignment?.dates || free;
      const before = Object.fromEntries(Object.keys(after).map(key => [key, item[key]]));
      if (Object.keys(after).every(key => before[key] === after[key])) return;
      onPropose({ table, id: item.task_id || item.milestone_id, name: item.name, before, after, alignment, free });
    }}
    onPointerCancel={stop}
    onLostPointerCapture={event => { if (gesture.current) stop(event); }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !gesture.current) return;
      suppressClick.current = true;
      stop(event);
    }}>
    {children(preview?.dates)}
    {preview?.alignment && <span aria-hidden="true" className="gantt-align-line" style={{ left: `${preview.alignment.position}%` }} />}
    {preview && <span className="gantt-drag-dates">
      {preview.alignment ? alignmentText(preview.alignment) :
        preview.dates.planned_date || [preview.dates.planned_start, preview.dates.planned_finish].filter(Boolean).join(' → ')}
    </span>}
  </button>;
}

export function GanttScheduleConfirmation({ change, onClose }) {
  const { data, commit, role } = useApp();
  const [after, setAfter] = useState(change.after);
  const [saveError, setSaveError] = useState('');
  const request = { ...change, after };
  const milestone = change.table === 'milestones';
  const fields = milestone ? [['planned_date', '计划日期']] : [['planned_start', '计划开始'], ['planned_finish', '计划完成']];
  const preview = useMemo(() => {
    try { return preparePlanDateChange(data, { ...change, after }); }
    catch (error) { return { error: error.message }; }
  }, [data, change, after]);
  const adjustedToChildren = preview.row && fields.some(([key]) => (preview.row[key] || '') !== (after[key] || ''));
  const aligned = change.alignment && fields.every(([key]) => after[key] === change.after[key]);
  const canUndoAlignment = aligned && fields.some(([key]) => change.free[key] !== after[key]);

  return <Modal title={milestone ? '确认里程碑改期' : '确认计划改期'} subtitle={change.name} onClose={onClose}>
    <form onSubmit={event => {
      event.preventDefault();
      try {
        if (role !== '项目经理') throw Error('计划改期由项目经理确认');
        commit(d => savePlanDateChange(d, request), `已调整计划日期：${change.name}`);
        onClose();
      } catch (error) { setSaveError(error.message); }
    }}>
      <div className="form-body form-grid">
        {aligned && <Notice tone="teal">
          <div className="actions">
            <span>{alignmentText(change.alignment)}。本次将按这些日期排期。</span>
            {canUndoAlignment && <Btn small type="button" onClick={() => {
              setAfter(change.free);
              setSaveError('');
            }}>使用自由拖动日期</Btn>}
          </div>
        </Notice>}
        {fields.map(([key, label]) => <Field key={key} label={label} required={key !== 'planned_start'}
          wide={milestone} hint={`原日期 ${change.before[key] || '未设置'}`}>
          <input type="date" required={key !== 'planned_start'} value={after[key] || ''} onChange={event => {
            const value = event.target.value;
            setSaveError('');
            setAfter(current => ({ ...current, [key]: value }));
          }} />
        </Field>)}
        {adjustedToChildren && <Notice>
          保存日期须覆盖已有下级计划。按当前下级排期，生效日期为 {[preview.row.planned_start, preview.row.planned_finish].filter(Boolean).join(' → ')}。
        </Notice>}
        {preview.linked?.length > 0 && <PlanDateNotice dateChanges={preview.linked} />}
        {!preview.error && !preview.changed && <Notice>可再调整日期，使其覆盖已有下级计划。</Notice>}
        {(preview.error || saveError) && <Notice tone="red">{preview.error || saveError}</Notice>}
      </div>
      <footer>
        <Btn type="button" onClick={onClose}>取消</Btn>
        <Btn primary type="submit" disabled={role !== '项目经理' || !preview.changed}>确认改期</Btn>
      </footer>
    </form>
  </Modal>;
}
