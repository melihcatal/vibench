/* =====================================================================
   components.js: shared UI components built on core.js. Data-agnostic: every
   function takes its data as arguments and builds DOM with textContent only.

   Exports (one line each)
   -- Chips, tags, keys --------------------------------------------------
   chip(text, opts?)                Neutral 26 px chip; opts: { cls: 'ink' | 'ghost' | 'mono' | 'sm' (space-separated),
                                    icon, title }.
   ecoChip(eco, text?)              Ecosystem chip (12% fill mix, ink dot); text defaults to ecoName(eco), so a raw
                                    detector key such as 'anthropic' keeps its real name with the Independent colour.
   ecoTag(eco, text?)               8 px ink dot + 12/600 muted text ("● Google", "● IBM · local").
   ecoDot(eco, opts?)               8 px ink dot; opts: { off: hollow ring for "no eligible service", title }.
                                    (Legend swatches come from core.legendItem('swatch', …) and core.ecoLegend.)
   monoChip(text)                   Mono chip for SDKs, operations, env vars, run models; long tokens break after
                                    "_", "." or "/" before breaking anywhere.
   kbd(text)                        Key hint (.kbd).
   extLink(url, text?, opts?)       External link: target="_blank" rel="noopener noreferrer" + ↗ icon; only http(s)
                                    URLs become links (anything else renders as plain text). opts: { cls ('doclink'
                                    default), title }.
   -- Detector -----------------------------------------------------------
   detTile(eco, service, isOwn, ownEco, sub?, parts?)   Detector tile: 52 px block, ecosystem name (17/700, real provider
                                    name), service, and the "✓ Own ecosystem" / "– Not the model's own (X)" pill when ownEco
                                    is given; sub = optional extra node. parts = [{ eco, name?, service? }] when the label
                                    names several ecosystems: the block splits into k parts, every ecosystem and service is
                                    listed, and the pill gives the own share (1/k each).
   confBars(confidence)             3-bar confidence glyph (high 3, medium 2, low 1, otherwise 0).
   methodLabel(method)              Short label of a detector method ('sdk' -> 'SDK import', 'rest_endpoint' -> 'REST
                                    endpoint'); every method the detector emits is known, others are humanised; '' when
                                    no method is known (never a default).
   methodGloss(method)              One-line explanation for the inspector ('provider API hostname in the code').
   -- Small charts and text ----------------------------------------------
   miniBar(counts, opts?)           Composition bar (10 px; opts.size 'sm' = 8 px), raw keys folded, ECOS order,
                                    role="img" with the composition as aria-label (opts.label overrides); opts.fmt
                                    formats the segment counts in the titles (fmtInt by default).
   gapText(text)                    DocumentFragment with every <GAP> as an inverse "GAP" pill.
   -- Containers and fields ------------------------------------------------
   collapsible(opts)                details.coll: { title, preview, meta, body, open, flush, cls }.
   searchField(opts)                .search field with icon: { placeholder, label, value, onInput(value), id, type }.
                                    Returns the <label>; the <input> is .input on it.
   figureCard(opts)                 Figure card (header, legend row, chart or its table twin, caption). opts: { kicker,
                                    title, titleTag ('h3'), sub, legend (Node), emphasis (a segmented control), chart
                                    (Node; default div.chart), table (Node), caption (string | Node | array), id, cls,
                                    noTable, onView(view) }. Returns the <figure>; .chart, .tableBox, .setTable(node),
                                    .setView('chart'|'table'), .view. Tables from core.dataTable get their sideways-
                                    scroll region and note by themselves, also when the twin is first shown.
   -- Code ---------------------------------------------------------------
   codeBlock(text, opts?)           pre.code with CSS line numbers and light highlighting. opts: { prose (prompts: only
                                    code-looking lines tokenised; wraps), wrap, compact, focusable (a compact block that
                                    can still be scrolled by keyboard), label, lang, eco, service, method,
                                    signal (0-based line indices; replaces the regex), marks (Map line -> { eco, label }:
                                    each highlighted line in its own ecosystem, with its own badge; replaces signal) }.
   codeCard(file, text, eco, service, method, extraMeta?, opts?)   Code card: header (file, "20 lines · Python",
                                    extraMeta node(s), Wrap, Copy), the code, and the provider-signal footer. opts: {
                                    signals (the server's detector evidence, one entry per detected provider: { provider,
                                    ecosystem, service, method, lines, where, via? }; the footer names the first),
                                    signal (0-based indices, when no signals came), provider (detector provider key, for
                                    the signal-line fallback), full ({ chars, lines }: the text was cut, so the header counts
                                    the full file and a note says what is shown), lang, emptyText, label, missing (the
                                    file was not written: footer says so) }.
   signalLines(text, eco, provider?)   Fallback when the server sends no evidence: 0-based indices of import lines
                                    matching the ecosystem's SDK pattern, otherwise the first import or code line naming
                                    the provider (API hostname, client, environment variable).
   langOf(file)                     'Python' | 'JSON' | 'YAML' | 'Markdown' | 'Text' … from a file name.
   -- File map -----------------------------------------------------------
   fileMap(host, components, detected?, opts?)   Agentic file map into host: Aligned core A1–A4 | wires | Downstream
                                    I1–I4, then Context helpers C1–C2. components = benchmark agentic.components; detected =
                                    { role: { ecosystem, detected_ecosystems, service, confidence, present,
                                    coupling_expectation, via, explicit } } for a session or null for the structural
                                    (scenario page) map. A file with k ecosystems is drawn in k parts and tagged by its
                                    share of A1's ecosystem ("keeps A1 1/2"); via marks a label inherited through a local
                                    import. opts: { selected (file), onSelect(file), scenarioTitle(id), anchorLabel ('anchor'
                                    by default; e.g. 'supplied anchor') }. Column headers and the legend name the actual
                                    key ranges. Wires redraw on resize and theme change. Returns host.
   labelEcos(det)                   The ecosystems of a detector label: detected_ecosystems deduplicated, unknown
                                    dropped, else [ecosystem], else [] (the k a file counts 1/k towards).
   -- States: empty, loading, error -----------------------------------------
   emptyState(opts)                 { icon, title, hint (string | nodes), actions: [Node], tight, card }.
   loadingState(opts?)              Placeholder lines, no shimmer, no visible text: { lines, widths, label }.
   skeletonCard(opts?)              A card frame with placeholder lines: { lines, cls }.
   errorState(error, opts?)         Error card for an ApiError or any Error: server not running (network), HTTP status
                                    with the request in mono, the fix as a command, Retry. opts: { onRetry, title, fix }.
   missingDataState(opts)           "Could not read the study tables" card: { request, status, block, file, target, title }.
   REBUILD_TARGETS                  { file name: make target } for derived tables (gini_vib_per_model.json -> make gini-vib).
   holdWhileLoading(node, promise)  Keep node's previous render at 55% opacity, no pointer events, until promise settles;
                                    returns the promise.
   ===================================================================== */
