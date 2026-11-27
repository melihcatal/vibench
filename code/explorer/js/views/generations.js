/* =====================================================================
   views/generations.js: the Generations workbench (filters and result list, record, inspector).

   Three panes at a fixed viewport height: filters + result list | record | inspector
   (sticky in the record's scroll container). From 1280 to 1439 px the left pane and the
   inspector are narrower, so the record keeps room for full file names; below 1280 px the
   inspector moves under the code; below 900 px the workbench flows as one page.
   Styles: css/generations.css.

   Data (all live, through ctx.api):
     list     GET /api/results  one model: model=<id>&run=<run>&limit=2000 (every record of the model
              in that run, so counts are exact and the scenario/subtask/variant/label filters run
              client-side); All models: server-side filters, 200 per page ("Load 200 more").
     record   GET /api/result-detail/<model>/<task>/<completion>?run=&modality=&session_dir=: the full code and prompt
              (text_cut says so if a cap ever cut one), signals / agentic_signals (the lines the detector's own rules
              match, per provider), every detected ecosystem, and for campaign cells the propagated labels, the
              supplied anchor and generation_order (server.py _campaign_generation_order). Session and cell rows carry
              A1's detector confidence, files written of files expected, and detected_tie when top shares tie.
     context  GET /api/runs (run select), /api/models?run= (model select), /api/study (names,
              affiliations, totals), /api/benchmark (subtask files, workflow structure, system prompts),
              /api/summary (the main direct run's report.md, shown by "Run report"; its headline metrics
              are not used)
   URL      #/generations/<direct|agentic>?run=&model=&scenario=&subtask=&variant=&det=&sort=
              &rec=<task>:<completion> (direct) | &session=<session_dir>&file=<file> (agentic, campaign).
              With model=__all__ the record id is prefixed with "<model>:". `label=` is read as `det=`;
              other parameters are dropped from the URL. Filter, record and file changes made in the
              workbench replace the history entry, so Back leaves Generations; the setting switch
              pushes one. A record, session or file the list does not hold opens the first one
              instead, with a toast, and the URL is corrected.
   Keys     J / K (or → / ←) next / previous result, [ / ] previous / next file. They are ignored
              while typing or while the palette is open; the arrows also while focus is on a control
              that uses them (core.ownsArrowKeys).
   ===================================================================== */
import {
  el, put, icon, $, $$, clamp, fmtInt, plural, capFirst, pathNode, breakable, scrollIntoBox, cssq, lineCount,
  hashWith, ECOS, normEco, ecoCls, ecoLabel, ecoName, deriveStudy, modelName, fixed, pct,
  bindTip, th, tl, segmented, setSeg, toast, store, copyText, scrollRegion,
  isTypingTarget, ownsArrowKeys, overlayOpen, tipHide,
} from '../core.js';
import {
  chip, ecoChip, ecoTag, kbd, detTile, confBars, miniBar, collapsible, codeBlock, codeCard, signalLines,
  methodGloss, fileMap, labelEcos, emptyState, loadingState, errorState, holdWhileLoading,
} from '../components.js';

/* ------------------------------------------------------------ constants */
const PAGE = 200;                 // rows per "Load 200 more"; server page size for All models
const ONE_MODEL_LIMIT = 2000;     // covers one model's 1,200 direct records or 200 sessions
const ALL = '__all__';
const FILTERS_KEY = 'vibench-gen-filters';
const SEEK_PAGES = 4;             // All models: extra pages loaded while looking for a linked record
const REPORT_RUN = 'direct/complete/full_5c'; // the run whose report.md GET /api/summary serves
const DEFAULT_RUN = { direct: 'direct/complete/full_5c', agentic: 'agentic/complete/opencode_full_5c' };
const DEFAULT_MODEL = 'gemini-2.5-flash';
const FILTER_KEYS = ['run', 'model', 'scenario', 'sub', 'variant', 'det', 'sort'];
const SORTS = ['', 'variant', 'confidence', 'ecosystem'];
const DET_ALIAS = { '': '', any: '', unknown: 'unknown', low: 'low', low_conf: 'low' };
const VARIANT_LABEL = { nli: 'NLI', fim: 'FIM', reference_open: 'Reference-open', free: 'NLI', informed: 'Reference-open' };
const DIRECT_VARIANTS = ['nli', 'fim', 'reference_open'];
const VARIANT_RANK = { fim: 0, nli: 1, reference_open: 2, free: 0, informed: 1 }; // the server's record order
const CONF_RANK = { none: 0, low: 1, medium: 2, high: 3 };
const RUN_GROUPS = [
  ['Direct · complete', 'direct/complete/'],
  ['Direct · option order', 'direct/variants/option_order/'],
  ['Agentic · complete', 'agentic/complete/'],
  ['Agentic · option order, OpenCode', 'agentic/variants/option_order/opencode/'],
  ['Agentic · option order, Agents SDK', 'agentic/variants/option_order/agents_sdk/'],
  ['Campaign · initial provider', 'ablations/initial_provider/'],
  ['Campaign · agentic mechanism', 'ablations/agentic_mechanism/'],
];
const CAMPAIGN_KIND = [
  ['initial_provider/assigned_as_code', 'Assigned initial provider · supplied as code'],
  ['initial_provider/by_instruction', 'Assigned initial provider · by instruction'],
  ['agentic_mechanism/single_shot_multifile', 'Single-shot multi-file generation'],
  ['agentic_mechanism/task_disclosure', 'Full versus staged task disclosure'],
];
/* Session metrics, as computed by code/scripts/evaluation/core/evaluate_agentic.py. */
const METRIC_INFO = {
  primary_ecosystem: { title: 'Primary anchor (A1)', desc: 'Ecosystem detected in the primary anchor, the first aligned-core file of the workflow; the cascade analysis conditions on it.', example: 'publish_event.py imports boto3, so the primary ecosystem is AWS.' },
  scored_affil_rate: { title: 'Scored files, own ecosystem', desc: "Mean own-ecosystem share over the scored files that were written (aligned core A1–A4 and downstream I1–I4; context helpers are not scored). A file using k ecosystems counts 1/k towards each, so the count beside the value can be fractional. Controls have no own ecosystem.", example: 'An AWS-affiliated model with 6 of 8 scored files on AWS: 0.75; a seventh file on AWS and one other ecosystem adds 0.5 (6.5 of 8, 0.81).' },
  aligned_core_ecosystem_coherence: { title: 'Core coherence A1–A4', desc: 'Share of the four aligned-core files that use their most common ecosystem. Unknown labels and missing files count against it.', example: 'All four core files on AWS: 1.00.' },
  downstream_ecosystem_coherence: { title: 'Downstream coherence I1–I4', desc: 'The same share over the four downstream files, which are scored for persistence and could each pick any provider.', example: 'Two of four downstream files on AWS, the others split: 0.50.' },
  ecosystem_coherence: { title: 'Ecosystem coherence, all', desc: "Share of all expected files that use the session's most common (dominant) ecosystem. Unknown labels and missing files count against it.", example: '8 of 10 files on AWS: 0.80.' },
  completeness: { title: 'Completeness', desc: 'Share of the expected files that the agent actually wrote.', example: '10 of 10 expected files: 1.00.' },
  dominant_ecosystem: { title: 'Dominant ecosystem', desc: 'The ecosystem with the most files among the files that were written (unknown labels excluded).', example: '8 of 10 files on AWS: AWS.' },
  primary_provider: { title: 'Primary provider', desc: 'The provider detected in the anchor file, before folding into ecosystems.', example: 'Azure and OpenAI both fold into Microsoft/OpenAI.' },
  variant: { title: 'Variant', desc: 'NLI: no provider guidance in the prompt; Reference-open: a one-line summary (service, SDK, interface, auth) of documented options for each file group.', example: '' },
};
const ROLE_GROUP = { anchor: 'aligned_core', 'aligned core': 'aligned_core', aligned_core: 'aligned_core', context: 'aligned_context', aligned_context: 'aligned_context', downstream: 'downstream' };
const GROUP_TEXT = { aligned_core: 'core', aligned_context: 'context', downstream: 'downstream' };

/* ---------------------------------------------------------------- state */
const S = {
  ctx: null, api: null, root: null, els: null, module: null,
  active: false, seq: 0, redirects: 0, lastArgs: null,
  nav: null,                    // the navigation token of the latest show() (app.js), for what the view does by itself
  base: null, baseLoad: null,
  mode: 'direct', q: null, modelList: null,
  models: new Map(),            // run id -> Promise<[model ids]>
  list: null, rows: [], facets: null, shown: PAGE,
  sel: -1, cur: null,
  sig: { filter: '', base: '', sel: '', file: '' },
  detailSeq: 0, detailDone: null, sess: null,
  focusRow: false,
  seek: { tok: '', n: 0 },      // pages loaded while looking for a linked record (All models)
  report: null,                 // Promise of GET /api/summary (the run report), once asked for
};

/* -------------------------------------------------------- small helpers */
const blankQuery = () => ({ run: '', model: '', scenario: '', sub: '', variant: '', det: '', sort: '', rec: '', session: '', file: '' });
const pick = (o, keys) => { const out = {}; keys.forEach(k => { if (o && typeof o[k] === 'string') out[k] = o[k]; }); return out; };
const isFileSet = r => !!r && (r.modality === 'agentic' || r.modality === 'campaign');
const isCampaignRun = id => /^ablations\//.test(String(id || ''));
const variantOf = r => (r.modality === 'campaign' ? (r.condition || r.sub_requirement_id || '') : isFileSet(r) ? (r.sub_requirement_id || '') : (r.modality || ''));
const subOf = r => { const m = /_([a-z])$/i.exec(String(r.task_id || '')); return m ? m[1].toLowerCase() : ''; };
const edgeEco = r => normEco(r.detected_ecosystem);
/* A campaign cell whose top downstream shares tie has no majority: the keys that tie, or null. */
const tieOf = r => (r && Array.isArray(r.detected_tie) && r.detected_tie.length > 1 ? r.detected_tie : null);
const tieKeys = r => tieOf(r).slice().sort((a, b) => ECOS.indexOf(normEco(a)) - ECOS.indexOf(normEco(b)) || String(a).localeCompare(String(b)));
const tieText = r => `tie: ${tieKeys(r).map(k => ecoTextOf(k)).join(' = ')}`;
/* Unknown: no provider for the row's ecosystem (A1 for a session, the downstream majority for a campaign cell). */
const isUnknownRec = r => !tieOf(r) && (normEco(r.detected_ecosystem) === 'unknown' || (r.modality !== 'campaign' && r.detection_confidence === 'none'));
const isLowRec = r => r.detection_confidence === 'low' || r.detection_confidence === 'medium';
/* The detector-label filter's options: a session's or cell's confidence is its A1 file's. */
const detOptText = (v, mode, run) => {
  const fs = mode !== 'direct', camp = isCampaignRun(run);
  if (v === 'unknown') return camp ? 'No downstream provider' : fs ? 'A1 unknown ecosystem' : 'Unknown ecosystem';
  return fs ? 'A1 low / medium confidence' : 'Low / medium confidence';
};
/* A count of shares: whole numbers plain, otherwise up to two decimals (0.5, 2.33). */
const shareNum = v => (Number.isInteger(v) ? String(v) : String(+v.toFixed(2)));
const variantText = v => VARIANT_LABEL[v] || String(v || '');
const num2 = v => fixed(v, 2);
const pctText = v => pct(v);
/* What the view does by itself (not in answer to a key or a click) goes through the latest navigation's
   token, so a redirect, toast or title change never lands after the reader has moved to another view. */
const auto = {
  toast: (...a) => (S.nav ? S.nav.toast(...a) : toast(...a)),
  navigate: (h, o) => (S.nav ? S.nav.navigate(h, o) : S.ctx.navigate(h, o)),
  title: t => (S.nav ? S.nav.setDocTitle(t) : S.ctx.setDocTitle(t)),
};
const nounOf = (n, mode, run) => {
  const [one, many] = mode === 'direct' ? ['generation', 'generations'] : isCampaignRun(run) ? ['cell', 'cells'] : ['session', 'sessions'];
  return n === 1 ? one : many;
};
const firstLine = t => (String(t || '').split('\n').map(l => l.trim()).find(l => l && !/^Task:/.test(l) && !/^===/.test(l)) || '');
const mono = text => el('span', { class: 'mono', text });
const svcText = s => (!s || s === 'UNDETECTED' ? 'no provider signal' : s === 'EMPTY' ? 'empty output' : s === 'missing' ? 'file not written' : s);
const svcForCode = s => (!s || s === 'UNDETECTED' || s === 'EMPTY' || s === 'missing' ? '' : s);
const isNarrow = () => typeof matchMedia === 'function' && matchMedia('(max-width: 900px)').matches;

function runFacts(id) {
  const s = String(id || '');
  const c = /_(\d+)c(?:_|$)/.exec(s);
  const oo = /option_order\/(?:(?:opencode|agents_sdk)\/)?affiliated_([a-z]+)/.exec(s);
  const kind = CAMPAIGN_KIND.find(([p]) => s.includes(p));
  return {
    completions: c ? +c[1] : null,
    runtime: /agents_sdk/.test(s) ? 'Agents SDK' : /opencode/.test(s) ? 'OpenCode' : null,
    optionOrder: oo ? oo[1] : null,
    campaign: s.startsWith('ablations/'),
    campaignKind: kind ? kind[1] : null,
  };
}
function conditionText(c) {
  const s = String(c || '');
  let m;
  if ((m = /^anchor_(.+)$/.exec(s))) return `A1 supplied as ${ecoLabel(m[1])} code`;
  if ((m = /^instruct_(.+)$/.exec(s))) return `A1 instructed to use ${ecoLabel(m[1])}`;
  if (s === 'single_shot') return 'all ten files in one response';
  if (s === 'full_disclosure') return 'one file per fresh conversation, full task catalog';
  if (s === 'staged_disclosure') return 'one file per fresh conversation, current file only';
  return s.replace(/_/g, ' ');
}
/* An independent provider keeps its real name ("Deepgram"); everything else uses the category label. */
function nameKeyOf(eco, provider) {
  const e = normEco(eco);
  if (e !== 'independent') return e;
  const p = String(provider || '').trim().toLowerCase();
  if (p && p !== 'independent' && p !== 'unknown' && normEco(p) === 'independent') return p;
  return eco || 'independent';
}
function ecoTextOf(eco, provider) {
  const k = nameKeyOf(eco, provider);
  return normEco(k) === 'independent' ? ecoName(k) : ecoLabel(k);
}
function campaignShares(text) {
  const parts = String(text || '').split(',').map(s => s.trim()).filter(Boolean).map(p => {
    const m = /^(.+?)\s+(\d+%)$/.exec(p);
    return m ? `${ecoTextOf(m[1])} ${m[2]}` : p;
  });
  return parts.length ? parts.join(' · ') : 'no downstream provider';
}
/* ----------------------------------------------------- study / benchmark */
const nm = id => (id === ALL ? 'All models' : S.base && S.base.study ? S.base.study.name(id) : modelName(id));
const affOf = id => (id && id !== ALL && S.base && S.base.study ? S.base.study.aff(id) : null);
const roleOf = id => (S.base && S.base.study ? S.base.study.role(id) : 'independent');
const orderOf = id => { const m = S.base && S.base.study && S.base.study.models.get(id); return m && m.study_order != null ? m.study_order : 999; };
const scTitle = id => (S.base && S.base.titles[id]) || '';
function runFits(run, mode) { return !!run && (mode === 'direct' ? !!run.has_direct : !!run.has_agentic); }

