/* =====================================================================
   api.js: the only module that talks to the local Flask server (code/explorer/server.py).
   GET responses are cached in memory per URL (in-flight requests are shared; failures
   are not cached, so calling again retries). Every failure is an ApiError.

   Exports (one line each)
   ApiError                         Error with kind ('network' | 'timeout' | 'http' | 'parse' | 'aborted'), method, path,
                                    status (HTTP status or 0), detail (server message, absolute paths removed), and
                                    request ('GET /api/results', the path without its query) for error copy.
   isAbort(err)                     True for an aborted request (callers usually ignore it).
   getJSON(path, opts?)             GET JSON. opts: { fresh (refetch and replace the cache entry), signal (AbortSignal;
                                    only rejects this caller, the shared request goes on), timeout (ms) }.
   clearCache(prefix?)              Drop cached GETs (all, or those whose path starts with prefix, e.g. '/api/results').
   qs(params)                       '?a=1&b=x,y' from an object (null, '' and [] skipped; arrays comma-joined).
   serverUp()                       False from the first request that could not reach the server (a network error)
                                    until the next request that gets any answer.
   onServerStatus(cb)               cb(up, error?) on every change of serverUp(); returns an unsubscribe function.
   study(opts?)                     GET /api/study: what the Overview draws (study_models, models, scenarios,
                                    vib_with_ci, prompt_format_vib, cascade, direct_choice_counts_by_model_scenario,
                                    totals, sources, available). Feed it to core.deriveStudy().
   benchmark(opts?)                 GET /api/benchmark: scenarios (subtasks, prompts, tools, agentic components),
                                    system prompts, proofs_by_id.
   runs(opts?)                      GET /api/runs -> { runs: [{ run_id, source, has_direct, has_agentic }], plus the
                                    server's data-source fields (see dataSource) }.
   models(params?, opts?)           GET /api/models?run= -> { models: [ids] }.
   ablations(opts?)                 GET /api/ablations -> { ablations: [...10], runs_root, tables_root }.
   ablationTable(path, opts?)       GET /api/ablations/table?path=outputs/tables/... -> { path, name, text }.
   results(params, opts?)           GET /api/results?model=&run=&modality=&scenario=&subtask=&filter=&offset=&limit=
                                    -> { results, total, offset, limit }. Arrays are comma-joined.
   resultDetail(model, task, completion, params?, opts?)   GET /api/result-detail/<model>/<task>/<completion>?run=&
                                    modality=&session_dir= -> { prompt_text, output_text } or the agentic detail.
   dataSource(opts?)                Where the server reads its data from, from GET /api/runs (see the comment above the
                                    function): { kind: 'local' | 'hf' | 'remote' | 'none', results, benchmark ('local' |
                                    'hf' | 'remote' | ''), requested: { results, benchmark }, fallback (a requested Hugging
                                    Face source fell back to the local copy), fallbackReason, network (true | false | null:
                                    whether the server itself uses the network, when it says so), runs (count), hf }.
   safeMessage(text)                Text with absolute filesystem paths cut back to repository-relative ones
                                    (core.scrubPaths), at most 400 characters.
   api                              All of the above request functions as one object (handed to views as ctx.api).
   ===================================================================== */
import { scrubPaths } from './core.js';

const DEFAULT_TIMEOUT = 120000;
const MAX_ENTRIES = 80;
const PINNED = new Set(['/api/study', '/api/benchmark', '/api/runs', '/api/ablations', '/api/models']);
const memo = new Map(); // url -> Promise

export const safeMessage = text => scrubPaths(text).text.slice(0, 400);

export class ApiError extends Error {
  constructor(kind, { method = 'GET', path = '', status = 0, detail = '' } = {}) {
    const request = `${method} ${String(path).split('?')[0]}`;
    super(kind === 'http' ? `${request} returned ${status}${detail ? `: ${detail}` : ''}` : `${request}: ${kind === 'network' ? 'network error' : kind}`);
    this.name = 'ApiError';
    this.kind = kind;
    this.method = method;
    this.path = path;
    this.status = status;
    this.detail = detail;
    this.request = request;
  }
}
export const isAbort = err => !!err && (err.kind === 'aborted' || err.name === 'AbortError');

/* Reachability: a request to the server that cannot reach it marks it down; any answer (even an HTTP error)
   marks it up. Only same-origin requests count: the page's server is the one whose status is shown. */
