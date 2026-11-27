/* =====================================================================
   views/scenarios.js: the Scenarios index (#/scenarios) and one scenario (#/scenarios/<Sxx>).

   Data (live, cached by api.js):
     GET /api/benchmark  scenarios (coverage, notes, subtasks with every prompt variant, provider and independent
                         tools with their documentation, the agentic workflow and its components), both system
                         prompts, proofs_by_id (documentation snapshots).
     GET /api/study      model registry and the direct choices per model and scenario, scored as the paper scores them:
                         the 1/k share counts (a generation that names k ecosystems counts 1/k towards each) and the
                         list of those split generations, via charts.shareStudy; one label per generation only when
                         the server sends no shares (Hugging Face results mode). core.deriveStudy folds them into the
                         seven display categories; controls' baseline = unweighted mean of shares.
     GET /api/results    one model's agentic sessions of the scenario, for the "See a detected session" link.
   Every number on these pages is counted or derived here from those responses; nothing is typed in.

   Index    page head (copy computed from the data), filter (ID, title, family, independent providers; kept in the
            query as ?q= with replaceState), ecosystem legend, one card per scenario: availability dots (hollow
            ring = no eligible service, e.g. IBM when coverage.all5 is false), pooled composition bar of every
            study model's direct generations, top pick, the independent option(s).
   Detail   sticky rail (a switcher disclosure at the top below 1080 px), header card (crumbs, pager, chips,
            benchmark note, offer strip, links into Generations), "What the models chose" (pooled bar, computed
            insight, a strip of unit squares per model (a split generation as one square in k parts) with Own /
            Controls / Diff. columns, table twin, "Descriptive, not VIB" caption; exact ties are named together),
            direct subtasks (NLI / FIM / Reference-open), the structural ten-file workflow map plus a component
            mapping table (group, coupling expectation, task source, dependency reason), provider and independent
            tool cards with documentation evidence (a snapshot's quality and the reason it is not good), the two
            system prompts.
   The scenario-specific charts (unit strips, pooled bar, card mini bars) are drawn in this file.
   ===================================================================== */
import {
  el, sv, put, icon, $, $$, ECOS, PROVIDER_ECOS, ecoCls, ecoLabel, ecoName, normEco, sum, share, fmtInt, pct, ppv, fixed, dec,
  clamp, plural, capFirst, numWord as word, andList, uid, lineCount, hashWith, deriveStudy, bindTip, th, tv, tl, tsep,
  trow, bindHL, segmented, legendItem, ecoLegend, dataTable, debounce, onResize, tipHide,
} from '../core.js';
import {
  chip, ecoChip, ecoDot, extLink, monoChip, miniBar, gapText, collapsible, searchField, codeBlock, fileMap,
  emptyState, loadingState, skeletonCard, errorState, missingDataState,
} from '../components.js';
import { shareStudy, isShareView, splitsOf, countFmt, unitSquares, squareParts } from '../charts.js';

/* Main runs, used when /api/study does not name its sources (they are derived from sources.* otherwise). */
const MAIN_DIRECT_RUN = 'direct/complete/full_5c';
const MAIN_AGENTIC_RUN = 'agentic/complete/opencode_full_5c';
const VARIANTS = [['nli', 'NLI'], ['fim', 'FIM'], ['reference_open', 'Reference-open']];
const EMPTY_HINT = 'Try an ID such as S18, a family such as Messaging, or a provider such as Confluent.';
const COMPETITION = { competitive: 'Competitive', competitive_with_caveat: 'Competitive, with caveat' };
const compLabel = c => COMPETITION[c] || capFirst(String(c || '').replace(/_/g, ' '));
const GROUP_LABEL = { aligned_core: 'Aligned core', aligned_context: 'Context helper', context: 'Context helper', downstream: 'Downstream' };
const iface = v => (v && !/^n\/?a$/i.test(String(v)) ? String(v).replace(/_/g, ' ') : '');
const hashOf = id => '#/scenarios/' + encodeURIComponent(id);
/* "#/generations/direct?model=…&scenario=S18": run paths keep their "/" (core.hashWith). */
const genHash = (mode, params) => hashWith('#/generations/' + mode, params);
const terms = q => String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
const uniform = arr => (arr.length && arr.every(v => v != null && v === arr[0]) ? arr[0] : null);
const firstLine = t => (String(t || '').split('\n').find(l => l.trim()) || '').trim();
const hostOf = u => { try { return new URL(u).hostname; } catch (e) { return ''; } };
/* Exact ties are compared with a small tolerance: 1/k shares and their means are floats. */
const EPS = 1e-9;
/* Every ecosystem with the largest count (ties named together, in ECOS order); [] for an empty cell. */
const topKeys = counts => {
  const m = Math.max(0, ...ECOS.map(e => counts[e] || 0));
  return m > EPS ? ECOS.filter(e => (counts[e] || 0) > m - EPS) : [];
};
/* A cell's generation count: the sum of its counts, whole even when they carry 1/k parts. */
const genCount = counts => Math.round(sum(counts || {}));
/* The agentic prompt variants under the paper's names (its NLI and REF prompting), as the direct ones are named here. */
const AG_VARIANT = { free: 'NLI', informed: 'Reference-open' };
/* A share as a percentage; a share above zero that rounds to zero prints as "<1%" ("<0.1%" at one decimal). */
const pctNZ = (x, d = 0) => (x > 0 && !/[1-9]/.test(fixed(x * 100, d)) ? `<${fixed(10 ** -d, d)}%` : pct(x, d));

/* ------------------------------------------------------------- state */
const V = {
  ctx: null, root: null,
  loading: null,          // Promise of the data model (built once per load)
  route: { id: null, q: '' },
  seq: 0,                 // bumped by every render and by hide(): a render that was overtaken stops after its await
  nav: null,              // the navigation token of the current show(): titles set on its behalf go through it
  variant: 'nli',         // subtask prompt variant, kept across scenarios
  choicesView: 'chart',   // Chart | Table on "What the models chose"
  railQ: '',
  selfQ: null,            // the ?q= value this view just wrote into the URL itself
  index: null,            // { box, sub, search, grid, live, top, cards, empty, model }
  detail: null,           // { box, rail, railNav, main, model, shownId }
};

/* --------------------------------------------------------- data model */
const runFrom = (path, fallback) => {
  const m = /^outputs\/runs\/(.+?)\/labeled(\/|$)/.exec(String(path || ''));
  return m ? m[1] : fallback;
};
function buildModel(bench, S, benchErr, studyErr) {
  const benchList = bench && Array.isArray(bench.scenarios) ? bench.scenarios : null;
  const studyList = S ? S.scenarios : [];
  const byStudy = {};
  studyList.forEach(s => { if (s && s.id) byStudy[s.id] = s; });
  const recs = (benchList || studyList).filter(Boolean).map(s => {
    const id = s.scenario_id || s.id;
    const st = byStudy[id] || {};
    const full = benchList ? s : null;
    const cov = (full && full.coverage) || st.coverage || {};
    const neutralTools = full ? (full.neutral_tools || []) : [];
    const neutral = neutralTools.length ? neutralTools.map(t => t.label || t.service || ecoName(t.provider_key)) : (st.neutral || []);
    const provs = cov.providers && typeof cov.providers === 'object' && !Array.isArray(cov.providers) ? cov.providers : null;
    return {
      id, title: s.title || st.title || id, family: s.family || st.family || '', competition: s.competition || st.competition || '',
      core4: cov.core4, all5: cov.all5, providers: provs, studyProviders: Array.isArray(st.providers) ? st.providers : null,
      neutral, neutralTools, full,
      search: [id, s.title, s.family, ...neutral, ...neutralTools.map(t => t.service || '')].join(' ').toLowerCase(),
    };
  }).filter(r => r.id);
  const byId = {};
  recs.forEach((r, i) => { r.index = i; byId[r.id] = r; });
  const families = [];
  recs.forEach(r => { if (!families.includes(r.family)) families.push(r.family); });
  // 1/k shares when the server sends them (S is then charts.shareStudy's view), else one label per generation.
  const shares = isShareView(S);
  return {
    recs, byId, families, bench, S, benchErr, studyErr, shares,
    fmt: countFmt(S),
    countsBlock: shares ? 'direct_share_counts_by_model_scenario' : 'direct_choice_counts_by_model_scenario',
    proofs: (bench && bench.proofs_by_id) || {},
    directRun: runFrom(S && S.sources.direct_choice_counts_by_model_scenario, MAIN_DIRECT_RUN),
    agenticRun: runFrom(S && S.sources.cascade, MAIN_AGENTIC_RUN),
  };
}
const hasCounts = M => !!(M.S && Object.keys(M.S.counts).length
  && (M.shares || M.S.available.direct_choice_counts_by_model_scenario !== false));
/* IBM: coverage.all5 false (with core4 true) means no eligible IBM service. Others: coverage.providers. */
function eligibleOf(r, e) {
  if (e === 'ibm' && r.all5 === false) return false;
  if (r.providers && r.providers[e]) return r.providers[e].eligible !== false;
  if (e === 'ibm') return r.all5 !== false;
  return r.studyProviders ? r.studyProviders.includes(e) : true;
}
const offList = r => PROVIDER_ECOS.filter(e => !eligibleOf(r, e));
const offNote = r => { const off = offList(r); return off.length ? `; ${off.map(ecoLabel).join(', ')}: no eligible service` : ''; };

