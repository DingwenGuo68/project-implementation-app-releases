import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from './store.jsx';
import { Btn, Modal, Notice } from './ui.jsx';
import { workbookToProject } from './cloud-workbook.mjs';
import { buildCloudWorkbookXlsx } from './cloud-xlsx.mjs';
import { applyImportedProject } from './cloud-sync.mjs';
import { CLOUD_KEY, firstConnection, markEmptyCloud, markSynced, pendingChanges, removeCloudLink, saveCloudLink } from './cloud-connection.mjs';
import { bridgeConnector, detectBridge, onBridgeAnnounce } from './cloud-bridge.mjs';
import { mergePulled, pullPreview, submitChanges } from './cloud-live-sync.mjs';
import { migrateProject } from './project-config.mjs';
import { validateTree, validateExecutions } from '../data-model/engineering/rules.mjs';

// One place for the cloud document connection of the open project, shared by the top bar
// (pending count, submit, update) and 项目设置 → 云文档连接 (link and status).
const CloudSync = createContext(null);
export const useCloudSync = () => useContext(CloudSync);

export const cloudFileName = name => `${(name || '项目').replace(/[\\/:*?"<>|]/g, '_')}_云文档.xlsx`;
export function saveBytes(bytes, name) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// A project read from the cloud is checked like a saved project before it can replace the open one.
export function prepareIncoming(project) {
  const checked = migrateProject(project);
  validateTree(checked.tasks || []);
  validateExecutions(checked.tasks || [], checked.quantities || [], checked.tests || []);
  return checked;
}

export function ChangeTable({ rows }) {
  return <div className="table-wrap"><table className="cloud-review-table">
    <thead><tr><th>工作表</th><th>新增</th><th>修改</th><th>删除</th><th>示例</th></tr></thead>
    <tbody>{rows.map(r => <tr key={r.key}>
      <td>{r.sheet}</td><td>{r.added || '—'}</td><td>{r.changed || '—'}</td>
      <td className={r.removed ? 'cloud-review-removed' : undefined}>{r.removed || '—'}</td>
      <td>{(r.examples || []).map((x, i) => <div key={i}>{x}</div>)}</td>
    </tr>)}</tbody>
  </table></div>;
}

export const pendingRows = pending => pending.rows.filter(r => !r.log).map(r => ({
  key: r.key, sheet: r.sheet, added: r.added.length, changed: r.changed.length, removed: r.removed.length,
}));

function ReviewModal({ review, canApply, onApply, onBackup, onClose, onKeepLocal }) {
  return <Modal wide title={review.first ? '云文档已有项目数据' : '核对云文档的变化'}
    subtitle={review.first ? '本项目和云文档都有数据，请选择以哪一边为准' : `${review.source} · 与当前项目逐条比较`} onClose={onClose}>
    <div className="form-body cloud-review">
      {!review.diff.sameProject && <Notice tone="red">云文档属于另一个项目（项目 ID 不同），不能用来替换当前项目。</Notice>}
      {review.diff.total === 0
        ? <Notice tone="teal">云文档与当前项目一致，没有需要更新的内容。</Notice>
        : <>
          {review.merge ? <>
            <p>云文档中有 <b>{review.merge.fromCloud}</b> 处别人的修改，将合并进当前项目；你尚未提交的 <b>{review.merge.keptLocal}</b> 处修改会保留，之后照常提交。</p>
            {review.merge.conflicts.length > 0 && <Notice>有 {review.merge.conflicts.length} 条记录你和别人都修改了，合并时请逐条选择保留哪一版。</Notice>}
          </> : <>
            <p>共 <b>{review.diff.total}</b> 处不同。更新后当前项目以云文档内容为准。</p>
            <ChangeTable rows={review.diff.rows} />
            {review.diff.rows.some(r => r.removed) && <Notice>有记录会被删除。更新前可以先导出一份当前项目备份。</Notice>}
          </>}
        </>}
    </div>
    <footer>
      <Btn onClick={onBackup}>先导出当前项目备份</Btn>
      {onKeepLocal && <Btn onClick={onKeepLocal}>保留本项目，覆盖云文档</Btn>}
      <Btn onClick={onClose}>取消</Btn>
      <Btn primary disabled={!canApply || !review.diff.sameProject || (!review.diff.total && !review.markOnly)}
        title={canApply ? undefined : '由项目经理操作'} onClick={onApply}>{review.merge && review.diff.total ? '合并云文档的修改' : review.diff.total ? '按云文档更新当前项目' : '标记为已同步'}</Btn>
    </footer>
  </Modal>;
}

