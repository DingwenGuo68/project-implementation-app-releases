import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { downloadTo } = createRequire(import.meta.url)('../desktop/update-download.cjs');

const body = Buffer.alloc(300000, 7);
body.write('installer', 0);
// A local stand-in for GitHub: `plan` says what each request gets.
async function server(plan) {
  const hits = [];
  const srv = http.createServer((req, res) => {
    const n = hits.push({ url: req.url, range: req.headers.range || '' });
    const step = plan(n, req);
    if (step === 400) { res.writeHead(400, { 'content-type': 'text/html' }); res.end('<h2>Bad Request</h2>'); return; }
    const from = Number((req.headers.range || '').match(/bytes=(\d+)-/)?.[1] || 0);
    const part = body.subarray(from);
    res.writeHead(from ? 206 : 200, { 'content-length': part.length, 'content-type': 'application/octet-stream' });
    if (step === 'stall') { res.write(part.subarray(0, 100000)); return; } // sends a third, then nothing
    res.end(part);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, hits, close: () => { srv.closeAllConnections(); srv.close(); } };
}
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-dl-')), 'setup.exe');
const fast = { waits: [0.01, 0.01, 0.01, 0.01], answerMs: 2000, stallMs: 300 };

test('refused attempts are retried, alternating with the API address', async () => {
  const s = await server(n => (n <= 3 ? 400 : 'ok'));
  const file = tmp(), log = [];
  const out = await downloadTo({ url: s.url + '/download/setup.exe', apiUrl: s.url + '/api/assets/1', file, size: body.length, fetch, log: l => log.push(l), ...fast });
  assert.equal(out.size, body.length);
  assert.deepEqual(fs.readFileSync(file), body);
  assert.deepEqual(s.hits.map(h => h.url.split('/')[1]), ['download', 'api', 'download', 'api']);
  assert.equal(log.filter(l => /HTTP 400/.test(l)).length, 3);
  s.close();
});

test('a download that stops delivering data continues where it stopped', async () => {
  const s = await server(n => (n === 1 ? 'stall' : 'ok'));
  const file = tmp(), progress = [];
  const out = await downloadTo({ url: s.url + '/download/setup.exe', file, size: body.length, fetch, send: p => progress.push(p), ...fast });
  assert.equal(out.size, body.length);
  assert.deepEqual(fs.readFileSync(file), body);
  assert.equal(s.hits[1].range, 'bytes=100000-');
  assert.ok(progress.some(p => p.resume === 2));
  s.close();
});

test('gives up with a clear message when every attempt is refused', async () => {
  const s = await server(() => 400);
  await assert.rejects(() => downloadTo({ url: s.url + '/download/setup.exe', file: tmp(), size: body.length, fetch, ...fast }), /GitHub 下载服务器暂时不可用/);
  s.close();
});
