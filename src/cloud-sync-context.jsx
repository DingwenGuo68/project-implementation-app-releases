import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from './store.jsx';
import { Btn, Modal, Notice } from './ui.jsx';
import { workbookToProject, workbookTables } from './cloud-workbook.mjs';
import { buildCloudWorkbookXlsx } from './cloud-xlsx.mjs';
import { applyImportedProject } from './cloud-sync.mjs';
import { CLOUD_KEY, firstConnection, markEmptyCloud, markSynced, pendingChanges, removeCloudLink, saveCloudLink } from './cloud-connection.mjs';
import { bridgeConnector, desktopApp, detectBridge, onBridgeAnnounce } from './cloud-bridge.mjs';
import { accountCandidate, accountMember, journalUser, setSignedInAccount } from './current-member.mjs';
import { brokenReferences, referenceText, repairDerived, repairText } from './derived-repair.mjs';
import { applyStamps, mergePulled, pullPreview, submitChanges, STRUCTURAL } from './cloud-live-sync.mjs';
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
// Derived values that disagree with their records are recomputed first (see derived-repair.mjs);
// what was corrected is kept with the project and written back to the cloud on the next submit.
const incomingRepairs = new WeakMap();
export const repairsOf = project => incomingRepairs.get(project) || [];
// After a load, the corrected records count as changed, so the next submit fixes the cloud copy too.
function markRepairsPending(d, repairs) {
  const hashes = d[CLOUD_KEY]?.base?.hashes;
  for (const r of repairs) if (hashes?.[r.table]?.[r.id]) hashes[r.table][r.id] = `repair:${hashes[r.table][r.id]}`;
}
// A plan check the cloud data does not pass is reported, not a reason to refuse the whole file
// (values typed straight into the cloud Excel are checked by no one); only a parent loop is.
const incomingProblems = new WeakMap();
export const problemOf = project => incomingProblems.get(project) || '';
export function prepareIncoming(project) {
  const checked = migrateProject(project);
  incomingRepairs.set(checked, repairDerived(checked));
  try {
    validateTree(checked.tasks || []);
    validateExecutions(checked.tasks || [], checked.quantities || [], checked.tests || []);
  } catch (error) {
    if (STRUCTURAL.test(error.message)) throw error;
    incomingProblems.set(checked, error.message);
  }
  return checked;
}
const problemText = problem => (problem ? `云文档数据有一处需要修正：${problem}（多为在表格中直接填写的内容），已照常同步，请在 App 中改正后提交` : '');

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

const conflictNote = c => (c.cloudDeleted ? '别人已在云文档删除，你修改过' : c.localDeleted ? '你已删除，别人修改过' : '');
// Fields changed differently here and in the cloud: the operator keeps one version per record
// (only those fields; the other changes of both sides are already merged).
function ConflictModal({ conflicts, onApply, onClose }) {
  const [choice, setChoice] = useState({});
  const all = side => setChoice(Object.fromEntries(conflicts.map(c => [c.key, side])));
  const done = conflicts.every(c => choice[c.key]);
  return <Modal wide title="同一处两边都改了" subtitle={`${conflicts.length} 条记录：你和别人改了同一个字段，请逐条选择保留哪一版`} onClose={onClose}>
    <div className="form-body">
      <p className="muted">其他修改已自动合并：别人改的带入，你改的保留；同一条记录里改的是不同字段也会自动合并。这里只列出改了同一个字段的记录。</p>
      <div className="actions"><Btn small onClick={() => all('local')}>全部用我的</Btn><Btn small onClick={() => all('cloud')}>全部用云文档的</Btn></div>
      <ul className="merge-conflicts">{conflicts.map(c => <li key={c.key}>
        <div><b>{c.label}</b><small>{c.sheet}{conflictNote(c) ? ` · ${conflictNote(c)}` : c.fields.length ? ` · ${c.fields.slice(0, 4).join('、')}` : ''}{c.cloudBy ? ` · ${`云文档版本：${c.cloudBy}${c.cloudAt ? ` ${c.cloudAt}` : ''} 提交`}` : ''}</small>
          {c.values?.map(v => <small key={v.field} className="merge-values">{`${v.field}：我的「${v.local}」，云文档「${v.cloud}」`}</small>)}</div>
        <label><input type="radio" name={c.key} checked={choice[c.key] === 'local'} onChange={() => setChoice({ ...choice, [c.key]: 'local' })} />用我的</label>
        <label><input type="radio" name={c.key} checked={choice[c.key] === 'cloud'} onChange={() => setChoice({ ...choice, [c.key]: 'cloud' })} />用云文档的</label>
      </li>)}</ul>
    </div>
    <footer><Btn onClick={onClose}>取消</Btn><Btn primary disabled={!done} onClick={() => onApply(choice)}>按所选合并</Btn></footer>
  </Modal>;
}

