import { isExecutablePlanTask, validDate, readPercentProgress, PERCENT_PROGRESS_MODES } from '../data-model/engineering/rules.mjs';
import { projectBusinessDay } from './project-time.mjs';
import { uid } from './data.mjs';

export const PERCENT_MODE_LABELS = {
  percent_overall: '整体百分比',
  percent_regions: '按区域填百分比',
};

export const usesPercentProgress = mode => PERCENT_PROGRESS_MODES.includes(mode);
export const canRegisterPercentProgress = (d, task) =>
  isExecutablePlanTask(task, d.tasks) && task.measure === '完成确认';

export const progressEvents = (d, taskId) => d.quantities.filter(
  event => event.task_id === taskId && event.execution_kind === '百分比进度');

export function describePercentProgress(event, language = 'zh') {
  const value = readPercentProgress(event);
  if (event.progress_mode === 'percent_overall')
    return { label: value.percent + '%', ratio: value.percent / 100, ready: value.percent === 100 };
  const done = value.regions.filter(region => region.percent === 100).length;
  const total = value.regions.length;
  return {
    label: language === 'en' ? `${done}/${total} areas at 100%` : `${done}/${total} 区域达 100%`,
    ratio: null, ready: done === total, regions: value.regions,
  };
}

export function percentProgress(d, task) {
  if (!usesPercentProgress(task?.progress_mode)) return null;
  const event = progressEvents(d, task.task_id).at(-1);
  if (!event) return { label: '待登记百分比', ready: false, event: null };
  return { ...describePercentProgress(event), event };
}

export function savePercentProgress(d, taskId, input, today = projectBusinessDay(d)) {
  const task = d.tasks.find(row => row.task_id === taskId);
  if (!canRegisterPercentProgress(d, task) || task.status === '已完成')
    throw Error('请选择可登记进度且尚未确认完成的任务');
  const latest = progressEvents(d, taskId).at(-1);
  if ((input.previousId || '') !== (latest?.record_id || ''))
    throw Error('进度已有更新，请重新打开登记表核对');
  if (task.progress_mode && task.progress_mode !== input.mode)
    throw Error('请沿用此动作的百分比登记方式');
  if (!validDate(today)) throw Error('项目业务日无效');
  if (task.actual_start && today < task.actual_start)
    throw Error('登记日期不能早于实际开始日期');
  const performer = d.members.find(member => member.member_id === input.performer && member.active !== '否' && member.name?.trim());
  if (!performer) throw Error('请选择在用的项目成员');
  const number = value => String(value ?? '').trim() ? Number(value) : null;
  const payload = input.mode === 'percent_regions' ? {
    regions: (input.regions || []).map(region => ({
      id: region.id || uid('AREA'), name: String(region.name ?? '').trim(), percent: number(region.percent),
    })),
  } : { percent: number(input.percent) };
  const event = {
    record_id: uid('EV'), task_id: taskId, record_kind: '实际执行',
    execution_kind: '百分比进度', progress_mode: input.mode,
    progress_payload: JSON.stringify(payload), business_date: today,
    performed_by: performer.member_id, performer_name: performer.name,
  };
  const value = readPercentProgress(event);
  if (latest?.progress_mode === 'percent_regions') {
    const ids = new Set(value.regions.map(region => region.id));
    if (readPercentProgress(latest).regions.some(region => !ids.has(region.id)))
      throw Error('请保留已登记的区域，可以更正名称及百分比');
  }
  if (latest?.progress_payload === event.progress_payload)
    throw Error('百分比和区域未变更');
  d.quantities.push(event);
  task.progress_mode = input.mode;
  if (value.percent > 0 || value.regions?.some(region => region.percent > 0)) {
    task.actual_start ||= today;
    task.status = '进行中';
  }
  return event;
}
