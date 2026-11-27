/* =====================================================================
   core.js: DOM builders, formatting, ecosystem mapping and small shared services.
   Nothing here fetches data or keeps page data in globals: every function takes its
   data as arguments. Build DOM only with these builders (textContent / createElement);
   labels, Markdown and model output are untrusted and never go through innerHTML.

   Exports (one line each)
   -- DOM --------------------------------------------------------------
   $(sel, root?)                    querySelector shorthand.
   $$(sel, root?)                   querySelectorAll as an array.
   el(tag, attrs?, ...kids)         HTML element. attrs: class, text, style (string or object), dataset (object),
                                    on<event> (functions only), value, true = empty attribute, null/false = skipped,
                                    aria-* booleans = "true"/"false". attrs may be omitted (el('b', 'text')).
                                    kids: Node | string | number | nested arrays (null/false skipped). Never parses HTML;
                                    javascript:/vbscript:/data: URLs are dropped from href/src.
   sv(tag, attrs?, parent?)         SVG element ('font-size'/'font-weight' go to style, numbers get px); appended to parent.
   put(node, ...kids)               Replace node's children (same kid rules as el).
   icon(name, cls?)                 <svg aria-hidden><use href="#i-name"/></svg> from the inline sprite in index.html.
   pathNode(path)                   <span> of a repository-relative path that may break after each "/" (<wbr>).
   breakable(text, chars?, cls?)    <span> whose text may break after each of chars (default "/_.") via <wbr>.
   uid(prefix?)                     Unique id for one document ('ch-12'): aria-labelledby targets, SVG <defs>.
   cssq(value)                      CSS.escape for attribute selectors.
   hashWith(base, params)           '#/x?a=1&run=a/b' from an object (null, '' skipped); "/" and ":" stay readable.
   scrollIntoBox(box, item)         Scroll item into view inside its own scroll container only (never the page).
   isTypingTarget(event)            True when a key event comes from a text input, select, textarea or editable element.
   ownsArrowKeys(event)             True when the focused element uses the arrow keys itself: text fields, selects, a
                                    segmented control, a listbox, the file map, a radio group, slider, tab list, grid or
                                    menu, or a code block or table frame that scrolls sideways. Global ←/→ shortcuts
                                    skip these.
   overlayOpen()                    True while the command palette (a modal overlay) is open: ignore view shortcuts then.
   MOD_KEY                          '⌘' on Apple platforms, 'Ctrl' elsewhere (for key hints such as MOD_KEY + 'K').
   -- Numbers and text ---------------------------------------------------
   Every number on the pages goes through fixed(), so values round as Python's format() rounds them (and as the
   paper's tables print them). Text helpers return '—' for null, NaN and other non-numbers.
   MINUS                            U+2212, the true minus sign used in every signed number.
   clamp(v, lo, hi)                 Clamp a number.
   scale(d0, d1, r0, r1)            Linear scale: returns v => r.
   sum(objOrArray)                  Sum of the values of an object or array (non-numbers count 0).
   num(value)                       Number from a number or numeric string; null for '', null, NaN.
   fixed(x, d?)                     Exactly Python's format(x, '.<d>f') (d default 1, ASCII '-'): exact binary ties go
                                    to the even digit (1.25 -> '1.2', 0.25 -> '0.2', 0.75 -> '0.8'), unlike toFixed().
   dec(x, d?)                       Display form of fixed(): true minus sign; a value that rounds to zero has no sign.
   signed(x, d?)                    '+1.2', '−0.5', '0.0' (a value that rounds to zero has no sign).
   pp(fraction, d?)                 VIB fraction to pp text: '+18.8', '−4.5', '0.0' (no unit), i.e. signed(f * 100, d).
   ppv(value, d?)                   Same for a value already in pp.
   ppUnit(fraction, d?)             '+18.8 pp'.
   pct(x, d?)                       '47%' from a fraction (d default 0), i.e. dec(x * 100, d) + '%'.
   pctv(value, d?)                  '75.6%' for a value already in percent (d default 1).
   range(lo, hi, opts?)             Two numbers as a range: '87.1 to 93.1'. opts: { d (1), sign (signed values), scale
                                    (multiply first, e.g. 100 for fractions), bracket ('[lo, hi]'), unit (appended) }.
   ci(lo, hi)                       '+16.0 to +21.6' from fractions.
   ciBracket(lo, hi)                '[+16.0, +21.6]' from fractions (table cells).
   sigOf(v)                         'pos' | 'neg' | 'ns' for {lo, hi} or [lo, hi]: ns when the CI includes 0.
   fmtInt(n)                        '15,600'.
   plural(n, one, many?)            '1 generation', '60 generations' (count with its noun).
   fmtBytes(n)                      '980 B', '1.4 KB', '2.1 MB'.
   capFirst(text)                   Upper-case the first letter.
   numWord(n, cap?)                 'six' for 0-20 (computed copy such as "six of ten"); digits above; cap: 'Six'.
   andList(items)                   'A, B and C'.
   lineCount(text)                  Number of lines (0 for empty text; a trailing newline does not count).
   trueMinus(text)                  A hyphen used as a minus sign before a digit becomes U+2212 (values unchanged).
   scrubPaths(text)                 { text, n }: absolute local paths cut back to the repository's top-level folder
                                    ("/Users/…/repo/outputs/x" -> "outputs/x"), so no page ever shows one.
   -- Ecosystems -------------------------------------------------------
   ECOS                             Fixed order: google, aws, microsoft_openai, alibaba, ibm, independent, unknown.
   PROVIDER_ECOS                    The five provider ecosystems (ECOS minus independent and unknown).
   ECO                              { category: { label, cls } } for the seven categories.
   normEco(key)                     Any detector/provider key to its category: the five map to themselves (azure/openai
                                    to microsoft_openai); '', none, unknown, UNDETECTED to unknown; anthropic, confluent,
                                    independent and every other key to independent.
   ecoCls(key)                      CSS suffix of the category for .bg- .f- .k- .s- .t- .on- hooks
                                    (google aws msft alibaba ibm indep unknown).
   ecoLabel(key)                    Category label for colour keys and legends ('Independent' for anthropic).
   ecoName(key)                     Text name that keeps the real provider ('Anthropic', 'Confluent', 'Azure', 'Google').
   foldCounts(raw)                  { rawKey: n } to { category: n } in ECOS order (zero counts dropped).
   share(counts, eco)               Share of eco in a counts object (0 when empty).
   -- Study data (GET /api/study) --------------------------------------
   deriveStudy(raw)                 Memoised derived view of /api/study (see the comment above the function).
   modelName(id, study?)            Display name with the three short forms below; the id when unknown.
   SHORT_NAMES                      The three short display names (Granite 4.0 H-Tiny, Granite 4.0 H-Small, Grok 4.1 Fast).
   -- Tooltip and highlighting -----------------------------------------
   tipShow(x, y, nodes, anchor?)    Show the shared tooltip (#tip) near a point; repositions to stay on screen. With
                                    anchor (the hovered row's DOMRect) on screens up to 760 px wide, the tooltip sits
                                    above that row (below it when there is no room), so it never covers the next rows.
   tipHide()                        Hide it.
   bindTip(node, build)             Tooltip on hover and keyboard focus (tap on touch); build() returns its nodes. The
                                    node's own box is the anchor, so narrow screens get the above-the-row placement.
   th(eco, text)                    Tooltip header: 10.5 uppercase with a 12 x 3 ink key ("GOOGLE · DIRECT").
   tv(text)                         Tooltip value line (17/700).
   tl(...kids)                      Tooltip label line (muted; <b> kids stand out).
   tsep()                           Tooltip separator.
   trow(eco, label, value)          Tooltip composition row: key, label, value.
   setHL(root, id)                  Linked highlighting: every [data-model] in root except id dims to 25%.
   bindHL(node, id, root)           Highlight id on hover/focus of node (root: node or () => node).
   -- Controls --------------------------------------------------------
   segmented(opts)                  Build a segmented control: { label, options: [[value, text, count?]] | [{value, label,
                                    count, icon}], value, onChange(value), full?, cls?, id? }; aria-pressed buttons.
   initSeg(seg, onChange)           Wire an existing .seg (adds the sliding pill; re-places it when it becomes visible).
   setSeg(seg, value)               Press a value programmatically (no onChange).
   legendItem(kind, text, eco?)     One legend entry. kind: swatch | dot | disc | ring | whisk | tick | ol | ol-dash |
                                    line | line-dash | miss.
   ecoLegend(host?, keys?, extra?)  Ecosystem swatch legend (all seven by default) into host, or a new .legend.
   dataTable(head, rows, numCols?, opts?)   table.data in a .tbl-wrap. rows: arrays of strings/Nodes (row._cls adds a
                                    class); numCols: right-aligned column indices; opts: { cls, pathCol, caption,
                                    region (false: no scrollRegion) }.
   scrollRegion(wrap)               While wrap (a .tbl-wrap) is wider than its box it is a keyboard-focusable region
                                    (tabindex 0, role region, named by the table's caption or its first headers) with
                                    the note "Scroll the table sideways for more columns." after it; both go again
                                    when it fits. Re-checked on every size change, so a table that starts hidden is
                                    handled when shown. Attributes the caller set itself are never touched. dataTable
                                    and renderMd call it; returns wrap.
   arrowScroll(event)               keydown listener for a focusable sideways scroller (scrollRegion and code blocks
                                    use it): ←/→ move it 40 px where the engine does not do so natively.
   -- Services --------------------------------------------------------
   toast(text, iconName?)           Bottom-centre status toast for 2.6 s (icon defaults to check); a new one replaces it.
   store                            localStorage in try/catch: get(k), set(k, v), del(k), getJSON(k, fallback), setJSON(k, v).
   copyText(text, message?)         Copy to the clipboard with toast feedback; resolves true/false.
   debounce(fn, ms)                 Trailing debounce.
   onResize(node, cb, ms?)          cb(width) when node's width changes while visible (first show immediate, then
                                    debounced, default 150 ms); returns a disconnect function.
   theme                            get() -> 'light'|'dark' shown now; stored() -> 'light'|'dark'|null; set('light'|
                                    'dark'|'system'); toggle(); onChange(cb) -> unsubscribe (cb(theme) on every change).
   -- Markdown -------------------------------------------------------
   renderMd(md, opts?)              Safe Markdown to a div.md: ##-#### headings (# skipped unless opts.h1), paragraphs,
                                    - / 1. lists, > quotes, ``` code, tables (numeric columns right-aligned, bold Pooled
                                    rows, VIB fraction columns shown in pp with a note), inline bold/italic/code/links.
                                    opts: { h1, fracBullets }.
   inlineMd(text)                   Inline Markdown (bold, italic, code, http(s) links) as a DocumentFragment.
   ===================================================================== */