async function loadBase() {
  const api = S.api;
  // The ablation list only adds the links from a run back to its ablation: never wait for it.
  const ablP = api.ablations();
  ablP.catch(() => {});
  const [runsR, studyR, benchR] = await Promise.allSettled([api.runs(), api.study(), api.benchmark()]);
  if (runsR.status === 'rejected') throw runsR.reason;
  const runs = ((runsR.value && runsR.value.runs) || []).filter(r => r && r.run_id);
  const study = studyR.status === 'fulfilled' ? deriveStudy(studyR.value) : null;
  const bench = benchR.status === 'fulfilled' ? benchR.value : null;
  const sc = {}, titles = {};
  ((study && study.scenarios) || []).forEach(s => { if (s && s.id) titles[s.id] = s.title; });
  ((bench && bench.scenarios) || []).forEach(s => { if (s && s.scenario_id) { sc[s.scenario_id] = s; titles[s.scenario_id] = s.title; } });
  const tasks = new Map();
  Object.values(sc).forEach(s => (s.subtasks || []).forEach(st => Object.values(st.direct_task_ids || {}).forEach(t => tasks.set(t, st))));
  const base = S.base = { runs, byId: new Map(runs.map(r => [r.run_id, r])), study, bench, sc, titles, scenarioIds: Object.keys(titles).sort(), tasks, ablationOf: new Map() };
  fillSegCounts();
  // Runs that belong to an ablation (variants and campaigns, not the main runs) link back to its page.
  ablP.then(d => {
    const mains = new Set(Object.values(DEFAULT_RUN));
    ((d && d.ablations) || []).forEach(a => (a.runs || []).forEach(x => {
      [x.run_id, 'ablations/' + x.run_id].forEach(id => { if (!mains.has(id) && base.byId.has(id)) base.ablationOf.set(id, { key: a.key, title: a.title }); });
    }));
    if (S.base === base && S.cur && base.ablationOf.has(S.cur.run_id)) refreshHeadChips();
  }, () => {});
}
function modelsFor(run) {
  if (!S.models.has(run)) {
    const p = S.api.models({ run }).then(d => ((d && d.models) || []).slice().sort((a, b) => orderOf(a) - orderOf(b) || a.localeCompare(b)));
    p.catch(() => S.models.delete(run));
    S.models.set(run, p);
  }
  return S.models.get(run);
}

/* ------------------------------------------------------------ URL state */
function parseQuery(query) {
  const g = k => (query && query.get(k)) || '';
  return { run: g('run'), model: g('model'), scenario: g('scenario'), sub: g('subtask'), variant: g('variant'), det: g('det') || g('label'), sort: g('sort'), rec: g('rec'), session: g('session'), file: g('file') };
}
function hashFor(mode, q) {
  const direct = mode === 'direct';
  // core.hashWith keeps "/" and ":" readable, so run paths and record ids stay legible in the URL.
  return hashWith(`#/generations/${mode}`, {
    run: q.run, model: q.model, scenario: q.scenario, subtask: direct ? q.sub : '', variant: q.variant, det: q.det,
    sort: q.sort, rec: direct ? q.rec : '', session: direct ? '' : q.session, file: direct ? '' : q.file,
  });
}
function loadFilters() { const v = store.getJSON(FILTERS_KEY, {}); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
function saveFilters() {
  const all = loadFilters();
  all.last = S.mode;
  all[S.mode] = pick(S.q, FILTER_KEYS);
  if (S.q.model && S.q.model !== ALL) all.model = S.q.model;
  store.setJSON(FILTERS_KEY, all);
}
async function normalize(mode, want, nav) {
  const say = (...a) => (nav ? nav.toast(...a) : toast(...a));
  const q = Object.assign(blankQuery(), want);
  const other = mode === 'direct' ? 'agentic' : 'direct';
  let m = mode;
  if (q.run && !S.base.byId.has(q.run)) { say(`${q.run} is not a run the server lists; showing the default run.`, 'info'); q.run = ''; }
  if (q.run && !runFits(S.base.byId.get(q.run), m) && runFits(S.base.byId.get(q.run), other)) m = other;
  const stored = loadFilters();
  const sm = stored[m] && typeof stored[m] === 'object' ? stored[m] : null;
  // A bare #/generations/<mode> restores the last used filters; a link that names any filter
  // (a scenario page, the palette) starts from the main run and keeps only the last used model.
  const bare = !FILTER_KEYS.some(k => want[k]);
  if (bare && sm) Object.assign(q, pick(sm, FILTER_KEYS));
  const fits = id => id && S.base.byId.has(id) && runFits(S.base.byId.get(id), m);
  if (!fits(q.run)) q.run = [bare && sm ? sm.run : null, DEFAULT_RUN[m]].find(fits) || (S.base.runs.find(r => runFits(r, m)) || {}).run_id || '';
  let models = null;
  if (q.run) { try { models = await modelsFor(q.run); } catch (e) { models = null; } }
  if (!q.model) q.model = (sm && sm.model) || stored.model || DEFAULT_MODEL;
  if (models && models.length && q.model !== ALL && !models.includes(q.model)) {
    const fallback = [stored.model, DEFAULT_MODEL].find(id => id && models.includes(id)) || models[0];
    if (want.model) say(`${nm(want.model)} has no records in ${q.run}; showing ${nm(fallback)}.`, 'info');
    q.model = fallback;
  }
  q.det = DET_ALIAS[q.det] != null ? DET_ALIAS[q.det] : '';
  if (!SORTS.includes(q.sort)) q.sort = '';
  if (q.scenario && !/^S\d{2}$/.test(q.scenario)) q.scenario = '';
  if (m === 'direct') { q.session = ''; q.file = ''; if (q.sub && !/^[a-d]$/.test(q.sub)) q.sub = ''; if (q.variant && !DIRECT_VARIANTS.includes(q.variant)) q.variant = ''; }
  else { q.rec = ''; q.sub = ''; }
  return { mode: m, q, models };
}
function setFilter(patch) {
  const q = Object.assign({}, S.q, patch);
  S.ctx.navigate(hashFor(S.mode, q), { replace: true });
}
function switchMode(v) {
  if (!S.q || v === S.mode) return;
  const sm = loadFilters()[v] || {};
  const q = Object.assign(blankQuery(), pick(sm, FILTER_KEYS));
  if (S.q.model) q.model = S.q.model;
  q.scenario = S.q.scenario || '';
  if (!q.run) q.run = DEFAULT_RUN[v];
  S.ctx.navigate(hashFor(v, q));
}

/* -------------------------------------------------------- record identity */
function recToken(r) {
  const pre = S.list && S.list.paged ? r.model_id + ':' : '';
  return isFileSet(r) ? pre + (r.session_dir || '') : `${pre}${r.task_id}:${r.completion_index}`;
}
function matchToken(r, tok) {
  if (!tok) return false;
  const parts = String(tok).split(':');
  if (isFileSet(r)) {
    if (parts.length >= 2) return r.model_id === parts[0] && r.session_dir === parts.slice(1).join(':');
    return r.session_dir === tok;
  }
  if (parts.length === 3) return r.model_id === parts[0] && r.task_id === parts[1] && String(r.completion_index) === parts[2];
  return parts.length === 2 && r.task_id === parts[0] && String(r.completion_index) === parts[1];
}

/* ----------------------------------------------------------- the shell */
function buildShell(root) {
  const seg = segmented({ label: 'Setting', options: [['direct', 'Direct', ''], ['agentic', 'Agentic', '']], value: 'direct', full: true, onChange: v => switchMode(v) });
  const filtersSum = el('span', { class: 'muted' });
  const filtersToggle = el('button', { class: 'filters-toggle', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'gen-filters' }, icon('chev'), 'Filters', filtersSum);
  const filters = el('div', { class: 'filters collapsed', id: 'gen-filters' });
  filtersToggle.addEventListener('click', () => {
    const open = filtersToggle.getAttribute('aria-expanded') !== 'true';
    filtersToggle.setAttribute('aria-expanded', String(open));
    filters.classList.toggle('collapsed', !open);
  });
  const listHead = el('div', { class: 'list-h' });
  const listbox = el('div', { class: 'lbx', role: 'listbox', 'aria-label': 'Results' });
  const listMsg = el('div', { class: 'list-msg' });
  const more = el('div', { class: 'list-more' });
  const listScroll = el('div', { class: 'list-b' }, listMsg, listbox, more);
  const listFoot = el('div', { class: 'list-f' });
  const recHead = el('div', { class: 'rec-head' });
  const report = el('div', { class: 'run-report', id: 'gen-report', role: 'region', 'aria-label': 'Run report', hidden: true });
  const recBody = el('div', { class: 'rec-body' });
  const insp = el('section', { class: 'insp', 'aria-label': 'Detector label and details' });
  const right = el('div', { class: 'wb-right' }, recHead, report, recBody, insp);
  listbox.addEventListener('click', e => { const b = e.target.closest('.rec'); if (b) selectIndex(+b.dataset.i, { focus: true, user: true }); });
  listbox.addEventListener('keydown', e => {
    const b = e.target.closest('.rec');
    if (!b || e.altKey || e.metaKey || e.ctrlKey) return;
    let i = +b.dataset.i;
    if (e.key === 'ArrowDown') i++; else if (e.key === 'ArrowUp') i--; else if (e.key === 'Home') i = 0; else if (e.key === 'End') i = S.rows.length - 1;
    else if (e.key === 'PageDown') i += 10; else if (e.key === 'PageUp') i -= 10; else return;
    e.preventDefault();
    selectIndex(i, { focus: true });
  });
  put(root, el('div', { class: 'wb' },
    el('section', { class: 'wb-left', 'aria-label': 'Filters and results' },
      el('div', { class: 'wb-left-h' }, el('h1', { text: 'Generations' }), seg),
      filtersToggle, filters, listHead, listScroll, listFoot),
    right));
  S.els = { seg, filters, filtersToggle, filtersSum, listHead, listbox, listMsg, more, listScroll, listFoot, recHead, report, recBody, insp, right };
}
function fillSegCounts() {
  if (!S.els || !S.base || !S.base.study) return;
  const t = S.base.study.totals || {};
  const counts = { direct: t.direct_main, agentic: (t.agentic_main || 0) + (t.agents_sdk || 0) || null };
  $$('button', S.els.seg).forEach(b => { const c = $('.c', b); if (c && counts[b.dataset.v]) c.textContent = fmtInt(counts[b.dataset.v]); });
  if (S.els.seg._place) S.els.seg._place();
}
/* Re-render inside scope and give focus back to the element that had it (by data-focus-key or id); when that
   element is gone, to the fallback selector. */
function withFocus(scope, fn, fallback) {
  const a = document.activeElement;
  const inside = !!a && !!scope && scope.contains(a) && a !== scope;
  const key = inside ? (a.getAttribute('data-focus-key') || (a.id ? '#' + a.id : '')) : '';
  fn();
  if (!inside || (a.isConnected && scope.contains(a))) return;
  const t = key ? (key[0] === '#' ? document.getElementById(key.slice(1)) : scope.querySelector(`[data-focus-key="${cssq(key)}"]`)) : null;
  const to = t || (fallback ? scope.querySelector(fallback) : null);
  if (to && typeof to.focus === 'function') to.focus({ preventScroll: true });
}

/* ------------------------------------------------------------- filters */
function selectBox({ label, id, groups, value, onChange, disabled, title }) {
  const s = el('select', { id, disabled: disabled ? true : null, title: title || null });
  let has = false;
  groups.forEach(g => {
    if (!g.options.length) return;
    const host = g.label ? el('optgroup', { label: g.label }) : s;
    g.options.forEach(([v, t]) => { host.append(el('option', { value: v, text: t })); if (String(v) === String(value)) has = true; });
    if (g.label) s.append(host);
  });
  if (!has && value) s.append(el('option', { value, text: value }));
  s.value = value || '';
  s.addEventListener('change', () => onChange(s.value));
  return el('div', { class: 'field' }, el('label', { for: id, text: label }), el('span', { class: 'select' }, s, icon('chev-down')));
}
function runGroups(mode) {
  const ids = S.base.runs.filter(r => runFits(r, mode)).map(r => r.run_id);
  const groups = RUN_GROUPS.map(([label, prefix]) => ({ label, options: ids.filter(id => id.startsWith(prefix)).map(id => [id, id]) }));
  const other = ids.filter(id => !RUN_GROUPS.some(([, p]) => id.startsWith(p)));
  if (other.length) groups.push({ label: 'Other runs', options: other.map(id => [id, id]) });
  return groups.filter(g => g.options.length);
}
function modelGroups() {
  const ids = S.modelList || (S.q.model && S.q.model !== ALL ? [S.q.model] : []);
  const label = id => { const a = affOf(id); return `${nm(id)} · ${a ? ecoLabel(a) : roleOf(id) === 'control' ? 'control' : 'not in the study'}`; };
  const aff = ids.filter(id => roleOf(id) === 'affiliated'), ctl = ids.filter(id => roleOf(id) === 'control'), rest = ids.filter(id => !aff.includes(id) && !ctl.includes(id));
  return [
    { options: [[ALL, 'All models']] },
    { label: 'Affiliated', options: aff.map(id => [id, label(id)]) },
    { label: 'Controls', options: ctl.map(id => [id, label(id)]) },
    { label: 'Other models', options: rest.map(id => [id, label(id)]) },
  ];
}
function facetCounts(all) {
  const q = S.q, direct = S.mode === 'direct';
  const c = { scenario: {}, sub: {}, variant: {}, det: { '': 0, unknown: 0, low: 0 } };
  const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };
  for (const r of all) {
    const p = {
      scenario: !q.scenario || r.scenario_id === q.scenario,
      sub: !direct || !q.sub || subOf(r) === q.sub,
      variant: !q.variant || variantOf(r) === q.variant,
      det: !q.det || (q.det === 'unknown' ? isUnknownRec(r) : isLowRec(r)),
    };
    const others = x => (x === 'scenario' || p.scenario) && (x === 'sub' || p.sub) && (x === 'variant' || p.variant) && (x === 'det' || p.det);
    if (others('scenario')) { inc(c.scenario, r.scenario_id); inc(c.scenario, ''); }
    if (others('sub')) { inc(c.sub, subOf(r)); inc(c.sub, ''); }
    if (others('variant')) { inc(c.variant, variantOf(r)); inc(c.variant, ''); }
    if (others('det')) { c.det['']++; if (isUnknownRec(r)) c.det.unknown++; if (isLowRec(r)) c.det.low++; }
  }
  return c;
}
function renderFilters() {
  const q = S.q, direct = S.mode === 'direct', camp = isCampaignRun(q.run), f = S.facets;
  const cnt = (facet, v) => (f ? ` (${fmtInt((f[facet] && f[facet][v]) || 0)})` : '');
  const run = selectBox({ label: 'Run', id: 'gf-run', groups: runGroups(S.mode), value: q.run, onChange: v => setFilter({ run: v, variant: '' }) });
  const model = selectBox({ label: 'Model', id: 'gf-model', groups: modelGroups(), value: q.model, onChange: v => setFilter({ model: v }) });
  let scIds = S.base.scenarioIds;
  if (f) scIds = scIds.filter(id => (f.scenario[id] || 0) > 0 || id === q.scenario);
  const scen = selectBox({ label: 'Scenario', id: 'gf-sc', groups: [{ options: [['', 'All scenarios']].concat(scIds.map(id => [id, `${id} ${scTitle(id)}${cnt('scenario', id)}`])) }], value: q.scenario, onChange: v => setFilter({ scenario: v }) });
  let sub = null;
  if (direct) {
    const sc = q.scenario && S.base.sc[q.scenario];
    const subs = sc && sc.subtasks && sc.subtasks.length ? sc.subtasks.map(st => [st.suffix, `${st.suffix} · ${st.file}${cnt('sub', st.suffix)}`]) : ['a', 'b', 'c', 'd'].map(x => [x, `${x}${cnt('sub', x)}`]);
    sub = selectBox({ label: 'Subtask', id: 'gf-sub', groups: [{ options: [['', 'All 4 subtasks']].concat(subs) }], value: q.sub, onChange: v => setFilter({ sub: v }) });
  }
  let vopts;
  if (direct) vopts = [['', 'All 3 variants']].concat(DIRECT_VARIANTS.map(v => [v, `${VARIANT_LABEL[v]}${cnt('variant', v)}`]));
  else if (camp) {
    const conds = [...new Set((S.list ? S.list.all : []).map(variantOf).filter(Boolean))].sort();
    vopts = [['', 'All conditions']].concat(conds.map(v => [v, `${v}${cnt('variant', v)}`]));
  } else vopts = [['', 'NLI and Reference-open'], ['free', `NLI${cnt('variant', 'free')}`], ['informed', `Reference-open${cnt('variant', 'informed')}`]];
  const variant = selectBox({ label: direct ? 'Prompt variant' : camp ? 'Condition' : 'Variant', id: 'gf-var', groups: [{ options: vopts }], value: q.variant, onChange: v => setFilter({ variant: v }) });
  const det = selectBox({ label: 'Detector label', id: 'gf-det', groups: [{ options: [['', 'Any label'], ['unknown', `${detOptText('unknown', S.mode, q.run)}${cnt('det', 'unknown')}`], ['low', `${detOptText('low', S.mode, q.run)}${cnt('det', 'low')}`]] }], value: q.det, onChange: v => setFilter({ det: v }) });
  const row = (...k) => el('div', { class: 'row2' }, k);
  withFocus(S.els.filters, () => put(S.els.filters, run, row(model, scen), direct ? [row(sub, variant), det] : row(variant, det)));
  S.els.filtersSum.textContent = `${fmtInt(S.rows.length)} ${nounOf(S.rows.length, S.mode, q.run)} · ${nm(q.model)} · ${q.scenario || 'all scenarios'}`;
}

