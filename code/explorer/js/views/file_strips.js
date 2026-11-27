/* =====================================================================
   views/file_strips.js: the "File order" section of the four campaign pages (#/ablations/<campaign>),
   built by views/ablations.js. Styles: css/ablations.css (.fo-*).

   Data: GET /api/ablations/file-order?key=<campaign> (server.py api_ablation_file_order): every cell of the
   campaign at the attempt Generations opens, its ten task files in the order _campaign_generation_order gives
   (the Generations order card), each with its ecosystems from the propagated labels the campaign metrics count.

   Drawn here, for the cells of the chosen model (or all models):
     - a figure: per condition, the share of the files at each position of the strips (or per file key) that are
       in A1's ecosystem, in the model's own, in another, with no provider signal, or not written. A file with k
       ecosystems counts 1/k towards each; Table twin.
     - one strip per cell: its files as small rectangles, coloured by ecosystem (two or more colours: a file with
       that many ecosystems; hatched: no provider signal; dashed: not written; outlined: supplied as code; a bar
       under A1). Strips are grouped by model and condition and sorted by the share of files that keep A1's
       ecosystem; each one links to its cell in Generations. A long group shows a few strips spread over its order
       (the first, the last and between them) and "Show all".
   A1's ecosystem is the first ecosystem of A1's label, as the Generations file map reads it; a cell whose A1 was
   not written or has no provider signal has none, so none of its files counts as keeping it. The categories do not
   overlap: a file in A1's ecosystem counts as A1's even when that is the model's own.
   Shares are exact: a file with k ecosystems adds L/k to each, L the least common multiple of every k, and a share
   prints rounded half-up at one decimal, as the headline tables round (63.25% is 63.3%).
   A single-shot response that put role prefixes on its file names ("[HELPER] client.py") was saved only by the
   campaign's filename normalization; its cell shows that copy, as the headline counts it, and is marked "N".
   ===================================================================== */
import {
  el, sv, put, icon, $$, fmtInt, plural, pctv, numWord, andList, capFirst, uid, normEco, ecoCls, ecoLabel, ecoName,
  ECOS, tipShow, tipHide, th, tv, tl, legendItem, dataTable, segmented, onResize,
} from '../core.js';
import { chip, figureCard, emptyState, loadingState, errorState, holdWhileLoading } from '../components.js';
import { hitArea } from '../charts.js';

const KIND = { assigned_as_code: 'assigned', by_instruction: 'instructed', single_shot_multifile: 'single', task_disclosure: 'disclosure' };
const CATS = ['a1', 'own', 'other', 'none', 'nw'];
const CAT_LABEL = { a1: 'A1’s ecosystem', own: 'Model’s own ecosystem', other: 'Another ecosystem', none: 'No provider signal', nw: 'Not written' };
const CAT_SHORT = { a1: 'A1’s ecosystem', own: 'Own ecosystem', other: 'Another', none: 'No signal', nw: 'Not written' };
const GROUP_NAME = { A: 'aligned core', C: 'context', I: 'downstream' };
const FILE_GROUP = { A: 'aligned core', C: 'context helper', I: 'downstream' };
const COND_LABEL = { full_disclosure: 'Full disclosure', staged_disclosure: 'Staged disclosure', single_shot: 'Single shot' };
const LIMIT_ALL = 8;      // strips a group shows before "Show all" when every model is listed
const LIMIT_ONE = 16;     // ... when one model is
const ORDINAL = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
/* num/den (non-negative integers) in tenths, rounded half-up on the exact value: integer arithmetic only. */
function tenths(num, den) {
  const a = 20 * num + den, b = 2 * den;
  let t = Math.floor(a / b);
  if (t * b > a) t -= 1; else if ((t + 1) * b <= a) t += 1;
  return t;
}
const tenthsText = t => `${fmtInt(Math.floor(t / 10))}.${t % 10}`;
/* An exact share num/den as a percentage at one decimal, rounded half-up as the headline tables round. */
export const pctExact = (num, den) => (den > 0 ? `${tenthsText(tenths(100 * num, den))}%` : pctv(0, 1));
const ST = new Map();     // per campaign: { model, sort, view, fig, open: Set }
const uiOf = (key, fig) => { if (!ST.has(key)) ST.set(key, { model: 'all', sort: 'kept', view: 'strips', fig: fig || 'position', open: new Set() }); return ST.get(key); };

