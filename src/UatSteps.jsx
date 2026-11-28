import React, { useState } from "react";
import { uid } from "./data.mjs";
import { Btn, Field, Modal } from "./ui.jsx";
import "./uat-steps.css";
import { isInterfaceStep, referenceInputs } from "./uat-evidence.mjs";

const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const definition = [
  ["system", "参与系统或岗位"], ["activity", "操作步骤"], ["endpoint", "用例 URL / 操作菜单"],
  ["method", "请求方式"], ["fields", "所用字段"], ["sample", "请求报文 / 测试数据"],
  ["expected", "预期结果"], ["expectedResponse", "预期返回报文"],
];
const actual = [
  ["actualEndpoint", "本轮实际 URL"], ["actualMethod", "本轮请求方式"],
  ["request", "本轮请求报文"], ["statusCode", "返回状态码"],
  ["response", "本轮返回结果 / 响应报文"], ["observed", "本轮实际结果或现场观察"],
];
const messageKeys = new Set(["sample", "expectedResponse"]);
const hasText = value => !!String(value ?? "").trim();

function MethodSelect({ value, onChange }) {
  return <select value={value || ""} onChange={event => onChange(event.target.value)}>
    <option value="">未标注</option>
    {value && !methods.includes(value) && <option value={value}>{value}</option>}
    {methods.map(method => <option key={method}>{method}</option>)}
  </select>;
}

export function StepEditor({ steps, onChange, strict = false, defaultStepType = "现场操作" }) {
  const update = (id, patch) => onChange(steps.map(step => step.id === id ? { ...step, ...patch } : step));
  function addStep() {
    const stepType = steps.at(-1)?.stepType || defaultStepType;
    onChange([...steps, { id: uid("STEP"), stepType, activity: "", expected: "",
      ...(stepType === "接口调用" ? { method: "POST" } : {}),
    }]);
  }
  return <section className="uat-steps uat-step-editor"><h3>测试步骤与接口</h3>
    {steps.map((step, index) => {
      const api = isInterfaceStep(step);
      return <fieldset key={step.id}><legend>步骤 {index + 1}</legend>
        <div className="form-grid">
          <Field label="步骤类型"><select value={step.stepType || (api ? "接口调用" : "现场操作")}
            onChange={event => update(step.id, { stepType: event.target.value,
              ...(event.target.value === "接口调用" && !step.method ? { method: "POST" } : {}),
            })}><option>接口调用</option><option>现场操作</option></select></Field>
          {api && <Field label="请求方式"><MethodSelect value={step.method} onChange={method => update(step.id, { method })}/></Field>}
          <Field label={api ? "URL / 接口地址" : "操作菜单或位置"} wide required={strict && api}>
            <input type="text" required={strict && api} value={step.endpoint || ""} spellCheck={false}
              placeholder={api ? "https://example.com/api/orders 或 /api/orders" : "如：任务管理 → 入库任务"}
              onChange={event => update(step.id, { endpoint: event.target.value })}/>
          </Field>
          <Field label="操作步骤" required><textarea required rows={2} value={step.activity || ""}
            onChange={event => update(step.id, { activity: event.target.value })}/></Field>
          <Field label="预期结果" required={strict}><textarea required={strict} rows={2} value={step.expected || ""}
            onChange={event => update(step.id, { expected: event.target.value })}/></Field>
          <div className="uat-field-wide">
            <Field label={api ? "请求报文" : "测试数据"} required={strict && api && !step.noRequestBody}>
              <textarea className="uat-message" rows={4} spellCheck={false} required={strict && api && !step.noRequestBody}
                disabled={api && !!step.noRequestBody} value={step.sample || ""}
                placeholder={api ? "粘贴请求正文，支持 JSON、XML 或其他文本" : "填写本步骤使用的测试数据"}
                onChange={event => update(step.id, { sample: event.target.value })}/>
            </Field>
            {api && <label className="uat-check"><input type="checkbox" checked={!!step.noRequestBody}
              disabled={hasText(step.sample) && !step.noRequestBody}
              onChange={event => update(step.id, { noRequestBody: event.target.checked })}/>此步骤无请求体</label>}
          </div>
          {(api || hasText(step.expectedResponse)) && <Field label="预期返回报文" wide>
            <textarea className="uat-message" rows={3} spellCheck={false} value={step.expectedResponse || ""}
              placeholder="选填：预期返回内容或关键字段"
              onChange={event => update(step.id, { expectedResponse: event.target.value })}/>
          </Field>}
          <details className="uat-field-wide uat-step-extra">
            <summary>参与系统与字段（选填）</summary>
            <div className="form-grid">
              <Field label="参与系统或岗位"><input value={step.system || ""} onChange={event => update(step.id, { system: event.target.value })}/></Field>
              <Field label="所用字段"><textarea rows={2} value={step.fields || ""} onChange={event => update(step.id, { fields: event.target.value })}/></Field>
            </div>
          </details>
        </div>
        <Btn type="button" small disabled={strict && steps.length === 1} onClick={() => onChange(steps.filter(row => row.id !== step.id))}>移除此步骤</Btn>
      </fieldset>;
    })}
    <Btn type="button" onClick={addStep}>添加测试步骤</Btn>
  </section>;
}