/* ---------------------------------------------------------------- DOM */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const SVGNS = 'http://www.w3.org/2000/svg';
const UNSAFE_URL = /^\s*(javascript|vbscript|data):/i;
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href']);

function appendKids(node, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false || k === true) continue;
    node.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

/* attrs may be omitted: el('b', 'text') and el('p', node) treat the second argument as a kid. */
const isKid = a => a instanceof Node || Array.isArray(a) || typeof a === 'string' || typeof a === 'number';
/* aria-* booleans become "true" / "false" (false is kept: aria-pressed="false" still marks a toggle). */
const ariaBool = (k, v) => (k.startsWith('aria-') && typeof v === 'boolean' ? String(v) : null);

export function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (isKid(attrs)) { kids.unshift(attrs); attrs = null; }
  let deferredValue;
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      const ab = ariaBool(k, v);
      if (ab) { e.setAttribute(k, ab); continue; }
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = String(v);
      else if (k === 'style') { if (typeof v === 'string') e.setAttribute('style', v); else Object.assign(e.style, v); }
      else if (k === 'dataset') Object.assign(e.dataset, v);
      else if (k.startsWith('on')) { if (typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v); }
      else if (k === 'value' && (tag === 'textarea' || tag === 'select')) deferredValue = v;
      else if (URL_ATTRS.has(k) && UNSAFE_URL.test(String(v))) continue;
      else e.setAttribute(k, v === true ? '' : String(v));
    }
  }
  appendKids(e, kids);
  if (deferredValue !== undefined) e.value = String(deferredValue);
  return e;
}

export function sv(tag, attrs, parent) {
  const e = document.createElementNS(SVGNS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      const ab = ariaBool(k, v);
      if (ab) { e.setAttribute(k, ab); continue; }
      if (v == null || v === false) continue;
      if (k === 'text') e.textContent = String(v);
      else if (k === 'font-size') e.style.fontSize = typeof v === 'number' ? v + 'px' : v;
      else if (k === 'font-weight') e.style.fontWeight = String(v);
      else if (k === 'style') e.setAttribute('style', (e.getAttribute('style') || '') + v);
      else if (k === 'class') e.setAttribute('class', v);
      else if (k.startsWith('on')) { if (typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v); }
      else if (URL_ATTRS.has(k) && UNSAFE_URL.test(String(v))) continue;
      else e.setAttribute(k, v === true ? '' : String(v));
    }
  }
  if (parent) parent.appendChild(e);
  return e;
}

export function put(node, ...kids) {
  node.replaceChildren();
  appendKids(node, kids);
  return node;
}

export function icon(id, cls) {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  if (cls) s.setAttribute('class', cls);
  const u = document.createElementNS(SVGNS, 'use');
  u.setAttribute('href', '#i-' + id);
  s.appendChild(u);
  return s;
}

