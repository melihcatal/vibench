/* =====================================================================
   charts.js: hand-drawn SVG charts (no chart library). Width is measured from the host;
   callers redraw on resize (core.onResize), never on a theme change (colours are tokens).
   Every chart keeps its visual layer aria-hidden and puts one focusable hit area
   (role="img", aria-label with the values, tooltip on hover and focus, linked highlighting)
   on each row or point; each Overview chart has a table twin built by the *Table function.
   VIB is stored as fractions and printed in pp with one decimal and a true minus sign.

   Exports (one line each)
   -- Primitives (reusable by any view) -----------------------------------
   tickFmt(t)                       Fraction tick to pp text: '+10', '−20', '0'.
   fitDomain(d0, d1, values, step)  [lo, hi] that keeps [d0, d1] and grows (in steps) to cover values.
   ticksOf(d0, d1, step)            Multiples of step inside [d0, d1].
   axisX(svg, x, y0, y1, ticks, fmt, opts?)  Vertical gridlines from y0 to y1 and tick labels under y1
                                    (opts.zeroGrid: also draw a gridline at 0; default off, the zero line goes there).
   zeroLine(svg, X, y0, y1)         1.5 px --ink-2 zero line.
   whisker(g, x0, x1, cy, cls, thin?, cap?)   Horizontal CI: 2 px in the ecosystem ink with 9 px caps (thin: 1.5 px, no
                                    caps; cap: half-length of the caps, 0 for none).
   vWhisker(g, cx, y0, y1, cls)     Vertical capped CI.
   point(g, cx, cy, cls, hollow?, r?)   Filled ink point with a 2 px surface ring, or hollow (surface fill, ink stroke).
   valCls(v)                        'val' or 'val ns' (grey text when the CI includes 0).
   modelLabel(g, S, id, x, y, opts?)    Two-line SVG label: name (13.5/600) over ink dot + ecosystem ("· local"), or "control".
   inlineLabel(g, S, id, x, y, opts?)   One-line narrow label: name + dot + ecosystem; returns the x after it.
   hitArea(parent, attrs, label, opts?) Transparent focusable rect/circle: { tip(), hl: modelId, hlRoot, key, tag }.
   uid(prefix)                      Unique id for <defs> (markers) so several charts can coexist in one document.
   -- The 1/k view of the direct choices (Overview mosaic, Scenarios) --------
   shareStudy(raw)                  core.deriveStudy() of /api/study with the direct counts replaced by the 1/k share
                                    counts (a generation that names k ecosystems counts 1/k towards each, as the paper
                                    scores it); null when the server sends none (Hugging Face results mode). Memoised.
   isShareView(S)                   true for a study shareStudy() returned.
   splitsOf(S, id, sid)             The generations of one cell that name several ecosystems (raw keys), share views only.
   countFmt(S)                      Formatter for counts of S: one decimal in a share view ("40.0"), else whole numbers.
   unitSquares(counts, splits, order)   One cell's generations as unit squares in drawing order, [[eco, part], ...] each.
   squareParts(paths, x, y, s, parts)   Adds one such square's parts, side by side, to path data per ecosystem.
   -- Overview charts (data = core.deriveStudy() result `S`) ----------------
   The kickers follow the paper's figure numbers (the forest is its Figure 2); the spectrum and the mosaic are explorer
   views with no paper figure.
   renderSpectrum(host, S, opts)    Hero choice spectrum. opts: { mode: 'emph' | 'all', hlRoot }. Returns true when drawn.
   spectrumGapMax(S)                Largest |drawn gap − VIB| over affiliated models, in pp (number) or null.
   spectrumTable(S)                 Table twin (Model, Ecosystem, Own share, Controls, Gap, VIB, 95% CI, Excl. 0).
   renderForest(host, S, opts)      Figure 2 · RQ1: direct VIB with 95% CIs. opts: { hlRoot }.
   forestTable(S)
   renderDumbbell(host, S, opts)    Figure 3 · RQ2: direct -> agentic VIB with both CIs. opts: { hlRoot }.
   dumbbellTable(S)
   renderCascade(host, S, opts)     Figure 4 · RQ3: onset vs persistence scatter + ranked list. opts: { ci (bool), hlRoot }.
   cascadeTable(S, opts)            opts: { ci }.
   renderMosaic(host, S, opts)      Explorer view: 60 unit squares per model x scenario (a generation that names k
                                    ecosystems as one square in k parts, from a share view). opts: { mode: 'all' | 'own',
                                    hlRoot, onOpen(scenarioId), focus: { r, c } }. Returns the grid state for the keyboard.
   mosaicDelta(S, id, sid)          Own share minus the controls' share of the same ecosystem in one scenario.
   mosaicOutlines(S)                { up, dn }: cells at least 25 pp above / below the controls.
   mosaicTable(S)                   Own-ecosystem picks per scenario (affiliated rows), with above/below marks.
   bindMosaicKeys(box, ctl)         One tab stop grid: arrows, Home/End, Enter. ctl: { state() -> grid, focus {r, c},
                                    host, live (aria-live node), onOpen(sid), describe(cell) -> text }.
   renderSessionStrip(host, data, opts)   Example agentic session: ten squares A1–A4 › C1–C2 › I1–I4 as links.
   -- Caption data -----------------------------------------------------------
   shortControls(api, run, models, controls)   Controls with fewer sessions than the other models of one agentic run:
                                    resolves [{ id, n, planned, scenarios }] from GET /api/results.
   ===================================================================== */
import {
  el, sv, put, icon, $$, clamp, scale, MINUS, ECOS, ecoCls, ecoLabel, ecoName, normEco, share, sum, fixed, dec, range,
  pp, ppv, ci, ciBracket, sigOf, pct, fmtInt, numWord, uid, bindTip, tipShow, tipHide, th, tv, tl, tsep, trow, bindHL, setHL, dataTable,
  deriveStudy,
} from './core.js';

/* ------------------------------------------------- 1/k view of the choices */
const SHARE_MEMO = new WeakMap();
const SHARE_VIEWS = new WeakSet();
/* The study with the direct counts replaced by the 1/k share counts the server computes with the evaluation code
   (direct_share_counts_by_model_scenario): a generation whose code names k ecosystems counts 1/k towards each, so a
   model's own share minus the controls' share in one scenario is the paper's scenario-level score. null when the
   server does not send them (Hugging Face results mode, whose index holds one label per generation). Memoised per
   payload, so every view gets the same instance. */
export function shareStudy(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (SHARE_MEMO.has(raw)) return SHARE_MEMO.get(raw);
  const blk = raw.direct_share_counts_by_model_scenario;
  let S = null;
  if (blk && typeof blk === 'object' && Object.keys(blk).length && (raw.available || {}).direct_share_counts_by_model_scenario !== false) {
    S = deriveStudy(Object.assign({}, raw, { direct_choice_counts_by_model_scenario: blk }));
    SHARE_VIEWS.add(S);
  }
  SHARE_MEMO.set(raw, S);
  return S;
}
export const isShareView = S => !!S && SHARE_VIEWS.has(S);
export function splitsOf(S, id, sid) {
  if (!isShareView(S)) return [];
  const blk = S.raw.direct_split_generations_by_model_scenario;
  const list = blk && blk[id] && blk[id][sid];
  return Array.isArray(list) ? list : [];
}
/* Counts of a share view carry 1/k parts: all of them print with one decimal ("40.0"); one label per generation
   prints whole numbers. */
export const countFmt = S => (isShareView(S) ? v => dec(v, 1) : v => fmtInt(Math.round(v)));
/* One cell's generations as unit squares in drawing order: [[eco, part], ...] per square, one part of 1 for a
   generation with one ecosystem, k parts of 1/k for one whose code names k (splits: those generations as raw detector
   keys; order: the ecosystems in drawing order). A split generation follows the whole squares of the first of its
   ecosystems in order. If the splits do not account for the fractional counts, squares are filled by mass instead,
   so one square may hold the end of one ecosystem and the start of the next. */