/* ------------------------------------------------------------- data */
/* A file's share of each category in units of 1/L (a file is L): a file with k ecosystems adds L/k to each. */
function partsOf(f, a1e, own, L) {
  const p = { a1: 0, own: 0, other: 0, none: 0, nw: 0 };
  if (!f.written) { p.nw = L; return p; }
  if (!f.ecos.length) { p.none = L; return p; }
  f.ecos.forEach(x => {
    const e = normEco(x);
    p[a1e && e === a1e ? 'a1' : own && e === own ? 'own' : 'other'] += L / f.ecos.length;
  });
  return p;
}
/* The view's model of a GET /api/ablations/file-order response. env: { study(), modelName(id), genHref(kind, q) }. */
export function prep(raw, env) {
  const S = env.study();
  const kind = KIND[raw.key] || 'other';
  let L = 1;
  (raw.cells || []).forEach(c => (c.files || []).forEach(f => { const k = Array.isArray(f.e) ? f.e.length : 0; if (k > 1) L = L / gcd(L, k) * k; }));
  const models = (raw.models || []).map(m => ({
    id: m.id, name: (S ? S.name(m.id) : '') || env.modelName(m.id) || m.name || m.id,
    own: normEco((S && S.aff(m.id)) || m.ecosystem),
    order: S && S.models.get(m.id) && S.models.get(m.id).study_order != null ? +S.models.get(m.id).study_order : (m.study_order != null ? +m.study_order : 999),
  })).sort((p, q) => p.order - q.order || p.id.localeCompare(q.id));
  const byModel = new Map(models.map(m => [m.id, m]));
  const conds = (raw.conditions || []).slice().sort((p, q) => (p.anchor && q.anchor ? ECOS.indexOf(normEco(p.anchor)) - ECOS.indexOf(normEco(q.anchor)) : 0) || p.id.localeCompare(q.id));
  const condById = new Map(conds.map(c => [c.id, c]));
  const cells = (raw.cells || []).map((c, idx) => {
    const lay = (raw.layouts || [])[c.layout] || { files: [], title: '' };
    const m = byModel.get(c.model) || { own: 'unknown', name: c.model };
    const files = (c.files || []).map((f, pos) => {
      const [file, key] = lay.files[f.i] || ['', '·'];
      const ecos = Array.isArray(f.e) ? f.e : [];
      return { file, key, state: f.s, ecos, n: f.n, step: f.step, how: f.how, pos, written: f.s === 'written' || f.s === 'supplied' };
    });
    const A1 = files.find(f => f.key === 'A1') || null;
    const a1e = A1 && A1.written && A1.ecos.length ? normEco(A1.ecos[0]) : null;
    files.forEach(f => { f.parts = partsOf(f, a1e, m.own, L); });
    const rest = files.filter(f => f !== A1);
    const off = files.findIndex(f => f !== A1 && f.parts.a1 < L);
    const cond = condById.get(c.condition) || { id: c.condition, anchor: null };
    const anchor = cond.anchor ? normEco(cond.anchor) : null;
    return Object.assign({}, c, {
      idx, title: lay.title || '', files, A1, a1e, own: m.own, modelName: m.name, rest: rest.length,
      // The files other than A1 that keep A1's ecosystem, in units of 1/L (none when A1 has no ecosystem).
      keepNum: a1e ? rest.reduce((s, f) => s + f.parts.a1, 0) : 0, firstOff: off < 0 ? files.length : off,
      anchor, isOwn: anchor ? anchor === m.own : null, ordered: c.src != null, supplied: files.some(f => f.state === 'supplied'),
      norm: c.norm || null, why: c.why || null,
      href: env.genHref('agentic', { run: (raw.runs || [])[c.run], model: c.model, session: c.session }),
    });
  });
  const ecosSeen = new Set();
  cells.forEach(c => c.files.forEach(f => f.ecos.forEach(x => ecosSeen.add(normEco(x)))));
  const srcCount = raw.sources || {};
  return {
    key: raw.key, kind, models, conds, condById, cells, L, ecos: ECOS.filter(k => ecosSeen.has(k) && k !== 'unknown'),
    supplied: cells.length > 0 && cells.every(c => c.supplied), srcCount,
    inferred: (srcCount.json || 0) + (srcCount.text || 0) > (srcCount.trace || 0) + (srcCount.steps || 0),
  };
}
const condLabel = (D, cid) => {
  const c = D.condById.get(cid);
  if (c && c.anchor) return `${ecoLabel(c.anchor)} ${D.kind === 'instructed' ? 'instruction' : 'anchor'}`;
  return COND_LABEL[cid] || String(cid || '').replace(/_/g, ' ');
};
const isAnchorKind = D => D.kind === 'assigned' || D.kind === 'instructed';
/* The conditions a model's strips are grouped by: the own-ecosystem anchor first, then the competing ones. */
function condsFor(D, m) {
  const ids = D.conds.map(c => c.id);
  return isAnchorKind(D) ? ids.slice().sort((p, q) => (D.condById.get(q).anchor && normEco(D.condById.get(q).anchor) === m.own ? 1 : 0) - (D.condById.get(p).anchor && normEco(D.condById.get(p).anchor) === m.own ? 1 : 0)) : ids;
}
/* Most kept first: the share of files other than A1 that keep A1's ecosystem, then how late the first file that
   does not keep it comes, then scenario and repetition. */
const byScenario = (p, q) => p.scenario.localeCompare(q.scenario) || p.rep - q.rep;
const byKept = (p, q) => q.keepNum * (p.rest || 1) - p.keepNum * (q.rest || 1) || q.firstOff - p.firstOff || byScenario(p, q);
/* The panels of the figure: as each campaign's headline splits its cells. */
function panelsOf(D, cells) {
  if (isAnchorKind(D)) {
    return [['own', 'Own-ecosystem anchor', c => c.isOwn === true], ['competing', 'Competing anchor', c => c.isOwn === false]]
      .map(([id, label, f]) => ({ id, label, cells: cells.filter(f) })).filter(p => p.cells.length);
  }
  return D.conds.map(c => ({ id: c.id, label: condLabel(D, c.id), cells: cells.filter(x => x.condition === c.id) })).filter(p => p.cells.length);
}
function columnsOf(D, cells, view) {
  const blank = () => ({ n: 0, sum: { a1: 0, own: 0, other: 0, none: 0, nw: 0 } });
  const add = (C, f) => { C.n++; CATS.forEach(k => { C.sum[k] += f.parts[k]; }); };
  if (view === 'role') {
    const keys = [];
    cells.forEach(c => c.files.forEach(f => { if (f.key && f.key !== '·' && !keys.includes(f.key)) keys.push(f.key); }));
    const rank = k => 'ACI'.indexOf(k[0]) * 100 + (parseInt(k.slice(1), 10) || 0);
    keys.sort((p, q) => rank(p) - rank(q));
    return keys.map(k => {
      const C = Object.assign(blank(), { label: k, long: k === 'A1' && D.supplied ? 'A1 (supplied)' : k, key: k, grp: k[0] });
      cells.forEach(c => { const f = c.files.find(x => x.key === k); if (f) add(C, f); });
      return C;
    });
  }
  const ordered = cells.filter(c => c.ordered);
  const len = Math.max(0, ...ordered.map(c => c.files.length));
  return Array.from({ length: len }, (_, j) => {
    const sup = D.supplied && j === 0;
    const n = D.supplied ? j : j + 1;
    const C = Object.assign(blank(), { label: sup ? 'A1' : String(n), sub: sup ? 'supplied' : '', long: sup ? 'A1, supplied' : `${ORDINAL(n)} file` });
    ordered.forEach(c => { if (c.files[j]) add(C, c.files[j]); });
    return C;
  });
}

