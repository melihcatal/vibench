/* =====================================================================
   views/states.js: the interface-states reference page, #/states. Not in the top navigation (the palette lists it).
   Every card is a demonstration, built with the same builders the views use (components.js: loadingState, emptyState,
   errorState, missingDataState, codeCard; core.js: toast), so this page shows exactly what the
   app shows. Numbers in the examples are read from the server (GET /api/study, GET /api/runs):
   the S18 composition, the empty-list counts, the missing-file path and the run count.
   Buttons here never change anything: Clear filters and Show this toast only show what they would do.
   ===================================================================== */
import { el, put, icon, toast, fmtInt, pct, sum, deriveStudy, ecoCls, ecoLabel, ECOS } from '../core.js';
import { shareStudy, countFmt } from '../charts.js';
import { emptyState, loadingState, errorState, missingDataState, codeCard, kbd } from '../components.js';
import { ApiError } from '../api.js';

const R = {};
const EXAMPLE_MODEL = 'gemini-2.5-flash';
const EXAMPLE_SCENARIO = 'S18';
const SAMPLE_CODE = 'import json\n\n\ndef handle(event):\n    payload = json.loads(event["body"])\n    return {"status": "ok", "items": len(payload)}\n';
/* What Generations says when a link names a record its list does not hold. */
const NOT_FOUND = `fim_${EXAMPLE_SCENARIO}_a c99 not found in this list; showing the first record.`;

function card(title, where, ...kids) {
  return el('section', { class: 'card state-card', 'aria-label': title },
    el('div', { class: 'st-top' }, el('h2', { class: 'st-h', text: title }), where ? el('span', { class: 'st-where', text: where }) : null),
    ...kids);
}
const note = (...kids) => el('p', { class: 'st-note' }, ...kids);
const slot = () => el('div', { class: 'st-slot' }, loadingState({ lines: 2, widths: [92, 60], label: 'Loading the example' }));

/* S18's pooled direct choices over all study models, as the scenario page draws them (1/k shares when the server
   sends them, one label per generation otherwise). */
function pooledBar(S) {
  const counts = S.scenarioCounts(EXAMPLE_SCENARIO);
  const f = countFmt(S);
  const n = sum(counts);
  if (!n) throw new Error(`GET /api/study has no direct choices for ${EXAMPLE_SCENARIO}.`);
  const keys = ECOS.filter(e => counts[e]);
  const label = keys.map(e => `${ecoLabel(e)} ${pct(counts[e] / n)}`).join(', ');
  return [
    el('div', { class: 'loading-hold', 'aria-busy': 'true' },
      el('div', { class: 'st-bar', role: 'img', 'aria-label': `${EXAMPLE_SCENARIO} direct choices, all ${fmtInt(S.study.length)} study models: ${label}` },
        keys.map(e => {
          const share = counts[e] / n;
          return el('i', { class: 'bg-' + ecoCls(e), style: `flex:${counts[e]} 1 0`, title: `${ecoLabel(e)}: ${f(counts[e])} of ${fmtInt(Math.round(n))}` },
            share >= 0.1 ? `${ecoLabel(e)} ${pct(share)}` : '');
        }))),
    note(`Example: ${EXAMPLE_SCENARIO}, ${fmtInt(n)} direct generations of the ${fmtInt(S.study.length)} study models. The previous render stays at 55% opacity while new data loads; no layout jump, no skeleton flash.`),
  ];
}
/* A model-scenario cell with no Unknown label, preferably Gemini 2.5 Flash on S18. */
function emptyExample(S) {
  const pick = (id, sid) => {
    const c = (S.countsOf(id).per || {})[sid];
    const n = sum(c || {});
    return n && !(c.unknown > 0) ? { id, sid, n } : null;
  };
  let ex = pick(EXAMPLE_MODEL, EXAMPLE_SCENARIO);
  for (const id of S.study) {
    if (ex) break;
    for (const sid of Object.keys(S.countsOf(id).per || {})) { ex = pick(id, sid); if (ex) break; }
  }
  if (!ex) throw new Error('Every model and scenario has an Unknown label, so no empty example exists.');
  return emptyState({
    icon: 'filter', title: 'No results match these filters',
    hint: `${S.name(ex.id)} · ${ex.sid} · Unknown ecosystem: 0 of ${fmtInt(ex.n)} generations.`,
    actions: [el('button', { class: 'btn sm', type: 'button', onclick: () => toast('Example only: in Generations this button resets every filter', 'filter') }, 'Clear filters')],
  });
}
async function checkServer(api, btnHost) {
  try {
    const d = await api.runs({ fresh: true });
    toast(`The explorer server is running: GET /api/runs lists ${fmtInt(((d && d.runs) || []).length)} runs`, 'check');
  } catch (err) {
    put(btnHost, errorState(err, { onRetry: () => checkServer(api, btnHost) }));
  }
}
function offlineCard(src) {
  const live = src
    ? (src.kind === 'local'
      ? `This server: GET /api/runs lists ${fmtInt(src.runs)} runs, all read from this repository.`
      : src.kind === 'none' ? 'This server: GET /api/runs lists no result runs.'
        : `This server reads ${src.hf ? 'results from the Hugging Face mirror' : 'some runs from outside this repository'}; the page itself still requests nothing from other sites.`)
    : 'The server did not answer GET /api/runs, so the data source is unknown.';
  return [
    el('div', { class: 'banner' }, el('span', { class: 'st-led', 'aria-hidden': 'true' }),
      el('span', null, el('b', { text: 'Local data · offline.' }), ' System fonts, inline SVG icons, no CDN, no web fonts, no remote images. External documentation links open only when clicked.')),
    note(live),
  ];
}