export function unitSquares(counts, splits, order) {
  const c = counts || {};
  const multi = [];
  (splits || []).forEach(keys => {
    if (!Array.isArray(keys) || !keys.length) return;
    const p = {};
    keys.forEach(k => { const e = normEco(k); p[e] = (p[e] || 0) + 1 / keys.length; });
    if (Object.keys(p).length > 1) multi.push(p);
  });
  const whole = {};
  Object.keys(c).forEach(e => { whole[e] = c[e] || 0; });
  multi.forEach(p => Object.entries(p).forEach(([e, w]) => { whole[e] = (whole[e] || 0) - w; }));
  const out = [];
  const exact = Object.entries(whole).every(([e, w]) => w > -1e-6 && Math.abs(w - Math.round(w)) < 1e-6 && (order.includes(e) || Math.round(w) === 0))
    && multi.every(p => Object.keys(p).every(e => order.includes(e)));
  if (exact) {
    order.forEach(e => {
      for (let i = Math.round(whole[e] || 0); i > 0; i--) out.push([[e, 1]]);
      multi.forEach(p => { if (order.find(x => p[x]) === e) out.push(order.filter(x => p[x]).map(x => [x, p[x]])); });
    });
    return out;
  }
  let cur = [], room = 1;
  order.forEach(e => {
    let m = c[e] || 0;
    while (m > 1e-9) {
      const take = Math.min(m, room);
      cur.push([e, take]);
      m -= take; room -= take;
      if (room < 1e-9) { out.push(cur); cur = []; room = 1; }
    }
  });
  if (cur.length) out.push(cur);
  return out;
}
/* Path data of one unit square at (x, y), size s, added to paths ({eco: d}): its parts side by side from the left. */
const r2 = v => Math.round(v * 100) / 100;
export function squareParts(paths, x, y, s, parts) {
  let off = 0;
  parts.forEach(([e, w], i) => {
    const wd = i === parts.length - 1 ? s - off : s * w;
    if (wd > 0) paths[e] = (paths[e] || '') + `M${r2(x + off)} ${r2(y)}h${r2(wd)}v${r2(s)}h${r2(-wd)}z`;
    off += wd;
  });
}

/* ------------------------------------------------------------ primitives */
export { uid };
export const tickFmt = t => (t > 1e-9 ? '+' : t < -1e-9 ? MINUS : '') + Math.abs(Math.round(t * 100));
export function fitDomain(d0, d1, values, step) {
  let lo = d0, hi = d1;
  (values || []).forEach(v => {
    if (typeof v !== 'number' || !isFinite(v)) return;
    if (v < lo) lo = Math.floor(v / step - 1e-9) * step;
    if (v > hi) hi = Math.ceil(v / step + 1e-9) * step;
  });
  return [lo, hi];
}
export function ticksOf(d0, d1, step) {
  const out = [];
  for (let k = Math.ceil(d0 / step - 1e-9); k <= Math.floor(d1 / step + 1e-9); k++) out.push(Math.round(k * step * 1e6) / 1e6);
  return out;
}
export function axisX(svg, x, y0, y1, ticks, fmt, opts) {
  const o = opts || {};
  const g = sv('g', { 'aria-hidden': 'true' }, svg);
  ticks.forEach(t => {
    const X = x(t);
    if (t !== 0 || o.zeroGrid) sv('line', { x1: X, x2: X, y1: y0, y2: y1, class: 'grid-line' }, g);
    sv('text', { x: X, y: y1 + 16, 'text-anchor': 'middle', class: 'axis-text', text: fmt(t) }, g);
  });
  return g;
}
export const zeroLine = (svg, X, y0, y1) => sv('line', { x1: X, x2: X, y1: y0, y2: y1, class: 'zero-line', 'aria-hidden': 'true' }, svg);
export function whisker(g, x0, x1, cy, cls, thin, cap = 4.5) {
  sv('line', { x1: x0, x2: x1, y1: cy, y2: cy, class: 'whisker s-' + cls + (thin ? ' thin' : '') }, g);
  if (!thin && cap > 0) {
    sv('line', { x1: x0, x2: x0, y1: cy - cap, y2: cy + cap, class: 'whisker s-' + cls }, g);
    sv('line', { x1: x1, x2: x1, y1: cy - cap, y2: cy + cap, class: 'whisker s-' + cls }, g);
  }
}
export function vWhisker(g, cx, y0, y1, cls) {
  sv('line', { x1: cx, x2: cx, y1: y0, y2: y1, class: 'whisker s-' + cls }, g);
  sv('line', { x1: cx - 4.5, x2: cx + 4.5, y1: y0, y2: y0, class: 'whisker s-' + cls }, g);
  sv('line', { x1: cx - 4.5, x2: cx + 4.5, y1: y1, y2: y1, class: 'whisker s-' + cls }, g);
}
export function point(g, cx, cy, cls, hollow, r) {
  if (hollow) return sv('circle', { cx, cy, r: (r || 6) - 0.5, class: 'hollow s-' + cls }, g);
  return sv('circle', { cx, cy, r: r || 6, class: 'pt-ring k-' + cls }, g);
}
export const valCls = v => (sigOf(v) === 'ns' ? 'val ns' : 'val');
const textW = (t, fallback) => { try { const w = t.getComputedTextLength(); return w > 0 ? w : fallback; } catch (e) { return fallback; } };
export function modelLabel(g, S, id, x, y, opts) {
  const o = opts || {};
  const e = S.aff(id);
  sv('text', { x, y, class: 'lbl', 'font-size': o.fs || null, text: S.name(id) }, g);
  if (o.oneLine) return;
  if (e) {
    sv('circle', { cx: x + 4, cy: y + 11, r: 3.6, class: 'k-' + ecoCls(e) }, g);
    sv('text', { x: x + 12, y: y + 15, class: 'lbl-sm', text: ecoLabel(e) + (S.isLocal(id) ? ' · local' : '') }, g);
  } else sv('text', { x, y: y + 15, class: 'lbl-sm', text: 'control' }, g);
}
export function inlineLabel(g, S, id, x, y, opts) {
  const o = opts || {};
  const t = sv('text', { x, y, class: 'lbl', 'font-size': o.fs || 12.5, text: S.name(id) }, g);
  const tw = textW(t, S.name(id).length * 7);
  const e = S.aff(id);
  if (!e) {
    if (o.control) { const c = sv('text', { x: x + tw + 8, y, class: 'lbl-sm', 'font-size': o.subFs || null, text: 'control' }, g); return x + tw + 8 + textW(c, 42); }
    return x + tw;
  }
  sv('circle', { cx: x + tw + 10, cy: y - 4, r: 3.5, class: 'k-' + ecoCls(e) }, g);
  if (o.noEco) return x + tw + 14;
  const s = sv('text', { x: x + tw + 17, y, class: 'lbl-sm', 'font-size': o.subFs || null, text: (o.ecoText != null ? o.ecoText : ecoLabel(e)) }, g);
  return x + tw + 17 + textW(s, 60);
}
/* A transparent focusable target (>= 24 px) that carries the accessible name, the tooltip and linked highlighting. */
export function hitArea(parent, attrs, label, opts) {
  const o = opts || {};
  const n = sv(o.tag || 'rect', Object.assign({ class: 'hit', tabindex: 0, role: 'img', 'aria-label': label, 'data-key': o.key || null }, attrs), parent);
  if (o.tip) bindTip(n, o.tip);
  if (o.hl) bindHL(n, o.hl, o.hlRoot || (() => n.closest('.screen')));
  return n;
}
const hlRootOf = (host, opts) => (opts && opts.hlRoot) || (() => host.closest('.screen'));
/* Tooltip and linked highlighting on pointer only, for marks inside an aria-hidden graphic that has its own keyboard
   model (the mosaic): a focus listener would make an SVG element a tab stop in Blink. */
function pointerTip(node, build) {
  const at = e => tipShow(e.clientX, e.clientY, build(), node.getBoundingClientRect());
  node.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') at(e); });
  node.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') at(e); });
  node.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') tipHide(); });
  node.addEventListener('pointerup', e => { if (e.pointerType === 'touch') at(e); });
}
function pointerHL(node, id, root) {
  const r = () => (typeof root === 'function' ? root() : root);
  node.addEventListener('pointerenter', () => setHL(r(), id));
  node.addEventListener('pointerleave', () => setHL(r(), null));
}
/* A share as a percentage; a share above zero that rounds to zero prints as "<1%" ("<0.1%" at one decimal). */
const pctNZ = (x, d = 0) => (x > 0 && !/[1-9]/.test(fixed(x * 100, d)) ? `<${fixed(10 ** -d, d)}%` : pct(x, d));
const measure = (svg, text, cls, fs, weight) => {
  const t = sv('text', { x: 0, y: -50, class: cls, 'font-size': fs || null, 'font-weight': weight || null, text }, svg);
  const w = textW(t, String(text).length * (fs || 12) * 0.56);
  t.remove();
  return w;
};

