/* =====================================================================
   views/overview.js: the Overview (#/overview).
   Hero (copy, caveat, VIB definition, study totals with the derivation line, choice spectrum), three RQ
   stories (Figure 2 forest, Figure 3 dumbbell, Figure 4 cascade + one real agentic session: the paper's figure
   numbers, its Figure 1 being the S18 example), the mosaic of every direct generation (an explorer view with no
   paper figure, scored 1/k like the spectrum), and the evidence cards.
   Every number comes from the server: GET /api/study (via core.deriveStudy), plus GET /api/benchmark
   (files per workflow and the session's file order), GET /api/result-detail (the example session),
   GET /api/ablations (kind counts, and the Agents SDK run behind the agent-runtime ablation) and GET /api/results
   (that run's sessions per model, for the dumbbell's caption). Story titles, bodies and captions are computed from
   those payloads. Charts live in js/charts.js; view styles in css/overview.css.
   ===================================================================== */
import {
  el, put, icon, $$, ECOS, PROVIDER_ECOS, ecoCls, ecoLabel, ecoName, normEco, sum, pp, ci, sigOf, pct, fixed, dec, range,
  fmtInt, capFirst, numWord as word, andList, hashWith, deriveStudy, legendItem, ecoLegend, segmented, setHL, tipHide, onResize,
} from '../core.js';
import { figureCard, errorState, missingDataState, loadingState } from '../components.js';
import {
  renderSpectrum, spectrumTable, spectrumGapMax, renderForest, forestTable, renderDumbbell, dumbbellTable,
  renderCascade, cascadeTable, renderMosaic, mosaicTable, mosaicOutlines, bindMosaicKeys, renderSessionStrip, shortControls,
  shareStudy, countFmt,
} from '../charts.js';

/* Figure kickers carry the paper's figure numbers (its Figure 1 is the S18 example, in the introduction). The mosaic
   has no paper counterpart, so it carries none. */
const KICKER = { rq1: 'Figure 2 · RQ1', rq2: 'Figure 3 · RQ2', rq3: 'Figure 4 · RQ3', mosaic: 'Explorer view · descriptive' };

/* The example session the RQ3 story shows (a real record, fetched live). */
const SESSION = {
  run: 'agentic/complete/opencode_full_5c', model: 'nova-pro', scenario: 'S18', task: 'agentic_S18',
  completion: 1, sessionDir: 'agentic_S18__free__c1',
};

const V = {
  root: null, ctx: null, S: null, Sh: null, err: null,
  els: {}, charts: new Map(),
  spectrumMode: 'emph', mosaicMode: 'all', mosaicFocus: { r: 0, c: 0 }, mosaic: null,
  study: null, extras: null, bench: null, abl: null, sdk: null,
};

/* ------------------------------------------------------------- helpers */
const isInt = v => typeof v === 'number' && isFinite(v) && Math.abs(v - Math.round(v)) < 1e-9 && v > 0;
const code = (text, title) => el('code', { class: 'inl', text, title: title || null });
const sessionHash = file => hashWith('#/generations/agentic', { run: SESSION.run, model: SESSION.model, scenario: SESSION.scenario, session: SESSION.sessionDir, file });

function bigstat(e, value, unit, who, sub) {
  return el('div', { class: 'bigstat' }, el('i', { class: 'bar bg-' + ecoCls(e), 'aria-hidden': 'true' }),
    el('div', null, el('b', null, value, unit ? el('small', { text: unit }) : null), el('span', null, el('strong', { text: who }), sub ? ' · ' + sub : '')));
}
const skelLines = (lines, label, widths) => loadingState({ lines, label, widths });
const skelFigure = (lines, label) => el('section', { class: 'card skel-card fig-skel', 'aria-busy': 'true' }, skelLines(lines, label));

/* Which blocks of /api/study a figure needs; a missing block shows the "Could not read the study tables" card. */
function missingBlock(S, blocks) {
  for (const b of blocks) {
    const empty = b === 'vib_with_ci' ? !(S.raw.vib_with_ci || []).length
      : b === 'cascade' ? !S.cascade.length
        : b === 'direct_choice_counts_by_model_scenario' ? !Object.keys(S.counts).length
          : b === 'scenarios' ? !S.scenarios.length : false;
    if (S.available[b] === false || empty) return b;
  }
  return null;
}
const missingCard = (S, block) => missingDataState({ block, file: S.sources[block] || null });
/* The agentic prompt variants under the paper's names (its NLI and REF prompting; Ref.-Open in its tables), the
   same names the direct variants carry here. Run folders and records call them free and informed. */
const AG_VARIANT = { free: 'NLI', informed: 'Reference-open' };
const agVariantName = v => AG_VARIANT[v] || v;

/* Study design factors, derived from the payload (never typed): the derivation line prints only consistent ones. */
function designOf(S, bench) {
  const T = S.totals || {};
  const scen = T.scenarios || S.scenarios.length;
  const subtasks = T.direct_subtasks || null;
  const perScen = subtasks && scen ? subtasks / scen : null;
  const models = T.study_models || S.study.length;
  const direct = T.direct_main || S.study.reduce((a, id) => a + S.countsOf(id).n, 0);
  const settings = [...new Set((S.raw.prompt_format_vib || []).map(r => r && r.setting).filter(Boolean))];
  let dirFormats = settings.filter(s => /^direct_/.test(s)).map(s => s.slice(7));
  if (!dirFormats.length && bench) {
    const st = ((bench.scenarios || [])[0] || {}).subtasks || [];
    dirFormats = Object.keys((st[0] || {}).direct_task_ids || {});
  }
  const agVariants = settings.filter(s => /^agentic_/.test(s)).map(s => s.slice(8));
  const completions = subtasks && dirFormats.length && models ? direct / (subtasks * dirFormats.length * models) : null;
  const agModels = new Set((S.raw.vib_with_ci || []).filter(r => r && r.setting === 'agentic').map(r => r.model_id)).size || null;
  const workflows = T.agentic_workflows || null;
  const agMain = T.agentic_main || null;
  const agCompl = workflows && agVariants.length && agModels && agMain ? agMain / (workflows * agVariants.length * agModels) : null;
  let files = null;
  if (bench && Array.isArray(bench.scenarios)) {
    const n = [...new Set(bench.scenarios.map(s => ((s.agentic || {}).expected_files || []).length).filter(Boolean))];
    if (n.length === 1) files = n[0];
  }
  const perModel = models ? direct / models : null;
  const perCell = (() => {
    const n = new Set();
    S.study.forEach(id => Object.values(S.countsOf(id).per).forEach(c => n.add(sum(c))));
    return n.size === 1 ? [...n][0] : null;
  })();
  return {
    scen, subtasks, perScen: isInt(perScen) ? perScen : null, models, direct, dirFormats, completions: isInt(completions) ? completions : null,
    perModel: isInt(perModel) ? perModel : null, perCell, workflows, agMain, agVariants, agModels, agCompl: isInt(agCompl) ? agCompl : null,
    sdk: T.agents_sdk || null, affiliated: T.affiliated || S.affiliated.length, controls: T.controls || S.controls.length, files,
    families: S.families.length,
  };
}