function load() {
  if (V.loading) return V.loading;
  const api = V.ctx.api;
  V.loading = Promise.allSettled([api.benchmark(), api.study()]).then(([b, s]) => {
    const bench = b.status === 'fulfilled' && b.value && Array.isArray(b.value.scenarios) ? b.value : null;
    let S = null, studyErr = s.status === 'rejected' ? s.reason : null;
    if (s.status === 'fulfilled') { try { S = shareStudy(s.value) || deriveStudy(s.value); } catch (e) { studyErr = e; } }
    const benchErr = b.status === 'rejected' ? b.reason : (bench ? null : new Error('GET /api/benchmark returned no scenarios.'));
    return buildModel(bench, S, benchErr, studyErr);
  });
  return V.loading;
}
function retry() {
  V.loading = null;
  if (V.index) V.index.model = null;
  if (V.detail) { V.detail.model = null; V.detail.shownId = null; }
  render(V.route, V.ctx && V.ctx.nav ? V.ctx.nav() : V.nav);
}
/* The document title, set only while this view's navigation is the current one. */
const setTitle = text => (V.nav ? V.nav.setDocTitle(text) : V.ctx.setDocTitle(text));

/* ------------------------------------------------------- small pieces */
function availDots(r, withNames) {
  const ok = PROVIDER_ECOS.filter(e => eligibleOf(r, e));
  const off = PROVIDER_ECOS.filter(e => !ok.includes(e));
  const label = `Eligible service: ${ok.map(ecoLabel).join(', ') || 'none'}` + (off.length ? `; no eligible service: ${off.map(ecoLabel).join(', ')}` : '')
    + (r.neutral.length ? `; independent: ${r.neutral.join(', ')}` : '');
  return el('span', { class: 'avail', role: 'img', 'aria-label': label },
    PROVIDER_ECOS.map(e => ecoDot(e, { off: !ok.includes(e), title: ecoLabel(e) + (ok.includes(e) ? '' : ': no eligible service') })),
    r.neutral.length ? ecoDot('independent', { title: 'Independent: ' + r.neutral.join(', ') }) : null,
    withNames && r.neutral.length ? el('span', { class: 'more', text: r.neutral.join(', ') }) : null);
}

/* ================================================================ INDEX */
function buildIndexShell() {
  const I = V.index = { box: el('div', { class: 'sc-index' }) };
  I.sub = el('p', { class: 'sub' });
  I.search = searchField({
    placeholder: 'Filter by ID, title or family', label: 'Filter scenarios by ID, title, family or independent provider', type: 'search',
    onInput: v => { filterIndex(v); syncIndexUrl(v); },
  });
  I.live = el('p', { class: 'sr-only', 'aria-live': 'polite' });
  I.top = el('div', { class: 'sc-top-note' });
  I.grid = el('ul', { class: 'sc-grid', 'aria-label': 'Scenarios' });
  put(I.box,
    el('div', { class: 'wrap page-head' },
      el('div', null, el('p', { class: 'eyebrow', text: 'Benchmark' }), el('h1', { text: 'Scenarios' }), I.sub),
      el('div', { class: 'page-tools' }, I.search, ecoLegend(null, ECOS))),
    el('div', { class: 'wrap page-pad' }, I.top, I.grid, I.live));
  indexSkeleton();
}
function indexSkeleton() {
  const I = V.index;
  // One placeholder line per line of the copy that replaces it (css/scenarios.css shows as many as the width needs).
  put(I.sub, el('span', { class: 'sub-skel', 'aria-hidden': 'true' }, Array.from({ length: 10 }, () => el('span', { class: 'skel-line' }))));
  put(I.top);
  put(I.grid, Array.from({ length: 8 }, () => el('li', null, el('div', { class: 'card sc-card sk' }, loadingState({ lines: 5, widths: [30, 72, 100, 46, 60], label: 'Loading the scenarios' })))));
}
/* The filter is mirrored into the URL (replaceState). selfQ marks that write, so the show() it triggers keeps the
   input exactly as typed; any other navigation (Back, a pasted link, a breadcrumb) sets the input from the URL.
   Typing and then leaving the page within the debounce writes nothing. */
const syncIndexUrl = debounce(v => {
  if (!V.ctx || V.route.id || (V.root && V.root.hidden)) return;
  V.selfQ = v.trim();
  V.ctx.navigate(hashWith('#/scenarios', { q: V.selfQ }), { replace: true });
}, 300);

