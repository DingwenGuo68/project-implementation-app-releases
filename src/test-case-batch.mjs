import { uid } from './data.mjs';
import { testExecutionTasks, validateRow } from './domain.mjs';
import { validDate, validateExecutions } from '../data-model/engineering/rules.mjs';

const caseKey = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();

export function previewTestCaseBatch(data, taskId, { text, category, plannedDate }) {
  const task = testExecutionTasks(data).find(row => row.task_id === taskId && row.quantity_source === '逐项用例');
  if (!task) throw Error('请选择本项目有效的逐项测试任务');
  if (task.status === '已完成') throw Error('本任务已确认完成，请先核对计划后再增加目标用例');
  const common = { task_id: taskId, category: String(category ?? '').trim(), active: '是' };
  if (data.projectOptions?.inactive?.testKinds?.includes(common.category)) throw Error('该用例分类已停用');
  if (!common.category) throw Error('请填写用例分类');
  if (plannedDate) {
    if (!validDate(plannedDate)) throw Error('请选择有效的用例计划日期');
    common.planned_date = plannedDate;
  }
  const lines = String(text ?? '').split(/\r\n|\n|\r/).map(line => line.trim()).filter(Boolean);
  if (['测试内容', '用例内容', '用例名称'].includes(lines[0])) lines.shift();
  if (!lines.length) throw Error('请填写至少一条测试用例');
  const cases = data.tests.filter(row => row.task_id === taskId);
  const existing = new Set(cases.map(row => caseKey(row.content)));
  const seen = new Set();
  const rows = lines.map(content => {
    const key = caseKey(content);
    const reason = existing.has(key) ? '本任务已有同名用例' : seen.has(key) ? '本批内容重复' : '';
    seen.add(key);
    const row = { ...common, content };
    if (!reason) validateRow('tests', row, data);
    return { row, reason };
  });
  const ready = rows.filter(row => !row.reason).length;
  return { rows, ready, skipped: rows.length - ready, target: cases.filter(row => row.active === '是').length + ready };
}

export function applyTestCaseBatch(data, taskId, input) {
  const report = previewTestCaseBatch(data, taskId, input);
  if (!report.ready) return report;
  const tests = [...data.tests, ...report.rows.filter(item => !item.reason).map(({ row }) => ({
    ...row, record_id: uid('CASE'),
  }))];
  const task = data.tasks.find(row => row.task_id === taskId);
  const changed = { ...task, planned_quantity: report.target };
  validateExecutions(data.tasks.map(row => row === task ? changed : row), data.quantities, tests);
  data.tests = tests;
  Object.assign(task, changed);
  data.project.current_plan_version++;
  return report;
}
