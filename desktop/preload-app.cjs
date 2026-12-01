// App window: answers the App's bridge messages (same protocol as the Tampermonkey bridge,
// see src/cloud-bridge.mjs) by asking the main process, which talks to the cloud editor windows.
const { contextBridge, ipcRenderer } = require('electron');

const version = ipcRenderer.sendSync('pi-version');
contextBridge.exposeInMainWorld('piDesktop', {
  version,
  // Self-update: download the release installer (progress via onProgress), then install and restart.
  update: {
    download: (url, size, apiUrl) => ipcRenderer.invoke('pi-update-download', { url, size, apiUrl }),
    install: () => ipcRenderer.invoke('pi-update-install'),
    onProgress: callback => {
      const listener = (_event, progress) => callback(progress);
      ipcRenderer.on('pi-update-progress', listener);
      return () => ipcRenderer.removeListener('pi-update-progress', listener);
    },
  },
});

window.addEventListener('message', async event => {
  const msg = event.data;
  if (!msg || msg.source !== 'pi-app' || !msg.id) return;
  const answer = await ipcRenderer.invoke('pi-bridge', { op: msg.op, fileToken: msg.fileToken, payload: msg.payload })
    .catch(error => ({ ok: false, error: error.message }));
  window.postMessage({ source: 'pi-bridge', id: msg.id, ...answer }, '*');
});

const announce = () => window.postMessage({ source: 'pi-bridge', id: 'announce', ok: true, result: { version, desktop: true } }, '*');
window.addEventListener('DOMContentLoaded', announce);
window.addEventListener('load', announce);