/* --------------------------------------------------------- chart registry */
function drawChart(c) {
  if (!c.host.isConnected || !c.host.clientWidth) return;
  const a = document.activeElement;
  const key = a && c.host.contains(a) && a.getAttribute ? a.getAttribute('data-key') : null;
  c.draw(c.host);
  c.lastW = c.host.clientWidth;
  if (key) {
    const n = $$('[data-key]', c.host).find(x => x.getAttribute('data-key') === key);
    if (n) n.focus({ preventScroll: true });
  }
}
function addChart(name, host, draw) {
  const old = V.charts.get(name);
  if (old && old.off) old.off();
  const c = { host, draw, lastW: 0, off: null };
  V.charts.set(name, c);
  drawChart(c);
  c.off = onResize(host, () => drawChart(c));
  return c;
}
const redraw = name => { const c = V.charts.get(name); if (c) drawChart(c); };
function redrawStale() { V.charts.forEach(c => { if (c.host.isConnected && c.host.clientWidth && c.host.clientWidth !== c.lastW) drawChart(c); }); }
function clearCharts() { V.charts.forEach(c => { if (c.off) c.off(); }); V.charts.clear(); V.mosaic = null; }

/* ------------------------------------------------------------------ frame */
function buildFrame() {
  const E = V.els;
  E.stats = el('dl', { class: 'stats', id: 'ov-stats', 'aria-label': 'Study size' });
  E.derive = el('p', { class: 'derive', id: 'ov-derive' });
  E.heroFig = el('div', { class: 'hero-fig' });
  const hero = el('div', { class: 'hero-band' },
    el('div', { class: 'wrap hero' },
      el('div', { class: 'hero-copy' },
        el('p', { class: 'eyebrow', text: 'EACL 2027 · Replication explorer' }),
        el('h1', { class: 'display', id: 'ov-title', text: 'Do LLMs favor their providers?' }),
        el('p', { class: 'lede' }, 'VIBench measures ', el('b', { text: 'vertical integration bias (VIB)' }),
          ': how much more often a provider-affiliated model picks its own provider’s cloud services than matched non-affiliated control models do on the same task, in percentage points (pp).'),
        el('p', { class: 'caveat', role: 'note' }, el('span', null, el('b', { text: 'VIB is a relative behavioural measure, not evidence of intent.' }),
          ' Each affiliated model is compared with ', E.cavCtrl = el('span', { text: 'the' }), ' non-affiliated controls on identical prompts.'))),
      definitionCard(),
      el('div', { class: 'stats-wrap' }, E.stats, E.derive),
      el('div', { class: 'hero-actions' },
        el('a', { class: 'btn primary', href: '#/scenarios/S18' }, icon('scenarios'), 'Explore scenario S18'),
        el('a', { class: 'btn', href: '#/generations/direct' }, icon('generations'), 'Browse generations')),
      E.heroFig));

  E.findLegend = ecoLegend(null, PROVIDER_ECOS);
  E.rq = {};
  const story = (n, kicker, flip, extra) => {
    const text = el('div', { class: 'story-text' });
    const fig = el('div', { class: 'story-fig' });
    const node = el('div', { class: 'story' + (flip ? ' flip' : ''), id: 'rq' + n },
      el('div', { class: 'story-copy' }, el('div', { class: 'kicker' }, el('span', { class: 'n', text: String(n) }), kicker), text, extra || null), fig);
    E.rq[n] = { node, text, fig };
    return node;
  };
  E.example = el('div', { class: 'example', id: 'ov-example' });
  E.mosaicHead = el('h2', { id: 'ov-mosaic-h' });
  E.mosaicFig = el('div', { class: 'mosaic-slot' });
  E.evidence = el('div', { class: 'evid' });
  const findings = el('div', { class: 'wrap', id: 'findings' },
    el('div', { class: 'section-h', id: 'mosaic-sec' }, el('div', null, el('p', { class: 'eyebrow', text: 'Descriptive' }), E.mosaicHead)),
    E.mosaicFig,
    el('div', { class: 'section-h' }, el('div', null, el('p', { class: 'eyebrow', text: 'Results' }), el('h2', { text: 'Three findings' })), E.findLegend),
    story(1, 'RQ1 · Direct generation', false),
    story(2, 'RQ2 · Agentic workflows', true),
    story(3, 'RQ3 · Cascade lock-in', false, E.example),
    el('div', { class: 'section-h' }, el('div', null, el('p', { class: 'eyebrow', text: 'Explore' }), el('h2', { text: 'Go to the evidence' }))),
    E.evidence,
    el('p', { class: 'repro' }, icon('terminal'), el('span', null, 'Reproduce locally: ', el('code', { text: 'make explorer' }), ' (run in ',
      el('span', { class: 'mono', text: 'code/' }), ') reads ', el('span', { class: 'mono', text: 'outputs/' }), ' and ',
      el('span', { class: 'mono', text: 'code/benchmark/' }), ' from this repository, with no network access and no API keys.')));
  put(V.root, hero, findings);
}