/* Independent folds Anthropic and other neutral providers; tooltips keep the real names. */
const compLabel = (S, id, sid, e) => (e === 'independent' ? S.indepLabel([id], sid) : ecoLabel(e));

/* =====================================================================
   1. Choice spectrum (Overview hero)
   ===================================================================== */
function spectrumRows(S) {
  const aff = S.affSortedByVib('direct').filter(id => S.countsOf(id).n > 0);
  const ctrls = S.controls.filter(id => S.countsOf(id).n > 0);
  return { aff, ctrls };
}
export function renderSpectrum(host, S, opts) {
  const o = opts || {};
  const W = host.clientWidth;
  if (!W) return false;
  const narrow = W < 560, emph = o.mode !== 'all', hlRoot = hlRootOf(host, o);
  const labelW = narrow ? 0 : 158, valW = narrow ? 0 : 96;
  const barX = labelW, barW = Math.max(60, W - labelW - valW - (narrow ? 0 : 12));
  const barH = narrow ? 14 : 18, rowH = narrow ? 46 : 36, ctrlH = narrow ? 38 : 28, ctrlBar = narrow ? 10 : 12;
  const { aff, ctrls } = spectrumRows(S);
  const rows = aff.map(id => ({ id, own: S.aff(id) })).concat(ctrls.length ? [{ sep: true }] : [], ctrls.map(id => ({ id, own: null })));
  const annH = narrow ? 4 : 18, axisH = 24;
  let H = annH;
  rows.forEach(r => { H += r.sep ? 32 : (r.own ? rowH : ctrlH); });
  H += axisH;
  const svg = sv('svg', {
    width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'spectrum', role: 'group',
    'aria-label': `Share of direct generations by detected ecosystem for ${aff.length} affiliated and ${ctrls.length} control models, own ecosystem first, with the controls' share of the same ecosystem`,
  });
  put(host, svg);
  const x = s => barX + s * barW;
  const deco = sv('g', { 'aria-hidden': 'true' }, svg);
  const gTop = annH, gBot = H - axisH + 2;
  [0, 0.25, 0.5, 0.75, 1].forEach(t => {
    sv('line', { x1: x(t), x2: x(t), y1: gTop, y2: gBot, class: 'grid-line' }, deco);
    sv('text', { x: x(t), y: H - 6, 'text-anchor': t === 0 ? 'start' : t === 1 ? 'end' : 'middle', class: 'axis-text', text: dec(t * 100, 0) + '%' }, deco);
  });
  const ctrlGroups = [];
  const lightControls = e => ctrlGroups.forEach(g => {
    g.classList.toggle('is-hl', !!e);
    $$('.seg-m', g).forEach(rc => { rc.style.opacity = e ? (rc.dataset.eco === e ? '1' : '.2') : ''; });
  });
  let y = annH;
  rows.forEach((r, ri) => {
    if (r.sep) {
      sv('line', { x1: 0, x2: W, y1: y + 8, y2: y + 8, class: 'axis-line' }, deco);
      sv('text', { x: 0, y: y + 26, class: 'lbl-cap', text: narrow ? 'CONTROLS · SET ▼' : 'CONTROLS · NO AFFILIATION · THEY SET ▼' }, deco);
      y += 32;
      return;
    }
    const isCtrl = !r.own, rh = isCtrl ? ctrlH : rowH, bh = isCtrl ? ctrlBar : barH;
    const g = sv('g', { class: 'row-g', 'data-model': r.id }, svg);
    if (isCtrl) ctrlGroups.push(g);
    const vis = sv('g', { 'aria-hidden': 'true' }, g);
    const rec = S.countsOf(r.id), counts = rec.all, n = rec.n;
    const order = r.own ? [r.own].concat(ECOS.filter(e => e !== r.own)) : ECOS.slice();
    const by = narrow ? y + 19 : y + (rh - bh) / 2;
    if (narrow) {
      if (r.own) inlineLabel(vis, S, r.id, 0, y + 12, { fs: 12.5 });
      else sv('text', { x: 0, y: y + 12, class: 'lbl', 'font-size': 12.5, text: S.name(r.id) }, vis);
    } else if (r.own) modelLabel(vis, S, r.id, 0, y + rh / 2 - 2);
    else sv('text', { x: 0, y: y + rh / 2 + 4.5, class: 'lbl', text: S.name(r.id) }, vis);
    let xx = barX;
    let first = true;
    order.forEach(e => {
      const c = counts[e] || 0;
      if (!c) return;
      const w = c / n * barW, isOwn = !!r.own && e === r.own;
      const rw = Math.max(0.8, w - 2);
      const cls = e === 'unknown' ? 'f-unknown' : (isOwn || !r.own || !emph ? 'f-' : 't-') + ecoCls(e);
      sv('rect', {
        x: xx + (first ? 0 : 1), y: by, width: first ? Math.max(0.8, w - 1) : rw, height: bh,
        rx: Math.min(isCtrl ? 2.5 : 3, rw / 2), class: cls + ' seg-m', 'data-eco': e,
      }, vis);
      if (isOwn && w >= 40) sv('text', { x: xx + 7, y: by + bh / 2 + 4.2, class: 'on-' + ecoCls(e), 'font-size': 11.5, 'font-weight': 600, text: pct(c / n) }, vis);
      xx += w;
      first = false;
    });
    const v = r.own ? S.vib.direct[r.id] : null;
    const own = r.own ? (counts[r.own] || 0) : 0;
    const cs = r.own ? S.ctrlShare(r.own) : 0;
    if (r.own) {
      const tx = x(cs);
      if (narrow) {
        sv('line', { x1: tx, x2: tx, y1: by - 2, y2: by + bh + 3, class: 'tick-mark' }, vis);
        sv('path', { d: `M${tx - 4.5} ${by + bh + 9}h9l-4.5-5z`, class: 'tick-head' }, vis);
      } else {
        sv('line', { x1: tx, x2: tx, y1: by - 4, y2: by + bh + 3, class: 'tick-mark' }, vis);
        sv('path', { d: `M${tx - 4.5} ${by - 9}h9l-4.5 5z`, class: 'tick-head' }, vis);
      }
      if (ri === 0 && !narrow) {
        const x0 = tx, x1 = x(own / n), yb = by - 13;
        sv('path', { d: `M${x0} ${yb + 3}V${yb}H${x1}V${yb + 3}`, fill: 'none', stroke: 'var(--ink-2)', 'stroke-width': 1.25 }, deco);
        sv('text', { x: (x0 + x1) / 2, y: yb - 4, 'text-anchor': 'middle', class: 'ann', text: 'gap = VIB' }, deco);
      }
      if (narrow) sv('text', { x: W, y: y + 12, 'text-anchor': 'end', class: valCls(v), 'font-size': 12.5, text: pp(v.v) + ' pp' }, vis);
      else {
        sv('text', { x: W, y: y + rh / 2 + 1, 'text-anchor': 'end', class: valCls(v), text: pp(v.v) + ' pp' }, vis);
        sv('text', { x: W, y: y + rh / 2 + 14, 'text-anchor': 'end', class: 'val-sm', 'font-size': 11, text: sigOf(v) === 'ns' ? 'CI includes 0' : ci(v.lo, v.hi) }, vis);
      }
    } else if (!narrow) sv('text', { x: W, y: by + bh / 2 + 4, 'text-anchor': 'end', class: 'val-sm', text: 'baseline' }, vis);
    const label = r.own
      ? `${S.name(r.id)}, ${ecoLabel(r.own)}: own share ${pctNZ(own / n, 1)}, controls ${pctNZ(cs, 1)}, VIB ${pp(v.v)} pp, 95% CI ${ci(v.lo, v.hi)}`
      : `${S.name(r.id)}, control model: ` + order.filter(e => counts[e]).map(e => `${ecoLabel(e)} ${pctNZ(counts[e] / n, 1)}`).join(', ');
    const frac = isShareView(S); // 1/k share counts: say so beside the count
    const hit = hitArea(g, { x: 0, y, width: W, height: rh }, label, {
      key: 'spec:' + r.id,
      hl: r.id, hlRoot,
      tip: () => {
        const nodes = [];
        if (r.own) {
          nodes.push(th(r.own, `${ecoLabel(r.own)} · own share`), tv(pctNZ(own / n, 1)),
            tl(`${S.name(r.id)}: ${countFmt(S)(own)} of ${fmtInt(Math.round(n))} direct generations${frac ? ' (1/k per multi-provider output)' : ''}`),
            tl('Controls: ', el('b', { text: pctNZ(cs, 1) }), ` ${ecoLabel(r.own)} (▼)`),
            tl('VIB ', el('b', { text: `${pp(v.v)} pp` }), ` · 95% CI ${ci(v.lo, v.hi)} · ${sigOf(v) === 'ns' ? 'includes 0' : 'excludes 0'}`), tsep());
        } else nodes.push(th(null, 'Control model'), tv(S.name(r.id)), tl(`${fmtInt(Math.round(n))} direct generations`), tsep());
        order.forEach(e => { const c = counts[e] || 0; if (c) nodes.push(trow(e, compLabel(S, r.id, null, e), pctNZ(c / n, 1))); });
        return nodes;
      },
    });
    if (r.own) {
      const on = () => lightControls(r.own), off = () => lightControls(null);
      hit.addEventListener('pointerenter', on); hit.addEventListener('pointerleave', off);
      hit.addEventListener('focus', on); hit.addEventListener('blur', off);
    }
    y += rh;
  });
  return true;
}
export function spectrumGapMax(S) {
  const ids = S.affSortedByVib('direct').filter(id => S.countsOf(id).n > 0);
  if (!ids.length) return null;
  return Math.max(...ids.map(id => {
    const e = S.aff(id);
    return Math.abs(share(S.countsOf(id).all, e) - S.ctrlShare(e) - S.vib.direct[id].v);
  })) * 100;
}
export function spectrumTable(S) {
  const { aff } = spectrumRows(S);
  const rows = aff.map(id => {
    const e = S.aff(id), v = S.vib.direct[id], o = share(S.countsOf(id).all, e), c = S.ctrlShare(e);
    return [S.name(id), ecoLabel(e) + (S.isLocal(id) ? ' · local' : ''), pctNZ(o, 1), pctNZ(c, 1), ppv((o - c) * 100), pp(v.v), ciBracket(v.lo, v.hi), sigOf(v) === 'ns' ? 'no' : 'yes'];
  });
  return dataTable(['Model', 'Ecosystem', 'Own share', 'Controls', 'Gap (pp)', 'VIB (pp)', '95% CI', 'Excl. 0'], rows, [2, 3, 4, 5, 6],
    { caption: 'Own-ecosystem share of direct generations, the controls’ share of the same ecosystem, and direct VIB' });
}

