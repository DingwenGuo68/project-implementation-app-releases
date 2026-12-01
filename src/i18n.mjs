// Interface language. The App is written in Chinese; in English mode the rendered interface is
// translated through a table (src/i18n-en.json): exact strings, plus patterns for strings with
// variable parts ({0}, {1}… stand for numbers, names or dates). Stored data, the cloud workbook and
// exports are not translated, so Chinese and English users share the same project files.
// Text the table does not know (a user's own task names, notes…) is shown as written.
import EN from './i18n-en.json' with { type: 'json' };

const LANG_KEY = 'pi-lang';
const HAN = /[㐀-鿿]/;

export function currentLanguage() {
  try { return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'zh'; } catch { return 'zh'; }
}
export function setLanguage(lang) {
  try { localStorage.setItem(LANG_KEY, lang === 'en' ? 'en' : 'zh'); } catch { /* private mode */ }
  location.reload();
}

// ---------- lookup ----------
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function createTranslator(table) {
  const exact = new Map(Object.entries(table.exact || {}));
  // Longer patterns first so the most specific one wins.
  const patterns = Object.entries(table.patterns || {})
    .sort((a, b) => b[0].length - a[0].length)
    .map(([zh, en]) => {
      const slots = [];
      const source = zh.split(/(\{\d+\})/).map(part => {
        const m = part.match(/^\{(\d+)\}$/);
        if (m) { slots.push(Number(m[1])); return '([\\s\\S]*?)'; }
        return escape(part);
      }).join('');
      return { re: new RegExp('^' + source + '$'), slots, en };
    });
  const cache = new Map();
  // Text the App builds at run time from several parts (name · status, "label：value", lists,
  // "8.6.1 name"): translate the parts that are known and keep the rest (user data) as written.
  const part = text => (HAN.test(text) ? translate(text) ?? text : text);
  const composite = body => {
    let m = body.match(/^([A-Za-z]{0,3}\d+(?:\.\d+)*|[A-Z][A-Za-z0-9-]*)\s+(.*[㐀-鿿].*)$/);
    if (m) { const rest = translate(m[2]); if (rest != null) return m[1] + ' ' + rest.trim(); }
    m = body.match(/^([^：:；]*[㐀-鿿][^：:；]*)[：:]\s*(.+)$/);
    if (m) { const label = translate(m[1].trim()); if (label != null) return label + ': ' + part(m[2]).trim(); }
    for (const [sep, join] of [[' · ', ' · '], ['；', '; '], ['，', ', '], ['、', ', ']]) {
      if (!body.includes(sep)) continue;
      const pieces = body.split(sep);
      const out = pieces.map(p => part(p));
      if (out.some((p, i) => p !== pieces[i])) return out.join(join);
    }
    return null;
  };
  const core = text => {
    if (exact.has(text)) return exact.get(text);
    let found = null;
    for (const p of patterns) {
      const m = text.match(p.re);
      if (!m) continue;
      // A variable part spanning " · " or "；" means the text was built from several pieces;
      // let the piece-by-piece rules handle it instead of one short pattern swallowing it all.
      if (m.slice(1).some(v => / · |；/.test(v)) && !/ · |；/.test(p.en)) continue;
      // A pattern whose variable part is empty is a fallback: a fuller pattern may follow.
      if (m.slice(1).some(v => v === '')) { found ||= [p, m]; continue; }
      found = [p, m];
      break;
    }
    if (found) {
      const [p, m] = found;
      const values = [];
      p.slots.forEach((slot, i) => { values[slot] = m[i + 1]; });
      // Variable parts may themselves be known strings (a status, a module name…).
      return p.en.replace(/\{(\d+)\}/g, (_, k) => { const v = values[Number(k)] ?? ''; return HAN.test(v) ? (translate(v) ?? v) : v; });
    }
    return null;
  };
  // Keeps the surrounding whitespace; null when nothing is known.
  function translate(text) {
    if (!text || !HAN.test(text)) return null;
    if (cache.has(text)) return cache.get(text);
    const lead = text.match(/^\s*/)[0], trail = text.match(/\s*$/)[0];
    const body = text.slice(lead.length, text.length - trail.length);
    let result = core(body);
    // Paths such as "大类 / 分项 / 动作": translate each known segment.
    if (result == null && body.includes(' / ')) {
      const parts = body.split(' / ').map(part => (HAN.test(part) ? core(part.trim()) : part));
      if (parts.every(part => part != null)) result = parts.join(' / ');
    }
    // Labels often end with a colon or a counter in brackets: translate the label part.
    if (result == null) {
      const m = body.match(/^(.*?)([:：]\s*|（[^（）]*）|\([^()]*\))$/);
      if (m && m[1] && exact.has(m[1])) result = exact.get(m[1]) + (/[:：]/.test(m[2]) ? ': ' : ' ' + (translate(m[2]) ?? m[2]));
    }
    if (result == null) result = composite(body);
    const out = result == null ? null : lead + result + trail;
    if (cache.size > 20000) cache.clear();
    cache.set(text, out);
    return out;
  }
  return translate;
}

export const translateText = createTranslator(EN);
export const tr = text => (currentLanguage() === 'en' ? translateText(text) ?? text : text);

// ---------- live interface ----------
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
const SKIP = 'script,style,textarea,[contenteditable="true"],[data-no-i18n]';

export function startInterfaceTranslation(root = document.body) {
  if (currentLanguage() !== 'en') return () => {};
  document.documentElement.lang = 'en';
  const skip = node => !!(node.parentElement && node.parentElement.closest(SKIP));
  const text = node => {
    if (skip(node)) return;
    const value = node.nodeValue;
    const out = translateText(value);
    if (out != null && out !== value) node.nodeValue = out;
  };
  const attrs = el => {
    if (el.closest(SKIP)) return;
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      const out = v && translateText(v);
      if (out != null && out !== v) el.setAttribute(a, out);
    }
    if (el.tagName === 'INPUT' && /^(button|submit|reset)$/i.test(el.type)) {
      const out = translateText(el.value);
      if (out != null) el.value = out;
    }
  };
  const walk = node => {
    if (node.nodeType === 3) { text(node); return; }
    if (node.nodeType !== 1) return;
    attrs(node);
    const it = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = it.nextNode(); n; n = it.nextNode()) (n.nodeType === 3 ? text(n) : attrs(n));
  };
  walk(root);
  const observer = new MutationObserver(records => {
    for (const r of records) {
      if (r.type === 'characterData') text(r.target);
      else if (r.type === 'attributes') attrs(r.target);
      else r.addedNodes.forEach(walk);
    }
  });
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  const title = () => { const out = translateText(document.title); if (out) document.title = out; };
  title();
  new MutationObserver(title).observe(document.querySelector('title') || document.head, { childList: true, characterData: true, subtree: true });
  // Native dialogs.
  for (const name of ['alert', 'confirm', 'prompt']) {
    const original = window[name].bind(window);
    window[name] = (message, ...rest) => original(translateText(String(message ?? '')) ?? message, ...rest);
  }
  return () => observer.disconnect();
}
