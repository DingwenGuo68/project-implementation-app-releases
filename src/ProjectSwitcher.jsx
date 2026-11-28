import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Folder, Plus, Users } from 'lucide-react';
import { useApp } from './store.jsx';

// Sidebar project box: full name (wraps to two lines) and a menu to switch between saved local projects.
// Each project keeps its own cloud document link; the tag shows which projects are linked.
// Whether a saved project has a cloud link, read from its stored data (no full parse needed).
const linkedProject = key => { try { return (localStorage.getItem(key) || '').includes('"fileToken":"'); } catch { return false; } };
const cloudTag = linked => <small className={`project-cloud-tag${linked ? ' is-linked' : ''}`}>{linked ? '云文档' : '未连云文档'}</small>;
export function ProjectSwitcher() {
  const { data, workspaces, storageKey, switchWorkspace, navigate, notify } = useApp();
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = event => { if (!box.current?.contains(event.target)) setOpen(false); };
    const key = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', key); };
  }, [open]);
  const others = (workspaces || []).filter(w => w.key !== storageKey);
  const go = (route) => { setOpen(false); navigate(route); };
  return <div className="project-switcher" ref={box}>
    <button type="button" className="project-switch" aria-haspopup="menu" aria-expanded={open}
      title={data.project.name} onClick={() => setOpen(!open)}>
      <Folder size={17} />
      <span>{data.project.name}</span>
      <ChevronDown size={16} />
    </button>
    {open && <div className="project-menu" role="menu" aria-label="切换项目">
      <p className="project-menu-label">当前项目</p>
      <div className="project-menu-item is-current" role="menuitem" aria-current="true"><Check size={15} /><span>{data.project.name}</span>{cloudTag(!!data.cloud?.fileToken)}</div>
      {others.length > 0 && <p className="project-menu-label">切换到</p>}
      {others.map(w => <button type="button" role="menuitem" className="project-menu-item" key={w.key} title={w.name}
        onClick={() => { setOpen(false); try { switchWorkspace(w.key); } catch (error) { notify?.(error.message); } }}>
        <Folder size={15} /><span>{w.name}</span>{cloudTag(linkedProject(w.key))}</button>)}
      {!others.length && <p className="project-menu-empty">本机暂无其他已保存项目</p>}
      <div className="project-menu-actions">
        <button type="button" onClick={() => go('project')}><Users size={15} />项目资料与团队</button>
        <button type="button" onClick={() => go('settings')}><Plus size={15} />新建或管理项目</button>
      </div>
    </div>}
  </div>;
}