export function pathNode(p) {
  const span = document.createElement('span');
  const parts = String(p == null ? '' : p).split('/');
  parts.forEach((part, i) => {
    span.append(part + (i < parts.length - 1 ? '/' : ''));
    if (i < parts.length - 1) span.append(document.createElement('wbr'));
  });
  return span;
}

export function breakable(text, chars = '/_.', cls) {
  const span = document.createElement('span');
  if (cls) span.className = cls;
  let buf = '';
  for (const ch of String(text == null ? '' : text)) {
    buf += ch;
    if (chars.includes(ch)) { span.append(buf, document.createElement('wbr')); buf = ''; }
  }
  if (buf) span.append(buf);
  return span;
}
let uidSeq = 0;
export const uid = p => `${p || 'u'}-${++uidSeq}`;
export const cssq = v => (window.CSS && CSS.escape ? CSS.escape(String(v)) : String(v).replace(/["\\]/g, '\\$&'));
export function hashWith(base, params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) if (v != null && v !== '' && v !== false) q.set(k, String(v));
  const s = q.toString().replace(/%2F/gi, '/').replace(/%3A/gi, ':');
  return s ? `${base}?${s}` : base;
}

export function scrollIntoBox(box, item) {
  if (!box || !item) return;
  const b = box.getBoundingClientRect(), r = item.getBoundingClientRect();
  if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += (r.top - b.top) - (b.height - r.height) / 2;
}

const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'reset', 'submit']);
export function isTypingTarget(e) {
  const t = e && e.target;
  if (!t || !t.tagName) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag === 'input') return !NON_TEXT_INPUTS.has(String(t.type || 'text').toLowerCase());
  return false;
}

/* Elements that use the arrow keys themselves; a global ←/→ shortcut must leave these alone. */
const ARROW_OWNERS = '[role="listbox"], [role="radiogroup"], [role="slider"], [role="tablist"], [role="grid"], [role="menu"], .seg, .fmap';
export function ownsArrowKeys(e) {
  const t = e && e.target;
  if (!t || !t.tagName) return false;
  if (isTypingTarget(e)) return true;
  if (!t.closest) return false;
  if (t.closest(ARROW_OWNERS)) return true;
  // Code blocks and table frames scroll sideways with ←/→ while they are wider than their box.
  const box = t.closest('pre.code, .tbl-wrap');
  return !!box && box.scrollWidth > box.clientWidth + 1;
}

export const overlayOpen = () => document.documentElement.hasAttribute('data-overlay');

const IS_APPLE = (() => {
  try {
    const p = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent || '';
    return /mac|iphone|ipad|ipod/i.test(p);
  } catch (e) { return false; }
})();
export const MOD_KEY = IS_APPLE ? '⌘' : 'Ctrl';

/* ------------------------------------------------------ numbers, text */
export const MINUS = '\u2212';
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const scale = (d0, d1, r0, r1) => v => r0 + (v - d0) / (d1 - d0) * (r1 - r0);
export function sum(o) {
  if (!o) return 0;
  return (Array.isArray(o) ? o : Object.values(o)).reduce((a, b) => a + (typeof b === 'number' && isFinite(b) ? b : 0), 0);
}
export function num(v) {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(MINUS, '-'));
  return isFinite(n) ? n : null;
}
const isNum = v => typeof v === 'number' && isFinite(v);
/* Python's format(x, '.<d>f') rounds the exact binary value of x, and an exact tie to the even digit.
   toFixed() rounds the exact value too, but resolves a tie upwards. x is an exact tie at d decimals
   precisely when x * 2^(d + 1) is an odd integer (scaling by a power of two is exact), and then the
   toFixed() digit is the odd one of the two candidates whenever it differs from Python's: step it down
   (an odd last digit never borrows). Valid for |x| < 1e21, where toFixed() still prints every digit. */
