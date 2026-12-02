import React, { useState, useEffect, useRef } from "react";
import {
  House,
  Users,
  CalendarDays,
  Box,
  Truck,
  FlaskConical,
  TriangleAlert,
  Folder,
  ChartNoAxesCombined,
  Settings as SettingsIcon,
  Search,
  ChevronDown,
  PanelLeftClose,
  Menu,
  Grid2X2,
  ArrowUpRight,
} from "lucide-react";
import { useApp } from "./store.jsx";
import { ProjectSwitcher } from "./ProjectSwitcher.jsx";
import { CloudBadge } from "./CloudBadge.jsx";
import { useCloudSync } from "./cloud-sync-context.jsx";
import { UpdateNotice } from "./UpdateNotice.jsx";
import { APP_VERSION } from "./cloud-workbook.mjs";
import { currentLanguage, setLanguage } from "./i18n.mjs";
import { Overview } from "./Overview.jsx";
import { Plan } from "./Plan.jsx";
import { CatalogPage } from "./CatalogPages.jsx";
import { Issues } from "./Issues.jsx";
import { Tests } from "./Tests.jsx";
import { Daily } from "./Daily.jsx";
import { Settings } from "./Settings.jsx";
import { activeModules } from './project-config.mjs';
import { CustomModule } from './ProjectConfig.jsx';
import { DeviceImport } from './DeviceImport.jsx';
import { globalSearch } from './global-search.mjs';
import { ROLE_INITIAL } from './current-member.mjs';
const nav = [
  ["overview", "项目总览", House],
  ["project", "项目资料与团队", Users],
  ["plan", "计划与甘特", CalendarDays],
  ["devices", "硬件实施", Box],
  ["materials", "物料与到货", Truck],
  ["tests", "部署与联调测试", FlaskConical],
  ["issues", "问题与风险", TriangleAlert],
  ["documents", "资料与交接", Folder],
  ["daily", "项目日报", ChartNoAxesCombined],
];
export function App() {
  const { data, page: route, navigate, toast, mode, role, selection, navigationId } = useApp();
  // Who is working: the account signed in to the cloud docs (and its project member) when known.
  const cloudSync = useCloudSync();
  const account = cloudSync?.account || '';
  const userName = cloudSync?.accountName || account || role;
  const modules = activeModules(data);
  const module = modules.find(m => m.module_id === route) || modules.find(m => m.capability === route);
  const page=module?.capability || route;
  const [importing,setImporting]=useState(false);
  const [navigationOpen,setNavigationOpen]=useState(false);
  const navigationToggle=useRef(null);
  const closeNavigation=()=>{setNavigationOpen(false);navigationToggle.current?.focus();};
  const [search, setSearch] = useState("");
  const composingSearch = useRef(false);
  const searchEnterHeld = useRef(false);
  useEffect(() => {
    setNavigationOpen(false);
    if (page !== "plan" || !(selection?.ganttTaskId || selection?.taskId)) window.scrollTo(0, 0);
  }, [page, selection]);
  useEffect(() => {
    function preventHeldSearchEnter(event) {
      if (event.key === "Enter" && event.repeat && searchEnterHeld.current)
        event.preventDefault();
    }
    function releaseSearchEnter(event) {
      if (event.type === "blur" || event.key === "Enter") searchEnterHeld.current = false;
    }
    window.addEventListener("keydown", preventHeldSearchEnter, true);
    window.addEventListener("keyup", releaseSearchEnter, true);
    window.addEventListener("blur", releaseSearchEnter);
    return () => {
      window.removeEventListener("keydown", preventHeldSearchEnter, true);
      window.removeEventListener("keyup", releaseSearchEnter, true);
      window.removeEventListener("blur", releaseSearchEnter);
    };
  }, []);
  const results = globalSearch(data, search, { devices: modules.some(m => m.capability === "devices") });
  function submitSearch(event) {
    event.preventDefault();
    if (composingSearch.current) return;
    // Enter submits the first result button. Clicking submits that specific button.
    const index = event.nativeEvent.submitter?.value ?? 0;
    const result = results[index];
    if (!result) return;
    setSearch("");
    navigate(result.page, result.selection);
  }
  return (
    <div className={"app-shell" + (navigationOpen ? " navigation-open" : "")}>
      {navigationOpen && <button className="navigation-scrim" aria-label="收起项目导航" onClick={closeNavigation}/>}
      <aside id="project-navigation" className="sidebar" onClickCapture={e=>{if(e.target.closest('button'))setNavigationOpen(false);}} onKeyDown={e=>{
        if(!navigationOpen)return;
        if(e.key==='Escape'){e.preventDefault();closeNavigation();}
        if(e.key==='Tab'){
          const buttons=[...e.currentTarget.querySelectorAll('button:not(:disabled)')];
          const first=buttons[0],last=buttons.at(-1);
          if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
          else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
        }
      }}>
        <button className="brand" onClick={() => navigate("overview")}>
          <Grid2X2 size={25} />
          <b>项目实施</b>
        </button>
        <p className="sidebar-label">当前项目</p>
        <ProjectSwitcher />
        <nav>
          {modules.map((m) => {
            const Icon=nav.find(n=>n[0]===m.capability)?.[2]||Folder;
            const key=m.module_id,name=m.name;
            return (
            <button
              key={key}
              onClick={() => navigate(key)}
              aria-current={module?.module_id === key ? "page" : undefined}
              className={module?.module_id === key ? "active" : ""}
            >
              <Icon size={21} />
              <span>{name}</span>
            </button>
          );})}
        </nav>
        <div className="sidebar-bottom">
          <button
            className={"settings-nav " + (page === "settings" ? "active" : "")}
            onClick={() => navigate("settings")}
          >
            <SettingsIcon size={20} />
            <span>项目设置</span>
          </button>
          <div className="user">
            <span className="avatar">
              {account ? userName.slice(0, 1).toUpperCase() : ROLE_INITIAL[role] || role.slice(0, 1)}
            </span>
            <div>
              <strong title={account ? `云文档账号 ${account}` : undefined}>
                {userName}
              </strong>
              <small>{account ? `${role} · 云文档账号 ${account}` : '本地角色演示'}</small>
              <small className="app-version">版本 {APP_VERSION}</small>
            </div>
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <button ref={navigationToggle} className="mobile-navigation-toggle icon-btn" aria-label={navigationOpen?'收起项目导航':'打开项目导航'} aria-controls="project-navigation" aria-expanded={navigationOpen} onClick={()=>{
            if(navigationOpen)closeNavigation();
            else {setNavigationOpen(true);requestAnimationFrame(()=>document.querySelector('#project-navigation button')?.focus());}
          }}>{navigationOpen?<PanelLeftClose size={21}/>:<Menu size={21}/>}</button>
          <span>
            项目空间 <b>/</b> {data.project.name}
          </span>
          <div className="spacer" />
          <form className="global-search" role="search" onSubmit={submitSearch} onKeyDown={(event) => {
            if (event.key !== "Enter" || composingSearch.current || event.nativeEvent.isComposing) return;
            // Keep repeats from activating a newly focused detail control before keyup.
            if (event.repeat) event.preventDefault();
            else searchEnterHeld.current = results.length > 0;
          }}>
            <Search size={17} aria-hidden="true" />
            <input
              aria-label="搜索项目内任务、问题或设备"
              placeholder="搜索任务、问题、设备编号或 IP…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onCompositionStart={() => { composingSearch.current = true; }}
              onCompositionEnd={() => { composingSearch.current = false; }}
              onKeyDown={(e) => {
                if (composingSearch.current || e.nativeEvent.isComposing) return;
                if (e.key === "Escape") setSearch("");
              }}
            />
            {search && (
              <div className="search-results">
                {results.length ? (
                  results.map((r, index) => (
                    <button
                      key={r.page + ':' + r.id}
                      type="submit"
                      value={index}
                    >
                      <small>{r.type}</small>
                      {r.label}
                      <ArrowUpRight size={14} />
                    </button>
                  ))
                ) : (
                  <p>没有匹配的任务、问题或设备</p>
                )}
              </div>
            )}
          </form>
          <span
            className={"save-status " + (mode !== "正常保存" ? "red-text" : "")}
          >
            <i />
            {mode === "正常保存" ? data.workspace_kind==='demo'?"演示数据 · 本地保存":"项目数据 · 仅本地保存" : mode}
          </span>
          <UpdateNotice />
          <button type="button" className="lang-switch" data-no-i18n title={currentLanguage() === "en" ? "切换到中文" : "Switch to English"} onClick={() => setLanguage(currentLanguage() === "en" ? "zh" : "en")}>{currentLanguage() === "en" ? "中文" : "EN"}</button>
          <CloudBadge />
          <span className="avatar small-avatar" title={role}>{ROLE_INITIAL[role] || role.slice(0, 1)}</span>
        </header>
        <main key={data.project.project_id + route + navigationId + JSON.stringify(selection)}>
          {selection?.dailyReturn && <button type="button" className="btn small daily-return-link"
            onClick={() => navigate("daily", { dailyView: selection.dailyReturn })}>返回本次日报</button>}
          {module?.capability==='custom' ? <CustomModule key={module.module_id} module={module}/> : page === 'overview' && !data.tasks.length && !data.devices.length ? <div className="project-start"><span className="demo-pill">本地项目 · 尚未连接云文档</span><h1>{data.project.name}</h1><p>按实际项目配置模块，导入设备清单，再建立计划和工作关联。</p><div className="start-actions"><button onClick={()=>navigate('settings')}><strong>配置项目模块</strong><small>选择需要的能力，或新增自定义模块</small></button><button disabled={role!=='项目经理'} onClick={()=>setImporting(true)}><strong>导入设备清单</strong><small>核对实际设备身份，不按数量自动生成</small></button><button onClick={()=>navigate('plan')}><strong>建立项目计划</strong><small>自行添加节点，或明确选用原表模板</small></button></div></div> : page === "overview" ? (
            <Overview onImportDevices={()=>setImporting(true)} />
          ) : page === "plan" ? (
            <Plan />
          ) : ["project", "devices", "materials", "documents"].includes(
              page,
            ) ? (
            <CatalogPage type={page} />
          ) : page === "issues" ? (
            <Issues />
          ) : page === "tests" ? (
            <Tests title={module?.name || nav.find(([key]) => key === "tests")[1]} />
          ) : page === "daily" ? (
            <Daily />
          ) : (
            <Settings />
          )}
        </main>
      </div>
      {toast && (
        <div className="toast" role="status">
          ✓ {toast}
        </div>
      )}
      {importing && <DeviceImport onClose={()=>setImporting(false)}/>}
    </div>
  );
}
