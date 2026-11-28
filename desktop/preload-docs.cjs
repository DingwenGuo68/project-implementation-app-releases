// Cloud docs windows: when the App asked to open this file for editing, set the flag the docs
// site's own 「在线编辑」 sets, so the file opens writable instead of read-only.
const { ipcRenderer } = require('electron');

try {
  if (ipcRenderer.sendSync('pi-want-edit', location.href)) localStorage.setItem('fileOpenType', 'edit');
} catch { /* not the docs page */ }