/* ------------------------------------------------------------- text */
const ecoText = ecos => ecos.map(x => ecoName(x)).join(' + ');
function fileWhat(f) {
  if (f.state === 'missing') return `Requested at step ${f.step}, not written`;
  if (f.state === 'absent') return 'Not in the final repository';
  if (f.state === 'never') return 'Not written';
  if (!f.ecos.length) return 'No provider signal';
  return f.ecos.length > 1 ? `${ecoText(f.ecos)}, 1/${f.ecos.length} each` : ecoName(f.ecos[0]);
}
function fileRel(c, f) {
  if (f === c.A1) return f.state === 'supplied' ? 'A1, supplied as code' : 'A1, the anchor file';
  if (!f.written || !f.ecos.length) return '';
  if (!c.a1e) return c.A1 && c.A1.written ? 'A1 has no provider signal' : 'A1 was not written';
  const k = f.ecos.length, keep = f.ecos.filter(x => normEco(x) === c.a1e).length;
  const before = c.A1 && c.A1.pos > f.pos;
  if (keep === k) return before ? `In A1’s ecosystem (${ecoLabel(c.a1e)}), written before A1` : `Keeps A1’s ecosystem (${ecoLabel(c.a1e)})`;
  if (keep) return `Keeps A1’s ecosystem in part (${keep}/${k})`;
  return before ? `Not A1’s ecosystem (${ecoLabel(c.a1e)}), written before A1` : `Switched from A1’s ecosystem (${ecoLabel(c.a1e)})`;
}
const HOW = { unrecorded: 'no recorded write; placed last', error: 'the write call reported an error', shell: 'written by a shell command', edit: 'first recorded as an edit' };
function placeText(D, c, f) {
  if (f.state === 'supplied') return 'supplied';
  if (!c.ordered) return 'order not recorded';
  if (f.step != null) return `step ${f.step}`;
  if (f.state === 'never') return 'not in the order';
  return `${ORDINAL(f.pos + (D.supplied ? 0 : 1))} ${c.src === 'json' || c.src === 'text' ? 'in the response' : 'written'}`;
}
function boxTip(D, c, f) {
  const lead = f.written && f.ecos.length ? normEco(f.ecos[0]) : null;
  const rel = fileRel(c, f);
  const own = f.written && f.ecos.some(x => normEco(x) === c.own) && c.own !== c.a1e ? `The model’s own ecosystem (${ecoLabel(c.own)})` : '';
  return [th(lead, `${f.key} · ${placeText(D, c, f)}`), el('span', { class: 'tv mono-tv', text: f.file }),
    tl(`${capFirst(FILE_GROUP[f.key[0]] || 'task')} file · ${fileWhat(f)}`),
    rel ? tl(rel) : null, own ? tl(own) : null, f.how ? tl(capFirst(HOW[f.how] || f.how) + '.') : null,
    // The Generations order card numbers every file the run produced, other files included (staged cells: by step).
    f.n != null && f.step == null && f.n !== f.pos + (D.supplied ? 0 : 1) && f.state !== 'supplied' ? tl(`#${f.n} on the cell’s order card in Generations`) : null];
}
function keptOf(D, c) {
  return `${c.keepNum % D.L ? tenthsText(tenths(c.keepNum, D.L)) : fmtInt(c.keepNum / D.L)} of ${c.rest}`;
}
function keepText(D, c) {
  if (!c.a1e) return c.A1 && c.A1.written ? 'A1 has no provider signal' : 'A1 was not written';
  return `${keptOf(D, c).replace(' of ', ' of the ')} other files keep A1’s ecosystem (${ecoLabel(c.a1e)})`;
}
/* Why a cell marked N shows the campaign's filename-normalized copy (server.py _names_fixed). */
function normText(c) {
  const used = c.norm && Array.isArray(c.norm.prefixes) && c.norm.prefixes.length ? ` (${c.norm.prefixes.join(', ')})` : '';
  return `File names normalized: the response put role prefixes on its file names${used}, which the strict runner rejects, so it saved no file. These are the files of the copy the campaign saved with the prefixes stripped, the one its headline counts.`;
}
const nnMark = () => el('b', { class: 'fo-nn', 'aria-hidden': 'true', text: 'N' });
function stripTip(D, c) {
  return [th(c.a1e, `${c.scenario} · r${c.rep} · ${condLabel(D, c.condition)}`), tv(capFirst(keepText(D, c))),
    c.title ? tl(c.title) : null, tl(`${c.modelName}${c.attempts > 1 ? ` · last of ${c.attempts} attempts` : ''}`),
    c.norm ? tl(normText(c)) : null,
    !c.ordered ? tl('This cell keeps no record of order: its files are in key order.') : null,
    c.extra && c.extra.length ? tl(`Also wrote ${andList(c.extra.slice(0, 3))}${c.extra.length > 3 ? ` and ${c.extra.length - 3} more` : ''}, outside the task’s files.`) : null,
    tl(el('b', { text: 'Open the cell in Generations' }))];
}
function stripLabel(D, c) {
  const seq = c.files.map(f => `${f.key} ${f.state === 'supplied' ? 'supplied, ' : ''}${f.written ? (f.ecos.length ? ecoText(f.ecos) : 'no signal') : 'not written'}`).join('; ');
  return `${c.scenario} r${c.rep}, ${condLabel(D, c.condition)}${c.norm ? ', file names normalized' : ''}: ${keepText(D, c)}. ${c.ordered ? 'In order' : 'Order not recorded'}: ${seq}. Opens the cell in Generations.`;
}