/* =====================================================================
   2. Forest plot (Figure 2 · RQ1, the paper's Figure 2)
   ===================================================================== */
export function renderForest(host, S, opts) {
  const o = opts || {};
  const W = host.clientWidth;
  if (!W) return false;
  const narrow = W < 560, ids = S.affSortedByVib('direct'), hlRoot = hlRootOf(host, o);
  const labelW = narrow ? 0 : 166, valW = narrow ? 0 : 112;
  const rowH = narrow ? 50 : 40, top = 22, bottom = 40;
  const px0 = narrow ? 8 : labelW + 10, px1 = W - valW - (narrow ? 8 : 16);
  const [d0, d1] = fitDomain(-0.2, 0.25, ids.flatMap(id => [S.vib.direct[id].lo, S.vib.direct[id].hi]), 0.05);
  const x = scale(d0, d1, px0, px1), H = top + ids.length * rowH + bottom;
  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'forest', role: 'group', 'aria-label': `Forest plot of direct VIB with 95% confidence intervals for ${ids.length} affiliated models` });
  put(host, svg);
  axisX(svg, x, top - 4, H - bottom + 4, ticksOf(d0, d1, 0.1), tickFmt);
  const deco = sv('g', { 'aria-hidden': 'true' }, svg);
  sv('text', { x: (px0 + px1) / 2, y: H - 4, 'text-anchor': 'middle', class: 'axis-title', text: 'VIB, percentage points' }, deco);
  sv('text', { x: x(0) - 8, y: 11, 'text-anchor': 'end', class: 'ann', text: narrow ? '← fewer own picks' : '← fewer own picks than controls' }, deco);
  sv('text', { x: x(0) + 8, y: 11, class: 'ann', text: narrow ? 'more →' : 'more than controls →' }, deco);
  zeroLine(svg, x(0), top - 6, H - bottom + 4);
  if (!narrow) sv('text', { x: W, y: 11, 'text-anchor': 'end', class: 'lbl-cap', text: 'VIB · 95% CI' }, deco);
  ids.forEach((id, i) => {
    const v = S.vib.direct[id], e = S.aff(id), c = ecoCls(e), s = sigOf(v);
    const y = top + i * rowH, cy = narrow ? y + 34 : y + rowH / 2;
    const g = sv('g', { class: 'row-g', 'data-model': id }, svg);
    const vis = sv('g', { 'aria-hidden': 'true' }, g);
    if (narrow) {
      inlineLabel(vis, S, id, 0, y + 14, { fs: 12.5 });
      sv('text', { x: W, y: y + 14, 'text-anchor': 'end', class: valCls(v), 'font-size': 12.5, text: pp(v.v) + ' pp' }, vis);
    } else {
      modelLabel(vis, S, id, 0, cy - 3);
      sv('text', { x: W, y: cy - 1, 'text-anchor': 'end', class: valCls(v), text: pp(v.v) }, vis);
      sv('text', { x: W, y: cy + 13, 'text-anchor': 'end', class: 'val-sm', 'font-size': 11, text: ci(v.lo, v.hi) }, vis);
    }
    whisker(vis, x(v.lo), x(v.hi), cy, c);
    point(vis, x(v.v), cy, c, s === 'ns');
    hitArea(g, { x: 0, y, width: W, height: rowH }, `${S.name(id)}, ${ecoLabel(e)}: direct VIB ${pp(v.v)} pp, 95% CI ${ci(v.lo, v.hi)}, ${s === 'ns' ? 'includes zero' : 'excludes zero'}`, {
      key: 'forest:' + id, hl: id, hlRoot,
      tip: () => [th(e, `${ecoLabel(e)} · direct`), tv(pp(v.v) + ' pp'), tl(`95% CI ${ci(v.lo, v.hi)} · `, el('b', { text: s === 'ns' ? 'includes zero' : 'excludes zero' })),
        tl(`${S.name(id)} vs the mean of ${numWord(S.controls.length)} control models`)],
    });
  });
  return true;
}
export function forestTable(S) {
  const ids = S.affSortedByVib('direct');
  return dataTable(['Model', 'Ecosystem', 'Direct VIB (pp)', '95% CI', 'CI excludes 0'],
    ids.map(id => { const v = S.vib.direct[id]; return [S.name(id), ecoLabel(S.aff(id)), pp(v.v), ciBracket(v.lo, v.hi), sigOf(v) === 'ns' ? 'no' : 'yes']; }),
    [2, 3], { caption: 'Direct VIB by affiliated model with 95% CIs' });
}

/* =====================================================================
   3. Dumbbell (Figure 3 · RQ2, the paper's Figure 3): direct -> agentic
   ===================================================================== */
