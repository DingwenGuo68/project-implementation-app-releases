// Sets the App version everywhere it is recorded: node scripts/set-version.mjs 0.4.70
// (package.json and its lock file, desktop/package.json and its lock file, APP_VERSION).
// Release tags on GitHub are v<version>.
import fs from 'node:fs';
const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version || '')) { console.error('usage: node scripts/set-version.mjs 0.4.70'); process.exit(1); }
const root = new URL('..', import.meta.url);
const edit = (file, pattern) => {
  const p = new URL(file, root);
  const text = fs.readFileSync(p, 'utf8');
  if (!pattern.test(text)) throw Error('no version found in ' + file);
  fs.writeFileSync(p, text.replace(pattern, `$1${version}$2`));
};
for (const file of ['package.json', 'desktop/package.json']) edit(file, /("version":\s*")[^"]+(")/);
// Lock files carry the version at the top and under packages[""]; dependency versions stay.
for (const file of ['package-lock.json', 'desktop/package-lock.json']) {
  const p = new URL(file, root);
  if (!fs.existsSync(p)) continue;
  const lock = JSON.parse(fs.readFileSync(p, 'utf8'));
  lock.version = version;
  if (lock.packages?.['']) lock.packages[''].version = version;
  fs.writeFileSync(p, JSON.stringify(lock, null, 2) + '\n');
}
edit('src/cloud-workbook.mjs', /(export const APP_VERSION = ')[^']+(')/);
console.log('version', version, '→ package.json, desktop/package.json, lock files, src/cloud-workbook.mjs');