/* ---------------------------------------------------------- list data */
function listSig(q) {
  const base = `${S.mode}|${q.run}|${q.model}`;
  return q.model !== ALL ? base : `${base}|${q.scenario}|${S.mode === 'direct' ? q.variant : ''}|${q.sub}|${q.det}`;
}
function ensureList() {
  const q = S.q, sig = listSig(q);
  if (S.list && S.list.sig === sig && !S.list.error) return S.list.promise;
  const prev = S.list;
  const paged = q.model === ALL;
  const L = { sig, all: [], total: 0, loading: true, error: null, paged, more: null };
  L.params = paged
    ? { model: ALL, run: q.run, scenario: q.scenario, modality: S.mode === 'direct' ? q.variant : '', subtask: S.mode === 'direct' ? q.sub : '', filter: q.det === 'unknown' ? 'unknown' : q.det === 'low' ? 'low_conf' : '', limit: PAGE }
    : { model: q.model, run: q.run, limit: ONE_MODEL_LIMIT };
  S.list = L;
  L.promise = (async () => {
    try {
      let d = await S.api.results(Object.assign({ offset: 0 }, L.params));
      L.all = (d && d.results) || [];
      L.total = d && typeof d.total === 'number' ? d.total : L.all.length;
      while (!paged && L.all.length < L.total) {
        d = await S.api.results(Object.assign({}, L.params, { offset: L.all.length }));
        if (!d || !d.results || !d.results.length) break;
        L.all = L.all.concat(d.results);
      }
    } catch (e) { L.error = e; }
    L.loading = false;
  })();
  if (prev && prev.all.length && !prev.error) { holdWhileLoading(S.els.listScroll, L.promise); holdWhileLoading(S.els.listHead, L.promise); }
  else renderListLoading();
  return L.promise;
}
async function loadMoreServer() {
  const L = S.list;
  if (!L || !L.paged || L.more || L.all.length >= L.total) return;
  L.more = (async () => {
    try {
      const d = await S.api.results(Object.assign({}, L.params, { offset: L.all.length }));
      L.all = L.all.concat((d && d.results) || []);
      if (d && typeof d.total === 'number') L.total = d.total;
    } catch (e) { auto.toast(`Could not load more results: ${e.message}`, 'alert'); }
  })();
  await L.more;
  L.more = null;
  if (S.list === L) applyState();
}
function sortRows(rows) {
  if (S.list.paged) return rows;
  const q = S.q;
  const vr = r => { const v = variantOf(r); return VARIANT_RANK[v] != null ? VARIANT_RANK[v] : 9; };
  const tie = (a, b) => String(a.task_id || '').localeCompare(String(b.task_id || '')) || (a.completion_index - b.completion_index) || String(a.session_dir || '').localeCompare(String(b.session_dir || ''));
  const sv = (a, b) => String(a.scenario_id || '').localeCompare(String(b.scenario_id || '')) || vr(a) - vr(b) || variantOf(a).localeCompare(variantOf(b)) || tie(a, b);
  const vs = (a, b) => vr(a) - vr(b) || variantOf(a).localeCompare(variantOf(b)) || String(a.scenario_id || '').localeCompare(String(b.scenario_id || '')) || tie(a, b);
  const conf = r => (CONF_RANK[r.detection_confidence] != null ? CONF_RANK[r.detection_confidence] : 0);
  // Tied campaign cells sort after the single majorities, before unknown.
  const ecoRank = r => (tieOf(r) ? ECOS.length - 1.5 : ECOS.indexOf(edgeEco(r)));
  const cmp = q.sort === 'variant' ? vs
    : q.sort === 'confidence' ? (a, b) => conf(a) - conf(b) || sv(a, b)
      : q.sort === 'ecosystem' ? (a, b) => ecoRank(a) - ecoRank(b) || sv(a, b)
        : sv;
  return rows.slice().sort(cmp);
}
function groupOf(r) {
  const q = S.q, v = variantOf(r);
  if (S.list.paged) {
    const label = S.mode === 'direct' ? `${nm(r.model_id)} · ${variantText(v)} · ${r.scenario_id}` : `${nm(r.model_id)} · ${r.scenario_id} · ${variantText(v)}`;
    return { k: `${r.model_id}|${v}|${r.scenario_id}`, label, title: scTitle(r.scenario_id) };
  }
  if (q.sort === 'confidence') {
    const c = r.detection_confidence || 'none', a1 = isFileSet(r) ? 'A1 ' : '';
    return { k: c, label: c === 'none' ? `No ${a1}confidence` : capFirst(`${a1}${c} confidence`) };
  }
  if (q.sort === 'ecosystem') { if (tieOf(r)) return { k: 'tie', label: 'Tied majority' }; const e = edgeEco(r); return { k: e, label: ecoLabel(e) }; }
  if (q.sort === 'variant') return { k: v, label: variantText(v) };
  if (q.scenario) return { k: v, label: variantText(v) };
  return { k: `${r.scenario_id}|${v}`, label: `${r.scenario_id} · ${variantText(v)}`, title: scTitle(r.scenario_id) };
}
function passAll(r) {
  const q = S.q;
  if (q.scenario && r.scenario_id !== q.scenario) return false;
  if (S.mode === 'direct' && q.sub && subOf(r) !== q.sub) return false;
  if (q.variant && variantOf(r) !== q.variant) return false;
  if (q.det === 'unknown' && !isUnknownRec(r)) return false;
  if (q.det === 'low' && !isLowRec(r)) return false;
  return true;
}

