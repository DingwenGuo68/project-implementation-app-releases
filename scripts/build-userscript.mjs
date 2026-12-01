// Builds the Tampermonkey bridge: userscript/bridge.js (+ src/cloud-editor-ops.mjs) → userscripts/项目实施云文档桥接.user.js
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const BRIDGE_BUILD = 13; // bump when the bridge changes so Tampermonkey offers the update
const version = `${pkg.version}.${BRIDGE_BUILD}`;
const header = `// ==UserScript==
// @name         项目实施云文档桥接
// @namespace    project-implementation-app
// @version      ${version}
// @description  让项目实施 App 通过云文档在线编辑页读写项目 Excel（cloud-workbook.v1）。只在你自己的浏览器里、以你的云文档权限运行。
// @match        file:///*
// @match        http://localhost/*
// @match        http://127.0.0.1/*
// @match        https://docs.hikvision.com/*
// @match        https://docs-blue.hikvision.com/*
// @match        https://docs-red.hikvision.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_listValues
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        GM_openInTab
// @grant        unsafeWindow
// @run-at       document-start
// @downloadURL  http://127.0.0.1:5174/userscripts/bridge.user.js
// @updateURL    http://127.0.0.1:5174/userscripts/bridge.user.js
// ==/UserScript==
`;
const result = await build({
  entryPoints: [path.join(root, 'userscript', 'bridge.js')],
  bundle: true, format: 'iife', target: 'es2020', write: false, charset: 'utf8',
  define: { __BRIDGE_VERSION__: JSON.stringify(version) },
});
let code = result.outputFiles[0].text.replace(/"__BRIDGE_VERSION__"|'__BRIDGE_VERSION__'/g, JSON.stringify(version));
const outDir = path.join(root, 'userscripts');
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, '项目实施云文档桥接.user.js');
fs.writeFileSync(out, header + '\n' + code);
console.log('userscript', version, '→', path.relative(root, out), code.length, 'bytes');
