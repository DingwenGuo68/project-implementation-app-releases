import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createTranslator } from '../src/i18n.mjs';

const table = JSON.parse(fs.readFileSync(new URL('../src/i18n-en.json', import.meta.url), 'utf8'));
const t = createTranslator(table);

test('exact strings, patterns with values and surrounding spaces translate', () => {
  assert.equal(t('项目设置'), 'Settings');
  assert.equal(t('  项目设置 '), '  Settings ');
  assert.equal(t('已确认 80 / 100 台'), '80 / 100 units confirmed');
  assert.equal(t('合同签订'), 'Contract Signing');
});

test('text assembled at run time is translated piece by piece, user data stays as written', () => {
  assert.equal(t('合同 · 已完成'), 'Contract · Completed');
  assert.equal(t('8.6.1 出入库业务场景联调'), '8.6.1 Inbound/Outbound Scenario Testing');
  assert.equal(t('一期机器人 · 李工 · 09/25 到期'), 'Phase 1 robots · Eng. Li · due 09/25');
  assert.equal(t('我的自定义任务'), null);
  assert.equal(t('Already English'), null);
});

test('every extracted interface string has an English translation', () => {
  const todo = JSON.parse(fs.readFileSync(new URL('../i18n/todo.json', import.meta.url), 'utf8'));
  const missing = todo.filter(e => t(e.text) == null).map(e => e.text);
  assert.deepEqual(missing, []);
});