// Records changed here and in the cloud: the operator keeps one version per record.
function ConflictModal({ conflicts, onApply, onClose }) {
  const [choice, setChoice] = useState({});
  const all = side => setChoice(Object.fromEntries(conflicts.map(c => [c.key, side])));
  const done = conflicts.every(c => choice[c.key]);
  return <Modal wide title="同一条记录两边都改了" subtitle={`${conflicts.length} 条记录：你和别人都修改了，请逐条选择保留哪一版`} onClose={onClose}>
    <div className="form-body">
      <p className="muted">其他记录已自动合并：别人的修改带入，你的修改保留。这里只列出两边改了同一条的记录。</p>
      <div className="actions"><Btn small onClick={() => all('local')}>全部用我的</Btn><Btn small onClick={() => all('cloud')}>全部用云文档的</Btn></div>
      <ul className="merge-conflicts">{conflicts.map(c => <li key={c.key}>
        <div><b>{c.label}</b><small>{c.sheet}{c.fields.length ? ` · ${c.fields.slice(0, 4).join('、')}` : ''}{c.localDeleted ? ' · 你已删除' : ''}</small></div>
        <label><input type="radio" name={c.key} checked={choice[c.key] === 'local'} onChange={() => setChoice({ ...choice, [c.key]: 'local' })} />用我的</label>
        <label><input type="radio" name={c.key} checked={choice[c.key] === 'cloud'} onChange={() => setChoice({ ...choice, [c.key]: 'cloud' })} />用云文档的</label>
      </li>)}</ul>
    </div>
    <footer><Btn onClick={onClose}>取消</Btn><Btn primary disabled={!done} onClick={() => onApply(choice)}>按所选合并</Btn></footer>
  </Modal>;
}

// Replaces the open project's content with a merged copy, in place (for store.commit).
function applyMerged(target, merged) {
  for (const key of Object.keys(target)) if (!(key in merged)) delete target[key];
  Object.assign(target, structuredClone(merged));
}