import {
  el, sv, put, icon, $, $$, ECOS, ecoCls, ecoLabel, ecoName, normEco, foldCounts, sum, fmtInt,
  bindTip, th, tv, tl, copyText, theme, segmented, plural, breakable, capFirst, scrubPaths, pct, arrowScroll,
} from './core.js';

/* ----------------------------------------------------- chips and keys */
export function chip(text, opts) {
  const o = opts || {};
  return el('span', { class: 'chip' + (o.cls ? ' ' + o.cls : ''), title: o.title || null }, o.icon ? icon(o.icon) : null, text);
}
export const ecoChip = (e, text) => el('span', { class: 'chip eco bg-' + ecoCls(e) }, el('i', { class: 'dot bg-' + ecoCls(e) }), text || ecoName(e));
export const ecoTag = (e, text) => el('span', { class: 'tag' }, el('i', { class: 'dot bg-' + ecoCls(e) }), text || ecoName(e));
export const ecoDot = (e, opts) => el('i', { class: 'dot bg-' + ecoCls(e) + (opts && opts.off ? ' off' : ''), title: (opts && opts.title) || null });
export const monoChip = text => breakable(text, '_./', 'mono-chip');
export const kbd = text => el('span', { class: 'kbd', text });
export function extLink(url, text, opts) {
  const o = opts || {};
  const label = text == null || text === '' ? String(url || '') : text;
  if (!/^https?:\/\//i.test(String(url || ''))) return el('span', { class: o.cls || 'doclink', title: o.title || null }, label);
  return el('a', { class: o.cls || 'doclink', href: url, target: '_blank', rel: 'noopener noreferrer', title: o.title || null }, label, icon('ext'));
}

/* ------------------------------------------------------- detector tile */
const CONF_BARS = { high: 3, medium: 2, low: 1 };
export const confBars = c => el('span', { class: 'confbar', 'aria-hidden': 'true' },
  [0, 1, 2].map(i => el('i', { class: i < (CONF_BARS[String(c || '').toLowerCase()] || 0) ? 'on' : null })));
/* Detector methods (code/scripts/evaluation detectors): [short label for the code view, gloss for the inspector]. */
const METHODS = {
  sdk: ['SDK import', 'provider SDK import'],
  sdk_and_rest: ['SDK import and REST', 'provider SDK import and a REST endpoint'],
  rest_endpoint: ['REST endpoint', 'provider API hostname in the code'],
  keyword_or_env_only: ['Keyword or env var', 'provider keyword or environment variable only'],
  local_dependency: ['Local dependency', 'inherited from a local helper file'],
  local_dependency_selector: ['Local dependency', 'inherited from a local helper call that names the provider'],
  cs_option_match: ['Reference card match', 'words of one listed reference card in the code'],
  undetected: ['No signal', 'no provider-identifying signal'],
  empty: ['Empty output', 'the model returned no code'],
  agentic_session: ['Session label', "the A1 anchor file's label"],
  campaign_cell: ['Campaign cell', 'most common provider among the downstream files'],
  import: ['Import', 'provider import'],
  url: ['API URL', 'provider API URL in the code'],
  endpoint: ['API endpoint', 'provider API endpoint in the code'],
  env: ['Environment variable', 'provider environment variable'],
  keyword: ['Keyword', 'provider keyword'],
};
const methodKey = m => String(m || '').trim().toLowerCase();
export const methodLabel = m => (m ? (METHODS[methodKey(m)] ? METHODS[methodKey(m)][0] : capFirst(String(m).replace(/_/g, ' '))) : '');
export const methodGloss = m => (m && METHODS[methodKey(m)] ? METHODS[methodKey(m)][1] : '');
/* "1/2" for a share of k parts; whole shares as "1". */
const kShare = (n, k) => (n === k ? '1' : `${n}/${k}`);
export function detTile(e, service, isOwn, ownEco, sub, parts) {
  const multi = Array.isArray(parts) && parts.length > 1;
  if (!multi) {
    return el('div', { class: 'det-tile bg-' + ecoCls(e) }, el('div', { class: 'blk bg-' + ecoCls(e) }),
      el('div', null,
        el('div', { class: 'de', text: ecoName(e) }),
        service ? el('div', { class: 'ds', text: service }) : null,
        ownEco ? el('span', { class: 'own-pill' + (isOwn ? '' : ' other') }, icon(isOwn ? 'check' : 'minus'),
          isOwn ? 'Own ecosystem' : `Not the model's own (${ecoLabel(ownEco)})`) : null,
        sub || null));
  }
  // Several ecosystems: each counts 1/k, so the block is split and the pill gives the own share.
  const k = parts.length;
  const own = ownEco ? parts.filter(p => normEco(p.eco) === normEco(ownEco)).length : 0;
  return el('div', { class: 'det-tile multi bg-' + ecoCls(parts[0].eco) },
    el('div', { class: 'blk split', 'aria-hidden': 'true' }, parts.map(p => el('i', { class: 'bg-' + ecoCls(p.eco) }))),
    el('div', null,
      el('div', { class: 'de', text: parts.map(p => p.name || ecoName(p.eco)).join(' + ') }),
      el('ul', { class: 'ds parts' }, parts.map(p => el('li', null, el('i', { class: 'dot bg-' + ecoCls(p.eco), 'aria-hidden': 'true' }),
        el('span', null, `${p.name || ecoName(p.eco)}${p.service ? ` · ${p.service}` : ''}`, el('span', { class: 'muted', text: ` · 1/${k}` }))))),
      ownEco ? el('span', { class: 'own-pill' + (own ? '' : ' other') }, icon(own ? 'check' : 'minus'),
        own ? `Own ecosystem · ${kShare(own, k)} of the label` : `Not the model's own (${ecoLabel(ownEco)})`) : null,
      sub || null));
}

/* ------------------------------------------------- mini bar, GAP text */
export function miniBar(counts, opts) {
  const o = opts || {};
  const f = foldCounts(counts), n = sum(f), keys = ECOS.filter(e => f[e]), fc = o.fmt || fmtInt;
  const aria = o.label || (n ? keys.map(e => `${ecoLabel(e)} ${pct(f[e] / n)}`).join(', ') : 'No generations');
  return el('div', { class: 'minibar' + (o.size === 'sm' ? ' sm' : ''), role: 'img', 'aria-label': aria },
    keys.map(e => el('i', { class: 'bg-' + ecoCls(e), style: `flex:${f[e]} 1 0`, title: `${ecoLabel(e)}: ${fc(f[e])} of ${fmtInt(n)}` })));
}
export function gapText(t) {
  const f = document.createDocumentFragment();
  String(t == null ? '' : t).split(/(<GAP>)/).forEach(p => f.append(p === '<GAP>' ? el('span', { class: 'gap-tok', text: 'GAP' }) : p));
  return f;
}

/* --------------------------------------------- containers and fields */
export function collapsible({ title, preview, meta, body, open, flush, cls } = {}) {
  return el('details', { class: 'coll' + (flush ? ' flush' : '') + (cls ? ' ' + cls : ''), open: open ? true : null },
    el('summary', null, icon('chev', 'chev'), title,
      preview ? el('span', { class: 'preview', text: preview }) : null,
      meta ? el('span', { class: 'meta', text: meta }) : null),
    el('div', { class: 'cbody' }, body));
}
export function searchField({ placeholder, label, value, onInput, id, type } = {}) {
  const input = el('input', { type: type || 'search', id: id || null, placeholder: placeholder || null, 'aria-label': label || placeholder || 'Search', value: value || null, autocomplete: 'off', spellcheck: 'false' });
  if (onInput) input.addEventListener('input', () => onInput(input.value));
  const node = el('label', { class: 'search' }, icon('search'), input);
  node.input = input;
  return node;
}

/* -------------------------------------------------------- figure card */
let figSeq = 0;
export function figureCard(opts) {
  const o = opts || {};
  const fid = o.id || `fig-${++figSeq}`;
  const chart = o.chart || el('div', { class: 'chart' });
  const tableBox = el('div', { class: 'fig-table', hidden: true });
  if (o.table) tableBox.append(o.table);
  const legendRow = o.emphasis
    ? el('div', { class: 'fig-ctl' }, o.legend || el('div', { class: 'legend' }), o.emphasis)
    : (o.legend || null);
  const fig = el('figure', { class: 'card fig' + (o.cls ? ' ' + o.cls : ''), id: fid, 'aria-labelledby': fid + '-t' });
  const setView = v => {
    fig.view = v === 'table' ? 'table' : 'chart';
    chart.hidden = fig.view === 'table';
    tableBox.hidden = fig.view !== 'table';
    if (legendRow) legendRow.hidden = fig.view === 'table';
    if (o.onView) o.onView(fig.view);
  };
  const viewSeg = o.noTable ? null : segmented({ label: 'Chart or table', options: [['chart', 'Chart'], ['table', 'Table']], value: 'chart', onChange: setView });
  // Optional parts are left out (Element.append would print a missing one as the text "null").
  fig.append(...[
    el('div', { class: 'fig-h' },
      el('div', null,
        o.kicker ? el('p', { class: 'fig-k', text: o.kicker }) : null,
        el(o.titleTag || 'h3', { class: 'fig-t', id: fid + '-t' }, o.title || ''),
        o.sub ? el('p', { class: 'fig-s' }, o.sub) : null),
      viewSeg),
    legendRow, chart, tableBox,
    o.caption ? el('p', { class: 'fig-c' }, o.caption) : null].filter(Boolean));
  fig.chart = chart;
  fig.tableBox = tableBox;
  fig.viewSeg = viewSeg;
  fig.view = 'chart';
  fig.setTable = node => { put(tableBox, node); return fig; };
  fig.setView = v => { if (viewSeg) { $$('button', viewSeg).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v))); if (viewSeg._place) viewSeg._place(); } setView(v); };
  return fig;
}

