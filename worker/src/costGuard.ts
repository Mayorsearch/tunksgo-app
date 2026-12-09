import { Env } from './types';

interface UsageState {
  day: string;
  workerRequests: number;
  d1Reads: number;
  d1Writes: number;
  pushAttempts: number;
  pushFailures: number;
  retryCount: number;
}

const state: UsageState = {
  day: new Date().toISOString().slice(0, 10),
  workerRequests: 0,
  d1Reads: 0,
  d1Writes: 0,
  pushAttempts: 0,
  pushFailures: 0,
  retryCount: 0,
};

const authRateBuckets = new Map<string, { count: number; resetAt: number }>();

function rolloverIfNewDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (state.day !== today) {
    state.day = today;
    state.workerRequests = 0;
    state.d1Reads = 0;
    state.d1Writes = 0;
    state.pushAttempts = 0;
    state.pushFailures = 0;
    state.retryCount = 0;
  }
}

export function trackWorkerRequest() {
  rolloverIfNewDay();
  state.workerRequests += 1;
}

export function trackD1Read(rows = 1) {
  rolloverIfNewDay();
  state.d1Reads += rows;
}

export function trackD1Write(rows = 1) {
  rolloverIfNewDay();
  state.d1Writes += rows;
}

export function trackPushAttempt(failed = false, retries = 0) {
  rolloverIfNewDay();
  state.pushAttempts += 1;
  if (failed) state.pushFailures += 1;
  state.retryCount += retries;
}

export function getUsageSummary(env: Env) {
  rolloverIfNewDay();
  const reqLimit = Number(env.DAILY_WORKER_REQ_ALLOWANCE || 100000);
  const readLimit = Number(env.DAILY_D1_READ_ALLOWANCE || 5000000);
  const writeLimit = Number(env.DAILY_D1_WRITE_ALLOWANCE || 100000);

  const reqRatio = state.workerRequests / reqLimit;
  const readRatio = state.d1Reads / readLimit;
  const writeRatio = state.d1Writes / writeLimit;
  const maxRatio = Math.max(reqRatio, readRatio, writeRatio);

  const alertLevel =
    maxRatio >= 0.8 ? 'critical' : maxRatio >= 0.6 ? 'warning' : 'normal';

  return {
    day: state.day,
    alert_level: alertLevel,
    throttle_non_essential: maxRatio >= 0.8,
    counters: { ...state },
    allowances: {
      daily_worker_requests: reqLimit,
      daily_d1_reads: readLimit,
      daily_d1_writes: writeLimit,
    },
    note: 'Application-level safeguard only; configure Cloudflare Billing Notifications in dashboard.',
  };
}

export function checkAuthRateLimit(ip: string, routeKey: string, maxPerMin = 25): boolean {
  const key = `${ip}:${routeKey}`;
  const now = Date.now();
  const entry = authRateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    authRateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= maxPerMin;
}

