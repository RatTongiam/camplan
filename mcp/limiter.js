import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.join(__dirname, 'worker.js');

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const WIN_10M_MS = 10 * 60 * 1000;
const WIN_DAY_MS = 24 * 60 * 60 * 1000;
const MAX_10M = 20;
const MAX_DAY = 100;
const MAX_QUEUE_WAITING = 4;
export const PLAN_BUDGET_S = Math.max(1, parseFloat(process.env.PLAN_BUDGET_S) || 15);
export const COMPARE_TOTAL_BUDGET_S = Math.max(1, parseFloat(process.env.COMPARE_TOTAL_BUDGET_S) || 40);
export const DEFAULT_TIMEOUT_MS = PLAN_BUDGET_S * 1000;

export function createLimiter({ maxQueue = MAX_QUEUE_WAITING, timeoutMs = DEFAULT_TIMEOUT_MS, compareTotalMs = COMPARE_TOTAL_BUDGET_S * 1000 } = {}) {
  const cache = new Map();
  const ipBuckets = new Map();
  let active = false;
  const waiting = [];

  function getCached(key) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.at > CACHE_TTL_MS) {
      cache.delete(key);
      return null;
    }
    return entry.val;
  }

  function setCached(key, val) {
    if (cache.size > 500) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { at: Date.now(), val });
  }

  function checkRateLimit(ip) {
    const now = Date.now();
    const key = ip || 'unknown';
    let list = ipBuckets.get(key);
    if (!list) { list = []; ipBuckets.set(key, list); }
    // Prune timestamps older than 24 h
    while (list.length && now - list[0] >= WIN_DAY_MS) list.shift();
    if (list.length >= MAX_DAY) {
      const retryAfterSec = Math.max(1, Math.ceil((WIN_DAY_MS - (now - list[0])) / 1000));
      return { allowed: false, retryAfterSec, reason: `Daily rate limit (${MAX_DAY} calls/day) exceeded. Retry after ${retryAfterSec}s.` };
    }
    const recent10m = list.filter((t) => now - t < WIN_10M_MS);
    if (recent10m.length >= MAX_10M) {
      const retryAfterSec = Math.max(1, Math.ceil((WIN_10M_MS - (now - recent10m[0])) / 1000));
      return { allowed: false, retryAfterSec, reason: `Rate limit (${MAX_10M} calls/10 min) exceeded. Retry after ${retryAfterSec}s.` };
    }
    list.push(now);
    return { allowed: true };
  }

  function drain() {
    if (active || waiting.length === 0) return;
    active = true;
    const { fn, resolve, reject } = waiting.shift();
    Promise.resolve()
      .then(fn)
      .then(resolve, reject)
      .finally(() => {
        active = false;
        drain();
      });
  }

  function enqueueJob(fn) {
    if (active && waiting.length >= maxQueue) {
      return Promise.reject(new Error('Server busy (optimizer queue full), please retry later.'));
    }
    return new Promise((resolve, reject) => {
      waiting.push({ fn, resolve, reject });
      drain();
    });
  }

  function runWorkerJob(payload, overrideTimeoutMs) {
    const budgetMs = overrideTimeoutMs ?? timeoutMs;
    const nCounts = payload.kind === 'compare_counts' ? payload.inputs.camera_counts.length : 1;
    const perCountMs = payload.kind === 'compare_counts'
      ? Math.min(budgetMs, Math.floor(compareTotalMs / nCounts))
      : budgetMs;
    const totalBudgetMs = payload.kind === 'compare_counts' ? perCountMs * nCounts : budgetMs;
    const capMs = payload.supportsDeadline ? totalBudgetMs + 4000 : totalBudgetMs;
    const workerData = { ...payload, budgetMs, compareTotalMs };
    return enqueueJob(() => new Promise((resolve, reject) => {
      const worker = new Worker(WORKER_PATH, { workerData });
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        worker.terminate().catch(() => {});
        reject(new Error(`Optimizer timed out after ${Math.round(capMs / 1000)} s. Try a smaller room or fewer cameras.`));
      }, capMs);

      worker.on('message', (msg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (msg && msg.ok) resolve(msg.result);
        else reject(new Error((msg && msg.error) || 'Worker failed'));
      });

      worker.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });

      worker.on('exit', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Worker exited unexpectedly with code ${code}`));
      });
    }));
  }

  return { getCached, setCached, checkRateLimit, enqueueJob, runWorkerJob };
}