const joinNotes = (...parts) => parts.filter(Boolean).join('；');
const fixedText = (repaired = []) => (repaired.length ? `已自动修正 ${repaired.length} 处：${repairText(repaired)}` : '');
const restoredText = (restored = []) => (restored.length
  ? `已恢复 ${restored.map(r => `「${r.label}」`).slice(0, 3).join('、')}${restored.length > 3 ? ` 等 ${restored.length} 条` : ''}：你删除了它，但别人在上面登记了新记录`
  : '');
// Automatic reads: when the editor is ready, then every POLL_MS and when the App comes back to the
// front. A poll is cheap: the revision cell (raised by every App submit) and the editor's count of
// edits (which also sees cells typed directly into the cloud Excel). The whole file is read only
// when one of them changed, and only once the typing has paused for SETTLE_MS.
const POLL_MS = 15000, FRONT_GAP_MS = 10000, SETTLE_MS = 8000, REOPEN_MS = 60000;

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
  const [waiting, setWaiting] = useState(null); // conflicts found by an automatic read, until the operator decides
  const [dataProblem, setDataProblem] = useState(''); // a plan check the synced data does not pass
  // The account signed in to the cloud docs (read from the docs page), and the member bound to it.
  const [account, setAccount] = useState('');
  const accountOwner = account ? accountMember(data, account) : null;
  const who = accountOwner?.name || account || journalUser(data, role) || role || '';
  const by = accountOwner?.member_id || account || '';
  const pending = useMemo(() => pendingChanges(data), [data]);
  // Records whose IDs point at nothing (typed into the cloud Excel), shown until corrected.
  const references = useMemo(() => (cloud?.base ? referenceText(brokenReferences(data, workbookTables())) : ''), [data, !!cloud?.base]);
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
  useEffect(() => { setError(''); setResult(null); setReview(null); setWaiting(null); }, [projectKey]);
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
    const preview = await pullPreview(data, connector, prepareIncoming, { who });
    const decision = firstConnection(data, preview.incoming, preview.diff);
    if (decision === 'fill') {
      commit(d => { markEmptyCloud(d, preview.hash); }, '连接云文档（空模板）');
      setResult({ ok: true, text: '云文档还是空模板：在 App 中填写项目资料后点「提交到云文档」，内容会写入云文档。' });
    } else if (decision === 'same') {
      const repairs = repairsOf(preview.incoming);
      commit(d => { markSynced(d, { version: preview.hash, source: 'bridge', cloudProject: preview.raw, revision: preview.revision }); markRepairsPending(d, repairs); }, '连接云文档');
      setDataProblem(problemOf(preview.incoming));
      setResult({ ok: true, text: `云文档与本项目一致，已连接并同步。${repairs.length ? `云文档中有 ${repairs.length} 处需要修正：${repairText(repairs)}，提交后云文档会更新。` : ''}` });
    } else if (decision === 'load') {
      const repairs = repairsOf(preview.incoming);
      commit(d => { applyImportedProject(d, preview.incoming); markSynced(d, { version: preview.hash, source: 'bridge', cloudProject: preview.raw, revision: preview.revision }); markRepairsPending(d, repairs); }, '从云文档载入项目');
      setDataProblem(problemOf(preview.incoming));
      setResult({ ok: true, text: `已从云文档载入项目「${preview.incoming.project?.name || ''}」，之后在 App 中修改并提交即可。${repairs.length ? `已自动修正：${repairText(repairs)}，提交后云文档也会更新。` : ''}` });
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
    try { out = await submitChanges(structuredClone(data), connector, { full, choices, who, by }); }
    catch (e) {
      if (e.conflicts) setConflicts({ list: e.conflicts, resolve: picked => submit(full, { ...choices, ...picked }) });
      throw e;
    }
    if (out.merged) commit(d => { applyMerged(d, out.merged); }, '合并云文档中别人的修改');
    if (out.mismatch) { setResult({ mismatch: out.mismatch }); return; }
    // The submitter stamps go in with the new base, in the same save (no separate log entry).
    commit(d => { if (!out.merged && out.stamps?.length) applyStamps(d, out.stamps); d[CLOUD_KEY] = { ...(d[CLOUD_KEY] || {}), base: out.base }; }, full ? '把当前项目写入云文档' : '提交到云文档');
    setWaiting(null);
    const rows = out.report.reduce((n, r) => n + (r.written || 0), 0);
    setDataProblem(out.problem || '');
    setResult({ ok: true, text: joinNotes(out.fromCloud && `已合并别人的 ${out.fromCloud} 处修改`, restoredText(out.restored), fixedText(out.repaired), `已写入云文档并核对一致（${out.report.length} 张表，${rows} 行）`) });
    notify?.('已提交到云文档');
  });
  const pull = () => run('读取云文档', async () => {
    const preview = await pullPreview(data, connector, prepareIncoming, { who });
    // Already synced: merge record by record so changes not submitted yet are kept.
    const merge = cloud?.base ? mergePulled(data, preview) : null;
    setReview({ source: '云文档', live: true, markOnly: !cloud?.base, ...preview, merge });
  });
  const applyReview = (choices = {}) => {
    if (review.merge) {
      let result;
      try { result = mergePulled(data, review, choices); } catch (e) { setError(e.message); setReview(null); return; }
      if (result.conflicts.length) { setConflicts({ list: result.conflicts, resolve: picked => applyReview({ ...choices, ...picked }) }); return; }
      commit(d => { applyMerged(d, result.merged); }, '从云文档合并更新');
      setWaiting(null);
      setDataProblem(result.problem || '');
      notify?.(joinNotes(`已合并云文档的修改：${result.fromCloud} 处${result.keptLocal ? `，保留你的 ${result.keptLocal} 处待提交修改` : ''}`, restoredText(result.restored), fixedText(result.repaired)));
      setReview(null);
      return;
    }
    try {
      commit(d => {
        if (review.diff.total) applyImportedProject(d, review.incoming);
        if (review.live) { markSynced(d, { version: review.hash, source: 'bridge', cloudProject: review.raw, revision: review.revision }); markRepairsPending(d, repairsOf(review.incoming)); }
      }, review.live ? '从云文档更新' : `从云文档 Excel 导入（${review.source}）`);
      notify?.(review.diff.total ? `已按云文档更新：${review.diff.total} 处` : '已标记为与云文档同步');
      setReview(null);
    } catch (e) { setError(e.message); }
  };

  // ---------- who is working ----------
  // Asked right away, then every 20 seconds until known (the docs page may still be opening or
  // waiting for the sign-in).
  useEffect(() => {
    if (!connector?.whoami || account) return undefined;
    let live = true;
    const ask = () => connector.whoami().then(r => { if (live && r?.uid) { setSignedInAccount(r.uid); setAccount(r.uid); } }, () => {});
    ask();
    const timer = setInterval(ask, 20000);
    return () => { live = false; clearInterval(timer); };
  }, [connector, account]);
  // A member whose e-mail name is the account is bound to it once (platform_uid), so the App knows
  // who is working without anyone choosing it.
  const boundFor = useRef('');
  useEffect(() => {
    if (!account || boundFor.current === `${projectKey}:${account}`) return;
    boundFor.current = `${projectKey}:${account}`;
    const candidate = accountCandidate(data, account);
    if (!candidate) return;
    try {
      commit(d => {
        const m = d.members.find(x => x.member_id === candidate.member_id);
        if (m && !m.platform_uid) Object.assign(m, { platform_uid: account, identity_provider: '云文档', identity_bound_at: new Date().toISOString() });
      }, `绑定云文档账号：${candidate.name}`);
    } catch { /* read-only role or demo mode: try again next time */ boundFor.current = ''; }
  }, [account, projectKey, data]);

  // ---------- automatic reads ----------
  // Merges other people's changes into the open project without asking, as long as nothing clashes;
  // clashes wait in the top bar (「需确认」) until the operator decides.
  const dataRef = useRef(data); dataRef.current = data;
  const busyRef = useRef(busy); busyRef.current = busy;
  const seenRevision = useRef(null), seenEdits = useRef(null), lastCheck = useRef(0), autoReadFor = useRef('');
  const autoSync = async () => {
    const current = dataRef.current;
    if (!connector || busyRef.current || !current[CLOUD_KEY]?.base) return;
    setBusy('自动读取');
    try {
      const preview = await pullPreview(current, connector, prepareIncoming, { who });
      if (dataRef.current !== current) { lastCheck.current = 0; return; } // edited meanwhile: the next check merges
      seenRevision.current = preview.revision ?? seenRevision.current;
      seenEdits.current = preview.edits ?? seenEdits.current;
      const merged = mergePulled(current, preview);
      if (merged.conflicts.length) {
        setWaiting({ count: merged.conflicts.length, review: { source: '云文档', live: true, ...preview } });
        return;
      }
      setWaiting(null);
      setDataProblem(merged.problem || '');
      if (!merged.fromCloud && !merged.restored.length && !merged.repaired.length) return;
      commit(d => { applyMerged(d, merged.merged); }, '自动合并云文档中别人的修改');
      notify?.(joinNotes(merged.fromCloud && `已自动合并云文档中别人的 ${merged.fromCloud} 处修改`, restoredText(merged.restored), fixedText(merged.repaired)));
    } catch (e) {
      if (e.mergeInvalid) setError(e.message);
    } finally { setBusy(''); }
  };
  // Desktop: the reads need the cloud editor window. If it is not open (closed by hand, or it did
  // not come up at start), it is opened again, minimized, at most every REOPEN_MS.
  const statusRef = useRef(status); statusRef.current = status;
  const lastReopen = useRef(0);
  const check = async ({ full = false } = {}) => {
    if (!connector || busyRef.current || !dataRef.current[CLOUD_KEY]?.base) return;
    if (desktopApp && statusRef.current && !statusRef.current.editorOpen) {
      if (Date.now() - lastReopen.current > REOPEN_MS) { lastReopen.current = Date.now(); connector.open({ background: true }).catch(() => {}); }
      return;
    }
    lastCheck.current = Date.now();
    if (full || !connector.revision) return autoSync();
    try {
      const { revision, edits, editedAt } = await connector.revision();
      const known = seenRevision.current ?? dataRef.current[CLOUD_KEY].base.revision;
      if (typeof edits === 'number') {
        // A reloaded editor starts counting again from 0.
        if (seenEdits.current === null || edits < seenEdits.current) seenEdits.current = edits;
        else if (edits > seenEdits.current) {
          if (Date.now() - editedAt > SETTLE_MS) return autoSync();
          lastCheck.current = 0; // still being typed: look again on the next poll
          return;
        }
      }
      if (revision !== known) await autoSync();
    } catch { /* editor busy or an older bridge: the next check tries again */ }
  };
  const checkRef = useRef(check); checkRef.current = check;
  const editorReady = !!status?.editorOpen;
  // Read everything as soon as the editor is ready, and again whenever it comes back after being
  // closed (a new editor counts edits from zero, so nothing made meanwhile would be noticed).
  useEffect(() => {
    const token = cloud?.fileToken;
    if (!editorReady) { autoReadFor.current = ''; return; }
    if (!token || !cloud?.base || autoReadFor.current === token) return;
    autoReadFor.current = token;
    seenRevision.current = null; seenEdits.current = null;
    checkRef.current({ full: true });
  }, [cloud?.fileToken, !!cloud?.base, editorReady]);
  // Desktop: open the editor (minimized) at start, so the first read needs no click.
  const openedAtStart = useRef('');
  useEffect(() => {
    const token = cloud?.fileToken;
    if (!desktopApp || !token || !cloud?.base || !connector || !status || status.editorOpen || openedAtStart.current === token) return;
    openedAtStart.current = token;
    connector.open({ background: true }).catch(() => {});
  }, [cloud?.fileToken, !!cloud?.base, connector, status]);
  useEffect(() => {
    if (!connector) return undefined;
    const timer = setInterval(() => checkRef.current(), POLL_MS);
    const onFront = () => { if (document.visibilityState === 'visible' && Date.now() - lastCheck.current > FRONT_GAP_MS) checkRef.current(); };
    window.addEventListener('focus', onFront); document.addEventListener('visibilitychange', onFront);
    return () => { clearInterval(timer); window.removeEventListener('focus', onFront); document.removeEventListener('visibilitychange', onFront); };
  }, [connector]);
  // The operator decides the clashes an automatic read found.
  const resolveWaiting = () => {
    if (!waiting) return;
    const review = waiting.review;
    const run = choices => {
      let result;
      try { result = mergePulled(dataRef.current, review, choices); } catch (e) { setError(e.message); return; }
      if (result.conflicts.length) { setConflicts({ list: result.conflicts, resolve: picked => run({ ...choices, ...picked }) }); return; }
      commit(d => { applyMerged(d, result.merged); }, '从云文档合并更新');
      setWaiting(null);
      setDataProblem(result.problem || '');
      notify?.(joinNotes(`已合并云文档的修改：${result.fromCloud} 处`, restoredText(result.restored), fixedText(result.repaired)));
    };
    run({});
  };

  const value = {
    cloud, pm, bridge, status, connector, pending, busy, error, result, waiting, resolveWaiting,
    account, accountName: accountOwner?.name || '',
    dataProblem: [problemText(dataProblem), references && `表格中有引用对不上：${references}。这些记录已保留（显示在「全部」或「待归类」），请改正 ID 或先在对应表中添加该记录`].filter(Boolean).join('\n'),
    linked: !!cloud?.fileToken, synced: !!cloud?.base,
    editorReady: !!status?.editorOpen && status.readOnly === false,
    canLive: !!connector && !!status?.editorOpen,
    // Everyone may submit: changes are merged field by field and the cloud editor serializes writes.
    canSubmit: !!cloud?.base && !!status?.editorOpen && status.readOnly === false && pending.rows.length > 0 && !busy,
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
    {review && <ReviewModal review={review} canApply={pm || !!review.merge} onApply={() => applyReview()} onBackup={exportBook} onClose={() => setReview(null)}
      onKeepLocal={review.first && pm ? () => { setReview(null); setConfirmFull(true); } : null} />}
  </CloudSync.Provider>;
}
