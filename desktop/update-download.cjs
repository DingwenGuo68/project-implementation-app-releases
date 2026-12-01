// Downloads the update installer to a file, robust against what GitHub's servers were seen doing:
//  - right after a release is published they refuse the installer for several minutes (HTTP 400
//    on every attempt for ~5 minutes): attempts are spread out, and from the second one on they
//    alternate with the API address of the same file, which goes through a different redirect;
//  - a request can hang without any answer: no answer within answerMs counts as a failed attempt;
//  - a download can stop delivering data part way (seen: stuck at 10 MB of 82 MB): no data for
//    stallMs ends that request, and the next one continues where it stopped (HTTP Range).
// Kept free of Electron so it can be tested with a local server (tests/update-download.test.mjs).
const fs = require('node:fs');

const DEFAULTS = { waits: [3, 8, 15, 30, 45, 60], answerMs: 60000, stallMs: 30000, rounds: 6 };
const pause = ms => new Promise(r => setTimeout(r, ms));
const withDeadline = (promise, ms, message) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(message)), ms); })]).finally(() => clearTimeout(timer));
};

// fetch: (url, init) => Response (Electron's net.fetch in the App). send(progress) reports
// { received, total } plus { retry, wait } while waiting for a new attempt or { resume } after a stop.
async function downloadTo({ url, apiUrl = null, file, size = 0, fetch, log = () => {}, send = () => {}, ...options }) {
  const { waits, answerMs, stallMs, rounds } = { ...DEFAULTS, ...options };
  let received = 0, total = size || 0, lastSent = 0;

  async function answer(from) {
    let last;
    for (let attempt = 1; attempt <= waits.length + 1; attempt++) {
      const viaApi = !!apiUrl && attempt % 2 === 0;
      const target = viaApi ? apiUrl : url;
      const via = viaApi ? 'api' : 'download';
      const headers = { ...(viaApi ? { Accept: 'application/octet-stream' } : {}), ...(from ? { Range: `bytes=${from}-` } : {}) };
      try {
        const response = await withDeadline(fetch(target, { redirect: 'follow', cache: 'no-store', headers }), answerMs, `${answerMs / 1000} 秒没有响应`);
        if (response.ok) { if (attempt > 1) log(`attempt ${attempt} ok via ${via}`); return response; }
        const body = await response.text().catch(() => '');
        let host = '';
        try { host = new URL(response.url || target).host; } catch { /* keep empty */ }
        log(`attempt ${attempt} via ${via}: HTTP ${response.status} from ${host} ${body.replace(/\s+/g, ' ').slice(0, 300)}`);
        last = Error(`下载失败（HTTP ${response.status}）`);
        if (response.status === 404 && !apiUrl) break; // no such file: repeating will not help
      } catch (error) {
        log(`attempt ${attempt} via ${via}: ${error.message}`);
        last = Error(`下载失败（${error.message}）`);
      }
      const wait = waits[attempt - 1];
      if (wait === undefined) break;
      send({ received, total, retry: attempt + 1, wait });
      await pause(wait * 1000);
    }
    throw Error(`${last.message}：GitHub 下载服务器暂时不可用，请过几分钟再点「重试」`);
  }

  const fd = fs.openSync(file, 'w');
  try {
    for (let round = 1; ; round++) {
      const response = await answer(received);
      if (received && response.status !== 206) { received = 0; fs.ftruncateSync(fd, 0); } // range not honoured: start over
      if (!total) total = Number(response.headers.get('content-length')) || 0;
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { done, value } = await withDeadline(reader.read(), stallMs, `${stallMs / 1000} 秒没有收到数据`);
          if (done) break;
          const chunk = Buffer.from(value);
          fs.writeSync(fd, chunk, 0, chunk.length, received);
          received += chunk.length;
          const now = Date.now();
          if (now - lastSent > 200) { lastSent = now; send({ received, total }); }
        }
        break;
      } catch (error) {
        reader.cancel().catch(() => {});
        log(`round ${round} stopped at ${received} of ${total}: ${error.message}`);
        if (round >= rounds) throw Error('下载多次中断，请稍后点「重试」');
        send({ received, total, resume: round + 1 });
      }
    }
  } finally { fs.closeSync(fd); }
  if ((size && received !== size) || (total && received !== total)) { fs.rmSync(file, { force: true }); throw Error('下载不完整，请重试'); }
  send({ received, total: received });
  return { file, size: received };
}

module.exports = { downloadTo };