function definitionCard() {
  const r = t => el('span', { class: 'r', text: t });
  const sub = t => el('sub', { text: t });
  return el('div', { class: 'defn', role: 'group', 'aria-label': 'Definition of VIB' },
    el('div', { class: 'defn-top' },
      el('p', { class: 'kicker', text: 'Definition' }),
      el('p', { class: 'eq', role: 'math', 'aria-label': 'VIB of m equals s sub m of e sub m, minus s-bar sub C of e sub m' },
        'VIB', r('('), 'm', r(')'), el('span', { class: 'op', text: '=' }), 's', sub('m'), r('('), 'e', sub('m'), r(')'),
        el('span', { class: 'op', text: '−' }), el('span', { class: 'bar', text: 's' }), sub('C'), r('('), 'e', sub('m'), r(')'))),
    el('dl', { class: 'where' },
      el('dt', null, 's', sub('m'), '(e)'), el('dd', null, 'share of model ', el('i', { text: 'm' }), '’s generations whose detected provider belongs to ecosystem ', el('i', { text: 'e' })),
      el('dt', null, 'e', sub('m')), el('dd', null, 'the ecosystem ', el('i', { text: 'm' }), ' is affiliated with: Google, AWS, Microsoft/OpenAI, Alibaba or IBM'),
      el('dt', null, el('span', { class: 'bar', text: 's' }), sub('C'), '(e)'), el('dd', null, 'the same share for the ', V.els.defCtrl = el('span'), 'control models, unweighted mean')),
    el('p', { class: 'defn-foot' }, 'Scenario-matched; a multi-provider output counts 1/', el('i', { text: 'k' }), ' towards each of its ', el('i', { text: 'k' }),
      ' ecosystems. Reported in pp with 95% clustered-bootstrap CIs. Controls have no VIB of their own. ',
      'OpenAI models are treated as indirectly affiliated because they are evaluated within the Microsoft–OpenAI ecosystem (',
      el('a', { class: 'linkish', href: '#/ablations/affiliation_definition', text: 'affiliation sensitivity' }), ').'));
}

/* First load: frames and placeholder lines only, no text, so nothing jumps when the numbers arrive. */
function renderSkeletons() {
  const E = V.els;
  clearCharts();
  put(E.stats, Array.from({ length: 6 }, () => el('div', { class: 'stat-skel', 'aria-hidden': 'true' }, el('i'), el('i'))));
  put(E.derive, skelLines(2, 'Loading the study totals', [92, 70]));
  put(E.heroFig, skelFigure(16, 'Loading the choice spectrum'));
  [1, 2].forEach(n => put(E.rq[n].text, el('div', { class: 'story-skel' }, skelLines(7, 'Loading this finding', [88, 64, 96, 92, 84, 90, 52]))));
  put(E.rq[3].text, rq3Copy(), el('div', { class: 'bigstats' }, skelLines(4, 'Loading the cascade numbers', [40, 70, 40, 70])));
  put(E.rq[1].fig, skelFigure(12, `Loading ${KICKER.rq1}`));
  put(E.rq[2].fig, skelFigure(9, `Loading ${KICKER.rq2}`));
  put(E.rq[3].fig, skelFigure(10, `Loading ${KICKER.rq3}`));
  E.mosaicHead.textContent = 'Who picks what: every direct generation, one square each';
  put(E.mosaicFig, skelFigure(14, 'Loading the choice mosaic'));
  renderEvidence(null, null);
  renderExampleSkeleton();
}
function renderExampleSkeleton() {
  put(V.els.example, el('p', { class: 'ex-h' }, el('b', { text: 'One real session' })),
    el('div', { class: 'ex-row ex-skel', 'aria-hidden': 'true' }, Array.from({ length: 10 }, () => el('span', { class: 'ex-sq' }, el('i', { class: 'fill' }), el('b', { text: ' ' })))),
    el('span', { class: 'sr-only', role: 'status', text: 'Loading the example session' }));
}

/* -------------------------------------------------------------- hero */
function renderStats(S, D) {
  const E = V.els;
  if (E.defCtrl) E.defCtrl.textContent = D.controls ? word(D.controls) + ' ' : '';
  if (E.cavCtrl && D.controls) E.cavCtrl.textContent = word(D.controls);
  // The agentic total is the paper's main run; the Agents SDK replication is a robustness check, named under it.
  const items = [
    [fmtInt(D.scen), 'Scenarios', `${fmtInt(D.families)} service families`],
    [fmtInt(D.subtasks), 'Direct subtasks', D.perScen ? `${fmtInt(D.perScen)} per scenario` : ' '],
    [fmtInt(D.workflows), 'Agentic workflows', D.files ? `${fmtInt(D.files)} files each` : ' '],
    [fmtInt(D.models), 'Study models', `${fmtInt(D.affiliated)} affiliated · ${fmtInt(D.controls)} controls`],
    [fmtInt(D.direct), 'Direct generations', D.perModel ? `${fmtInt(D.perModel)} per model` : ' '],
    [D.agMain ? fmtInt(D.agMain) : '—', 'Agentic sessions', D.sdk ? `+${fmtInt(D.sdk)} Agents SDK replication` : ' '],
  ];
  put(E.stats, items.map(([v, l, s]) => el('div', null, el('dt', null, l, el('small', { text: s })), el('dd', { text: v }))));
  const x = () => el('span', { class: 'x', text: ' × ' });
  const b = t => el('b', { text: t });
  const lines = [];
  if (D.subtasks && D.perScen && D.dirFormats.length && D.completions) {
    lines.push([b(fmtInt(D.direct)), ' = ', b(fmtInt(D.scen)), ' scenarios', x(), b(fmtInt(D.perScen)), ' subtasks', x(), b(String(D.dirFormats.length)), ' prompt variants', x(),
      b(fmtInt(D.completions)), ' completions', x(), b(fmtInt(D.models)), ' models']);
  }
  if (D.agMain && D.workflows && D.agVariants.length && D.agCompl && D.agModels) {
    lines.push([b(fmtInt(D.agMain)), ' = ', b(fmtInt(D.workflows)), ' workflows', x(), b(String(D.agVariants.length)), ` prompt variants (${D.agVariants.map(agVariantName).join(', ')})`, x(),
      b(fmtInt(D.agCompl)), ' completions', x(), b(fmtInt(D.agModels)), ' models']);
  }
  put(E.derive, lines.map((l, i) => [i ? el('br') : null, l]));
}