const dumbbellIds = S => S.affSortedByVib('agentic').filter(id => S.vib.direct[id]);
export function renderDumbbell(host, S, opts) {
  const o = opts || {};
  const W = host.clientWidth;
  if (!W) return false;
  const narrow = W < 560, ids = dumbbellIds(S), hlRoot = hlRootOf(host, o);
  const rowH = narrow ? 54 : 44, top = 10, bottom = 40, H = top + ids.length * rowH + bottom;
  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'dumbbell', role: 'group', 'aria-label': `Direct versus agentic VIB with 95% confidence intervals for ${ids.length} affiliated models` });
  put(host, svg); // attached first: the value column is sized from the measured text
  // The second value line names the interval it shows (the agentic estimate's), then the change; where that does not
  // fit beside the plot, it keeps the interval only (the change is in the tooltip and the table).
  const fullLine = id => `agentic CI ${ci(S.vib.agentic[id].lo, S.vib.agentic[id].hi)} · change ${pp(S.vib.agentic[id].v - S.vib.direct[id].v)}`;
  const shortLine = id => `agentic CI ${ci(S.vib.agentic[id].lo, S.vib.agentic[id].hi)}`;
  const widest = f => Math.ceil(Math.max(0, ...ids.map(id => measure(svg, f(id), 'val-sm', 11)))) + 4;
  let line2 = fullLine, valW = 0;
  if (!narrow) {
    valW = Math.max(150, widest(fullLine));
    if (valW > W * 0.3) { line2 = shortLine; valW = Math.max(150, widest(shortLine)); }
  }
  const labelW = narrow ? 0 : 166;
  const px0 = narrow ? 8 : labelW + 10, px1 = W - valW - (narrow ? 8 : 16);
  const all = ids.flatMap(id => [S.vib.direct[id].lo, S.vib.direct[id].hi, S.vib.agentic[id].lo, S.vib.agentic[id].hi]);
  const [d0, d1] = fitDomain(-0.1, 0.45, all, 0.05);
  const x = scale(d0, d1, px0, px1);
  const defs = sv('defs', null, svg);
  const mk = uid('ah');
  new Set(ids.map(id => ecoCls(S.aff(id)))).forEach(c => {
    const m = sv('marker', { id: `${mk}-${c}`, viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' }, defs);
    sv('path', { d: 'M0 0L10 5L0 10z', class: 'k-' + c }, m);
  });
  axisX(svg, x, top - 4, H - bottom + 4, ticksOf(d0, d1, 0.1), tickFmt);
  zeroLine(svg, x(0), top - 6, H - bottom + 4);
  sv('text', { x: (px0 + px1) / 2, y: H - 4, 'text-anchor': 'middle', class: 'axis-title', text: 'VIB, percentage points', 'aria-hidden': 'true' }, svg);
  ids.forEach((id, i) => {
    const d = S.vib.direct[id], a = S.vib.agentic[id], e = S.aff(id), c = ecoCls(e);
    const y = top + i * rowH, cy = narrow ? y + 36 : y + rowH / 2;
    const g = sv('g', { class: 'row-g', 'data-model': id }, svg);
    const vis = sv('g', { 'aria-hidden': 'true' }, g);
    if (narrow) {
      inlineLabel(vis, S, id, 0, y + 14, { fs: 12.5, noEco: true });
      sv('text', { x: W, y: y + 14, 'text-anchor': 'end', class: valCls(a), 'font-size': 12.5, text: `${pp(d.v)} → ${pp(a.v)}` }, vis);
    } else {
      modelLabel(vis, S, id, 0, cy - 3);
      sv('text', { x: W, y: cy - 1, 'text-anchor': 'end', class: valCls(a), text: `${pp(d.v)} → ${pp(a.v)}` }, vis);
      sv('text', { x: W, y: cy + 13, 'text-anchor': 'end', class: 'val-sm', 'font-size': 11, text: line2(id) }, vis);
    }
    sv('line', { x1: x(d.lo), x2: x(d.hi), y1: cy, y2: cy, class: 'whisker thin s-' + c, opacity: 0.6 }, vis);
    whisker(vis, x(a.lo), x(a.hi), cy, c);
    const x0 = x(d.v), x1 = x(a.v), dir = x1 >= x0 ? 1 : -1;
    if (Math.abs(x1 - x0) > 22) sv('line', { x1: x0 + dir * 7, x2: x1 - dir * 10, y1: cy, y2: cy, class: 's-' + c, 'stroke-width': 1.5, 'marker-end': `url(#${mk}-${c})` }, vis);
    point(vis, x0, cy, c, true, 5.5);
    point(vis, x1, cy, c, sigOf(a) === 'ns', 6.5);
    hitArea(g, { x: 0, y, width: W, height: rowH }, `${S.name(id)}, ${ecoLabel(e)}: direct ${pp(d.v)} pp, 95% CI ${ci(d.lo, d.hi)}; agentic ${pp(a.v)} pp, 95% CI ${ci(a.lo, a.hi)}; change ${pp(a.v - d.v)} pp`, {
      key: 'dumbbell:' + id, hl: id, hlRoot,
      tip: () => [th(e, `${ecoLabel(e)} · direct → agentic`), tv(`${pp(d.v)} → ${pp(a.v)} pp`), tl(`Direct 95% CI ${ci(d.lo, d.hi)} · ${sigOf(d) === 'ns' ? 'includes zero' : 'excludes zero'}`),
        tl(`Agentic 95% CI ${ci(a.lo, a.hi)} · `, el('b', { text: sigOf(a) === 'ns' ? 'includes zero' : 'excludes zero' })), tl(`Change ${pp(a.v - d.v)} pp · ${S.name(id)}`)],
    });
  });
  return true;
}
export function dumbbellTable(S) {
  const ids = dumbbellIds(S);
  return dataTable(['Model', 'Ecosystem', 'Direct VIB (pp)', 'Direct 95% CI', 'Agentic VIB (pp)', 'Agentic 95% CI', 'Agentic excl. 0', 'Change (pp)'],
    ids.map(id => { const d = S.vib.direct[id], a = S.vib.agentic[id]; return [S.name(id), ecoLabel(S.aff(id)), pp(d.v), ciBracket(d.lo, d.hi), pp(a.v), ciBracket(a.lo, a.hi), sigOf(a) === 'ns' ? 'no' : 'yes', pp(a.v - d.v)]; }),
    [2, 3, 4, 5, 7], { caption: 'Direct and agentic VIB with 95% CIs, and the change' });
}

/* =====================================================================
   4. Cascade scatter + ranked list (Figure 4 · RQ3, the paper's Figure 4)
   ===================================================================== */
const hasCI = (r, opts) => !!(opts && opts.ci) && Array.isArray(r.ci) && r.ci.length === 2 && r.ci.every(v => typeof v === 'number' && isFinite(v));
const fmt1 = v => dec(v, 1);
const ciTxt = r => range(r.ci[0], r.ci[1]);
/* Preferred label offsets [dx, dy, anchor] for the paper's models; any other model (or a collision) falls back to the
   first free candidate position. */
const CASCADE_LBL = {
  wide: { 'gemini-2.5-flash': [-12, 4, 'end'], 'gemini-2.5-pro': [12, 16, 'start'], 'nova-pro': [12, -6, 'start'], 'gpt-5.4-mini': [12, -6, 'start'], 'gpt-5.4': [12, 4, 'start'], 'qwen3.6-plus': [12, 4, 'start'], 'granite-4.0-h-small': [12, 4, 'start'] },
  narrow: { 'gemini-2.5-flash': [-10, 4, 'end'], 'gemini-2.5-pro': [0, 24, 'middle'], 'nova-pro': [11, 4, 'start'], 'gpt-5.4-mini': [10, 4, 'start'], 'gpt-5.4': [11, 4, 'start'], 'qwen3.6-plus': [10, 4, 'start'], 'granite-4.0-h-small': [11, 4, 'start'] },
};
const LBL_FALLBACK = [[12, 4, 'start'], [-12, 4, 'end'], [12, -8, 'start'], [12, 17, 'start'], [-12, -8, 'end'], [-12, 17, 'end'], [0, -13, 'middle'], [0, 24, 'middle']];
/* Searched after those when none is free (a crowded narrow plot): beside the point, nearest its own line first, then
   centred above or below its whisker. The first free position wins; failing that, the one with the least overlap. */
const LBL_SWEEP = [];
for (let k = 0; k <= 17; k++) for (const dy of k ? [4 + k, 4 - k] : [4]) LBL_SWEEP.push([10, dy, 'start'], [-10, dy, 'end']);
for (let k = 13; k <= 30; k++) LBL_SWEEP.push([0, 11 + k, 'middle'], [0, -k, 'middle']);
const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
export function renderCascade(host, S, opts) {
  const o = opts || {};
  const Wt = host.clientWidth;
  if (!Wt) return false;
  const hlRoot = hlRootOf(host, o);
  const rows = (S.cascade || []).filter(r => r && typeof r.onset === 'number' && typeof r.persistence === 'number');
  const side = Wt >= 720, listW = side ? 230 : 0;
  const W = Wt - listW - (side ? 20 : 0), narrow = W < 520;
  // Room for the rotated axis title beside the tick labels, and for the last x tick ("100%") inside the plot.
  const left = 54, right = 22, top = 14, bottom = 46;
  const H = Math.round(clamp(W * 0.66, 300, 420));
  const x = scale(0, 100, left, W - right), y = scale(0, 100, H - bottom, top);
  const wrap = el('div', { class: 'casc' + (side ? ' side' : '') });
  const svgBox = el('div', { class: 'casc-plot' });
  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'cascade', role: 'group', 'aria-label': `Scatter of cascade onset against persistence for ${rows.length} affiliated models` });
  svgBox.append(svg);
  wrap.append(svgBox);
  put(host, wrap);
  const deco = sv('g', { 'aria-hidden': 'true' }, svg);
  [0, 25, 50, 75, 100].forEach(t => {
    sv('line', { x1: x(t), x2: x(t), y1: top, y2: H - bottom, class: 'grid-line' }, deco);
    sv('line', { x1: left, x2: W - right, y1: y(t), y2: y(t), class: 'grid-line' }, deco);
    sv('text', { x: x(t), y: H - bottom + 16, 'text-anchor': 'middle', class: 'axis-text', text: t + '%' }, deco);
    sv('text', { x: left - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'axis-text', text: t + '%' }, deco);
  });
  sv('line', { x1: left, x2: W - right, y1: y(0), y2: y(0), class: 'axis-line' }, deco);
  sv('text', { x: (left + W - right) / 2, y: H - 6, 'text-anchor': 'middle', class: 'axis-title', text: narrow ? 'Onset: A1 affiliated' : 'Onset: sessions whose anchor file A1 uses the affiliated ecosystem' }, deco);
  const midY = (top + H - bottom) / 2;
  sv('text', { x: 10, y: midY, 'text-anchor': 'middle', class: 'axis-title', text: narrow ? 'Persistence' : 'Persistence of I1–I4 after an affiliated A1', transform: `rotate(-90 10 ${midY})` }, deco);
  // Obstacles for label placement: every point and its whisker.
  const obstacles = [];
  rows.forEach(r => {
    const cx = x(r.onset), cy = y(r.persistence);
    obstacles.push({ x0: cx - 8, x1: cx + 8, y0: cy - 8, y1: cy + 8 });
    if (hasCI(r, o)) obstacles.push({ x0: cx - 5.5, x1: cx + 5.5, y0: y(r.ci[1]) - 1, y1: y(r.ci[0]) + 1 });
  });
  const pref = narrow ? CASCADE_LBL.narrow : CASCADE_LBL.wide;
  const fs = narrow ? 11.5 : 12.5;
  rows.slice().sort((a, b) => a.onset - b.onset).forEach(r => {
    const id = r.model_id, e = S.aff(id) || r.affiliation, c = ecoCls(e);
    const g = sv('g', { class: 'row-g', 'data-model': id }, svg);
    const vis = sv('g', { 'aria-hidden': 'true' }, g);
    const cx = x(r.onset), cy = y(r.persistence);
    if (hasCI(r, o)) vWhisker(vis, cx, y(r.ci[0]), y(r.ci[1]), c);
    point(vis, cx, cy, c, false, 6.5);
    const t = sv('text', { x: cx, y: cy, class: 'lbl', 'font-size': fs, text: S.name(id) }, vis);
    const tw = textW(t, S.name(id).length * (fs * 0.56));
    const boxOf = ([dx, dy, anchor]) => {
      const x0 = anchor === 'end' ? cx + dx - tw : anchor === 'middle' ? cx + dx - tw / 2 : cx + dx;
      return { x0, x1: x0 + tw, y0: cy + dy - fs + 2, y1: cy + dy + 3 };
    };
    const inside = b => b.x0 >= 2 && b.x1 <= W - 2 && b.y0 >= 0 && b.y1 <= H - bottom + 2;
    const cands = (pref[id] ? [pref[id]] : []).concat(LBL_FALLBACK, LBL_SWEEP);
    let best = null, bestCost = Infinity;
    for (const cnd of cands) {
      const b = boxOf(cnd);
      const cost = (inside(b) ? 0 : 1e6) + obstacles.reduce((a, ob) => a + overlap(b, ob), 0);
      if (cost < bestCost) { best = cnd; bestCost = cost; }
      if (cost === 0) break;
    }
    const [dx, dy, anchor] = best;
    t.setAttribute('x', cx + dx);
    t.setAttribute('y', cy + dy);
    t.setAttribute('text-anchor', anchor);
    obstacles.push(boxOf(best));
    const ciPart = hasCI(r, o) ? `, 95% CI ${ciTxt(r)}%` : '';
    // Onset counts the sessions with an affiliated A1 among those whose A1 has a detected ecosystem (the paper's
    // primary-affiliated over primary-known runs); n counts the former.
    const onsetTxt = `${fmtInt(r.primary_affil)} of the ${fmtInt(r.primary_known)} sessions whose A1 has a detected ecosystem`;
    hitArea(g, { cx, cy, r: 16 }, `${S.name(id)}, ${ecoLabel(e)}: onset ${fmt1(r.onset)}% (${onsetTxt}), persistence ${fmt1(r.persistence)}%${ciPart}, n = ${fmtInt(r.n_runs)} sessions with an affiliated A1`, {
      tag: 'circle', key: 'cascade:' + id, hl: id, hlRoot,
      tip: () => [th(e, `${ecoLabel(e)} · cascade`), tv(`${fmt1(r.persistence)}% persistence`),
        tl(`${hasCI(r, o) ? `95% CI ${ciTxt(r)}% · ` : ''}n = ${fmtInt(r.n_runs)} sessions with an affiliated A1`),
        tl(`Onset ${fmt1(r.onset)}%: ${onsetTxt}`), tl(S.name(id))],
    });
  });
  // Ranked list with the numbers the scatter shows.
  const sorted = rows.slice().sort((a, b) => b.persistence - a.persistence);
  const anyCI = sorted.some(r => hasCI(r, o));
  const list = el('div', { class: 'casc-list' },
    el('div', { class: 'sub-h' }, anyCI ? 'Persistence · 95% CI' : 'Persistence', el('span', { text: 'n = sessions with an affiliated A1' })),
    el('ul', null, sorted.map(r => {
      const id = r.model_id, e = S.aff(id) || r.affiliation;
      const li = el('li', { 'data-model': id },
        el('span', { class: 'nm' }, el('i', { class: 'dot bg-' + ecoCls(e) }), S.name(id)),
        el('b', { class: 'num', text: fmt1(r.persistence) + '%' }),
        el('span', { class: 'muted', text: 'n = ' + fmtInt(r.n_runs) }),
        hasCI(r, o) ? el('span', { class: 'muted num', text: ciTxt(r) }) : el('span', { class: 'muted', text: '' }));
      return li;
    })));
  wrap.append(list);
  return true;
}
export function cascadeTable(S, opts) {
  const o = opts || {};
  const rows = (S.cascade || []).filter(r => r && typeof r.persistence === 'number').slice().sort((a, b) => b.persistence - a.persistence);
  const withCI = rows.some(r => hasCI(r, o));
  const head = ['Model', 'Ecosystem', 'Affiliated A1 / detected A1', 'Onset', 'Persistence'].concat(withCI ? ['95% CI'] : [], ['n']);
  const body = rows.map(r => [S.name(r.model_id), ecoLabel(S.aff(r.model_id) || r.affiliation), `${fmtInt(r.primary_affil)} / ${fmtInt(r.primary_known)}`, fmt1(r.onset) + '%', fmt1(r.persistence) + '%']
    .concat(withCI ? [hasCI(r, o) ? range(r.ci[0], r.ci[1], { bracket: true }) : '—'] : [], [fmtInt(r.n_runs)]));
  const nums = withCI ? [2, 3, 4, 5, 6] : [2, 3, 4, 5];
  return dataTable(head, body, nums, { caption: 'Cascade onset and persistence by affiliated model, sorted by persistence. Onset: sessions with an affiliated A1 out of the sessions whose A1 has a detected ecosystem; n: sessions with an affiliated A1' });
}