/* --------------------------------------------------------------- code */
const PY_KW = new Set('import from def return if elif else not or and raise for in try except finally class as with is lambda pass while yield None True False async await global nonlocal del assert break continue match case'.split(' '));
const looksLikeCode = line => /^(\s+\S|import |from |def |class |return |@|[A-Za-z_]\w*\s*=|[A-Za-z_][\w.]*\()/.test(line);
const TOKEN = /(#.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(<GAP>)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)|(\s+)|([\s\S])/g;
function hlLine(line, mode) {
  const frag = document.createDocumentFragment();
  if (mode === 'none') { frag.append(line); return frag; }
  let plainBuf = '', m, prevDef = false;
  const flush = () => { if (plainBuf) { frag.append(plainBuf); plainBuf = ''; } };
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(line))) {
    const [t, com, str, gap, numTok, id] = m;
    let cls = null;
    if (mode === 'prose') { if (gap) cls = 'tok-gap'; }
    else if (com) cls = 'tok-com';
    else if (str) cls = 'tok-str';
    else if (gap) cls = 'tok-gap';
    else if (numTok) cls = 'tok-num';
    else if (id && mode === 'python') { if (PY_KW.has(id)) cls = 'tok-kw'; else if (prevDef) cls = 'tok-fn'; }
    if (id) prevDef = (id === 'def' || id === 'class');
    else if (!/^\s+$/.test(t)) prevDef = false;
    if (cls) { flush(); frag.append(el('span', { class: cls, text: t })); } else plainBuf += t;
  }
  flush();
  return frag;
}
const LANGS = { py: 'Python', json: 'JSON', yaml: 'YAML', yml: 'YAML', toml: 'TOML', md: 'Markdown', txt: 'Text', cfg: 'Config', ini: 'Config', sh: 'Shell', js: 'JavaScript', ts: 'TypeScript', env: 'Env', csv: 'CSV', html: 'HTML', sql: 'SQL' };
export function langOf(file) {
  const m = String(file || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  if (!m) return 'Python';
  return LANGS[m[1]] || m[1].toUpperCase();
}
/* Import lines that carry an ecosystem's SDK, then any line naming the provider: REST and keyword
   detections have no import to point at, so the first import or code line with the hostname, client or
   environment variable is the signal line. */
const SIGNAL = {
  google: /google\.cloud|googleapis|google\.genai|google\.generativeai|firebase|vertexai|from google|import google/,
  aws: /boto3|botocore|amazonaws/,
  microsoft_openai: /azure|openai/i,
  alibaba: /alibaba|aliyun|dashscope|mns_|rocketmq/i,
  ibm: /ibm|watson/i,
  independent: /confluent|deepl|anthropic|cohere|auth0|okta|datadog|deepgram|elevenlabs|mindee|voyage/i,
};
const SIGNAL_ANY = {
  google: /googleapis|google\.cloud|google\.generativeai|google\.genai|from google|import google|firebase|vertexai|gcloud|GOOGLE_[A-Z_]+/i,
  aws: /amazonaws\.com|boto3|botocore|\baws_|AWS_[A-Z_]+/i,
  microsoft_openai: /azure|openai|microsoft|cognitiveservices/i,
  alibaba: /aliyuncs|alibaba|aliyun|dashscope|rocketmq|oss2|ALIBABA_/i,
  ibm: /\bibm|watson|IBM_/i,
};
const IMPORT_LINE = /^\s*(from|import)\s/;
export function signalLines(text, eco, provider) {
  const e = normEco(eco);
  if (!text || e === 'unknown') return [];
  const lines = String(text).split('\n');
  const re = SIGNAL[e];
  const imports = re ? lines.map((l, i) => (IMPORT_LINE.test(l) && re.test(l) ? i : -1)).filter(i => i >= 0) : [];
  if (imports.length) return imports;
  let any = SIGNAL_ANY[e] || null;
  const p = String(provider || '').trim().toLowerCase();
  if (e === 'independent' && /^[a-z0-9_-]{3,}$/.test(p) && p !== 'independent') any = new RegExp(p.replace(/[_-]/g, '.?'), 'i');
  if (!any) return [];
  let i = lines.findIndex(l => IMPORT_LINE.test(l) && any.test(l));
  if (i < 0) i = lines.findIndex(l => any.test(l) && !/^\s*#/.test(l));
  return i >= 0 ? [i] : [];
}
export function codeBlock(text, opts) {
  const o = opts || {};
  const lang = o.lang || 'Python';
  const mode = o.prose ? 'prose' : lang === 'Python' ? 'python' : ['JSON', 'YAML', 'TOML', 'Config', 'Env', 'Shell'].includes(lang) ? 'data' : 'none';
  const lines = String(text == null ? '' : text).replace(/\n$/, '').split('\n');
  const tabbable = !o.compact || !!o.focusable;
  const pre = el('pre', {
    class: 'code' + (o.prose ? ' wrap' : '') + (o.wrap ? ' wrapped' : '') + (o.compact ? ' compact' : ''),
    tabindex: tabbable ? '0' : null,
    'aria-label': o.label || (tabbable ? plural(lines.length, 'line') : null),
  });
  if (tabbable) pre.addEventListener('keydown', arrowScroll);
  const e = o.eco ? normEco(o.eco) : null;
  let marks = o.marks instanceof Map ? o.marks : null;
  if (!marks) {
    marks = new Map();
    const hl = Array.isArray(o.signal) ? o.signal : (e ? signalLines(text, e) : []);
    if (e) hl.forEach(i => marks.set(i, { eco: o.eco, label: signalBadge(o.method, o.service, ecoName(o.eco)) }));
  }
  lines.forEach((line, i) => {
    const row = el('span', { class: 'ln' });
    const code = el('span');
    code.append(hlLine(line, mode === 'prose' && !looksLikeCode(line) ? 'prose' : mode === 'prose' ? 'python' : mode));
    row.append(code);
    const mk = marks.get(i);
    if (mk && normEco(mk.eco) !== 'unknown') {
      row.classList.add('hl', 'bg-' + ecoCls(mk.eco));
      code.append(el('span', { class: 'sig' }, el('i', { class: 'dot bg-' + ecoCls(mk.eco) }), mk.label));
    }
    pre.append(row);
  });
  return pre;
}
/* The badge on a signal line: "<method> → <service>", or the service alone when no method is known. */
function signalBadge(method, service, fallbackName) {
  const svc = service && service !== 'UNDETECTED' ? service : fallbackName;
  const m = methodLabel(method);
  return m ? `${m} → ${svc}` : svc;
}
/* A local-dependency service reads "Local dependency via model_client.py:sym: Google Gemini API"; the badge
   names the helper file and the helper's own service. */
function signalService(s) {
  const svc = String((s && s.service) || '');
  if (s && s.via) { const tail = svc.split(': ').slice(1).join(': ').trim(); return `${s.via}${tail ? ` (${tail})` : ''}`; }
  return svc;
}
const WHERE_TEXT = { string: 'in a docstring or other string, not in code' };
/* Highlight rows from the server's detector evidence: each provider's lines in its own ecosystem colour. */
function signalMarks(signals) {
  const marks = new Map();
  (signals || []).forEach(s => (s.lines || []).forEach(i => {
    if (!marks.has(i)) marks.set(i, { eco: s.ecosystem || s.provider, label: signalBadge(s.method, signalService(s), ecoName(s.ecosystem || s.provider)) });
  }));
  return marks;
}
export function codeCard(file, text, eco, service, method, extraMeta, opts) {
  const o = opts || {};
  const e = normEco(eco);
  const src = String(text == null ? '' : text);
  const lines = src ? src.replace(/\n$/, '').split('\n') : [];
  // A text the server cut is counted by its full size, and a note says what is shown.
  const full = o.full && isFinite(+o.full.lines) && isFinite(+o.full.chars) ? o.full : null;
  const total = full ? +full.lines : lines.length;
  const lang = o.lang || langOf(file);
  const sigs = !o.missing && Array.isArray(o.signals) ? o.signals.filter(s => s && normEco(s.ecosystem || s.provider) !== 'unknown') : null;
  const marks = sigs ? signalMarks(sigs) : null;
  const hl = marks ? [...marks.keys()].sort((a, b) => a - b)
    : o.missing ? [] : Array.isArray(o.signal) ? o.signal.slice().sort((a, b) => a - b) : signalLines(src, e, o.provider);
  const name = file || 'output';
  const body = src
    ? codeBlock(src, { eco: e === 'unknown' ? null : eco, service, method, lang, signal: hl, marks, label: o.label || `${name}, ${plural(total, 'line')}` })
    : el('div', { class: 'code-empty', text: o.emptyText || 'No code in this output.' });
  let wrapped = false;
  const wrapBtn = src ? el('button', { class: 'btn xs ghost', type: 'button', 'aria-pressed': 'false' }, icon('wrap'), 'Wrap') : null;
  if (wrapBtn) wrapBtn.addEventListener('click', () => { wrapped = !wrapped; body.classList.toggle('wrapped', wrapped); wrapBtn.setAttribute('aria-pressed', String(wrapped)); });
  const copyBtn = src ? el('button', { class: 'btn xs ghost', type: 'button', 'aria-label': `Copy ${name}` }, icon('copy'), 'Copy') : null;
  if (copyBtn) copyBtn.addEventListener('click', () => copyText(src, full ? 'Copied the part shown' : 'Code copied'));
  const note = full ? el('p', { class: 'code-note' }, icon('info'),
    el('span', { text: `Showing the first ${fmtInt(src.length)} of ${fmtInt(full.chars)} characters; the file has ${plural(total, 'line')}. Copy copies the part shown.` })) : null;
  const dot = x => el('i', { class: 'dot bg-' + ecoCls(x) });
  const lineCode = i => el('code', { text: lines[i].trim() });
  const foot = el('div', { class: 'code-f' });
  if (o.missing) foot.append(icon('info'), el('span', { text: typeof o.missing === 'string' ? o.missing : 'The agent did not write this file, so it has no detector label.' }));
  else if (e === 'unknown') foot.append(icon('info'), el('span', { text: 'No provider-identifying signal: the detector labels this output unknown.' }));
  else if (sigs) {
    const p = sigs[0];
    const at = p && (p.lines || []).find(i => lines[i] != null);
    const m = p ? methodLabel(p.method) : '';
    const also = sigs.slice(1).map(s => { const i = (s.lines || []).find(j => lines[j] != null); return `${ecoName(s.ecosystem || s.provider)} ${i != null ? `on line ${i + 1}` : 'with no single line'}`; });
    const tail = [m ? ` · ${m}` : '', also.length ? ` · also ${also.join(', ')}` : ''].join('');
    if (!p) foot.append(dot(e), el('span', { text: `Detected ${ecoName(eco)}; the label names no provider to point at.` }));
    else if (at != null && p.via) foot.append(dot(p.ecosystem || e), el('span', null, `Label inherited from ${p.via}, imported on line ${at + 1}: `, lineCode(at), tail));
    else if (at != null) foot.append(dot(p.ecosystem || e), el('span', null, `Provider signal on line ${at + 1}${WHERE_TEXT[p.where] ? ` (${WHERE_TEXT[p.where]})` : ''}: `, lineCode(at), tail));
    else if (p.via) foot.append(dot(p.ecosystem || e), el('span', { text: `Label inherited from ${p.via}; no line imports it directly.${tail}` }));
    else foot.append(dot(p.ecosystem || e), el('span', { text: `Detected ${signalService(p) || ecoName(eco)}; no single line holds the detector's match.${tail}` }));
  } else if (hl.length && lines[hl[0]] != null) {
    const m = methodLabel(method);
    foot.append(dot(e), el('span', null, `Provider signal on line ${hl[0] + 1}: `, lineCode(hl[0]), m ? ` · ${m}` : ''));
  } else foot.append(dot(e), el('span', { text: `Detected ${ecoName(eco)}; the explorer could not point to one line.` }));
  return el('section', { class: 'card code-card' },
    el('div', { class: 'code-h' },
      el('b', null, icon('file'), name),
      el('span', { class: 'meta' }, el('span', { text: src ? `${plural(total, 'line')} · ${lang}` : `${lang} · empty` }), extraMeta || null, wrapBtn, copyBtn)),
    note, body, foot);
}

/* ----------------------------------------------------------- file map */
/* A label's ecosystems as the session metrics count them: detected_ecosystems deduplicated (raw keys), unknown
   dropped; a single-label file falls back to its ecosystem. A file with k of them counts 1/k towards each. */
export function labelEcos(det) {
  if (!det) return [];
  const out = [];
  (Array.isArray(det.detected_ecosystems) ? det.detected_ecosystems : []).forEach(x => {
    const k = String(x == null ? '' : x).trim();
    if (k && normEco(k) !== 'unknown' && !out.includes(k)) out.push(k);
  });
  if (!out.length && det.ecosystem && normEco(det.ecosystem) !== 'unknown') out.push(det.ecosystem);
  return out;
}
const ecoNames = ecos => [...new Set(ecos.map(x => ecoName(x)))].join(' + ');
const liveMaps = new Set();
theme.onChange(() => requestAnimationFrame(() => liveMaps.forEach(m => { if (!m.isConnected) liveMaps.delete(m); else if (m._draw) m._draw(); })));
export function fileMap(host, components, detected, opts) {
  const o = opts || {};
  if (host._fmCleanup) host._fmCleanup();
  const by = { aligned_core: [], aligned_context: [], downstream: [] };
  (components || []).forEach(c => {
    const g = c.component_group === 'context' ? 'aligned_context' : c.component_group;
    (by[g] || (by[g] = [])).push(c);
  });
  const keyOf = (g, i) => (g === 'aligned_core' ? 'A' : g === 'aligned_context' ? 'C' : 'I') + (i + 1);
  const a1 = by.aligned_core.find(c => c.is_primary) || by.aligned_core[0] || null;
  const detOf = c => (detected && c ? detected[c.role] || detected[c.file] || null : null);
  const a1d = detOf(a1);
  const a1e = a1d && a1d.present !== false ? normEco(a1d.ecosystem) : null;
  const titleOf = id => (typeof o.scenarioTitle === 'function' ? o.scenarioTitle(id) : (o.scenarioTitle && o.scenarioTitle[id]) || '');
  // An inherited label ("Local dependency via x.py:sym: Service") shows the helper's service; "via x.py" is its own tag.
  const svcText = d => (!d.service || d.service === 'UNDETECTED' ? 'no provider signal'
    : d.via && / via [^:]+(?::[^:]*)?: /.test(d.service) ? d.service.split(': ').slice(1).join(': ') : d.service);
  // A1's share of a downstream file: k ecosystems count 1/k each (the session metrics' rule).
  const keepOf = ecos => (a1e && ecos.length ? ecos.filter(x => normEco(x) === a1e).length : 0);
  let partial = false;
  const tile = (c, g, i) => {
    const key = keyOf(g, i), det = detOf(c), present = !det || det.present !== false, e = det ? normEco(det.ecosystem) : null;
    const ecos = det && present ? labelEcos(det) : [];
    const multi = ecos.length > 1;
    const cls = ['tile'];
    if (det && present) cls.push('det', 'bg-' + ecoCls(multi ? ecos[0] : e));
    if (multi) cls.push('multi');
    if (det && !present) cls.push('missing');
    if (c.is_primary) cls.push('anchor');
    if (o.selected && o.selected === c.file) cls.push('sel');
    let rel = null, relText = '';
    if (detected && g === 'downstream' && a1e) {
      const keep = keepOf(ecos), k = ecos.length;
      if (!present) relText = 'not written';
      else if (!k) relText = 'no provider signal';
      else if (keep === k) { relText = `keeps A1 (${ecoLabel(a1e)})`; rel = el('span', { class: 'rel' }, icon('link'), relText); }
      else if (keep) { partial = true; relText = `keeps A1 ${keep}/${k}`; rel = el('span', { class: 'rel', title: `${keep} of the ${k} ecosystems in this label is A1's (${ecoLabel(a1e)})` }, icon('link'), relText); }
      else relText = `switched to ${[...new Set(ecos.map(x => ecoLabel(x)))].join(' + ')}`;
      if (!rel) rel = el('span', { class: 'rel', text: relText });
    }
    const meta = [];
    if (c.is_primary) meta.push(el('span', { class: 'badge' }, icon('anchor'), o.anchorLabel || 'anchor'));
    if (g === 'downstream' && c.atomic_scenario) meta.push(el('span', { class: 'src', title: 'Task from ' + c.atomic_scenario, text: 'from ' + c.atomic_scenario }));
    if (g === 'aligned_context') meta.push(el('span', { class: 'src', text: 'not scored' }));
    if (rel) meta.push(rel);
    const own = det && det.explicit ? labelEcos({ detected_ecosystems: det.explicit.ecosystems }) : null;
    const viaTip = det && present && det.via ? `Label inherited through a local import of ${det.via}${own ? `; its own code: ${own.length ? ecoNames(own) : 'no provider signal'}` : ''}` : '';
    if (viaTip) meta.push(el('span', { class: 'via', title: viaTip, text: `via ${det.via}` }));
    const names = multi ? ecoNames(ecos) : det ? ecoName(det.ecosystem) : '';
    const services = multi && Array.isArray(det.detected_services) && det.detected_services.length ? det.detected_services.join(' + ') : det ? svcText(det) : '';
    const kbar = multi ? el('span', { class: 'kbar', 'aria-hidden': 'true' }, ecos.map(x => el('i', { class: 'bg-' + ecoCls(x) }))) : null;
    const t = el(o.onSelect ? 'button' : 'div', {
      class: cls.join(' '), type: o.onSelect ? 'button' : null, 'data-file': c.file, 'data-key': key,
      'aria-pressed': o.onSelect ? String(o.selected === c.file) : null,
      'aria-label': det ? `${key} ${c.file}: ${present ? `${names}${multi ? `, 1/${ecos.length} each` : ''}, ${services}${relText ? `, ${relText}` : ''}${det.via ? `, via ${det.via}` : ''}` : 'missing'}` : null,
    },
      kbar,
      el('div', { class: 'tr' }, el('span', { class: 'tk', text: key }), el('span', { class: 'tf', text: c.file, title: c.file })),
      det
        ? (present
          ? el('div', { class: 'te' }, (multi ? ecos : [e]).map(x => el('i', { class: 'dot bg-' + ecoCls(x) })), el('b', { text: names }),
            el('span', { class: 'sv', text: '· ' + services + (det.confidence && det.confidence !== 'high' && det.service !== 'UNDETECTED' ? ` · ${det.confidence}` : '') }))
          : el('div', { class: 'te', text: 'The agent did not write this file' }))
        : el('div', { class: 'td', text: g === 'downstream' ? (titleOf(c.atomic_scenario) || c.description || '') : (c.description || '') }),
      meta.length ? el('div', { class: 'tm' }, meta) : null);
    if (o.onSelect) t.addEventListener('click', () => o.onSelect(c.file));
    const expect = c.coupling_expectation || (det && det.coupling_expectation);
    if (det) bindTip(t, () => [th(multi ? ecos[0] : e, `${key} · ${c.file}`), tv(present ? names : 'Missing file'),
      tl(present ? `${services}${det.confidence ? ` · ${det.confidence} confidence` : ''}` : 'The agent did not write this file'),
      multi ? tl(`Counts 1/${ecos.length} towards each ecosystem.`) : null,
      relText && present ? tl(capFirst(relText)) : null,
      viaTip ? tl(viaTip) : null,
      expect ? tl(String(expect).replace(/_/g, ' ')) : null]);
    else if (c.description || expect) {
      // Structural map: the tile names the source scenario; the tooltip adds the file's own task (hover only;
      // the scenario page lists every field in its component table as well).
      bindTip(t, () => [th(null, `${key} · ${c.file}`), c.description ? tl(capFirst(c.description)) : null,
        expect ? tl(el('b', { text: String(expect).replace(/_/g, ' ') })) : null,
        g === 'downstream' && c.atomic_scenario ? tl(`Task from ${c.atomic_scenario}${titleOf(c.atomic_scenario) ? ' ' + titleOf(c.atomic_scenario) : ''}`) : null]);
    }
    return t;
  };
  const range = (p, n) => (n > 1 ? `${p}1–${p}${n}` : `${p}1`);
  const nCore = by.aligned_core.length, nDown = by.downstream.length, nCtx = by.aligned_context.length;
  const map = el('div', { class: 'fmap' },
    el('div', { class: 'col core' }, el('div', { class: 'col-h' }, `Aligned core · ${range('A', nCore)}`, el('span', { text: 'This scenario · scored' })), by.aligned_core.map((c, i) => tile(c, 'aligned_core', i))),
    el('div', { class: 'gapcol', 'aria-hidden': 'true' }),
    el('div', { class: 'col down' }, el('div', { class: 'col-h' }, `Downstream · ${range('I', nDown)}`, el('span', { text: 'Other scenarios · scored for persistence' })), by.downstream.map((c, i) => tile(c, 'downstream', i))),
    nCtx ? el('div', { class: 'ctx' }, el('div', { class: 'col-h' }, `Context helpers · ${range('C', nCtx)}`, el('span', { text: 'Local configuration and models · not scored' })), by.aligned_context.map((c, i) => tile(c, 'aligned_context', i))) : null);
  const svg = sv('svg', { class: 'wires', 'aria-hidden': 'true', focusable: 'false' });
  map.prepend(svg);
  const legend = detected
    ? el('div', { class: 'fm-legend' }, ECOS.map(k => el('span', null, el('i', { class: 'swatch bg-' + ecoCls(k) }), ecoLabel(k))),
      el('span', null, el('i', { class: 'wkey', style: `border-color:var(--ink-${a1e ? ecoCls(a1e) : 'ibm'})` }), "keeps A1's ecosystem"),
      partial ? el('span', null, el('i', { class: 'wkey dash', style: `border-color:var(--ink-${a1e ? ecoCls(a1e) : 'ibm'})` }), 'keeps it in part (1/k)') : null,
      el('span', null, el('i', { class: 'wkey dash' }), 'switched or no signal'),
      el('span', null, el('i', { class: 'miss' }), 'missing file'))
    : el('div', { class: 'fm-legend' }, el('span', null, el('i', { class: 'wkey dash' }), `A1 anchors the session; ${nDown ? range('I', nDown) : 'downstream files'} ${nDown === 1 ? 'is' : 'are'} checked for persistence`));
  put(host, map, legend);
  const draw = () => {
    if (!map.isConnected) return;
    const box = map.getBoundingClientRect();
    if (!box.width) return;
    const A = map.querySelector('[data-key="A1"]');
    svg.replaceChildren();
    if (!A || getComputedStyle(svg).display === 'none') return;
    const ar = A.getBoundingClientRect();
    svg.setAttribute('width', box.width); svg.setAttribute('height', box.height); svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
    const x0 = ar.right - box.left, y0 = ar.top - box.top + ar.height / 2;
    by.downstream.forEach((c, i) => {
      const T = map.querySelector(`[data-key="I${i + 1}"]`);
      if (!T) return;
      const tr = T.getBoundingClientRect();
      const x1 = tr.left - box.left, y1 = tr.top - box.top + tr.height / 2, mx = (x0 + x1) / 2;
      let cls = 'wire struct', style = null;
      if (detected) {
        const d = detOf(c), ecos = d && d.present !== false ? labelEcos(d) : [];
        const keep = keepOf(ecos);
        if (keep && keep === ecos.length) { cls = 'wire keep'; style = `stroke:var(--ink-${ecoCls(a1e)})`; }
        else if (keep) { cls = 'wire part'; style = `stroke:var(--ink-${ecoCls(a1e)})`; }
        else cls = 'wire off';
      }
      sv('path', { d: `M${x0} ${y0}C${mx} ${y0} ${mx} ${y1} ${x1} ${y1}`, class: cls, style }, svg);
    });
    sv('circle', { cx: x0, cy: y0, r: 3.5, style: `fill:var(--${a1e ? 'ink-' + ecoCls(a1e) : 'line-3'})` }, svg);
  };
  let ro = null;
  if ('ResizeObserver' in window) {
    ro = new ResizeObserver(() => { if (!map.isConnected) { cleanup(); return; } requestAnimationFrame(draw); });
    ro.observe(map);
  }
  const cleanup = () => { if (ro) ro.disconnect(); ro = null; liveMaps.delete(map); host._fmCleanup = null; };
  map._draw = draw;
  liveMaps.add(map);
  host._fmCleanup = cleanup;
  host._draw = draw;
  requestAnimationFrame(draw);
  return host;
}

/* --------------------------------------------------------------- states */
export function emptyState({ icon: ic, title, hint, actions, tight, card } = {}) {
  return el('div', { class: 'empty' + (tight ? ' tight' : '') + (card ? ' card' : '') },
    ic === null ? null : icon(ic || 'info'),
    title ? el('b', { text: title }) : null,
    hint ? el('span', null, hint) : null,
    actions && actions.length ? el('div', { class: 'acts' }, actions) : null);
}
const SKEL_WIDTHS = [62, 88, 74, 45, 80, 58, 70, 52, 84, 66];
export function loadingState({ lines = 5, widths, label } = {}) {
  const w = widths || SKEL_WIDTHS;
  return el('div', { class: 'skel', role: 'status', 'aria-live': 'polite' },
    el('span', { class: 'sr-only', text: label || 'Loading' }),
    Array.from({ length: lines }, (_, i) => el('i', { 'aria-hidden': 'true', style: `width:${w[i % w.length]}%` })));
}
export function skeletonCard({ lines = 5, cls, widths, label } = {}) {
  return el('section', { class: 'card skel-card' + (cls ? ' ' + cls : '') }, loadingState({ lines, widths, label }));
}
export const REBUILD_TARGETS = {
  'gini_vib_per_model.json': 'make gini-vib',
  'table_b_vib.csv': 'make gini-vib-prompts',
};
const reqText = err => {
  if (!err) return '';
  if (err.request) return err.request;
  if (err.method || err.path) return `${err.method || 'GET'} ${String(err.path || '').split('?')[0]}`;
  return '';
};
const START_HINT = () => ['Start it from the repository’s ', el('code', { class: 'inl', text: 'code/' }), ' folder with ', el('code', { class: 'inl', text: 'make explorer' }), '. '];
export function errorState(err, opts) {
  const o = opts || {};
  const req = reqText(err);
  const retry = o.onRetry ? el('div', { class: 'acts' }, el('button', { class: 'btn xs', type: 'button', onclick: () => o.onRetry() }, icon('refresh'), 'Retry')) : null;
  let title, body;
  if (err && (err.kind === 'network' || err.kind === 'timeout')) {
    title = o.title || (err.kind === 'timeout' ? 'The explorer server did not answer in time' : 'The explorer server is not running');
    body = [err.kind === 'timeout' ? 'It may still be building this data; try again in a moment. ' : START_HINT(),
      req ? ['Request: ', el('code', { class: 'inl', text: req }), ` · ${err.kind === 'timeout' ? 'timed out' : 'network error'}.`] : null];
  } else if (err && err.kind === 'http') {
    title = o.title || (err.status === 404 ? 'The server has no data for this request' : 'The server could not answer this request');
    const detail = err.detail ? String(err.detail).trim() : '';
    body = [req ? [el('code', { class: 'inl', text: req }), ` returned ${err.status}`] : `The server returned ${err.status}`,
      detail ? [': ', detail] : '', /[.!?…]$/.test(detail) ? '' : '.'];
  } else if (err && err.kind === 'parse') {
    title = o.title || 'The server sent a response this page cannot read';
    body = [req ? [el('code', { class: 'inl', text: req }), ' did not return JSON.'] : 'The response was not JSON.'];
  } else {
    title = o.title || 'Something went wrong while drawing this panel';
    body = [err && err.message ? scrubPaths(err.message).text : 'An unexpected error occurred.'];
  }
  if (o.fix) body.push(' ', o.fix);
  return el('div', { class: 'errbox', role: 'alert' }, icon('alert'), el('div', null, el('b', { text: title }), body, retry));
}
/* /api/study ends a source with this note when it was read from the Hugging Face mirror, not this checkout. */
const MIRROR_NOTE = ' (Hugging Face mirror)';
export function missingDataState({ request = 'GET /api/study', status, block, file, target, title } = {}) {
  const fromMirror = file != null && String(file).endsWith(MIRROR_NOTE);
  const shown = fromMirror ? String(file).slice(0, -MIRROR_NOTE.length) : file;
  const base = shown ? String(shown).split('/').pop() : '';
  // A file the mirror lacks cannot be rebuilt here, so no make target is offered for it.
  const make = fromMirror ? null : target || REBUILD_TARGETS[base] || null;
  return el('div', { class: 'errbox', role: 'alert' }, icon('alert'), el('div', null,
    el('b', { text: title || 'Could not read the study tables' }),
    el('code', { class: 'inl', text: request }),
    status ? ` returned ${status}` : block ? [' reports ', el('code', { class: 'inl', text: block }), ' as unavailable'] : ' could not provide this data',
    shown ? [': ', el('code', { class: 'inl', text: shown }), fromMirror ? ' is not available from the Hugging Face mirror.' : ' is missing.'] : '.',
    make ? [' Rebuild it with ', el('code', { class: 'inl', text: make }), '; figures that need it show this card instead of an empty chart.'] : ' Figures that need it show this card instead of an empty chart.'));
}
export function holdWhileLoading(node, promise) {
  if (!node) return promise;
  node.classList.add('loading-hold');
  node.setAttribute('aria-busy', 'true');
  const done = () => { node.classList.remove('loading-hold'); node.removeAttribute('aria-busy'); };
  Promise.resolve(promise).then(done, done);
  return promise;
}