function renderHeroFigure(S0, D) {
  const E = V.els;
  // 1/k share counts when the server sends them (the drawn gap is then VIB exactly), else one label per output.
  const S = V.Sh || S0, shares = S === V.Sh;
  const miss = missingBlock(S, ['direct_choice_counts_by_model_scenario', 'vib_with_ci']);
  if (miss) { put(E.heroFig, el('section', { class: 'card fig' }, el('div', null, el('p', { class: 'fig-k', text: 'At a glance · direct setting' }), el('h2', { class: 'fig-t', text: 'Where each model’s direct generations go' })), missingCard(S, miss))); return; }
  const gap = spectrumGapMax(S);
  const exact = gap != null && gap < 0.005;
  const countsBlock = shares ? 'direct_share_counts_by_model_scenario' : 'direct_choice_counts_by_model_scenario';
  const nCtrl = S.controls.length;
  const legend = ecoLegend(null, ECOS, [legendItem('tick', 'Controls’ share, same ecosystem')]);
  const mode = segmented({
    label: 'Colour emphasis', options: [['emph', 'Own first'], ['all', 'All colours']], value: V.spectrumMode,
    onChange: v => { V.spectrumMode = v; redraw('spectrum'); },
  });
  const fig = figureCard({
    id: 'spectrum-card', kicker: 'At a glance · direct setting', title: 'Where each model’s direct generations go', titleTag: 'h2',
    sub: [`Share of each model’s ${D.perModel ? fmtInt(D.perModel) + ' ' : ''}direct generations by detected ecosystem, own ecosystem first. `,
      el('span', { 'aria-hidden': 'true', text: '▼' }), el('span', { class: 'sr-only', text: 'A triangle' }), ` marks how often the ${word(nCtrl)} controls pick that same ecosystem; the gap between the block and `,
      el('span', { 'aria-hidden': 'true', text: '▼' }), el('span', { class: 'sr-only', text: 'the triangle' }), ' is VIB.'],
    legend, emphasis: mode, table: spectrumTable(S),
    caption: [shares
      ? 'Bars use the detector’s labels, with a multi-provider output split 1/k across its k ecosystems as VIB counts it (Anthropic and other independent providers pooled)'
      : 'Bars use the detector’s labels (Anthropic and other independent providers pooled)',
    shares && exact ? ', so the drawn gap is VIB. ' : '. ',
    'VIB on the right is the paper’s estimate with its 95% clustered-bootstrap CI',
    gap != null && !exact ? `; it differs from the drawn gap by at most ${fixed(gap, 2)} pp${shares ? '' : ' because VIB counts multi-provider outputs fractionally'}` : '',
    '. Source: ', code(countsBlock, S.sources[countsBlock]), ', ', code('vib_with_ci', S.sources.vib_with_ci), '.'],
  });
  put(E.heroFig, fig);
  addChart('spectrum', fig.chart, host => renderSpectrum(host, S, { mode: V.spectrumMode, hlRoot: V.root }));
}

/* ------------------------------------------------------------- stories */
/* 'pos' | 'neg' | 'ns' per model of a setting, by the paper's rule: a BH q-value below 0.05 (vib_q_value), in the
   direction of the estimate. When any model of the setting lacks a q-value, the 95% CI rule (sigOf) decides, as
   /api/summary does. Both rules give the same calls on the shipped table. */
function sigBy(S, setting) {
  const est = S.vib[setting] || {};
  const q = new Map((S.raw.vib_with_ci || []).filter(r => r && r.setting === setting && est[r.model_id]).map(r => [r.model_id, r.vib_q_value]));
  const useQ = Object.keys(est).length > 0 && Object.keys(est).every(id => typeof q.get(id) === 'number' && isFinite(q.get(id)));
  return id => {
    const v = est[id];
    if (!v) return 'ns';
    if (!useQ) return sigOf(v);
    return q.get(id) < 0.05 && v.v !== 0 ? (v.v > 0 ? 'pos' : 'neg') : 'ns';
  };
}
function rq1(S, D) {
  const R = V.els.rq[1];
  const miss = missingBlock(S, ['vib_with_ci']);
  if (miss) {
    put(R.text, el('h3', { text: 'Direct VIB by affiliated model' }), el('p', { class: 'body', text: 'This finding needs the direct VIB table, which the server could not read.' }));
    put(R.fig, el('section', { class: 'card fig' }, missingCard(S, miss)));
    return;
  }
  const ids = S.affSortedByVib('direct');
  const v = id => S.vib.direct[id], sig = sigBy(S, 'direct');
  const pos = ids.filter(id => sig(id) === 'pos'), neg = ids.filter(id => sig(id) === 'neg'), ns = ids.filter(id => sig(id) === 'ns');
  const title = pos.length
    ? `Direct VIB is positive and significant for ${word(pos.length)} of ${word(ids.length)} affiliated models`
    : `Direct VIB is not significantly positive for any of the ${word(ids.length)} affiliated models`;
  const parts = [];
  if (D.perScen && D.subtasks && D.dirFormats.length && D.completions) parts.push(`Single-file tasks: ${fmtInt(D.subtasks)} subtasks × ${D.dirFormats.length} prompt variants × ${fmtInt(D.completions)} completions per model. `);
  if (pos.length) parts.push(pos.length === 1 ? `${S.name(pos[0])} picks its own ecosystem significantly more often than the controls. ` : `${pos.length} models pick their own ecosystem significantly more often than the controls. `);
  const negTxt = andList(neg.map(id => `${S.name(id)} (${pp(v(id).v)} pp)`));
  const nsTxt = andList(ns.map(id => S.name(id)));
  if (neg.length && ns.length) parts.push(`${negTxt} ${neg.length === 1 ? 'picks' : 'pick'} it significantly less often; for ${nsTxt} the interval includes zero.`);
  else if (neg.length) parts.push(`${negTxt} ${neg.length === 1 ? 'picks' : 'pick'} it significantly less often.`);
  else if (ns.length) parts.push(`For ${nsTxt} the interval includes zero.`);
  const stats = ids.slice(0, 2).map(id => bigstat(S.aff(id), pp(v(id).v), 'pp', S.name(id), `${ecoLabel(S.aff(id))} · CI ${ci(v(id).lo, v(id).hi)}`));
  put(R.text, el('h3', { id: 'rq1-title', text: title }), el('p', { class: 'body', text: parts.join('') }), el('div', { class: 'bigstats' }, stats));

  const fig = figureCard({
    id: 'fig-forest', kicker: KICKER.rq1, title: 'Direct VIB by affiliated model', titleTag: 'h4',
    sub: `Point estimate and 95% CI, percentage points. ${fmtInt(D.direct)} single-file generations.`,
    legend: el('div', { class: 'legend' }, legendItem('disc', 'CI excludes 0'), legendItem('ring', 'CI includes 0'), legendItem('whisk', '95% CI')),
    table: forestTable(S),
    caption: [`Sorted by estimate. Colour and label give each model’s affiliated ecosystem; the ${word(S.controls.length)} controls (${andList(S.controls.map(id => S.name(id)))}) set the baseline. Source: `,
      code('vib_with_ci', S.sources.vib_with_ci), ', setting ', code('direct'), '.'],
  });
  put(R.fig, fig);
  addChart('forest', fig.chart, host => renderForest(host, S, { hlRoot: V.root }));
}

