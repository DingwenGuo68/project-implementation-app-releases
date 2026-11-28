const ZH = {
  sheetName: '项目甘特图', ganttTitle: '计划与甘特', taskName: '任务名称', owner: '负责人',
  plannedStart: '计划开始', plannedFinish: '计划完成', actualStart: '实际开始', actualFinish: '实际完成',
  baselineStart: '基线开始', baselineFinish: '基线完成', status: '状态', progress: '完成进度',
  progressBasis: '进度口径', track: '轨迹', planned: '计划', actual: '实际执行', baseline: '基线',
  hierarchy: '层级', asOf: '数据截至', planVersion: '计划版本', exportedAt: '导出时间', range: '时间范围',
  selected: '所选', context: '补充层级', snapshot: '独立展示快照', notStarted: '未开始',
  inProgress: '进行中', completed: '已完成', pendingReview: '待复核', noStart: '开始未填',
  unfinished: '未完成', print: '打印 / 保存为 PDF', close: '关闭', plannedDates: '计划日期',
  actualDates: '实际执行日期', day: '日', week: '周', month: '月',
  editDatesNote: '修改日期后，甘特条在当前时间轴内自动更新。进行中的实际条截至数据业务日，空白“实际完成”不表示已经完成。',
  fileNote: '文件为所选条目的导出快照。Excel中修改日期不会写回App；超出当前时间轴的日期需重新导出或扩展时间轴。',
  footerNote: '项目计划快照', unavailable: '未设置', actions: '项动作',
  withPendingReview: '（含待复核）', noActiveActions: '暂无有效动作', unconfirmedFinish: '完成日期未确认',
  unnamed: '（未命名）', project: '项目', page: '第', of: '/', unknown: '未填写', rangeSeparator: '至',
  cancelled: '已取消', blocked: '受阻', awaitingConfirmation: '待确认', notApplicable: '不适用',
  paused: '已暂停', delayed: '已延期', resolved: '已解决', closed: '已关闭', open: '待处理',
  eachBucket: '每格', bucketDay: '一天', bucketWeek: '一周', bucketMonth: '一月',
  weekStartLabel: '标起始日', completeDatesNote: '日期列为完整排期',
  printInstructions: '在打印窗口选择“另存为 PDF”；若颜色未显示，请开启“背景图形”。长任务名可能增加实际页数。',
  previewTruncated: '预览前 {shown} 项；导出包含全部 {total} 项，不受这里的预览长度限制。',
  previewSummary: '{selected} 项内容 + {context} 项上级层级',
  snapshotNote: '本文件为项目计划快照；在导出文件中修改不会回写 App。',
  businessDateNote: '数据按App业务日{asOf}读取；导出时间另行记录，两者不是同一日期。',
  progressSnapshotNote: '完成进度是本次导出的确认快照，不会因在文件中修改计划日期而重新计算。',
  appRulesNote: '导出文件不执行App中的父子日期联动与依赖检查；正式调整请回App维护后重新导出。',
  summaryProgressNote: '汇总进度按原项目全部有效执行动作的确认完成项数统计，不按导出子集重算，不混加不同数量单位。',
  progressRulesNote: '整体进行中的动作不推算百分比；量化动作使用原确认量，待复核动作不视为已完成。',
  contextOnlyNote: '补充{count}项上级仅用于保留名称层级，不附带未选条目的日期、人员或进度。',
  actualNote: '实际条表示已记录执行；进行中且已开工的实际条截至业务日{asOf}，实际完成日期仍留空。',
  partialWindowNote: '{count}项所选条目的计划未完整落在时间窗口内；条目保留，甘特条仅显示窗口交集。',
};

