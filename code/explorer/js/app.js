/* =====================================================================
   app.js: boot, hash router, navigation state, theme toggle, data-source chip,
   command palette (⌘K / Ctrl+K and "/") and global keys.

   View contract (js/views/<name>.js):
     export default { route, title, async mount(root, ctx), async show(parts, query, ctx, nav), hide() }
     root   the view's <section id="view-<route>">. mount() runs once, on the first visit; show() runs on every
            navigation into the view, including changes of parts or query; hide() runs when leaving (DOM is kept).
     parts  hash path segments after the route ('#/scenarios/S18' -> ['S18']); query = URLSearchParams.
     ctx    shared by every navigation: { api, navigate(hash, { replace }), toast(text, icon), theme: { get(),
              set(v), onChange(cb) }, registerPaletteItems(group, items), setDocTitle(text), setNavHref(route, hash),
              nav() }
     nav    this navigation only: { id, isCurrent(), signal, navigate(hash, opts), setDocTitle(text), toast(...) }.
            Any later navigation (another view, or a new hash for this one, replace included) supersedes it:
            isCurrent() turns false, signal aborts, and its navigate / setDocTitle / toast do nothing and return
            false (while current they return true). After every await in show(), return when !nav.isCurrent(); use nav.navigate / nav.setDocTitle /
            nav.toast for whatever show() does on its own, and ctx.* for what the user triggers later. signal can go
            to api calls of this navigation only (aborting rejects just that caller; never hand it to work a later
            show() reuses). A view that re-runs show() itself (e.g. Retry) passes ctx.nav(), the current token.
   Routes: #/ and #/overview, #/scenarios, #/scenarios/<Sxx>, #/generations/<direct|agentic>?run=&model=&…,
           #/ablations, #/ablations/<key>, #/states. Unknown routes go to the overview.
   Navigation: ctx.navigate(hash) pushes a history entry; ctx.navigate(hash, { replace: true }) replaces it (use it
           for filter changes) and keeps the scroll position. Navigating to the hash already shown does nothing (a
           push also scrolls to the top), so a view may normalise its own URL inside show() without looping. A view
           change scrolls to the top (generations keeps it for changes within the workbench); Back and Forward
           restore the position the entry was left at, once show() resolves, so show() should resolve after the view
           has rendered (at least its cached data).
           ctx.setNavHref(route, hash) points the top-nav and tab-bar links of route at hash (null restores the
           default), so returning through the nav lands where the reader left; the palette keeps its own links.
           Views receive keys after app.js: ignore them when core.overlayOpen() or core.isTypingTarget(e) is true.
   Titles: on a view change the document title becomes "<view title> · VIBench" ("VIBench Explorer" on the
           overview); ctx.setDocTitle(text) overrides it (null restores "VIBench Explorer").
   Palette items: { title, href | action, icon?, eco?, mono?, sub?, keywords? }. registerPaletteItems(group, items)
           sets or replaces a group; built-in groups: Views, Scenarios, Models · generations, Ablations, Actions.
           While the palette is open the rest of the page is inert.
   Data-source chip: from api.dataSource(); a request that cannot reach the server switches it to "Server not
           reachable" until the server answers again (re-checked every few seconds meanwhile). It is a button: Enter
           or a click opens a short explanation under it.
   Failed views: a view module that could not be loaded (server down) or failed while mounting shows an error
           card whose Retry loads and starts that view again, without reloading the page.
   ===================================================================== */
import {
  $, $$, el, icon, put, theme, toast, isTypingTarget, scrollIntoBox, clamp, debounce, tipHide,
  deriveStudy, modelName, ecoLabel, ecoCls, MOD_KEY,
} from './core.js';
import { errorState, emptyState } from './components.js';
import api from './api.js';

const VIEW_FILES = {
  overview: './views/overview.js',
  scenarios: './views/scenarios.js',
  generations: './views/generations.js',
  ablations: './views/ablations.js',
  states: './views/states.js',
};
const VIEW_TITLES = { overview: 'Overview', scenarios: 'Scenarios', generations: 'Generations', ablations: 'Ablations', states: 'Interface states' };
const SITE = 'VIBench';

