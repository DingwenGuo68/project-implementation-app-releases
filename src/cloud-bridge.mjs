// App-side client for the Tampermonkey bridge (userscripts/项目实施云文档桥接.user.js).
// The bridge answers window messages on the App page and relays reads/writes to the cloud editor.

// The desktop version (desktop/) answers the same messages itself; no userscript is needed there.
export const desktopApp = typeof window !== 'undefined' && window.piDesktop ? window.piDesktop : null;

const pending = new Map();
let announced = null;
let listening = false;
const announceListeners = new Set();
// Called with the bridge version whenever the userscript announces itself (it can load after the App).
export function onBridgeAnnounce(callback) { listen(); announceListeners.add(callback); return () => announceListeners.delete(callback); }

function listen() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('message', event => {
    const msg = event.data;
    if (event.source !== window || !msg || msg.source !== 'pi-bridge') return;
    if (msg.id === 'announce') { announced = msg.result; announceListeners.forEach(cb => cb(msg.result?.version)); return; }
    const waiter = pending.get(msg.id);
    if (!waiter) return;
    pending.delete(msg.id);
    clearTimeout(waiter.timer);
    if (msg.ok) waiter.resolve(msg.result);
    else waiter.reject(Object.assign(Error(msg.error || '云文档桥接出错'), { conflict: !!msg.conflict }));
  });
}

export function bridgeRequest(op, { fileToken, payload, timeout = 130000 } = {}) {
  listen();
  const id = `pi-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(Error(op === 'hello' ? '未检测到桥接脚本' : '桥接脚本没有响应')); }, timeout);
    pending.set(id, { resolve, reject, timer });
    window.postMessage({ source: 'pi-app', id, op, fileToken, payload }, '*');
  });
}

// Returns the bridge version, or null when the userscript is not installed / not allowed on this page.
export async function detectBridge(timeout = 1500) {
  listen();
  if (announced) return announced.version;
  try { return (await bridgeRequest('hello', { timeout })).version; } catch { return null; }
}

// Connector for one cloud file. Same shape as the memory connector used in tests.
export function bridgeConnector(fileToken) {
  return {
    id: 'bridge', label: '云文档直接读写', available: true,
    status: () => bridgeRequest('status', { fileToken, timeout: 3000 }),
    open: (options = {}) => bridgeRequest('open', { fileToken, payload: options, timeout: 3000 }),
    // A full read takes ~15 s; a first full write of a large project can take several minutes.
    read: () => bridgeRequest('read', { fileToken, timeout: 5 * 60000 }),
    // `who` names this App in the submit lock, so others see who is submitting.
    write: (changes, baseHash, who = '') => bridgeRequest('write', { fileToken, payload: { changes, baseHash, who }, timeout: 15 * 60000 }),
    // { revision, lock } — the cloud file's change counter; polled instead of a full read.
    revision: () => bridgeRequest('revision', { fileToken, timeout: 20000 }),
    // { uid } of the account signed in to the cloud docs, or null.
    whoami: () => bridgeRequest('whoami', { fileToken, timeout: 8000 }),
    // Gives rows typed into the cloud Excel without an ID one (see cloud-editor-ops fillMissingIds).
    fillIds: (specs, who = '') => bridgeRequest('fillIds', { fileToken, payload: { specs, who }, timeout: 5 * 60000 }),
  };
}
