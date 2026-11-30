// Lists every Chinese string the App can show: string literals, template literals (as patterns with
// {0}, {1}… for the ${…} parts) and JSX text, from src/*.jsx|mjs (comments excluded).
// node scripts/extract-ui-text.mjs > i18n/extracted.json
import { transformSync } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src');
const HAN = /[㐀-鿿]/;

export function extractStrings(code) {
  const out = [];
  let i = 0;
  const n = code.length;
  const readQuoted = q => {
    let s = '';
    i++;
    while (i < n && code[i] !== q) {
      if (code[i] === '\\') { s += code.slice(i, i + 2); i += 2; continue; }
      s += code[i++];
    }
    i++;
    try { return JSON.parse('"' + s.replace(/"/g, '\\"').replace(/\\'/g, "'") + '"'); } catch { return s; }
  };
  // A "/" starts a regular expression when the previous significant character cannot end a value.
  const regexStart = at => {
    if (code[at + 1] === '/' || code[at + 1] === '*') return false;
    let k = at - 1;
    while (k >= 0 && /\s/.test(code[k])) k--;
    if (k < 0) return true;
    if ('(,=:[!&|?{};+-*%<>~^'.includes(code[k])) return true;
    const word = code.slice(Math.max(0, k - 9), k + 1).match(/[A-Za-z]+$/)?.[0];
    return ['return', 'typeof', 'case', 'in', 'of', 'void', 'delete', 'throw', 'new'].includes(word);
  };
  // Comments: /* … */ and // … to the end of the line. Returns the index after the comment.
  const commentEnd = at => {
    if (code[at] !== '/') return -1;
    if (code[at + 1] === '*') { const e = code.indexOf('*/', at + 2); return e < 0 ? n : e + 2; }
    if (code[at + 1] === '/') { const e = code.indexOf('\n', at + 2); return e < 0 ? n : e; }
    return -1;
  };
  const skipRegex = () => {
    let inClass = false;
    i++;
    while (i < n) {
      const c = code[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) break;
      else if (c === '\n') break;
      i++;
    }
    i++;
  };
  // Template literal → { text: 'a {0} b', parts } ; nested templates inside ${} are scanned too.
  const readTemplate = () => {
    let text = '', k = 0;
    i++;
    while (i < n && code[i] !== '`') {
      if (code[i] === '\\') { text += code.slice(i, i + 2); i += 2; continue; }
      if (code[i] === '$' && code[i + 1] === '{') {
        let depth = 1, j = i + 2;
        const start = j;
        while (j < n && depth) {
          const c = code[j];
          if (c === '`') { const save = i; i = j; const inner = readTemplate(); if (HAN.test(inner)) out.push(inner); j = i; i = save; continue; }
          if (c === '"' || c === "'") { const save = i; i = j; const s = readQuoted(c); if (HAN.test(s)) out.push(s); j = i; i = save; continue; }
          if (commentEnd(j) >= 0) { j = commentEnd(j); continue; }
          if (c === '/' && regexStart(j)) { const save = i; i = j; skipRegex(); j = i; i = save; continue; }
          if (c === '{') depth++;
          else if (c === '}') depth--;
          j++;
        }
        void start;
        text += `{${k++}}`;
        i = j;
        continue;
      }
      text += code[i++];
    }
    i++;
    try { return JSON.parse('"' + text.replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"'); } catch { return text; }
  };
  while (i < n) {
    const c = code[i];
    if (c === '"' || c === "'") { const s = readQuoted(c); if (HAN.test(s)) out.push(s); continue; }
    if (c === '`') { const s = readTemplate(); if (HAN.test(s)) out.push(s); continue; }
    if (commentEnd(i) >= 0) { i = commentEnd(i); continue; }
    if (c === '/' && regexStart(i)) { skipRegex(); continue; }
    i++;
  }
  return out;
}

export function extractFile(file) {
  const code = fs.readFileSync(file, 'utf8');
  const js = transformSync(code, { loader: file.endsWith('.jsx') ? 'jsx' : 'js', jsx: 'transform', charset: 'utf8', legalComments: 'none', format: 'esm' }).code;
  return extractStrings(js);
}

if (import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const counts = new Map();
  const jsonStrings = file => {
    const out = [];
    const walk = v => { if (typeof v === 'string') { if (HAN.test(v)) out.push(v); } else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
    walk(JSON.parse(fs.readFileSync(file, 'utf8')));
    return out;
  };
  const sources = [
    ...fs.readdirSync(src).filter(f => /\.(jsx|mjs|json)$/.test(f)).sort().map(f => path.join(src, f)),
    path.join(root, 'data-model', 'engineering', 'rules.mjs'),
    path.join(root, 'data-model', 'reference', 'plan-template.json'),
  ];
  for (const file of sources) {
    const f = path.relative(root, file).split(path.sep).join('/');
    for (const s of file.endsWith('.json') ? jsonStrings(file) : extractFile(file)) {
      const key = s.trim();
      if (!key) continue;
      const e = counts.get(key) || { files: new Set() };
      e.files.add(f);
      counts.set(key, e);
    }
  }
  const list = [...counts].map(([text, e]) => ({ text, files: [...e.files] }));
  process.stdout.write(JSON.stringify(list, null, 1));
}