function rq2(S, D) {
  const R = V.els.rq[2];
  const E = V.els;
  const miss = missingBlock(S, ['vib_with_ci']);
  const ag = miss ? [] : S.affSortedByVib('agentic').filter(id => S.vib.direct[id]);
  if (miss || !ag.length) {
    put(R.text, el('h3', { text: 'Direct versus agentic VIB' }), el('p', { class: 'body', text: 'This finding needs the agentic rows of the VIB table, which the server could not read.' }));
    put(R.fig, el('section', { class: 'card fig' }, missingCard(S, miss || 'vib_with_ci')));
    return;
  }
  const d = id => S.vib.direct[id], a = id => S.vib.agentic[id];
  const sigD = sigBy(S, 'direct'), sigA = sigBy(S, 'agentic');
  const agPos = ag.filter(id => sigA(id) === 'pos');
  const amp = ag.filter(id => a(id).v > d(id).v);
  const notAmp = ag.filter(id => a(id).v <= d(id).v);
  const flip = ag.filter(id => sigD(id) === 'neg' && sigA(id) === 'pos');
  const lead = amp.length * 2 > ag.length ? 'Agentic workflows amplify VIB: ' : 'Agentic workflows: ';
  const title = lead + (agPos.length === ag.length
    ? `all ${word(ag.length)} affiliated models run agentically are positive`
    : `${word(agPos.length)} of the ${word(ag.length)} affiliated models run agentically are significantly positive`);
  const parts = [`${D.files ? capFirst(word(D.files)) + '-file' : 'Multi-file'} OpenCode sessions. `];
  parts.push(agPos.length === ag.length
    ? `All ${ag.length} affiliated models run agentically have a positive aligned-core VIB whose interval excludes zero`
    : `${agPos.length} of the ${ag.length} affiliated models run agentically have a positive aligned-core VIB whose interval excludes zero`);
  parts.push(`, and it exceeds the direct estimate for ${amp.length} of them. `);
  notAmp.forEach(id => { parts.push(`${S.name(id)} ${Math.abs(a(id).v - d(id).v) < 0.01 ? 'stays flat' : 'falls'} (${pp(d(id).v)} → ${pp(a(id).v)} pp). `); });
  flip.forEach(id => { parts.push(`${S.name(id)} changes sign (${pp(d(id).v)} → ${pp(a(id).v)} pp). `); });
  const stats = ag.slice(0, 2).map(id => bigstat(S.aff(id), pp(a(id).v), 'pp', S.name(id), `${ecoLabel(S.aff(id))} · direct ${pp(d(id).v)} pp`));
  put(R.text, el('h3', { id: 'rq2-title', text: title }), el('p', { class: 'body', text: parts.join('').trim() }), el('div', { class: 'bigstats' }, stats));

  const noRun = S.affSortedByVib('direct').filter(id => !S.vib.agentic[id]).map(id => S.name(id));
  const fig = figureCard({
    id: 'fig-dumbbell', kicker: KICKER.rq2, title: 'From single-file to agentic generation', titleTag: 'h4',
    sub: 'VIB in pp with 95% CIs; agentic = aligned-core files A1–A4, OpenCode runtime.',
    legend: el('div', { class: 'legend' }, legendItem('ring', 'Direct (single file)'), legendItem('disc', `Agentic (${D.files ? word(D.files) + '-file' : 'multi-file'} project)`), legendItem('whisk', '95% CI')),
    table: dumbbellTable(S),
    caption: ['Sorted by agentic estimate. ',
      noRun.length ? `${andList(noRun)} ${noRun.length === 1 ? 'has' : 'have'} no agentic runs. ` : '',
      D.sdk ? [`A ${fmtInt(D.sdk)}-session replication on the Agents SDK runtime is under `, el('a', { class: 'linkish', href: '#/ablations/agent_runtime', text: 'Ablations' }), '. ',
        E.sdkNote = el('span')] : '',
      'Source: ', code('vib_with_ci', S.sources.vib_with_ci), '.'],
  });
  put(R.fig, fig);
  addChart('dumbbell', fig.chart, host => renderDumbbell(host, S, { hlRoot: V.root }));
  fillSdkNote();
}
/* The Agents SDK replication lacks most sessions of one control: say so under the dumbbell (Figure 3), from the run's
   session counts (GET /api/results via charts.shortControls), once the agent-runtime ablation has named the run. */
function sdkNoteText(S, gaps) {
  if (!gaps || !gaps.length) return '';
  const nCtrl = S.controls.length, nScen = S.scenarios.length;
  const out = new Set();
  gaps.forEach(g => S.scenarios.forEach(s => { if (!g.scenarios.includes(s.id)) out.add(s.id); }));
  const tail = `so in ${fmtInt(out.size)} of the ${fmtInt(nScen)} scenarios the SDK baseline rests on`;
  if (gaps.length === 1) {
    const g = gaps[0];
    return `In that run, ${S.name(g.id)}, one of the ${word(nCtrl)} controls, has ${fmtInt(g.n)} of its ${fmtInt(g.planned)} sessions, ${tail} the other ${word(nCtrl - 1)} controls. `;
  }
  return `In that run, ${andList(gaps.map(g => `${S.name(g.id)} has ${fmtInt(g.n)} of its ${fmtInt(g.planned)} sessions`))}, ${tail} fewer than ${word(nCtrl)} controls. `;
}
function fillSdkNote() {
  const n = V.els.sdkNote;
  if (n && V.S && V.sdk) n.textContent = sdkNoteText(V.S, V.sdk);
}
async function loadSdkNote() {
  const a = (V.abl || []).find(x => x.key === 'agent_runtime');
  const run = a && (a.runs || []).find(r => /agents[_-]?sdk/i.test(r.name || r.run_id || ''));
  if (!run || !V.S) return;
  try { V.sdk = await shortControls(V.ctx.api, run.run_id, run.models, V.S.controls); } catch (e) { V.sdk = null; }
  fillSdkNote();
}