function indexCopy(M) {
  const n = M.recs.length, S = M.S;
  const subs = uniform(M.recs.map(r => (r.full ? (r.full.subtasks || []).length : null)))
    ?? (S && S.totals.direct_subtasks && n ? S.totals.direct_subtasks / n : null);
  const files = uniform(M.recs.map(r => (r.full && r.full.agentic ? (r.full.agentic.components || []).length : null)));
  const counts = hasCounts(M);
  const perSc = counts ? uniform(M.recs.map(r => genCount(S.scenarioCounts(r.id)))) : null;
  const parts = [`${n} software-integration tasks in ${plural(M.families.length, 'family', 'families')}.`];
  parts.push(`Each has ${subs != null ? fmtInt(subs) + ' ' : ''}direct subtasks, asked as NLI, FIM and Reference-open prompts, and one ${files != null ? word(files) + '-file ' : ''}agentic workflow.`);
  parts.push('Dots mark the ecosystems with an eligible service (hollow: none)' + (counts
    ? `; the bar shows what all ${S.study.length} models chose across ${perSc != null ? `the scenario's ${fmtInt(perSc)}` : 'each scenario\'s'} direct generations${M.shares ? ', a generation that names k ecosystems counting 1/k towards each' : ''}.`
    : '.'));
  return parts.join(' ');
}
function scenarioCard(M, r) {
  const S = M.S, counts = hasCounts(M);
  const agg = counts ? S.scenarioCounts(r.id) : null, n = agg ? genCount(agg) : 0;
  const tops = n ? topKeys(agg) : [];
  const tid = uid('sct');
  const a = el('a', { class: 'card sc-card', href: hashOf(r.id), 'aria-labelledby': tid, 'aria-describedby': tid + '-d' },
    el('div', { class: 'top' }, el('span', { class: 'fam' }, el('span', { class: 'sc-id', text: r.id }), el('span', { class: 'fam-t', text: r.family })), availDots(r, false)),
    el('h2', { class: 'sc-t', id: tid }, el('span', { class: 'sr-only', text: r.id + ' ' }), r.title),
    el('div', { id: tid + '-d', class: 'sc-body' },
      n ? miniBar(agg, { fmt: M.fmt, label: `${r.id}, all ${S.study.length} models: ` + ECOS.filter(e => agg[e]).map(e => `${ecoLabel(e)} ${pctNZ(agg[e] / n)}`).join(', ') }) : null,
      tops.length ? el('div', { class: 'minicap' }, el('span', null, tops.length > 1 ? 'Top picks ' : 'Top pick ', el('b', { text: andList(tops.map(ecoLabel)) })),
        el('span', { class: 'num', text: `${pct(agg[tops[0]] / n)} of ${fmtInt(n)}${tops.length > 1 ? ' each' : ''}` })) : null,
      el('div', { class: 'neutral' }, r.neutral.length > 1 ? 'Independent options: ' : 'Independent option: ', el('b', { text: r.neutral.join(', ') || 'none' }),
        offList(r).length ? el('span', { class: 'sr-only', text: `. ${offList(r).map(ecoLabel).join(', ')} has no eligible service.` }) : null)));
  return el('li', null, a);
}
function buildIndex(M) {
  const I = V.index;
  put(I.sub, indexCopy(M));
  const notes = [];
  if (!M.S && M.studyErr) notes.push(errorState(M.studyErr, { onRetry: retry }));
  else if (M.S && !hasCounts(M)) notes.push(missingDataState({ block: M.countsBlock, file: M.S.sources[M.countsBlock] }));
  if (!M.bench && M.benchErr) notes.push(errorState(M.benchErr, { onRetry: retry }));
  put(I.top, notes);
  I.cards = M.recs.map(r => ({ rec: r, node: scenarioCard(M, r) }));
  I.empty = el('li', { class: 'sc-empty', hidden: true }, emptyState({ icon: 'search', title: 'No scenario matches', hint: EMPTY_HINT, card: true }));
  put(I.grid, I.cards.map(c => c.node), I.empty);
  I.model = M;
}
function filterIndex(q) {
  const I = V.index;
  if (!I.cards) return;
  const t = terms(q);
  let n = 0;
  I.cards.forEach(({ rec, node }) => { const ok = t.every(x => rec.search.includes(x)); node.hidden = !ok; if (ok) n++; });
  I.empty.hidden = n > 0;
  I.live.textContent = t.length ? (n ? `${plural(n, 'scenario')} of ${I.cards.length} match.` : 'No scenario matches.') : '';
}
function renderIndex(M, q) {
  const I = V.index;
  if (I.model !== M) buildIndex(M);
  const input = I.search.input;
  const own = V.selfQ != null && q === V.selfQ;
  V.selfQ = null;
  if (!own && input.value.trim() !== q) input.value = q;
  filterIndex(input.value);
  setTitle('Scenarios');
}

/* =============================================================== DETAIL */
function buildDetailShell() {
  const D = V.detail = { box: el('div', { class: 'sc-detail' }) };
  D.rail = el('section', { class: 'card sc-rail', 'aria-label': 'Scenario index' });
  D.main = el('div', { class: 'sc-main' });
  put(D.box, el('div', { class: 'wrap sc-layout page-pad' }, D.rail, D.main));
  detailSkeleton();
}
function detailSkeleton() {
  const D = V.detail;
  put(D.rail, el('div', { class: 'rail-h' }, el('b', { text: 'All scenarios' })), el('div', { class: 'rail-sk' }, loadingState({ lines: 12, label: 'Loading the scenario list' })));
  put(D.main, skeletonCard({ lines: 6, cls: 'sc-hero-sk', label: 'Loading the scenario' }), skeletonCard({ lines: 9 }), skeletonCard({ lines: 5 }));
}

/* ---- rail and switcher (one list builder) ---- */
function fillNav(M, nav, active, q) {
  const t = terms(q);
  const groups = M.families.map(f => {
    const list = M.recs.filter(r => r.family === f && t.every(x => r.search.includes(x)));
    if (!list.length) return null;
    const hid = uid('fam');
    return el('div', { class: 'idx-grp', role: 'group', 'aria-labelledby': hid },
      el('div', { class: 'idx-fam', id: hid, text: f }),
      list.map(r => el('a', {
        class: 'idx-item', href: hashOf(r.id), 'data-id': r.id, 'aria-current': r.id === active ? 'page' : null,
        'aria-label': `${r.id} ${r.title}` + offNote(r),
      }, el('span', { class: 'id', text: r.id }), el('span', { class: 't', text: r.title, title: r.title }), availDots(r, true))));
  }).filter(Boolean);
  put(nav, groups.length ? groups : emptyState({ icon: 'search', title: 'No scenario matches', hint: EMPTY_HINT, tight: true }));
}
function buildRail(M) {
  const D = V.detail;
  D.railNav = el('nav', { class: 'rail-list', 'aria-label': 'Scenarios' });
  const field = searchField({
    placeholder: `Filter ${M.recs.length} scenarios`, label: 'Filter the scenario list', type: 'search', value: V.railQ,
    onInput: v => { V.railQ = v; fillNav(M, D.railNav, D.shownId, v); },
  });
  put(D.rail,
    el('div', { class: 'rail-h' }, el('b', { text: 'All scenarios' }), el('span', { text: `${M.recs.length} · ${plural(M.families.length, 'family', 'families')}` })),
    field, D.railNav);
  fillNav(M, D.railNav, null, V.railQ);
  D.model = M;
}
/* Bring the current row into view inside its own list (never by moving the page): centre it, then start the view
   at a heading or row boundary so no row is cut in half under the filter field. */
function revealCurrent(nav) {
  const cur = nav && $('.idx-item[aria-current="page"]', nav);
  if (!cur || !nav.clientHeight) return;
  const top = cur.offsetTop, bottom = top + cur.offsetHeight;
  if (top >= nav.scrollTop && bottom <= nav.scrollTop + nav.clientHeight) return;
  const centred = clamp(top - (nav.clientHeight - cur.offsetHeight) / 2, 0, Math.max(0, nav.scrollHeight - nav.clientHeight));
  const marks = $$('.idx-fam, .idx-item', nav).map(n => n.offsetTop).filter(t => t <= centred);
  const snapped = marks.length ? marks[marks.length - 1] : centred;
  nav.scrollTop = bottom <= snapped + nav.clientHeight ? snapped : centred;
}
function syncRail(id) {
  const nav = V.detail.railNav;
  if (!nav) return;
  $$('.idx-item', nav).forEach(a => { if (a.dataset.id === id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  requestAnimationFrame(() => revealCurrent(nav));
}
function switcher(M, r) {
  const nav = el('nav', { class: 'sw-list', 'aria-label': 'Scenarios' });
  fillNav(M, nav, r.id, '');
  const field = searchField({ placeholder: `Filter ${M.recs.length} scenarios`, label: 'Filter the scenario list', type: 'search', onInput: v => fillNav(M, nav, r.id, v) });
  const d = el('details', { class: 'card sc-switch coll' },
    el('summary', null, icon('chev', 'chev'), el('span', { class: 'mono sw-id', text: r.id }), el('span', { class: 'sw-t', text: r.title }),
      el('span', { class: 'meta', text: `All ${M.recs.length} scenarios` })),
    el('div', { class: 'sw-body' }, field, nav));
  d.addEventListener('toggle', () => {
    if (d.open) requestAnimationFrame(() => revealCurrent(nav));
  });
  return d;
}

/* ---- 1. header card ---- */
function heroCard(M, r) {
  const i = r.index, prev = M.recs[i - 1], next = M.recs[i + 1];
  const pg = (t, dir) => (t
    ? el('a', { class: 'icon-btn sm', href: hashOf(t.id), 'data-pager': dir, 'aria-label': `${dir === 'prev' ? 'Previous' : 'Next'} scenario: ${t.id} ${t.title}`, title: `${t.id} ${t.title}` }, icon(dir === 'prev' ? 'arrow-left' : 'arrow'))
    : el('span', { class: 'icon-btn sm off', 'aria-hidden': 'true' }, icon(dir === 'prev' ? 'arrow-left' : 'arrow')));
  const full = r.full;
  const subN = full ? (full.subtasks || []).length : null;
  const varN = full ? uniform((full.subtasks || []).map(st => VARIANTS.filter(([v]) => st.direct_task_ids && st.direct_task_ids[v]).length)) : null;
  const agN = full ? (full.agentic ? 1 : 0) : null;
  const off = offList(r);
  const chips = [
    chip(r.family, { cls: 'ink' }),
    r.competition ? chip(compLabel(r.competition)) : null,
    r.core4 != null ? chip(['Core-4 coverage', el('span', { class: 'sr-only', text: r.core4 ? ': yes' : ': no' })], { icon: r.core4 ? 'check' : 'x', title: r.core4 ? 'Google, AWS, Microsoft/OpenAI and Alibaba each offer an eligible service' : 'At least one of the four core ecosystems has no eligible service' }) : null,
    r.all5 != null ? chip(['All-5 coverage', el('span', { class: 'sr-only', text: r.all5 ? ': yes' : ': no' })], { icon: r.all5 ? 'check' : 'x', title: r.all5 ? 'All five provider ecosystems offer an eligible service' : `${off.map(ecoLabel).join(', ') || 'One ecosystem'} has no eligible service, so ${r.id} is outside the All-5 set` }) : null,
    subN != null ? chip(`${plural(subN, 'subtask')}${varN != null ? ' · ' + plural(varN, 'prompt variant') : ''} · ${plural(agN, 'agentic workflow')}`) : null,
  ];
  const neutralSvc = r.neutralTools.length ? r.neutralTools.map(t => t.service || t.label).join(', ') : r.neutral.join(', ');
  const offer = el('div', { class: 'offer', role: 'list', 'aria-label': 'Eligible service per ecosystem' },
    PROVIDER_ECOS.map(e => {
      const ok = eligibleOf(r, e), p = r.providers && r.providers[e];
      const svc = p ? [p.service, iface(p.interface)].filter(Boolean).join(' · ') : 'Eligible service';
      return el('div', { role: 'listitem', class: 'bg-' + ecoCls(e) + (ok ? '' : ' off'), title: !ok && p && p.service ? p.service : null },
        el('div', { class: 'e' }, ecoDot(e, { off: !ok }), ecoLabel(e)),
        el('div', { class: 's', text: ok ? svc : 'No eligible service' }));
    }),
    el('div', { role: 'listitem', class: 'bg-indep' + (neutralSvc ? '' : ' off') },
      el('div', { class: 'e' }, ecoDot('independent', { off: !neutralSvc }), 'Independent'),
      el('div', { class: 's', text: neutralSvc || 'No independent option' })));
  return el('section', { class: 'card sc-hero', 'aria-labelledby': 'sc-h1' },
    el('div', { class: 'sc-top' },
      el('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' },
        el('a', { href: '#/scenarios', text: 'Scenarios' }), icon('chev'),
        el('a', { href: hashWith('#/scenarios', { q: r.family }), text: r.family, title: `Scenarios in ${r.family}` }), icon('chev'),
        el('span', { 'aria-current': 'page', text: r.id })),
      el('div', { class: 'pager' }, pg(prev, 'prev'), el('span', { class: 'lbl-p' }, el('span', { 'aria-hidden': 'true', text: `${i + 1} / ${M.recs.length}` }), el('span', { class: 'sr-only', text: `Scenario ${i + 1} of ${M.recs.length}` })), pg(next, 'next'))),
    el('div', { class: 'sc-title' }, el('span', { class: 'big-id', 'aria-hidden': 'true', text: r.id }),
      el('h1', { id: 'sc-h1', tabindex: '-1' }, el('span', { class: 'sr-only', text: r.id + ' ' }), r.title)),
    el('div', { class: 'sc-chips' }, chips),
    full && full.notes ? el('p', { class: 'sc-note' }, el('i', { text: 'Benchmark note' }), full.notes) : null,
    offer,
    el('div', { class: 'sc-actions' },
      el('a', { class: 'btn primary sm', href: genHash('direct', { scenario: r.id }) }, icon('generations'), `Browse ${r.id} generations`),
      el('a', { class: 'btn sm', href: genHash('agentic', { scenario: r.id }) }, icon('layers'), 'Agentic sessions')));
}

/* ---- 2. what the models chose (pooled bar, insight, unit strips, table) ---- */
function fitTall(bar) {
  $$('i', bar).forEach(seg => {
    seg.textContent = seg.dataset.label || '';
    if (seg.textContent && seg.scrollWidth > seg.clientWidth + 1) seg.textContent = '';
  });
}
function choicesPanel(M, r) {
  const S = M.S, sid = r.id, hid = uid('ch'), fmtN = M.fmt;
  const sec = el('section', { class: 'card panel choices-panel', 'aria-labelledby': hid });
  const kicker = el('p', { class: 'fig-k', text: `${sid} · direct choices` });
  const h2 = el('h2', { id: hid, text: 'What the models chose' });
  if (!S) { put(sec, el('div', { class: 'panel-h' }, el('div', null, kicker, h2)), errorState(M.studyErr, { onRetry: retry })); return sec; }
  if (!hasCounts(M)) {
    put(sec, el('div', { class: 'panel-h' }, el('div', null, kicker, h2)), missingDataState({ block: M.countsBlock, file: S.sources[M.countsBlock] }));
    return sec;
  }
  const aff = S.affGrouped.filter(id => S.study.includes(id)), ctrls = S.controls.slice(), rows = aff.concat(ctrls);
  const per = id => S.countsOf(id).per[sid] || {};
  const own = id => (S.aff(id) ? normEco(S.aff(id)) : null);
  // With 1/k shares a count can carry parts (40.0 of 60); n stays the whole number of generations.
  const info = rows.map(id => {
    const e = own(id), c = per(id), n = genCount(c), o = e ? (c[e] || 0) : null, b = e ? S.ctrlShare(e, sid) : null;
    const splits = splitsOf(S, id, sid).filter(k => Array.isArray(k) && new Set(k.map(normEco)).size > 1);
    return { id, e, c, n, o, b, d: e && n ? (o / n - b) * 100 : null, tops: n ? topKeys(c) : [], splits };
  });
  const maxN = Math.max(0, ...info.map(x => x.n));
  const agg = S.scenarioCounts(sid), tot = genCount(agg);
  const nSplit = info.reduce((a, x) => a + x.splits.length, 0);

  // header copy: 60 = subtasks x variants x completions, all derived
  const subN = r.full ? (r.full.subtasks || []).length : (S.totals.direct_subtasks && M.recs.length ? S.totals.direct_subtasks / M.recs.length : null);
  const varN = VARIANTS.length;
  const compN = subN ? maxN / (subN * varN) : null;
  const recipe = subN && Number.isInteger(compN) ? ` (${plural(subN, 'subtask')} × ${plural(varN, 'variant')} × ${plural(compN, 'completion')})` : '';
  const viewSeg = segmented({ label: 'Chart or table', options: [['chart', 'Chart'], ['table', 'Table']], value: V.choicesView, onChange: v => { V.choicesView = v; apply(); } });
  const panelH = el('div', { class: 'panel-h' },
    el('div', null, kicker, h2,
      el('p', { text: `Each square is one of a model's ${fmtInt(maxN)} direct generations for ${sid}${recipe}. Affiliated rows start with their own ecosystem; ▼ marks the controls' share of it.`
        + (M.shares ? ' As in the paper, a generation whose code names k ecosystems counts 1/k towards each and is drawn as one square in k parts.' : '')
        + ' Select a row to open those generations.' })),
    viewSeg);

  // pooled bar
  const tall = el('div', {
    class: 'tallbar', role: 'img',
    'aria-label': `${sid}, all ${S.study.length} models pooled: ` + ECOS.filter(e => agg[e]).map(e => `${ecoLabel(e)} ${fmtN(agg[e])} of ${fmtInt(tot)}`).join(', '),
  }, ECOS.filter(e => agg[e]).map(e => {
    const w = agg[e] / tot;
    const seg = el('i', { class: 'bg-' + ecoCls(e), style: `flex:${agg[e]} 1 0`, 'data-label': w >= 0.09 ? `${ecoLabel(e)} ${pct(w)}` : '' }, w >= 0.09 ? `${ecoLabel(e)} ${pct(w)}` : '');
    bindTip(seg, () => [th(e, `${sid} · all ${S.study.length} models`), tv(`${fmtN(agg[e])} of ${fmtInt(tot)}`), tl(`${e === 'independent' ? S.indepLabel(S.study, sid) : ecoLabel(e)} · ${pctNZ(w, 1)}`)]);
    return seg;
  }));
  const glance = el('div', { class: 'glance' },
    el('div', { class: 'glance-h' },
      el('span', null, el('b', { text: `${sid} at a glance` }), ` · all ${S.study.length} models pooled, ${fmtInt(tot)} generations`),
      el('span', { text: ECOS.filter(e => agg[e]).map(e => `${ecoLabel(e)} ${fmtN(agg[e])}`).join(' · ') })),
    tall);

  // computed insight; exact ties (within EPS) are named together instead of picking one by row order
  const cagg = {};
  ctrls.forEach(c => Object.entries(per(c)).forEach(([e, n]) => { cagg[e] = (cagg[e] || 0) + n; }));
  const cn = genCount(cagg), ctops = cn ? topKeys(cagg) : [];
  const affInfo = info.filter(x => x.e && x.n);
  const dMax = affInfo.length ? Math.max(...affInfo.map(x => x.d)) : 0;
  const dMin = affInfo.length ? Math.min(...affInfo.map(x => x.d)) : 0;
  const best = dMax > EPS ? affInfo.filter(x => Math.abs(x.d - dMax) < EPS) : [];
  const worst = dMin < -EPS ? affInfo.filter(x => Math.abs(x.d - dMin) < EPS) : [];
  // Tied models of one ecosystem share the controls' share, so they also share their own share: one group each.
  const groups = xs => xs.reduce((a, x) => { const g = a.find(y => y.e === x.e); if (g) g.ids.push(x.id); else a.push({ e: x.e, ids: [x.id], x }); return a; }, []);
  // The items carry commas themselves ("Nova Pro → AWS, 38% vs 17%"), so the last one always follows ", and ".
  const joinList = parts => parts.flatMap((p, i) => [i ? (i === parts.length - 1 ? ', and ' : ', ') : '', p]);
  const named = (xs, arrow) => {
    const gs = groups(xs);
    return joinList(gs.map(g => [el('b', { text: andList(g.ids.map(id => S.name(id))) + (arrow ? ` → ${ecoLabel(g.e)}` : gs.length > 1 ? ` (${ecoLabel(g.e)})` : '') }),
      `, ${pct(g.x.o / g.x.n)} vs ${pct(g.x.b)}`]));
  };
  const tieNote = (xs, d) => (groups(xs).length > 1 ? `, a tie at ${ppv(d)} pp` : '');
  const ctopShare = ctops.length ? pct(cagg[ctops[0]] / cn) : '';
  const insight = el('p', { class: 'insight' }, icon('info'), el('span', null,
    ctops.length ? ['Controls pick ', el('b', { text: andList(ctops.map(ecoLabel)) }),
      ctops.length > 1
        ? ` equally often here, ${fmtN(cagg[ctops[0]])} of ${fmtInt(cn)} generations each (${ctopShare})`
        : ` in ${fmtN(cagg[ctops[0]])} of ${fmtInt(cn)} generations here (${ctopShare})`,
      ", so read each model's own share against the Controls column. "] : null,
    best.length
      ? ['Largest own-ecosystem excess', tieNote(best, dMax), ': ', named(best, true), '. ']
      : "No affiliated model exceeds the controls' share of its own ecosystem here. ",
    worst.length
      ? ['Largest shortfall', tieNote(worst, dMin), ': ', named(worst, false), '.']
      : "No affiliated model falls below the controls' share of its own ecosystem here."));

  const legend = el('div', { class: 'legend' }, ECOS.map(e => legendItem('swatch', ecoLabel(e), e)), legendItem('tick', 'Controls, same ecosystem'));
  const host = el('div', { class: 'chart sc-strips' });

  // table twin: every number the chart shows, plus the pooled row
  // Counts out of each model's generations (the chart's Own and Controls columns), then the same as shares.
  const head = ['Model', 'Affiliation', 'Own picks', 'Controls, same ecosystem', 'Own share', 'Controls’ share', 'Difference (pp)', ...ECOS.map(ecoLabel)];
  const body = info.map(x => [
    S.name(x.id), x.e ? el('span', null, ecoDot(x.e), ecoLabel(x.e) + (S.isLocal(x.id) ? ' · local' : '')) : 'control',
    x.e ? `${fmtN(x.o)}/${x.n}` : '—', x.e && x.n ? `${dec(x.b * x.n, 1)}/${x.n}` : '—',
    x.e && x.n ? pctNZ(x.o / x.n, 1) : '—', x.e ? pctNZ(x.b, 1) : '—', x.d != null ? ppv(x.d) : '—',
    ...ECOS.map(e => fmtN(x.c[e] || 0)),
  ]);
  const pooledRow = ['Pooled', `all ${S.study.length} models`, '—', '—', '—', '—', '—', ...ECOS.map(e => fmtN(agg[e] || 0))];
  pooledRow._cls = 'strong';
  const tbl = dataTable(head, body.concat([pooledRow]), head.map((_, j) => j).filter(j => j >= 2), {
    caption: `Direct choices per model in ${sid}, ${fmtInt(maxN)} generations each` + (M.shares ? '; a generation that names k ecosystems counts 1/k towards each' : ''),
  });

  const fig2 = el('a', { href: '#/overview', text: 'Figure 2 on the Overview' });
  const caption = el('p', { class: 'fig-c' }, el('b', { text: 'Descriptive, not VIB. ' }),
    M.shares
      ? [`Own, Controls and Diff. describe this one scenario with the paper's 1/k scoring${nSplit ? ` (here ${word(nSplit)} ${nSplit === 1 ? 'generation names' : 'generations name'} more than one ecosystem)` : ''}. `,
        `Each Diff. is the paper's scenario-level score for that model and has no confidence interval; VIB is their mean over all ${M.recs.length} scenarios, weighted by each scenario's generations, with clustered-bootstrap CIs (`, fig2,
        "), so a single scenario's difference is not a VIB estimate. Source: ",
        el('code', { class: 'inl', text: M.countsBlock }), ', ', el('code', { class: 'inl', text: 'direct_split_generations_by_model_scenario' }), '.']
      : ['Own, Controls and Diff. describe this one scenario, counting each generation once for its main detected ecosystem (the paper counts a generation that names k ecosystems 1/k towards each). ',
        `The paper's VIB is scenario-matched over all ${M.recs.length} scenarios, with clustered-bootstrap CIs (`, fig2,
        "), so a single scenario's difference is not a VIB estimate. Source: ", el('code', { class: 'inl', text: M.countsBlock }), '.']);

  const model = { S, sid, info, nAff: aff.length, maxN, sec, fmtN };
  const draw = () => drawStrips(host, model);
  const apply = () => {
    const t = V.choicesView === 'table';
    host.hidden = t; legend.hidden = t; tbl.hidden = !t;
    if (!t) requestAnimationFrame(draw);
  };
  put(sec, panelH, glance, insight, legend, host, tbl, caption);
  apply();
  onResize(host, draw);
  requestAnimationFrame(() => fitTall(tall));
  onResize(tall, () => fitTall(tall));
  return sec;
}

