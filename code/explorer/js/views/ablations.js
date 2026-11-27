/* =====================================================================
   views/ablations.js: the Ablations view, #/ablations and #/ablations/<key>.

   Data, all live from the local server:
     GET /api/ablations          the ten ablations: kind, concern, paper reference, runs, campaign coverage,
                                 the headline Markdown (results) and the derived files (tables)
     GET /api/ablations/table    one derived file, shown in the inline viewer (md rendered, csv as a table,
                                 json pretty-printed, tex/txt as text, each with Copy)
     GET /api/study              display names and ecosystems, and the prompt-format VIB figure
     GET /api/runs               the run ids behind each "Open" link to Generations
     GET /api/results            the Agents SDK run's sessions per model (the agent-runtime caption)
     GET /api/ablations/file-order   a campaign's cells as their files in generation order (the "File order"
                                 section of the four campaign pages, views/file_strips.js)
   #/ablations shows the list and the first ablation of the current filter; #/ablations/<key> names one.
   The kind filter lives in the URL (?kind=config | campaign | re-analysis) and changes it with replace.
   Every number on the page comes from those responses; derived ones (sign agreement, counts) are
   computed here. Untrusted text (Markdown, file contents) is built with textContent only.
   ===================================================================== */
import {
  el, sv, put, icon, $$, MINUS, scale, num, pp, ppv, ppUnit, pctv, fixed, ci, sigOf, fmtInt, fmtBytes, plural,
  deriveStudy, ecoCls, ecoLabel, SHORT_NAMES, tipHide, th, tv, tl, bindHL, legendItem, dataTable,
  renderMd, inlineMd, onResize, copyText, segmented, debounce, numWord, andList, uid, lineCount, trueMinus, scrubPaths,
  breakable, hashWith,
} from '../core.js';
import {
  chip, figureCard, emptyState, loadingState, errorState, missingDataState, holdWhileLoading, codeBlock,
} from '../components.js';
import { whisker, point, hitArea, shortControls } from '../charts.js';
import { fileOrderSection } from './file_strips.js';

/* ------------------------------------------------------------ constants */
const KINDS = [
  { kind: 'all', slug: '', label: 'All' },
  { kind: 'config variant', slug: 'config', label: 'Config variant' },
  { kind: 'campaign', slug: 'campaign', label: 'Campaign' },
  { kind: 're-analysis', slug: 're-analysis', label: 'Re-analysis' },
];
const kindOfSlug = s => (KINDS.find(k => k.slug && k.slug === String(s || '').trim().toLowerCase()) || KINDS[0]).kind;
const slugOfKind = k => (KINDS.find(x => x.kind === k) || KINDS[0]).slug;
const kindCls = k => (k === 'config variant' ? 'k-config' : k === 'campaign' ? 'k-campaign' : 'k-re');
const countWord = n => (n ? numWord(n, true) : 'No');
const STACKED = '(max-width: 1080px)';
const CODE_PREVIEW_LINES = 400;   // longer files render this many lines first, then "Show all"
const CODE_HIGHLIGHT_MAX = 2500;  // beyond this many lines the viewer skips token highlighting
const CSV_PREVIEW_ROWS = 200;
const TYPE_LABEL = { md: 'Markdown', csv: 'CSV', json: 'JSON', tex: 'LaTeX', txt: 'Text' };

/* ---------------------------------------------------------------- state */
const ST = {
  ctx: null, api: null,
  data: null, error: null, loading: null,
  S: null, studyErr: null, runIndex: null,
  kind: 'all', urlKey: null, shownKey: null, listSig: null, items: new Map(),
  parts: [], query: new URLSearchParams(),
  pendingFocus: false, announced: false,
};
const R = {}; // DOM references

/* --------------------------------------------------------- small helpers */
const plainMd = s => String(s == null ? '' : s).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\*([^*\s][^*]*)\*/g, '$1');
const numOf = s => num(String(s == null ? '' : s).replace(MINUS, '-').replace(/[^\d.+\-eE]/g, ''));
const normName = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const extOf = name => ((String(name || '').match(/\.([a-z0-9]+)$/i) || [])[1] || '').toLowerCase();
const isModified = e => e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
const delay = ms => new Promise(r => setTimeout(r, ms));
/* Derived files may carry absolute local paths (an evaluator report prints where its run lived): the page
   never shows one (core.scrubPaths cuts each back to the repository's top-level folder). */
const scrub = s => scrubPaths(s).text;