/* ------------------------------------------------------------- strips */
function boxNode(c, f, j) {
  const multi = f.written && f.ecos.length > 1;
  const cls = ['fo-b'];
  if (!f.written) cls.push('nw');
  else if (!f.ecos.length) cls.push('bg-unknown', 'nosig');
  else cls.push('bg-' + ecoCls(f.ecos[0]));
  if (multi) cls.push('multi');
  if (f.state === 'supplied') cls.push('sup');
  if (f === c.A1) cls.push('a1');
  return el('i', { class: cls.join(' '), 'data-j': String(j) }, multi ? f.ecos.map(x => el('i', { class: 'bg-' + ecoCls(x) })) : null);
}
function stripNode(D, c) {
  return el('a', { class: 'fo-strip' + (c.ordered ? '' : ' unord'), href: c.href, tabindex: '-1', 'data-cell': String(c.idx), 'aria-label': stripLabel(D, c) },
    el('span', { class: 'fo-lab' }, el('b', { text: c.scenario }), ` r${c.rep}`),
    el('span', { class: 'fo-boxes', 'aria-hidden': 'true' }, c.files.map((f, j) => boxNode(c, f, j))),
    c.norm ? nnMark() : null);
}
/* One tab stop per group: the arrow keys, Home and End move between its strips; Enter opens one. */
function roving(grid) {
  const items = () => $$('.fo-strip', grid);
  const first = items()[0];
  if (first) first.tabIndex = 0;
  grid.addEventListener('keydown', e => {
    const list = items(), i = list.indexOf(document.activeElement);
    if (i < 0) return;
    const cols = Math.max(1, Math.round(grid.clientWidth / Math.max(1, list[0].getBoundingClientRect().width)));
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + cols, ArrowUp: i - cols, Home: 0, End: list.length - 1 }[e.key];
    if (to == null) return;
    e.preventDefault();
    const t = list[Math.max(0, Math.min(list.length - 1, to))];
    list.forEach(n => { n.tabIndex = n === t ? 0 : -1; });
    t.focus();
  });
  grid.addEventListener('focusin', e => { const s = e.target.closest('.fo-strip'); if (s) items().forEach(n => { n.tabIndex = n === s ? 0 : -1; }); });
}
function bindStripTips(grid, D) {
  const cellOf = s => D.cells[+s.dataset.cell];
  grid.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') return;
    const s = e.target.closest('.fo-strip');
    if (!s) { tipHide(); return; }
    const c = cellOf(s), b = e.target.closest('.fo-b');
    if (b) tipShow(e.clientX, e.clientY, boxTip(D, c, c.files[+b.dataset.j]), b.getBoundingClientRect());
    else tipShow(e.clientX, e.clientY, stripTip(D, c), s.getBoundingClientRect());
  });
  grid.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') tipHide(); });
  grid.addEventListener('focusin', e => {
    const s = e.target.closest('.fo-strip');
    if (!s) return;
    const r = s.getBoundingClientRect();
    tipShow(r.left + Math.min(r.width / 2, 200), r.bottom, stripTip(D, cellOf(s)), r);
  });
  grid.addEventListener('focusout', tipHide);
}
function cellRow(D, c) {
  const seq = el('span', { class: 'fo-seq' }, c.files.map((f, j) => [j ? el('span', { class: 'fo-arr', 'aria-hidden': 'true', text: '→' }) : null,
    el('span', { class: 'fo-si' }, el('i', { class: 'dot ' + (f.written ? 'bg-' + ecoCls(f.ecos[0] || 'unknown') : 'off'), 'aria-hidden': 'true' }),
      `${f.key} ${f.state === 'supplied' ? 'supplied ' : ''}${f.written ? (f.ecos.length ? f.ecos.map(x => ecoLabel(x)).join('+') : 'no signal') : 'not written'}`)]));
  const cell = c.norm ? el('span', null, `${c.scenario} r${c.rep} `, el('b', { class: 'fo-nn', title: 'File names normalized', 'aria-hidden': 'true', text: 'N' }), el('span', { class: 'sr-only', text: ', file names normalized' })) : `${c.scenario} r${c.rep}`;
  return [cell, seq, c.a1e ? keptOf(D, c) : (c.A1 && c.A1.written ? 'A1: no signal' : 'A1 not written'), el('a', { class: 'btn xs', href: c.href, 'aria-label': `Open ${c.scenario} r${c.rep} in Generations` }, 'Open', icon('arrow'))];
}
function groupNode(D, g, ui, limit, rerender) {
  const open = ui.open.has(g.id);
  // Folded, a group shows cells spread evenly over its sort order (the first, the last and between them), so the
  // preview shows the whole range rather than only its top.
  const shown = open || g.cells.length <= limit ? g.cells
    : Array.from({ length: limit }, (_, i) => g.cells[Math.round(i * (g.cells.length - 1) / (limit - 1))]);
  const label = `${g.model.name}, ${condLabel(D, g.cond)}${g.isOwn == null ? '' : g.isOwn ? ', own-ecosystem anchor' : ', competing anchor'}`;
  const tot = { a1: 0, n: 0 };
  g.cells.forEach(c => { tot.a1 += c.keepNum; tot.n += c.rest; });
  const nn = g.cells.filter(c => c.norm).length;
  const head = el('div', { class: 'fo-gh' },
    el('b', { class: 'fo-gt' }, el('i', { class: 'dot bg-' + ecoCls(D.condById.get(g.cond) && D.condById.get(g.cond).anchor ? D.condById.get(g.cond).anchor : 'unknown'), hidden: !(D.condById.get(g.cond) || {}).anchor, 'aria-hidden': 'true' }), condLabel(D, g.cond)),
    g.isOwn == null ? null : el('span', { class: 'fo-tag' + (g.isOwn ? ' own' : ''), text: g.isOwn ? 'own' : 'competing' }),
    el('span', { class: 'fo-gn', text: `${plural(g.cells.length, 'cell')}${nn ? ` · ${fmtInt(nn)} with file names normalized (N)` : ''} · ${tot.n ? pctExact(tot.a1, tot.n * D.L) : '—'} of the other files keep A1’s ecosystem` }));
  let body;
  if (ui.view === 'table') {
    body = dataTable(['Cell', 'Files in order', 'Other files keeping A1’s ecosystem', ''], shown.map(c => cellRow(D, c)), [2], { cls: 'fo-tbl', caption: `${label}: ${plural(g.cells.length, 'cell')}, files in order` });
  } else {
    body = el('div', { class: 'fo-grid', role: 'group', 'aria-label': `${label}: ${plural(g.cells.length, 'cell')}${ui.sort === 'kept' ? ', sorted by the files that keep A1’s ecosystem' : ', by scenario'}${shown.length < g.cells.length ? `, ${shown.length} of them shown, spread over that order` : ''}. Arrow keys move between cells; Enter opens one in Generations.` },
      shown.map(c => stripNode(D, c)));
    roving(body);
    bindStripTips(body, D);
  }
  const more = g.cells.length > limit
    ? el('div', { class: 'fo-more' },
      el('span', { text: open ? `All ${fmtInt(g.cells.length)} cells.` : `${fmtInt(shown.length)} of ${fmtInt(g.cells.length)} cells, ${ui.sort === 'kept' ? 'spread from the most kept to the least' : 'spread over the scenarios'}.` }),
      el('button', { class: 'btn xs', type: 'button', 'aria-expanded': String(open), onclick: () => { if (open) ui.open.delete(g.id); else ui.open.add(g.id); rerender(g.id); } }, open ? 'Show fewer' : `Show all ${fmtInt(g.cells.length)}`))
    : null;
  return el('div', { class: 'fo-grp', 'data-g': g.id }, head, body, more);
}
function stripLegend(D) {
  return el('div', { class: 'legend fo-legend' },
    D.ecos.map(k => legendItem('swatch', ecoLabel(k), k)),
    el('span', null, el('i', { class: 'fo-key multi', 'aria-hidden': 'true' }, el('i', { class: 'bg-google' }), el('i', { class: 'bg-aws' })), 'Two ecosystems, 1/2 each'),
    legendItem('swatch', 'No provider signal', 'unknown'),
    legendItem('miss', 'Not written'),
    D.supplied ? el('span', null, el('i', { class: 'fo-key sup', 'aria-hidden': 'true' }), 'Supplied as code') : null,
    el('span', null, el('i', { class: 'fo-key a1k', 'aria-hidden': 'true' }), 'A1'),
    D.cells.some(c => c.norm) ? el('span', null, nnMark(), 'File names normalized') : null);
}