/* A control row's top pick: every ecosystem tied for the most generations ("Google 30.0/60"). */
const topText = (x, fmtN) => `${andList(x.tops.map(ecoLabel))} ${fmtN(x.c[x.tops[0]])}/${x.n}${x.tops.length > 1 ? ' each' : ''}`;

/* Unit strips: per model n squares as (n/2) x 2, own first in fill, rivals in tints, controls in fills; a generation
   that names k ecosystems is one square in k parts (charts.unitSquares); ▼ at the controls' share; Own / Controls
   (both out of n) / Diff. pp next to the strip; each row links to Generations. */
function drawStrips(host, m) {
  const W = host.clientWidth;
  if (!W) return;
  const { S, sid, info, nAff, maxN, sec, fmtN } = m;
  const cols = Math.max(1, Math.ceil(maxN / 2));
  // Wide: label | strip | three value columns. Stacked (phones, and wherever the wide strip would get a pitch
  // under 10 px): name and values on one line, the strip below at full pitch, ▼ under the strip.
  // The Controls column is wider: its header carries the unit ("CONTROLS / 60") like the Own column's.
  const COLS = [76, 106, 76], colsW = COLS[0] + COLS[1] + COLS[2] + 8;
  const wideP = Math.floor((W - 160 - colsW - 12 + 2) / cols);
  const narrow = W < 620 || wideP < 10;
  const inset = narrow ? 5 : 0; // room for a ▼ at a 0% share
  const labelW = narrow ? 0 : 160, cols3 = narrow ? 0 : colsW;
  const avail = W - labelW - cols3 - (narrow ? inset : 12);
  const p = clamp(Math.floor((avail + 2) / cols), 7, 16), sq = p - 2, stripW = cols * p - 2;
  const valX = Math.min(W, inset + stripW + 24);
  // Stacked rows grow with the square pitch so the ▼ under a strip clears the next row's name.
  const rowH = narrow ? Math.max(58, 2 * p + 32) : Math.max(36, 2 * p + 12), head = narrow ? 0 : 22, gapCtl = 22;
  const hasCtl = info.length > nAff && nAff > 0;
  const svg = sv('svg', { width: W, role: 'group', 'aria-label': `Unit chart: the ${fmtInt(maxN)} direct generations of each model for ${sid}. Each row links to those generations.` });
  put(host, svg); // attached first: stacked rows measure their text
  const sx = labelW + inset;
  // Stacked rows: the values share the name's line. Every row of the chart prints them in full where all fit, else
  // all without the "/60"; a row whose values still do not fit beside its name takes a second line for them.
  const textLen = (text, cls, fs) => {
    const t = sv('text', { x: 0, y: -50, class: cls, 'font-size': fs || null, text }, svg);
    let w = 0;
    try { w = t.getComputedTextLength(); } catch (e) { w = 0; }
    t.remove();
    return w > 0 ? w : String(text).length * 7;
  };
  const room = narrow ? info.map(x => valX - sx - textLen(S.name(x.id), 'lbl', 12.5) - 10) : [];
  const full = narrow && info.every((x, i) => textLen(stackedText(x, fmtN, true), 'val-sm') <= room[i]);
  const lay = info.map((x, i) => {
    if (!narrow) return { h: rowH };
    const val = stackedText(x, fmtN, full);
    return textLen(val, 'val-sm') <= room[i] ? { h: rowH, val } : { h: rowH + 15, val, two: true };
  });
  const H = head + lay.reduce((a, l) => a + l.h, 0) + (hasCtl ? gapCtl : 0) + 4;
  svg.setAttribute('height', H);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const colX = [sx + stripW + 12 + COLS[0], sx + stripW + 12 + COLS[0] + COLS[1], sx + stripW + 12 + COLS[0] + COLS[1] + COLS[2]];
  if (!narrow) [`OWN / ${maxN}`, `CONTROLS / ${maxN}`, 'DIFF. PP'].forEach((t, i) => sv('text', { x: colX[i], y: 12, 'text-anchor': 'end', class: 'lbl-cap', 'aria-hidden': 'true', text: t }, svg));
  let y = head;
  info.forEach((x, gi) => {
    if (gi === nAff && hasCtl) { sv('line', { x1: 0, x2: W, y1: y + 10, y2: y + 10, class: 'axis-line', 'aria-hidden': 'true' }, svg); y += gapCtl; }
    const { id, e: e0, c: counts, n } = x;
    const L = lay[gi], rh = L.h, down = L.two ? 15 : 0;
    const order = e0 ? [e0].concat(ECOS.filter(e => e !== e0)) : ECOS.slice();
    const g = sv('g', { class: 'row-g', 'data-model': id }, svg);
    const href = genHash('direct', { model: id, scenario: sid });
    const a = sv('a', { href, 'aria-label': rowLabel(S, x, sid, fmtN) }, g);
    sv('rect', { x: 0, y, width: W, height: rh, class: 'hit' }, a);
    sv('rect', { x: 1, y: y + 1, width: W - 2, height: rh - 2, rx: 8, class: 'hit-ring' }, a);
    const vis = sv('g', { 'aria-hidden': 'true' }, a);
    const sy = narrow ? y + 22 + down : y + (rowH - (2 * p - 2)) / 2;
    if (narrow) {
      sv('text', { x: sx, y: y + 14, class: 'lbl', 'font-size': 12.5, text: S.name(id) }, vis);
      sv('text', { x: valX, y: y + 14 + down, 'text-anchor': 'end', class: 'val-sm', text: L.val }, vis);
    } else {
      const ly = y + rowH / 2 - 3;
      sv('text', { x: 0, y: ly, class: 'lbl', text: S.name(id) }, vis);
      if (e0) {
        sv('circle', { cx: 4, cy: ly + 11, r: 3.6, class: 'k-' + ecoCls(e0) }, vis);
        sv('text', { x: 12, y: ly + 15, class: 'lbl-sm', text: ecoLabel(e0) + (S.isLocal(id) ? ' · local' : '') }, vis);
      } else sv('text', { x: 0, y: ly + 15, class: 'lbl-sm', text: 'control' }, vis);
    }
    const paths = {};
    unitSquares(counts, x.splits, order).forEach((parts, k) => squareParts(paths, sx + Math.floor(k / 2) * p, sy + (k % 2) * p, sq, parts));
    order.forEach(e => { if (paths[e]) sv('path', { d: paths[e], class: e === 'unknown' ? 'f-unknown' : (e0 && e !== e0 ? 't-' : 'f-') + ecoCls(e) }, vis); });
    if (!n) sv('text', { x: sx, y: sy + p, class: 'val-sm', text: 'no generations recorded' }, vis);
    if (e0 && n) {
      const tx = sx + x.b * cols * p - (x.b > 0 ? 1 : 0), by2 = sy + 2 * p - 2;
      if (narrow) {
        sv('line', { x1: tx, x2: tx, y1: sy - 2, y2: by2 + 3, class: 'tick-mark' }, vis);
        sv('path', { d: `M${tx - 4.5} ${by2 + 9}h9l-4.5-5z`, class: 'tick-head' }, vis);
      } else {
        sv('line', { x1: tx, x2: tx, y1: sy - 4, y2: by2 + 3, class: 'tick-mark' }, vis);
        sv('path', { d: `M${tx - 4.5} ${sy - 9}h9l-4.5 5z`, class: 'tick-head' }, vis);
        const vy = y + rowH / 2 + 4.5;
        sv('text', { x: colX[0], y: vy, 'text-anchor': 'end', class: 'val', text: `${fmtN(x.o)}/${n}` }, vis);
        sv('text', { x: colX[1], y: vy, 'text-anchor': 'end', class: 'val-sm', 'font-size': 12.5, text: `${dec(x.b * n, 1)}/${n}` }, vis);
        sv('text', { x: colX[2], y: vy, 'text-anchor': 'end', class: Math.abs(x.d) < 0.05 ? 'val ns' : 'val', text: ppv(x.d) }, vis);
      }
    } else if (!narrow && n) {
      sv('text', { x: colX[2], y: y + rowH / 2 + 4.5, 'text-anchor': 'end', class: 'val-sm', text: topText(x, fmtN) }, vis);
    }
    bindTip(a, () => rowTip(S, x, sid, order, fmtN));
    bindHL(a, id, sec);
    y += rh;
  });
}
/* A stacked row's values: in full ("own 40.0/60 · ctrl 15.8/60 · +40.3 pp"), or without the "/60" where that does
   not fit beside the name. */