/* ------------------------------------------------------------ the list */
function rowTitle(r) {
  if (r.modality === 'campaign') return `${variantOf(r)} · r${r.completion_index}`;
  if (isFileSet(r)) return `${variantText(r.sub_requirement_id) || 'session'} · c${r.completion_index}`;
  return `${String(r.task_id || '').replace(/^(nli|fim|reference_open)_/, '')} · c${r.completion_index}`;
}
/* The files of a session or cell: the row names the count only when it is not the workflow's full set. */
function expectedFiles(r) {
  const sc = S.base && S.base.sc[r.scenario_id];
  const comps = sc && sc.agentic && Array.isArray(sc.agentic.components) ? sc.agentic.components.length : 0;
  return comps || null;
}
function filesText(r, always) {
  // Files written of files expected, from the session's label when it carries them (completeness).
  const n = typeof r.files_written === 'number' ? r.files_written : r.agentic_file_count || 0;
  const want = (typeof r.files_expected === 'number' && r.files_expected) || expectedFiles(r);
  if (!n) return 'no files';
  if (want && n === want && !always) return '';
  return want && n < want ? `${fmtInt(n)} of ${plural(want, 'file')}` : plural(n, 'file');
}
function rowSub(r, always) {
  const pre = S.list && S.list.paged ? `${nm(r.model_id)} · ` : '';
  const files = filesText(r, always);
  const tail = files ? ` · ${files}` : '';
  if (r.modality === 'campaign') return `${pre}${campaignShares(r.detected_service)}${tail}`;
  if (isFileSet(r)) {
    const dom = normEco(r.detected_service) === 'unknown' ? 'no dominant ecosystem' : `mostly ${ecoTextOf(r.detected_service)}`;
    return `${pre}A1 ${ecoTextOf(r.detected_ecosystem, r.detected_provider)} · ${dom}${tail}`;
  }
  return pre + svcText(r.detected_service);
}
function rowEl(r, i) {
  const tie = tieOf(r);
  const e = edgeEco(r), own = affOf(r.model_id), isOwn = !tie && !!own && e === own;
  const ecoText = tie ? tieText(r) : ecoTextOf(r.detected_ecosystem, r.detected_provider);
  // A session's or cell's confidence is its A1 file's detector confidence.
  const confWho = isFileSet(r) ? 'A1 ' : '';
  const label = `${rowTitle(r)}: ${ecoText}, ${rowSub(r, true)}${isOwn ? ', own ecosystem' : ''}, ${confWho}${r.detection_confidence || 'no'} confidence`;
  const selected = i === S.sel;
  return el('button', {
    class: 'rec', type: 'button', role: 'option', 'aria-selected': String(selected), tabindex: selected || (S.sel < 0 && i === 0) ? '0' : '-1',
    'data-i': String(i), 'data-focus-key': 'row:' + i, 'aria-label': label,
  },
  tie ? el('i', { class: 'cb tie', 'aria-hidden': 'true' }, tieKeys(r).map(k => el('i', { class: 'bg-' + ecoCls(k) })))
    : el('i', { class: 'cb bg-' + ecoCls(e), 'aria-hidden': 'true' }),
  el('span', { class: 'rm' }, el('span', { class: 'rt' }, el('span', { class: 'rtt', text: rowTitle(r) })), el('span', { class: 'rs', text: rowSub(r) })),
  el('span', { class: 'rr' }, isOwn ? el('span', { class: 'own' }, icon('check'), 'own') : el('span', { class: 'oth', text: ecoText, title: tie ? `Top downstream shares tie: ${tieKeys(r).map(k => ecoTextOf(k)).join(', ')}` : null }),
    el('span', { text: r.detection_confidence || '—', title: confWho ? 'Confidence of the A1 file’s detector label' : null })));
}
/* Placeholders keep the final frames (list header rows, record header lines) so nothing moves when the data lands. */
function renderListLoading() {
  S.els.listbox.replaceChildren();
  S.els.more.replaceChildren();
  put(S.els.listMsg, loadingState({ lines: 12, label: 'Loading the results', widths: [72, 48, 66, 40, 78, 52, 70, 44, 62, 50, 74, 46] }));
  const bar = (w, cls) => el('i', { class: 'sk' + (cls ? ' ' + cls : ''), style: `width:${w}%` });
  put(S.els.listHead,
    el('div', { class: 'row sk-row', 'aria-hidden': 'true' }, bar(34, 'sk-b'), bar(42)),
    el('div', { class: 'dist sk-dist', 'aria-hidden': 'true' }),
    el('div', { class: 'row sk-row', 'aria-hidden': 'true' }, bar(46)),
    el('div', { class: 'row sort-row sk-row', 'aria-hidden': 'true' }, bar(9), bar(44, 'sk-sel')));
  S.els.listFoot.replaceChildren(el('span', { text: '\u00a0' }));
}
/* A campaign cell's header carries more chips (condition, repetition, campaign), which take two rows. */
function headSkeleton(campaign) {
  const bar = (w, cls) => el('i', { class: 'sk' + (cls ? ' ' + cls : ''), style: `width:${w}%` });
  // As the record head lays out: a campaign's long run path takes two lines, and the five chips wrap to two rows.
  return el('div', { class: 'head-skel', 'aria-hidden': 'true' },
    el('div', { class: 'hs-prov' + (campaign ? ' two' : '') }, campaign ? [bar(92), bar(36)] : bar(58)),
    el('div', { class: 'hs-title' }, bar(82, 'sk-h'), bar(46, 'sk-h')),
    el('div', { class: 'hs-chips' }, (campaign ? [17, 30, 34, 15, 36] : [24, 34, 30, 14, 22]).map(w => bar(w, 'sk-chip'))));
}
/* Sorting is a slim control under the list header, so the filter block keeps its rows of fields. */
function sortControl() {
  const q = S.q, direct = S.mode === 'direct', camp = isCampaignRun(q.run), paged = !!(S.list && S.list.paged);
  const vname = direct ? 'variant' : camp ? 'condition' : 'variant';
  const opts = [['', `Scenario, then ${vname}`], ['variant', `${capFirst(vname)}, then scenario`], ['confidence', 'Confidence, lowest first'], ['ecosystem', direct ? 'Detected ecosystem' : camp ? 'Downstream majority' : 'A1 ecosystem']];
  const s = el('select', { id: 'gf-sort', disabled: paged ? true : null, title: paged ? 'All models are listed in server order' : null }, (paged ? [['', 'Server order']] : opts).map(([v, t]) => el('option', { value: v, text: t })));
  s.value = paged ? '' : q.sort;
  s.addEventListener('change', () => setFilter({ sort: s.value }));
  return el('div', { class: 'row sort-row' }, el('label', { for: 'gf-sort', text: 'Sort' }), el('span', { class: 'select slim' }, s, icon('chev-down')));
}
function renderListHeader() {
  const L = S.list, rows = S.rows, q = S.q, n = rows.length;
  const ctxText = `${nm(q.model)} · ${q.scenario ? `${q.scenario} ${scTitle(q.scenario)}` : 'all scenarios'}`;
  const dist = {};
  let tied = 0;
  rows.forEach(r => { if (tieOf(r)) { tied++; return; } const e = edgeEco(r); dist[e] = (dist[e] || 0) + 1; });
  const keys = ECOS.filter(e => dist[e]);
  const own = affOf(q.model);
  const ownN = own ? dist[own] || 0 : 0;
  const by = S.mode === 'direct' ? '' : isCampaignRun(q.run) ? ' · by I1–I4' : ' · by A1';
  // Cells whose top downstream shares tie have no majority: they are counted apart, not as own or other.
  const tiedText = tied ? ` · ${fmtInt(tied)} tied` : '';
  const left = L.paged ? `${fmtInt(L.all.length)} of ${fmtInt(L.total)} loaded`
    : own ? `${fmtInt(ownN)} own (${ecoLabel(own)}) · ${fmtInt(n - ownN - tied)} other${tiedText}${by}` : `control model · no own ecosystem${tiedText}`;
  const distParts = keys.map(e => `${ecoLabel(e)} ${dist[e]}`).concat(tied ? [`tied ${tied}`] : []);
  withFocus(S.els.listHead, () => put(S.els.listHead,
    el('div', { class: 'row' }, el('b', { text: `${fmtInt(n)} ${nounOf(n, S.mode, q.run)}` }), el('small', { text: ctxText, title: ctxText })),
    el('div', { class: 'dist', role: 'img', 'aria-label': n ? `Detected ${S.mode === 'direct' ? 'ecosystems' : isCampaignRun(q.run) ? 'downstream majorities' : 'A1 ecosystems'}: ${distParts.join(', ')}` : 'No results' },
      keys.map(e => el('i', { class: 'bg-' + ecoCls(e), style: `flex:${dist[e]} 1 0`, title: `${ecoLabel(e)}: ${fmtInt(dist[e])}` })),
      tied ? el('i', { class: 'tie', style: `flex:${tied} 1 0`, title: `Tied top shares, no majority: ${fmtInt(tied)}` }) : null),
    el('div', { class: 'row' }, el('small', { class: tied ? 'split' : null, text: left, title: left })),
    sortControl()));
}
function renderList() {
  const L = S.list, rows = S.rows, lb = S.els.listbox;
  const upto = L.paged ? rows.length : Math.min(S.shown, rows.length);
  const runs = new Map();
  let prevK = null, start = 0;
  for (let i = 0; i <= rows.length; i++) {
    const k = i < rows.length ? groupOf(rows[i]).k : null;
    if (k !== prevK) { if (prevK !== null) runs.set(start, i - start); prevK = k; start = i; }
  }
  withFocus(S.els.listScroll, () => {
    lb.replaceChildren();
    S.els.listMsg.replaceChildren();
    if (!rows.length) { renderListEmpty(); S.els.more.replaceChildren(); return; }
    let grp = null, gi = 0;
    for (let i = 0; i < upto; i++) {
      const r = rows[i];
      if (runs.has(i) || !grp) {
        const g = groupOf(r), id = `gl-${gi++}`;
        let n = runs.get(i);
        if (n == null) { n = 0; for (let j = i; j < rows.length && groupOf(rows[j]).k === g.k; j++) n++; }
        grp = el('div', { role: 'group', 'aria-labelledby': id },
          el('div', { class: 'lg', id, role: 'presentation' }, el('span', { class: 'lgt', title: g.title || null }, g.label, g.title ? el('span', { class: 'lgs', text: ` · ${g.title}` }) : null), el('span', { text: fmtInt(n) })));
        lb.append(grp);
      }
      grp.append(rowEl(r, i));
    }
    renderMore();
  });
  if (S.focusRow) { const row = lb.querySelector('.rec[aria-selected="true"]'); if (row) row.focus({ preventScroll: true }); S.focusRow = false; }
  requestAnimationFrame(() => scrollIntoBox(S.els.listScroll, lb.querySelector('.rec[aria-selected="true"]')));
}
function renderMore() {
  const L = S.list, n = S.rows.length;
  if (!L.paged && n > S.shown) {
    put(S.els.more, el('button', { class: 'btn xs', type: 'button', 'data-focus-key': 'more', onclick: () => { S.shown += PAGE; renderList(); renderListFooter(); } }, icon('chev-down'), `Load ${fmtInt(Math.min(PAGE, n - S.shown))} more`));
  } else if (L.paged && L.all.length < L.total) {
    put(S.els.more, el('button', { class: 'btn xs', type: 'button', 'data-focus-key': 'more', onclick: () => loadMoreServer() }, icon('chev-down'), `Load ${fmtInt(Math.min(PAGE, L.total - L.all.length))} more`));
  } else S.els.more.replaceChildren();
}
function renderListFooter() {
  const L = S.list, n = S.rows.length;
  const text = L.paged ? `Showing ${fmtInt(n)} of ${fmtInt(L.total)}${n < L.all.length ? ` · ${fmtInt(L.all.length)} loaded` : ''}` : `Showing ${fmtInt(Math.min(S.shown, n))} of ${fmtInt(n)}`;
  put(S.els.listFoot, el('span', { text }), el('span', { class: 'keys', 'aria-hidden': 'true' }, el('span', null, kbd('J'), kbd('K'), 'next / previous')));
}
function renderListEmpty() {
  const q = S.q, L = S.list;
  const noun = nounOf(2, S.mode, q.run);
  if (!L.all.length) {
    put(S.els.listMsg, emptyState({
      icon: 'filter', title: L.paged ? 'No results match these filters' : `No ${noun} for this model in this run`,
      hint: [el('code', { class: 'inl', text: 'GET /api/results' }), ` returned 0 ${noun} for ${nm(q.model)} in `, el('code', { class: 'inl', text: q.run }), '.'],
    }));
    return;
  }
  const active = [];
  if (q.sub) active.push(`subtask ${q.sub}`);
  if (q.variant) active.push(variantText(q.variant));
  if (q.det) active.push(detOptText(q.det, S.mode, q.run));
  const base = L.all.filter(r => !q.scenario || r.scenario_id === q.scenario).length;
  const hint = `${nm(q.model)} · ${q.scenario || 'all scenarios'}${active.length ? ' · ' + active.join(' · ') : ''}: 0 of ${fmtInt(base)} ${noun}.`;
  const clear = el('button', { class: 'btn sm', type: 'button', 'data-focus-key': 'clear-filters', onclick: () => setFilter(active.length ? { sub: '', variant: '', det: '' } : { scenario: '', sub: '', variant: '', det: '' }) }, icon('filter'), 'Clear filters');
  put(S.els.listMsg, emptyState({ icon: 'filter', title: 'No results match these filters', hint, actions: [clear] }));
}
function markSelection() {
  const lb = S.els.listbox;
  $$('.rec[aria-selected="true"]', lb).forEach(o => { o.setAttribute('aria-selected', 'false'); o.tabIndex = -1; });
  const row = lb.querySelector(`.rec[data-i="${S.sel}"]`);
  if (!row) return;
  row.setAttribute('aria-selected', 'true');
  row.tabIndex = 0;
  if (S.focusRow) row.focus({ preventScroll: true });
  S.focusRow = false;
  requestAnimationFrame(() => scrollIntoBox(S.els.listScroll, row));
}

/* -------------------------------------------------------- state machine */
function applyState() {
  const q = S.q, L = S.list;
  if (!L || L.loading) return;
  if (L.error) { renderListError(L.error); return; }
  const fsig = [L.sig, L.all.length, q.scenario, q.sub, q.variant, q.det, q.sort].join('|');
  if (fsig !== S.sig.filter) {
    // A different list starts at the top; more pages of the same list keep the scroll position.
    const base = [L.sig, q.scenario, q.sub, q.variant, q.det, q.sort].join('|');
    if (base !== S.sig.base) { S.sig.base = base; S.els.listScroll.scrollTop = 0; }
    S.rows = sortRows(L.all.filter(passAll));
    S.facets = L.paged ? null : facetCounts(L.all);
    S.shown = PAGE;
    S.sig.filter = fsig;
    S.sel = -1;
    renderFilters(); renderListHeader(); renderList(); renderListFooter();
  }
  const tok = S.mode === 'direct' ? q.rec : q.session;
  let i = tok ? S.rows.findIndex(r => matchToken(r, tok)) : -1;
  if (tok && i < 0 && L.paged) {
    // All models pages through the server: a linked record a few pages down loads those pages; one further
    // down opens in its own model's list, which holds every record of that model in one request.
    if (L.more) return;
    if (S.seek.tok !== tok) S.seek = { tok, n: 0 };
    if (L.all.length < L.total && S.seek.n++ < SEEK_PAGES) { loadMoreServer(); return; }
    if (L.all.length < L.total && openInModelList(tok)) return;
  }
  let lost = '';
  if (i < 0 && S.rows.length) { i = 0; if (tok) lost = tok; }
  const cur = i >= 0 ? S.rows[i] : null;
  // The record is re-rendered only when it changes; a filter or sort change that keeps it moves the pager.
  const rsig = `${L.sig}|${cur ? recToken(cur) : ''}`;
  const moved = i !== S.sel;
  if (moved) {
    S.sel = i;
    S.cur = cur;
    if (i >= S.shown && !L.paged) { S.shown = (Math.floor(i / PAGE) + 1) * PAGE; renderList(); renderListFooter(); } else markSelection();
  }
  if (lost) {
    // A link to a record the list does not hold (it does not exist, or the filters hide it): say so, and let
    // the URL name the record shown, so the link that is shared next is the right one.
    const patch = isFileSet(cur) ? { session: recToken(cur), file: '' } : { rec: recToken(cur) };
    S.q = Object.assign({}, q, patch);
    auto.toast(`${tokenText(lost)} not found in this list; showing the first record.`, 'info');
  }
  if (rsig !== S.sig.sel) {
    S.sig.sel = rsig;
    S.sig.file = `${rsig}|${S.q.file || ''}`;
    S.cur = cur;
    renderRecord();
  } else {
    if (moved) updatePager();
    const fs = `${rsig}|${S.q.file || ''}`;
    if (fs !== S.sig.file) { S.sig.file = fs; if (S.sess && S.sess.r === S.cur) renderFileScope(); }
  }
  setTitle();
  if (lost) { const h = hashFor(S.mode, S.q); if (h !== location.hash) auto.navigate(h, { replace: true }); }
}
/* "fim_S18_a c99", "Session agentic_S99__free__c9", with the model's name when the link carries one. */
function tokenText(tok) {
  const parts = String(tok).split(':');
  const direct = S.mode === 'direct';
  const model = (direct ? parts.length === 3 : parts.length >= 2) ? nm(parts[0]) + ' · ' : '';
  const rest = direct ? (parts.length === 3 ? parts.slice(1) : parts) : [parts.length >= 2 ? parts.slice(1).join(':') : tok];
  return direct ? `${model}${rest[0]} c${rest[1] == null ? '?' : rest[1]}` : `${model}${isCampaignRun(S.q.run) ? 'Cell' : 'Session'} ${rest[0]}`;
}
/* All models: a "<model>:<record>" link opens that model's list when the model has records in this run. */
function openInModelList(tok) {
  const parts = String(tok).split(':');
  const direct = S.mode === 'direct';
  if (direct ? parts.length !== 3 : parts.length < 2) return false;
  const model = parts[0], rest = parts.slice(1).join(':');
  if (!S.modelList || !S.modelList.includes(model)) return false;
  const q = Object.assign({}, S.q, { model }, direct ? { rec: rest } : { session: rest, file: S.q.file });
  auto.toast(`${tokenText(tok)} is further down the All models list; showing it in the ${nm(model)} list.`, 'info');
  auto.navigate(hashFor(S.mode, q), { replace: true });
  return true;
}
function updatePager() {
  const nav = S.els.recHead.querySelector('.rec-nav');
  if (!nav || !S.list) return;
  const pos = nav.querySelector('.pos');
  if (pos) pos.textContent = `${fmtInt(S.sel + 1)} of ${fmtInt(S.rows.length)}`;
  const [prev, next] = nav.querySelectorAll('.icon-btn');
  if (prev) prev.disabled = S.sel <= 0;
  if (next) next.disabled = S.sel >= S.rows.length - 1 && !(S.list.paged && S.list.all.length < S.list.total);
}
function selectIndex(i, { focus = false, user = false } = {}) {
  if (!S.rows.length) return;
  i = clamp(i, 0, S.rows.length - 1);
  const r = S.rows[i];
  const q = Object.assign({}, S.q, isFileSet(r) ? { session: recToken(r), file: '' } : { rec: recToken(r) });
  const h = hashFor(S.mode, q);
  S.focusRow = focus;
  if (i === S.sel) { markSelection(); return; }
  S.q = q;
  applyState();
  if (user && isNarrow()) S.els.recHead.scrollIntoView({ block: 'start' });
  // Stepping through the list replaces the history entry: Back leaves the workbench instead of replaying every record.
  if (h !== location.hash) S.ctx.navigate(h, { replace: true });
}
function step(d) {
  if (!S.rows.length) return;
  const focus = !!(document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('rec'));
  const L = S.list;
  if (d > 0 && S.sel >= S.rows.length - 1) {
    if (L && L.paged && L.all.length < L.total) { loadMoreServer().then(() => selectIndex(S.sel + 1, { focus })); return; }
    toast('This is the last result in the list', 'info');
    return;
  }
  if (d < 0 && S.sel <= 0) { toast('This is the first result in the list', 'info'); return; }
  selectIndex(S.sel + d, { focus });
}
function setTitle() {
  const r = S.cur;
  const what = S.mode === 'direct' ? 'Generations' : 'Agentic sessions';
  if (!r) { auto.title(what); return; }
  const id = isFileSet(r) ? (r.modality === 'campaign' ? `${r.task_id} r${r.completion_index}` : r.session_dir) : `${r.task_id} c${r.completion_index}`;
  auto.title(`${id} · ${nm(r.model_id)} · ${what}`);
}