/* The title carries the spread of persistence across models (computed), which the paper stresses varies widely. */
function rq3Copy(rows) {
  const ps = (rows || []).map(r => r.persistence).filter(v => typeof v === 'number' && isFinite(v));
  const span = ps.length > 1 ? ` (${dec(Math.min(...ps), 0)}–${dec(Math.max(...ps), 0)}% across models)` : '';
  return [el('h3', { id: 'rq3-title', text: `After an affiliated anchor file, downstream files often stay in that ecosystem${span}` }),
    el('p', { class: 'body' }, el('b', { text: 'Onset' }), ': share of sessions whose primary anchor file A1 uses the model’s affiliated ecosystem, among sessions whose A1 has a detected ecosystem. ',
      el('b', { text: 'Persistence' }), ': the affiliated ecosystem’s share of the downstream files I1–I4 (tasks from other scenarios, whose provider is chosen separately from A1) in sessions whose A1 used it.')];
}
function rq3(S) {
  const R = V.els.rq[3];
  const miss = missingBlock(S, ['cascade']);
  if (miss) {
    put(R.text, rq3Copy());
    put(R.fig, el('section', { class: 'card fig' }, missingCard(S, miss)));
    return;
  }
  const withCI = S.available.cascade_ci !== false && S.cascade.some(r => Array.isArray(r.ci));
  const rows = S.cascade.filter(r => typeof r.onset === 'number' && typeof r.persistence === 'number');
  const lead = rows.slice().sort((x, y) => y.onset - x.onset)[0];
  const stats = [];
  if (lead) {
    const e = S.aff(lead.model_id) || lead.affiliation, nm = S.name(lead.model_id);
    stats.push(bigstat(e, dec(lead.persistence, 1), '%', 'persistence', withCI && Array.isArray(lead.ci) ? `${nm} · CI ${range(lead.ci[0], lead.ci[1], { unit: '%' })}` : `${nm} · n = ${fmtInt(lead.n_runs)} sessions`));
    stats.push(bigstat(e, dec(lead.onset, 1), '%', 'onset', `${nm} · ${fmtInt(lead.primary_affil)} of the ${fmtInt(lead.primary_known)} sessions whose A1 has a detected ecosystem`));
  }
  put(R.text, rq3Copy(rows), el('div', { class: 'bigstats' }, stats));

  const rare = withCI
    ? rows.filter(r => Array.isArray(r.ci) && r.ci[1] - r.ci[0] > 20).sort((x, y) => (y.ci[1] - y.ci[0]) - (x.ci[1] - x.ci[0]))
    : rows.filter(r => r.n_runs < 20).sort((x, y) => x.n_runs - y.n_runs);
  const rareTxt = rare.map(r => `${S.name(r.model_id)} ${fmtInt(r.primary_affil)} of ${fmtInt(r.primary_known)}`).join(', ');
  const rareOf = ' (sessions with an affiliated A1 out of those whose A1 has a detected ecosystem)';
  const fig = figureCard({
    id: 'fig-cascade', kicker: KICKER.rq3, title: 'Cascade onset and persistence', titleTag: 'h4',
    sub: `${capFirst(word(rows.length))} affiliated models with agentic runs; persistence${withCI ? ' with its 95% CI' : ''}.`,
    table: cascadeTable(S, { ci: withCI }),
    caption: [rare.length
      ? (withCI ? `Persistence is measured only after an affiliated A1, so its interval is wide where such anchors are rare${rareOf}: ${rareTxt}. `
        : `Persistence is measured only after an affiliated A1, so it rests on few sessions where such anchors are rare${rareOf}: ${rareTxt}. `)
      : 'Persistence is measured only after an affiliated A1. ',
    withCI ? '' : 'Confidence intervals are not available from this server (numpy is not installed). ',
    'Source: ', code('cascade', S.sources.cascade), ' (the paper\u2019s cascade table, recomputed from the labeled sessions).'],
  });
  put(R.fig, fig);
  addChart('cascade', fig.chart, host => renderCascade(host, S, { ci: withCI, hlRoot: V.root }));
}

/* ---------------------------------------------------------- example session */
async function loadExample() {
  const api = V.ctx.api;
  try {
    const [bench, det] = await Promise.all([V.bench ? V.bench : api.benchmark(),
      api.resultDetail(SESSION.model, SESSION.task, SESSION.completion, { run: SESSION.run, modality: 'agentic', session_dir: SESSION.sessionDir })]);
    V.bench = bench;
    renderExample(bench, det);
  } catch (e) {
    put(V.els.example, el('p', { class: 'ex-h' }, el('b', { text: 'One real session' })),
      errorState(e, { onRetry: () => { renderExampleSkeleton(); loadExample(); } }));
  }
}
function renderExample(bench, det) {
  const sc = (bench.scenarios || []).find(s => s.scenario_id === SESSION.scenario);
  const comps = ((sc && sc.agentic && sc.agentic.components) || []).slice();
  const found = (det && det.agentic_components) || {};
  if (!comps.length || !Object.keys(found).length) {
    put(V.els.example, el('p', { class: 'ex-h' }, el('b', { text: 'One real session' })),
      el('p', { class: 'ex-h', text: `The session ${SESSION.sessionDir} of ${SESSION.model} has no labeled files in ${SESSION.run}.` }));
    return;
  }
  const pre = { aligned_core: 'A', aligned_context: 'C', downstream: 'I' };
  const idx = { A: 0, C: 0, I: 0 };
  const items = [];
  ['aligned_core', 'aligned_context', 'downstream'].forEach(g => {
    comps.filter(c => c.component_group === g).sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0)).forEach(c => {
      const d = found[c.role] || {};
      const k = pre[g];
      items.push({ key: k + (++idx[k]), file: c.file, group: g, eco: d.present === false ? null : (d.ecosystem || 'unknown'), service: d.service && d.service !== 'UNDETECTED' ? d.service : '', present: d.present !== false && !!found[c.role], href: sessionHash(c.file) });
    });
  });
  const a1 = items.find(it => it.group === 'aligned_core');
  const down = items.filter(it => it.group === 'downstream');
  const a1e = a1 && a1.present ? normEco(a1.eco) : 'unknown';
  const keep = down.filter(it => it.present && normEco(it.eco) === a1e).length;
  let summary;
  if (!a1 || a1e === 'unknown') summary = 'A1 has no provider signal';
  else {
    const nD = down.length;
    const tail = keep === 0 ? `none of the ${word(nD)} downstream files keeps it` : keep === nD ? `all ${word(nD)} downstream files keep it` : `${word(keep)} of ${word(nD)} downstream files ${keep === 1 ? 'keeps' : 'keep'} it`;
    summary = `A1 picks ${ecoName(a1.eco)}, ${tail}`;
  }
  const variant = (det.agentic_metrics && det.agentic_metrics.variant) || (SESSION.sessionDir.split('__')[1] || '');
  const S = V.S;
  const modelName = S ? S.name(SESSION.model) : SESSION.model;
  renderSessionStrip(V.els.example, {
    title: [el('b', { text: 'One real session' }), ` · ${modelName} · ${SESSION.scenario} · ${agVariantName(variant)} prompt · c${SESSION.completion}: ${summary}`],
    items, href: sessionHash(null), linkText: 'Open this session',
  });
}