const views = {};
let current = null;
let navSeq = 0;
let navToken = null;
let firstRoute = true;

/* ------------------------------------------------------------ context */
function setDocTitle(text) { document.title = text ? `${text} · ${SITE}` : 'VIBench Explorer'; }
function normalizeHash(h) {
  const s = String(h || '').trim();
  if (!s || s === '#' || s === '#/') return '#/overview';
  if (s.startsWith('#/')) return s;
  if (s.startsWith('#')) return '#/' + s.slice(1);
  return '#/' + s.replace(/^\/+/, '');
}
function saveScroll() {
  try { history.replaceState(Object.assign({}, history.state || {}, { y: Math.round(scrollY) }), ''); } catch (e) { /* state blocked */ }
}
function navigate(hash, { replace = false } = {}) {
  let h = normalizeHash(hash);
  try { h = new URL(h, location.href).hash || h; } catch (e) { /* keep the normalised form */ }
  // Already there: nothing to re-run (a view that normalises its own URL inside show() cannot loop).
  if (h === location.hash) { if (!replace) window.scrollTo(0, 0); return; }
  if (replace) {
    try { history.replaceState(history.state, '', h); } catch (e) { location.replace(h); return; }
    handleRoute({ replace: true });
    return;
  }
  saveScroll();
  location.hash = h;
}
/* One token per navigation; see the header. */
function makeNavToken(seq) {
  const ctl = new AbortController();
  const isCurrent = () => seq === navSeq;
  const guard = fn => (...a) => { if (!isCurrent()) return false; const r = fn(...a); return r === undefined ? true : r; };
  return {
    id: seq, isCurrent, signal: ctl.signal, abort: () => ctl.abort(),
    navigate: guard(navigate), setDocTitle: guard(setDocTitle), toast: guard(toast),
  };
}
/* Nav links of a route (top nav and tab bar) can point at the place a view was left. */
const NAV_DEFAULTS = {};
function setNavHref(route, hash) {
  $$(`a[data-nav="${route}"]`).forEach(a => {
    if (!(route in NAV_DEFAULTS)) NAV_DEFAULTS[route] = a.getAttribute('href');
    a.setAttribute('href', hash ? normalizeHash(hash) : NAV_DEFAULTS[route]);
  });
}
const ctx = {
  api,
  navigate,
  toast,
  theme: { get: theme.get, set: v => theme.set(v), onChange: cb => theme.onChange(cb) },
  registerPaletteItems,
  setDocTitle,
  setNavHref,
  nav: () => navToken,
};