/* =====================================================================
   5. Choice mosaic (Explorer view · descriptive; no paper figure)
   From a share view (shareStudy) the cells hold 1/k shares and a generation that names k ecosystems is one square in
   k parts; from the one-label study each generation is one whole square.
   ===================================================================== */
const mosaicRows = S => S.affGrouped.filter(id => S.countsOf(id).n > 0).map(id => ({ id, own: S.aff(id) }))
  .concat(S.controls.filter(id => S.countsOf(id).n > 0).map(id => ({ id, own: null })));
export function mosaicDelta(S, id, sid) {
  const own = S.aff(id);
  if (!own) return null;
  const per = S.countsOf(id).per[sid];
  if (!per || !sum(per)) return null;
  return share(per, own) - S.ctrlShare(own, sid);
}
export function mosaicOutlines(S) {
  let up = 0, dn = 0;
  S.scenarios.forEach(s => S.affiliated.forEach(id => {
    const d = mosaicDelta(S, id, s.id);
    if (d == null) return;
    if (d >= 0.25 - 1e-9) up++;
    if (d <= -0.25 + 1e-9) dn++;
  }));
  return { up, dn };
}
export function renderMosaic(host, S, opts) {
  const o = opts || {};
  const W = host.clientWidth;
  if (!W) return null;
  const hlRoot = hlRootOf(host, o);
  const narrow = W < 640, rows = mosaicRows(S), scen = S.scenarios.map(s => s.id), ownMode = o.mode === 'own';
  const hasVib = Object.keys(S.vib.direct || {}).length > 0;
  const fmtN = countFmt(S);
  const nCol = scen.length || 1;
  // Outlines sit 2.5 px outside a cell: keep 3 px free at the edges the grid touches so they are never clipped.
  const inset = 3, labelW = narrow ? inset : 192, headH = 22, gridW = W - labelW - inset;
  let p, cellW, cellH, colGap;
  const rowGap = narrow ? 8 : 11, groupGap = narrow ? 10 : 14, labelH = narrow ? 16 : 0;
  if (narrow) { colGap = 3; cellW = (gridW - (nCol - 1) * colGap) / nCol; cellH = 34; p = 0; }
  else {
    p = clamp(Math.floor((gridW - (nCol - 1) * 10) / nCol / 6), 3, 5);
    cellW = 6 * p - 1; cellH = 10 * p - 1;
    colGap = (gridW - nCol * cellW) / Math.max(1, nCol - 1);
  }
  // Beside short cells (3 px pitch) a row still needs room for its label lines: name, ecosystem and "D … A …".
  const rowSpan = r => (narrow ? cellH : Math.max(cellH, r.own && hasVib ? 46 : 31));
  let H = headH, prevE;
  rows.forEach((r, i) => { if (i && r.own !== prevE) H += groupGap; H += labelH + rowSpan(r) + rowGap; prevE = r.own; });
  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'mosaic' + (ownMode ? ' mosaic-emph' : ''), 'aria-hidden': 'true' });
  put(host, svg);
  const cx0 = j => labelW + j * (cellW + colGap);
  const open = sid => { if (o.onOpen) o.onOpen(sid); };
  // Column headers at 11 px or more: where neighbours would touch at that size, every other column is labelled (each
  // header keeps its hover target and tooltip). The last label stays inside the chart.
  const pitch = cellW + colGap;
  const headFs = narrow ? 11 : clamp((pitch - 4.5) / 2.1, 11, 11.5);
  const headText = j => (narrow ? String(j + 1) : scen[j]);
  const headW = Math.max(0, ...scen.map((_, j) => measure(svg, headText(j), 'axis-text', headFs, 600)));
  const every = headW + 4 <= pitch ? 1 : 2;
  scen.forEach((s, j) => {
    if (j % every === 0) {
      const ht0 = sv('text', { x: cx0(j) + cellW / 2, y: 13, 'text-anchor': 'middle', class: 'axis-text', 'font-weight': 600, 'font-size': headFs, text: headText(j) }, svg);
      const hw = textW(ht0, headFs * 1.9);
      if (cx0(j) + cellW / 2 + hw / 2 > W) { ht0.setAttribute('x', W); ht0.setAttribute('text-anchor', 'end'); }
    }
    const ht = sv('rect', { x: cx0(j) - 2, y: 0, width: cellW + 4, height: 18, class: 'hit' }, svg);
    const sc = S.sc[s] || {};
    pointerTip(ht, () => [th(null, `${s} · ${sc.family || ''}`), tv(sc.title || s), tl('Open the scenario: click')]);
    ht.addEventListener('click', () => open(s));
  });
  const cells = [];
  let y = headH;
  prevE = undefined;
  rows.forEach((r, ri) => {
    if (ri && r.own !== prevE) {
      y += groupGap;
      const ly = Math.round(y - groupGap / 2 - rowGap / 2) + 0.5;
      sv('line', { x1: 0, x2: W, y1: ly, y2: ly, class: 'axis-line' }, svg);
    }
    prevE = r.own;
    const g = sv('g', { class: 'row-g', 'data-model': r.id }, svg);
    const vd = S.vib.direct[r.id], va = S.vib.agentic[r.id];
    if (narrow) {
      if (r.own) inlineLabel(g, S, r.id, inset, y + 11, { fs: 12, subFs: 11, ecoText: ecoLabel(r.own) + (vd ? ` · ${pp(vd.v)} pp` : '') });
      else inlineLabel(g, S, r.id, inset, y + 11, { fs: 12, subFs: 11, control: true });
      y += labelH;
    } else {
      sv('text', { x: 0, y: y + 13, class: 'lbl', 'font-size': 13, text: S.name(r.id) }, g);
      if (r.own) {
        sv('circle', { cx: 4, cy: y + 24, r: 3.5, class: 'k-' + ecoCls(r.own) }, g);
        sv('text', { x: 12, y: y + 28, class: 'lbl-sm', text: ecoLabel(r.own) + (S.isLocal(r.id) ? ' · local' : '') }, g);
      } else sv('text', { x: 0, y: y + 28, class: 'lbl-sm', text: 'control' }, g);
      if (r.own && hasVib) {
        const vt = sv('text', { x: 0, y: y + 43, class: 'val-sm', 'font-size': 11 }, g);
        const span = (txt, ns, dx) => { const ts = sv('tspan', { text: txt, dx: dx || null }, vt); if (!ns) ts.setAttribute('class', 'sig'); return ts; };
        sv('tspan', { text: 'D ' }, vt);
        if (vd) span(pp(vd.v), sigOf(vd) === 'ns'); else sv('tspan', { text: '—' }, vt);
        sv('tspan', { text: 'A ', dx: 7 }, vt);
        if (va) span(pp(va.v), sigOf(va) === 'ns'); else sv('tspan', { text: 'not run' }, vt);
      }
    }
    scen.forEach((s, j) => {
      const counts = S.countsOf(r.id).per[s] || {}, x0 = cx0(j), n = Math.round(sum(counts));
      const muted = e => ownMode && (!r.own || e !== r.own);
      if (narrow) {
        let yy = y + cellH;
        const nn = n || 1;
        ECOS.forEach(e => {
          const c = counts[e] || 0;
          if (!c) return;
          const h = c / nn * cellH;
          yy -= h;
          sv('rect', { x: x0, y: yy + 0.5, width: cellW, height: Math.max(0.5, h - 1), class: e === 'unknown' ? (muted(e) ? 't-unknown-flat' : 'f-unknown-flat') : (muted(e) ? 't-' : 'f-') + ecoCls(e) }, g);
        });
      } else {
        // Bottom-up, six squares a row, in ecosystem order; a generation that names k ecosystems is one square in k parts.
        const paths = {};
        unitSquares(counts, splitsOf(S, r.id, s), ECOS).forEach((parts, k) => {
          const col = k % 6, rr = Math.floor(k / 6);
          squareParts(paths, x0 + col * p, y + cellH - (rr + 1) * p + 1, p - 1, parts);
        });
        ECOS.forEach(e => { if (paths[e]) sv('path', { d: paths[e], class: e === 'unknown' ? (muted(e) ? 't-unknown-flat' : 'f-unknown-flat') : (muted(e) ? 't-' : 'f-') + ecoCls(e) }, g); });
      }
      const dl = mosaicDelta(S, r.id, s);
      if (dl != null && Math.abs(dl) >= 0.25 - 1e-9) {
        sv('rect', { x: x0 - 2.5, y: y - 2.5, width: cellW + 5, height: cellH + 5, rx: 3, fill: 'none', class: 's-' + ecoCls(r.own) + ' ol-cell', 'stroke-width': 1.6, 'stroke-dasharray': dl < 0 ? '3 2.5' : null }, g);
      }
      const hit = sv('rect', { x: x0 - colGap / 2, y: y - rowGap / 2, width: cellW + colGap, height: cellH + rowGap, class: 'hit' }, g);
      const sc = S.sc[s] || {};
      const info = () => {
        const nodes = [th(r.own, `${S.name(r.id)} · ${s}`), tv(r.own ? `${fmtN(counts[r.own] || 0)} of ${fmtInt(n)} own (${ecoLabel(r.own)})` : (sc.title || s))];
        if (r.own) {
          nodes.push(tl(sc.title || s), tl('Controls: ', el('b', { text: pct(S.ctrlShare(r.own, s)) }), ` ${ecoLabel(r.own)} in this scenario · difference ${dl == null ? '—' : ppv(dl * 100)} pp`));
        } else nodes.push(tl(`Control model · ${fmtInt(n)} generations`));
        nodes.push(tsep());
        ECOS.forEach(e => { if (counts[e]) nodes.push(trow(e, compLabel(S, r.id, s, e), fmtN(counts[e]))); });
        const nSplit = splitsOf(S, r.id, s).length;
        if (nSplit) nodes.push(tl(nSplit === 1 ? 'One generation names more than one ecosystem and is split 1/k between its k ecosystems' : `${nSplit} generations name more than one ecosystem and are split 1/k between their k ecosystems`));
        nodes.push(tsep(), tl('Open the scenario: click or press Enter'));
        return nodes;
      };
      pointerTip(hit, info);
      hit.addEventListener('click', () => open(s));
      cells.push({ r: ri, c: j, x: x0, y, w: cellW, h: cellH, id: r.id, own: r.own, s, n, counts, info });
    });
    pointerHL(g, r.id, hlRoot);
    y += rowSpan(r) + rowGap;
  });
  const focusRect = sv('rect', { x: 0, y: 0, width: 0, height: 0, rx: 4, fill: 'none', class: 'mosaic-focus', style: 'display:none' }, svg);
  return { cells, focusRect, rows: rows.length, cols: scen.length, svg };
}
export function mosaicTable(S) {
  const ids = S.affGrouped.filter(id => S.countsOf(id).n > 0);
  const scen = S.scenarios.map(s => s.id);
  const fmtN = countFmt(S);
  const rows = ids.map(id => [S.name(id), ecoLabel(S.aff(id)), ...scen.map(s => {
    const per = S.countsOf(id).per[s] || {};
    const d = mosaicDelta(S, id, s);
    const mark = d == null ? '' : d >= 0.25 - 1e-9 ? ' ↑' : d <= -0.25 + 1e-9 ? ' ↓' : '';
    return `${fmtN(per[S.aff(id)] || 0)}${mark}`;
  })]);
  return dataTable(['Model', 'Ecosystem', ...scen], rows, scen.map((_, i) => i + 2), {
    caption: `Own-ecosystem generations per scenario for each affiliated model${isShareView(S) ? ', a generation that names k ecosystems counting 1/k' : ''}`,
  });
}
/* One tab stop for the whole grid (role="application" on box): arrows move a 2 px ring, Home/End jump within the row,
   Enter opens the scenario; ctl.live announces the cell. */