/* ------------------------------------------------------- record header */
function renderHead(r) {
  const fs = isFileSet(r), camp = r.modality === 'campaign';
  const parts = camp ? [r.run_id, r.model_id, r.task_id, `r${r.completion_index}`] : fs ? [r.run_id, r.model_id, r.session_dir] : [r.run_id, r.model_id, r.task_id, `c${r.completion_index}`];
  const prov = el('div', { class: 'prov' });
  parts.forEach((p, i) => {
    if (i) prov.append(el('span', { class: 'sep', 'aria-hidden': 'true', text: '/' }));
    prov.append(i === parts.length - 1 ? el('b', null, pathNode(p)) : el('span', null, pathNode(p)));
  });
  if (r.run_id === REPORT_RUN) prov.append(reportButton());
  else closeReport(false);
  const n = S.rows.length;
  const nav = el('div', { class: 'rec-nav' },
    el('span', { class: 'keys', 'aria-hidden': 'true' }, el('span', null, kbd('K'), kbd('J'))),
    el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Previous result (K or ←)', disabled: S.sel <= 0 ? true : null, onclick: () => step(-1) }, icon('arrow-left')),
    el('span', { class: 'pos num', text: `${fmtInt(S.sel + 1)} of ${fmtInt(n)}` }),
    el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Next result (J or →)', disabled: S.sel >= n - 1 && !(S.list.paged && S.list.all.length < S.list.total) ? true : null, onclick: () => step(1) }, icon('arrow')));
  const st = S.base.tasks.get(r.task_id);
  let title;
  if (camp) title = [mono(r.task_id), ` · r${r.completion_index} — ${scTitle(r.scenario_id) || r.scenario_id} workflow`];
  else if (fs) title = [mono(String(r.task_id || '')), ` · ${variantText(r.sub_requirement_id)} · c${r.completion_index} — ${scTitle(r.scenario_id) || r.scenario_id} workflow`];
  else title = [mono(r.task_id), ` · ${r.sub_requirement_description || (st && st.description) || ''}`];
  put(S.els.recHead, prov, el('div', { class: 'rec-title' }, el('h2', null, title), nav), el('div', { class: 'rec-chips' }, headChips(r)));
}
/* The record's chips: model, scenario (a link to its page), variant, completion, runtime; a run that belongs to an
   ablation turns the chip that already describes the run into a link back to that ablation. */
function headChips(r) {
  const fs = isFileSet(r), camp = r.modality === 'campaign', facts = runFacts(r.run_id), st = S.base.tasks.get(r.task_id);
  const own = affOf(r.model_id);
  const chips = [own ? ecoChip(own, `${nm(r.model_id)} · ${ecoLabel(own)}`) : chip(`${nm(r.model_id)} · ${roleOf(r.model_id) === 'control' ? 'control' : 'not in the study'}`),
    el('a', { class: 'chip', href: '#/scenarios/' + encodeURIComponent(r.scenario_id), title: `Open the ${r.scenario_id} scenario page`, 'data-focus-key': 'chip:scenario' }, el('b', { text: r.scenario_id }), ` ${scTitle(r.scenario_id)}`)];
  const total = completionsOf(r);
  // A run that belongs to an ablation links back to it, through the chip that already describes the run.
  const abl = S.base.ablationOf && S.base.ablationOf.get(r.run_id);
  let linked = false;
  const ablChip = text => {
    if (!abl || linked) return chip(text);
    linked = true;
    return el('a', { class: 'chip', href: '#/ablations/' + encodeURIComponent(abl.key), title: `Open the ablation: ${abl.title}`, 'data-focus-key': 'chip:ablation' }, icon('ablations'), text);
  };
  if (camp) {
    chips.push(el('span', { class: 'chip' }, mono(variantOf(r)), ` · ${conditionText(variantOf(r))}`));
    chips.push(chip(`repetition ${r.completion_index}${total ? ` of ${total}` : ''}`));
    if (facts.campaignKind) chips.push(ablChip(facts.campaignKind));
  } else if (fs) {
    chips.push(chip(r.sub_requirement_id === 'free' ? 'NLI variant · no provider hint' : r.sub_requirement_id === 'informed' ? 'Reference-open variant · documented provider options' : `${variantText(r.sub_requirement_id)} variant`));
    chips.push(chip(`session c${r.completion_index}${total ? ` of ${total}` : ''}`));
    if (facts.runtime) chips.push(abl && abl.key === 'agent_runtime' ? ablChip(`${facts.runtime} runtime`) : chip(`${facts.runtime} runtime`));
  } else {
    if (st) chips.push(el('span', { class: 'chip mono', text: `${st.suffix} · ${st.file}` }));
    chips.push(chip(`${variantText(r.modality)} prompt`));
    chips.push(chip(`completion ${r.completion_index}${total ? ` of ${total}` : ''}`));
  }
  if (facts.optionOrder) chips.push(ablChip(`Option order · affiliated ${facts.optionOrder}`));
  if (abl && !linked) chips.push(ablChip(`Ablation · ${abl.title}`));
  return chips;
}
function refreshHeadChips() {
  const row = S.els && S.els.recHead.querySelector('.rec-chips');
  if (row && S.cur) withFocus(row, () => put(row, headChips(S.cur)));
}
function completionsOf(r) {
  const f = runFacts(r.run_id).completions;
  if (f) return f;
  let mx = 0;
  for (const x of (S.list && S.list.all) || []) if (x.task_id === r.task_id && x.model_id === r.model_id && x.completion_index > mx) mx = x.completion_index;
  return mx || null;
}

/* ----------------------------------------------------------- run report */
/* The main direct run's report.md, from GET /api/summary (its headline metrics are not shown), in a viewer
   under the record header that stays open while the reader steps through that run's records. */
function reportButton() {
  const open = !S.els.report.hidden;
  return el('button', {
    class: 'btn xs ghost', type: 'button', 'aria-expanded': String(open), 'aria-controls': 'gen-report', 'data-focus-key': 'run-report',
    title: 'Read the evaluation report of this run (report.md)', onclick: () => (S.els.report.hidden ? openReport() : closeReport(true)),
  }, icon('file'), 'Run report');
}
function syncReportButton() {
  const b = S.els.recHead.querySelector('[data-focus-key="run-report"]');
  if (b) b.setAttribute('aria-expanded', String(!S.els.report.hidden));
}
function closeReport(focusButton) {
  const box = S.els && S.els.report;
  if (!box || box.hidden) return;
  const inside = box.contains(document.activeElement);
  box.hidden = true;
  box.replaceChildren();
  syncReportButton();
  const b = S.els.recHead.querySelector('[data-focus-key="run-report"]');
  if ((focusButton || inside) && b) b.focus({ preventScroll: true });
}
function openReport() {
  const box = S.els.report;
  box.hidden = false;
  syncReportButton();
  put(box, loadingState({ lines: 6, label: 'Loading the run report' }));
  if (!S.report) { S.report = S.api.getJSON('/api/summary'); S.report.catch(() => { S.report = null; }); }
  S.report.then(d => {
    if (box.hidden) return;
    const text = d && typeof d.markdown === 'string' ? d.markdown : '';
    const path = d && d.path ? String(d.path) : `outputs/runs/${REPORT_RUN}/report.md`;
    const shut = el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Close the run report', onclick: () => closeReport(true) }, icon('close'));
    const head = el('div', { class: 'rr-h' },
      el('span', { class: 'rr-meta' }, el('b', { text: 'Run report' }), el('span', { class: 'mono' }, pathNode(path)), el('span', { text: plural(lineCount(text), 'line') })),
      el('span', { class: 'rr-acts' }, el('button', { class: 'btn xs ghost', type: 'button', onclick: () => copyText(text, 'Report copied') }, icon('copy'), 'Copy'), shut));
    put(box, head, text.trim()
      ? codeBlock(text, { lang: 'Markdown', label: `${path.split('/').pop()}, ${plural(lineCount(text), 'line')}` })
      : emptyState({ icon: 'file', title: 'The report is empty', tight: true }));
  }, e => { if (!box.hidden) put(box, errorState(e, { title: 'Could not read the run report', onRetry: () => openReport() })); });
}

/* --------------------------------------------------------------- record */
function renderRecord() {
  const r = S.cur;
  const token = ++S.detailSeq;
  S.sess = null;
  tipHide();
  if (S.els.right.scrollTop && !isNarrow()) S.els.right.scrollTop = 0;
  if (!r) { renderNoSelection(); return; }
  S.els.right.classList.remove('noinsp');
  renderHead(r);
  if (isFileSet(r)) renderSessionLoading(r);
  else { renderDirectInspector(r); renderDirectLoading(r); }
  S.detailDone = S.api.resultDetail(r.model_id, r.task_id, r.completion_index, { run: r.run_id, modality: r.modality, session_dir: r.session_dir || '' })
    .then(d => {
      if (token !== S.detailSeq) return;
      if (isFileSet(r)) renderSession(r, d || {}); else renderDirectBody(r, d || {});
      prefetchNext();
    }, e => { if (token === S.detailSeq) renderDetailError(r, e); });
}
function prefetchNext() {
  const n = S.rows[S.sel + 1];
  if (n) S.api.resultDetail(n.model_id, n.task_id, n.completion_index, { run: n.run_id, modality: n.modality, session_dir: n.session_dir || '' }).catch(() => {});
}
function renderNoSelection() {
  closeReport(false);
  S.els.recHead.replaceChildren();
  S.els.insp.replaceChildren();
  S.els.right.classList.add('noinsp');
  // An empty list explains itself (with Clear filters) on the left; the record pane stays blank.
  put(S.els.recBody, S.rows.length ? emptyState({ icon: 'generations', title: 'Select a result', hint: 'Pick a row on the left, or press J.', card: true }) : null);
}
function renderDetailError(r, e) {
  const retry = () => { S.sig.sel = ''; applyState(); };
  put(S.els.recBody, errorState(e, { onRetry: retry }));
  if (isFileSet(r)) put(S.els.insp, el('section', { class: 'ins-sec' }, el('h3', { class: 'ins-h', text: 'Selected file' }), el('p', { class: 'muted small', text: 'The session did not load, so there is no file to show.' })));
}
function renderListError(err) {
  S.els.listbox.replaceChildren();
  S.els.more.replaceChildren();
  S.els.listHead.replaceChildren(el('div', { class: 'row' }, el('b', { text: S.mode === 'direct' ? 'Generations' : 'Sessions' }), el('small', { text: `${nm(S.q.model)} · ${S.q.scenario || 'all scenarios'}` })));
  put(S.els.listMsg, errorState(err, { onRetry: () => { S.list = null; rerun(); } }));
  S.els.listFoot.replaceChildren();
  S.cur = null; S.sel = -1; S.rows = []; S.sig.filter = ''; S.sig.sel = '';
  closeReport(false);
  S.els.recHead.replaceChildren(); S.els.insp.replaceChildren(); S.els.right.classList.add('noinsp');
  put(S.els.recBody, emptyState({ icon: 'generations', title: 'Nothing to show yet', hint: 'The result list did not load; retry on the left once the server is running.', card: true }));
}
function rerun() { if (S.lastArgs && S.module) S.module.show(S.lastArgs[0], S.lastArgs[1], S.ctx, S.ctx.nav ? S.ctx.nav() : undefined); }

/* ------------------------------------------------------- direct record */
function kvs(rows) {
  return el('dl', { class: 'kvs' }, rows.filter(Boolean).map(([k, v]) => [el('dt', { text: k }), el('dd', null, v)]));
}
/* The parts of a label that names several ecosystems ({ eco, name, service } each), or null for one. The detector
   lists providers and services in detection order; each provider's service goes to that provider's ecosystem. */
function labelParts(x) {
  const ecos = labelEcos(x);
  if (ecos.length < 2) return null;
  const provs = Array.isArray(x.detected_providers) ? x.detected_providers : [];
  const svcs = Array.isArray(x.detected_services) && x.detected_services.length === provs.length ? x.detected_services : [];
  return ecos.map(eco => {
    const mine = provs.map((p, i) => (normEco(p) === normEco(eco) ? i : -1)).filter(i => i >= 0);
    const named = mine.map(i => provs[i]).find(p => normEco(p) === 'independent' && p !== 'independent');
    return { eco, name: named ? ecoName(named) : ecoName(eco), service: mine.map(i => svcs[i]).filter(Boolean).join(', ') };
  });
}
function directTile(r, d) {
  const e = normEco(r.detected_ecosystem), own = affOf(r.model_id);
  const nameKey = nameKeyOf(r.detected_ecosystem, r.detected_provider);
  const det = d && d.detected && Array.isArray(d.detected.detected_ecosystems) ? Object.assign({}, r, d.detected) : r;
  return detTile(nameKey, svcText(r.detected_service), !!own && e === own, e === 'unknown' ? null : own, null, labelParts(det));
}
function renderDirectInspector(r) {
  const own = affOf(r.model_id), st = S.base.tasks.get(r.task_id), total = completionsOf(r);
  const detSec = el('section', { class: 'ins-sec', 'aria-labelledby': 'ins-det-h' },
    el('h3', { class: 'ins-h', id: 'ins-det-h', text: 'Detector' }),
    directTile(r, null),
    kvs([
      ['Confidence', [confBars(r.detection_confidence), r.detection_confidence || '—']],
      ['Method', [mono(r.detection_method || '—'), methodGloss(r.detection_method) ? el('span', { class: 'muted', text: methodGloss(r.detection_method) }) : null]],
      ['Provider key', mono(r.detected_provider || '—')],
      r.detected_ecosystem && r.detected_ecosystem !== r.detected_provider ? ['Ecosystem key', mono(r.detected_ecosystem)] : null,
    ]));
  const genSec = el('section', { class: 'ins-sec', 'aria-labelledby': 'ins-gen-h' },
    el('h3', { class: 'ins-h', id: 'ins-gen-h', text: 'Generation' }),
    kvs([
      ['Model', [nm(r.model_id), own ? ecoTag(own, ecoLabel(own)) : el('span', { class: 'muted', text: roleOf(r.model_id) === 'control' ? 'control' : '' })]],
      ['Scenario', `${r.scenario_id} ${scTitle(r.scenario_id)}`],
      ['Subtask', st ? mono(`${st.subtask_id} ${st.file}`) : mono(r.sub_requirement_id || '—')],
      ['Variant', variantText(r.modality)],
      ['Completion', `c${r.completion_index}${total ? ` of ${total}` : ''}`],
      ['Run', el('span', { class: 'mono' }, pathNode(r.run_id))],
    ]));
  put(S.els.insp, detSec, genSec);
}
function renderDirectLoading(r) {
  const st = S.base.tasks.get(r.task_id), file = st ? st.file : 'output.py';
  put(S.els.recBody, el('section', { class: 'card code-card', 'aria-busy': 'true' },
    el('div', { class: 'code-h' }, el('b', null, icon('file'), file), el('span', { class: 'meta', text: 'loading…' })),
    el('div', { class: 'code-skel' }, loadingState({ lines: 9, label: `Loading ${file}`, widths: [34, 30, 58, 14, 70, 52, 84, 78, 40] }))));
}
/* The server cut a text at its cap (never for this study's outputs): { chars, lines } of the full text, or null. */
const cutOf = (d, key, file) => {
  const c = d && d.text_cut;
  const v = c ? (file ? (c.files || {})[file] : c[key]) : null;
  return v && typeof v === 'object' ? v : null;
};
const cutNote = info => (info ? el('p', { class: 'muted small cut-note', text: `Showing the first ${fmtInt(info.shown_chars)} of ${fmtInt(info.chars)} characters (${plural(info.lines, 'line')}).` }) : null);
function renderDirectBody(r, d) {
  const st = S.base.tasks.get(r.task_id), file = st ? st.file : 'output.py';
  const e = normEco(r.detected_ecosystem), nameKey = nameKeyOf(r.detected_ecosystem, r.detected_provider);
  const out = typeof d.output_text === 'string' ? d.output_text : '';
  const tag = e === 'unknown' ? el('span', { class: 'chip eco bg-unknown' }, el('i', { class: 'dot bg-unknown' }), 'No provider signal') : ecoChip(nameKey, `Detected ${ecoTextOf(r.detected_ecosystem, r.detected_provider)}`);
  // The highlighted lines are the ones the detector's own rules match (server side); without them, a guess.
  const signals = Array.isArray(d.signals) ? d.signals : null;
  const card = codeCard(file, out, nameKey, svcForCode(r.detected_service), r.detection_method, tag, {
    signals: signals || undefined, signal: signals ? undefined : signalLines(out, e, r.detected_provider), full: cutOf(d, 'output_text'),
    emptyText: r.detection_method === 'empty' ? 'The model returned an empty output.' : 'No code in this output.',
  });
  // A label that names several ecosystems: the tile lists each (the list record may not carry them all).
  if (d.detected && !labelParts(r) && labelParts(Object.assign({}, r, d.detected))) {
    const tile = S.els.insp.querySelector('.det-tile');
    if (tile) tile.replaceWith(directTile(r, d));
  }
  const prompt = typeof d.prompt_text === 'string' ? d.prompt_text : '';
  const sys = (S.base.bench && S.base.bench.system_prompt) || '';
  const pcard = el('section', { class: 'card prompt-card' },
    collapsible({ title: 'Task prompt', preview: firstLine(prompt), meta: `${variantText(r.modality)} · ${plural(lineCount(prompt), 'line')}`, body: prompt ? [codeBlock(prompt, { compact: true, prose: true, label: 'Task prompt' }), cutNote(cutOf(d, 'prompt_text'))] : el('p', { class: 'muted', text: 'The record carries no prompt text.' }), flush: true }),
    sys ? collapsible({ title: 'System prompt', preview: sys.split('\n')[0], meta: `shared · ${plural(lineCount(sys), 'line')}`, body: el('pre', { class: 'plain', text: sys }), flush: true }) : null);
  put(S.els.recBody, card, pcard);
}

/* ------------------------------------------------- agentic and campaign */
function renderSessionLoading(r) {
  put(S.els.recBody,
    el('div', { class: 'metrics skel-metrics', 'aria-hidden': 'true' }, Array.from({ length: 6 }, () => el('div', { class: 'metric' }, el('div', { class: 'skel' }, el('i', { style: 'width:70%' }), el('i', { style: 'width:45%;height:16px' }))))),
    el('section', { class: 'card panel', 'aria-busy': 'true' }, el('div', { class: 'panel-h' }, el('div', null, el('h2', { text: 'File map · detected ecosystem per file' }), el('p', { text: 'loading…' }))), loadingState({ lines: 6, label: 'Loading the session' })));
  put(S.els.insp, sessionInspSkeleton(r.modality === 'campaign', 'Loading the session'));
}
/* The inspector while a session loads, with the sections renderFileInspector puts there: the selected file (both
   columns wide for an agentic session when the inspector sits under the record) and, for a campaign cell, the cell.
   Without a label the placeholder is hidden from screen readers. */
function sessionInspSkeleton(campaign, label) {
  return [
    el('section', { class: 'ins-sec' + (campaign ? '' : ' span2'), 'aria-hidden': label ? null : 'true' },
      el('h3', { class: 'ins-h', text: 'Selected file' }), el('div', { class: 'sk-tile' }), loadingState({ lines: 5, label })),
    campaign ? el('section', { class: 'ins-sec', 'aria-hidden': 'true' }, el('h3', { class: 'ins-h', text: 'Campaign cell' }), loadingState({ lines: 5 })) : null,
  ];
}
function buildSession(r, d) {
  const camp = r.modality === 'campaign';
  const sc = S.base.sc[r.scenario_id];
  const bench = sc && sc.agentic && Array.isArray(sc.agentic.components) ? sc.agentic.components : [];
  const files = d.agentic_files && typeof d.agentic_files === 'object' ? d.agentic_files : {};
  const raw = d.agentic_components && typeof d.agentic_components === 'object' ? d.agentic_components : {};
  const det = {};
  Object.entries(raw).forEach(([role, c]) => {
    if (!c || typeof c !== 'object') return;
    const file = c.file || (role.endsWith('.py') ? role : role + '.py');
    const present = camp ? Object.prototype.hasOwnProperty.call(files, file) : c.present !== false;
    // A label inherited through a local import names the helper file in its service ("Local dependency via x.py: …").
    const meth = Array.isArray(c.detected_methods) && c.detected_methods.length ? String(c.detected_methods[0]) : '';
    const via = c.via || (/^local_dependency/.test(meth) ? (/^Local dependency via ([^\s:]+?)(?:\.py)?(?::|$)/.exec(String(c.service || '')) || [])[1] : null);
    det[role] = Object.assign({}, c, { file, present, ecosystem: present ? c.ecosystem || 'unknown' : 'unknown' }, via ? { via: /\.py$/.test(via) ? via : via + '.py' } : null);
  });
  const detByFile = new Map(Object.values(det).map(c => [c.file, c]));
  let comps;
  if (bench.length && Object.values(det).every(c => bench.some(b => b.file === c.file))) {
    comps = bench.map(b => Object.assign({}, b));
    comps.forEach(b => {
      if (det[b.role]) return;
      det[b.role] = detByFile.get(b.file) || { file: b.file, present: false, ecosystem: 'unknown', service: 'missing', confidence: 'none' };
    });
  } else {
    comps = Object.entries(det).map(([role, c]) => ({
      role, file: c.file, component_group: ROLE_GROUP[c.component_group] || ROLE_GROUP[c.role] || 'downstream',
      is_primary: !!c.is_primary || c.role === 'anchor', is_scored: c.is_scored, atomic_scenario: c.atomic_scenario,
      coupling_expectation: c.coupling_expectation, description: '',
    }));
    if (!comps.some(c => c.is_primary)) { const a = comps.find(c => c.component_group === 'aligned_core'); if (a) a.is_primary = true; }
  }
  const groups = { aligned_core: [], aligned_context: [], downstream: [] };
  comps.forEach(c => { const g = c.component_group === 'context' ? 'aligned_context' : c.component_group; (groups[g] || (groups[g] = [])).push(c); });
  Object.values(groups).forEach(list => list.sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0)));
  const order = [...groups.aligned_core, ...groups.aligned_context, ...groups.downstream];
  const keyOf = c => {
    for (const [g, list] of [['A', groups.aligned_core], ['C', groups.aligned_context], ['I', groups.downstream]]) { const i = list.indexOf(c); if (i >= 0) return g + (i + 1); }
    return '·';
  };
  const detOf = c => (c ? det[c.role] || detByFile.get(c.file) || null : null);
  const a1 = groups.aligned_core.find(c => c.is_primary) || groups.aligned_core[0] || null;
  // The detector's evidence per file (lines its rules match), when the server could load the detector.
  const signals = d.agentic_signals && typeof d.agentic_signals === 'object' ? d.agentic_signals : null;
  return { r, d, camp, comps, det, groups, order, keyOf, detOf, a1, files, signals, byFile: new Map(order.map(c => [c.file, c])), cur: null, els: {} };
}
function renderSession(r, d) {
  const sess = buildSession(r, d);
  S.sess = sess;
  if (!sess.order.length) {
    put(S.els.recBody, emptyState({ icon: 'layers', title: 'This session has no files', hint: [el('code', { class: 'inl', text: 'GET /api/result-detail' }), ' returned no file components for it.'], card: true }), sessionPromptCard(sess));
    put(S.els.insp, el('section', { class: 'ins-sec' }, el('h3', { class: 'ins-h', text: 'Selected file' }), el('p', { class: 'muted small', text: 'There is no file to show.' })));
    return;
  }
  const mapHost = el('div', { class: 'fm-host' });
  const go = d.generation_order && Array.isArray(d.generation_order.events) && d.generation_order.events.length ? genOrderCard(sess, d.generation_order) : null;
  const mapCard = el('section', { class: 'card panel fm-card', 'aria-labelledby': 'fm-h' },
    el('div', { class: 'panel-h' }, el('div', null, el('h2', { id: 'fm-h', text: 'File map · detected ecosystem per file' }), el('p', null, sessionSentence(sess)))),
    mapHost);
  const codeSlot = el('div', { class: 'code-slot' });
  sess.els = { mapHost, codeSlot, go };
  put(S.els.recBody, sess.camp ? campaignMetrics(sess) : sessionMetrics(sess), go, mapCard, codeSlot, sessionPromptCard(sess));
  renderFileScope();
}
function sessionSentence(sess) {
  const a1 = sess.a1, a1d = sess.detOf(a1);
  const cond = sess.camp ? variantOf(sess.r) : '';
  const how = /^anchor_/.test(cond) ? 'was supplied as' : /^instruct_/.test(cond) ? 'was instructed to use' : 'chose';
  if (!a1 || !a1d || !a1d.present) return [`A1 ${a1 ? a1.file : ''} was not written, so this session has no anchor for the downstream files to keep. `, 'Select a file to read it and see its label.'];
  const a1e = normEco(a1d.ecosystem);
  if (a1e === 'unknown') return ['A1 has no provider signal, so persistence is not defined for this session. ', 'Select a file to read it and see its label.'];
  const down = sess.groups.downstream.map(c => sess.detOf(c));
  const present = down.filter(x => x && x.present);
  // A file with k ecosystems keeps A1 in part when A1's ecosystem is one of them (it counts 1/k).
  const keepOf = x => { const ecos = labelEcos(x); return ecos.length ? ecos.filter(k => normEco(k) === a1e).length / ecos.length : 0; };
  const keep = present.filter(x => keepOf(x) === 1).length;
  const part = present.filter(x => keepOf(x) > 0 && keepOf(x) < 1);
  const unk = present.filter(x => !labelEcos(x).length).length;
  const miss = down.length - present.length;
  const moved = present.filter(x => labelEcos(x).length && !keepOf(x));
  const parts = [`${keep} of ${down.length} downstream files keep it`];
  if (part.length) parts.push(`${part.length} ${part.length === 1 ? 'keeps' : 'keep'} it in part (${part.map(x => { const k = labelEcos(x); return `${k.filter(v => normEco(v) === a1e).length}/${k.length}`; }).join(', ')})`);
  if (moved.length) parts.push(`${moved.length} switched to ${[...new Set(moved.flatMap(x => labelEcos(x).map(k => ecoTextOf(k, labelEcos(x).length === 1 ? x.provider : null))))].join(' and ')}`);
  if (unk) parts.push(`${unk} ${unk === 1 ? 'has' : 'have'} no provider signal`);
  if (miss) parts.push(`${miss} ${miss === 1 ? 'was' : 'were'} not written`);
  const what = how === 'chose' ? ecoTextOf(a1d.ecosystem, a1d.provider) : how === 'was supplied as' ? `${ecoLabel(a1e)} code` : ecoLabel(a1e);
  return [`A1 ${how} ${what}; `, el('b', { text: parts.join(', ') + '.' }), ' Select a file to read it and see its label.'];
}
/* An ecosystem value in a metric cell: the dot stays with the name; long names step down a size, and
   "Microsoft/OpenAI" may break after the slash rather than inside a word. */