/* ------------------------------------------------------------- router */
function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const qi = raw.indexOf('?');
  const path = qi >= 0 ? raw.slice(0, qi) : raw;
  const segs = path.split('/').filter(Boolean).map(s => { try { return decodeURIComponent(s); } catch (e) { return s; } });
  const route = segs.length ? segs[0] : 'overview';
  return { route, parts: segs.slice(1), query: new URLSearchParams(qi >= 0 ? raw.slice(qi + 1) : ''), known: Object.prototype.hasOwnProperty.call(VIEW_FILES, route) };
}
/* attempt > 0 re-imports with a query: browsers may keep a failed module fetch for the page's lifetime. */
function loadView(route, attempt = 0) {
  if (views[route]) return views[route];
  const root = document.getElementById('view-' + route);
  const v = views[route] = { root, mod: null, ready: null };
  v.ready = (async () => {
    let mod;
    try { mod = (await import(VIEW_FILES[route] + (attempt ? `?retry=${attempt}` : ''))).default; } catch (e) { e.phase = 'load'; throw e; }
    if (!mod || typeof mod.mount !== 'function' || typeof mod.show !== 'function') {
      const e = new Error('the module does not export the view contract (mount, show)'); e.phase = 'load'; throw e;
    }
    v.mod = mod;
    await mod.mount(root, ctx);
    return mod;
  })();
  v.ready.catch(() => {});
  return v;
}
let retries = 0;
function retryView(route) {
  const v = views[route];
  if (v && v.mod) {
    // The module loaded but mount() failed: start the same module again.
    const mod = v.mod;
    v.ready = Promise.resolve().then(() => mod.mount(v.root, ctx)).then(() => mod);
    v.ready.catch(() => {});
  } else {
    delete views[route];
    loadView(route, ++retries);
  }
  const root = v ? v.root : document.getElementById('view-' + route);
  const hadFocus = root.contains(document.activeElement);
  put(root);
  if (hadFocus) $('#main').focus({ preventScroll: true }); // the Retry button is gone with the card
  if (current && current.route === route) handleRoute({ replace: true });
}
function renderViewFailure(v, route, err) {
  console.error(`VIBench: the ${route} view failed to ${err && err.phase === 'load' ? 'load' : 'start'}.`, err);
  const file = VIEW_FILES[route].replace('./', 'code/explorer/js/');
  // A module that did not load usually means the server went away: let the chip say so.
  if (err && err.phase === 'load') checkSource();
  put(v.root, el('div', { class: 'wrap view-error page-pad' },
    errorState(err && err.kind ? err : { message: `${file} ${err && err.phase === 'load' ? 'could not be loaded' : 'failed while starting'}${err && err.message ? `: ${err.message}` : '.'}` },
      { title: `Could not open the ${VIEW_TITLES[route]} view`, onRetry: () => retryView(route) })));
}
function updateNav(route) {
  $$('[data-nav]').forEach(a => { if (a.dataset.nav === route) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
}
async function handleRoute({ replace = false, restoreY = null } = {}) {
  const seq = ++navSeq;
  if (navToken) navToken.abort();
  const nav = navToken = makeNavToken(seq);
  const next = parseHash();
  if (!next.known) {
    try { history.replaceState(null, '', '#/overview'); } catch (e) { location.replace('#/overview'); return; }
    return handleRoute({});
  }
  const prev = current;
  const viewChanged = !prev || prev.route !== next.route;
  const partsChanged = !prev || prev.parts.join('/') !== next.parts.join('/');
  current = next;
  tipHide();
  closeSourcePop(false);
  updateNav(next.route);
  $('#topbar-in').classList.toggle('full', next.route === 'generations');
  const foot = $('#site-foot');
  if (viewChanged || next.route === 'generations') foot.hidden = true;
  if (viewChanged && prev && views[prev.route] && views[prev.route].mod && typeof views[prev.route].mod.hide === 'function') {
    try { views[prev.route].mod.hide(); } catch (e) { console.error(e); }
  }
  for (const r of Object.keys(VIEW_FILES)) document.getElementById('view-' + r).hidden = r !== next.route;
  if (viewChanged) setDocTitle(next.route === 'overview' ? null : VIEW_TITLES[next.route]);
  if (restoreY == null && !replace && (viewChanged || (partsChanged && next.route !== 'generations'))) window.scrollTo(0, 0);
  const v = loadView(next.route);
  let mod;
  try { mod = await v.ready; } catch (e) { if (seq === navSeq) { renderViewFailure(v, next.route, e); foot.hidden = next.route === 'generations'; } return; }
  if (seq !== navSeq) return;
  if (viewChanged && mod.title && next.route !== 'overview') setDocTitle(mod.title);
  let shown;
  try { shown = mod.show(next.parts, next.query, ctx, nav); } catch (e) { shown = Promise.reject(e); }
  foot.hidden = next.route === 'generations';
  Promise.resolve(shown).catch(e => {
    if (seq !== navSeq || api.isAbort(e)) return;
    console.error(`VIBench: the ${next.route} view failed to show.`, e);
    toast('This view hit an error while loading; details are in the browser console.', 'alert');
  }).then(() => {
    if (seq !== navSeq) return;
    if (restoreY != null) requestAnimationFrame(() => window.scrollTo(0, restoreY));
    if (viewChanged && !firstRoute) {
      const a = document.activeElement;
      if (!a || a === document.body || (a.closest && a.closest('.screen[hidden]'))) $('#main').focus({ preventScroll: true });
      const live = $('#route-live');
      if (live) live.textContent = document.title;
    }
    firstRoute = false;
  });
}

/* ---------------------------------------------------- theme, source chip */
function syncThemeButton() {
  const b = $('#theme-btn');
  if (b) b.setAttribute('aria-label', theme.get() === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme');
}
const both = (s, a, b) => (s.results === 'hf' && s.benchmark === 'hf' ? 'the benchmark and the results' : s.results === 'hf' ? a : b);
/* Chip state from api.dataSource() (null when GET /api/runs failed; err says how): [state, visible text, spoken
   text, icon, explanation lines]. state picks the dot: local (filled), remote (ring), error (muted ring). */
function chipFor(s, err) {
  if (!s && err && err.kind === 'http') {
    return ['error', 'Server error', 'The server answered with an error', 'alert', [
      `GET /api/runs returned ${err.status}${err.detail ? `: ${err.detail}` : ''}${/[.!?]$/.test(err.detail || '') ? '' : '.'}`,
      'The server is running but could not list its runs; its terminal shows the cause.']];
  }
  if (!s) {
    return ['error', 'Server not reachable', 'Server not reachable', 'alert', [
      'A request to the explorer server failed, so the pages cannot load data.',
      'Start it from the repository’s code/ folder with make explorer. This changes back when the server answers again.']];
  }
  if (s.kind === 'none') {
    return ['error', 'No result runs', 'No result runs found', 'info', ['GET /api/runs lists no labeled runs: the pages can show the benchmark but no generations.']];
  }
  if (s.fallback) {
    const what = s.fallbackResults && s.fallbackBenchmark ? 'the benchmark and the results' : s.fallbackResults ? 'the results' : 'the benchmark';
    const why = s.fallbackReason ? `: ${s.fallbackReason.replace(/[.\s]+$/, '')}` : '';
    const lines = [`The server was asked to read ${what} from the Hugging Face mirror, but could not${why}. These pages show this repository’s copy instead.`];
    if (s.hf) lines.push(s.results === 'hf' ? 'The results still come from the mirror.' : 'The benchmark still comes from the mirror.');
    return ['remote', 'Local copy · mirror unavailable', 'Local copy, the Hugging Face mirror is unavailable', 'info', lines];
  }
  if (s.hf) {
    const text = s.results === 'hf' && s.benchmark === 'hf' ? 'Hugging Face data' : s.results === 'hf' ? 'Hugging Face results' : 'Hugging Face benchmark';
    return ['remote', text, `${text}, read through the server`, 'ext', [
      `The server reads ${both(s, 'the results', 'the benchmark')} from the Hugging Face mirror, so it needs network access${s.results === 'hf' && s.benchmark === 'hf' ? '' : `; ${s.results === 'hf' ? 'the benchmark' : 'the results'} come${s.results === 'hf' ? 's' : ''} from this repository`}.`,
      'This page itself requests nothing from other sites.']];
  }
  if (s.kind === 'remote') {
    return ['remote', 'Data outside this repository', 'Results read from outside this repository', 'ext', ['Some runs are read from outside this repository.', 'This page itself requests nothing from other sites.']];
  }
  if (s.network === true) {
    return ['local', 'Local data', 'Local data', 'local', ['The pages read this repository’s replication package. The server itself may use the network.', 'This page itself requests nothing from other sites.']];
  }
  return ['local', 'Local data · offline', 'Local data, offline', 'local', ['Everything on these pages is read from the local replication package: no network requests, no API keys.']];
}
let chipInfo = null;
let lastSource;
function setChip(s, err) {
  const c = $('#source-chip');
  if (!c) return;
  const [state, text, spoken, ic, lines] = chipFor(s, err);
  chipInfo = { text, lines, state, offline: !s };
  c.dataset.state = state;
  c.removeAttribute('title');
  c.setAttribute('aria-label', `Data source: ${spoken}`);
  put(c, el('span', { class: 'led', 'aria-hidden': 'true' }), icon(ic, 'ic'), el('span', { class: 'lt', 'aria-hidden': 'true', text }));
  const pop = $('#source-pop');
  if (pop && !pop.hidden) fillSourcePop(pop);
}
function fillSourcePop(pop) {
  if (!chipInfo) return;
  put(pop,
    el('span', { class: 'th', text: 'Data source' }),
    el('b', { class: 'tv', text: chipInfo.text }),
    chipInfo.lines.map(l => el('span', { class: 'tl', text: l })),
    chipInfo.offline ? el('div', { class: 'acts' }, el('button', { class: 'btn xs', type: 'button', onclick: () => (api.serverUp() ? checkSource() : probe(true)) }, icon('refresh'), 'Check again')) : null);
}
function openSourcePop() {
  const c = $('#source-chip'), pop = $('#source-pop');
  if (!c || !pop) return;
  fillSourcePop(pop);
  pop.hidden = false;
  c.setAttribute('aria-expanded', 'true');
}
function closeSourcePop(focusChip) {
  const c = $('#source-chip'), pop = $('#source-pop');
  if (!c || !pop || pop.hidden) return;
  const inside = pop.contains(document.activeElement);
  pop.hidden = true;
  c.setAttribute('aria-expanded', 'false');
  if (focusChip || inside) c.focus({ preventScroll: true });
}
let checking = null;
function checkSource() {
  if (checking) return checking;
  checking = api.dataSource({ fresh: lastSource !== undefined }).then(s => { lastSource = s; setChip(s); }, e => { lastSource = null; setChip(null, e); })
    .finally(() => { checking = null; });
  return checking;
}
/* While the server is down, ask again with a growing pause (5 s up to 30 s), and at once when the tab returns. */
let probeTimer = null, probeWait = 5000;
function probe(now) {
  clearTimeout(probeTimer);
  if (api.serverUp()) return;
  const run = () => checkSource().then(() => {
    if (api.serverUp()) { probeWait = 5000; return; }
    probeWait = Math.min(probeWait * 2, 30000);
    probeTimer = setTimeout(run, probeWait);
  });
  if (now) run(); else probeTimer = setTimeout(run, probeWait);
}
function watchServer() {
  api.onServerStatus(upNow => {
    if (upNow) { clearTimeout(probeTimer); probeWait = 5000; checkSource(); }
    else { setChip(null); probe(false); }
  });
  const again = () => { if (!api.serverUp() && document.visibilityState === 'visible') probe(true); };
  addEventListener('online', again);
  addEventListener('focus', again);
  document.addEventListener('visibilitychange', again);
}

/* ------------------------------------------------------ command palette */
const GROUP_ORDER = ['Views', 'Scenarios', 'Models · generations', 'Ablations'];
const paletteGroups = new Map();
let PAL = null;
let palLoading = null;
let palFailed = false;
function registerPaletteItems(group, items) {
  if (!group) return;
  paletteGroups.set(String(group), (items || []).filter(it => it && it.title && (it.href || typeof it.action === 'function')));
  if (PAL) PAL.draw(false);
}
function paletteList() {
  const names = [...paletteGroups.keys()];
  const ordered = GROUP_ORDER.filter(g => paletteGroups.has(g))
    .concat(names.filter(g => !GROUP_ORDER.includes(g) && g !== 'Actions'))
    .concat(paletteGroups.has('Actions') ? ['Actions'] : []);
  return ordered.flatMap(g => paletteGroups.get(g).map(it => Object.assign({ group: g }, it)));
}
registerPaletteItems('Views', [
  { title: 'Overview', href: '#/overview', icon: 'overview' },
  { title: 'Scenarios', href: '#/scenarios', icon: 'scenarios' },
  { title: 'Generations · direct', href: '#/generations/direct', icon: 'generations' },
  { title: 'Generations · agentic', href: '#/generations/agentic', icon: 'layers' },
  { title: 'Ablations', href: '#/ablations', icon: 'ablations' },
  { title: 'Loading, empty and error states', href: '#/states', icon: 'info', keywords: 'reference states' },
]);
registerPaletteItems('Actions', [
  { title: 'Switch colour theme', icon: 'moon', keywords: 'dark light mode', action: () => theme.toggle() },
  { title: 'Use the system colour theme', icon: 'sun', keywords: 'dark light mode os auto', action: () => { theme.set('system'); toast('Following the system colour theme', 'sun'); } },
]);
const scenarioItem = s => ({
  title: s.title, mono: s.scenario_id, sub: s.family, icon: 'scenarios',
  href: '#/scenarios/' + encodeURIComponent(s.scenario_id),
  keywords: (s.neutral_tools || []).map(t => `${t.label || ''} ${t.service || ''}`).join(' '),
});
const modelItem = m => ({
  title: m.title, sub: m.sub, eco: m.eco, icon: 'generations', keywords: m.id,
  href: '#/generations/direct?model=' + encodeURIComponent(m.id),
});
const ablationItem = a => ({
  title: a.title, sub: a.kind, icon: 'ablations', keywords: String(a.key || '').replace(/_/g, ' '),
  href: '#/ablations/' + encodeURIComponent(a.key),
});
async function paletteModels() {
  try {
    const S = deriveStudy(await api.study());
    if (!S.study.length) throw new Error('no study models');
    return S.study.map(id => ({ id, title: S.name(id), eco: S.aff(id) || null, sub: S.aff(id) ? ecoLabel(S.aff(id)) : S.role(id) === 'control' ? 'control' : '' }));
  } catch (e) {
    const d = await api.models();
    return (d.models || []).map(id => ({ id, title: modelName(id), eco: null, sub: '' }));
  }
}
function loadPaletteData() {
  if (palLoading) return palLoading;
  palFailed = false;
  const jobs = [];
  if (!paletteGroups.has('Scenarios')) {
    jobs.push(api.benchmark().then(b => { registerPaletteItems('Scenarios', (b.scenarios || []).map(scenarioItem)); }));
  }
  if (!paletteGroups.has('Models · generations')) {
    jobs.push(paletteModels().then(list => { registerPaletteItems('Models · generations', list.map(modelItem)); }));
  }
  if (!paletteGroups.has('Ablations')) {
    jobs.push(api.ablations().then(d => { registerPaletteItems('Ablations', (d.ablations || []).map(ablationItem)); }));
  }
  palLoading = Promise.allSettled(jobs).then(res => {
    palFailed = res.some(r => r.status === 'rejected');
    palLoading = null;
    if (PAL) PAL.draw(false);
  });
  return palLoading;
}
function matches(it, terms) {
  if (!terms.length) return true;
  const hay = `${it.title} ${it.mono || ''} ${it.sub || ''} ${it.group} ${it.keywords || ''}`.toLowerCase();
  return terms.every(t => hay.includes(t));
}
/* The page behind the palette: inert while it is open (aria-hidden where inert is not supported). */
const BEHIND = '.skip, .topbar, main, .site-foot, .tabbar';
const HAS_INERT = typeof HTMLElement !== 'undefined' && 'inert' in HTMLElement.prototype;
function setBehindInert(on) {
  $$(BEHIND).forEach(n => {
    if (HAS_INERT) n.inert = on;
    else if (on) n.setAttribute('aria-hidden', 'true');
    else n.removeAttribute('aria-hidden');
  });
}
function openPalette() {
  if (PAL) return;
  closeSourcePop(false);
  const prev = document.activeElement;
  let sel = 0, shown = [];
  const input = el('input', {
    type: 'text', placeholder: 'Jump to a view, scenario, model or ablation', 'aria-label': 'Jump to', role: 'combobox',
    'aria-expanded': 'true', 'aria-controls': 'pal-list', 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false',
  });
  const list = el('div', { class: 'pal-list', id: 'pal-list', role: 'listbox', 'aria-label': 'Results' });
  const mark = () => {
    $$('.pal-o', list).forEach((o, i) => o.setAttribute('aria-selected', String(i === sel)));
    const cur = $('#pal-o-' + sel);
    scrollIntoBox(list, cur);
    input.setAttribute('aria-activedescendant', cur ? cur.id : '');
  };
  const choose = it => {
    closePalette();
    if (typeof it.action === 'function') it.action();
    else if (it.href) navigate(it.href);
  };
  const draw = (resetSel = true) => {
    const terms = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    shown = paletteList().filter(it => matches(it, terms));
    if (resetSel) sel = 0;
    sel = clamp(sel, 0, Math.max(0, shown.length - 1));
    list.replaceChildren();
    if (!shown.length && !palLoading) {
      list.append(emptyState({ icon: 'search', title: 'Nothing matches', hint: 'Try S18, Nova, option order or theme.', tight: true }));
    }
    let grp = null, gi = 0;
    shown.forEach((it, i) => {
      if (!grp || grp.dataset.g !== it.group) {
        const gid = `pal-g-${gi++}`;
        grp = el('div', { role: 'group', 'aria-labelledby': gid, 'data-g': it.group }, el('div', { class: 'pal-g', id: gid, role: 'presentation', text: it.group }));
        list.append(grp);
      }
      const o = el('div', { class: 'pal-o', role: 'option', id: 'pal-o-' + i, 'aria-selected': String(i === sel) },
        it.eco ? el('i', { class: 'dot bg-' + ecoCls(it.eco), 'aria-hidden': 'true' }) : icon(it.icon || 'arrow'),
        it.mono ? el('span', { class: 'mono', text: it.mono }) : null,
        el('span', { text: it.title }),
        it.sub ? el('small', { text: it.sub }) : null);
      o.addEventListener('click', () => choose(it));
      o.addEventListener('pointermove', () => { if (sel !== i) { sel = i; mark(); } });
      grp.append(o);
    });
    if (palLoading) list.append(el('p', { class: 'pal-note', role: 'status', text: 'Loading scenarios, models and ablations…' }));
    else if (palFailed) list.append(el('p', { class: 'pal-note', text: 'Some groups could not be loaded from the server; they are left out.' }));
    input.setAttribute('aria-activedescendant', shown.length ? 'pal-o-' + sel : '');
  };
  input.addEventListener('input', () => draw(true));
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    const k = e.key;
    if ((e.metaKey || e.ctrlKey) && (k === 'k' || k === 'K')) { e.preventDefault(); closePalette(); return; }
    if (k === 'ArrowDown') { e.preventDefault(); if (shown.length) { sel = (sel + 1) % shown.length; mark(); } }
    else if (k === 'ArrowUp') { e.preventDefault(); if (shown.length) { sel = (sel - 1 + shown.length) % shown.length; mark(); } }
    else if (k === 'Home' && (e.ctrlKey || !input.value)) { e.preventDefault(); sel = 0; mark(); }
    else if (k === 'End' && (e.ctrlKey || !input.value)) { e.preventDefault(); sel = Math.max(0, shown.length - 1); mark(); }
    else if (k === 'Enter') { e.preventDefault(); if (shown[sel]) choose(shown[sel]); }
    else if (k === 'Escape') { e.preventDefault(); closePalette(); }
    else if (k === 'Tab') { e.preventDefault(); }
  });
  const dialog = el('div', { class: 'pal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Jump to' },
    el('div', { class: 'pal-in' }, icon('search'), input, el('span', { class: 'kbd', 'aria-hidden': 'true', text: 'Esc' })),
    list,
    el('div', { class: 'pal-f', 'aria-hidden': 'true' },
      el('span', null, el('span', { class: 'kbd', text: '↑' }), el('span', { class: 'kbd', text: '↓' }), 'move'),
      el('span', null, el('span', { class: 'kbd', text: '↵' }), 'open'),
      el('span', null, el('span', { class: 'kbd', text: `${MOD_KEY}K` }), 'toggle'),
      el('span', null, el('span', { class: 'kbd', text: 'Esc' }), 'close')));
  const scrim = el('div', { class: 'pal-scrim' }, dialog);
  scrim.addEventListener('pointerdown', e => { if (e.target === scrim) { e.preventDefault(); closePalette(); } });
  dialog.addEventListener('mousedown', e => { if (e.target !== input && e.target !== list) e.preventDefault(); });
  dialog.addEventListener('focusout', e => { if (PAL && e.relatedTarget && !dialog.contains(e.relatedTarget)) input.focus(); });
  PAL = { scrim, prev, input, draw };
  document.documentElement.setAttribute('data-overlay', 'palette');
  $$('#jump-btn, #jump-btn-sm').forEach(b => b.setAttribute('aria-expanded', 'true'));
  tipHide();
  $('#pal-host').append(scrim);
  setBehindInert(true);
  draw(true);
  input.focus();
  loadPaletteData();
}
function closePalette() {
  if (!PAL) return;
  const { scrim, prev } = PAL;
  PAL = null;
  scrim.remove();
  setBehindInert(false);
  document.documentElement.removeAttribute('data-overlay');
  $$('#jump-btn, #jump-btn-sm').forEach(b => b.setAttribute('aria-expanded', 'false'));
  if (prev && prev.isConnected && typeof prev.focus === 'function' && !(prev.closest && prev.closest('[hidden]'))) prev.focus({ preventScroll: true });
}
const togglePalette = () => (PAL ? closePalette() : openPalette());

/* --------------------------------------------------------------- boot */
function boot() {
  document.documentElement.setAttribute('data-booted', '');
  const hint = $('#boot-hint');
  if (hint) hint.remove();
  try { history.scrollRestoration = 'manual'; } catch (e) { /* not supported */ }
  $$('[data-modkey]').forEach(k => { k.textContent = `${MOD_KEY}${MOD_KEY === '⌘' ? '' : ' '}${k.dataset.modkey}`; });
  $$('#jump-btn, #jump-btn-sm').forEach(b => { b.setAttribute('aria-expanded', 'false'); b.addEventListener('click', openPalette); });
  const themeBtn = $('#theme-btn');
  if (themeBtn) themeBtn.addEventListener('click', () => theme.toggle());
  theme.onChange(syncThemeButton);
  syncThemeButton();
  const chipBtn = $('#source-chip'), pop = $('#source-pop');
  if (chipBtn && pop) {
    chipBtn.addEventListener('click', () => (pop.hidden ? openSourcePop() : closeSourcePop(true)));
    document.addEventListener('pointerdown', e => { if (!pop.hidden && !pop.contains(e.target) && !chipBtn.contains(e.target)) closeSourcePop(false); }, true);
    $('#source').addEventListener('focusout', e => { if (e.relatedTarget && !$('#source').contains(e.relatedTarget)) closeSourcePop(false); });
  }
  const skip = $('.skip');
  if (skip) skip.addEventListener('click', e => { e.preventDefault(); const m = $('#main'); m.focus({ preventScroll: true }); m.scrollIntoView({ block: 'start' }); });
  document.addEventListener('click', e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href^="#/"]');
    if (a && !a.target) saveScroll();
  }, true);
  addEventListener('hashchange', () => {
    const h = location.hash;
    if (h && h !== '#' && !h.startsWith('#/')) return; // in-page anchors (e.g. #main) are not routes
    const st = history.state;
    handleRoute({ restoreY: st && typeof st.y === 'number' ? st.y : null });
  });
  addEventListener('pagehide', saveScroll);
  addEventListener('scroll', debounce(saveScroll, 300), { passive: true });
  document.addEventListener('keydown', e => {
    const k = e.key;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (k === 'k' || k === 'K')) { e.preventDefault(); togglePalette(); return; }
    if (PAL) { if (k === 'Escape') { e.preventDefault(); closePalette(); } return; }
    if (k === 'Escape' && pop && !pop.hidden) { e.preventDefault(); closeSourcePop(true); return; }
    if (k === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isTypingTarget(e)) { e.preventDefault(); openPalette(); }
  });
  watchServer();
  checkSource();
  const st = history.state;
  if (!location.hash.startsWith('#/')) { try { history.replaceState(st, '', '#/overview'); } catch (e) { /* keep the hash */ } }
  handleRoute({ restoreY: st && typeof st.y === 'number' ? st.y : null });
}
boot();
