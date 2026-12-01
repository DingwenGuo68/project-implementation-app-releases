import test from 'node:test';
import assert from 'node:assert/strict';
import { checkForUpdate, compareVersions, releaseInfo } from '../src/update-check.mjs';

const release = (tag, extra = {}) => ({
  tag_name: tag, name: tag, body: '- 修复', published_at: '2026-11-28T08:00:00Z', html_url: `https://github.com/x/y/releases/tag/${tag}`,
  assets: [{ name: `项目实施App-Setup-${tag.slice(1)}.exe`, browser_download_url: 'https://github.com/x/y/releases/download/a.exe', size: 82e6 }], ...extra,
});
const fetcher = (body, status = 200) => async () => ({ status, ok: status < 300, json: async () => body });

test('versions compare numerically', () => {
  assert.ok(compareVersions('0.4.70', '0.4.69') > 0);
  assert.ok(compareVersions('v0.5.0', '0.4.99') > 0);
  assert.equal(compareVersions('0.4.69', 'v0.4.69'), 0);
  assert.ok(compareVersions('0.4.9', '0.4.10') < 0);
});

test('a newer release is reported with its installer; the same or older version is not', async () => {
  const newer = await checkForUpdate({ force: true, current: '0.4.69', fetcher: fetcher(release('v0.4.70')) });
  assert.equal(newer.version, '0.4.70');
  assert.match(newer.installer.name, /\.exe$/);
  assert.equal(await checkForUpdate({ force: true, current: '0.4.70', fetcher: fetcher(release('v0.4.70')) }), null);
  assert.equal(await checkForUpdate({ force: true, current: '0.4.71', fetcher: fetcher(release('v0.4.70')) }), null);
});

test('no release yet, drafts, network errors and rate limits stay silent', async () => {
  assert.equal(await checkForUpdate({ force: true, fetcher: fetcher({}, 404) }), null);
  assert.equal(await checkForUpdate({ force: true, fetcher: fetcher({}, 403) }), null);
  assert.equal(await checkForUpdate({ force: true, fetcher: async () => { throw Error('offline'); } }), null);
  assert.equal(releaseInfo(release('v9.0.0', { draft: true })), null);
});

test('release notes are shown as plain text', async () => {
  const { notesPreview } = await import('../src/update-check.mjs');
  assert.equal(notesPreview('## 项目实施App 0.4.72\r\n\r\n**安装：** 双击 `a.exe`\n- 修复'), '项目实施App 0.4.72\n安装： 双击 a.exe\n- 修复');
});

test('a check at startup asks GitHub even right after an earlier check, sending the ETag', async () => {
  const store = new Map();
  globalThis.window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) } };
  try {
    const seen = [];
    const respond = (status, body, etag) => async (url, { headers }) => {
      seen.push(headers['If-None-Match'] || null);
      return { status, ok: status < 300, headers: { get: () => etag }, json: async () => body };
    };
    // First check: 0.4.73 is the latest, nothing newer.
    assert.equal(await checkForUpdate({ startup: true, current: '0.4.73', fetcher: respond(200, release('v0.4.73'), 'E1') }), null);
    // Minutes later 0.4.74 is published; the next start sees it at once.
    const found = await checkForUpdate({ startup: true, current: '0.4.73', fetcher: respond(200, release('v0.4.74'), 'E2') });
    assert.equal(found.version, '0.4.74');
    // Unchanged: GitHub answers 304 and the stored answer is reused.
    const again = await checkForUpdate({ startup: true, current: '0.4.73', fetcher: respond(304, null, 'E2') });
    assert.equal(again.version, '0.4.74');
    assert.deepEqual(seen, [null, 'E1', 'E2']);
  } finally { delete globalThis.window; }
});

test('a release published less than 10 minutes ago is offered only once it is 10 minutes old', async () => {
  const at = Date.parse('2026-12-01T13:49:18Z');
  const fresh = release('v0.4.81', { published_at: '2026-12-01T13:49:18Z' });
  assert.equal(await checkForUpdate({ force: true, current: '0.4.80', fetcher: fetcher(fresh), now: at + 3 * 60000 }), null);
  assert.equal((await checkForUpdate({ force: true, current: '0.4.80', fetcher: fetcher(fresh), now: at + 11 * 60000 })).version, '0.4.81');
});