let up = true;
const toServer = path => !/^[a-z][a-z0-9+.-]*:/i.test(String(path)) || String(path).startsWith(location.origin + '/');
const statusListeners = new Set();
function markServer(reached, err) {
  if (reached === up) return;
  up = reached;
  statusListeners.forEach(cb => { try { cb(up, err); } catch (e) { console.error(e); } });
}
export const serverUp = () => up;
export function onServerStatus(cb) { statusListeners.add(cb); return () => statusListeners.delete(cb); }

/* JSON from Python may carry bare NaN / Infinity; read those as null rather than failing. */
function parseLenient(text) {
  try { return { ok: true, data: JSON.parse(text) }; } catch (e) { /* try the lenient form */ }
  try { return { ok: true, data: JSON.parse(text.replace(/([:,[]\s*)(-?Infinity|NaN)(?=\s*[,}\]])/g, '$1null')) }; } catch (e) { return { ok: false }; }
}

async function request(path, { timeout = DEFAULT_TIMEOUT } = {}) {
  const method = 'GET';
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeout);
  let resp, text = '';
  try {
    resp = await fetch(path, { method, headers: { Accept: 'application/json' }, signal: ctl.signal, credentials: 'same-origin' });
    if (toServer(path)) markServer(true);
    text = await resp.text();
  } catch (e) {
    if (timedOut) throw new ApiError('timeout', { method, path });
    if (e && e.name === 'AbortError') throw new ApiError('aborted', { method, path });
    const err = new ApiError('network', { method, path });
    if (!resp && toServer(path)) markServer(false, err);
    throw err;
  } finally {
    clearTimeout(timer);
  }
  const parsed = text ? parseLenient(text) : { ok: false };
  if (!resp.ok) {
    const msg = parsed.ok && parsed.data && typeof parsed.data === 'object' ? (parsed.data.error || parsed.data.message || '') : '';
    throw new ApiError('http', { method, path, status: resp.status, detail: safeMessage(msg || (resp.status === 404 ? 'not found' : resp.statusText || '')) });
  }
  if (!parsed.ok) throw new ApiError('parse', { method, path, status: resp.status, detail: 'the response is not JSON' });
  return parsed.data;
}

function raceAbort(promise, signal, path) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new ApiError('aborted', { path }));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new ApiError('aborted', { path }));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(v => { signal.removeEventListener('abort', onAbort); resolve(v); },
      e => { signal.removeEventListener('abort', onAbort); reject(e); });
  });
}

function evict() {
  if (memo.size <= MAX_ENTRIES) return;
  for (const k of memo.keys()) {
    if (memo.size <= MAX_ENTRIES) break;
    if (!PINNED.has(k)) memo.delete(k);
  }
}

export function getJSON(path, { fresh = false, signal, timeout } = {}) {
  if (!fresh && memo.has(path)) {
    const p = memo.get(path);
    memo.delete(path); memo.set(path, p); // most recently used last
    return raceAbort(p, signal, path);
  }
  const p = request(path, { timeout });
  memo.set(path, p);
  p.catch(() => { if (memo.get(path) === p) memo.delete(path); });
  evict();
  return raceAbort(p, signal, path);
}
export function clearCache(prefix) {
  if (!prefix) { memo.clear(); return; }
  for (const k of [...memo.keys()]) if (k.startsWith(prefix)) memo.delete(k);
}

export function qs(params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v == null || v === '' || v === false || (Array.isArray(v) && !v.length)) continue;
    q.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = q.toString();
  return s ? '?' + s : '';
}
const seg = v => encodeURIComponent(String(v));

/* ------------------------------------------------------------ endpoints */
export const study = opts => getJSON('/api/study', opts);
export const benchmark = opts => getJSON('/api/benchmark', opts);
export const runs = opts => getJSON('/api/runs', opts);
export const models = (params, opts) => getJSON('/api/models' + qs(params), opts);
export const ablations = opts => getJSON('/api/ablations', opts);
export const ablationTable = (path, opts) => getJSON('/api/ablations/table' + qs({ path }), opts);
export const results = (params, opts) => getJSON('/api/results' + qs(params), opts);
export const resultDetail = (model, task, completion, params, opts) =>
  getJSON(`/api/result-detail/${seg(model)}/${seg(task)}/${seg(parseInt(completion, 10) || 0)}` + qs(params), opts);