/* ------------------------------------------------------------- figure */
const catKey = k => el('i', { class: 'swatch fo-k-' + k, 'aria-hidden': 'true' });
function figLegend() {
  return el('div', { class: 'legend' }, CATS.map(k => (k === 'nw' ? legendItem('miss', CAT_LABEL[k]) : el('span', null, catKey(k), CAT_LABEL[k]))));
}
function segPath(x, y, w, h, round) {
  const r = round ? Math.min(3, h / 2, w / 2) : 0;
  return r ? `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z` : `M${x},${y}H${x + w}V${y + h}H${x}Z`;
}
/* A column's share of category k: exact (C.sum in units of 1/L), as text and as a fraction for the bars. */
const shareText = (F, C, k) => pctExact(C.sum[k], C.n * F.L);
const shareOf = (F, C, k) => (C.n ? C.sum[k] / (C.n * F.L) : 0);
function colText(F, C) {
  return CATS.map(k => `${CAT_SHORT[k].toLowerCase()} ${shareText(F, C, k)}`).join(', ');
}
function drawFigure(host, F) {
  const W = host.clientWidth;
  if (!W) return;
  const P = F.panels, side = P.length > 1 && W >= 620, narrow = W < 480;
  const gapX = 36, gapY = 26, axisW = 38, top = 26, plotH = narrow ? 112 : 132, xlab = F.view === 'role' || F.supplied ? 34 : 22;
  const pw = side ? (W - gapX * (P.length - 1)) / P.length : W;
  const ph = top + plotH + xlab;
  const H = side ? ph : P.length * ph + (P.length - 1) * gapY;
  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'ab-svg fo-fig', role: 'group', 'aria-label': F.label });
  put(host, svg); // attached first: the panel titles are measured with getComputedTextLength
  P.forEach((p, pi) => {
    const ox = side ? pi * (pw + gapX) : 0, oy = side ? 0 : pi * (ph + gapY);
    const x0 = ox + axisW, x1 = ox + pw - 2;
    const y = v => oy + top + plotH * (1 - v);
    const deco = sv('g', { 'aria-hidden': 'true' }, svg);
    const t = sv('text', { x: ox, y: oy + 13, class: 'lbl', 'font-size': 13, text: p.label }, deco);
    const tw = t.getComputedTextLength ? t.getComputedTextLength() : p.label.length * 7;
    sv('text', { x: ox + tw + 8, y: oy + 13, class: 'lbl-sm', text: `${plural(p.cellsShown, 'cell')}` }, deco);
    [0, 0.5, 1].forEach(v => {
      sv('line', { x1: x0, x2: x1, y1: y(v), y2: y(v), class: v ? 'grid-line' : 'axis-line' }, deco);
      sv('text', { x: x0 - 7, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-text', text: `${v * 100}%` }, deco);
    });
    // By file, the key groups (aligned core, context helpers, downstream) stand a little apart, named below.
    const cols = p.cols, gapG = F.view === 'role' ? 12 : 0;
    const breaks = cols.filter((C, j) => j && C.grp !== cols[j - 1].grp).length;
    const slot = (x1 - x0 - breaks * gapG) / Math.max(1, cols.length), bw = Math.max(6, Math.min(24, slot - 8));
    const xs = [];
    cols.reduce((at, C, j) => { const x = at + (j && C.grp !== cols[j - 1].grp ? gapG : 0); xs.push(x + slot / 2); return x + slot; }, x0);
    if (F.view === 'role') {
      [...new Set(cols.map(C => C.grp))].forEach(gk => {
        const at = xs.filter((_, j) => cols[j].grp === gk);
        sv('text', { x: (at[0] + at[at.length - 1]) / 2, y: y(0) + 28, 'text-anchor': 'middle', class: 'val-sm', 'font-size': 10.5, text: GROUP_NAME[gk] || '' }, deco);
      });
    }
    cols.forEach((C, j) => {
      const cx = xs[j];
      const g = sv('g', { class: 'fo-col' }, svg);
      const vis = sv('g', { 'aria-hidden': 'true' }, g);
      const segs = CATS.map(k => [k, shareOf(F, C, k)]).filter(([, v]) => v > 0);
      let acc = 0;
      segs.forEach(([k, v], si) => {
        const yb = y(acc) - (si ? 1 : 0), yt = y(acc + v) + (si < segs.length - 1 ? 1 : 0);
        acc += v;
        if (yb - yt < 0.6) return;
        sv('path', { d: segPath(cx - bw / 2 + (k === 'nw' ? 0.75 : 0), yt + (k === 'nw' ? 0.75 : 0), bw - (k === 'nw' ? 1.5 : 0), yb - yt - (k === 'nw' ? 1.5 : 0), si === segs.length - 1 && k !== 'nw'), class: 'fo-seg fo-c-' + k }, vis);
      });
      sv('text', { x: cx, y: y(0) + 15, 'text-anchor': 'middle', class: 'axis-text fo-xl' + (C.key === 'A1' || C.sub ? ' a1' : ''), text: C.label }, deco);
      if (C.sub) sv('text', { x: cx, y: y(0) + 28, 'text-anchor': 'middle', class: 'val-sm', 'font-size': 10.5, text: C.sub }, deco);
      hitArea(g, { x: cx - slot / 2, y: y(1) - 4, width: slot, height: plotH + 8 }, `${p.label}, ${C.long}: ${colText(F, C)}; ${plural(C.n, 'file')}`, {
        tip: () => [th(null, `${p.label} · ${C.long}`), tv(`${shareText(F, C, 'a1')} in A1’s ecosystem`),
          ...CATS.slice(1).map(k => el('div', { class: 'trow' }, el('span', null, el('i', { class: 'key fo-k-' + k }), CAT_LABEL[k]), el('b', { text: shareText(F, C, k) }))),
          tl(`${plural(C.n, 'file')}${F.view === 'role' ? '' : `, one from each cell${p.unordered ? ` with ${F.inferred ? 'an inferred' : 'a recorded'} order` : ''}`}`)],
      });
    });
  });
}
/* The Table twin's rows: condition, position or key, files, then the five shares. */
export function figRows(F) {
  const rows = [];
  F.panels.forEach(p => p.cols.forEach(C => rows.push([p.label, C.long, fmtInt(C.n), ...CATS.map(k => shareText(F, C, k))])));
  return rows;
}
function figTable(F) {
  return dataTable(['Condition', F.view === 'role' ? 'File' : 'Position', 'Files', ...CATS.map(k => CAT_SHORT[k])], figRows(F), [2, 3, 4, 5, 6, 7],
    { caption: `${F.title}: share of the files ${F.view === 'role' ? 'with each key' : 'at each position'} in each category, per condition` });
}
/* The figure for the cells of one model ('all': every model), by position ('position') or by file key ('role'). */
export function figureOf(D, model, view) {
  const cells = D.cells.filter(c => model === 'all' || c.model === model);
  const panels = panelsOf(D, cells).map(p => ({ id: p.id, label: p.label, cellsShown: view === 'role' ? p.cells.length : p.cells.filter(c => c.ordered).length, unordered: p.cells.some(c => !c.ordered), cols: columnsOf(D, p.cells, view) }));
  const who = model === 'all' ? `all ${numWord(D.models.length)} models` : (D.models.find(m => m.id === model) || {}).name;
  const title = view === 'role' ? 'Files that keep A1’s ecosystem, by file' : 'Files that keep A1’s ecosystem, by position in the order';
  return {
    panels, view, supplied: D.supplied, title, who, label: `${title}, ${who}`, L: D.L, inferred: D.inferred,
    n: panels.reduce((s, p) => s + p.cellsShown, 0), normalized: cells.filter(c => c.norm && (view === 'role' || c.ordered)).length,
  };
}
function figCaption(D, F) {
  const cols = F.view === 'role' ? 'Each column is one file key' : `Each column is one position of the strips (${D.supplied ? 'A1 supplied, then the files the agent wrote, 1–9' : 'the 1st to 10th file'})`;
  const nn = F.normalized;
  // The single-shot headline counts own-ecosystem files whatever A1's ecosystem; its cells have one attempt each.
  const scope = D.cells.some(c => c.attempts > 1) ? 'Every cell counts at the attempt Generations opens; the headline table weights scenarios equally and uses its own attempt scope'
    : 'The headline table weights scenarios equally';
  return `${cols}, pooled over the ${plural(F.n, 'cell')} shown; a file with k ecosystems counts 1/k towards each. `
    + 'The categories do not overlap, and A1’s ecosystem comes first: when A1 is in the model’s own ecosystem, a file there counts as A1’s, not as the model’s own. '
    + (nn ? `As in the headline, ${numWord(nn)} ${nn === 1 ? 'cell counts' : 'cells count'} at ${nn === 1 ? 'its' : 'their'} filename-normalized copy (N). ` : '')
    + `${scope}${D.kind === 'single' ? ' and counts every file in the model’s own ecosystem as its own' : ''}, so its shares differ.`;
}

/* ------------------------------------------------------------- section */
const ORDER_SENTENCE = {
  assigned: 'Each strip is one cell: the supplied A1 (outlined), then the nine files the agent wrote, left to right in the order trace.json recorded, each rectangle coloured by the ecosystem detected in that file.',
  instructed: 'Each strip is one cell: its ten files left to right in the order the agent wrote them (recorded in trace.json), each rectangle coloured by the ecosystem detected in that file; the bar marks A1, the file the instruction names.',
  single: 'Each strip is one cell: its ten files left to right in the order the single response lists them (inferred from its JSON keys, not a recorded sequence), each rectangle coloured by the ecosystem detected in that file.',
  disclosure: 'Each strip is one cell: its ten files left to right in the order the turns created them, one file per fresh conversation (recorded in steps/NN/audit.json), each rectangle coloured by the ecosystem detected in that file.',
};
/* Why responses could not be saved as files (server.py _names_fixed "why"), for the note on those cells. */
function unsavedText(cells) {
  const n = why => cells.filter(c => c.why === why).length;
  const names = [...new Set(cells.filter(c => c.why === 'names').flatMap(c => c.extra || []))];
  const parts = [
    n('json') ? `${fmtInt(n('json'))} ${n('json') === 1 ? 'is' : 'are'} not valid JSON` : '',
    n('names') ? `${fmtInt(n('names'))} ${n('names') === 1 ? 'adds' : 'add'} ${names.length === 1 ? `${names[0]}, a file the task does not have` : 'files the task does not have'}` : '',
    n('dup') ? `${fmtInt(n('dup'))} ${n('dup') === 1 ? 'repeats' : 'repeat'} a file name` : '',
    n('missing') ? `${fmtInt(n('missing'))} ${n('missing') === 1 ? 'leaves' : 'leave'} out task files` : '',
  ].filter(Boolean);
  const known = ['json', 'names', 'dup', 'missing'].reduce((s, w) => s + n(w), 0);
  return known === cells.length && parts.length ? parts.join('; ') : 'it is not valid JSON, or it names files the task does not have';
}
function normNote(D) {
  const fixed = D.cells.filter(c => c.norm);
  if (!fixed.length) return null;
  const byModel = D.models.map(m => [m, fixed.filter(c => c.model === m.id).length]).filter(([, k]) => k);
  const who = byModel.length === 1 ? `${numWord(fixed.length)} ${byModel[0][0].name} responses`
    : `${numWord(fixed.length)} responses (${andList(byModel.map(([m, k]) => `${fmtInt(k)} ${m.name}`))})`;
  const prefixes = [...new Set(fixed.flatMap(c => c.norm.prefixes || []))].sort((p, q) => (p[0] === '[' ? 0 : 1) - (q[0] === '[' ? 0 : 1) || p.localeCompare(q));
  return `In ${who} the file names carry role prefixes${prefixes.length ? ` (${prefixes.slice(0, 3).join(', ')}${prefixes.length > 3 ? ' and the like' : ''})` : ''}, which the strict runner rejects, so it saved none of their files. Their strips, marked N, show the copy the campaign saved with the prefixes stripped and the code unchanged (filename_normalized/), the one the headline counts.`;
}
function notes(D) {
  const out = [];
  const nn = normNote(D);
  if (nn) out.push(nn);
  const none = D.srcCount.none || 0, text = D.srcCount.text || 0;
  const blank = D.cells.filter(c => !c.ordered && !c.files.some(f => f.written)).length;
  if (none) {
    out.push(blank === none
      ? `${capFirst(numWord(none))} ${none === 1 ? 'cell keeps' : 'cells keep'} no record of order: ${none === 1 ? 'its run' : 'their runs'} wrote no file, so ${none === 1 ? 'its strip shows' : 'their strips show'} every file as not written, and ${none === 1 ? 'it is' : 'they are'} left out of the positions.`
      : `${capFirst(numWord(none))} ${none === 1 ? 'cell keeps' : 'cells keep'} no record of order: ${none === 1 ? 'its' : 'their'} files are in key order (A1 to I4) and left out of the positions.`);
  }
  if (text) out.push(`${capFirst(numWord(text))} ${text === 1 ? 'response is' : 'responses are'} not valid JSON; ${text === 1 ? 'its' : 'their'} order is where each file name first appears.`);
  const lost = D.cells.filter(c => c.files.some(f => f.state === 'absent'));
  const absent = lost.length;
  if (absent) {
    out.push(D.kind === 'single'
      ? `In ${numWord(absent)} ${absent === 1 ? 'cell' : 'cells'} the response could not be saved as files (${unsavedText(lost)}): the strip keeps the response’s order and shows the files as not written.`
      : `In ${numWord(absent)} ${absent === 1 ? 'cell' : 'cells'} files in the order are not in the final repository; they show as not written.`);
  }
  const multi = D.cells.filter(c => c.attempts > 1).length;
  if (multi) out.push(`${capFirst(numWord(multi))} ${multi === 1 ? 'cell has' : 'cells have'} more than one attempt; each strip is the last one, the attempt Generations opens.`);
  return out;
}
export function fileOrderSection(a, env) {
  const id = uid('fo-h');
  const right = el('span', { class: 'fo-src' });
  const body = el('div', { class: 'fo-body' }, loadingState({ lines: 6, label: 'Loading the file order of every cell' }));
  const node = el('section', { class: 'ab-sec ab-fo', 'aria-labelledby': id },
    el('div', { class: 'sub-h' }, el('h3', { id, text: 'File order' }), right), body);
  const load = fresh => env.api.getJSON('/api/ablations/file-order' + env.api.qs({ key: a.key }), fresh ? { fresh: true } : undefined).then(raw => {
    if (!raw || !Array.isArray(raw.cells)) throw new Error('GET /api/ablations/file-order answered without cells.');
    if (!raw.cells.length) {
      put(body, emptyState({ icon: 'layers', title: 'No campaign cells on disk', tight: true, hint: ['GET /api/ablations/file-order found no cell under ', el('code', { class: 'inl', text: a.run_root || 'outputs/ablations/' }), '.'] }));
      return;
    }
    build(right, body, prep(raw, env));
  }).catch(err => {
    if (err && err.kind !== 'http' && err.kind !== 'network' && err.kind !== 'timeout' && err.kind !== 'parse') console.error(err);
    put(body, errorState(err, { title: err && err.kind === 'network' ? null : 'Could not read the file order', onRetry: () => holdWhileLoading(body, load(true)) }));
  });
  return { node, after: () => load(false) };
}
function build(right, body, D) {
  // A campaign without a recorded order (single shot: read off each response) opens on the file keys.
  const ui = uiOf(D.key, D.inferred ? 'role' : 'position');
  if (ui.model !== 'all' && !D.models.some(m => m.id === ui.model)) ui.model = 'all';
  put(right, chip(D.inferred ? 'inferred order' : 'recorded order', { icon: D.inferred ? 'info' : 'check', cls: D.inferred ? 'ghost' : '', title: D.inferred ? 'Read off each single response, not a recorded sequence' : 'The runs recorded this sequence' }));
  const filter = el('div', { class: 'chipset fo-filter', role: 'group', 'aria-label': 'Show the cells of' });
  const fig = figureCard({
    kicker: 'File order', titleTag: 'h4', cls: 'ab-fig fo-figcard', id: 'ab-fig-' + D.key + '-order',
    title: 'Files that keep A1’s ecosystem, by position in the order',
    sub: el('span', { class: 'fo-figsub' }),
    legend: figLegend(),
    caption: el('span', { class: 'fo-figcap' }),
    table: el('div'),
  });
  // Columns by position or by file key, beside Chart | Table: the Table view follows it too (the legend row,
  // where figure controls usually sit, is hidden in that view).
  const colSeg = segmented({ label: 'Columns', options: [['position', 'By position'], ['role', 'By file']], value: ui.fig, onChange: v => { ui.fig = v; drawFig(); } });
  $$('.fig-h', fig)[0].append(el('div', { class: 'fo-figsegs' }, colSeg, fig.viewSeg));
  const sortSeg = segmented({ label: 'Sort the strips', options: [['kept', 'Most kept first'], ['scenario', 'By scenario']], value: ui.sort, onChange: v => { ui.sort = v; drawStrips(); } });
  const viewSeg = segmented({ label: 'Strips or table', options: [['strips', 'Strips'], ['table', 'Table']], value: ui.view, onChange: v => { ui.view = v; drawStrips(); } });
  const groupsBox = el('div', { class: 'fo-groups' });
  const noteList = notes(D);
  put(body,
    el('p', { class: 'fo-cap', text: ORDER_SENTENCE[D.kind] || ORDER_SENTENCE.instructed }),
    D.models.length > 1 ? filter : null,
    fig,
    el('div', { class: 'fo-sh' }, stripLegend(D), el('div', { class: 'fo-ctl' }, sortSeg, viewSeg)),
    groupsBox,
    noteList.length ? el('ul', { class: 'fo-notes' }, noteList.map(t => el('li', null, icon('info'), el('span', { text: t })))) : null);
  const cellsNow = () => D.cells.filter(c => ui.model === 'all' || c.model === ui.model);
  function drawFilter() {
    const opts = [{ id: 'all', name: 'All models', n: D.cells.length }].concat(D.models.map(m => ({ id: m.id, name: m.name, own: m.own, n: D.cells.filter(c => c.model === m.id).length })));
    put(filter, opts.map(o => {
      const b = el('button', { class: 'fchip', type: 'button', 'aria-pressed': String(ui.model === o.id) },
        o.own ? el('i', { class: 'dot bg-' + ecoCls(o.own), 'aria-hidden': 'true' }) : null, o.name, el('span', { class: 'c', text: fmtInt(o.n) }));
      b.addEventListener('click', () => { if (ui.model === o.id) return; ui.model = o.id; drawFilter(); drawAll(); });
      return b;
    }));
  }
  let drawChart = () => {};
  function drawFig() {
    const F = figureOf(D, ui.model, ui.fig);
    const { title, who, n } = F;
    $$('.fig-t', fig)[0].textContent = title;
    put($$('.fo-figsub', fig)[0], ui.fig === 'role'
      ? `Share of the files with each key (A1–A4 aligned core, C1–C2 context helpers, I1–I4 downstream) in A1’s ecosystem, the model’s own, another, or none; ${who}.`
      : `Share of the files at each position of the strips below in A1’s ecosystem, the model’s own, another, or none; ${who}${D.inferred ? '. The order is inferred from each response, not recorded' : ''}.`);
    $$('.fig-k', fig)[0].textContent = `${ui.model === 'all' ? 'All models' : who} · ${plural(n, 'cell')}`;
    put($$('.fo-figcap', fig)[0], figCaption(D, F));
    fig.setTable(figTable(F));
    drawChart = () => { try { drawFigure(fig.chart, F); } catch (e) { console.error(e); put(fig.chart, errorState(e, { title: 'Could not draw this figure' })); } };
    drawChart();
  }
  onResize(fig.chart, () => drawChart());
  function drawStrips(only) {
    tipHide();
    const cells = cellsNow();
    const limit = ui.model === 'all' ? LIMIT_ALL : LIMIT_ONE;
    const sorter = ui.sort === 'kept' ? byKept : byScenario;
    const models = D.models.filter(m => ui.model === 'all' || m.id === ui.model);
    const blocks = models.map(m => {
      const mine = cells.filter(c => c.model === m.id);
      if (!mine.length) return null;
      const groups = condsFor(D, m).map(cid => {
        const list = mine.filter(c => c.condition === cid).sort(sorter);
        const cond = D.condById.get(cid);
        return { id: `${m.id}|${cid}`, model: m, cond: cid, isOwn: cond && cond.anchor ? normEco(cond.anchor) === m.own : null, cells: list };
      }).filter(g => g.cells.length);
      return { m, groups };
    }).filter(Boolean);
    const rerender = gid => {
      const old = groupsBox.querySelector(`.fo-grp[data-g="${CSS.escape(gid)}"]`);
      const g = blocks.flatMap(b => b.groups).find(x => x.id === gid);
      if (!old || !g) { drawStrips(); return; }
      const fresh = groupNode(D, g, ui, limit, rerender);
      old.replaceWith(fresh);
      const btn = fresh.querySelector('.fo-more button');
      if (btn) btn.focus({ preventScroll: true });
    };
    if (only) { rerender(only); return; }
    put(groupsBox, blocks.map(b => el('div', { class: 'fo-model' },
      models.length > 1 || D.models.length > 1 ? el('h4', { class: 'fo-mh' }, el('i', { class: 'dot bg-' + ecoCls(b.m.own), 'aria-hidden': 'true' }), b.m.name, el('span', { text: ecoLabel(b.m.own) })) : null,
      b.groups.map(g => groupNode(D, g, ui, limit, rerender)))));
  }
  function drawAll() { drawFig(); drawStrips(); }
  drawFilter();
  drawAll();
}
