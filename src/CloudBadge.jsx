import React, { useEffect, useRef, useState } from 'react';
import { useApp } from './store.jsx';
import { useCloudSync } from './cloud-sync-context.jsx';
import { desktopApp } from './cloud-bridge.mjs';

// Top bar: the open project's cloud document state, with submit / update available on every page.
export function CloudBadge() {
  const { navigate } = useApp();
  const c = useCloudSync();
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = e => { if (!box.current?.contains(e.target)) setOpen(false); };
    const key = e => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', key); };
  }, [open]);
  const toSettings = () => { setOpen(false); navigate('settings'); setTimeout(() => document.getElementById('cloud-connection')?.scrollIntoView({ block: 'start' }), 300); };

  if (!c.linked) return <button type="button" className="cloud-badge" onClick={toSettings} title="为本项目配置云文档链接">连接云文档</button>;
  const pendingCount = c.pending.count;
  const label = c.busy ? (c.busy === '提交到云文档' ? '正在提交…' : c.busy === '自动读取' ? '正在同步…' : '正在读取…')
    : c.waiting ? `云文档 ${c.waiting.count} 处需确认`
    : !c.synced ? '云文档未同步' : pendingCount ? `云文档待提交 ${pendingCount}` : '云文档已同步';
  const state = c.error || c.waiting ? 'is-error' : !c.synced || pendingCount ? 'is-pending' : 'is-synced';

  return <div className="cloud-bar" ref={box}>
    <button type="button" className={`cloud-badge ${state}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
    {c.synced && pendingCount > 0 && <button type="button" className="cloud-submit" disabled={!c.canSubmit}
      title={!c.editorReady ? '需要打开云文档编辑页（可写）' : '把待提交的修改写入云文档'}
      onClick={() => c.submit(false)}>提交</button>}
    {open && <div className="cloud-panel" role="dialog" aria-label="云文档同步">
      <p className="cloud-panel-title">云文档 · {c.synced ? `上次同步 ${new Date(c.cloud.base.at).toLocaleString('zh-CN', { hour12: false })}` : '尚未同步'}</p>
      <ul className="cloud-panel-facts">
        <li>待提交：<b>{pendingCount}</b> 处{c.pending.logCount ? `（另有操作动态 ${c.pending.logCount} 条）` : ''}</li>
        {c.account && <li>{`当前账号：${c.account}${c.accountName ? `（${c.accountName}）` : '（未对应到项目成员）'}`}</li>}
        <li>编辑页：{!c.bridge ? (desktopApp ? '检测中' : '桥接脚本未安装') : c.editorReady ? '已打开，可写入' : c.status?.editorOpen ? '已打开，只读' : '未打开'}</li>
      </ul>
      {c.waiting && <p className="cloud-panel-error">{`你和别人改了同一处（${c.waiting.count} 条记录），请选择保留哪一版，其他修改会一起合并。`}
        <button type="button" className="btn small primary" onClick={() => { setOpen(false); c.resolveWaiting(); }}>处理</button></p>}
      {c.dataProblem && <p className="cloud-panel-error">{c.dataProblem}</p>}
      {c.result?.ok && <p className="cloud-panel-ok">{c.result.text}</p>}
      {c.error && <p className="cloud-panel-error">{c.error}</p>}
      <div className="cloud-panel-actions">
        {c.synced && <button type="button" className="btn primary small" disabled={!c.canSubmit} onClick={() => c.submit(false)}>
          {c.busy === '提交到云文档' ? '正在提交…' : `提交到云文档${pendingCount ? `（${pendingCount}）` : ''}`}</button>}
        {c.synced && <button type="button" className="btn small" disabled={!c.canLive || !!c.busy} onClick={() => { setOpen(false); c.pull(); }}>从云文档更新</button>}
        {c.connector && !c.status?.editorOpen && <button type="button" className="btn small" onClick={c.openEditor}>打开云文档编辑页</button>}
        <button type="button" className="btn small" onClick={toSettings}>云文档设置</button>
      </div>
    </div>}
  </div>;
}