export default {
  route: 'states',
  title: 'Interface states',
  async mount(root, ctx) {
    const api = ctx.api;
    R.refetch = slot();
    R.empty = slot();
    R.missing = slot();
    R.offline = slot();
    R.server = el('div');
    put(R.server, errorState(new ApiError('network', { method: 'GET', path: '/api/results' }), { onRetry: () => checkServer(api, R.server) }));
    const toastBtn = el('button', { class: 'btn sm', type: 'button', onclick: () => toast(NOT_FOUND, 'info') }, icon('info'), 'Show this toast');
    const codeSkel = el('section', { class: 'card code-card' },
      el('div', { class: 'code-h' }, el('b', null, icon('file'), el('span', { class: 'muted', text: 'loading…' })), el('span', { class: 'meta', text: 'Python' })),
      el('div', { class: 'st-codeskel' }, loadingState({ lines: 6, widths: [38, 64, 52, 80, 46, 70], label: 'Example of a loading record' })));
    put(root,
      el('div', { class: 'wrap page-head' }, el('div', null,
        el('p', { class: 'eyebrow', text: 'Reference · examples' }),
        el('h1', { text: 'Interface states: a reference' }),
        el('p', { class: 'sub' }, 'Examples of the loading, empty and error states every data panel can show, drawn with the same components the pages use. ',
          el('b', { text: 'The cards are staged:' }), ' an error shown here is an example, not a problem with this server, and no button here changes anything. Reachable at ',
          el('span', { class: 'mono', text: '#/states' }), ' and from the command palette; not linked from the navigation.'))),
      el('div', { class: 'wrap page-pad' }, el('div', { class: 'states-grid' },
        card('First load', 'every data card',
          loadingState({ lines: 5, label: 'Example of the first-load placeholder' }),
          note('Card frames render immediately; one 12 px placeholder line per expected row, no shimmer.')),
        card('Refetch', 'lists, charts', R.refetch),
        card('Empty result', 'Generations list', R.empty),
        card('Server not reachable', 'any /api/* request', R.server,
          note('Retry asks the server again (', el('code', { class: 'inl', text: 'GET /api/runs' }), ').')),
        card('Missing data file', 'Overview figures', R.missing),
        card('Empty search', 'Scenarios, rail, palette',
          emptyState({ icon: 'search', title: 'No scenario matches', hint: 'Try an ID such as S18, a family such as Messaging, or a provider such as Confluent.' }),
          note('The palette says “Nothing matches · Try S18, Nova, option order or theme.”')),
        card('Offline guarantee', 'the whole explorer', R.offline),
        card('Nothing selected', 'Generations record',
          emptyState({ icon: 'generations', title: 'Select a result', hint: ['Pick a row on the left, or press ', kbd('J'), '.'] })),
        card('Detail loading', 'Generations record', codeSkel,
          note('The record keeps its frame; the code card shows “loading…” in its header.')),
        card('No provider signal', 'code footer',
          codeCard('handler.py', SAMPLE_CODE, 'unknown', 'UNDETECTED', null, null, { label: 'Example output without a provider signal' })),
        card('Record not found', 'Generations link',
          el('div', { class: 'st-toast', 'aria-hidden': 'true' }, icon('info'), NOT_FOUND),
          el('div', { class: 'st-acts' }, toastBtn),
          note('A link to a record the list does not hold opens the first record and says so. Toasts sit bottom-centre for 2.6 s and are announced politely.')))));
    R.ready = this.fill(api);
  },
  async fill(api) {
    const studyP = api.study().then(raw => shareStudy(raw) || deriveStudy(raw));
    const sourceP = api.dataSource().catch(() => null);
    try {
      const S = await studyP;
      try { put(R.refetch, pooledBar(S)); } catch (e) { put(R.refetch, errorState(e)); }
      try { put(R.empty, emptyExample(S)); } catch (e) { put(R.empty, errorState(e)); }
      put(R.missing, missingDataState({ request: 'GET /api/study', block: 'vib_with_ci', file: S.sources.vib_with_ci || 'outputs/tables/concentration_vs_affiliation/gini_vib_per_model.json' }),
        note('The server answers 200 with ', el('code', { class: 'inl', text: 'available.vib_with_ci' }), ' false; the card names the file from ', el('code', { class: 'inl', text: 'sources' }), '.'));
    } catch (err) {
      const retry = () => { api.clearCache('/api/study'); R.ready = this.fill(api); };
      [R.refetch, R.empty].forEach(n => put(n, errorState(err, { onRetry: retry })));
      put(R.missing, missingDataState({ request: 'GET /api/study', status: err && err.status ? err.status : null, block: 'vib_with_ci', file: 'outputs/tables/concentration_vs_affiliation/gini_vib_per_model.json' }));
    }
    put(R.offline, offlineCard(await sourceP));
  },
  async show(parts, query, ctx) {
    ctx.setDocTitle('Interface states');
    try { await R.ready; } catch (e) { /* each card shows its own error */ }
  },
  hide() {},
};