function modelName(id) {
  if (ST.S) return ST.S.name(id);
  return SHORT_NAMES[id] || id || '';
}
const modelAff = id => (ST.S ? ST.S.aff(id) : null);
function idFromName(name) {
  const n = normName(name);
  if (!n) return null;
  if (ST.S) {
    for (const [id, m] of ST.S.models) {
      if (normName(id) === n || normName(m.display_name) === n || normName(SHORT_NAMES[id]) === n) return id;
    }
  }
  return null;
}
/* Every Markdown pipe table of a text, in order: [{ head, rows }] with ** and ` removed from the cells. */
function mdTables(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim().replace(/\*\*|`/g, ''));
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\|/.test(lines[i])) continue;
    const rows = [];
    for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(lines[i]);
    out.push({ head: cells(rows[0]), rows: rows.slice(1).filter(r => !/^\s*\|?\s*:?-{3,}/.test(r)).map(cells) });
  }
  return out;
}
const firstTable = md => mdTables(md)[0] || null;
function relTo(path, root) {
  const p = String(path || ''), r = String(root || '').replace(/\/+$/, '');
  return r && p.startsWith(r + '/') ? p.slice(r.length + 1) : p;
}
function commonDir(paths) {
  const dirs = paths.map(p => String(p).split('/').slice(0, -1));
  if (!dirs.length) return '';
  const out = [];
  for (let i = 0; i < dirs[0].length; i++) {
    const s = dirs[0][i];
    if (dirs.every(d => d[i] === s)) out.push(s); else break;
  }
  return out.length ? out.join('/') + '/' : '';
}
function section(title, right, ...kids) {
  const id = uid('ab-s');
  return el('section', { class: 'ab-sec', 'aria-labelledby': id },
    el('div', { class: 'sub-h' }, el('h3', { id, text: title }), right || null),
    ...kids);
}
const kindMarker = k => el('span', { class: 'ab-kind ' + kindCls(k) }, el('i', { 'aria-hidden': 'true' }), k);
function runsChipText(a) {
  if (a.runs.length) return plural(a.runs.length, 'run');
  return a.kind === 're-analysis' ? 'reuses the main runs' : 'no runs on disk';
}
function listTag(a) {
  if (a.paper_ref) return a.paper_ref;
  if (a.runs.length) return plural(a.runs.length, 'run');
  return a.kind === 're-analysis' ? 'existing runs' : 'no runs';
}
function hrefFor(key, kind) {
  const slug = kind && kind !== 'all' ? slugOfKind(kind) : '';
  return '#/ablations' + (key ? '/' + encodeURIComponent(key) : '') + (slug ? '?kind=' + slug : '');
}
/* "#/generations/agentic?run=a/b&model=m": the slashes in run ids stay readable in the hash. */
const genHref = (mode, params) => hashWith(`#/generations/${mode}`, params);

/* -------------------------------------------------------------- loading */
function ensureData(fresh) {
  if (ST.data && !fresh) return Promise.resolve(ST.data);
  if (ST.loading && !fresh) return ST.loading;
  const api = ST.api;
  const opts = fresh ? { fresh: true } : undefined;
  const studyP = api.study(opts).then(raw => { ST.S = deriveStudy(raw); ST.studyErr = null; }, err => { ST.S = null; ST.studyErr = err; });
  const runsP = api.runs(opts).then(d => { ST.runIndex = new Map(((d && d.runs) || []).map(r => [r.run_id, r])); }, () => { ST.runIndex = null; });
  const p = api.ablations(opts).then(async d => {
    if (!d || !Array.isArray(d.ablations)) throw new Error('GET /api/ablations answered without an ablation list.');
    // Names, ecosystems and run ids usually arrive together with the list; never wait on them for long.
    await Promise.race([Promise.allSettled([studyP, runsP]), delay(8000)]);
    d.ablations.forEach(a => { a.runs = Array.isArray(a.runs) ? a.runs : []; a.tables = Array.isArray(a.tables) ? a.tables : []; });
    ST.data = d; ST.error = null;
    return d;
  });
  ST.loading = p;
  p.then(() => { if (ST.loading === p) ST.loading = null; }, err => { if (ST.loading === p) ST.loading = null; ST.error = err; });
  // If the study arrives after the first render (slow first start), redraw the open detail with real names.
  studyP.then(() => { if (ST.data && ST.shownKey && ST.S) { const a = byKey(ST.shownKey); if (a) renderDetail(a, true); } });
  return p;
}
const byKey = k => (ST.data ? ST.data.ablations.find(a => a.key === k) : null);

/* ------------------------------------------------------------- page head */
/* The page head is the same before and after the list arrives (the package's default folders and no count first,
   then the served values), and the kind chips are there from the start, so nothing below it moves on load. */
const DEFAULT_ROOTS = { runs: 'outputs/runs/', campaigns: 'outputs/ablations/' };
function headCopy(n, cfg, camp) {
  return [`${n == null ? 'The' : countWord(n)} ${n === 1 ? 'robustness check' : 'robustness checks'}: the concern each answers, the runs behind it, and its headline table. The paper's appendix reports the config variants and re-analyses; the campaigns are not in the paper. `,
    'Config variants live under ', el('span', { class: 'mono', text: cfg }),
    camp ? [', campaigns under ', el('span', { class: 'mono', text: camp })] : '',
    '; re-analyses reuse the main runs.'];
}
function renderHead() {
  const all = ST.data.ablations;
  const cfg = String(ST.data.runs_root || 'outputs/runs').replace(/\/*$/, '/');
  const camp = commonDir(all.filter(a => a.kind === 'campaign' && a.run_root).map(a => a.run_root));
  put(R.sub, headCopy(all.length, cfg, camp));
}
const kindCount = (all, kind) => (kind === 'all' ? all.length : all.filter(a => a.kind === kind).length);
/* The kind chips; before the list arrives (all = null) they are disabled and their counts empty. */
function buildFilter(all) {
  R.filterBtns = KINDS.map(k => {
    const n = all ? kindCount(all, k.kind) : null;
    const b = el('button', { class: 'fchip', type: 'button', 'aria-pressed': String(k.kind === ST.kind), 'data-kind': k.kind, disabled: n ? null : true },
      k.label, el('span', { class: 'c', text: n == null ? '' : String(n) }));
    b.addEventListener('click', () => setKind(k.kind));
    return b;
  });
  put(R.filter, R.filterBtns);
}
function renderFilter() {
  const all = ST.data.ablations;
  if (!R.filterBtns) buildFilter(all);
  R.filterBtns.forEach(b => {
    const n = kindCount(all, b.dataset.kind);
    b.querySelector('.c').textContent = String(n);
    b.disabled = !n;
    b.setAttribute('aria-pressed', String(b.dataset.kind === ST.kind));
  });
}
function setKind(kind) {
  if (!ST.data || kind === ST.kind) return;
  const cur = ST.urlKey ? byKey(ST.urlKey) : null;
  const keep = cur && (kind === 'all' || cur.kind === kind);
  ST.ctx.navigate(hrefFor(keep ? cur.key : null, kind), { replace: true });
}

/* ------------------------------------------------------------------ list */
function listItem(a) {
  const tag = listTag(a);
  const item = el('a', { class: 'ab-item', href: hrefFor(a.key, ST.kind), 'data-key': a.key, 'aria-label': `${a.title}, ${a.kind}, ${tag}` },
    el('span', { class: 'ab-ik' }, kindMarker(a.kind), el('span', { class: 'tag', text: tag })),
    el('b', { text: a.title }),
    a.concern ? el('span', { class: 'ab-ip', text: plainMd(scrub(a.concern)) }) : null);
  item.addEventListener('click', e => { if (!isModified(e)) ST.pendingFocus = true; });
  return item;
}
function renderList(shown, curKey, exact) {
  R.list.hidden = false;
  R.layout.classList.remove('ab-solo');
  const sig = ST.kind + '#' + shown.map(a => a.key).join('|');
  if (ST.listSig !== sig) {
    ST.listSig = sig;
    ST.items = new Map();
    put(R.list, shown.length
      ? shown.map(a => { const n = listItem(a); ST.items.set(a.key, n); return n; })
      : emptyState({ icon: 'filter', title: 'No ablation of this kind', hint: `Choose All to see all ${numWord(ST.data.ablations.length)} checks.`, tight: true, card: true }));
  }
  ST.items.forEach((n, k) => {
    if (k === curKey) n.setAttribute('aria-current', exact ? 'page' : 'true'); else n.removeAttribute('aria-current');
  });
  const cur = ST.items.get(curKey);
  requestAnimationFrame(() => { if (cur) revealInList(cur); listFades(); });
}
/* The sticky list scrolls on its own (like the scenario rail): bring the current card into view inside it,
   only as far as needed, never by moving the page; fade the edges where more cards are hidden. */
function revealInList(item) {
  const box = R.list;
  if (box.scrollHeight <= box.clientHeight + 1) return;
  const b = box.getBoundingClientRect(), r = item.getBoundingClientRect(), pad = 44;
  if (r.bottom > b.bottom - pad) box.scrollTop += r.bottom - (b.bottom - pad);
  else if (r.top < b.top + pad) box.scrollTop -= (b.top + pad) - r.top;
}
function listFades() {
  const box = R.list;
  const scrollable = box.scrollHeight > box.clientHeight + 1;
  box.classList.toggle('fade-t', scrollable && box.scrollTop > 2);
  box.classList.toggle('fade-b', scrollable && box.scrollTop + box.clientHeight < box.scrollHeight - 2);
}

/* ----------------------------------------------------------- detail */
function coverageChip(c) {
  const text = c.complete
    ? `${fmtInt(c.covered)} of ${fmtInt(c.expected)} planned cells${c.extra ? ` · +${fmtInt(c.extra)} retained` : ''}`
    : `${fmtInt(c.covered)} of ${fmtInt(c.expected)} planned cells · ${fmtInt(c.missing)} missing`;
  return chip(text, { icon: c.complete ? 'check' : 'alert', cls: 'ab-cov' + (c.complete ? '' : ' gap'), title: 'Cells on disk across every pass of this campaign' });
}
function renderDetail(a, refresh) {
  const changed = ST.shownKey !== a.key;
  ST.shownKey = a.key;
  tipHide();
  const isRe = a.kind === 're-analysis';
  R.title = el('h2', { class: 'ab-h2', id: 'ab-title', tabindex: '-1', text: a.title });
  const head = el('div', { class: 'ab-dh' }, kindMarker(a.kind),
    a.paper_ref ? chip(a.paper_ref) : null,
    chip(runsChipText(a)),
    a.coverage ? coverageChip(a.coverage) : null);
  const callout = a.concern
    ? el('div', { class: 'ab-callout' }, el('b', { text: isRe ? 'Method note.' : 'What it checks.' }), ' ', inlineMd(scrub(a.concern)))
    : null;
  const figs = figSpecs(a.key).map((F, i) => buildFigure(a, F, i)).filter(Boolean);
  // Campaign pages: every cell's files in generation order, after the headline (views/file_strips.js).
  const order = a.kind === 'campaign'
    ? fileOrderSection(a, { api: ST.api, study: () => ST.S, modelName, genHref })
    : null;
  put(R.detail, head, R.title, callout, figs.map(f => f.node), headlineSection(a), order ? order.node : null,
    a.kind !== 're-analysis' ? runsSection(a) : null, filesSection(a));
  figs.forEach(f => { if (f.after) f.after(); });
  if (order) order.after();
  if (changed && !refresh) {
    if (ST.announced) R.live.textContent = `Showing ${a.title}, ${a.kind}.`;
    ST.announced = true;
  }
}
function renderUnknown(key) {
  ST.shownKey = null;
  const first = ST.data.ablations[0];
  put(R.detail, el('h2', { class: 'sr-only', id: 'ab-title', text: 'Unknown ablation' }), emptyState({
    icon: 'search', title: 'No ablation with this key',
    hint: [el('code', { class: 'inl', text: String(key) }), ' is not one of the ablations that GET /api/ablations lists.'],
    actions: first ? [el('a', { class: 'btn sm', href: hrefFor(first.key, 'all') }, `Open ${first.title}`, icon('arrow'))] : [],
  }));
}
function renderLoadError(err) {
  ST.shownKey = null;
  R.list.hidden = true;
  R.layout.classList.add('ab-solo');
  put(R.filter);
  R.filterBtns = null;
  ST.listSig = null;
  put(R.detail, el('h2', { class: 'sr-only', id: 'ab-title', text: 'The ablations could not be loaded' }), errorState(err, {
    title: err && err.kind === 'network' ? null : 'Could not read the ablations',
    onRetry: () => holdWhileLoading(R.detail, ensureData(true).then(() => view.show(ST.parts, ST.query, ST.ctx, ST.ctx.nav ? ST.ctx.nav() : undefined), e => renderLoadError(e))),
  }));
}
function focusDetail() {
  if (!R.title || !matchMedia(STACKED).matches) return;
  R.title.focus({ preventScroll: true });
  R.detail.scrollIntoView({ block: 'start' });
}

/* ------------------------------------------------------------ headline */
function headlineSection(a) {
  const r = a.results;
  if (!r || !r.markdown) {
    return section('Headline', null, emptyState({
      icon: 'file', title: 'No result write-up', tight: true,
      hint: ['No summary.md or headline.md under ', el('code', { class: 'inl', text: `outputs/tables/${a.key}/` }), '.'],
    }));
  }
  const md = scrub(String(r.markdown).replace(/^﻿/, ''));
  const m = md.match(/^Derived from (.+?)\.\s*$/m);
  const body = m ? md.replace(m[0], '') : md;
  const right = m ? el('span', null, 'Derived from ', inlineMd(m[1])) : el('span', { class: 'mono', text: r.path || '' });
  const node = renderMd(body, { fracBullets: /\bVIB\b/.test(body) });
  node.classList.add('ab-md');
  demoteHeadings(node);
  nameTables(node, a.title);
  minusProse(node);
  return section('Headline', right, node);
}
/* The prose prints a negative number with a true minus, as the tables do: core.trueMinus on every text outside code
   and tables (numbers only, so hyphenated words keep their hyphen). */
function minusProse(root) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: t => (t.parentElement && t.parentElement.closest('code, pre, table') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    const v = trueMinus(t.nodeValue);
    if (v !== t.nodeValue) t.nodeValue = v;
  }
}
/* A hidden caption on each Markdown table (the ablation, the heading above the table, its number), so tables that
   scroll sideways become regions with distinct names. */
function nameTables(root, title) {
  const tables = $$('table', root);
  tables.forEach((t, i) => {
    if (t.querySelector('caption')) return;
    let h = null;
    for (let n = t.closest('.tbl-wrap') || t; n && !h; n = n.previousElementSibling) if (/^H[1-6]$/.test(n.tagName)) h = n;
    const what = h ? h.textContent.trim() : 'table';
    t.prepend(el('caption', { class: 'sr-only', text: `${title}: ${what}${tables.length > 1 ? ` (table ${i + 1} of ${tables.length})` : ''}` }));
  });
}
/* Markdown ## headings sit inside the "Headline" h3 section: render them as h4 to keep the outline.
   (Wide tables get their keyboard-reachable scroll frame and note from core.dataTable / renderMd.) */
function demoteHeadings(root) {
  $$('h1, h2, h3', root).forEach(h => {
    const n = el('h4', { class: 'ab-mdh' });
    while (h.firstChild) n.append(h.firstChild);
    h.replaceWith(n);
  });
}
/* A file shown in the viewer sits inside the "Derived files" h3 section: its own headings move three levels down
   (h1 to h4, h2 to h5, deeper to h6), so the page keeps one h1 and the file keeps its outline. */
function shiftHeadings(root, by) {
  $$('h1, h2, h3, h4, h5, h6', root).forEach(h => {
    const n = el('h' + Math.min(6, Number(h.tagName.slice(1)) + by), { class: h.getAttribute('class') || null });
    while (h.firstChild) n.append(h.firstChild);
    h.replaceWith(n);
  });
}

/* ---------------------------------------------------------------- runs */
function runTarget(r, a) {
  const cands = a.kind === 'campaign' ? ['ablations/' + r.run_id, r.run_id] : [r.run_id, 'ablations/' + r.run_id];
  let id, mode;
  if (ST.runIndex) {
    const hit = cands.map(c => ST.runIndex.get(c)).find(Boolean);
    if (!hit) return null;
    id = hit.run_id;
    mode = hit.has_direct && !hit.has_agentic ? 'direct' : 'agentic';
  } else {
    id = cands[0];
    mode = r.kind === 'direct' ? 'direct' : 'agentic';
  }
  return { id, mode, href: genHref(mode, { run: id, model: firstModel(r.models) }) };
}
/* The run's first model in the paper's model order (registry study_order), so the list opens non-empty. */
function firstModel(models) {
  const list = (models || []).slice();
  if (!list.length) return null;
  if (ST.S) {
    const ord = id => { const m = ST.S.models.get(id); return m && m.study_order != null ? +m.study_order : 999; };
    list.sort((x, y) => ord(x) - ord(y));
  }
  return list[0];
}
function runCell(r, root) {
  const rel = relTo(r.path, root);
  const cut = rel.lastIndexOf('/');
  const leaf = cut >= 0 ? rel.slice(cut + 1) : rel;
  // Break the folders only at "/", and a run name at "_" only when it is too long for one line of the column.
  return el('span', { class: 'ab-run', title: r.path },
    cut >= 0 ? breakable(rel.slice(0, cut + 1), '/', 'ab-dir') : null,
    breakable(leaf, leaf.length > 24 ? '_' : '', 'ab-leaf'));
}
function openCell(r, a) {
  const t = runTarget(r, a);
  if (!t) return el('span', { class: 'ab-noopen', title: 'GET /api/runs does not list this run', text: 'not served' });
  return el('a', { class: 'btn xs', href: t.href, 'aria-label': `Open ${relTo(r.path, a.run_root)} in Generations` }, 'Open', icon('arrow'));
}
const openHead = () => el('span', { class: 'sr-only', text: 'Open in Generations' });
const chipsOf = (list, cls) => el('span', { class: 'ab-chips' }, (list || []).map(m => el('span', { class: 'mono-chip' + (cls ? ' ' + cls : ''), text: m })));
const ROLE_SHORT = { 'generation pass': 'generation', 'completion pass': 'completion', 'single pass': 'single pass' };
/* Label every cell (the stacked layout prints the label) and give each column a class. */
function labelCells(wrap, head, classes) {
  $$('tbody tr', wrap).forEach(tr => Array.from(tr.children).forEach((td, i) => {
    td.dataset.label = head[i] || '';
    if (classes[i]) td.classList.add(...classes[i].split(' '));
  }));
  return wrap;
}
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
/* When every run has the same models they are listed once above the table, which then has no Models column. */
function sharedModelList(a) {
  const first = (a.runs[0] && a.runs[0].models) || [];
  return a.runs.length >= 2 && first.length && a.runs.every(r => sameSet(r.models || [], first)) ? first : null;
}
const sharedModels = (a, models) => el('div', { class: 'ab-shared' },
  el('span', { class: 'ab-shl', text: a.runs.length === 2 ? 'Models, both runs' : `Models, all ${plural(a.runs.length, 'run')}` }), chipsOf(models));
function runsSection(a) {
  const root = a.run_root || '';
  const right = root ? el('span', { class: 'mono' }, breakable(root.replace(/\/*$/, '/'), '/_')) : null;
  if (!a.runs.length) {
    return section('Runs', right, emptyState({ icon: 'folder', title: 'No runs on disk', tight: true, hint: 'GET /api/ablations found no run directory for this ablation.' }));
  }
  if (a.kind === 'campaign') {
    const head = ['Run', 'Grid', 'Cells on disk / planned', 'Retained attempts', openHead()];
    const rows = a.runs.map(r => {
      const role = ROLE_SHORT[r.role] || r.role || '';
      const run = el('div', { class: 'ab-runcell' }, runCell(r, root),
        el('span', { class: 'ab-role' }, role ? el('b', { text: role }) : null,
          r.timeout ? `${role ? ' · ' : ''}timeout ${fmtInt(r.timeout)} s` : ''));
      const grid = el('div', { class: 'ab-grid' },
        chipsOf(r.models),
        chipsOf(r.conditions, 'ab-cond'),
        el('span', { class: 'ab-gs', text: `${plural((r.models || []).length, 'model')} × ${plural((r.conditions || []).length, 'condition')} × ${plural(r.scenarios || 0, 'scenario')}` }));
      return [run, grid, `${fmtInt(r.on_disk)} / ${fmtInt(r.planned)}`, fmtInt(r.retained || 0), openCell(r, a)];
    });
    const tbl = labelCells(dataTable(head, rows, [2, 3], { cls: 'ab-runs camp', caption: `Generation passes of ${a.title}` }),
      ['Run', 'Grid', 'Cells on disk / planned', 'Retained attempts', ''], ['ab-c-run', 'ab-c-wide ab-c-grid', 'ab-c-cells', 'ab-c-ret', 'ab-c-act']);
    $$('thead th', tbl)[1].title = 'Models × conditions × scenarios planned for this pass';
    return section('Runs', right, coverageNote(a), tbl);
  }
  const shared = sharedModelList(a);
  const cols = [['Run', 'ab-c-run', r => runCell(r, root)], ['Kind', 'ab-c-kind', r => r.kind || ''],
    shared ? null : ['Models', 'ab-c-models', r => chipsOf(r.models)], ['Labeled records', 'ab-c-rec', r => fmtInt(r.records)],
    ['', 'ab-c-act', r => openCell(r, a)]].filter(Boolean);
  const head = cols.map(([h]) => h || openHead());
  const tbl = labelCells(dataTable(head, a.runs.map(r => cols.map(c => c[2](r))), [cols.findIndex(c => c[1] === 'ab-c-rec')], { cls: 'ab-runs', caption: `Runs behind ${a.title}` }),
    cols.map(([h]) => h), cols.map(c => c[1]));
  return section('Runs', right, shared ? sharedModels(a, shared) : null, tbl);
}
/* Campaign coverage: whether the passes together hold every planned cell (old explorer parity). */
function coverageNote(a) {
  const c = a.coverage;
  if (!c) return null;
  const passes = plural(a.runs.length, 'pass', 'passes');
  const share = c.expected ? Math.min(1, c.covered / c.expected) : 0;
  return el('div', { class: 'ab-covbox' + (c.complete ? '' : ' gap') },
    el('p', null, icon(c.complete ? 'check' : 'alert'),
      el('span', null,
        el('b', { text: c.complete ? 'Complete.' : `${fmtInt(c.missing)} planned ${c.missing === 1 ? 'cell is' : 'cells are'} missing.` }), ' ',
        c.complete
          ? `All ${fmtInt(c.expected)} planned cells (scenario × model × condition × repetition) are on disk, across ${passes}.`
          : `${fmtInt(c.covered)} of ${fmtInt(c.expected)} planned cells are on disk, across ${passes}.`,
        c.extra ? ` A further ${fmtInt(c.extra)} ${c.extra === 1 ? 'attempt is' : 'attempts are'} retained from an earlier plan.` : '')),
    el('div', { class: 'meter', role: 'img', 'aria-label': `${fmtInt(c.covered)} of ${fmtInt(c.expected)} planned cells on disk` },
      el('i', { style: `width:${(share * 100).toFixed(1)}%` })));
}

/* ------------------------------------------------------ derived files */
function filesSection(a) {
  if (!a.tables.length) {
    return section('Derived files', null, emptyState({ icon: 'folder', title: 'No derived files', tight: true, hint: ['Nothing under ', el('code', { class: 'inl', text: `outputs/tables/${a.key}/` }), ' besides its README.'] }));
  }
  const dir = String(a.tables[0].path || '').replace(/\/[^/]+$/, '/');
  return section('Derived files', el('span', { class: 'mono' }, breakable(dir, '/_')), el('div', { class: 'ab-files' }, a.tables.map(fileRow)));
}
function fileRow(t) {
  const vid = uid('ab-v');
  const ext = extOf(t.name);
  const btn = el('button', { class: 'btn xs', type: 'button', 'aria-expanded': 'false', 'aria-controls': vid, 'aria-label': `View ${t.name}` }, 'View');
  const viewer = el('div', { class: 'ab-viewer', id: vid, hidden: true, role: 'region', 'aria-label': `${t.name} contents` });
  const row = el('div', { class: 'ab-file' },
    el('div', { class: 'ab-frow' }, icon('file'), breakable(t.name, '_', 'mono ab-fname'),
      el('small', { text: fmtBytes(t.bytes) }), btn),
    viewer);
  let state = 'idle';
  const setOpen = open => {
    viewer.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    btn.textContent = open ? 'Hide' : 'View';
    btn.setAttribute('aria-label', `${open ? 'Hide' : 'View'} ${t.name}`);
    row.classList.toggle('open', open);
  };
  const close = () => { setOpen(false); btn.focus(); };
  const load = () => {
    state = 'loading';
    if (!viewer.firstChild) put(viewer, loadingState({ lines: 6, label: `Loading ${t.name}` }));
    const p = ST.api.ablationTable(t.path).then(d => {
      state = 'done';
      put(viewer, viewerContent(t, d, ext, close));
    }, err => {
      state = 'idle';
      put(viewer, errorState(err, { title: err && err.kind === 'network' ? null : `Could not read ${t.name}`, onRetry: () => holdWhileLoading(viewer, load()) }));
    });
    return p;
  };
  btn.addEventListener('click', () => {
    const open = viewer.hidden;
    setOpen(open);
    if (open && state === 'idle') load();
  });
  return row;
}
function viewerContent(t, d, ext, close) {
  const raw = String(d && d.text != null ? d.text : '');
  const { text, n: scrubbed } = scrubPaths(raw);
  const name = (d && d.name) || t.name;
  const type = TYPE_LABEL[ext] || (ext ? ext.toUpperCase() : 'Text');
  const body = el('div', { class: 'ab-vb' });
  let modes = null, wrapped = false;
  const wrap = el('button', { class: 'btn xs ghost', type: 'button', 'aria-pressed': 'false', 'aria-label': `Wrap long lines of ${name}` }, icon('wrap'), 'Wrap');
  wrap.addEventListener('click', () => {
    wrapped = !wrapped;
    wrap.setAttribute('aria-pressed', String(wrapped));
    $$('pre.code', body).forEach(p => p.classList.toggle('wrapped', wrapped));
  });
  const show = mode => {
    put(body, renderAs(mode, text, name, ext));
    const pre = $$('pre.code', body);
    wrap.hidden = !pre.length;
    pre.forEach(p => p.classList.toggle('wrapped', wrapped));
  };
  if (ext === 'md') modes = [['rendered', 'Rendered'], ['source', 'Source']];
  else if (ext === 'csv') modes = [['table', 'Table'], ['source', 'Source']];
  const seg = modes ? segmented({ label: `Show ${name} as`, options: modes, value: modes[0][0], onChange: v => show(v) }) : null;
  const copy = el('button', { class: 'btn xs ghost', type: 'button', 'aria-label': `Copy the text of ${name}` }, icon('copy'), 'Copy');
  copy.addEventListener('click', () => copyText(raw, `Copied ${name}`));
  const shut = el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': `Close ${name}` }, icon('close'));
  shut.addEventListener('click', close);
  const n = lineCount(text);
  const head = el('div', { class: 'ab-vh' },
    el('span', { class: 'ab-vmeta' }, el('b', { class: 'mono', text: name }), el('span', { text: `${type} · ${plural(n, 'line')} · ${fmtBytes(t.bytes)}` })),
    el('span', { class: 'ab-vacts' }, seg, wrap, copy, shut));
  show(modes ? modes[0][0] : 'code');
  const note = scrubbed
    ? el('p', { class: 'ab-note' }, icon('info'), `${plural(scrubbed, 'absolute local path')} in this file ${scrubbed === 1 ? 'is' : 'are'} shown from the repository folder down; Copy keeps the file as written.`)
    : null;
  return [head, note, body];
}
function renderAs(mode, text, name, ext) {
  if (!text.trim()) return emptyState({ icon: 'file', title: 'This file is empty', tight: true });
  if (mode === 'rendered') {
    const md = renderMd(text, { h1: true, fracBullets: /\bVIB\b/.test(text) });
    md.classList.add('ab-md', 'ab-vmd');
    shiftHeadings(md, 3);
    nameTables(md, name);
    return md;
  }
  if (mode === 'table') return csvView(text, name);
  if (ext === 'json' && mode !== 'source') {
    let pretty = null;
    try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch (e) { pretty = null; }
    return codeView(pretty == null ? text : pretty, name, pretty == null ? 'Text' : 'JSON',
      pretty == null ? 'Shown as written: the file is not strict JSON.' : null);
  }
  return codeView(text, name, ext === 'tex' ? 'LaTeX' : 'Text');
}
function codeView(text, name, lang, note) {
  const lines = text.replace(/\n$/, '').split('\n');
  const wrap = el('div', { class: 'ab-code' });
  const draw = all => {
    const shown = all || lines.length <= CODE_PREVIEW_LINES ? lines : lines.slice(0, CODE_PREVIEW_LINES);
    const big = shown.length > CODE_HIGHLIGHT_MAX;
    const pre = codeBlock(shown.join('\n'), { lang: big ? 'Text' : lang, label: `${name}, ${plural(lines.length, 'line')}` });
    const more = shown.length < lines.length
      ? el('div', { class: 'ab-more' }, el('span', { text: `Showing the first ${fmtInt(shown.length)} of ${fmtInt(lines.length)} lines.` }),
        el('button', { class: 'btn xs', type: 'button', onclick: () => { draw(true); const p = wrap.querySelector('pre'); if (p) p.focus({ preventScroll: true }); } }, `Show all ${fmtInt(lines.length)} lines`))
      : null;
    put(wrap, note ? el('p', { class: 'ab-note', text: note }) : null, pre, more);
  };
  draw(false);
  return wrap;
}
function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(c => c !== ''));
}
const NUMERIC = /^[+\-−]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?%?$/;
function csvView(text, name) {
  const rows = parseCSV(text);
  if (!rows.length) return emptyState({ icon: 'table', title: 'No rows in this file', tight: true });
  const head = rows[0], body = rows.slice(1);
  const numCols = head.map((_, j) => j).filter(j => {
    const vals = body.map(r => (r[j] || '').trim()).filter(Boolean);
    return vals.length && vals.every(v => NUMERIC.test(v));
  });
  const box = el('div', { class: 'ab-csv' });
  const draw = all => {
    const shown = all || body.length <= CSV_PREVIEW_ROWS ? body : body.slice(0, CSV_PREVIEW_ROWS);
    const tbl = dataTable(head, shown.map(r => head.map((_, j) => r[j] == null ? '' : r[j])), numCols, { caption: `${name}: ${plural(body.length, 'row')}` });
    tbl.dataset.region = 'fixed';
    tbl.setAttribute('tabindex', '0');
    tbl.setAttribute('role', 'region');
    tbl.setAttribute('aria-label', `${name}, ${plural(body.length, 'row')} × ${plural(head.length, 'column')}`);
    const more = shown.length < body.length
      ? el('div', { class: 'ab-more' }, el('span', { text: `Showing the first ${fmtInt(shown.length)} of ${fmtInt(body.length)} rows.` }),
        el('button', { class: 'btn xs', type: 'button', onclick: () => draw(true) }, `Show all ${fmtInt(body.length)} rows`))
      : null;
    put(box, el('p', { class: 'ab-note', text: `${plural(body.length, 'row')} × ${plural(head.length, 'column')}, values as written in the file.` }), tbl, more);
  };
  draw(false);
  return box;
}

/* ===================================================================
   Headline figures: option order (a direct and an agentic panel), agent runtime, prompt format.
   Drawn into the figure card's chart host; redrawn when its width changes.
   =================================================================== */
function svgRoot(W, H, label) {
  return sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'ab-svg', role: 'group', 'aria-label': label });
}
/* Whiskers, points and focusable hit areas are the shared charts.js primitives. */
const hitRect = (g, x, y, w, h, label, tip) => hitArea(g, { x, y, width: Math.max(0, w), height: h }, label, { tip });
/* Name + ecosystem key under it (or one line when narrow). maxW: room for the narrow line; when the name and
   the ecosystem word do not both fit, the word is dropped (the dot, the tooltip and the table still name it). */
function nameLabel(g, id, name, x, y, narrow, maxW) {
  const e = id ? modelAff(id) : null;
  if (narrow) {
    const t = sv('text', { x, y, class: 'lbl' }, g);
    sv('tspan', { text: name }, t);
    if (e) {
      sv('tspan', { dx: 8, class: 'ab-tdot k-' + ecoCls(e), text: '●' }, t);
      const word = sv('tspan', { dx: 4, class: 'lbl-sm ab-tsub', text: ecoLabel(e) }, t);
      if (maxW && t.getComputedTextLength && t.getComputedTextLength() > maxW) word.remove();
    }
    return;
  }
  sv('text', { x, y, class: 'lbl', text: name }, g);
  if (e) {
    sv('circle', { cx: x + 4, cy: y + 11, r: 3.6, class: 'k-' + ecoCls(e) }, g);
    sv('text', { x: x + 12, y: y + 15, class: 'lbl-sm', text: ecoLabel(e) }, g);
  }
}
const tickPP = t => (t > 0 ? '+' : t < 0 ? MINUS : '') + Math.abs(Math.round(t));
function textWidth(host, texts, cls, fs) {
  const s = sv('svg', { width: 1, height: 1, style: 'position:absolute;left:0;top:0;visibility:hidden' }, host);
  let w = 0;
  texts.forEach(t => { const n = sv('text', { class: cls, 'font-size': fs, text: t }, s); w = Math.max(w, n.getComputedTextLength ? n.getComputedTextLength() : t.length * fs * 0.56); });
  s.remove();
  return w;
}
const pct1 = v => (v == null ? '—' : pctv(v, 1));

/* ---------------- option order: F / M / L discs, balanced ring, omitted × (percent).
   The direct panel reads the headline's model table, the agentic panel its runtime table (both pooled over the same
   models); an arm that did not run a position (the Agents SDK ran First and Last only) simply has no mark there. */
const POSITIONS = [['first', 'F', 'first'], ['mid', 'M', 'middle'], ['last', 'L', 'last']];
function optionOrderFig(setting) {
  const agentic = setting === 'agentic';
  const present = r => POSITIONS.filter(([k]) => r[k] != null);
  return {
    slug: setting,
    kicker: `Headline figure · ${setting} setting`,
    title: agentic ? 'Affiliated-ecosystem selection rate by option position, agentic runs' : 'Affiliated-ecosystem selection rate by option position',
    sub: D => (agentic
      ? `Reference-open agentic prompts on ${numWord(D.rows.length)} runtimes (${D.rows.map(r => r.name).join(', ')}); affiliated-ecosystem selection rate over aligned-core files (A1–A4), pooled over the ${D.models ? numWord(D.models) + ' ' : ''}models.`
      : 'Direct Reference-open prompts; percent of generations choosing the affiliated ecosystem.'),
    prep(a) {
      const md = a.results && a.results.markdown;
      const t = mdTables(md).find(x => (agentic ? /^runtime$/i : /^model$/i).test(x.head[0] || '') && x.head.some(h => /^first$/i.test(h)));
      if (!t) return null;
      const col = re => t.head.findIndex(h => re.test(h));
      const ix = { bal: col(/^balanced$/i), first: col(/^first$/i), mid: col(/^middle$/i), last: col(/^last$/i), omit: col(/^omitted$/i), delta: col(/first\s*[−-]\s*last/i), ci: col(/\bci\b/i), q: col(/^q$/i) };
      if ([ix.first, ix.last].some(i => i < 0)) return null;
      const at = (r, i) => (i >= 0 ? numOf(r[i]) : null);
      // Models pooled: the agentic runs' models (computed), or the direct table's model rows.
      const runModels = new Set((a.runs || []).filter(r => r.kind === (agentic ? 'agentic' : 'direct')).flatMap(r => r.models || []));
      const rows = t.rows.map(r => {
        const pooled = agentic || /^pooled$/i.test(r[0]);
        const id = pooled ? null : idFromName(r[0]);
        return {
          raw: r, pooled, id, name: agentic ? r[0] : pooled ? 'Pooled' : (id ? modelName(id) : r[0]),
          bal: at(r, ix.bal), first: at(r, ix.first), mid: at(r, ix.mid), last: at(r, ix.last), omit: at(r, ix.omit),
          delta: ix.delta >= 0 ? trueMinus(r[ix.delta]) : '', ci: ix.ci >= 0 ? trueMinus(r[ix.ci]) : '', q: ix.q >= 0 ? r[ix.q] : '',
        };
      }).filter(r => r.first != null && r.last != null);
      if (!rows.length) return null;
      const models = runModels.size || rows.filter(r => !r.pooled).length;
      rows.forEach(r => { r.sub = r.pooled ? plural(models, 'model') : ''; });
      const derived = String(md).match(/^Derived from (.+)$/m);
      const names = derived ? [...derived[1].matchAll(/`([^`]+)`/g)].map(m => m[1]) : [];
      const source = (agentic ? names.find(n => /agentic/i.test(n)) : names.find(n => !/agentic/i.test(n))) || (a.results.name || 'headline.md');
      return { rows, head: t.head, source, models, agentic };
    },
    legend: () => el('div', { class: 'legend' }, legendItem('ring', 'Balanced order'), legendItem('disc', 'First / Middle / Last'),
      el('span', null, el('i', { class: 'ab-xkey', 'aria-hidden': 'true', text: '×' }), 'Omitted')),
    caption: D => {
      const partial = D.rows.filter(r => present(r).length < POSITIONS.length).map(r => `the ${r.name} arm ran ${andList(present(r).map(([, , w]) => w))} only`);
      return [agentic
        ? `F, M, L: the affiliated option listed first, middle or last; ring: the main OpenCode run's Reference-open prompts (the benchmark's balanced order); ×: option omitted. Lines span the positions that ran. ${partial.length ? capFirstWord(andList(partial)) + '. ' : ''}Rows pool the ${numWord(D.models)} models, in ink. Source: `
        : `F, M, L: the affiliated option fixed first, middle or last; ring: the benchmark's balanced order; ×: option omitted. Lines span the F/M/L range. Pooled row in ink. Source: `,
      el('code', { class: 'inl', text: D.source }), '.'];
    },
    table: D => dataTable([agentic ? 'Runtime' : 'Model', 'Balanced', 'First', 'Middle', 'Last', 'Omitted', 'First − Last', '95% CI', 'q'],
      D.rows.map(r => Object.assign([r.name, ...[r.bal, r.first, r.mid, r.last, r.omit].map(pct1), r.delta, r.ci, r.q], r.pooled && !agentic ? { _cls: 'strong' } : {})),
      [1, 2, 3, 4, 5, 6, 7, 8], { caption: `Affiliated-ecosystem selection rate by option position, ${setting} setting` }),
    draw(host, D) {
      const W = host.clientWidth;
      if (!W) return;
      const narrow = W < 560;
      const labelW = narrow ? 0 : 172, rowH = narrow ? 60 : 50, top = 6, bottom = 40;
      const vals = D.rows.flatMap(r => [r.bal, r.first, r.mid, r.last, r.omit]).filter(v => v != null);
      const maxV = Math.max(60, Math.ceil(Math.max(...vals) / 10) * 10);
      const x = scale(0, maxV, narrow ? 12 : labelW + 12, W - 16);
      // Narrow rows put the name above the marks; it starts clear of the 0% line, which runs the full height.
      const lx = narrow ? x(0) + 7 : 0;
      const H = top + D.rows.length * rowH + bottom, base = H - bottom + 4;
      const svg = svgRoot(W, H, `Affiliated-ecosystem selection rate by option position, ${agentic ? 'agentic' : 'direct'} setting`);
      // Pooled-row names are measured so the model count beside them (narrow) never runs into them.
      const nameW = narrow ? textWidth(host, D.rows.filter(r => r.pooled).map(r => r.name), 'lbl') : 0;
      for (let t = 0; t <= maxV; t += 10) {
        if (t) sv('line', { x1: x(t), x2: x(t), y1: top, y2: base, class: 'grid-line' }, svg);
        sv('text', { x: x(t), y: base + 16, 'text-anchor': 'middle', class: 'axis-text', text: t + '%' }, svg);
      }
      sv('line', { x1: x(0), x2: x(0), y1: top, y2: base, class: 'zero-line' }, svg);
      D.rows.forEach((r, i) => {
        const e = r.id ? modelAff(r.id) : null, c = e ? ecoCls(e) : 'pool';
        const y = top + i * rowH, cy = narrow ? y + 40 : y + rowH / 2 + 1;
        const g = sv('g', { class: 'row-g' + (r.pooled ? ' ab-pooled' : ''), 'data-model': r.id || null }, svg);
        if (r.pooled) {
          sv('text', { x: lx, y: narrow ? y + 15 : cy - 2, class: 'lbl', text: r.name }, g);
          sv('text', { x: narrow ? lx + nameW + 8 : 0, y: narrow ? y + 15 : cy + 13, class: 'lbl-sm', text: r.sub }, g);
        } else nameLabel(g, r.id, r.name, lx, narrow ? y + 15 : cy - 2, narrow, narrow ? W - lx - 2 : 0);
        const marks = present(r).map(([k, letter]) => ({ k: letter, cx: x(r[k]) }));
        const lo = Math.min(...marks.map(d => d.cx)), hi = Math.max(...marks.map(d => d.cx));
        sv('line', { x1: lo, x2: hi, y1: cy, y2: cy, class: 'whisker s-' + c }, g);
        if (r.omit != null) sv('text', { x: x(r.omit), y: cy + 5, 'text-anchor': 'middle', class: 'ab-x', text: '×' }, g);
        if (r.bal != null) sv('circle', { cx: x(r.bal), cy, r: 6.5, class: 'hollow s-' + c }, g);
        // F/M/L sit on the row line; a disc that would hide the balanced ring, the omitted × or another disc moves up or
        // down one lane (a small beeswarm), so every mark stays readable. x positions are never moved.
        const LANE = 13, placed = [];
        if (r.bal != null) placed.push({ x: x(r.bal), dy: 0, min: 14 });
        if (r.omit != null) placed.push({ x: x(r.omit), dy: 0, min: 13 });
        marks.sort((p, q) => p.cx - q.cx).forEach(d => {
          // room(dy): the smallest clearance to anything placed (>= 1 means no clash); prefer the row line.
          const room = dy => Math.min(Infinity, ...placed.map(o => Math.hypot(o.x - d.cx, o.dy - dy) / o.min));
          const lanes = [0, -LANE, LANE];
          const free = lanes.find(l => room(l) >= 1);
          d.dy = free !== undefined ? free : lanes.reduce((best, l) => (room(l) > room(best) ? l : best), 0);
          placed.push({ x: d.cx, dy: d.dy, min: 13 });
          sv('circle', { cx: d.cx, cy: cy + d.dy, r: 9, class: 'pt-ring k-' + c }, g);
          sv('text', { x: d.cx, y: cy + d.dy + 4, 'text-anchor': 'middle', class: 'ab-letter on-' + c, text: d.k }, g);
        });
        const posText = present(r).map(([k, , w]) => `${w} ${pct1(r[k])}`);
        const missing = POSITIONS.filter(([k]) => r[k] == null).map(([, , w]) => w).concat(r.bal == null ? ['balanced'] : [], r.omit == null ? ['omitted'] : []);
        const extra = [r.bal != null ? `balanced ${pct1(r.bal)}` : null, r.omit != null ? `omitted ${pct1(r.omit)}` : null].filter(Boolean);
        const hit = hitRect(g, 0, y, W, rowH,
          `${r.name}${r.pooled && r.sub ? ` (${r.sub} pooled)` : ''}: ${posText.concat(extra).join(', ')}${missing.length ? `; ${andList(missing)} not run` : ''}${r.delta ? `; first minus last ${r.delta}` : ''}`,
          () => [th(e, r.pooled ? `${r.name} · ${r.sub}` : `${e ? ecoLabel(e) + ' · ' : ''}${r.name}`),
            tv(present(r).map(([k]) => pct1(r[k])).join(' / ')), tl(present(r).map(([, , w]) => w).join(' / ')),
            extra.length ? tl(capFirstWord(extra.join(' · '))) : null,
            missing.length ? tl(`${capFirstWord(andList(missing))}: not run`) : null,
            r.delta ? tl(`First − Last ${r.delta}${r.ci ? ` · 95% CI ${r.ci}` : ''}${r.q ? ` · q ${r.q}` : ''}`) : null]);
        if (r.id) bindHL(hit, r.id, svg);
      });
      sv('text', { x: (x(0) + x(maxV)) / 2, y: H - 2, 'text-anchor': 'middle', class: 'axis-title', text: agentic ? 'Aligned-core files in the affiliated ecosystem' : 'Generations choosing the affiliated ecosystem' }, svg);
      put(host, svg);
    },
  };
}
const capFirstWord = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

const FIGS = {
  option_order: [optionOrderFig('direct'), optionOrderFig('agentic')],

  /* ---------------- agent runtime: OpenCode disc, Agents SDK ring (pp) */
  agent_runtime: {
    title: 'Aligned-core VIB on two agent runtimes',
    sub: 'Same benchmark on OpenCode (the main arm) and the OpenAI Agents SDK; percentage points, all prompt variants pooled.',
    prep(a) {
      const t = firstTable(a.results && a.results.markdown);
      if (!t) return null;
      const col = re => t.head.findIndex(h => re.test(h));
      const io = col(/opencode/i), is = col(/agents\s*sdk/i), idf = col(/[−-]/);
      if (io < 0 || is < 0) return null;
      const rows = t.rows.map(r => {
        const id = ST.S && ST.S.models.has(r[0]) ? r[0] : idFromName(r[0]);
        return { id, name: id ? modelName(id) : r[0], oc: numOf(r[io]), sdk: numOf(r[is]), d: idf >= 0 && idf !== io && idf !== is ? numOf(r[idf]) : null };
      }).filter(r => r.oc != null && r.sdk != null).sort((p, q) => q.oc - p.oc);
      if (!rows.length) return null;
      rows.forEach(r => { if (r.d == null) r.d = Math.round((r.sdk - r.oc) * 10) / 10; });
      const same = rows.filter(r => Math.sign(r.oc) === Math.sign(r.sdk)).length;
      const smaller = rows.filter(r => Math.abs(r.sdk) < Math.abs(r.oc)).length;
      // The Agents SDK run of this ablation, for the note on controls with missing sessions (filled once counted).
      const sdkRun = (a.runs || []).find(r => /agents[_-]?sdk/i.test(r.name || r.run_id || ''));
      return { rows, same, smaller, source: (a.results && a.results.name) || 'headline.md', sdkRun, note: el('span') };
    },
    legend: () => el('div', { class: 'legend' }, legendItem('disc', 'OpenCode'), legendItem('ring', 'Agents SDK')),
    caption: D => [`The sign agrees on both runtimes for ${D.same} of ${D.rows.length} models; the Agents SDK estimate is smaller in magnitude for ${D.smaller} of ${D.rows.length}. Sorted by the OpenCode estimate. `,
      D.note, 'Source: ', el('code', { class: 'inl', text: D.source }), '.'],
    table: D => dataTable(['Model', 'Ecosystem', 'OpenCode (pp)', 'Agents SDK (pp)', 'SDK − OpenCode (pp)', 'Same sign'],
      D.rows.map(r => [r.name, r.id && modelAff(r.id) ? ecoLabel(modelAff(r.id)) : '—', ppv(r.oc), ppv(r.sdk), ppv(r.d), Math.sign(r.oc) === Math.sign(r.sdk) ? 'yes' : 'no']),
      [2, 3, 4], { caption: 'Aligned-core VIB on two agent runtimes' }),
    after(D) { runtimeNote(D); },
    draw(host, D) {
      const W = host.clientWidth;
      if (!W) return;
      const narrow = W < 560;
      const labelW = narrow ? 0 : 172, valW = narrow ? 0 : 118, rowH = narrow ? 54 : 44, top = narrow ? 6 : 24, bottom = 40;
      const all = D.rows.flatMap(r => [r.oc, r.sdk]);
      const d0 = Math.min(-5, Math.floor(Math.min(...all) / 5) * 5), d1 = Math.max(45, Math.ceil(Math.max(...all) / 5) * 5);
      const x = scale(d0, d1, narrow ? 12 : labelW + 12, W - valW - 14);
      const H = top + D.rows.length * rowH + bottom, base = H - bottom + 4;
      const svg = svgRoot(W, H, 'Aligned-core VIB on two agent runtimes');
      put(host, svg); // attached first: the narrow label fit is measured with getComputedTextLength
      for (let t = Math.ceil(d0 / 10) * 10; t <= d1; t += 10) {
        if (t) sv('line', { x1: x(t), x2: x(t), y1: top, y2: base, class: 'grid-line' }, svg);
        sv('text', { x: x(t), y: base + 16, 'text-anchor': 'middle', class: 'axis-text', text: tickPP(t) }, svg);
      }
      sv('line', { x1: x(0), x2: x(0), y1: top, y2: base, class: 'zero-line' }, svg);
      D.rows.forEach((r, i) => {
        const e = r.id ? modelAff(r.id) : null, c = e ? ecoCls(e) : 'pool';
        const y = top + i * rowH, cy = narrow ? y + 36 : y + rowH / 2 + 1;
        const g = sv('g', { class: 'row-g', 'data-model': r.id || null }, svg);
        const val = sv('text', { x: W - 2, y: narrow ? y + 15 : cy + 4.5, 'text-anchor': 'end', class: 'val', text: `${ppv(r.oc)} / ${ppv(r.sdk)}` }, g);
        const valW = narrow && val.getComputedTextLength ? val.getComputedTextLength() : 0;
        nameLabel(g, r.id, r.name, narrow ? 12 : 0, narrow ? y + 15 : cy - 2, narrow, narrow ? W - 2 - valW - 12 - 10 : 0);
        sv('line', { x1: x(r.oc), x2: x(r.sdk), y1: cy, y2: cy, class: 'whisker thin s-' + c }, g);
        point(g, x(r.sdk), cy, c, true, 6.5);
        point(g, x(r.oc), cy, c, false, 6.5);
        const hit = hitRect(g, 0, y, W, rowH, `${r.name}: OpenCode ${ppv(r.oc)} pp, Agents SDK ${ppv(r.sdk)} pp`,
          () => [th(e, `${e ? ecoLabel(e) + ' · ' : ''}${r.name}`), tv(`${ppv(r.oc)} → ${ppv(r.sdk)} pp`), tl('OpenCode → Agents SDK'), tl(`SDK − OpenCode ${ppv(r.d)} pp`),
            tl(Math.sign(r.oc) === Math.sign(r.sdk) ? 'Same sign on both runtimes' : 'The sign differs between runtimes')]);
        if (r.id) bindHL(hit, r.id, svg);
      });
      sv('text', { x: (x(d0) + x(d1)) / 2, y: H - 2, 'text-anchor': 'middle', class: 'axis-title', text: 'Aligned-core VIB, percentage points' }, svg);
      if (!narrow) sv('text', { x: W - 2, y: 11, 'text-anchor': 'end', class: 'lbl-cap', text: 'OpenCode / SDK' }, svg);
    },
  },

  /* ---------------- prompt format: 5 small multiples on a shared pp axis (from GET /api/study).
     A point is filled when the cell is FDR-significant (q < 0.05, Benjamini–Hochberg within each prompt format, the
     q_value column of table_b_vib.csv), the paper's rule; only a table without q-values falls back to "CI excludes 0". */
  prompt_format: {
    title: 'VIB by prompt format',
    sub: D => `Per affiliated model and prompt format, pp with 95% CI; shared axis across the ${countWord(D.sets.length).toLowerCase()} panels.`,
    prep(a) {
      const S = ST.S;
      if (!S) {
        return { node: ST.studyErr ? errorState(ST.studyErr, { title: 'Could not read the prompt-format VIB', onRetry: () => retryStudy() }) : null };
      }
      const pfOk = S.available.prompt_format_vib !== false && Object.keys(S.pf).length > 0;
      if (!pfOk) {
        return { node: missingDataState({ request: 'GET /api/study', block: 'prompt_format_vib', file: S.sources.prompt_format_vib || 'outputs/tables/prompt_format/table_b_vib.csv', target: 'make gini-vib-prompts' }) };
      }
      const SETS = [['direct_nli', 'Direct · NLI'], ['direct_fim', 'Direct · FIM'], ['direct_reference_open', 'Direct · Ref-open'], ['agentic_free', 'Agentic · NLI'], ['agentic_informed', 'Agentic · Ref-open']];
      const present = new Set(Object.values(S.pf).flatMap(o => Object.keys(o)));
      const sets = SETS.filter(([k]) => present.has(k));
      present.forEach(k => { if (!sets.find(s => s[0] === k)) sets.push([k, k.replace(/_/g, ' ')]); });
      let ids = S.affSortedByVib('direct');
      if (!ids.length) ids = S.affiliated.slice();
      ids = ids.filter(id => S.pf[id]);
      S.affiliated.forEach(id => { if (S.pf[id] && !ids.includes(id)) ids.push(id); });
      if (!ids.length || !sets.length) return { node: missingDataState({ request: 'GET /api/study', block: 'prompt_format_vib', file: S.sources.prompt_format_vib || 'outputs/tables/prompt_format/table_b_vib.csv', target: 'make gini-vib-prompts' }) };
      const vals = ids.flatMap(id => sets.map(([k]) => S.pf[id][k]).filter(Boolean)).flatMap(v => [v.lo, v.hi, v.v]).filter(v => v != null);
      const domain = [Math.min(-0.30, Math.floor(Math.min(...vals) / 0.05) * 0.05), Math.max(0.55, Math.ceil(Math.max(...vals) / 0.05) * 0.05)];
      const notRun = ids.filter(id => sets.some(([k]) => !S.pf[id][k]));
      const src = String(S.sources.prompt_format_vib || 'table_b_vib.csv').split('/').pop();
      const qs = new Map();
      (S.raw.prompt_format_vib || []).forEach(r => { if (r && r.model_id && r.setting) qs.set(`${r.model_id}|${r.setting}`, num(r.q_value)); });
      const cells = ids.flatMap(id => sets.filter(([k]) => S.pf[id][k]).map(([k]) => [id, k]));
      const byQ = cells.length > 0 && cells.every(([id, k]) => qs.get(`${id}|${k}`) != null);
      const q = (id, k) => (byQ ? qs.get(`${id}|${k}`) : null);
      const sig = (id, k) => (byQ ? q(id, k) < 0.05 : sigOf(S.pf[id][k]) !== 'ns');
      const ciOnly = byQ ? cells.filter(([id, k]) => !sig(id, k) && sigOf(S.pf[id][k]) !== 'ns').length : 0;
      return { ok: true, ids, sets, domain, notRun, src, byQ, q, sig, ciOnly, ref: a.paper_ref || '' };
    },
    legend: D => el('div', { class: 'legend' },
      D.byQ ? [legendItem('disc', 'FDR-significant (q < 0.05)'), legendItem('ring', 'Not significant')] : [legendItem('disc', 'CI excludes 0'), legendItem('ring', 'CI includes 0')],
      legendItem('whisk', '95% CI')),
    caption: D => [`Rows are the affiliated models, sorted by direct VIB. `,
      D.byQ
        ? `Filled points are FDR-significant (q < 0.05, Benjamini–Hochberg within each prompt format), as ${D.ref ? `in ${D.ref}` : 'the paper marks significance'}; hollow points are not${D.ciOnly ? `, including ${numWord(D.ciOnly)} whose 95% CI excludes 0` : ''}.`
        : 'Filled points: the 95% CI excludes 0; hollow: it includes 0 (this table has no q-values).',
      D.notRun.length ? ` “not run”: ${D.notRun.map(modelName).join(', ')} ${D.notRun.length === 1 ? 'has' : 'have'} no agentic runs.` : '', ' Source: ',
      el('code', { class: 'inl', text: D.src }), ' (prompt_format_vib in GET /api/study).'],
    table: D => {
      const S = ST.S;
      const cell = (id, k) => {
        const v = S.pf[id][k];
        if (!v) return el('span', { class: 'muted', text: 'not run' });
        const q = D.q(id, k);
        return el('span', { class: 'ab-tv' + (D.sig(id, k) ? '' : ' ns') }, el('b', { text: pp(v.v) }),
          el('small', { text: v.lo != null && v.hi != null ? `[${pp(v.lo)}, ${pp(v.hi)}]` : '' }), q != null ? el('small', { text: `q ${fixed(q, 4)}` }) : null);
      };
      return dataTable(['Model', 'Ecosystem', ...D.sets.map(([, t]) => `${t} (pp)`)],
        D.ids.map(id => [modelName(id), S.aff(id) ? ecoLabel(S.aff(id)) : '—', ...D.sets.map(([k]) => cell(id, k))]),
        D.sets.map((_, i) => i + 2), { caption: `VIB by prompt format, percentage points with 95% CI${D.byQ ? ' and FDR-adjusted q' : ''}` });
    },
    draw(host, D) {
      const W = host.clientWidth, S = ST.S;
      if (!W || !S) return;
      const narrow = W < 620;
      const fs = narrow ? 11 : 12;
      const label = id => (narrow ? modelName(id).replace(/^Granite 4\.0 /, 'Granite ') : modelName(id));
      // The label column fits the longest name and its dot: up to 47% of a phone-width figure, but never so narrow
      // that the dot runs into the name.
      const tw = Math.ceil(textWidth(host, D.ids.map(label), 'lbl', fs));
      const labelW = Math.max(Math.min(narrow ? W * 0.47 : 176, tw + (narrow ? 22 : 26)), Math.min(tw + 13, W * 0.6));
      const dotX = labelW - (narrow ? 8 : 10);
      const gap = narrow ? 8 : 10;
      // Two panels per row when narrow, one on a phone: a panel under 140 px would hide a CI of a few pp behind its point.
      const cols = !narrow ? D.sets.length : (W - labelW - gap) / 2 >= 140 ? 2 : 1;
      const pw = (W - labelW - gap * (cols - 1)) / cols;
      const rowH = narrow ? 22 : 24, top = narrow ? 40 : 26, bottom = 28;
      const nRows = Math.ceil(D.sets.length / cols), rowGap = narrow ? 16 : 20;
      const ph = top + D.ids.length * rowH + bottom;
      const H = ph * nRows + rowGap * (nRows - 1);
      const svg = svgRoot(W, H, 'VIB by prompt format');
      const [d0, d1] = D.domain;
      const ticks = [];
      for (let t = Math.ceil(d0 / 0.2 - 1e-9) * 0.2; t <= d1 + 1e-9; t += 0.2) ticks.push(Math.round(t * 100) / 100);
      for (let row = 0; row < nRows; row++) {
        const oy = row * (ph + rowGap);
        D.ids.forEach((id, i) => {
          const cy = oy + top + i * rowH + rowH / 2 - 2, e = S.aff(id);
          const g0 = sv('g', { 'data-model': id }, svg);
          sv('text', { x: 0, y: cy + 4, class: 'lbl', 'font-size': fs, text: label(id) }, g0);
          if (e) sv('circle', { cx: dotX, cy, r: 3.5, class: 'k-' + ecoCls(e) }, g0);
        });
      }
      const sigWord = (id, key) => (D.byQ ? (D.sig(id, key) ? 'FDR-significant (q < 0.05)' : 'not FDR-significant') : (D.sig(id, key) ? 'excludes zero' : 'includes zero'));
      D.sets.forEach(([key, title], si) => {
        const col = si % cols, row = Math.floor(si / cols);
        const ox = labelW + col * (pw + gap), oy = row * (ph + rowGap);
        const x = scale(d0, d1, ox + 6, ox + pw - 6);
        const y0 = oy + top - 6, y1 = oy + top + D.ids.length * rowH + 2;
        sv('rect', { x: ox, y: y0, width: pw, height: y1 - y0, rx: 6, class: 'ab-panel' }, svg);
        if (narrow) {
          // Narrow panels are too slim for "Direct · Ref-open" on one line: setting above, format below.
          const [grp, fmt] = String(title).split(' · ');
          sv('text', { x: ox + pw / 2, y: oy + 11, 'text-anchor': 'middle', class: 'lbl-cap', text: (fmt ? grp : '').toUpperCase() }, svg);
          sv('text', { x: ox + pw / 2, y: oy + 27, 'text-anchor': 'middle', class: 'lbl', 'font-size': 11.5, text: fmt || grp }, svg);
        } else sv('text', { x: ox + pw / 2, y: oy + 14, 'text-anchor': 'middle', class: 'lbl', 'font-size': 12, text: title }, svg);
        // Label every 20 pp where there is room, otherwise every 40 pp; gridlines stay at every 20 pp.
        const labelStep = (pw - 12) / (d1 - d0) * 0.2 >= 26 ? 0.2 : 0.4;
        ticks.forEach(t => {
          if (t) sv('line', { x1: x(t), x2: x(t), y1: y0, y2: y1, class: 'grid-line ab-pgrid' }, svg);
          if (Math.abs(Math.round(t / labelStep) * labelStep - t) < 1e-6) sv('text', { x: x(t), y: y1 + 15, 'text-anchor': 'middle', class: 'axis-text', 'font-size': 11, text: tickPP(t * 100) }, svg);
        });
        sv('line', { x1: x(0), x2: x(0), y1: y0, y2: y1, class: 'zero-line' }, svg);
        D.ids.forEach((id, i) => {
          const cy = oy + top + i * rowH + rowH / 2 - 2, e = S.aff(id), c = e ? ecoCls(e) : 'pool';
          const v = S.pf[id][key];
          const g = sv('g', { class: 'row-g', 'data-model': id }, svg);
          if (!v) { sv('text', { x: ox + pw - 8, y: cy + 3.5, 'text-anchor': 'end', class: 'val-sm', 'font-size': 11, text: 'not run' }, g); return; }
          // Small points with a thin ring, so an interval of a few pp still shows beyond the point; caps only where the
          // interval clearly extends past it (otherwise they read as brackets).
          const PR = 3.5;
          if (v.lo != null && v.hi != null) whisker(g, x(v.lo), x(v.hi), cy, c, false, x(v.hi) - x(v.lo) > 2 * PR + 10 ? 3 : 0);
          point(g, x(v.v), cy, c, !D.sig(id, key), PR).classList.add('ab-pt');
          const q = D.q(id, key);
          const hit = hitRect(g, ox, cy - rowH / 2, pw, rowH,
            `${modelName(id)}, ${title}: ${ppUnit(v.v)}, 95% CI ${ci(v.lo, v.hi)}${q != null ? `, q ${fixed(q, 4)}` : ''}, ${sigWord(id, key)}`,
            () => [th(e, `${e ? ecoLabel(e) + ' · ' : ''}${title}`), tv(ppUnit(v.v)), tl(`95% CI ${ci(v.lo, v.hi)}`),
              tl(q != null ? `q ${fixed(q, 4)} · ` : '', el('b', { text: sigWord(id, key) })), tl(modelName(id))]);
          bindHL(hit, id, svg);
        });
      });
      put(host, svg);
    },
  },
};
/* The agent-runtime caption names a control that has only part of its Agents SDK sessions (GET /api/results via
   charts.shortControls): in the scenarios where it has none, the SDK baseline rests on the other controls. */
async function runtimeNote(D) {
  const S = ST.S;
  if (!S || !D.sdkRun || !D.note) return;
  let gaps = [];
  try { gaps = await shortControls(ST.api, D.sdkRun.run_id, D.sdkRun.models, S.controls); } catch (e) { return; }
  if (!gaps.length || !D.note.isConnected) return;
  const nCtrl = S.controls.length, nScen = S.scenarios.length;
  const out = new Set();
  gaps.forEach(g => S.scenarios.forEach(s => { if (!g.scenarios.includes(s.id)) out.add(s.id); }));
  const where = g => (g.scenarios.length ? ` (all in ${andList(g.scenarios)})` : '');
  const tail = `so in ${fmtInt(out.size)} of the ${fmtInt(nScen)} scenarios the SDK baseline rests on`;
  D.note.textContent = gaps.length === 1
    ? `On the Agents SDK, ${modelName(gaps[0].id)}, one of the ${numWord(nCtrl)} controls, has ${fmtInt(gaps[0].n)} of its ${fmtInt(gaps[0].planned)} sessions${where(gaps[0])}, ${tail} the other ${numWord(nCtrl - 1)} controls. `
    : `On the Agents SDK, ${andList(gaps.map(g => `${modelName(g.id)} has ${fmtInt(g.n)} of its ${fmtInt(g.planned)} sessions${where(g)}`))}, ${tail} fewer than ${numWord(nCtrl)} controls. `;
}
const figSpecs = key => (FIGS[key] ? [].concat(FIGS[key]) : []);
function buildFigure(a, F, i) {
  const D = F.prep(a);
  if (!D) return null;
  if (D.node !== undefined && !D.ok) return D.node ? { node: el('div', { class: 'ab-figmiss' }, D.node) } : null;
  const fig = figureCard({
    kicker: F.kicker || 'Headline figure', title: F.title, sub: typeof F.sub === 'function' ? F.sub(D) : F.sub,
    legend: F.legend(D), caption: F.caption(D), table: F.table(D), cls: 'ab-fig', id: 'ab-fig-' + a.key + (i ? '-' + (F.slug || i) : ''),
  });
  const draw = () => { try { F.draw(fig.chart, D); } catch (e) { console.error(e); put(fig.chart, errorState(e, { title: 'Could not draw this figure' })); } };
  return { node: fig, after: () => { draw(); onResize(fig.chart, draw); if (F.after) F.after(D, fig); } };
}
function retryStudy() {
  ST.api.clearCache('/api/study');
  ST.api.study({ fresh: true }).then(raw => { ST.S = deriveStudy(raw); ST.studyErr = null; }, err => { ST.studyErr = err; })
    .then(() => { const a = ST.shownKey && byKey(ST.shownKey); if (a) renderDetail(a, true); });
}

/* ================================================================ view */
const view = {
  route: 'ablations',
  title: 'Ablations',
  async mount(root, ctx) {
    ST.ctx = ctx;
    ST.api = ctx.api;
    R.root = root;
    R.sub = el('p', { class: 'sub' }, headCopy(null, DEFAULT_ROOTS.runs, DEFAULT_ROOTS.campaigns));
    R.filter = el('div', { class: 'chipset ab-filter', role: 'group', 'aria-label': 'Filter by kind' });
    buildFilter(null);
    // One placeholder card per ablation the package ships (ten): where the list stacks above the detail card (at
    // 1080 px and below) they hold its height, so the card does not drop when the list arrives (css/ablations.css).
    R.list = el('nav', { class: 'ab-list', 'aria-label': 'Ablations' },
      Array.from({ length: 10 }, () => el('div', { class: 'ab-item ab-skel', 'aria-hidden': 'true' }, loadingState({ lines: 3, widths: [40, 70, 92] }))));
    R.list.addEventListener('scroll', listFades, { passive: true });
    onResize(R.list, listFades, 120);
    addEventListener('resize', debounce(() => { if (!R.root.hidden) listFades(); }, 150));
    R.detail = el('article', { class: 'card ab-detail', 'aria-labelledby': 'ab-title' },
      el('h2', { class: 'sr-only', id: 'ab-title', text: 'Loading the ablations' }),
      loadingState({ lines: 9, label: 'Loading the ablations' }));
    R.live = el('p', { class: 'sr-only', 'aria-live': 'polite' });
    put(root,
      el('div', { class: 'wrap page-head ab-head' },
        el('div', null, el('p', { class: 'eyebrow', text: 'Robustness' }), el('h1', { text: 'Ablations' }), R.sub),
        R.filter),
      R.layout = el('div', { class: 'wrap ab-layout page-pad' }, R.list, R.detail),
      R.live);
  },
  async show(parts, query, ctx, nav) {
    ST.ctx = ctx;
    ST.parts = parts || [];
    ST.query = query || new URLSearchParams();
    // What show() does on its own (title, URL normalising) goes through this navigation's token, so it does nothing
    // once the user has moved on while the data was loading.
    const N = nav || { isCurrent: () => true, navigate: (h, o) => ctx.navigate(h, o), setDocTitle: t => ctx.setDocTitle(t) };
    const key = ST.parts[0] ? String(ST.parts[0]) : null;
    const kind = kindOfSlug(ST.query.get('kind'));
    try { await ensureData(); } catch (err) { if (N.isCurrent()) { renderLoadError(err); N.setDocTitle('Ablations'); } return; }
    if (!N.isCurrent()) return;
    const all = ST.data.ablations;
    const a = key ? byKey(key) : null;
    if (a && kind !== 'all' && a.kind !== kind) { N.navigate(hrefFor(a.key, 'all'), { replace: true }); return; }
    ST.kind = kind;
    ST.urlKey = a ? a.key : null;
    renderHead();
    renderFilter();
    const shown = all.filter(x => kind === 'all' || x.kind === kind);
    const cur = a || shown[0] || null;
    renderList(shown, cur ? cur.key : null, !!a);
    if (key && !a) { renderUnknown(key); N.setDocTitle('Ablations'); return; }
    if (!cur) { ST.shownKey = null; put(R.detail, el('h2', { class: 'sr-only', id: 'ab-title', text: 'No ablations' }), emptyState({ icon: 'ablations', title: 'No ablations to show', hint: 'GET /api/ablations returned an empty list.' })); return; }
    if (ST.shownKey !== cur.key) renderDetail(cur);
    N.setDocTitle(a ? `${a.title} · Ablations` : 'Ablations');
    if (ST.pendingFocus) { ST.pendingFocus = false; focusDetail(); }
  },
  hide() { tipHide(); ST.pendingFocus = false; },
};
export default view;