export function RunSteps({ steps, values, onChange, history = [] }) {
  const [reference, setReference] = useState("");
  const prior = history.find(row => row.record_id === reference);
  return <section className="uat-steps uat-run-steps"><h3>本轮执行明细</h3>
    <p>记录本轮实际请求与返回结果。复测可沿用地址和请求，返回结果需重新填写；现场操作可只填实际观察。</p>
    {history.length > 0 && <Field label="复测参考"><select value={reference} onChange={event => setReference(event.target.value)}>
      <option value="">用例模板</option>
      {history.map(row => <option key={row.record_id} value={row.record_id}>第 {row.attempt} 轮 · {row.test_result} · {row.business_date}</option>)}
    </select></Field>}
    {steps.map((step, index) => {
      const draft = values[step.id] || {};
      const priorStep = prior?.uat_steps?.find(item => item.id === step.id);
      const api = isInterfaceStep(step) || hasText(draft.actualEndpoint);
      return <fieldset key={step.id}><legend>步骤 {index + 1} · {step.activity}</legend>
        <details className="uat-run-template"><summary>查看用例模板与预期结果</summary><StepFacts step={step}/></details>
        {priorStep && <details><summary>查看参考轮次证据</summary><EvidenceSteps steps={[priorStep]}/></details>}
        {(!prior || priorStep) && <Btn small type="button" onClick={() => onChange(step.id, referenceInputs(step, priorStep, draft))}>
          {prior ? "沿用该轮地址和请求" : "使用模板地址和请求"}（仅填空项）
        </Btn>}
        <div className="form-grid uat-run-fields">
          <Field label="本轮实际 URL" wide required={api}><input type="text" required={api} spellCheck={false}
            value={draft.actualEndpoint || ""} onChange={event => onChange(step.id, { actualEndpoint: event.target.value })}/></Field>
          <Field label="本轮请求方式"><MethodSelect value={draft.actualMethod} onChange={actualMethod => onChange(step.id, { actualMethod })}/></Field>
          <Field label="返回状态码" hint="选填 HTTP 状态码，如 200、400、500。">
            <input type="text" inputMode="numeric" pattern="[1-5][0-9]{2}" maxLength={3} value={draft.statusCode || ""}
              onChange={event => onChange(step.id, { statusCode: event.target.value })}/>
          </Field>
          <div className="uat-field-wide">
            <Field label="本轮请求报文" required={api && !draft.noRequest}>
              <textarea className="uat-message" rows={4} spellCheck={false} required={api && !draft.noRequest}
                disabled={!!draft.noRequest} value={draft.request || ""}
                onChange={event => onChange(step.id, { request: event.target.value })}/>
            </Field>
            <label className="uat-check"><input type="checkbox" checked={!!draft.noRequest}
              disabled={hasText(draft.request) && !draft.noRequest}
              onChange={event => onChange(step.id, { noRequest: event.target.checked })}/>本轮无请求体</label>
          </div>
          <div className="uat-field-wide">
            <Field label="本轮返回结果 / 响应报文" required={api && !draft.noResponse}>
              <textarea className="uat-message" rows={5} spellCheck={false} required={api && !draft.noResponse}
                disabled={!!draft.noResponse} value={draft.response || ""}
                placeholder="粘贴本轮实际返回内容；空响应体可填写“空响应体”并记录状态码。"
                onChange={event => onChange(step.id, { response: event.target.value })}/>
            </Field>
            <label className="uat-check"><input type="checkbox" checked={!!draft.noResponse}
              disabled={hasText(draft.response) && !draft.noResponse}
              onChange={event => onChange(step.id, { noResponse: event.target.checked })}/>本轮未收到响应</label>
          </div>
          <Field label="本轮实际结果或现场观察" wide required={api && !!draft.noResponse}>
            <textarea rows={3} required={api && !!draft.noResponse} value={draft.observed || ""}
              placeholder={draft.noResponse ? "记录超时、连接失败等实际情况" : "记录与预期的差异或现场观察"}
              onChange={event => onChange(step.id, { observed: event.target.value })}/>
          </Field>
        </div>
      </fieldset>;
    })}
  </section>;
}

function StepFacts({ step }) {
  const api = isInterfaceStep(step);
  return <><dl>{definition.filter(([key]) => key !== "activity" && (key !== "method" || api) && hasText(step[key])).map(([key, label]) => <React.Fragment key={key}>
    <dt>{label}</dt><dd>{messageKeys.has(key) ? <pre>{step[key]}</pre> : step[key]}</dd>
  </React.Fragment>)}</dl>{api && step.noRequestBody && <p>用例模板：无请求体</p>}</>;
}

export function EvidenceSteps({ steps }) {
  if (!steps?.length) return <p className="muted">本轮未留存步骤或报文。</p>;
  return steps.map((step, index) => <section key={step.id}><strong>步骤 {index + 1} · {step.activity}</strong><StepFacts step={step}/>
    {isInterfaceStep(step) && !step.actualEndpoint && <p>本轮实际接口地址未记录</p>}
    {step.noRequest && <p>本轮无请求体</p>}{step.noResponse && <p>本轮未收到响应</p>}
    {actual.filter(([key]) => hasText(step[key])).map(([key, label]) => <div key={key}><b>{label}</b><pre>{step[key]}</pre></div>)}
  </section>);
}

export function RunEvidence({ steps, attempt, performer }) {
  const [open, setOpen] = useState(false);
  if (!steps?.length) return "—";
  return <><Btn small onClick={() => setOpen(true)}>查看 {steps.length} 步记录</Btn>{open && <Modal title="本轮执行明细"
    subtitle={["第 " + attempt + " 轮", performer].filter(Boolean).join(" · ")} wide onClose={() => setOpen(false)}>
    <div className="form-body uat-steps"><EvidenceSteps steps={steps}/></div>
  </Modal>}</>;
}