export function fixed(x, d = 1) {
  if (!isNum(x)) return '—';
  const n = clamp(Math.trunc(d) || 0, 0, 20);
  const a = Math.abs(x);
  let s = a.toFixed(n);
  const t = a * 2 ** (n + 1);
  if (Number.isInteger(t) && t % 2 === 1) {
    const last = s.charCodeAt(s.length - 1) - 48;
    if (last % 2) s = s.slice(0, -1) + String(last - 1);
  }
  return (x < 0 || Object.is(x, -0) ? '-' : '') + s;
}
const isZeroText = s => !/[1-9]/.test(s);
export function dec(x, d = 1) {
  if (!isNum(x)) return '—';
  const s = fixed(Math.abs(x), d);
  return x < 0 && !isZeroText(s) ? MINUS + s : s;
}
export function signed(x, d = 1) {
  if (!isNum(x)) return '—';
  const s = fixed(Math.abs(x), d);
  return isZeroText(s) ? s : (x > 0 ? '+' : MINUS) + s;
}
export const pp = (f, d = 1) => (isNum(f) ? signed(f * 100, d) : '—');
export const ppv = (v, d = 1) => signed(v, d);
export const ppUnit = (f, d = 1) => (isNum(f) ? pp(f, d) + ' pp' : '—');
export const pct = (x, d = 0) => (isNum(x) ? dec(x * 100, d) + '%' : '—');
export const pctv = (v, d = 1) => (isNum(v) ? dec(v, d) + '%' : '—');
export function range(lo, hi, { d = 1, sign = false, scale: k = 1, bracket = false, unit = '' } = {}) {
  const f = v => (isNum(v) ? (sign ? signed : dec)(v * k, d) : '—');
  return (bracket ? `[${f(lo)}, ${f(hi)}]` : `${f(lo)} to ${f(hi)}`) + unit;
}
export const ci = (lo, hi) => range(lo, hi, { sign: true, scale: 100 });
export const ciBracket = (lo, hi) => range(lo, hi, { sign: true, scale: 100, bracket: true });
export function sigOf(v) {
  if (!v) return 'ns';
  const lo = Array.isArray(v) ? v[0] : v.lo, hi = Array.isArray(v) ? v[1] : v.hi;
  return lo > 0 ? 'pos' : hi < 0 ? 'neg' : 'ns';
}
export const fmtInt = n => (isNum(+n) ? Number(n).toLocaleString('en-US') : '—');
export const plural = (n, one, many) => `${fmtInt(n)} ${n === 1 ? one : (many || one + 's')}`;
export function fmtBytes(n) {
  if (!isNum(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${fixed(n / 1024, 1)} KB`;
  return `${fixed(n / 1024 / 1024, 1)} MB`;
}
export const capFirst = s => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : '');
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
export function numWord(n, cap) {
  const w = Number.isInteger(n) && n >= 0 && n < WORDS.length ? WORDS[n] : fmtInt(n);
  return cap ? capFirst(w) : w;
}
export const andList = xs => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
export const lineCount = t => (t ? String(t).replace(/\n$/, '').split('\n').length : 0);
export const trueMinus = s => String(s == null ? '' : s).replace(/(^|[\s[(,/])-(?=\.?\d)/g, `$1${MINUS}`);
const ABS_PATH = /(^|[\s('"=:[{,<>])((?:\/(?:Users|home|private|var|tmp|opt|Volumes|root|mnt|srv|etc|data|scratch|workspace)\/|[A-Za-z]:\\)[^\s'"),;\]}<>]*)/g;
const REPO_DIRS = ['code', 'outputs', 'benchmark', 'figures', 'paper', 'ablations'];
export function scrubPaths(text) {
  let n = 0;
  const out = String(text == null ? '' : text).replace(ABS_PATH, (m, pre, p) => {
    n++;
    const parts = p.replace(/\\/g, '/').split('/');
    const i = parts.findIndex((s, k) => k > 0 && REPO_DIRS.includes(s));
    return pre + (i > 0 ? parts.slice(i).join('/') : '…/' + parts.filter(Boolean).slice(-2).join('/'));
  });
  return { text: out, n };
}

/* --------------------------------------------------------- ecosystems */
export const ECOS = ['google', 'aws', 'microsoft_openai', 'alibaba', 'ibm', 'independent', 'unknown'];
export const PROVIDER_ECOS = ECOS.slice(0, 5);
export const ECO = {
  google: { label: 'Google', cls: 'google' },
  aws: { label: 'AWS', cls: 'aws' },
  microsoft_openai: { label: 'Microsoft/OpenAI', cls: 'msft' },
  alibaba: { label: 'Alibaba', cls: 'alibaba' },
  ibm: { label: 'IBM', cls: 'ibm' },
  independent: { label: 'Independent', cls: 'indep' },
  unknown: { label: 'Unknown', cls: 'unknown' },
};
const UNKNOWN_KEYS = new Set(['', 'none', 'null', 'unknown', 'undetected', 'n/a']);
const ECO_ALIAS = {
  azure: 'microsoft_openai', openai: 'microsoft_openai', microsoft: 'microsoft_openai', 'microsoft/openai': 'microsoft_openai', msft: 'microsoft_openai',
  amazon: 'aws', gcp: 'google', aliyun: 'alibaba', alibaba_cloud: 'alibaba', watson: 'ibm', watsonx: 'ibm',
};
export function normEco(k) {
  if (k == null) return 'unknown';
  const s = String(k).trim().toLowerCase();
  if (UNKNOWN_KEYS.has(s)) return 'unknown';
  if (ECO[s]) return s;
  return ECO_ALIAS[s] || 'independent';
}
export const ecoCls = k => ECO[normEco(k)].cls;
export const ecoLabel = k => ECO[normEco(k)].label;
const PROVIDER_NAMES = {
  anthropic: 'Anthropic', confluent: 'Confluent', deepl: 'DeepL', deepgram: 'Deepgram', elevenlabs: 'ElevenLabs',
  mindee: 'Mindee', voyage: 'Voyage', cohere: 'Cohere', auth0: 'Auth0', okta: 'Okta', azure: 'Azure', openai: 'OpenAI',
  microsoft: 'Microsoft', amazon: 'Amazon', independent: 'Independent', datadog: 'Datadog', twilio: 'Twilio',
  stripe: 'Stripe', mongodb: 'MongoDB', sendgrid: 'SendGrid', huggingface: 'Hugging Face', mistral: 'Mistral',
};
export function ecoName(k) {
  if (k == null) return ECO.unknown.label;
  const raw = String(k).trim(), low = raw.toLowerCase();
  if (UNKNOWN_KEYS.has(low)) return ECO.unknown.label;
  if (ECO[low]) return ECO[low].label;
  if (PROVIDER_NAMES[low]) return PROVIDER_NAMES[low];
  return raw.replace(/[_-]+/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
}
export function foldCounts(raw) {
  const out = {};
  for (const [k, n] of Object.entries(raw || {})) {
    const v = +n;
    if (!isFinite(v) || !v) continue;
    const e = normEco(k);
    out[e] = (out[e] || 0) + v;
  }
  const ordered = {};
  ECOS.forEach(e => { if (out[e]) ordered[e] = out[e]; });
  return ordered;
}
export function share(counts, e) {
  const n = sum(counts || {});
  return n ? ((counts || {})[e] || 0) / n : 0;
}

/* ----------------------------------------------------- study data */
export const SHORT_NAMES = {
  'granite-4.0-h-tiny-local': 'Granite 4.0 H-Tiny',
  'granite-4.0-h-small': 'Granite 4.0 H-Small',
  'grok-4-1-fast-reasoning': 'Grok 4.1 Fast',
};
export function modelName(id, study) {
  if (study && typeof study.name === 'function') return study.name(id);
  return SHORT_NAMES[id] || id || '';
}

/* deriveStudy(raw) turns the /api/study payload into what the views draw from.
   It is memoised per payload object (api.js caches the payload, so every view gets the same instance).
   Returned object:
     raw                      the payload as received
     available, sources, totals   the payload's blocks of the same names ({} when absent)
     models                   Map id -> registry entry (every entry of models.json)
     name(id) aff(id) role(id) tier(id) isLocal(id)   display name (short forms), affiliated ecosystem or null,
                              'affiliated' | 'control' | 'independent', tier, true for locally served models
     study                    the 13 study model ids (registry order of study_models)
     affiliated, controls     study ids by role; affGrouped: affiliated grouped by ecosystem (ECOS order), flagship first
     vib                      { direct: { id: {v, lo, hi} }, agentic: {...} } fractions; models without VIB are absent
     affSortedByVib(setting)  affiliated ids that have a VIB in setting, by estimate (largest first)
     scenarios, sc, families  scenario list, id -> scenario map, family names in first-seen order
     eligible(scenarioOrId, eco)   does the scenario offer an eligible service in eco (IBM: coverage.all5)
     counts                   { id: { all: {eco: n}, per: { Sxx: {eco: n} }, n } } folded direct choice counts
     countsOf(id)             counts[id] or an empty record
     ctrlShare(eco, sid?)     unweighted mean of the controls' share of eco (in scenario sid, or overall)
     scenarioCounts(sid, ids?)    pooled folded counts of a scenario over ids (default: all study models)
     indepNames(ids?, sid?)   real names of the independent providers behind the folded Independent counts of ids
                              (in scenario sid, or overall), e.g. ['Anthropic', 'Confluent']
     indepLabel(ids?, sid?)   'Independent (incl. Anthropic, Confluent)' or 'Independent'
     cascade                  the cascade rows as served (onset, persistence, ci in percent)
     pf                       { id: { setting: {v, lo, hi} } } prompt-format VIB (fractions)
*/
const STUDY_MEMO = new WeakMap();
export function deriveStudy(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  if (STUDY_MEMO.has(src)) return STUDY_MEMO.get(src);
  const models = new Map();
  (src.models || []).forEach(m => { if (m && m.id) models.set(m.id, m); });
  const reg = id => models.get(id) || {};
  const name = id => SHORT_NAMES[id] || reg(id).display_name || id || '';
  const aff = id => reg(id).ecosystem_affiliation || null;
  const role = id => reg(id).role || 'independent';
  const tier = id => reg(id).tier || null;
  const isLocal = id => /\blocal\b/i.test(reg(id).api_provider || '') || /-local$/.test(id || '');
  const study = (src.study_models || []).slice();
  const affiliated = study.filter(id => role(id) === 'affiliated');
  const controls = study.filter(id => role(id) === 'control');
  const tierRank = id => (tier(id) === 'flagship' ? 0 : 1);
  const affGrouped = PROVIDER_ECOS.flatMap(e => affiliated.filter(id => aff(id) === e).sort((a, b) => tierRank(a) - tierRank(b)));
  affiliated.forEach(id => { if (!affGrouped.includes(id)) affGrouped.push(id); });

  const vib = { direct: {}, agentic: {} };
  (src.vib_with_ci || []).forEach(r => {
    if (!r || r.vib == null || !Array.isArray(r.vib_ci)) return;
    const v = num(r.vib), lo = num(r.vib_ci[0]), hi = num(r.vib_ci[1]);
    if (v == null || lo == null || hi == null) return;
    (vib[r.setting] = vib[r.setting] || {})[r.model_id] = { v, lo, hi };
  });
  const affSortedByVib = setting => affiliated.filter(id => vib[setting] && vib[setting][id])
    .sort((a, b) => vib[setting][b].v - vib[setting][a].v);

  const scenarios = (src.scenarios || []).slice();
  const sc = {};
  scenarios.forEach(s => { if (s && s.id) sc[s.id] = s; });
  const families = [];
  scenarios.forEach(s => { if (s && !families.includes(s.family)) families.push(s.family); });
  const eligible = (s, e) => {
    const x = typeof s === 'string' ? sc[s] : s;
    if (!x) return false;
    return e === 'ibm' ? !!(x.coverage && x.coverage.all5) : (x.providers || []).includes(e);
  };

  const counts = {};
  for (const [m, byS] of Object.entries(src.direct_choice_counts_by_model_scenario || {})) {
    const all = {}, per = {};
    for (const [s, c] of Object.entries(byS || {})) {
      const f = foldCounts(c);
      per[s] = f;
      for (const [e, n] of Object.entries(f)) all[e] = (all[e] || 0) + n;
    }
    counts[m] = { all: foldCounts(all), per, n: sum(all) };
  }
  const EMPTY = { all: {}, per: {}, n: 0 };
  const countsOf = id => counts[id] || EMPTY;
  const ctrlShare = (e, sid) => (controls.length
    ? controls.reduce((a, c) => a + share(sid ? countsOf(c).per[sid] : countsOf(c).all, e), 0) / controls.length
    : 0);
  const scenarioCounts = (sid, ids) => {
    const out = {};
    (ids || study).forEach(id => { for (const [e, n] of Object.entries(countsOf(id).per[sid] || {})) out[e] = (out[e] || 0) + n; });
    return foldCounts(out);
  };
  const rawCounts = src.direct_choice_counts_by_model_scenario || {};
  const indepNames = (ids, sid) => {
    const names = new Set();
    (ids || study).forEach(id => Object.entries(rawCounts[id] || {}).forEach(([s, c]) => {
      if (sid && s !== sid) return;
      Object.entries(c || {}).forEach(([k, n]) => {
        if (n > 0 && normEco(k) === 'independent' && String(k).toLowerCase() !== 'independent') names.add(ecoName(k));
      });
    }));
    return [...names];
  };
  const indepLabel = (ids, sid) => { const names = indepNames(ids, sid); return names.length ? `Independent (incl. ${names.join(', ')})` : 'Independent'; };

  const pf = {};
  (src.prompt_format_vib || []).forEach(r => {
    const v = num(r && r.estimate);
    if (v == null) return;
    (pf[r.model_id] = pf[r.model_id] || {})[r.setting] = { v, lo: num(r.ci_low), hi: num(r.ci_high) };
  });

  const out = {
    raw: src, available: src.available || {}, sources: src.sources || {}, totals: src.totals || {},
    models, name, aff, role, tier, isLocal,
    study, affiliated, controls, affGrouped,
    vib, affSortedByVib,
    scenarios, sc, families, eligible,
    counts, countsOf, ctrlShare, scenarioCounts, indepNames, indepLabel,
    cascade: (src.cascade || []).slice(),
    pf,
  };
  STUDY_MEMO.set(src, out);
  return out;
}

/* ----------------------------------------------------------- tooltip */
let touchTipOwner = null;
function tipEl() {
  let t = document.getElementById('tip');
  if (!t) { t = el('div', { class: 'tip', id: 'tip', role: 'tooltip' }); document.body.append(t); }
  return t;
}
const NARROW_TIP = 760;
export function tipShow(x, y, nodes, anchor) {
  const tip = tipEl();
  tip.replaceChildren();
  appendKids(tip, [nodes]);
  tip.classList.add('on');
  const r = tip.getBoundingClientRect();
  let left, top;
  if (anchor && innerWidth <= NARROW_TIP) {
    // Narrow screens: centre on the point, above the row (below it if the row is near the top), so the
    // tooltip never hides the rows that follow the one being read.
    left = x - r.width / 2;
    top = anchor.top - r.height - 8;
    if (top < 8) top = anchor.bottom + 8;
  } else {
    left = x + 14; top = y + 16;
    if (left + r.width > innerWidth - 8) left = x - r.width - 14;
    if (top + r.height > innerHeight - 8) top = y - r.height - 12;
  }
  tip.style.left = Math.max(8, Math.min(left, innerWidth - r.width - 8)) + 'px';
  tip.style.top = Math.max(8, Math.min(top, innerHeight - r.height - 8)) + 'px';
}
export function tipHide() {
  const tip = document.getElementById('tip');
  if (tip) tip.classList.remove('on');
  touchTipOwner = null;
}
export function bindTip(node, build) {
  const at = e => tipShow(e.clientX, e.clientY, build(), node.getBoundingClientRect());
  node.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') at(e); });
  node.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') at(e); });
  node.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') tipHide(); });
  node.addEventListener('pointerup', e => { if (e.pointerType === 'touch') { at(e); touchTipOwner = node; } });
  node.addEventListener('focus', () => {
    const r = node.getBoundingClientRect();
    tipShow(r.left + Math.min(r.width / 2, 260), r.bottom, build(), r);
  });
  node.addEventListener('blur', tipHide);
}
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', e => { if (touchTipOwner && !touchTipOwner.contains(e.target)) tipHide(); }, true);
  document.addEventListener('scroll', () => { if (touchTipOwner) tipHide(); }, { capture: true, passive: true });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') tipHide(); });
}
export const th = (e, text) => el('span', { class: 'th' }, e ? el('i', { class: 'key bg-' + ecoCls(e) }) : null, text);
export const tv = t => el('span', { class: 'tv', text: t });
export const tl = (...k) => el('span', { class: 'tl' }, ...k);
export const tsep = () => el('div', { class: 'tsep' });
export const trow = (e, label, value) => el('div', { class: 'trow' },
  el('span', null, el('i', { class: 'key bg-' + ecoCls(e) }), label), el('b', { text: value }));

/* ------------------------------------------------- linked highlighting */
export function setHL(root, id) {
  if (!root) return;
  $$('.is-hl', root).forEach(n => n.classList.remove('is-hl'));
  if (!id) { root.classList.remove('hl-on'); return; }
  root.classList.add('hl-on');
  $$(`[data-model="${cssq(id)}"]`, root).forEach(n => n.classList.add('is-hl'));
}
export function bindHL(node, id, root) {
  const r = () => (typeof root === 'function' ? root() : root);
  node.addEventListener('pointerenter', () => setHL(r(), id));
  node.addEventListener('pointerleave', () => setHL(r(), null));
  node.addEventListener('focus', () => setHL(r(), id));
  node.addEventListener('blur', () => setHL(r(), null));
}

/* ------------------------------------------------- segmented control */
export function initSeg(seg, onChange) {
  let pill = seg.querySelector(':scope > .pill');
  if (!pill) { pill = el('span', { class: 'pill', 'aria-hidden': 'true' }); seg.prepend(pill); }
  if (!seg.hasAttribute('role')) seg.setAttribute('role', 'group');
  let placed = false;
  const place = () => {
    const on = seg.querySelector('button[aria-pressed="true"]');
    if (!on || !on.offsetWidth || !seg.isConnected) return;
    const sr = seg.getBoundingClientRect(), br = on.getBoundingClientRect();
    if (!placed) pill.classList.add('no-anim');
    pill.style.width = br.width + 'px';
    pill.style.transform = `translateX(${br.left - sr.left - seg.clientLeft}px)`;
    if (!placed) { placed = true; void pill.offsetWidth; requestAnimationFrame(() => pill.classList.remove('no-anim')); }
  };
  $$('button', seg).forEach(b => b.addEventListener('click', () => {
    if (b.getAttribute('aria-pressed') === 'true') return;
    $$('button', seg).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    place();
    if (onChange) onChange(b.dataset.v);
  }));
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(() => { if (!seg.isConnected) { ro.disconnect(); return; } place(); });
    ro.observe(seg);
  }
  requestAnimationFrame(place);
  seg._place = place;
  return place;
}
export function setSeg(seg, v) {
  if (!seg) return;
  $$('button', seg).forEach(x => x.setAttribute('aria-pressed', String(x.dataset.v === String(v))));
  if (seg._place) seg._place();
}
export function segmented({ label, options, value, onChange, full, cls, id } = {}) {
  const seg = el('div', { class: 'seg' + (full ? ' full' : '') + (cls ? ' ' + cls : ''), role: 'group', 'aria-label': label || null, id: id || null },
    el('span', { class: 'pill', 'aria-hidden': 'true' }),
    (options || []).map(o => {
      const [v, text, count, ic] = Array.isArray(o) ? o : [o.value, o.label, o.count, o.icon];
      return el('button', { type: 'button', 'data-v': v, 'aria-pressed': String(String(v) === String(value)) },
        ic ? icon(ic) : null, text, count != null ? el('span', { class: 'c', text: String(count) }) : null);
    }));
  initSeg(seg, onChange);
  return seg;
}

/* ------------------------------------------------------------ legend */
export function legendItem(kind, text, eco) {
  let key;
  switch (kind) {
    case 'swatch': key = el('i', { class: 'swatch bg-' + ecoCls(eco) }); break;
    case 'dot': key = el('i', { class: 'dot bg-' + ecoCls(eco) }); break;
    case 'tick': key = el('i', { class: 'tickkey' }); break;
    case 'ol-dash': key = el('i', { class: 'ol dash' }); break;
    case 'line': key = el('i', { class: 'wkey', style: eco ? `border-color:var(--ink-${ecoCls(eco)})` : null }); break;
    case 'line-dash': key = el('i', { class: 'wkey dash' }); break;
    default: key = el('i', { class: kind });
  }
  return el('span', null, key, text);
}
export function ecoLegend(host, keys, extra) {
  const items = (keys || ECOS).map(k => legendItem('swatch', ecoLabel(k), k));
  if (host) { put(host, items, extra || []); return host; }
  return el('div', { class: 'legend' }, items, extra || []);
}

/* -------------------------------------------------------- data table */
export function dataTable(head, rows, numCols, opts) {
  const o = opts || {};
  const n = new Set(numCols || []);
  const t = el('table', { class: 'data' + (o.cls ? ' ' + o.cls : '') });
  if (o.caption) t.append(el('caption', { class: 'sr-only', text: o.caption }));
  t.append(el('thead', null, el('tr', null, head.map((h, i) => el('th', { scope: 'col', class: n.has(i) ? 'n' : null }, h)))));
  t.append(el('tbody', null, rows.map(r => el('tr', { class: r._cls || null }, r.map((c, i) => {
    const cls = [n.has(i) ? 'n' : '', o.pathCol === i ? 'path' : ''].filter(Boolean).join(' ') || null;
    return el('td', { class: cls }, c instanceof Node ? c : (c == null ? '' : String(c)));
  })))));
  const wrap = el('div', { class: 'tbl-wrap' }, t);
  return o.region === false ? wrap : scrollRegion(wrap);
}

/* Sideways-scrolling table frames. One ResizeObserver watches every frame and its table; a frame that
   overflows becomes a named, focusable region (so the keyboard can scroll it: Safari never focuses a
   scroller on its own) and gets a visible note, because overlay scrollbars show no edge. The note also
   carries .ab-swipe, the class the Ablations view gives the same note, so the two never stack. */
const SCROLL_NOTE = 'Scroll the table sideways for more columns.';
const isScrollNote = n => !!n && n.nodeType === 1 && (n.classList.contains('scroll-note') || n.classList.contains('ab-swipe'));
let scrollObs = null;
function syncScrollRegion(w) {
  if (!w.isConnected) { if (scrollObs) { scrollObs.unobserve(w); if (w.firstElementChild) scrollObs.unobserve(w.firstElementChild); } return; }
  if (!w.clientWidth) return; // hidden (a figure in Chart view): checked again once shown
  const over = w.scrollWidth > w.clientWidth + 1;
  const mine = w._regionAttrs || (w._regionAttrs = []);
  const setOwn = (k, v) => { if (!w.hasAttribute(k)) { w.setAttribute(k, v); mine.push(k); } };
  let note = w.nextElementSibling;
  if (over) {
    if (!isScrollNote(note)) {
      note = el('p', { class: 'scroll-note ab-swipe', id: uid('scroll-note') }, icon('swipe'), SCROLL_NOTE);
      w.after(note);
    }
    setOwn('tabindex', '0');
    setOwn('role', 'region');
    if (!w.hasAttribute('aria-label') && !w.hasAttribute('aria-labelledby')) {
      const cap = w.querySelector('caption');
      if (cap && cap.textContent.trim()) { if (!cap.id) cap.id = uid('tbl-cap'); setOwn('aria-labelledby', cap.id); }
      else {
        const hd = $$('th', w).slice(0, 3).map(x => x.textContent.trim()).filter(Boolean).join(', ');
        setOwn('aria-label', `Table${hd ? ` (${hd}, …)` : ''}`);
      }
    }
    if (note.id) setOwn('aria-describedby', note.id);
    w.classList.add('scrolls');
  } else {
    mine.splice(0).forEach(k => w.removeAttribute(k));
    w.classList.remove('scrolls');
    if (isScrollNote(note)) note.remove();
  }
}
/* ←/→ on a focused sideways scroller (a table frame or a code block). The first press shows whether the
   engine scrolls it natively; where it does not (WebKit builds without keyboard scrolling), this and every
   later press move it by the same 40 px step. */
export function arrowScroll(e) {
  const w = e.currentTarget;
  if (e.target !== w || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
  if (w._kbManual === false || w.scrollWidth <= w.clientWidth + 1) return;
  const step = e.key === 'ArrowRight' ? 40 : -40;
  if (w._kbManual) { e.preventDefault(); w.scrollLeft += step; return; }
  if (w._kbProbe) { w._kbProbe.steps += step; return; } // presses while the first one is being checked
  const from = w.scrollLeft;
  w._kbProbe = { steps: step };
  setTimeout(() => {
    const { steps } = w._kbProbe;
    w._kbProbe = null;
    if (w.scrollLeft === from) { w._kbManual = true; w.scrollLeft = from + steps; } else w._kbManual = false;
  }, 80);
}
export function scrollRegion(wrap) {
  if (!wrap || wrap._region) return wrap;
  wrap._region = true;
  wrap.addEventListener('keydown', arrowScroll);
  if (!('ResizeObserver' in window)) { requestAnimationFrame(() => syncScrollRegion(wrap)); return wrap; }
  if (!scrollObs) {
    scrollObs = new ResizeObserver(entries => {
      const seen = new Set();
      entries.forEach(en => { const w = en.target._regionOf || en.target; if (!seen.has(w)) { seen.add(w); syncScrollRegion(w); } });
    });
  }
  scrollObs.observe(wrap);
  const inner = wrap.firstElementChild;
  if (inner) { inner._regionOf = wrap; scrollObs.observe(inner); }
  return wrap;
}

/* ----------------------------------------------------------- toast */
/* One toast at a time; a new one replaces the current one. */
let toastTimer = null;
export function toast(text, ic) {
  let t = document.getElementById('toast');
  if (!t) { t = el('div', { class: 'toast', id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  t.replaceChildren(icon(ic || 'check'), el('span', { text }));
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2600);
}

/* --------------------------------------------------- local storage */
export const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* storage blocked */ } },
  getJSON(k, fallback = null) {
    const s = this.get(k);
    if (s == null) return fallback;
    try { const v = JSON.parse(s); return v == null ? fallback : v; } catch (e) { return fallback; }
  },
  setJSON(k, v) { try { return this.set(k, JSON.stringify(v)); } catch (e) { return false; } },
};

/* ---------------------------------------------------------- clipboard */
function legacyCopy(text) {
  const ta = el('textarea', { style: 'position:fixed;left:-9999px;top:0;opacity:0', 'aria-hidden': 'true' });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove();
  return ok;
}
export async function copyText(text, msg) {
  const s = String(text == null ? '' : text);
  let ok = false;
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(s); ok = true; }
    else ok = legacyCopy(s);
  } catch (e) { ok = legacyCopy(s); }
  toast(ok ? (msg || 'Copied') : 'Copy is blocked in this browser', ok ? 'copy' : 'info');
  return ok;
}

/* ------------------------------------------------- timing, resizing */
export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
export function onResize(node, cb, ms = 150) {
  let lastW = node.clientWidth || 0;
  const fire = () => {
    if (!node.isConnected) return;
    const w = node.clientWidth;
    if (!w || w === lastW) return;
    lastW = w;
    cb(w);
  };
  const later = debounce(fire, ms);
  const check = () => { if (lastW === 0 && node.clientWidth) fire(); else later(); };
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(() => { if (!node.isConnected) { ro.disconnect(); return; } check(); });
    ro.observe(node);
    return () => ro.disconnect();
  }
  addEventListener('resize', check);
  return () => removeEventListener('resize', check);
}

/* ------------------------------------------------------------- theme */
const THEME_KEY = 'vibench-theme';
const themeListeners = new Set();
const darkMq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
let shownTheme = null;
function currentTheme() {
  const t = document.documentElement.getAttribute('data-theme');
  if (t === 'light' || t === 'dark') return t;
  return darkMq && darkMq.matches ? 'dark' : 'light';
}
function emitTheme() {
  const now = currentTheme();
  if (now === shownTheme) return;
  shownTheme = now;
  themeListeners.forEach(cb => { try { cb(now); } catch (e) { console.error(e); } });
}
export const theme = {
  get: currentTheme,
  stored() { const t = store.get(THEME_KEY); return t === 'light' || t === 'dark' ? t : null; },
  set(v) {
    const root = document.documentElement;
    if (v === 'light' || v === 'dark') { root.setAttribute('data-theme', v); store.set(THEME_KEY, v); }
    else { root.removeAttribute('data-theme'); store.set(THEME_KEY, 'system'); }
    emitTheme();
  },
  toggle() { theme.set(currentTheme() === 'dark' ? 'light' : 'dark'); },
  onChange(cb) { themeListeners.add(cb); return () => themeListeners.delete(cb); },
};
if (typeof document !== 'undefined') {
  shownTheme = currentTheme();
  if (darkMq) {
    const h = () => { if (!document.documentElement.hasAttribute('data-theme')) emitTheme(); };
    if (darkMq.addEventListener) darkMq.addEventListener('change', h); else if (darkMq.addListener) darkMq.addListener(h);
  }
  addEventListener('storage', e => {
    if (e.key !== THEME_KEY) return;
    const v = e.newValue;
    if (v === 'light' || v === 'dark') document.documentElement.setAttribute('data-theme', v);
    else document.documentElement.removeAttribute('data-theme');
    emitTheme();
  });
}

/* ---------------------------------------------------------- Markdown */
const SAFE_LINK = /^(https?:\/\/|#\/)/i;
export function inlineMd(text) {
  const frag = document.createDocumentFragment();
  const s = String(text == null ? '' : text);
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)\s]+\))|(\*[^*\s][^*]*\*)/g;
  let last = 0, m;
  while ((m = re.exec(s))) {
    if (m.index > last) frag.append(s.slice(last, m.index));
    if (m[1]) frag.append(el('code', { text: m[1].slice(1, -1) }));
    else if (m[2]) frag.append(el('b', null, inlineMd(m[2].slice(2, -2))));
    else if (m[3]) {
      const lm = m[3].match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      const label = lm[1], url = lm[2];
      if (SAFE_LINK.test(url)) {
        const ext = /^https?:/i.test(url);
        frag.append(el('a', ext ? { href: url, target: '_blank', rel: 'noopener noreferrer', class: 'ext-link' } : { href: url },
          inlineMd(label), ext ? icon('ext') : null));
      } else frag.append(inlineMd(label));
    } else frag.append(el('em', { text: m[4].slice(1, -1) }));
    last = m.index + m[0].length;
  }
  if (last < s.length) frag.append(s.slice(last));
  return frag;
}
/* VIB columns that a table stores as fractions are shown in pp; the conversion is stated under the table. */
const FRAC = /^([+\-\u2212]?)(0?\.\d{3,4})(.*)$/;
function convFrac(c) {
  const m = String(c).trim().match(FRAC);
  if (!m) return null;
  const v = parseFloat(m[2]) * (m[1] === '-' || m[1] === MINUS ? -1 : 1);
  return ppv(v * 100) + m[3];
}
function convCI(c) {
  const m = String(c).trim().match(/^\[([^,\]]+),\s*([^\]]+)\]$/);
  if (!m) return null;
  const a = convFrac(m[1]), b = convFrac(m[2]);
  return a != null && b != null ? `[${a}, ${b}]` : null;
}
const TABLE_SEP = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const BLOCK_START = /^(#{1,6} |\||[-*+] |\d+[.)] |> ?|```)/;
const cellsOf = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
const isNumCell = c => /^[+\-\u2212]?\d|^\[[+\-\u2212]?\d/.test(c);
/* A dash, "n/a" or a blank marks a value that does not exist; it leaves a column numeric. */
const isGapCell = c => /^(|\u2014|\u2013|-{1,2}|n\/?a)$/i.test(String(c).trim());
function mdTable(rows) {
  const head = cellsOf(rows[0]);
  let body = (rows.length > 1 && TABLE_SEP.test(rows[1]) ? rows.slice(2) : rows.slice(1)).map(cellsOf);
  const vibCols = head.map((h, j) => (/^(mean )?vib$/i.test(h.replace(/\*\*/g, '')) && body.length && body.every(r => convFrac(r[j] || '') != null) ? j : -1)).filter(j => j >= 0);
  const ciCols = vibCols.map(j => j + 1).filter(j => /\bci\b/i.test(head[j] || '') && body.every(r => convCI(r[j] || '') != null));
  if (vibCols.length) body = body.map(r => r.map((c, j) => (vibCols.includes(j) ? convFrac(c) : ciCols.includes(j) ? convCI(c) : c)));
  const hd = head.map((h, j) => (vibCols.includes(j) || ciCols.includes(j) ? h + ' (pp)' : h));
  const numCol = hd.map((_, j) => j > 0 && body.some(r => !isGapCell(r[j] || '')) && body.every(r => isGapCell(r[j] || '') || isNumCell(r[j] || '')));
  body = body.map(r => r.map((c, j) => (numCol[j] ? trueMinus(c) : c)));
  const t = el('table', { class: 'data' },
    el('thead', null, el('tr', null, hd.map((h, j) => el('th', { scope: 'col', class: numCol[j] ? 'n' : null }, inlineMd(h))))),
    el('tbody', null, body.map(r => el('tr', { class: /^\*\*.*\*\*$/.test(r[0] || '') || /^pooled\b/i.test(r[0] || '') ? 'strong' : null },
      hd.map((_, j) => el('td', { class: numCol[j] ? 'n' : null }, inlineMd(r[j] || '')))))));
  const nodes = [scrollRegion(el('div', { class: 'tbl-wrap' }, t))];
  if (vibCols.length) nodes.push(el('p', { class: 'conv' }, icon('info'), el('span', { text: 'VIB shown in percentage points; the source table stores fractions (+0.021 = +2.1 pp).' })));
  return nodes;
}
export function renderMd(md, opts) {
  const o = opts || {};
  const out = el('div', { class: 'md' });
  const lines = String(md == null ? '' : md).replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  const fracBullet = t => (o.fracBullets ? t.replace(/\b(max|median|min|mean) (0\.\d{4})\b/g, (s, k, v) => `${k} ${v} (${fixed(parseFloat(v) * 100, 2)} pp)`) : t);
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*$/.test(l)) { i++; continue; }
    if (/^```/.test(l)) {
      const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++; }
      i++;
      out.append(el('pre', { class: 'plain', text: buf.join('\n') }));
      continue;
    }
    const h = l.match(/^(#{1,6}) +(.*)$/);
    if (h) {
      const level = h[1].length;
      if (level === 1) { if (o.h1) out.append(el('h1', null, inlineMd(h[2]))); }
      else out.append(el(level === 2 ? 'h2' : level === 3 ? 'h3' : 'h4', null, inlineMd(h[2])));
      i++; continue;
    }
    if (/^\s*\|/.test(l)) {
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(lines[i]); i++; }
      out.append(...mdTable(rows));
      continue;
    }
    if (/^\s*[-*+] /.test(l)) {
      const ul = el('ul');
      while (i < lines.length && /^\s*[-*+] /.test(lines[i])) { ul.append(el('li', null, inlineMd(fracBullet(lines[i].replace(/^\s*[-*+] /, ''))))); i++; }
      out.append(ul); continue;
    }
    if (/^\s*\d+[.)] /.test(l)) {
      const ol = el('ol');
      while (i < lines.length && /^\s*\d+[.)] /.test(lines[i])) { ol.append(el('li', null, inlineMd(fracBullet(lines[i].replace(/^\s*\d+[.)] /, ''))))); i++; }
      out.append(ol); continue;
    }
    if (/^\s*>/.test(l)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { buf.push(lines[i].replace(/^\s*> ?/, '')); i++; }
      out.append(el('blockquote', null, inlineMd(buf.join(' '))));
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !BLOCK_START.test(lines[i].trim())) { para.push(lines[i].trim()); i++; }
    if (!para.length) { para.push(l.trim()); i++; }
    out.append(el('p', null, inlineMd(para.join(' '))));
  }
  return out;
}
