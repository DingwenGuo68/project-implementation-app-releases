import test from 'node:test';
import assert from 'node:assert/strict';
import { caseSteps, referenceInputs, runSnapshot, validateDefinitionSteps, validateRunSteps } from '../src/uat-evidence.mjs';

test('a retest keeps its own evidence and the definition seen on the day', () => {
  const example = { record_id: 'C1', uat_steps: [
    { id: 'a', activity: '接收请求', expected: '进入队列' },
    { id: 'b', activity: '确认到站' }
  ] };
  const first = runSnapshot(example, { a: { request: '{}', response: 'timeout' } });
  example.uat_steps[0].expected = '及时进入队列';
  const second = runSnapshot(example, { b: { observed: '已到站' } });
  assert.equal(first[0].expected, '进入队列');
  assert.equal(first[0].response, 'timeout');
  assert.equal(second[0].expected, '及时进入队列');
  assert.equal(second[0].response, undefined);
  assert.equal(second[1].observed, '已到站');
  assert.equal(first[1].observed, undefined);
});

test('old and bulk-created cases can record evidence with no definition migration', () => {
  const old = { record_id: 'legacy', content: '核对接收' };
  assert.deepEqual(caseSteps(null), []);
  assert.deepEqual(runSnapshot(old, { legacy: { observed:'收到' } }), [
    {id:'legacy', activity:'核对接收', observed:'收到'}
  ]);
  assert.equal(old.uat_steps, undefined);
});

test('API definitions require their address and an explicit request or no-body declaration', () => {
  const base = { id: 'API', stepType: '接口调用', activity: '查询订单', expected: '返回指定订单' };
  assert.throws(() => validateDefinitionSteps([base]), /URL/);
  assert.throws(() => validateDefinitionSteps([{ ...base, endpoint: '/orders/1' }]), /请求报文/);
  validateDefinitionSteps([{ ...base, endpoint: '/orders/1', method: 'GET', noRequestBody: true }]);
  validateDefinitionSteps([{ ...base, endpoint: '/orders/1', sample: '{"id":1}' }]);
  assert.throws(() => validateDefinitionSteps([{ ...base, endpoint: '/orders/1', sample: '{}', noRequestBody: true }]), /不能同时/);
  validateDefinitionSteps([{ stepType: '现场操作', activity: '观察货架', expected: '定位正确' }]);
});

test('template and prior-round reuse fill only request inputs and preserve explicit edits', () => {
  const template = { id: 'API', stepType: '接口调用', endpoint: '/orders/1', method: 'GET', noRequestBody: true };
  assert.deepEqual(referenceInputs(template), { actualEndpoint: '/orders/1', actualMethod: 'GET', request: '', noRequest: true });
  const prior = { actualEndpoint: '/stage/orders/1', actualMethod: 'HEAD', request: '', noRequest: true,
    statusCode: '200', response: 'old response', observed: 'old observation', noResponse: false };
  const carried = referenceInputs(template, prior);
  assert.deepEqual(carried, { actualEndpoint: '/stage/orders/1', actualMethod: 'HEAD', request: '', noRequest: true });
  const edited = { actualEndpoint: '/prod/orders/1', actualMethod: 'POST', request: '{"changed":true}', noRequest: false,
    response: 'new result', statusCode: '409', observed: '本轮观察' };
  assert.deepEqual(referenceInputs(template, prior, edited), edited);
  assert.equal(referenceInputs(template, prior, { noRequest: false }).noRequest, false);
  assert.equal(referenceInputs({ ...template, method: undefined }).actualMethod, undefined);
});

test('switching an API template to manual work does not reuse its hidden HTTP flags', () => {
  const manual = { id: 'MANUAL', stepType: '现场操作', activity: '观察入库', endpoint: '/old-api', method: 'POST',
    noRequestBody: true, sample: '现场测试数据' };
  assert.deepEqual(referenceInputs(manual), { actualEndpoint: '', request: '现场测试数据' });
  const previous = { actualEndpoint: '/previous-run', actualMethod: 'GET', noRequest: true, response: '旧响应' };
  assert.deepEqual(referenceInputs(manual, previous), { actualEndpoint: '/previous-run', actualMethod: 'GET', request: '', noRequest: true });
});

test('each API round stores only its own outputs and optional HTTP status', () => {
  const definition = { id: 'API', stepType: '接口调用', activity: '发送请求', endpoint: '/request', method: 'POST',
    sample: '{}', expected: '业务校验失败', expectedResponse: '{"error":"invalid"}',
    response: 'stray old response', statusCode: '200', observed: 'stray old observation' };
  const first = runSnapshot({ uat_steps: [definition] }, { API: { actualEndpoint: '/test/request', actualMethod: 'POST',
    request: '{}', statusCode: '400', response: '{"error":"invalid"}', observed: '符合负向测试预期' } });
  validateRunSteps(first);
  assert.equal(first[0].statusCode, '400');
  assert.equal(first[0].method, 'POST');
  assert.equal(first[0].actualMethod, 'POST');
  const next = runSnapshot({ uat_steps: [definition] });
  assert.equal(next[0].response, undefined);
  assert.equal(next[0].statusCode, undefined);
  assert.equal(next[0].observed, undefined);
  assert.throws(() => validateRunSteps([{ ...first[0], statusCode: '999' }]), /状态码/);
  assert.throws(() => validateRunSteps([{ ...first[0], response: '', noResponse: true, observed: '' }]), /现场观察/);
  validateRunSteps([{ ...first[0], response: '', statusCode: '', noResponse: true, observed: '等待 30 秒后超时' }]);
  assert.throws(() => validateRunSteps([{ ...first[0], noResponse: true }]), /不能同时/);
  assert.throws(() => validateRunSteps([{ ...first[0], noRequest: true }]), /不能同时/);
});
