// The new example is a separate workspace. Existing projects, archives and the
// currently selected workspace are retained on repeat openings.
export function installDailyOperationsDemo(storage, project, baseKey, activate = false) {
  const key = `${baseKey}-daily-operations-v0468`, registryKey = `${baseKey}-projects`;
  const activeKey = `${baseKey}-active`, changes = [];
  const write = (target, value) => {
    const previous = storage.getItem(target);
    if (previous === value) return;
    storage.setItem(target, value);
    changes.push({ target, previous });
  };
  try {
    const previousText = storage.getItem(key);
    const existing = previousText === null ? null : JSON.parse(previousText);
    if (!project?.project?.project_id || project.version !== 1 ||
        previousText !== null && (existing?.version !== 1 || existing?.project?.project_id !== project.project.project_id))
      throw Error('日报演示项目标识需要核对');
    const registryText = storage.getItem(registryKey);
    const registry = registryText === null ? [] : JSON.parse(registryText);
    if (!Array.isArray(registry)) throw Error('项目列表格式需要核对');
    if (previousText === null) write(key, JSON.stringify(project));
    if (!registry.some(row => row?.key === key)) {
      registry.push({ key, name: (existing || project).project.name });
      write(registryKey, JSON.stringify(registry));
    }
    if (activate && previousText === null) write(activeKey, key);
    return { key, created: previousText === null };
  } catch (error) {
    for (const { target, previous } of changes.reverse()) {
      try {
        if (previous === null) storage.removeItem(target);
        else storage.setItem(target, previous);
      } catch { /* Never replace another project while handling quota failure. */ }
    }
    throw error;
  }
}

export function dailyOperationsDemoBootstrap(project, baseKey, activateExpression = 'false') {
  if (!['false', 'true', 'dailyOperationsFirstVisit'].includes(activateExpression))
    throw Error('演示首次打开条件无效');
  const json = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `try { (${installDailyOperationsDemo.toString()})(localStorage, ${json(project)}, ${json(baseKey)}, ${activateExpression}); }
catch (error) {
  const notice = document.createElement('p');
  notice.setAttribute('role', 'alert');
  notice.textContent = '独立日报演示未加入，原项目仍可使用。请检查本机存储空间和项目列表。';
  document.body.prepend(notice);
  console.warn('独立日报演示未加入：' + error.message);
}`;
}