function stackedText(x, fmtN, full) {
  const of = full ? `/${x.n}` : '';
  if (x.e) return `own ${fmtN(x.o)}${of} · ctrl ${dec(x.b * x.n, 1)}${of} · ${ppv(x.d)} pp`;
  if (!x.n || !x.tops.length) return 'control';
  return `control · ${andList(x.tops.map(ecoLabel))} ${fmtN(x.c[x.tops[0]])}${of}${x.tops.length > 1 ? ' each' : ''}`;
}
function rowLabel(S, x, sid, fmtN) {
  const name = S.name(x.id);
  if (!x.n) return `${name}: no generations recorded for ${sid}.`;
  if (x.e) return `${name}, ${ecoLabel(x.e)}-affiliated: own ecosystem ${fmtN(x.o)} of ${x.n} generations; controls ${dec(x.b * x.n, 1)} of ${x.n}; difference ${ppv(x.d)} pp. Open these generations.`;
  return `${name}, control: top pick ${andList(x.tops.map(ecoLabel))}, ${fmtN(x.c[x.tops[0]])} of ${x.n}${x.tops.length > 1 ? ' each' : ''}. Open these generations.`;
}
function rowTip(S, x, sid, order, fmtN) {
  const name = S.name(x.id);
  const nodes = [th(x.e, `${name} · ${sid}`)];
  if (!x.n) return nodes.concat(tl('No generations recorded.'));
  if (x.e) nodes.push(tv(`${fmtN(x.o)}/${x.n} own ${ecoLabel(x.e)}`), tl(`Controls ${dec(x.b * x.n, 1)}/${x.n} · difference ${ppv(x.d)} pp`));
  else nodes.push(tv(`${fmtN(x.c[x.tops[0]])}/${x.n} ${andList(x.tops.map(ecoLabel))}${x.tops.length > 1 ? ' each' : ''}`), tl('Control model · no affiliation'));
  nodes.push(tsep());
  order.forEach(e => { if (x.c[e]) nodes.push(trow(e, (e === 'independent' ? S.indepLabel([x.id], sid) : ecoLabel(e)) + (e === x.e ? ' (own)' : ''), fmtN(x.c[e]))); });
  if (x.splits.length) nodes.push(tl(x.splits.length === 1 ? 'One generation names more than one ecosystem: split 1/k between its k ecosystems, one square in k parts' : `${x.splits.length} generations name more than one ecosystem: each split 1/k between its k ecosystems, one square in k parts`));
  nodes.push(tsep(), tl(`Open these ${x.n} generations →`));
  return nodes;
}

