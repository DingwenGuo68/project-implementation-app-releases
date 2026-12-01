// New-version check against the public release repository on GitHub. Releases are tagged
// v<version> (e.g. v0.4.70) and carry the installer. The App checks at start, every 5 minutes and when its window comes to the front;
// a result is reused for CACHE_MINUTES so reloads do not use up GitHub's anonymous limit
// (60 requests per hour per address). A failed check (offline, blocked) stays silent.
import { APP_VERSION } from './cloud-workbook.mjs';

export const RELEASE_REPO = 'DingwenGuo68/project-implementation-app-releases';
export const RELEASES_PAGE = `https://github.com/${RELEASE_REPO}/releases`;
const LATEST_API = `https://api.github.com/repos/${RELEASE_REPO}/releases/latest`;
const CACHE_MINUTES = 20;
// A release published without its installer yet is looked at again soon.
const NO_INSTALLER_MINUTES = 3;
const FRESH_MINUTES = 10;
const CACHE_KEY = 'pi-update-check';
const SKIP_KEY = 'pi-update-skip';

const parts = v => String(v || '').trim().replace(/^v/i, '').split(/[.-]/).map(n => (/^\d+$/.test(n) ? Number(n) : 0));
// > 0 when a is newer than b.
export function compareVersions(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}

// GitHub release → what the App shows.
export function releaseInfo(release) {
  if (!release || release.draft || release.prerelease || !release.tag_name) return null;
  const installer = (release.assets || []).find(a => /\.exe$/i.test(a.name));
  return {
    version: String(release.tag_name).replace(/^v/i, ''),
    name: release.name || release.tag_name,
    notes: String(release.body || '').trim(),
    published: String(release.published_at || '').slice(0, 10),
    publishedAt: release.published_at || '',
    page: release.html_url || RELEASES_PAGE,
    // `api`: the same file through the API, a second way to download it.
    installer: installer ? { name: installer.name, url: installer.browser_download_url, api: installer.url || null, size: installer.size } : null,
  };
}

const storage = () => { try { return window.localStorage; } catch { return null; } };
const readJson = key => { try { return JSON.parse(storage()?.getItem(key) || 'null'); } catch { return null; } };
const writeJson = (key, value) => { try { storage()?.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } };

// Returns the latest release when it is newer than this App (and not skipped), else null.
// `startup`: ask GitHub every time the App opens. The request carries the last ETag, and GitHub
// answers "not modified" (304) without counting it against the hourly limit, so a release
// published a minute ago is still found on the next start.
export async function checkForUpdate({ force = false, startup = false, current = APP_VERSION, fetcher = globalThis.fetch, now = Date.now() } = {}) {
  let cached = readJson(CACHE_KEY);
  const maxAge = (cached?.release && !cached.release.installer ? NO_INSTALLER_MINUTES : CACHE_MINUTES) * 60000;
  if (force || startup || !cached || now - cached.at > maxAge) {
    try {
      const headers = { Accept: 'application/vnd.github+json' };
      if (cached?.etag && !force) headers['If-None-Match'] = cached.etag;
      const res = await fetcher(LATEST_API, { headers });
      if (res.status === 304 && cached) cached = { ...cached, at: now };
      else if (res.status === 404) cached = { at: now, release: null }; // no release published yet
      else if (!res.ok) { if (!cached) return null; } // offline / limited: keep the last answer
      else cached = { at: now, etag: res.headers?.get?.('ETag') || null, release: releaseInfo(await res.json()) };
      writeJson(CACHE_KEY, cached);
    } catch { if (!cached) return null; }
  }
  const release = cached.release;
  if (!release || compareVersions(release.version, current) <= 0) return null;
  // GitHub refuses to hand out a just-published installer for several minutes (measured: about
  // 5 minutes of HTTP 400), so a release is offered once it is FRESH_MINUTES old.
  const age = now - Date.parse(release.publishedAt || '');
  if (release.installer && age >= 0 && age < FRESH_MINUTES * 60000) return null;
  if (!force && readJson(SKIP_KEY) === release.version) return null;
  return release;
}

export const skipVersion = version => writeJson(SKIP_KEY, version);

// Plain-text release notes: markdown marks removed, first lines only.
export function notesPreview(notes, lines = 6) {
  return String(notes || '').split(/\r?\n/)
    .map(line => line.replace(/^#+\s*/, '').replace(/\*\*|__|`/g, '').trim())
    .filter(Boolean).slice(0, lines).join('\n');
}
