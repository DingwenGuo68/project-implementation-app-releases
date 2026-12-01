import React, { useEffect, useRef, useState } from 'react';
import { checkForUpdate, notesPreview, skipVersion } from './update-check.mjs';
import { APP_VERSION } from './cloud-workbook.mjs';

const megabytes = bytes => (bytes ? `${Math.round(bytes / 1048576)} MB` : '');
const desktopUpdater = () => (typeof window !== 'undefined' ? window.piDesktop?.update : null);

// A newer release on GitHub: a banner as soon as it is found, and a top-bar badge to come back to it.
// Desktop: 「立即更新」 downloads the installer inside the App, installs it silently and restarts.
// Browser: 「下载安装包」 downloads it directly.
export function UpdateNotice() {
  const [release, setRelease] = useState(null);
  const [banner, setBanner] = useState(false);
  const [panel, setPanel] = useState(false);
  const [job, setJob] = useState(null); // { phase: 'download' | 'install' | 'error', received, total, error }
  const shown = useRef('');
  const box = useRef(null);

  useEffect(() => {
    let live = true;
    const run = startup => checkForUpdate({ startup }).then(found => {
      if (!live) return;
      setRelease(found);
      if (found && shown.current !== found.version + !!found.installer) { shown.current = found.version + !!found.installer; setBanner(true); }
    });
    // At start, every 5 minutes while open, and when the window comes back to the front (at most
    // once a minute). Every check asks GitHub with the last ETag; "not modified" answers are free,
    // so frequent checks do not use up the hourly limit.
    let last = 0;
    const check = () => { if (Date.now() - last < 60000) return; last = Date.now(); run(true); };
    const first = setTimeout(check, 2500);
    const timer = setInterval(check, 5 * 60000);
    const onFront = () => { if (document.visibilityState === 'visible') check(); };
    window.addEventListener('focus', onFront);
    document.addEventListener('visibilitychange', onFront);
    return () => {
      live = false; clearTimeout(first); clearInterval(timer);
      window.removeEventListener('focus', onFront); document.removeEventListener('visibilitychange', onFront);
    };
  }, []);
  useEffect(() => {
    if (!panel) return undefined;
    const close = e => { if (!box.current?.contains(e.target)) setPanel(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [panel]);
  if (!release) return null;

  const updater = desktopUpdater();
  const canInstall = !!(updater && release.installer);
  const busy = job && job.phase !== 'error';
  async function update() {
    if (!canInstall) { window.open(release.installer?.url || release.page, '_blank', 'noopener'); return; }
    setJob({ phase: 'download', received: 0, total: release.installer.size });
    const stop = updater.onProgress(p => setJob(j => (j?.phase === 'download' ? { ...j, retry: null, resume: null, ...p } : j)));
    try {
      await updater.download(release.installer.url, release.installer.size, release.installer.api);
      setJob({ phase: 'install' });
      await updater.install();
    } catch (error) {
      setJob({ phase: 'error', error: String(error.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') });
    } finally { stop(); }
  }
  const percent = job?.total ? Math.min(100, Math.round(job.received / job.total * 100)) : 0;
  const action = canInstall ? '立即更新' : release.installer ? `下载安装包 ${megabytes(release.installer.size)}` : '打开发布页';
  const status = job?.phase === 'download' && job.retry ? `下载服务器暂时没有响应，${job.wait} 秒后第 ${job.retry} 次尝试…`
    : job?.phase === 'download' && job.resume ? `下载中断，正在从 ${megabytes(job.received)} 处继续（第 ${job.resume} 次）…`
    : job?.phase === 'download' ? `正在下载 ${percent}%（${megabytes(job.received)} / ${megabytes(job.total)}）`
    : job?.phase === 'install' ? '下载完成，正在安装，App 会自动关闭并重新打开…'
    : job?.phase === 'error' ? `更新失败：${job.error}` : '';
  const body = <>
    <p className="update-title">发现新版本 {release.version}<small>当前 {APP_VERSION}{release.published ? ` · 发布于 ${release.published}` : ''}</small></p>
    {release.notes && <div className="update-notes">{notesPreview(release.notes)}</div>}
    {job && <div className={`update-progress${job.phase === 'error' ? ' is-error' : ''}`}>
      {job.phase === 'download' && <div className="update-bar-track"><i style={{ width: `${percent}%` }} /></div>}
      <span>{status}</span>
    </div>}
    <div className="update-actions">
      <button type="button" className="btn small primary" disabled={busy} onClick={update}>{job?.phase === 'error' ? '重试' : action}</button>
      {job?.phase === 'error' && release.installer && <button type="button" className="btn small" onClick={() => window.open(release.installer.url, '_blank', 'noopener')}>用浏览器下载</button>}
      {!busy && <button type="button" className="btn small" onClick={() => { setBanner(false); setPanel(false); }}>稍后</button>}
      {!busy && <button type="button" className="btn small update-skip" onClick={() => { skipVersion(release.version); setRelease(null); }}>跳过此版本</button>}
    </div>
    {(!canInstall || job?.phase === 'error') && release.installer && <p className="update-hint">下载后关闭 App，双击安装包覆盖安装；项目数据会保留。</p>}
  </>;

  return <>
    <div className="update-bar" ref={box}>
      <button type="button" className="update-badge" aria-haspopup="dialog" aria-expanded={panel} onClick={() => { setPanel(!panel); setBanner(false); }}>
        {busy ? (job.phase === 'download' ? `更新中 ${percent}%` : '正在安装…') : `新版本 ${release.version}`}
      </button>
      {panel && !banner && <div className="cloud-panel update-panel" role="dialog" aria-label="新版本">{body}</div>}
    </div>
    {banner && <div className="update-banner" role="dialog" aria-label="发现新版本">{body}</div>}
  </>;
}