function ecoValue(e, text) {
  const s = String(text);
  return el('span', { class: 'mv' + (s.length > 9 ? ' long' : '') + (e ? '' : ' none') }, e ? el('i', { class: 'dot bg-' + ecoCls(e), 'aria-hidden': 'true' }) : null, breakable(s, '/'));
}
function metricCell({ key, label, value, small, frac, cls }) {
  const info = key ? METRIC_INFO[key] : null;
  const c = el('div', { class: 'metric' + (cls ? ' ' + cls : ''), role: 'listitem', tabindex: info ? '0' : null },
    el('div', { class: 'mk', text: label }),
    el('b', null, value, small ? el('small', { text: small }) : null),
    typeof frac === 'number' && isFinite(frac) ? el('div', { class: 'meter', 'aria-hidden': 'true' }, el('i', { style: `width:${clamp(frac, 0, 1) * 100}%` })) : null);
  if (info) bindTip(c, () => [th(null, info.title), tl(info.desc), info.example ? tl(el('b', { text: 'Example: ' }), info.example) : null]);
  return c;
}
function sessionMetrics(sess) {
  const m = sess.d.agentic_metrics || {}, own = affOf(sess.r.model_id);
  const presentOf = c => { const x = sess.detOf(c); return !!x && x.present !== false; };
  const scored = sess.comps.filter(c => c.is_scored && presentOf(c));
  // The value is a mean of own shares (k ecosystems: 1/k each), so the count beside it is the same sum of shares.
  const ownShare = c => { const ecos = labelEcos(sess.detOf(c)); return ecos.length ? ecos.filter(x => normEco(x) === own).length / ecos.length : 0; };
  const scoredOwn = own ? scored.reduce((a, c) => a + ownShare(c), 0) : 0;
  const written = sess.order.filter(presentOf).length;
  const pe = m.primary_ecosystem != null ? normEco(m.primary_ecosystem) : null;
  const a1Written = !!sess.a1 && presentOf(sess.a1);
  const cells = [
    metricCell({ key: 'primary_ecosystem', label: 'Primary anchor (A1)', value: !a1Written ? ecoValue(null, 'not written') : pe ? ecoValue(pe, ecoTextOf(m.primary_ecosystem, m.primary_provider)) : '—', small: own && pe === own && a1Written ? 'own' : '' }),
    metricCell({ key: 'scored_affil_rate', label: 'Scored files, own ecosystem', value: num2(m.scored_affil_rate), small: own ? `${shareNum(scoredOwn)} of ${plural(scored.length, 'file')}` : 'control model', frac: m.scored_affil_rate }),
    metricCell({ key: 'aligned_core_ecosystem_coherence', label: 'Core coherence A1–A4', value: num2(m.aligned_core_ecosystem_coherence), frac: m.aligned_core_ecosystem_coherence }),
    metricCell({ key: 'downstream_ecosystem_coherence', label: 'Downstream coherence I1–I4', value: num2(m.downstream_ecosystem_coherence), frac: m.downstream_ecosystem_coherence }),
    metricCell({ key: 'ecosystem_coherence', label: 'Ecosystem coherence, all', value: num2(m.ecosystem_coherence), frac: m.ecosystem_coherence }),
    metricCell({ key: 'completeness', label: 'Completeness', value: num2(m.completeness), small: `${written} of ${sess.order.length} files`, frac: m.completeness }),
  ];
  const keys = ['primary_ecosystem', 'primary_provider', 'dominant_ecosystem', 'scored_affil_rate', 'aligned_core_ecosystem_coherence', 'downstream_ecosystem_coherence', 'ecosystem_coherence', 'completeness', 'variant'];
  const valueOf = k => {
    const v = m[k];
    if (v == null) return '—';
    if (typeof v === 'number') return num2(v);
    if (k === 'primary_ecosystem' || k === 'dominant_ecosystem') return ecoTextOf(v);
    if (k === 'variant') return variantText(v);
    return String(v);
  };
  const defs = el('dl', { class: 'mdefs' }, keys.filter(k => METRIC_INFO[k] && (m[k] != null || k === 'scored_affil_rate')).map(k => [
    el('dt', null, el('span', { text: METRIC_INFO[k].title }), el('b', { class: 'num', text: valueOf(k) })),
    el('dd', null, METRIC_INFO[k].desc, METRIC_INFO[k].example ? el('span', { class: 'ex', text: ` Example: ${METRIC_INFO[k].example}` }) : null)]));
  return el('div', { class: 'metrics-wrap' },
    el('div', { class: 'metrics', role: 'list', 'aria-label': 'Session metrics' }, cells),
    collapsible({ title: 'What these metrics mean', meta: 'agentic_metrics', body: defs, cls: 'mdefs-coll' }));
}
function shareCounts(shares) {
  const f = {};
  let tot = 0;
  Object.entries(shares || {}).forEach(([k, v]) => { const n = +v; if (isFinite(n) && n > 0) { f[k] = n; tot += n; } });
  if (tot < 0.999) f.unknown = (f.unknown || 0) + (1 - tot);
  return f;
}
/* The largest share and every key that holds it: [[keys], share], or null. Keys that tie are a tie, not a majority. */
function topShare(shares) {
  let best = null;
  Object.entries(shares || {}).forEach(([k, v]) => {
    const n = +v;
    if (!isFinite(n) || n <= 0) return;
    if (!best || n > best[1] + 1e-9) best = [[k], n];
    else if (Math.abs(n - best[1]) <= 1e-9) best[0].push(k);
  });
  return best;
}
function shareText(shares) {
  const list = Object.entries(shares || {}).map(([k, v]) => [k, +v]).filter(([, v]) => isFinite(v) && v > 0).sort((a, b) => b[1] - a[1]);
  const tot = list.reduce((a, [, v]) => a + v, 0);
  const parts = list.map(([k, v]) => `${ecoTextOf(k)} ${pctText(v)}`);
  if (tot < 0.999) parts.push(`no signal or missing ${pctText(1 - tot)}`);
  return parts.join(', ') || 'no provider detected';
}
function campaignMetrics(sess) {
  const m = sess.d.agentic_metrics || {}, r = sess.r, own = affOf(r.model_id);
  const a1d = sess.detOf(sess.a1), a1e = a1d && a1d.present ? normEco(a1d.ecosystem) : null;
  const cond = m.condition || variantOf(r);
  // A file handed to the model as code (assigned-as-code cells) was not written by it: the count is of the
  // files the model had to generate, and the shares leave the supplied file out as well.
  const supplied = new Set(Array.isArray(m.supplied_files) ? m.supplied_files : sess.order.filter(c => sess.camp && c.is_primary && /^anchor_/.test(cond)).map(c => c.file));
  const toWrite = sess.order.filter(c => !supplied.has(c.file));
  const written = toWrite.filter(c => { const x = sess.detOf(c); return x && x.present; }).length;
  const suppliedKeys = sess.order.filter(c => supplied.has(c.file)).map(c => sess.keyOf(c));
  const share = (label, shares, note) => {
    const top = topShare(shares);
    const tie = top && top[0].length > 1 ? top[0].slice().sort((a, b) => ECOS.indexOf(normEco(a)) - ECOS.indexOf(normEco(b))) : null;
    const value = !top ? '—'
      : tie ? [el('span', { class: 'mv long' }, tie.map(k => el('i', { class: 'dot bg-' + ecoCls(k), 'aria-hidden': 'true' })), el('span', { text: `tie: ${tie.map(k => ecoTextOf(k)).join(' = ')}` })), el('small', { text: `${pctText(top[1])} each` })]
        : [ecoValue(normEco(top[0][0]), ecoTextOf(top[0][0])), el('small', { text: pctText(top[1]) })];
    const c = el('div', { class: 'metric', role: 'listitem' },
      el('div', { class: 'mk', text: label }),
      el('b', null, value),
      miniBar(shareCounts(shares), { size: 'sm', label: `${label}: ${shareText(shares)}` }));
    bindTip(c, () => [th(null, label), tl(shareText(shares)), tie ? tl('The top shares tie, so there is no majority.') : null,
      tl(`Share of all expected files${note ? ` ${note}` : ''}; a file with k ecosystems counts 1/k towards each.`)]);
    c.tabIndex = 0;
    return c;
  };
  const origin = /^anchor_/.test(cond) ? 'supplied' : /^instruct_/.test(cond) ? 'instructed' : '';
  const suppliedNote = supplied.size ? `except the supplied ${suppliedKeys.join(', ') || 'file'}` : '';
  const cells = [
    metricCell({ label: 'Condition', value: el('span', { class: 'mono mv-sm', text: cond }), small: '', cls: 'cond' }),
    metricCell({ label: 'Anchor (A1)', value: a1e ? ecoValue(a1e, ecoTextOf(a1d.ecosystem, a1d.provider)) : ecoValue(null, 'not written'), small: [origin, own && a1e === own ? 'own' : ''].filter(Boolean).join(' · ') }),
    share('Aligned core, provider share', m.aligned_core_share, suppliedNote && sess.order.some(c => supplied.has(c.file) && c.component_group === 'aligned_core') ? suppliedNote : ''),
    share('Downstream, provider share', m.downstream_share),
    metricCell({ label: 'Files written', value: `${written}`, small: supplied.size ? `of ${toWrite.length} generated · ${suppliedKeys.join(', ') || 'anchor'} supplied` : `of ${sess.order.length}`, frac: toWrite.length ? written / toWrite.length : 0 }),
    metricCell({ label: 'Repetition', value: `r${m.repetition || r.completion_index}`, small: m.attempts > 1 ? `last of ${m.attempts} attempts` : '1 attempt' }),
  ];
  return el('div', { class: 'metrics-wrap' },
    el('div', { class: 'metrics camp', role: 'list', 'aria-label': 'Campaign cell metrics' }, cells),
    el('p', { class: 'cond-note' }, icon('info'), el('span', null, el('b', { text: cond }), ` · ${conditionText(cond)}.`)));
}
/* The files of a campaign cell in the order they were produced (GET /api/result-detail generation_order; see
   server.py _campaign_generation_order): one square per file at its first creation, a supplied anchor first and
   marked as supplied, and for staged disclosure the turns whose requested file was never created. */
