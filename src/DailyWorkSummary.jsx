import React from "react";

const LABELS = { implementation: "实施任务", issues: "涉及问题", verification: "验证记录", supplements: "人工补充" };

export function DailyWorkSummary({ composition, archived = false, onSelect, controls = {} }) {
  return <section className="daily-work-summary" aria-label={archived ? "归档工作记录索引" : "工作记录索引"}>
    <div className="daily-work-summary-heading">
      <h3>{archived ? "归档工作记录" : "工作记录索引"}</h3>
      {onSelect && <span>点击分类查看来源明细</span>}
    </div>
    <ul className="daily-work-breakdown">
      {composition.segments.map(segment => {
        const content = <><span>{LABELS[segment.key]}</span><b>{segment.count ?? "未记录"}<small>{segment.count !== null && segment.unit}</small></b></>;
        return <li key={segment.key}>{onSelect
          ? <button type="button" onClick={() => onSelect(segment.key)} aria-controls={controls[segment.key]}>{content}</button>
          : <div>{content}</div>}</li>;
      })}
    </ul>
    {composition.total === null && <p className="daily-work-definition">此归档未保存完整分类数量，保留已知数值。</p>}
  </section>;
}