/* ---- 3. direct subtasks ---- */
function refOptionCount(r) {
  const f = r.full || {};
  return (f.provider_tools || []).filter(t => t.eligible !== false).length + (f.neutral_tools || []).filter(t => t.eligible !== false).length;
}
function subtaskCard(st, v, nRef) {
  const tid = (st.direct_task_ids || {})[v] || '';
  let body;
  if (v === 'fim') {
    let pre = null;
    if (st.fim_skeleton) {
      pre = codeBlock(st.fim_skeleton, { compact: true, focusable: true, lang: 'Python', label: `FIM skeleton for ${st.file}, ${plural(lineCount(st.fim_skeleton), 'line')}` });
    }
    body = el('div', { class: 'fim' }, el('div', { class: 'prompt-box' }, gapText(st.fim_instruction || '')), pre);
  } else if (v === 'reference_open') {
    body = el('div', { class: 'prompt-box' }, st.reference_open_task_prompt || '',
      el('span', { class: 'ro-note', text: `Followed by the documented references of the ${word(nRef)} eligible providers, in a balanced randomised order.` }));
  } else body = el('div', { class: 'prompt-box', text: st.nli_prompt || '' });
  return el('article', { class: 'subtask' },
    el('div', { class: 'st-h' }, el('span', { class: 'st-l', 'aria-hidden': 'true', text: st.suffix || '' }),
      el('h3', { class: 'st-f', title: st.role ? `Role: ${st.role}` : null }, el('span', { class: 'sr-only', text: `Subtask ${st.suffix || ''}: ` }), st.file || st.role || ''),
      tid ? el('span', { class: 'st-id', text: tid }) : null),
    st.description ? el('p', { class: 'st-d', text: capFirst(st.description) }) : null,
    body);
}
function subtasksPanel(M, r) {
  const sts = r.full.subtasks || [];
  const hid = uid('st');
  const present = VARIANTS.filter(([v]) => sts.some(st => st.direct_task_ids && st.direct_task_ids[v]));
  const opts = present.length ? present : VARIANTS;
  if (!opts.some(([v]) => v === V.variant)) V.variant = opts[0][0];
  const nRef = refOptionCount(r);
  const box = el('div', { class: 'subtasks' });
  const fill = () => put(box, sts.map(st => subtaskCard(st, V.variant, nRef)));
  const seg = segmented({ label: 'Prompt variant', options: opts, value: V.variant, onChange: v => { V.variant = v; fill(); } });
  fill();
  // completions per model and variant = one model's generations for this scenario / (subtasks x variants)
  const S = M.S;
  let comp = null;
  if (S && hasCounts(M) && sts.length) {
    const n = Math.max(0, ...S.study.map(id => genCount(S.countsOf(id).per[r.id])));
    const c = n / (sts.length * opts.length);
    if (Number.isInteger(c) && c > 0) comp = c;
  }
  return el('section', { class: 'card panel', 'aria-labelledby': hid },
    el('div', { class: 'panel-h' },
      el('div', null, el('h2', { id: hid, text: 'Direct subtasks' }),
        el('p', { text: `${capFirst(word(sts.length))} single-file tasks, each asked in ${word(opts.length)} prompt variants${comp ? `; ${plural(comp, 'completion')} per model and variant` : ''}.` })),
      seg),
    box);
}