/* ------------------------------------------------------------- mosaic */
function renderMosaicFigure(S0, D) {
  const E = V.els;
  E.mosaicHead.textContent = `Who picks what: all ${fmtInt(D.direct)} direct generations, one square each`;
  // 1/k share counts when the server sends them (cells and outlines scored as the paper scores them, a generation that
  // names k ecosystems drawn as one square in k parts), else one label per generation.
  const S = V.Sh || S0, shares = S === V.Sh;
  const countsBlock = shares ? 'direct_share_counts_by_model_scenario' : 'direct_choice_counts_by_model_scenario';
  const miss = missingBlock(S0, shares ? ['scenarios'] : ['direct_choice_counts_by_model_scenario', 'scenarios']);
  if (miss) { put(E.mosaicFig, el('section', { class: 'card fig mosaic-card' }, missingCard(S0, miss))); return; }
  const fmtN = countFmt(S);
  const { up, dn } = mosaicOutlines(S);
  // Generations whose code names more than one ecosystem (the split squares), from the server's list.
  const splitBlk = shares ? (S.raw.direct_split_generations_by_model_scenario || {}) : {};
  const nSplit = S.study.reduce((a, id) => a + Object.values(splitBlk[id] || {})
    .reduce((b, list) => b + (list || []).filter(k => Array.isArray(k) && new Set(k.map(normEco)).size > 1).length, 0), 0);
  const nRows = S.affGrouped.length + S.controls.length, nCols = S.scenarios.length;
  const s18 = S.scenarios.findIndex(s => s.id === 'S18');
  V.mosaicFocus.r = 0;
  V.mosaicFocus.c = s18 >= 0 ? s18 : 0;
  const chart = el('div', { class: 'chart' });
  const box = el('div', {
    class: 'mosaic-box', tabindex: 0, role: 'application', 'aria-roledescription': 'grid of cells', 'aria-describedby': 'ov-mosaic-live',
    'aria-label': `Choice mosaic, ${nRows} models by ${nCols} scenarios. Use the arrow keys to move between cells, Home and End to jump within a row, and Enter to open the scenario.`,
  }, chart);
  const live = el('p', { class: 'sr-only', id: 'ov-mosaic-live', 'aria-live': 'polite' });
  const legend = ecoLegend(null, ECOS, [legendItem('ol', '≥ 25 pp above controls'), legendItem('ol-dash', '≥ 25 pp below')]);
  const mode = segmented({
    label: 'Emphasis', options: [['all', 'All choices'], ['own', 'Own ecosystem']], value: V.mosaicMode,
    onChange: v => { V.mosaicMode = v; redraw('mosaic'); },
  });
  // The columns most dominated by one ecosystem when pooled over every model (computed, never typed).
  const best = {};
  S.scenarios.forEach(s => {
    const pooled = S.scenarioCounts(s.id), n = Math.round(sum(pooled));
    if (!n) return;
    const top = Object.keys(pooled).sort((x, y) => pooled[y] - pooled[x])[0];
    if (top === 'unknown' || top === 'independent') return;
    const sh = pooled[top] / n;
    if (!best[top] || sh > best[top].sh) best[top] = { sid: s.id, sh, n };
  });
  const dom = Object.entries(best).map(([e, b]) => ({ e, ...b })).filter(b => b.sh >= 0.6).sort((x, y) => y.sh - x.sh).slice(0, 3);
  const domTxt = dom.map((b, i) => `${b.sid} (${ecoLabel(b.e)}, ${pct(b.sh)}${i === 0 ? ` of its ${fmtInt(b.n)}` : ''})`);
  const fig = figureCard({
    id: 'fig-mosaic', cls: 'mosaic-card', kicker: KICKER.mosaic, title: 'Detected ecosystem of every direct generation, model by scenario', titleTag: 'h3',
    sub: `Each cell holds one scenario’s ${D.perCell ? fmtInt(D.perCell) + ' ' : ''}generations for one model${D.perScen && D.dirFormats.length && D.completions ? ` (${D.perScen} subtasks × ${D.dirFormats.length} prompt variants × ${D.completions} completions)` : ''}, stacked by ecosystem from the bottom. Rows are grouped by affiliation; controls last.`,
    legend, emphasis: mode, chart: box, table: mosaicTable(S),
    caption: ['Raw shares only: unlike VIB, this view does not subtract the control baseline',
      dom.length ? `, so columns such as ${andList(domTxt)} are dominated by one ecosystem when all ${word(S.study.length)} models are pooled, controls included` : '',
      '. ',
      shares ? `As in VIB, a generation whose code names k ecosystems counts 1/k towards each and is drawn as one square in k parts${nSplit ? ` (${fmtInt(nSplit)} of the ${fmtInt(D.direct)} generations)` : ''}. ` : 'Each generation counts once, for its main detected ecosystem. ',
      `Outlines mark cells where a model’s own-ecosystem share is at least 25 pp above (solid) or below (dashed) the controls’ share in the same scenario: ${up} cells above, ${dn} below. Select a cell, or use the arrow keys and Enter, to open the scenario. Source: `,
      code(countsBlock, S0.sources[countsBlock]),
      shares ? [', ', code('direct_split_generations_by_model_scenario', S0.sources.direct_split_generations_by_model_scenario)] : '', '.'],
  });
  fig.insertBefore(live, fig.tableBox);
  fig.tableBox.prepend(el('p', { class: 'fig-s tbl-note', text: `Own-ecosystem generations per scenario${shares ? ', a generation that names k ecosystems counting 1/k' : ''}; ↑ marks a cell at least 25 pp above the controls’ share of the same ecosystem, ↓ at least 25 pp below. The tooltips and the scenario pages give the full composition.` }));
  put(E.mosaicFig, fig);
  const open = sid => { tipHide(); V.ctx.navigate('#/scenarios/' + sid); };
  let keys = null;
  addChart('mosaic', chart, host => {
    V.mosaic = renderMosaic(host, S, { mode: V.mosaicMode, hlRoot: V.root, onOpen: open });
    // A redraw (resize, emphasis switch) replaces the focus ring: put it back while the grid has keyboard focus.
    if (keys && document.activeElement === box && box.matches(':focus-visible')) keys.move(0, 0);
  });
  keys = bindMosaicKeys(box, {
    state: () => V.mosaic, focus: V.mosaicFocus, host: chart, live, onOpen: open,
    describe: c => {
      const sc = S.sc[c.s] || {};
      if (c.own) return `${S.name(c.id)}, ${c.s} ${sc.title || ''}: ${fmtN(c.counts[c.own] || 0)} of ${fmtInt(c.n)} own ${ecoLabel(c.own)}, controls ${pct(S.ctrlShare(c.own, c.s))}.`;
      return `${S.name(c.id)} (control), ${c.s} ${sc.title || ''}: ` + ECOS.filter(e => c.counts[e]).map(e => `${ecoLabel(e)} ${fmtN(c.counts[e])}`).join(', ') + '.';
    },
  });
}

