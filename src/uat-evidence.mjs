export function caseSteps(testCase) {
  if (!testCase) return [];
  if (testCase.uat_steps?.length) return testCase.uat_steps;
  return [{ id: testCase.record_id, activity: testCase.content }];
}

export function isInterfaceStep(step) {
  if (step.stepType) return step.stepType === "接口调用";
  return /(?:https?:\/\/|(?:^|\s)\/[\w-]+\/)/i.test(step.endpoint || "");
}

const text = value => String(value ?? '').trim();
export const ACTUAL_STEP_FIELDS = ['actualEndpoint', 'actualMethod', 'request', 'statusCode', 'response', 'observed', 'noRequest', 'noResponse'];

export function validateDefinitionSteps(steps) {
  if (!Array.isArray(steps) || !steps.length) throw Error('每条用例请填写操作步骤和预期结果');
  steps.forEach((step, index) => {
    const prefix = '步骤 ' + (index + 1) + ' · ';
    if (!text(step.activity) || !text(step.expected)) throw Error(prefix + '请填写操作步骤和预期结果');
    if (!isInterfaceStep(step)) return;
    if (!text(step.endpoint)) throw Error(prefix + '请填写接口 URL / 地址');
    if (step.noRequestBody === true && text(step.sample)) throw Error(prefix + '无请求体与请求报文不能同时填写');
    if (!text(step.sample) && step.noRequestBody !== true) throw Error(prefix + '请填写请求报文，或注明无请求体');
  });
}

export function validateRunSteps(steps) {
  steps.forEach((s,i) => {
    if (!isInterfaceStep(s) && !s.actualEndpoint?.trim()) return;
    const prefix = "步骤 " + (i + 1) + " · ";
    if (!s.actualEndpoint?.trim()) throw Error(prefix + "请填写本轮实际接口地址");
    if (s.noRequest && text(s.request)) throw Error(prefix + '无请求体与本轮请求报文不能同时填写');
    if (s.noResponse && text(s.response)) throw Error(prefix + '未收到响应与本轮响应报文不能同时填写');
    if (!s.request?.trim() && !s.noRequest) throw Error(prefix + "请填写本轮请求报文，或注明无请求体");
    if (!s.response?.trim() && !s.noResponse) throw Error(prefix + "请填写本轮响应报文，或注明未收到响应");
    if (s.noResponse && !s.observed?.trim()) throw Error(prefix + "请记录未收到响应时的现场观察");
    if (text(s.statusCode) && !/^[1-5]\d{2}$/.test(text(s.statusCode))) throw Error(prefix + 'HTTP 返回状态码须为 100–599，未记录时可留空');
  });
}

export function referenceInputs(step, previous, draft = {}) {
  const api = isInterfaceStep(step);
  const source = previous || { actualEndpoint: api ? step.endpoint : '', actualMethod: api ? step.method : undefined,
    request: step.sample, noRequest: api && step.noRequestBody === true };
  const noRequest = typeof draft.noRequest === 'boolean' ? draft.noRequest
    : !text(draft.request) && source.noRequest === true;
  const result = {
    ...draft,
    actualEndpoint: draft.actualEndpoint || source.actualEndpoint || '',
    request: draft.request || (noRequest ? '' : source.request || ''),
  };
  const method = draft.actualMethod || source.actualMethod;
  if (method) result.actualMethod = method;
  if (noRequest || typeof draft.noRequest === 'boolean') result.noRequest = noRequest;
  return result;
}

export function runSnapshot(testCase, evidence = {}) {
  return caseSteps(testCase).map(step => {
    const definition = structuredClone(step);
    // Actual results belong to this round, even if a legacy definition happens
    // to contain old evidence fields. Reuse is an explicit input-only action.
    for (const key of ACTUAL_STEP_FIELDS) delete definition[key];
    return { ...definition, ...Object.fromEntries(ACTUAL_STEP_FIELDS
      .filter(key => evidence[step.id]?.[key] !== undefined)
      .map(key => [key, evidence[step.id][key]])) };
  });
}