export function CloudSyncProvider({ children }) {
  const { data, commit, role, notify } = useApp();
  const cloud = data[CLOUD_KEY];
  const pm = role === '项目经理';
  const [bridge, setBridge] = useState(undefined), [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [result, setResult] = useState(null);
  const [review, setReview] = useState(null), [confirmFull, setConfirmFull] = useState(false);
  const [conflicts, setConflicts] = useState(null); // { list, resolve(choices) }
  const pending = useMemo(() => pendingChanges(data), [data]);
  const connector = useMemo(() => (cloud?.fileToken && bridge ? bridgeConnector(cloud.fileToken) : null), [cloud?.fileToken, bridge]);
  const projectKey = data.project?.project_id;

  // The userscript may load after the App (e.g. right after it was updated): keep looking until it answers.
  useEffect(() => {
    let live = true, timer = null;
    const check = () => detectBridge().then(v => {
      if (!live) return;
      setBridge(v);
      if (!v) timer = setTimeout(check, 4000);
    });
    const stop = onBridgeAnnounce(v => { if (live && v) { clearTimeout(timer); setBridge(v); } });
    check();
    return () => { live = false; clearTimeout(timer); stop(); };
  }, []);
  // Messages belong to the project they were about.
  useEffect(() => { setError(''); setResult(null); setReview(null); }, [projectKey]);
  useEffect(() => {
    if (!connector) { setStatus(null); return undefined; }
    let live = true;
    const poll = () => connector.status().then(s => { if (live) setStatus(s); }, () => { if (live) setStatus(null); });
    poll();
    const timer = setInterval(poll, 4000);
    return () => { live = false; clearInterval(timer); };
  }, [connector]);

  const run = async (label, task) => {
    setBusy(label); setError(''); setResult(null);
    try { await task(); } catch (e) {
      if (e.conflicts) return;
      setError(e.conflict ? '云文档在上次同步后被修改过，本次没有写入。请先点「从云文档更新」核对别人的修改，再提交。' : `${label}失败：${e.message}`);
    } finally { setBusy(''); }
  };

  const connectFirstTime = () => run('读取云文档', async () => {
    const preview = await pullPreview(data, connector, prepareIncoming);
    const decision = firstConnection(data, preview.incoming, preview.diff);
    if (decision === 'fill') {
      commit(d => { markEmptyCloud(d, preview.hash); }, '连接云文档（空模板）');
      setResult({ ok: true, text: '云文档还是空模板：在 App 中填写项目资料后点「提交到云文档」，内容会写入云文档。' });
    } else if (decision === 'same') {
      commit(d => { markSynced(d, { version: preview.hash, source: 'bridge', cloudProject: preview.raw }); }, '连接云文档');
      setResult({ ok: true, text: '云文档与本项目一致，已连接并同步。' });
    } else if (decision === 'load') {
      commit(d => { applyImportedProject(d, preview.incoming); markSynced(d, { version: preview.hash, source: 'bridge', cloudProject: preview.raw }); }, '从云文档载入项目');
      setResult({ ok: true, text: `已从云文档载入项目「${preview.incoming.project?.name || ''}」，之后在 App 中修改并提交即可。` });
    } else {
      setReview({ source: '云文档', live: true, first: true, markOnly: true, ...preview });
    }
  });

  // First connection: open the editor if needed, then read the cloud file automatically.
  const autoFor = useRef(''), openedFor = useRef('');
  useEffect(() => {
    const token = cloud?.fileToken;
    if (!token || cloud.base || !connector || busy || autoFor.current === token) return;
    if (!status?.editorOpen) {
      if (openedFor.current !== token) { openedFor.current = token; connector.open().catch(e => setError(e.message)); }
      return;
    }
    autoFor.current = token;
    connectFirstTime();
  }, [cloud?.fileToken, cloud?.base, connector, status?.editorOpen, busy]);

  const exportBook = () => {
    try { saveBytes(buildCloudWorkbookXlsx(data), cloudFileName(data.project?.name)); setError(''); }
    catch (e) { setError('导出失败：' + e.message); }
  };
  const submit = (full, choices = {}) => run(full ? '写入云文档' : '提交到云文档', async () => {
    let out;
    try { out = await submitChanges(structuredClone(data), connector, { full, choices }); }
    catch (e) {
      if (e.conflicts) setConflicts({ list: e.conflicts, resolve: picked => submit(full, { ...choices, ...picked }) });
      throw e;
    }
    if (out.merged) commit(d => { applyMerged(d, out.merged); }, '合并云文档中别人的修改');
    if (out.mismatch) { setResult({ mismatch: out.mismatch }); return; }
    commit(d => { d[CLOUD_KEY] = { ...(d[CLOUD_KEY] || {}), base: out.base }; }, full ? '把当前项目写入云文档' : '提交到云文档');
    const rows = out.report.reduce((n, r) => n + (r.written || 0), 0);
    const mergedText = out.fromCloud ? `已合并别人的 ${out.fromCloud} 处修改；` : '';
    setResult({ ok: true, text: `${mergedText}已写入云文档并核对一致（${out.report.length} 张表，${rows} 行）` });
    notify?.('已提交到云文档');
  });
  const pull = () => run('读取云文档', async () => {
    const preview = await pullPreview(data, connector, prepareIncoming);
    // Already synced: merge record by record so changes not submitted yet are kept.
    const merge = cloud?.base ? mergePulled(data, preview) : null;
    setReview({ source: '云文档', live: true, markOnly: !cloud?.base, ...preview, merge });
  });
  const applyReview = (choices = {}) => {
    if (review.merge) {
      const result = mergePulled(data, review, choices);
      if (result.conflicts.length) { setConflicts({ list: result.conflicts, resolve: picked => applyReview({ ...choices, ...picked }) }); return; }
      commit(d => { applyMerged(d, result.merged); }, '从云文档合并更新');
      notify?.(`已合并云文档的修改：${result.fromCloud} 处${result.keptLocal ? `，保留你的 ${result.keptLocal} 处待提交修改` : ''}`);
      setReview(null);
      return;
    }
    try {
      commit(d => {
        if (review.diff.total) applyImportedProject(d, review.incoming);
        if (review.live) markSynced(d, { version: review.hash, source: 'bridge', cloudProject: review.raw });
      }, review.live ? '从云文档更新' : `从云文档 Excel 导入（${review.source}）`);
      notify?.(review.diff.total ? `已按云文档更新：${review.diff.total} 处` : '已标记为与云文档同步');
      setReview(null);
    } catch (e) { setError(e.message); }
  };

  const value = {
    cloud, pm, bridge, status, connector, pending, busy, error, result,
    linked: !!cloud?.fileToken, synced: !!cloud?.base,
    editorReady: !!status?.editorOpen && status.readOnly === false,
    canLive: !!connector && !!status?.editorOpen,
    canSubmit: !!cloud?.base && !!status?.editorOpen && status.readOnly === false && pending.rows.length > 0 && !busy && pm,
    saveLink: text => {
      commit(d => { saveCloudLink(d, text); }, '保存云文档链接');
      autoFor.current = ''; openedFor.current = ''; setError(''); setResult(null);
    },
    removeLink: () => commit(d => { removeCloudLink(d); }, '取消云文档连接'),
    openEditor: () => connector?.open().catch(e => setError(e.message)),
    retryFirst: () => { autoFor.current = cloud?.fileToken || ''; connectFirstTime(); },
    submit, pull, exportBook, setError, setResult,
    showReview: setReview,
  };
  return <CloudSync.Provider value={value}>
    {children}
    {confirmFull && <Modal title="用本项目覆盖云文档？" onClose={() => setConfirmFull(false)}>
      <div className="form-body"><p>云文档中各工作表第 4 行以下的现有数据会被本项目的数据替换（表头保留），别人在云文档里的内容会被覆盖。只在确定以 App 为准时使用。</p></div>
      <footer><Btn onClick={() => setConfirmFull(false)}>取消</Btn>
        <Btn primary onClick={() => { setConfirmFull(false); submit(true); }}>覆盖云文档</Btn></footer>
    </Modal>}
    {conflicts && <ConflictModal conflicts={conflicts.list} onClose={() => setConflicts(null)}
      onApply={choices => { const { resolve } = conflicts; setConflicts(null); resolve(choices); }} />}
    {review && <ReviewModal review={review} canApply={pm} onApply={() => applyReview()} onBackup={exportBook} onClose={() => setReview(null)}
      onKeepLocal={review.first && pm ? () => { setReview(null); setConfirmFull(true); } : null} />}
  </CloudSync.Provider>;
}
