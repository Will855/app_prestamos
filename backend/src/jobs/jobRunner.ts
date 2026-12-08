import { pool } from '../config/db.js';
import { config } from '../config/env.js';

export interface JobDefinition {
  name: string;
  description: string;
  intervalMs: number;
  initialDelayMs: number;
  lockKey: number;
  handler: () => Promise<Record<string, unknown>>;
}

export interface JobStatus {
  name: string;
  description: string;
  intervalMs: number;
  isRunning: boolean;
  runs: number;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastDurationMs: number | null;
  lastResult: Record<string, unknown> | null;
  lastError: string | null;
}

interface InternalJobState {
  def: JobDefinition;
  status: JobStatus;
  initialTimer?: NodeJS.Timeout;
  intervalTimer?: NodeJS.Timeout;
}

const registry = new Map<string, InternalJobState>();
let started = false;

export function registerJobs(jobs: JobDefinition[]): void {
  for (const def of jobs) {
    if (registry.has(def.name)) continue;
    registry.set(def.name, {
      def,
      status: {
        name: def.name,
        description: def.description,
        intervalMs: def.intervalMs,
        isRunning: false,
        runs: 0,
        lastRunAt: null,
        lastSuccessAt: null,
        lastDurationMs: null,
        lastResult: null,
        lastError: null,
      },
    });
  }
}

export async function runJobByName(name: string): Promise<JobStatus & { skipped?: boolean; reason?: string }> {
  const entry = registry.get(name);
  if (!entry) {
    throw new Error(`Job desconocido: ${name}`);
  }

  if (entry.status.isRunning) {
    return { ...entry.status, skipped: true, reason: 'El job ya esta en ejecucion en esta instancia.' };
  }

  entry.status.isRunning = true;
  const startedAt = Date.now();
  entry.status.lastRunAt = new Date(startedAt).toISOString();

  const client = await pool.connect().catch((err: any) => {
    throw err;
  });

  let lockAcquired = false;
  try {
    const lockRes = await client.query<{ locked: boolean }>(
      `SELECT pg_try_advisory_lock($1::integer) AS locked`,
      [entry.def.lockKey]
    );
    lockAcquired = Boolean(lockRes.rows[0]?.locked);

    if (!lockAcquired) {
      return { ...entry.status, skipped: true, reason: 'Advisory lock tomado por otra instancia.' };
    }

    const result = await entry.def.handler();
    const durationMs = Date.now() - startedAt;

    entry.status.runs += 1;
    entry.status.lastDurationMs = durationMs;
    entry.status.lastSuccessAt = new Date().toISOString();
    entry.status.lastResult = result;
    entry.status.lastError = null;

    return { ...entry.status };
  } catch (err: any) {
    const durationMs = Date.now() - startedAt;
    entry.status.runs += 1;
    entry.status.lastDurationMs = durationMs;
    entry.status.lastError = err?.message || String(err);
    console.warn(`[CronJob:${name}] Error:`, entry.status.lastError);
    return { ...entry.status };
  } finally {
    if (lockAcquired) {
      await client.query(`SELECT pg_advisory_unlock($1::integer)`, [entry.def.lockKey]).catch(() => {});
    }
    client.release();
    entry.status.isRunning = false;
  }
}

export function startJobs(): void {
  if (started) return;

  if (config.nodeEnv === 'test' || process.env.DISABLE_JOBS === 'true') {
    console.info('[CronJobs] Scheduler omitido en entorno de test / DISABLE_JOBS=true.');
    return;
  }

  started = true;
  for (const entry of registry.values()) {
    const { def } = entry;
    entry.initialTimer = setTimeout(() => {
      void runJobByName(def.name);
      entry.intervalTimer = setInterval(() => {
        void runJobByName(def.name);
      }, def.intervalMs);
      entry.intervalTimer.unref();
    }, def.initialDelayMs);
    entry.initialTimer.unref();
  }

  console.info(`[CronJobs] Iniciados ${registry.size} jobs programados.`);
}

export function stopJobs(): void {
  started = false;
  for (const entry of registry.values()) {
    if (entry.initialTimer) {
      clearTimeout(entry.initialTimer);
      entry.initialTimer = undefined;
    }
    if (entry.intervalTimer) {
      clearInterval(entry.intervalTimer);
      entry.intervalTimer = undefined;
    }
  }
}

export function getJobsStatus(): JobStatus[] {
  return Array.from(registry.values()).map((e) => ({ ...e.status }));
}

export function hasRegisteredJob(name: string): boolean {
  return registry.has(name);
}