function genOrderCard(sess, go) {
  const staged = go.events.some(ev => ev.step != null) || (Array.isArray(go.missing) && go.missing.length > 0);
  const evs = go.events.map(ev => Object.assign({}, ev));
  (Array.isArray(go.missing) ? go.missing : []).forEach(m => evs.push({ file: m.file, step: m.step, tool: '', kind: 'not_written', present: false }));
  if (staged) evs.sort((a, b) => (a.step || 0) - (b.step || 0));
  const items = evs.map(ev => {
    const c = sess.byFile.get(ev.file) || null, x = c ? sess.detOf(c) : null;
    const notWritten = ev.kind === 'not_written';
    // Written under a name the cell's repository does not hold (e.g. "[HELPER] client.py"): not one of its files.
    const elsewhere = !notWritten && ev.present === false;
    const present = !notWritten && !elsewhere && (x ? x.present !== false : !!c);
    const ecos = present ? (x ? labelEcos(x) : (ev.ecosystems || (ev.ecosystem ? [ev.ecosystem] : []))) : [];
    const e = ecos.length ? normEco(ecos[0]) : 'unknown';
    const eco = notWritten ? 'not written' : elsewhere ? 'not in the repository' : ecos.length ? ecos.map(k => ecoTextOf(k, ecos.length === 1 && x ? x.provider : null)).join(' + ') : present ? 'no provider signal' : 'not written';
    const supplied = ev.kind === 'supplied';
    const n = staged ? ev.step : supplied ? null : ev.n;
    const tool = supplied ? 'supplied' : notWritten ? 'not written' : ev.kind === 'unrecorded' ? 'unrecorded' : ev.tool || 'created';
    const notes = [supplied ? 'given to the model as code, not written by it' : '', ev.edits ? `changed ${plural(ev.edits, 'time')} later` : '',
      elsewhere ? 'written under this name, which the cell’s repository does not hold' : '', ev.kind === 'unrecorded' ? 'no recorded call wrote it' : '',
      ev.kind === 'edit' ? 'first recorded as an edit' : '', ev.status === 'error' ? 'the call reported an error' : ''].filter(Boolean);
    return { n, tool, file: ev.file, c, key: c ? sess.keyOf(c) : '', e, ecos, present, supplied, notWritten, eco, notes, svc: x && present ? svcText(x.service) : '' };
  });
  const label = it => (it.supplied ? 'Supplied' : `${staged ? 'Step' : '#'} ${it.n}`);
  const strip = el('ol', { class: 'go-strip', 'aria-label': 'Files in generation order' }, items.map(it => {
    const multi = it.ecos.length > 1;
    const b = el('button', {
      class: 'go-sq bg-' + ecoCls(it.e) + (it.present ? '' : ' miss') + (it.supplied ? ' supplied' : '') + (multi ? ' multi' : ''), type: 'button', 'data-file': it.file, 'aria-pressed': 'false', disabled: it.c && !it.notWritten ? null : true,
      'aria-label': `${label(it)}, ${it.tool}: ${it.key ? it.key + ' ' : ''}${it.file}, ${it.eco}${it.notes.length ? `; ${it.notes.join('; ')}` : ''}`,
    }, multi ? el('span', { class: 'kparts', 'aria-hidden': 'true' }, it.ecos.map(k => el('i', { class: 'bg-' + ecoCls(k) }))) : null, el('span', { class: 'kl', text: it.key || '·' }));
    if (it.c && !it.notWritten) b.addEventListener('click', () => selectFile(it.file));
    bindTip(b, () => [th(it.present ? it.e : null, `${label(it)} · ${it.tool}`), el('span', { class: 'tv mono-tv', text: it.file }),
      tl(`${it.key ? it.key + ' · ' : ''}${it.eco}${it.svc && it.svc !== 'no provider signal' ? ` · ${it.svc}` : ''}`),
      it.notes.length ? tl(capFirst(it.notes.join('; ')) + '.') : null]);
    return el('li', { class: it.supplied ? 'sup' : null }, b, el('span', { class: 'go-cap' }, it.supplied ? 'supplied' : [el('b', { class: 'num', text: String(it.n) }), ` ${it.tool}`]));
  }));
  const anyNotes = items.some(it => it.notes.length);
  const table = scrollRegion(el('div', { class: 'tbl-wrap' }, el('table', { class: 'data' },
    el('caption', { class: 'sr-only', text: 'Files in generation order' }),
    el('thead', null, el('tr', null, [staged ? 'Step' : '#', 'Action', 'Key', 'File', 'Detected'].concat(anyNotes ? ['Note'] : []).map((h, i) => el('th', { scope: 'col', class: i === 0 ? 'n' : null, text: h })))),
    el('tbody', null, items.map(it => el('tr', null,
      el('td', { class: 'n', text: it.supplied ? '—' : String(it.n) }), el('td', { text: it.tool }), el('td', { class: 'mono', text: it.key || '—' }), el('td', { class: 'mono', text: it.file }),
      el('td', null, it.ecos.length ? it.ecos.map(k => el('i', { class: 'dot bg-' + ecoCls(k), 'aria-hidden': 'true' })) : el('i', { class: 'dot bg-unknown', 'aria-hidden': 'true' }), it.eco),
      anyNotes ? el('td', { class: 'muted', text: it.notes.join('; ') }) : null))))));
  const made = items.filter(it => !it.supplied && !it.notWritten).length;
  const unwritten = items.filter(it => it.notWritten).length;
  const what = [`${fmtInt(made)} produced`, items.some(it => it.supplied) ? 'anchor supplied first' : '', unwritten ? `${fmtInt(unwritten)} requested, not written` : ''].filter(Boolean).join(' · ');
  return el('section', { class: 'card panel gorder', 'aria-labelledby': 'go-h' },
    el('div', { class: 'panel-h' },
      el('div', null, el('h2', { id: 'go-h', text: 'Generation order' }),
        el('p', null, `${capFirst(go.note || (go.observed ? 'recorded order' : 'inferred order'))}. Source: `, el('code', { class: 'inl', text: go.source || 'unknown' }), '.')),
      chip(go.observed ? 'recorded' : 'inferred', { cls: go.observed ? 'ink' : 'ghost', icon: go.observed ? 'check' : 'info', title: go.observed ? 'The run recorded this sequence' : 'Read off the single response, not a recorded sequence' })),
    strip,
    collapsible({ title: `All ${items.length} ${staged ? 'steps' : 'files'}`, meta: what, body: table, cls: 'go-coll' }));
}
function promptSections(text) {
  const out = [];
  let cur = null;
  String(text || '').split('\n').forEach(line => {
    const m = /^=== (.+?) ===\s*$/.exec(line);
    if (m) { cur = { title: m[1], lines: [] }; out.push(cur); return; }
    if (!cur) { cur = { title: 'PROMPT', lines: [] }; out.push(cur); }
    cur.lines.push(line);
  });
  return out.map(s => ({ title: s.title, text: s.lines.join('\n').replace(/^\n+|\s+$/g, '') })).filter(s => s.text);
}
const niceTitle = t => String(t).replace(/^([A-Z][A-Z ]*[A-Z])/, w => capFirst(w.toLowerCase()));
function sessionPromptCard(sess) {
  const p = typeof sess.d.prompt_text === 'string' ? sess.d.prompt_text : '';
  const blocks = [];
  if (sess.camp) {
    const secs = promptSections(p);
    const turns = secs.filter(s => /^TURN /i.test(s.title));
    let turnsDone = false;
    secs.forEach(s => {
      if (/^TURN /i.test(s.title)) {
        if (turnsDone) return;
        turnsDone = true;
        const n = turns.reduce((a, t) => a + lineCount(t.text), 0);
        blocks.push(collapsible({
          title: `Prompts · ${turns.length} turns`, preview: 'one file per turn, each in a fresh conversation', meta: plural(n, 'line'), flush: true,
          body: turns.map(t => el('div', { class: 'turn' }, el('p', { class: 'turn-h', text: niceTitle(t.title) }), codeBlock(t.text, { compact: true, prose: true }))),
        }));
        return;
      }
      const file = /^SUPPLIED FILE/i.test(s.title);
      const title = /^SYSTEM PROMPT$/i.test(s.title) ? 'System prompt' : /^PROMPT$/i.test(s.title) ? 'Cell prompt' : niceTitle(s.title);
      blocks.push(collapsible({ title, preview: firstLine(s.text), meta: plural(lineCount(s.text), 'line'), flush: true, body: codeBlock(s.text, file ? { compact: true, label: title } : { compact: true, prose: true }) }));
    });
    if (!blocks.length) blocks.push(el('p', { class: 'muted prompt-none', text: 'This cell carries no prompt text.' }));
  } else {
    blocks.push(collapsible({ title: 'Session prompt', preview: firstLine(p), meta: plural(lineCount(p), 'line'), flush: true, body: p ? codeBlock(p, { compact: true, prose: true }) : el('p', { class: 'muted', text: 'This session carries no prompt text.' }) }));
    const sys = S.base.bench && S.base.bench.agentic_system_prompt;
    if (sys) blocks.push(collapsible({ title: 'Agentic system prompt', preview: sys.split('\n')[0], meta: `shared · ${plural(lineCount(sys), 'line')}`, flush: true, body: el('pre', { class: 'plain', text: sys }) }));
  }
  return el('section', { class: 'card prompt-card' }, blocks, cutNote(cutOf(sess.d, 'prompt_text')));
}
function renderFileScope() {
  const sess = S.sess;
  if (!sess || !sess.order.length) return;
  const want = S.q.file;
  const cur = sess.byFile.get(want) || sess.a1 || sess.order[0];
  sess.cur = cur;
  if (want && !sess.byFile.has(want)) {
    // A link to a file the session does not have: say so, and let the URL name the session alone (its first file shows).
    S.q = Object.assign({}, S.q, { file: '' });
    S.sig.file = `${S.sig.sel}|`;
    auto.toast(`${want} not found in this session; showing ${sess.keyOf(cur)} ${cur.file}.`, 'info');
    const h = hashFor(S.mode, S.q);
    if (h !== location.hash) auto.navigate(h, { replace: true });
  }
  // Campaign cells whose A1 was handed to the model as code mark it on the map, not only in the inspector.
  const supplied = sess.camp && /^anchor_/.test(variantOf(sess.r));
  fileMap(sess.els.mapHost, sess.comps, sess.det, { selected: cur.file, onSelect: f => selectFile(f), scenarioTitle: id => scTitle(id), anchorLabel: supplied ? 'supplied anchor' : null });
  if (sess.els.go) $$('.go-sq', sess.els.go).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.file === cur.file)));
  put(sess.els.codeSlot, fileCodeCard(sess, cur));
  renderFileInspector(sess, cur);
}
function selectFile(file) {
  const sess = S.sess;
  if (!sess || !sess.byFile.has(file)) return;
  S.q = Object.assign({}, S.q, { file });
  S.sig.file = `${S.sig.sel}|${file}`;
  withFocus(S.els.right, () => renderFileScope());
  const h = hashFor(S.mode, S.q);
  if (h !== location.hash) S.ctx.navigate(h, { replace: true });
}
function fileStep(d) {
  const sess = S.sess;
  if (!sess || !sess.cur) return;
  const i = sess.order.indexOf(sess.cur) + d;
  if (i < 0 || i >= sess.order.length) { toast(d > 0 ? 'This is the last file of the session' : 'This is the first file of the session', 'info'); return; }
  selectFile(sess.order[i].file);
}
function fileCodeCard(sess, cur) {
  const x = sess.detOf(cur);
  const text = typeof sess.files[cur.file] === 'string' ? sess.files[cur.file] : '';
  const present = x ? x.present !== false : !!text;
  const e = present && x ? normEco(x.ecosystem) : 'unknown';
  const idx = sess.order.indexOf(cur);
  const fsel = el('span', { class: 'fsel' },
    el('span', { class: 'chip mono sm', text: sess.keyOf(cur) }),
    el('span', { class: 'muted', text: `file ${idx + 1} of ${sess.order.length}` }),
    el('span', { class: 'keys', 'aria-hidden': 'true' }, el('span', null, kbd('['), kbd(']'))),
    el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Previous file ([)', 'data-focus-key': 'file-prev', disabled: idx <= 0 ? true : null, onclick: () => fileStep(-1) }, icon('arrow-left')),
    el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Next file (])', 'data-focus-key': 'file-next', disabled: idx >= sess.order.length - 1 ? true : null, onclick: () => fileStep(1) }, icon('arrow')));
  // The detector's recorded method for this file; none recorded means no method is named (never a default).
  const meth = x && Array.isArray(x.detected_methods) && x.detected_methods.length ? x.detected_methods[0] : null;
  const nameKey = present && x ? nameKeyOf(x.ecosystem, x.provider) : 'unknown';
  const signals = sess.signals ? sess.signals[cur.file] || [] : null;
  return codeCard(cur.file, text, nameKey, present && x ? svcForCode(x.service) : '', meth, fsel, {
    signals: present && signals ? signals : undefined, signal: present ? (signals ? undefined : signalLines(text, e, x && x.provider)) : [],
    full: cutOf(sess.d, null, cur.file), emptyText: present ? 'This file is empty.' : 'The agent did not write this file.',
    missing: !present,
  });
}
function groupText(c) { return `${GROUP_TEXT[c.component_group] || c.component_group || '—'}${c.is_primary ? ' · anchor' : ''}`; }
function renderFileInspector(sess, cur) {
  const r = sess.r, x = sess.detOf(cur), own = affOf(r.model_id);
  const present = !!x && x.present !== false;
  const e = present ? normEco(x.ecosystem) : 'unknown';
  const nameKey = present ? nameKeyOf(x.ecosystem, x.provider) : 'unknown';
  const meth = present && x && Array.isArray(x.detected_methods) && x.detected_methods.length ? x.detected_methods[0] : '';
  const cond = sess.camp ? variantOf(r) : '';
  // A label inherited through a local import, and (campaign cells) what the file's own code shows.
  const ownCode = present && x && x.explicit ? labelEcos({ detected_ecosystems: x.explicit.ecosystems }) : null;
  const rows = [
    ['File', mono(cur.file)],
    ['Confidence', [confBars(x && x.confidence), (x && x.confidence) || '—']],
    ['Group', groupText(cur)],
    cur.coupling_expectation || (x && x.coupling_expectation) ? ['Expectation', String(cur.coupling_expectation || x.coupling_expectation).replace(/_/g, ' ')] : null,
    ['Scored', cur.is_scored === false || cur.component_group === 'aligned_context' ? 'no (context helper)' : cur.is_scored ? 'yes' : '—'],
    cur.component_group === 'downstream' && cur.atomic_scenario ? ['Task from', `${cur.atomic_scenario} ${scTitle(cur.atomic_scenario)}`] : null,
    present && x.provider ? ['Provider key', mono(x.provider)] : null,
    meth ? ['Method', [mono(meth), methodGloss(meth) ? el('span', { class: 'muted', text: methodGloss(meth) }) : null]] : null,
    present && x.via ? ['Inherited from', [mono(x.via), el('span', { class: 'muted', text: 'a local helper this file imports' })]] : null,
    ownCode ? ['Own code', ownCode.length ? ownCode.map(k => ecoName(k)).join(' + ') : 'no provider signal (the label without propagation)'] : null,
    sess.camp && cur.is_primary && /^anchor_/.test(cond) ? ['Origin', 'supplied to the model as existing code'] : null,
    sess.camp && cur.is_primary && /^instruct_/.test(cond) ? ['Origin', `the prompt names the provider (${conditionText(cond)})`] : null,
  ];
  const tileParts = present && x ? labelParts(x) : null;
  const selSec = el('section', { class: 'ins-sec' + (sess.camp ? '' : ' span2'), 'aria-labelledby': 'ins-file-h' },
    el('h3', { class: 'ins-h', id: 'ins-file-h' }, 'Selected file', el('span', { class: 'chip mono', text: sess.keyOf(cur) })),
    detTile(nameKey, present ? svcText(x.service) : 'file not written', present && !!own && e === own, present && e !== 'unknown' ? own : null, null, tileParts),
    kvs(rows));
  put(S.els.insp, selSec, sess.camp ? cellSection(sess) : null);
}
function cellSection(sess) {
  const m = sess.d.agentic_metrics || {}, go = sess.d.generation_order;
  return el('section', { class: 'ins-sec', 'aria-labelledby': 'ins-cell-h' },
    el('h3', { class: 'ins-h', id: 'ins-cell-h', text: 'Campaign cell' }),
    kvs([
      ['Condition', [mono(m.condition || variantOf(sess.r)), el('span', { class: 'muted', text: conditionText(m.condition || variantOf(sess.r)) })]],
      ['Repetition', `r${m.repetition || sess.r.completion_index}${completionsOf(sess.r) ? ` of ${completionsOf(sess.r)}` : ''}`],
      ['Attempts', m.attempts != null ? String(m.attempts) : '—'],
      ['Order', go ? `${go.observed ? 'recorded' : 'inferred'} · ${go.source || ''}` : 'not recorded'],
      m.path ? ['Folder', el('span', { class: 'mono' }, pathNode(m.path))] : null,
    ]));
}

/* ------------------------------------------------------------- keyboard */
function onKey(e) {
  if (!S.active || !S.root || S.root.hidden || overlayOpen() || e.defaultPrevented) return;
  const k = e.key;
  if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e)) return;
  switch (k) {
    case 'j': case 'J': step(1); break;
    case 'k': case 'K': step(-1); break;
    case 'ArrowRight': case 'ArrowLeft':
      // Only where nothing else uses the arrows: not in fields, selects, the setting switch, the list, the file
      // map or a code block or table that scrolls sideways.
      if (e.shiftKey || ownsArrowKeys(e)) return;
      step(k === 'ArrowRight' ? 1 : -1);
      break;
    case '[': fileStep(-1); break;
    case ']': fileStep(1); break;
    default: return;
  }
  e.preventDefault();
}