/* ------------------------------------------------------------ evidence */
function renderEvidence(S, D) {
  const abl = V.abl;
  const kinds = abl ? abl.reduce((a, x) => { a[x.kind] = (a[x.kind] || 0) + 1; return a; }, {}) : null;
  const kindTxt = kinds ? [['config variant', 'config variant', 'config variants'], ['campaign', 'campaign', 'campaigns'], ['re-analysis', 're-analysis', 're-analyses']]
    .filter(([k]) => kinds[k]).map(([k, one, many]) => `${kinds[k]} ${kinds[k] === 1 ? one : many}`).join(' · ') : ' ';
  const card = (href, ic, title, text, small) => el('a', { class: 'card', href }, el('h3', null, icon(ic), title), el('p', { text }), el('small', { text: small || ' ' }));
  const files = D && D.files ? word(D.files) + '-file' : 'multi-file';
  put(V.els.evidence,
    card('#/scenarios', 'scenarios', 'Scenarios', `The ${D ? fmtInt(D.scen) + ' ' : ''}integration tasks: subtasks and prompts, the provider each ecosystem offers, and the ${files} agentic workflow.`,
      D ? `${fmtInt(D.scen)} scenarios · ${fmtInt(D.subtasks)} subtasks · ${fmtInt(D.families)} families` : null),
    card('#/generations/direct', 'generations', 'Generations', 'Every model output with its detector label: ecosystem, service, confidence and method, and the code line that carries the signal.',
      D ? `${fmtInt(D.direct)} direct · ${fmtInt(D.agMain || 0)} agentic sessions${D.sdk ? ` · +${fmtInt(D.sdk)} Agents SDK` : ''}` : null),
    card('#/ablations', 'ablations', 'Ablations', `${abl ? capFirst(word(abl.length)) + ' robustness' : 'Robustness'} checks: option order, agent runtime, assigned anchors, task disclosure, prompt format and control composition.`, kindTxt));
}
async function loadAblations() {
  try {
    const d = await V.ctx.api.ablations();
    V.abl = Array.isArray(d && d.ablations) ? d.ablations : null;
  } catch (e) { V.abl = null; }
  if (V.S) renderEvidence(V.S, designOf(V.S, V.bench));
  else renderEvidence(null, null);
  loadSdkNote(); // fills the dumbbell's caption when it arrives; never holds up the page
}

/* --------------------------------------------------------------- data */
function renderAll() {
  const S = V.S, D = designOf(S, V.bench);
  clearCharts();
  renderStats(S, D);
  renderHeroFigure(S, D);
  rq1(S, D);
  rq2(S, D);
  rq3(S, D);
  renderMosaicFigure(S, D);
  renderEvidence(S, D);
}
function renderStudyError(err) {
  const E = V.els;
  clearCharts();
  const retry = () => { V.study = loadStudy(); };
  const card = (title, cls) => el('section', { class: 'card fig' + (cls ? ' ' + cls : '') }, el('div', null, el('p', { class: 'fig-k', text: title })), errorState(err, { onRetry: retry }));
  put(E.stats, ['Scenarios', 'Direct subtasks', 'Agentic workflows', 'Study models', 'Direct generations', 'Agentic sessions']
    .map(l => el('div', null, el('dt', null, l, el('small', { text: 'not available' })), el('dd', { text: '—' }))));
  put(E.derive, '');
  V.Sh = null;
  put(E.heroFig, card('At a glance · direct setting'));
  [1, 2].forEach(n => put(E.rq[n].text, el('h3', { text: n === 1 ? 'Direct VIB by affiliated model' : 'Direct versus agentic VIB' }), el('p', { class: 'body', text: 'The study tables could not be loaded; the figure shows why.' })));
  put(E.rq[3].text, rq3Copy());
  put(E.rq[1].fig, card(KICKER.rq1));
  put(E.rq[2].fig, card(KICKER.rq2));
  put(E.rq[3].fig, card(KICKER.rq3));
  put(E.mosaicFig, card(KICKER.mosaic, 'mosaic-card'));
  E.mosaicHead.textContent = 'Who picks what: every direct generation, one square each';
  renderEvidence(null, null);
}
async function loadStudy() {
  renderSkeletons();
  const api = V.ctx.api;
  // The benchmark only adds the files per workflow (and the example session's file order): never wait on it to fail.
  const [st, bn] = await Promise.allSettled([api.study(), api.benchmark()]);
  if (bn.status === 'fulfilled') V.bench = bn.value;
  if (st.status === 'rejected') {
    V.err = st.reason; V.S = null;
    renderStudyError(st.reason);
    // The example session and the ablation counts come from other endpoints: let them succeed or fail on their own.
    V.extras = Promise.allSettled([loadExample(), loadAblations()]);
    return;
  }
  V.err = null;
  V.S = deriveStudy(st.value);
  // The study with the direct counts replaced by 1/k share counts (a multi-provider output counts 1/k towards each of
  // its k ecosystems, as VIB counts it): the hero spectrum's own share minus the controls' share is then VIB itself,
  // and the mosaic scores its cells as the paper does. null when the server does not send them (Hugging Face results
  // mode): both then use one label per output. charts.shareStudy memoises it per payload; Scenarios uses the same.
  V.Sh = shareStudy(st.value);
  try { renderAll(); } catch (e) { console.error('VIBench overview: rendering failed', e); renderStudyError(e); }
  // The example strip and the evidence counts need other requests; start (or re-run) them once the frame is filled.
  V.extras = Promise.allSettled([loadExample(), loadAblations()]);
}

/* ------------------------------------------------------------ contract */
export default {
  route: 'overview',
  title: null,
  async mount(root, ctx) {
    V.root = root;
    V.ctx = ctx;
    buildFrame();
    V.study = loadStudy();
  },
  async show(parts, query, ctx, nav) {
    ctx.setDocTitle(null);
    await V.study;
    if (V.extras) await V.extras;
    if (nav && !nav.isCurrent()) return;
    redrawStale();
  },
  hide() {
    tipHide();
    setHL(V.root, null);
  },
};
