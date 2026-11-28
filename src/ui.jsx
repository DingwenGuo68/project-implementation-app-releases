import React, { useEffect, useRef } from "react";
import {
  X,
  ChevronDown,
  Plus,
  ArrowUpRight,
  Check,
  Search,
  SlidersHorizontal,
} from "lucide-react";
export const Btn = ({
  children,
  primary = false,
  small = false,
  className = "",
  ...props
}) => (
  <button
    className={`btn ${primary ? "primary" : ""} ${small ? "small" : ""} ${className}`}
    {...props}
  >
    {children}
  </button>
);
export const AddBtn = ({ children, ...props }) => (
  <Btn primary {...props}>
    <Plus size={16} />
    {children}
  </Btn>
);
export function ActionMenu({ children, label = '更多', inline = false }) {
  return <details className={`action-menu${inline ? ' inline' : ''}`}
    onClick={event => {
      event.stopPropagation();
      const button = event.target.closest('button');
      if (button && !button.disabled) event.currentTarget.open = false;
    }}
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }}
    onKeyDown={event => {
      if (event.key === 'Escape' && event.currentTarget.open) {
        event.stopPropagation();
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary').focus();
      }
    }}>
    <summary className={`btn${inline ? ' small' : ''}`}>{label}<ChevronDown size={14} aria-hidden="true" /></summary>
    <div className="action-menu-items">{children}</div>
  </details>;
}
export const Tag = ({ children, tone }) => (
  <span
    className={
      "tag " +
      (tone ||
        (/未完成|未确认/.test(children)
          ? "gray"
          : /成功|完成|通过|已接收|已关闭|已解决/.test(children)
            ? "teal"
            : /阻|失败|P1|超时|高/.test(children)
              ? "red"
              : /进行|处理|P2|待/.test(children)
                ? "amber"
                : "gray"))
    }
  >
    {children || "—"}
  </span>
);
export const Tabs = ({ items, value, onChange }) => (
  <div className="tabs" role="tablist">
    {items.map((i) => {
      const [key, label] = Array.isArray(i) ? i : [i, i];
      return (
        <button
          role="tab"
          aria-selected={value === key}
          className={value === key ? "active" : ""}
          key={key}
          onClick={() => onChange(key)}
        >
          {label}
        </button>
      );
    })}
  </div>
);
export const Select = ({ value, onChange, children, label, ...p }) => (
  <label className="select-label">
    {label}
    <select value={value} onChange={(e) => onChange(e.target.value)} {...p}>
      {children}
    </select>
  </label>
);
export const Empty = ({
  title = "暂无记录",
  text = "添加本项目适用的内容后，将在这里展示。",
  action,
}) => (
  <div className="empty">
    <div className="empty-symbol">＋</div>
    <h3>{title}</h3>
    <p>{text}</p>
    {action}
  </div>
);
export const Stat = ({ number, label, tone = "purple", onClick }) => (
  <button disabled={!onClick} onClick={onClick} className={"stat " + tone}>
    <strong>{number}</strong>
    <span>{label}</span>
  </button>
);
export function Table({ columns, rows, onRow, empty }) {
  return (
    <div className="table-scroll">
      {rows.length ? (
        <table>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th key={c.key || i}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr
                key={r.id || r.record_id || r.issue_id || r.task_id || i}
                tabIndex={onRow ? 0 : undefined}
                onKeyDown={(e) => {
                  if (
                    onRow &&
                    e.target === e.currentTarget &&
                    ["Enter", " "].includes(e.key)
                  ) {
                    e.preventDefault();
                    onRow(r);
                  }
                }}
                onClick={() => onRow?.(r)}
                className={onRow ? "clickable" : ""}
              >
                {columns.map((c, j) => (
                  <td key={c.key || j}>
                    {c.render ? c.render(r) : (r[c.key] ?? "—")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        empty || <Empty />
      )}
    </div>
  );
}
export const Toolbar = ({ children }) => (
  <div className="toolbar">{children}</div>
);
export function Modal({ title, subtitle, children, onClose, wide = false, suspended = false }) {
  const ref = useRef();
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);
  useEffect(() => {
    if (suspended) return;
    const previous = document.activeElement;
    ref.current?.querySelector("input,textarea,select,button")?.focus();
    const key = (e) => {
      if (
        Array.from(document.querySelectorAll('[role="dialog"]')).at(-1) !==
        ref.current
      )
        return;
      if (e.key === "Escape") {
        e.preventDefault();
        close.current();
      }
      if (e.key === "Tab") {
        const els = [
          ...ref.current.querySelectorAll(
            "button:not(:disabled),input,select,textarea,a[href]",
          ),
        ];
        if (e.shiftKey && document.activeElement === els[0]) {
          e.preventDefault();
          els.at(-1)?.focus();
        } else if (!e.shiftKey && document.activeElement === els.at(-1)) {
          e.preventDefault();
          els[0]?.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      previous?.focus();
    };
  }, [suspended]);
  return (
    <div
      hidden={suspended}
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <section
        className={"modal " + (wide ? "wide" : "")}
        role={suspended ? undefined : "dialog"}
        aria-modal={suspended ? undefined : "true"}
        aria-label={title}
        ref={ref}
      >
        <header>
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}>
            <X size={21} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
export const Field = ({ label, required, children, wide = false, hint }) => (
  <label className={"field " + (wide ? "span2" : "")}>
    <span>
      {label}
      {required && <i> *</i>}
    </span>
    {children}
    {hint && <small>{hint}</small>}
  </label>
);
export const LinkButton = ({ children, onClick }) => (
  <button className="link-btn" onClick={onClick}>
    {children}
    <ArrowUpRight size={15} />
  </button>
);
export const Notice = ({ children, tone = "amber" }) => (
  <div className={"notice " + tone}>{children}</div>
);
export function Download({ data, name, children }) {
  return (
    <Btn
      onClick={() => {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(
          new Blob([JSON.stringify(data, null, 2)], {
            type: "application/json",
          }),
        );
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }}
    >
      {children}
    </Btn>
  );
}