const EN = {
  sheetName: 'Project Gantt', ganttTitle: 'Project plan & Gantt', taskName: 'Task / node', owner: 'Owner',
  plannedStart: 'Planned start', plannedFinish: 'Planned finish', actualStart: 'Actual start', actualFinish: 'Actual finish',
  baselineStart: 'Baseline start', baselineFinish: 'Baseline finish', status: 'Status', progress: 'Progress',
  progressBasis: 'Progress basis', track: 'Track', planned: 'Plan', actual: 'Actual execution', baseline: 'Baseline',
  hierarchy: 'Hierarchy', asOf: 'Business date', planVersion: 'Plan version', exportedAt: 'Exported', range: 'Time range',
  selected: 'Selected', context: 'Hierarchy rows', snapshot: 'Standalone snapshot', notStarted: 'Not started',
  inProgress: 'In progress', completed: 'Completed', pendingReview: 'Pending review', noStart: 'Start not recorded',
  unfinished: 'Not completed', print: 'Print / Save as PDF', close: 'Close', plannedDates: 'Planned dates',
  actualDates: 'Actual execution dates', day: 'day', week: 'week', month: 'month',
  editDatesNote: 'Changing dates updates bars within the current timeline. Ongoing actual execution is shown through the business date; a blank Actual finish does not mean completion.',
  fileNote: 'Selected-items snapshot. Changes in this file do not update the App. Re-export or extend the timeline when dates move outside its current bounds.',
  footerNote: 'Project plan snapshot', unavailable: 'Not set', actions: 'actions',
  withPendingReview: ' (includes pending review)', noActiveActions: 'No active actions', unconfirmedFinish: 'Finish date not confirmed',
  unnamed: '(Unnamed)', project: 'Project', page: 'Page', of: 'of', unknown: 'Not recorded', rangeSeparator: '–',
  cancelled: 'Cancelled', blocked: 'Blocked', awaitingConfirmation: 'Awaiting confirmation', notApplicable: 'Not applicable',
  paused: 'Paused', delayed: 'Delayed', resolved: 'Resolved', closed: 'Closed', open: 'Open',
  eachBucket: 'Each column', bucketDay: 'one day', bucketWeek: 'one week', bucketMonth: 'one month',
  weekStartLabel: 'start date shown', completeDatesNote: 'Date columns show complete schedules',
  printInstructions: 'Choose Save as PDF in the print dialog. Enable background graphics if colors are missing. Long task names may increase the actual page count.',
  previewTruncated: 'Preview shows the first {shown} rows; the export includes all {total} rows.',
  previewSummary: '{selected} selected rows + {context} hierarchy rows',
  snapshotNote: 'This file is a project-plan snapshot. Changes made in the exported file do not update the App.',
  businessDateNote: 'Data is read as of the App business date {asOf}. The export timestamp is recorded separately and is not the same date.',
  progressSnapshotNote: 'Progress is a snapshot of confirmed completion at export time. Editing planned dates in this file does not recalculate it.',
  appRulesNote: 'The exported file does not run App parent-child scheduling or dependency checks. Make formal schedule changes in the App and export again.',
  summaryProgressNote: 'Summary progress counts confirmed completed actions across the complete original active plan, not the selected export subset. Different quantity units are not added together.',
  progressRulesNote: 'No percentage is inferred for an ordinary action in progress. Quantity actions use original confirmations; actions pending review are not treated as completed.',
  contextOnlyNote: '{count} additional parent rows retain names and hierarchy only. They do not include dates, owners or progress from unselected items.',
  actualNote: 'Actual bars show recorded execution. An ongoing action with a recorded start is drawn through business date {asOf}; its Actual finish remains blank.',
  partialWindowNote: '{count} selected schedules are not fully inside this time window. Their rows are retained; bars show only the intersection with the window.',
};

const dictionaries = Object.freeze({ zh: Object.freeze(ZH), en: Object.freeze(EN) });

export function exportText(language = 'zh') {
  if (typeof language !== 'string' || !Object.hasOwn(dictionaries, language)) throw Error('导出语言请选择 zh 或 en / Export language must be zh or en');
  return dictionaries[language];
}

export function exportMessage(language, key, values = {}) {
  const t = exportText(language), message = t[key];
  if (typeof message !== 'string') throw Error('Unknown export text key: ' + key);
  return message.replace(/\{([A-Za-z]+)\}/g, (match, name) => Object.hasOwn(values, name) ? String(values[name]) : match);
}

export function exportStatus(language, status) {
  const t = exportText(language);
  if (language === 'zh') return String(status || '');
  const known = { '未开始': 'notStarted', '进行中': 'inProgress', '已完成': 'completed', '待复核': 'pendingReview',
    '已取消': 'cancelled', '受阻': 'blocked', '待确认': 'awaitingConfirmation', '不适用': 'notApplicable',
    '已暂停': 'paused', '已延期': 'delayed', '已解决': 'resolved', '已关闭': 'closed', '待处理': 'open' };
  return Object.hasOwn(known, status) ? t[known[status]] : String(status || '');
}

export function exportUnit(language, unit) {
  exportText(language);
  const known = { '台': 'units', '套': 'sets', '米': 'm', '项': 'actions' };
  return language === 'en' && Object.hasOwn(known, unit) ? known[unit] : String(unit || '');
}