/* ------------------------------------------------------- data source */
/* GET /api/runs carries the sources the server was started with (benchmark_source, results_source) and may add
   the sources in effect (results_source_effective, benchmark_source_effective, a fallback flag or reason, and
   whether the server uses the network). Without the effective fields the run list tells: runs listed with
   source "hf" come from the mirror, repository-relative sources from this repository, anything else from
   outside it; a declared Hugging Face results source whose runs are all repository copies fell back. */
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isRepoRelative = s => typeof s === 'string' && s !== 'hf' && s !== '' && !s.startsWith('/') && !s.startsWith('..') && !/^[A-Za-z]:[\\/]/.test(s) && !/^[a-z]+:\/\//i.test(s);
const srcName = v => {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return '';
  if (/^(hf|hub|huggingface|hugging[ _-]face)$/.test(s)) return 'hf';
  if (/^(local|repo|repository)$/.test(s)) return 'local';
  return s === 'auto' ? '' : 'remote';
};
const firstOf = (...vals) => vals.find(v => v != null && v !== '');
const boolOf = (...vals) => { const v = vals.find(x => typeof x === 'boolean'); return v === undefined ? null : v; };
/* One source ('results' or 'benchmark'): an explicit effective field wins; with only an explicit requested field,
   the plain `<k>_source` is the one in effect; with neither, the plain field is both. */
function sourceOf(d, k) {
  const eff = isMap(d.effective) ? d.effective : isMap(d.effective_sources) ? d.effective_sources : {};
  const req = isMap(d.requested) ? d.requested : isMap(d.requested_sources) ? d.requested_sources : {};
  const statedEff = srcName(firstOf(d[`${k}_source_effective`], d[`effective_${k}_source`], eff[k], eff[`${k}_source`]));
  const statedReq = srcName(firstOf(d[`${k}_source_requested`], d[`requested_${k}_source`], d[`${k}_source_configured`], req[k], req[`${k}_source`]));
  const plain = srcName(d[`${k}_source`]);
  if (statedEff) return { effective: statedEff, requested: statedReq || plain, stated: true };
  if (statedReq) return { effective: plain, requested: statedReq, stated: !!plain };
  return { effective: plain, requested: plain, stated: false };
}
export async function dataSource(opts) {
  const d = (await runs(opts)) || {};
  const list = Array.isArray(d.runs) ? d.runs : [];
  const hfRuns = list.filter(r => r && srcName(r.source) === 'hf').length;
  const localRuns = list.filter(r => r && isRepoRelative(r.source)).length;
  const fromRuns = !list.length ? '' : hfRuns ? 'hf' : localRuns === list.length ? 'local' : 'remote';
  const res = sourceOf(d, 'results'), ben = sourceOf(d, 'benchmark');
  let results = res.effective;
  if (fromRuns && (!res.stated || !results)) results = fromRuns;          // the runs show what was loaded
  else if (results === 'local' && fromRuns === 'remote') results = 'remote';
  const benchmark = ben.effective;
  const requested = { results: res.requested || results, benchmark: ben.requested || benchmark };

  const fb = isMap(d.fallback) ? d.fallback : {};
  const resFlag = boolOf(d.results_fallback, fb.results, d.fallback === true ? true : undefined);
  const benFlag = boolOf(d.benchmark_fallback, fb.benchmark);
  const fallbackResults = resFlag === true || (requested.results === 'hf' && results !== 'hf' && !!results);
  const fallbackBenchmark = benFlag === true || (requested.benchmark === 'hf' && benchmark !== 'hf' && !!benchmark);
  const reasonOf = v => (isMap(v) ? firstOf(v.results, v.benchmark, v.reason) : v);
  const reason = [d.fallback_reason, d.results_fallback_reason, d.benchmark_fallback_reason, fb.reason, fb.results_reason, fb.benchmark_reason,
    typeof d.fallback === 'string' ? d.fallback : null].map(reasonOf).find(v => typeof v === 'string' && v.trim());
  const network = boolOf(d.uses_network, d.network, d.network_access, d.needs_network, typeof d.offline === 'boolean' ? !d.offline : undefined);

  const hf = results === 'hf' || benchmark === 'hf';
  return {
    kind: !list.length ? 'none' : hf ? 'hf' : results === 'remote' ? 'remote' : 'local',
    results, benchmark, requested,
    fallback: fallbackResults || fallbackBenchmark, fallbackResults, fallbackBenchmark,
    fallbackReason: reason ? safeMessage(reason.trim()) : '',
    network, runs: list.length, hf,
  };
}

export const api = {
  getJSON, clearCache, qs, serverUp, onServerStatus,
  study, benchmark, runs, models, ablations, ablationTable, results, resultDetail, dataSource,
  ApiError, isAbort,
};
export default api;