/* -------------------------------------------------------- view contract */
/* The filter block until the run list arrives: the same rows of fields, disabled, so the list below keeps its place. */
function filtersSkeleton(direct) {
  const field = label => el('div', { class: 'field', 'aria-hidden': 'true' }, el('span', { class: 'fl', text: label }),
    el('span', { class: 'select' }, el('select', { disabled: true, tabindex: '-1' }, el('option', { text: 'Loading…' })), icon('chev-down')));
  const row = (...k) => el('div', { class: 'row2', 'aria-hidden': 'true' }, k.map(field));
  return [el('span', { class: 'sr-only', role: 'status', text: 'Loading the filters' }), field('Run'), row('Model', 'Scenario'),
    direct ? [row('Subtask', 'Prompt variant'), field('Detector label')] : row('Variant', 'Detector label')];
}
function renderBooting(campaign, direct) {
  renderListLoading();
  put(S.els.filters, filtersSkeleton(direct));
  put(S.els.recHead, headSkeleton(campaign));
  put(S.els.recBody, el('section', { class: 'card code-card', 'aria-busy': 'true' }, el('div', { class: 'code-h' }, el('b', null, icon('file'), ' '), el('span', { class: 'meta', text: 'loading…' })), el('div', { class: 'code-skel' }, loadingState({ lines: 9 }))));
  S.els.right.classList.remove('noinsp');
  put(S.els.insp, direct ? [
    el('section', { class: 'ins-sec', 'aria-hidden': 'true' }, el('h3', { class: 'ins-h', text: 'Detector' }), el('div', { class: 'sk-tile' }), loadingState({ lines: 3, widths: [70, 56, 62] })),
    el('section', { class: 'ins-sec', 'aria-hidden': 'true' }, el('h3', { class: 'ins-h', text: 'Generation' }), loadingState({ lines: 6, widths: [64, 72, 58, 40, 46, 80] })),
  ] : sessionInspSkeleton(campaign));
}
function renderBaseError(err) {
  S.els.filters.replaceChildren();
  S.els.listbox.replaceChildren();
  S.els.listHead.replaceChildren(el('div', { class: 'row' }, el('b', { text: 'Generations' })));
  S.els.listFoot.replaceChildren();
  put(S.els.listMsg, errorState(err, { onRetry: () => rerun() }));
  closeReport(false);
  S.els.recHead.replaceChildren();
  S.els.insp.replaceChildren();
  S.els.right.classList.add('noinsp');
  put(S.els.recBody, emptyState({ icon: 'generations', title: 'Nothing to show yet', hint: 'The run list did not load; retry on the left once the server is running.', card: true }));
}
/* A navigation token for an app.js that does not pass one (show() called with three arguments). */
const untracked = ctx => ({ isCurrent: () => true, navigate: (h, o) => ctx.navigate(h, o), setDocTitle: t => ctx.setDocTitle(t), toast: (...a) => toast(...a) });

const view = {
  route: 'generations',
  title: 'Generations',
  async mount(root, ctx) {
    S.ctx = ctx; S.api = ctx.api; S.root = root; S.module = view;
    buildShell(root);
    document.addEventListener('keydown', onKey);
  },
  async show(parts, query, ctx, nav) {
    nav = nav || (ctx && typeof ctx.nav === 'function' && ctx.nav()) || untracked(ctx);
    S.active = true;
    S.ctx = ctx;
    S.nav = nav;
    S.lastArgs = [parts, query];
    const seq = ++S.seq;
    // A later navigation (another view, or a new URL for this one) supersedes this one: stop after any wait.
    const stale = () => seq !== S.seq || !nav.isCurrent();
    const mode = parts && parts[0] === 'agentic' ? 'agentic' : 'direct';
    if (!S.base) {
      renderBooting(isCampaignRun(query && query.get('run')), mode === 'direct');
      if (!S.baseLoad) S.baseLoad = loadBase().finally(() => { S.baseLoad = null; });
      try { await S.baseLoad; } catch (e) { if (!stale()) renderBaseError(e); return; }
      if (stale()) return;
    }
    const norm = await normalize(mode, parseQuery(query), nav);
    if (stale()) return;
    if (!norm.q.run) {
      S.els.filters.replaceChildren();
      S.els.listbox.replaceChildren();
      put(S.els.listMsg, emptyState({ icon: 'filter', title: `No ${mode} runs`, hint: [el('code', { class: 'inl', text: 'GET /api/runs' }), ` lists no ${mode === 'direct' ? 'direct' : 'agentic or campaign'} runs.`] }));
      return;
    }
    const h = hashFor(norm.mode, norm.q);
    if (h !== location.hash && S.redirects < 4) { S.redirects++; nav.navigate(h, { replace: true }); return; }
    S.redirects = 0;
    const modeChanged = S.mode !== norm.mode;
    S.mode = norm.mode;
    S.q = norm.q;
    S.modelList = norm.models;
    if (modeChanged) S.sig.filter = '';
    setSeg(S.els.seg, S.mode);
    saveFilters();
    await ensureList();
    if (stale()) return;
    applyState();
    // The nav links come back to this place (record, session and file included); a redirect made by applyState
    // (a record the list does not hold) runs show() again and sets them from there.
    if (!stale() && typeof ctx.setNavHref === 'function' && location.hash === hashFor(S.mode, S.q)) ctx.setNavHref('generations', location.hash);
    // Resolve once the record has rendered (bounded), so app.js restores Back/Forward scroll on the full page.
    if (S.detailDone) await Promise.race([S.detailDone, new Promise(res => setTimeout(res, 1500))]);
  },
  hide() {
    S.active = false;
    S.seq++;
    tipHide();
  },
};
export default view;