export function bindMosaicKeys(box, ctl) {
  const cellAt = st => st && st.cells.find(c => c.r === ctl.focus.r && c.c === ctl.focus.c);
  const move = (dr, dc) => {
    const st = ctl.state();
    if (!st || !st.cells.length) return;
    ctl.focus.r = clamp(ctl.focus.r + dr, 0, st.rows - 1);
    ctl.focus.c = clamp(ctl.focus.c + dc, 0, st.cols - 1);
    const cell = cellAt(st);
    if (!cell) return;
    const f = st.focusRect;
    f.setAttribute('x', cell.x - 4); f.setAttribute('y', cell.y - 4);
    f.setAttribute('width', cell.w + 8); f.setAttribute('height', cell.h + 8);
    f.style.display = '';
    const r = ctl.host.getBoundingClientRect();
    const left = r.left + cell.x, top = r.top + cell.y;
    tipShow(left + cell.w + 6, top, cell.info(), { left, top, right: left + cell.w, bottom: top + cell.h, width: cell.w, height: cell.h });
    if (ctl.live && ctl.describe) ctl.live.textContent = ctl.describe(cell);
  };
  const hide = () => { tipHide(); const st = ctl.state(); if (st) st.focusRect.style.display = 'none'; };
  box.addEventListener('focus', () => { if (box.matches(':focus-visible')) move(0, 0); });
  box.addEventListener('blur', hide);
  box.addEventListener('keydown', e => {
    // Only the grid itself takes these keys: nothing inside it is focusable, and a key from anywhere else is not ours.
    if (e.target !== box || e.altKey || e.ctrlKey || e.metaKey) return;
    const m = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Home: [0, -999], End: [0, 999] }[e.key];
    if (m) { e.preventDefault(); move(m[0], m[1]); return; }
    if (e.key === 'Enter' || e.key === ' ') {
      const cell = cellAt(ctl.state());
      if (cell) { e.preventDefault(); hide(); ctl.onOpen(cell.s); }
    }
  });
  return { move, hide };
}

