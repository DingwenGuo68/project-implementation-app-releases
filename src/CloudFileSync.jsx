import React, { useRef, useState } from 'react';
import readExcelFile from 'read-excel-file/browser';
import { useApp } from './store.jsx';
import { Btn, Notice } from './ui.jsx';
import { workbookToProject, WORKBOOK_VERSION } from './cloud-workbook.mjs';
import { sheetsFromRead, CLOUD_READ_OPTIONS } from './cloud-xlsx.mjs';
import { compareProjects } from './cloud-sync.mjs';
import { ChangeTable, pendingRows, prepareIncoming, useCloudSync } from './cloud-sync-context.jsx';
import { desktopApp } from './cloud-bridge.mjs';

const when = iso => (iso ? new Date(iso).toLocaleString('zh-CN', { hour12: false }) : '');

export async function readCloudWorkbookFile(file) {
  if (!/\.xlsx$/i.test(file.name)) throw Error('请选择从云文档下载的 .xlsx 文件');
  return prepareIncoming(workbookToProject(sheetsFromRead(await readExcelFile(file, CLOUD_READ_OPTIONS))));
}

// 项目设置 → 云文档连接: the open project's cloud document link and its sync state.
// Each project keeps its own link; switching projects (sidebar) switches the link with it.
export function CloudFileSync() {
  const { data } = useApp();
  const c = useCloudSync();
  const input = useRef(null);
  const [linkText, setLinkText] = useState(''), [editing, setEditing] = useState(false), [fileBusy, setFileBusy] = useState(false);
  const showForm = editing || !c.linked;

  const saveLink = () => {
    try { c.saveLink(linkText); setEditing(false); setLinkText(''); }
    catch (e) { c.setError(e.message); }
  };
  const loadFile = async file => {
    if (!file) return;
    setFileBusy(true);
    try {
      const incoming = await readCloudWorkbookFile(file);
      c.showReview({ source: file.name, live: false, incoming, diff: compareProjects(data, incoming) });
    } catch (e) { c.setError('读取文件失败：' + e.message); }
    finally { setFileBusy(false); if (input.current) input.current.value = ''; }
  };

  return <section className="cloud-card" id="cloud-connection" aria-labelledby="cloud-card-title">
    <div className="cloud-card-head">
      <div>
        <h2 id="cloud-card-title">云文档连接</h2>
        <p>当前项目：<b>{data.project?.name}</b>。每个项目连接自己的云文档 Excel（结构 {WORKBOOK_VERSION}）；在左上角切换项目，链接随之切换。</p>
      </div>
      {c.linked && !showForm && c.pm && <div className="actions">
        <Btn small onClick={() => { setEditing(true); setLinkText(c.cloud.url); }}>更换链接</Btn>
        <Btn small onClick={c.removeLink}>取消连接</Btn>
      </div>}
    </div>

    {showForm ? <div className="cloud-link-edit">
      <label className="cloud-link-label" htmlFor="cloud-link">云文档文件链接</label>
      <div className="cloud-link-input">
        <input id="cloud-link" value={linkText} onChange={e => setLinkText(e.target.value)} placeholder="https://docs.hikvision.com/#/file/…" disabled={!c.pm} />
        <Btn primary disabled={!c.pm || !linkText.trim()} onClick={saveLink}>连接并读取</Btn>
        {c.linked && <Btn onClick={() => setEditing(false)}>取消</Btn>}
      </div>
      <p className="muted">在云文档中打开本项目的 Excel，复制浏览器地址栏的链接粘贴到这里。连接后自动读取项目信息：云文档有内容就载入，还是空模板就在 App 中填写后提交。{!c.pm && ' 链接由项目经理配置。'}</p>
    </div> : <a className="cloud-link-current text-link" href={c.cloud.url} target="_blank" rel="noreferrer">{c.cloud.url}</a>}

    {c.linked && <>
      <div className="cloud-status" role="status">
        {desktopApp ? <span className="cloud-chip ok">云文档读写：桌面版内置</span>
          : <span className={`cloud-chip ${c.bridge ? 'ok' : c.bridge === null ? 'bad' : ''}`}>桥接脚本：{c.bridge ? `已安装 ${c.bridge}` : c.bridge === null ? '未检测到' : '检测中…'}</span>}
        <span className={`cloud-chip ${c.editorReady ? 'ok' : c.status?.editorOpen ? 'warn' : 'bad'}`}>
          云文档编辑页：{!c.connector ? '—' : c.editorReady ? '已打开，可写入' : c.status?.editorOpen ? '已打开，只读' : '未打开'}</span>
        <span className="cloud-chip">{c.synced ? `上次同步 ${when(c.cloud.base.at)}` : '尚未同步'}</span>
        {c.synced && <span className={`cloud-chip ${c.pending.count ? 'warn' : 'ok'}`}>待提交 {c.pending.count} 处</span>}
      </div>
      {c.bridge === null && !desktopApp && <Notice>
        <b>先安装桥接脚本：</b>① 浏览器安装「篡改猴 / Tampermonkey」扩展；② 安装 <code>userscripts/项目实施云文档桥接.user.js</code>；
        ③ 在扩展的「详细信息」中打开「允许访问文件网址」；④ 刷新本页。脚本只在你自己的浏览器里、以你的云文档权限运行。
      </Notice>}
      {c.connector && !c.status?.editorOpen && <Notice>
        {desktopApp ? '读写需要云文档窗口保持打开（第一次需要在窗口里登录）。' : '读写需要云文档编辑页保持打开。'}<Btn small onClick={c.openEditor}>打开云文档编辑页</Btn>
      </Notice>}
      {!c.synced && c.connector && !c.busy && !c.error && <Notice tone="teal">
        {c.status?.editorOpen ? '正在读取云文档中的项目信息…' : '正在打开云文档编辑页，打开后自动读取项目信息…'}</Notice>}
      {c.status?.editorOpen && c.status.readOnly && <Notice>云文档当前为只读：可以读取；提交修改需要该文件的编辑权限，并用「在线编辑」打开。</Notice>}

      <div className="actions">
        {c.synced ? <>
          <Btn primary disabled={!c.canSubmit}  onClick={() => c.submit(false)}>
            {c.busy === '提交到云文档' ? '正在提交（约 20–40 秒）…' : `提交到云文档${c.pending.count ? `（${c.pending.count}）` : ''}`}</Btn>
          <Btn disabled={!c.canLive || !!c.busy} onClick={c.pull}>{c.busy === '读取云文档' ? '正在读取…' : '从云文档更新'}</Btn>
        </> : <Btn disabled={!c.canLive || !!c.busy} onClick={c.retryFirst}>
          {c.busy === '读取云文档' ? '正在读取云文档…' : c.busy === '写入云文档' ? '正在写入，大项目可能需要几分钟…' : '重新读取云文档'}</Btn>}
      </div>
      {c.pending.count > 0 && c.synced && <details className="cloud-pending">
        <summary>待提交的变化（{c.pending.count}）</summary>
        <ChangeTable rows={pendingRows(c.pending)} />
      </details>}
      {c.result?.ok && <Notice tone="teal">{c.result.text}</Notice>}
      {c.result?.mismatch && <Notice tone="red">已写入，但读回核对发现 {c.result.mismatch.length} 张表与本地不一致，未标记为已同步。请「从云文档更新」核对后再提交。<ChangeTable rows={c.result.mismatch} /></Notice>}
    </>}
    {c.dataProblem && <Notice>{c.dataProblem}</Notice>}
    {c.error && <Notice tone="red">{c.error}</Notice>}

    <details className="cloud-file-fallback">
      <summary>备用：文件同步（无法直接读写云文档时）</summary>
      <p className="muted">导出 Excel 上传到云文档；在云文档修改后下载，再导入核对。</p>
      <div className="actions">
        <Btn onClick={c.exportBook}>导出云文档 Excel</Btn>
        <Btn disabled={fileBusy} onClick={() => input.current?.click()}>{fileBusy ? '正在读取…' : '导入云文档 Excel'}</Btn>
        <input ref={input} type="file" accept=".xlsx" hidden aria-label="选择云文档 Excel 文件" onChange={e => loadFile(e.target.files?.[0])} />
      </div>
    </details>
  </section>;
}
