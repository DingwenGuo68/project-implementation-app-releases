import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { saveCloudLink } from './cloud-connection.mjs';
import { makeDemo, TODAY, uid } from "./data.mjs";
import { seedDeploymentDemo } from "./deployment.mjs";
import { activeModules, blankProject, createProject, migrateProject } from './project-config.mjs';
import { projectBusinessDay, projectTimezone } from "./project-time.mjs";
import { journalUser } from "./current-member.mjs";
import { storageUsage, STORAGE_WARN_RATIO } from "./storage-usage.mjs";
const KEY = "hik-project-B-prototype-v1";
const ACTIVE = KEY + '-active';
const REGISTRY = KEY + '-projects';
function parseWorkspaces(snapshot) {
  try {
    const entries = JSON.parse(snapshot);
    return Array.isArray(entries) ? entries : [];
  } catch {
    return [];
  }
}
const Context = createContext();
export const useApp = () => useContext(Context);
export function Provider({ children }) {
  const [storageKey,setStorageKey] = useState(()=>localStorage.getItem(ACTIVE)||KEY);
  const [workspaces,setWorkspaces] = useState(()=>{
    try { return parseWorkspaces(localStorage.getItem(REGISTRY)); } catch { return []; }
  });
  // 最近一次从本机读到或写入的原始字符串，用于发现其他窗口的更新。
  const lastStored = useRef(null);
  const [data, setDataState] = useState(() => {
    try {
      const raw = localStorage.getItem(localStorage.getItem(ACTIVE)||KEY);
      lastStored.current = raw;
      const parsed = JSON.parse(raw);
      if (parsed?.version === 1) return migrateProject(parsed);
    } catch {}
    return blankProject('未配置项目');
  });
  // 同一事件内连续 commit 需基于上一次结果，而不是本次渲染时的旧快照。
  const dataRef = useRef(data);
  const setData = next => { dataRef.current = next; setDataState(next); };
  const [page, setPage] = useState(data.daily_operations_demo ? "daily" : "overview"),
    [toast, setToast] = useState(""),
    [mode, setMode] = useState("正常保存"),
    [role, setRole] = useState("项目经理"),
    [selection, setSelection] = useState(null),
    [navigationId, setNavigationId] = useState(0);
  const [clock, setClock] = useState(() => new Date());
  const today = projectBusinessDay(data, clock);
  const timezone = projectTimezone(data);
  useEffect(() => {
    const refresh = () => setClock(new Date());
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  // 另一个标签页保存同一项目时载入其结果，避免本页旧数据在下次保存时整体覆盖。
  function loadExternal(raw) {
    let parsed;
    try { parsed = JSON.parse(raw); } catch { return false; }
    if (parsed?.version !== 1) return false;
    lastStored.current = raw;
    setData(migrateProject(parsed));
    return true;
  }
  useEffect(() => {
    function onStorage(event) {
      if (event.storageArea !== localStorage) return;
      if (event.key === REGISTRY) setWorkspaces(parseWorkspaces(event.newValue));
      if (event.key === storageKey && event.newValue && event.newValue !== lastStored.current &&
          loadExternal(event.newValue))
        notify("本项目已在其他窗口更新，已载入最新记录");
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [storageKey]);
  function notify(message) {
    setToast(message);
    setTimeout(() => setToast(""), 5000);
  }
  function commit(change, label = "记录已保存") {
    if (role === "项目总监")
      throw Error("当前为总监只读演示，请在项目设置切换角色");
    if (mode !== "正常保存")
      throw Error(
        mode === "模拟冲突"
          ? "演示：记录已被其他成员更新。草稿仍保留，请取消模拟后重新核对。"
          : "演示：保存失败，草稿已保留在当前表单。",
      );
    const stored = localStorage.getItem(storageKey);
    if (stored !== null && lastStored.current !== null && stored !== lastStored.current && loadExternal(stored))
      throw Error("本项目已在其他窗口更新，已载入最新记录。草稿仍保留，请核对后重新保存。");
    const next = structuredClone(dataRef.current);
    change(next);
    next.journal.unshift({
      id: uid("LOG"),
      time: next.workspace_kind === "demo" ? TODAY + " 16:30" : new Date().toISOString(),
      text: label,
      user: journalUser(next, role),
    });
    const raw = JSON.stringify(next);
    try {
      localStorage.setItem(storageKey, raw);
    } catch {
      throw Error("本地存储不可用或空间不足，未保存，请在项目设置导出项目数据备份。");
    }
    lastStored.current = raw;
    setData(next);
    setClock(new Date());
    // Keep the saved-projects list in step with a renamed project (e.g. a name read from the cloud).
    const linked = !!next.cloud?.fileToken;
    if (workspaces.some(w => w.key === storageKey && (w.name !== next.project.name || !!w.cloud !== linked))) {
      const list = workspaces.map(w => (w.key === storageKey ? { ...w, name: next.project.name, cloud: linked } : w));
      try { localStorage.setItem(REGISTRY, JSON.stringify(list)); setWorkspaces(list); } catch { /* list name is cosmetic */ }
    }
    const usage = storageUsage(localStorage);
    notify(label + (next.cloud?.base ? " · 已保存，待提交到云文档" : " · 仅保存在本机") + (usage.ratio >= STORAGE_WARN_RATIO
      ? `；本机存储已用约 ${Math.round(usage.ratio * 100)}%，请导出备份并清理不用的项目`
      : ""));
  }
  function reset() {
    const d = migrateProject(seedDeploymentDemo(makeDemo(), TODAY));
    d.workspace_kind = 'demo';
    d.project.project_id = uid('PROJECT');
    const demoKey = KEY + '-demo-' + d.project.project_id;
    const registry = localStorage.getItem(REGISTRY);
    const list = parseWorkspaces(registry);
    if (!list.some(w => w.key === storageKey)) {
      list.push({ key: storageKey, name: dataRef.current.project.name });
    }
    const count = list.filter(w => w.key.startsWith(KEY + '-demo')).length;
    list.push({ key: demoKey, name: `${d.project.name}（演示 ${count + 1}）` });
    try {
      if (localStorage.getItem(storageKey) === null) {
        localStorage.setItem(storageKey, JSON.stringify(dataRef.current));
      }
      localStorage.setItem(demoKey, JSON.stringify(d));
      localStorage.setItem(REGISTRY, JSON.stringify(list));
      try {
        localStorage.setItem(ACTIVE, demoKey);
      } catch (error) {
        if (registry === null) localStorage.removeItem(REGISTRY);
        else localStorage.setItem(REGISTRY, registry);
        throw error;
      }
    } catch {
      localStorage.removeItem(demoKey);
      throw Error('无法创建初始演示项目，当前项目仍可使用。请检查浏览器存储空间。');
    }
    lastStored.current = localStorage.getItem(demoKey);
    setWorkspaces(list);
    setStorageKey(demoKey);
    setData(d);
    setSelection(null);setPage('overview');
    notify("已切换到新的演示项目，原项目可在设置中切回");
  }
  function createWorkspace(name,options) {
    if(role!=='项目经理') throw Error('创建项目由 PM 维护');
    if(mode!=='正常保存')throw Error('请先取消保存失败或冲突模拟，再创建项目');
    const next=createProject(name,options),key=KEY+'-'+next.project.project_id;
    // A project created from a cloud document starts linked; its content is read on the settings page.
    if(options?.cloudLink) saveCloudLink(next,options.cloudLink);
    const current=dataRef.current;
    localStorage.setItem(storageKey,JSON.stringify(current));
    const raw=JSON.stringify(next);
    localStorage.setItem(key,raw);
    lastStored.current=raw;
    const prior={key:storageKey,name:current.project.name};
    const list=[...workspaces.filter(w=>w.key!==storageKey),prior,{key,name:next.project.name,cloud:!!next.cloud?.fileToken}];
    localStorage.setItem(REGISTRY,JSON.stringify(list)); localStorage.setItem(ACTIVE,key);
    setWorkspaces(list); setStorageKey(key); setData(next); setSelection(null); setPage(options?.cloudLink?'settings':next.tasks.length?'plan':'settings');
    notify(options?.cloudLink?'已创建项目，正在从云文档读取项目信息':next.tasks.length?'已创建项目并采用参考计划，原项目记录保留':'已创建空白项目，原项目记录保留');
  }
  function switchWorkspace(key) {
    const raw=localStorage.getItem(key);
    let saved=null;
    try{saved=JSON.parse(raw);}catch{}
    if(saved?.version!==1)throw Error('项目本地数据不存在或版本不兼容');
    localStorage.setItem(storageKey,JSON.stringify(dataRef.current));localStorage.setItem(ACTIVE,key);
    lastStored.current=raw;
    setStorageKey(key);setData(migrateProject(saved));setSelection(null);setPage(saved.daily_operations_demo ? 'daily' : 'overview');
  }
  const navigate = (next, sel = null) => {
    if (next === "devices" && sel?.tab === "systems") {
      next = "tests";
      sel = { ...sel, tab: "部署准备" };
    }
    if (!sel && selection?.dailyReturn && (next === "daily" ||
        activeModules(data).some(module => module.module_id === next && module.capability === "daily"))) {
      sel = { dailyView: selection.dailyReturn };
    }
    setSelection(sel);
    setPage(next);
    if (sel) setNavigationId(value => value + 1);
  };
  return (
    <Context.Provider
      value={{
        data,
        today,
        timezone,
        page,
        navigate,
        toast,
        notify,
        commit,
        mode,
        setMode,
        role,
        setRole,
        selection,
        navigationId,
        reset,
        storageKey, workspaces, createWorkspace, switchWorkspace,
      }}
    >
      {children}
    </Context.Provider>
  );
}