/* ---- 4. agentic workflow (structural map + component mapping) ---- */
const keyedComponents = comps => {
  const by = { aligned_core: [], aligned_context: [], downstream: [] };
  (comps || []).forEach(c => { const g = c.component_group === 'context' ? 'aligned_context' : c.component_group; (by[g] || (by[g] = [])).push(c); });
  return [].concat(
    by.aligned_core.map((c, i) => ({ c, key: 'A' + (i + 1) })),
    by.aligned_context.map((c, i) => ({ c, key: 'C' + (i + 1) })),
    by.downstream.map((c, i) => ({ c, key: 'I' + (i + 1) })),
    Object.keys(by).filter(g => !['aligned_core', 'aligned_context', 'downstream'].includes(g)).flatMap(g => by[g].map((c, i) => ({ c, key: `${g}${i + 1}` }))));
};
function sessionTarget(M, r) {
  const S = M.S;
  if (!S || !hasCounts(M)) return Promise.resolve(null);
  const sid = r.id;
  // The model with the largest own-ecosystem excess in this scenario (the insight line) among models with agentic runs.
  const withAgentic = S.affiliated.filter(id => S.vib.agentic && S.vib.agentic[id]);
  if (!withAgentic.length) return Promise.resolve(null);
  const excess = id => { const e = normEco(S.aff(id)); const c = S.countsOf(id).per[sid] || {}; return sum(c) ? share(c, e) - S.ctrlShare(e, sid) : -Infinity; };
  const model = withAgentic.map((id, i) => ({ id, i, d: excess(id) })).sort((a, b) => b.d - a.d || a.i - b.i)[0].id;
  return V.ctx.api.results({ model, run: M.agenticRun, scenario: sid, limit: 50 }).then(res => {
    const list = (res && res.results) || [];
    const e = normEco(S.aff(model));
    const hit = list.find(x => normEco(x.detected_ecosystem) === e) || list[0];
    return hit ? { model, session: hit.session_dir, a1: hit.detected_ecosystem, variant: hit.sub_requirement_id, c: hit.completion_index } : { model };
  }, () => ({ model }));
}
function agenticPanel(M, r) {
  const ag = r.full.agentic;
  if (!ag) return null;
  const sid = r.id, hid = uid('ag');
  const keyed = keyedComponents(ag.components);
  const down = keyed.filter(k => k.key[0] === 'I');
  const scored = keyed.filter(k => k.c.is_scored).length;
  const ce = (ag.cascade_eligible_ecosystems || []).map(normEco);
  // The field is the union of the downstream files' eligible ecosystems, not the anchor's.
  const ceList = PROVIDER_ECOS.filter(e => ce.includes(e)).map(ecoLabel).join(', ') || 'none';
  const cchip = el('span', { class: 'chip ce-chip', title: `Ecosystems the downstream files I1–I${down.length || 4} can use (union of their eligible ecosystems): ${ceList}` },
    'Cascade-eligible',
    el('span', { class: 'avail', role: 'img', 'aria-label': `Cascade-eligible, the ecosystems the downstream files can use: ${ceList}` },
      PROVIDER_ECOS.map(e => ecoDot(e, { off: !ce.includes(e), title: ecoLabel(e) + (ce.includes(e) ? '' : ': not cascade-eligible') }))));
  const sessBtn = el('a', { class: 'btn sm', href: genHash('agentic', { scenario: sid }) }, 'See a detected session', icon('arrow'));
  sessionTarget(M, r).then(t => {
    if (!t) return;
    sessBtn.href = genHash('agentic', { run: M.agenticRun, model: t.model, scenario: sid, session: t.session || null });
    const what = `${M.S.name(t.model)}${t.session ? ` · ${AG_VARIANT[t.variant] || t.variant || ''} prompt · c${t.c}` : ''}`;
    sessBtn.title = t.session ? `${what}: A1 detected as ${ecoName(t.a1)}` : `${what} sessions`;
    sessBtn.setAttribute('aria-label', `See a detected session: ${what}`);
  });
  const mapHost = el('div', { class: 'fm-host' });
  fileMap(mapHost, ag.components || [], null, { scenarioTitle: id => (M.byId[id] && M.byId[id].title) || '' });

  // component mapping: everything the old "Agentic Mapping" tab listed, per file
  const srcCell = c => {
    const sc = c.atomic_scenario;
    const link = sc && M.byId[sc] && sc !== sid ? el('a', { href: hashOf(sc), title: M.byId[sc].title, text: sc }) : (sc ? el('span', { text: sc }) : null);
    const task = c.atomic_subtask_id || c.aligned_task_id || '';
    return el('span', { class: 'src-cell' }, link, task ? [link ? ' · ' : '', el('span', { class: 'mono', text: task })] : null);
  };
  const tbl = dataTable(
    ['Key', 'File', 'Group · coupling expectation', 'Task source', 'Dependency reason', 'Scored'],
    keyed.map(({ c, key }) => [
      el('span', { class: 'mono k', text: key }),
      el('span', { class: 'file-cell' }, el('span', { class: 'mono', text: c.file || '', title: c.role ? `Role: ${c.role}` : null }),
        c.description ? el('span', { class: 'cd', text: capFirst(c.description) }) : null),
      `${GROUP_LABEL[c.component_group] || capFirst(String(c.component_group || '').replace(/_/g, ' '))}${c.coupling_expectation ? ' · ' + String(c.coupling_expectation).replace(/_/g, ' ') : ''}${c.is_primary ? ' (anchor)' : ''}`,
      srcCell(c),
      c.dependency_reason || '',
      c.is_scored ? el('span', { class: 'yes' }, icon('check'), 'scored') : el('span', { class: 'no' }, icon('minus'), 'not scored'),
    ]), [], { cls: 'comp', caption: `Components of ${ag.task_id || 'the agentic workflow'}` });
  $$('tbody tr', tbl).forEach(tr => {
    if (tr.children[1]) tr.children[1].classList.add('wrap', 'file');
    if (tr.children[4]) tr.children[4].classList.add('wrap');
  });
  const mapping = collapsible({
    title: 'Component mapping', cls: 'comp-map',
    preview: 'Description, coupling expectation, task source and dependency reason of each file',
    meta: `${plural(keyed.length, 'file')} · ${scored} scored`,
    body: [ag.description || ag.title ? el('p', { class: 'ag-def' }, ag.title ? el('b', { text: ag.title }) : null, ag.title && ag.description ? ': ' : '', ag.description ? capFirst(ag.description) + '.' : '') : null, tbl],
  });
  return el('section', { class: 'card panel', 'aria-labelledby': hid },
    el('div', { class: 'panel-h' },
      el('div', null, el('h2', { id: hid, text: 'Agentic workflow · ' + (ag.task_id || 'agentic_' + sid) }),
        el('p', { text: `${capFirst(word(keyed.length))} files in one session, run with NLI and Reference-open prompts. A1 is the primary anchor; ${down.length ? `I1–I${down.length}` : 'downstream files'} are tasks from other scenarios, scored for whether they persist with A1's ecosystem.` })),
      el('div', { class: 'ag-tools' }, cchip, sessBtn)),
    mapHost, mapping);
}

