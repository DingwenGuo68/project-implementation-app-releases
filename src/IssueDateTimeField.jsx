import React, { useId } from "react";
import { Field } from "./ui.jsx";
import { projectDateTimeInput } from "./project-time.mjs";
import "./issue-datetime.css";

export function IssueDateTimeField({ label, value, onChange, data, required = false, max, hint }) {
  const noteId = useId();
  const dateOnly = /^\d{4}-\d\d-\d\d$/.test(value || "");
  const inputValue = projectDateTimeInput(value, data);
  const legacy = Boolean(value && !inputValue);
  return <div className="issue-datetime-field">
    <Field label={label} required={required} hint={hint}>
      <input type="datetime-local" step="60" aria-label={label}
        aria-describedby={legacy ? noteId : undefined}
        required={required && !legacy} value={inputValue}
        max={max} onChange={event => onChange(event.target.value)} />
    </Field>
    {legacy && <div className="issue-date-history" id={noteId}>
      <span>{value} · {dateOnly ? "原记录仅精确到日期，可在上方补充时分。" : "历史时间记录，可在上方重新选择。"}</span>
      {!required && <button type="button" className="link-btn" aria-label={`清除${label}`} onClick={() => onChange("")}>清除</button>}
    </div>}
  </div>;
}
