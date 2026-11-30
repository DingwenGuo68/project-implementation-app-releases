// Builds src/i18n-en.json from i18n/todo.json (the extracted Chinese strings) and the translation
// files in i18n/en: numbered "index<TAB>English" lines, plus segments.tsv ("中文<TAB>English").
// Strings with {0}, {1}… become patterns; the rest are exact entries.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const todo = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'todo.json'), 'utf8'));
const dir = path.join(root, 'i18n', 'en');
const byIndex = new Map(), byText = new Map();
for (const file of fs.readdirSync(dir).sort()) {
  for (const line of fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const key = line.slice(0, tab), value = line.slice(tab + 1).replace(/\\n/g, '\n');
    if (file === 'segments.tsv' || file === 'extra.tsv') byText.set(key, value);
    else if (/^\d+$/.test(key)) byIndex.set(Number(key), value);
  }
}
const exact = {}, patterns = {};
let missing = 0;
for (const { i, text } of todo) {
  const en = byIndex.get(i);
  if (en == null) { missing++; continue; }
  const key = text.trim();
  // "(empty)": a counter word that English leaves out (e.g. 第 3 版 → revision 3).
  const value = en.trim() === '(empty)' ? '' : en.trim();
  if (/\{\d+\}/.test(key)) patterns[key] = value;
  else exact[key] = value;
}
for (const [zh, en] of byText) {
  if (/\{\d+\}/.test(zh)) { if (!(zh in patterns)) patterns[zh] = en; }
  else if (!(zh in exact)) exact[zh] = en;
}
fs.writeFileSync(path.join(root, 'src', 'i18n-en.json'), JSON.stringify({ exact, patterns }, null, 0));
console.log('exact', Object.keys(exact).length, 'patterns', Object.keys(patterns).length, 'without translation', missing);