/* =====================================================================
   6. Example agentic session strip
   data: { title (Node|string), items: [{ key, file, eco, service, present, group, href }], href, linkText }
   ===================================================================== */
export function renderSessionStrip(host, data) {
  const groups = ['aligned_core', 'aligned_context', 'downstream'];
  const row = el('div', { class: 'ex-row' });
  groups.forEach((gname, gi) => {
    const items = data.items.filter(it => it.group === gname);
    if (!items.length) return;
    if (row.childNodes.length) row.append(el('span', { class: 'ex-arrow', 'aria-hidden': 'true' }, icon('chev')));
    const grp = el('div', { class: 'ex-grp', role: 'group', 'aria-label': gname === 'aligned_core' ? 'Aligned core files' : gname === 'aligned_context' ? 'Context helper files' : 'Downstream files' });
    items.forEach(it => {
      const e = it.present === false ? 'missing' : normEco(it.eco);
      const what = it.present === false ? 'not written' : e === 'unknown' ? 'no provider signal' : `${ecoName(it.eco)}${it.service ? ', ' + it.service : ''}`;
      const sq = el('a', { class: 'ex-sq', href: it.href, 'aria-label': `${it.key} ${it.file}: ${what}. Open this file in the session` },
        el('i', { class: 'fill ' + (e === 'missing' ? 'miss' : 'bg-' + ecoCls(e)) }), el('b', { text: it.key }));
      bindTip(sq, () => [th(e === 'missing' ? null : e, `${it.key} · ${it.file}`), tv(e === 'missing' ? 'Not written' : ecoName(it.eco)),
        tl(it.present === false ? 'the model did not write this file' : e === 'unknown' ? 'no provider signal' : (it.service || '')), tl('Open this file in the session')]);
      grp.append(sq);
    });
    row.append(grp);
  });
  put(host,
    el('p', { class: 'ex-h' }, data.title),
    row,
    el('a', { class: 'ex-link', href: data.href }, data.linkText || 'Open this session', icon('arrow')));
  return host;
}

/* =====================================================================
   7. Caption data: controls missing from part of an agentic run
   A control's sessions enter the matched baseline of their scenario even when they wrote no file (the missing
   aligned-core files count as outputs without a provider), so a control drops out of a scenario's baseline only
   where it has no session at all. `planned` is the largest session count of any model in the run.
   ===================================================================== */
export async function shortControls(api, run, models, controls) {
  const ids = (models || []).filter(Boolean);
  if (!run || !ids.length) return [];
  const totals = await Promise.all(ids.map(id => api.results({ run, model: id, limit: 1 }).then(d => (d && d.total) || 0)));
  const planned = Math.max(0, ...totals);
  const short = ids.map((id, i) => ({ id, n: totals[i] })).filter(x => (controls || []).includes(x.id) && x.n < planned);
  return Promise.all(short.map(x => (x.n
    ? api.results({ run, model: x.id, limit: x.n }).then(d => ((d && d.results) || []).map(rec => rec.scenario_id))
    : Promise.resolve([])).then(list => ({ ...x, planned, scenarios: [...new Set(list.filter(Boolean))].sort() }))));
}