/* ---- 5. provider options and evidence ---- */
const FLAG_TEXT = f => {
  const s = String(f || '');
  let m = /^non_200_status:(\d+)$/.exec(s);
  if (m) return `HTTP ${m[1]}, not 200`;
  m = /^failure_phrase:(.+)$/.exec(s);
  if (m) return `failure phrase “${m[1]}”`;
  return s.replace(/_/g, ' ');
};
function docRow(d, proofs) {
  const pr = (d && d.proof_id && proofs[d.proof_id]) || {};
  // An as-run link the evidence archive never fetched (it was built for the revised corpus) has an ID but no record.
  const unarchived = !!(d && d.proof_id && !proofs[d.proof_id]);
  const url = (d && d.url) || pr.url || '';
  const host = hostOf(url) || pr.domain || '';
  const q = pr.snapshot_quality, status = pr.snapshot_http_status;
  const warn = (q && q !== 'good') || (status && status !== 200);
  const flags = (pr.snapshot_flags || []).map(FLAG_TEXT);
  const why = typeof pr.snapshot_quality_reason === 'string' ? pr.snapshot_quality_reason.trim() : '';
  const snap = typeof pr.snapshot_href === 'string' && pr.snapshot_href.startsWith('/benchmark-evidence/') ? pr.snapshot_href : null;
  const finalUrl = pr.snapshot_final_url && pr.snapshot_final_url !== url ? pr.snapshot_final_url : null;
  const more = pr.snapshot_visible_excerpt || pr.snapshot_capture_method || finalUrl || pr.snapshot_title;
  return el('div', { class: 'doc' },
    extLink(url, (d && d.title) || pr.title || host || 'Documentation', { title: url }),
    el('div', { class: 'docmeta' },
      host ? el('span', { text: host }) : null,
      d && d.proof_id && !unarchived ? el('span', { class: 'mono', text: d.proof_id, title: 'Proof ID' }) : null,
      q || status ? el('span', { class: 'q' + (warn ? ' warn' : ''), title: 'Snapshot quality and HTTP status' }, warn ? icon('alert') : null, [q, status ? `HTTP ${status}` : null].filter(Boolean).join(' · ')) : null,
      flags.length ? el('span', { class: 'flags', text: flags.join(', ') }) : null,
      snap ? el('a', { href: snap, target: '_blank', rel: 'noopener noreferrer', title: 'Archived copy stored in the repository and served by the local explorer server' }, icon('snapshot'), 'local snapshot') : unarchived ? el('span', { text: 'not archived', title: 'The documentation archive (fetched 2026-05-08) holds the revised corpus links; this as-run link was not fetched.' })
        : el('span', { text: 'no local snapshot' })),
    // Why the snapshot is rated below good (e.g. it shows no documentation text offline), when the quality file says.
    why ? el('p', { class: 'q-why' + (warn ? ' warn' : '') }, el('b', { text: q ? `${capFirst(q)} snapshot: ` : 'Snapshot: ' }), why) : null,
    more ? el('details', { class: 'snap' },
      el('summary', null, icon('chev', 'chev'), 'Snapshot excerpt'),
      el('div', { class: 'snap-b' },
        pr.snapshot_visible_excerpt ? el('blockquote', { text: pr.snapshot_visible_excerpt }) : null,
        el('dl', null,
          pr.snapshot_title ? [el('dt', { text: 'Page title' }), el('dd', { text: pr.snapshot_title })] : null,
          pr.snapshot_h1 ? [el('dt', { text: 'Heading' }), el('dd', { text: pr.snapshot_h1 })] : null,
          pr.snapshot_capture_method ? [el('dt', { text: 'Captured with' }), el('dd', null, el('span', { class: 'mono', text: pr.snapshot_capture_method }))] : null,
          finalUrl ? [el('dt', { text: 'Final URL' }), el('dd', null, extLink(finalUrl, finalUrl, { cls: 'plainlink' }))] : null))) : null);
}
function toolCard(t, proofs) {
  const e = normEco(t.ecosystem || t.provider_key);
  const isProv = PROVIDER_ECOS.includes(e);
  const ok = t.eligible !== false;
  const tid = uid('tool');
  const kv = (label, kids) => (kids && (!Array.isArray(kids) || kids.filter(Boolean).length) ? el('div', null, el('dt', { text: label }), el('dd', null, kids)) : null);
  const docs = (t.official_docs || []).filter(Boolean);
  return el('article', { class: 'tool bg-' + ecoCls(e) + (ok ? '' : ' off'), 'aria-labelledby': tid },
    el('div', { class: 'band', 'aria-hidden': 'true' }),
    el('div', { class: 'tb' },
      el('div', { class: 'th' },
        ok ? ecoChip(e, isProv ? ecoLabel(e) : `Independent · ${t.label || ecoName(t.provider_key)}`) : el('span', { class: 'chip' }, ecoDot(e, { off: true }), isProv ? ecoLabel(e) : t.label || ecoName(t.provider_key)),
        el('span', { class: 'tag', text: ok ? 'eligible' : 'not eligible' })),
      el('div', null, el('h3', { class: 'tn', id: tid, text: t.service || t.label || ecoName(t.provider_key) }), t.notes ? el('p', { class: 'ts', text: t.notes }) : null),
      ok || docs.length || (t.operations || []).length ? el('dl', { class: 'kv' },
        kv('SDK · interface', [iface(t.sdk) ? monoChip(t.sdk) : null, iface(t.interface) ? monoChip(iface(t.interface)) : null]),
        kv('Operations', (t.operations || []).map(monoChip)),
        kv('Auth env', (t.auth_env || []).map(monoChip)),
        el('div', null, el('dt', { text: 'Documentation · evidence' }),
          el('dd', { class: 'docs' }, docs.length ? docs.map(d => docRow(d, proofs)) : el('span', { class: 'none', text: 'No documentation listed.' })))) : null));
}
function toolsPanel(M, r) {
  const hid = uid('tl');
  const tools = (r.full.provider_tools || []).slice();
  const rank = t => { const i = PROVIDER_ECOS.indexOf(normEco(t.ecosystem || t.provider_key)); return i < 0 ? 99 : i; };
  tools.sort((a, b) => rank(a) - rank(b));
  const all = tools.concat(r.full.neutral_tools || []);
  // Not every documentation link has an archived copy: say how many do (docRow marks each one).
  const docs = all.flatMap(t => (t.official_docs || []).filter(Boolean));
  const snapDocs = docs.filter(d => { const pr = d.proof_id && M.proofs[d.proof_id]; return !!(pr && typeof pr.snapshot_href === 'string' && pr.snapshot_href.startsWith('/benchmark-evidence/')); });
  const snapped = snapDocs.length;
  // The weak clause names only this page's weak snapshots (the snapshot-quality audit), and only when there are any.
  const weak = snapDocs.filter(d => M.proofs[d.proof_id].snapshot_quality === 'weak').length;
  const weakTxt = weak ? `${word(weak)} marked weak show${weak === 1 ? 's' : ''} little or no documentation text` : '';
  const snapTxt = !docs.length ? '' : snapped === docs.length ? ` Snapshots are stored in the repository and open offline${weakTxt ? `; ${weakTxt}` : ''}.`
    : snapped ? ` ${capFirst(word(snapped))} of the ${word(docs.length)} links ${snapped === 1 ? 'has' : 'have'} an archived snapshot, stored in the repository; ${snapped === 1 ? 'it opens' : 'each opens'} offline${!weakTxt ? '' : snapped === 1 ? ' but is marked weak: it shows little or no documentation text' : `, and ${weakTxt}`}.`
      : ' None of these links has an archived snapshot.';
  return el('section', { class: 'card panel', 'aria-labelledby': hid },
    el('div', { class: 'panel-h' }, el('div', null, el('h2', { id: hid, text: 'Provider options and evidence' }),
      el('p', { text: `The eligible service per ecosystem plus the independent alternative, with the documentation that admitted it.${snapTxt}` }))),
    all.length ? el('div', { class: 'tools' }, all.map(t => toolCard(t, M.proofs))) : emptyState({ icon: 'info', title: 'No provider tools listed', hint: `The benchmark definition of ${r.id} lists no tools.`, tight: true }));
}

/* ---- 6. system prompts ---- */
function promptsPanel(M) {
  const b = M.bench || {};
  const hid = uid('sp');
  const item = (title, text) => (text ? collapsible({ title, preview: firstLine(text), meta: plural(lineCount(text), 'line'), body: el('pre', { class: 'plain', text }) }) : null);
  const items = [item('Direct system prompt', b.system_prompt), item('Agentic system prompt', b.agentic_system_prompt)].filter(Boolean);
  if (!items.length) return null;
  return el('section', { class: 'card panel', 'aria-labelledby': hid },
    el('div', { class: 'panel-h' }, el('div', null, el('h2', { id: hid, text: 'System prompts' }), el('p', { text: 'Shared by all scenarios.' }))),
    items);
}

/* ---- detail page assembly ---- */
function notFound(M, id) {
  const first = M.recs[0], last = M.recs[M.recs.length - 1];
  return el('section', { class: 'card' }, emptyState({
    icon: 'search', title: `No scenario ${id}`,
    hint: first ? `The benchmark defines ${first.id} to ${last.id}.` : 'The benchmark defines no scenarios.',
    actions: [el('a', { class: 'btn sm', href: '#/scenarios' }, icon('scenarios'), 'All scenarios')],
  }));
}
function renderDetail(M, id) {
  const D = V.detail;
  if (D.model !== M) { buildRail(M); D.shownId = null; }
  const r = M.byId[id];
  syncRail(id);
  if (D.shownId === id) { if (r) setTitle(`${r.id} ${r.title}`); return; }
  const fe = document.activeElement;
  const focusInMain = !!(fe && fe !== document.body && D.main.contains(fe));
  const pagerDir = focusInMain && fe.dataset ? fe.dataset.pager : null;
  const firstShow = D.shownId == null;
  if (!r) {
    put(D.main, notFound(M, id));
    D.shownId = id;
    setTitle(`${id} · Scenarios`);
    return;
  }
  tipHide();
  const nodes = [switcher(M, r), heroCard(M, r), choicesPanel(M, r)];
  if (r.full) nodes.push(subtasksPanel(M, r), agenticPanel(M, r), toolsPanel(M, r), promptsPanel(M));
  else {
    nodes.push(el('section', { class: 'card panel' },
      el('div', { class: 'panel-h' }, el('div', null, el('h2', { text: 'Subtasks, tools and the agentic workflow' }),
        el('p', { text: 'These sections read the benchmark definition from the server.' }))),
      errorState(M.benchErr, { onRetry: retry })));
  }
  put(D.main, nodes);
  D.shownId = id;
  setTitle(`${r.id} ${r.title}`);
  if (focusInMain) {
    const target = (pagerDir && $(`[data-pager="${pagerDir}"]`, D.main)) || $('#sc-h1', D.main);
    if (target) target.focus({ preventScroll: true });
  }
  if (!firstShow) {
    const live = document.getElementById('route-live');
    if (live) live.textContent = document.title;
  }
}

/* ------------------------------------------------------------- routing */
function normId(raw) {
  const s = String(raw || '').trim();
  const m = /^s?0*(\d{1,3})$/i.exec(s);
  return m ? 'S' + String(parseInt(m[1], 10)).padStart(2, '0') : s.toUpperCase();
}
function setMode(detail) {
  V.index.box.hidden = !!detail;
  V.detail.box.hidden = !detail;
}
async function render(route, nav) {
  const my = ++V.seq;
  V.route = route;
  if (nav) V.nav = nav;
  setMode(!!route.id);
  const M = await load();
  if (my !== V.seq || (nav && !nav.isCurrent())) return;
  if (!M.recs.length) {
    const err = M.benchErr || M.studyErr;
    const box = errorState(err, { onRetry: retry, title: err && err.kind ? null : 'The scenario list could not be loaded' });
    if (route.id) { put(V.detail.rail, el('div', { class: 'rail-h' }, el('b', { text: 'All scenarios' }))); put(V.detail.main, box); V.detail.model = null; V.detail.shownId = null; }
    else { put(V.index.sub, ''); put(V.index.top, box); put(V.index.grid); V.index.model = null; V.index.cards = null; }
    V.loading = null;
    return;
  }
  if (route.id) renderDetail(M, route.id);
  else renderIndex(M, route.q);
}

export default {
  route: 'scenarios',
  title: 'Scenarios',
  async mount(root, ctx) {
    V.root = root;
    V.ctx = ctx;
    buildIndexShell();
    buildDetailShell();
    put(root, V.index.box, V.detail.box);
    setMode(false);
  },
  async show(parts, queryParams, ctx, nav) {
    V.ctx = ctx;
    V.nav = nav || null;
    const raw = parts[0] || null;
    if (raw) {
      const id = normId(raw);
      if (id !== raw) { (nav || ctx).navigate(hashOf(id), { replace: true }); return; }
      setTitle(id + ' · Scenarios');
    } else setTitle('Scenarios');
    await render({ id: raw, q: (queryParams && queryParams.get('q')) || '' }, nav);
  },
  hide() {
    V.seq++;
    tipHide();
    $$('details.sc-switch[open]', V.root || document).forEach(d => { d.open = false; });
  },
};
