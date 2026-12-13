// NEXTRACE AI — live run lifecycle (pure helpers, no store or React imports).
// Stop pauses the run: the server keeps packets, counters, entities, forecast and replay position,
// and the browser keeps its store. Start resumes the same run. Only Reset clears it.

import type { DemoMode, SessionStatus, WindowSecs } from '../types/live.ts';

type RunStatus = Pick<SessionStatus, 'running' | 'start_time'> & Partial<Pick<SessionStatus, 'paused' | 'paused_at' | 'paused_total_seconds'>>;

/** The server holds a stopped run that Start will resume. */
export function isPausedRun(s: Pick<SessionStatus, 'running'> & Partial<Pick<SessionStatus, 'paused'>> | null | undefined): boolean {
  return !!s && !s.running && s.paused === true;
}

/** Run identity: the server's run start time in ms (null when the server has no run). */
export function runStartMs(s: Pick<SessionStatus, 'start_time'> | null | undefined): number | null {
  if (!s?.start_time) return null;
  const t = Date.parse(s.start_time);
  return Number.isNaN(t) ? null : t;
}

/**
 * Traffic time of the run in ms, leaving out paused gaps; null when the server reports no run.
 * Running: now − start − paused total. Paused: paused_at − start − paused total (the clock holds).
 */
export function activeElapsedMs(s: RunStatus | null | undefined, now: number): number | null {
  const start = runStartMs(s);
  if (start === null || !s) return null;
  const pausedAt = s.paused_at ? Date.parse(s.paused_at) : NaN;
  const end = !s.running && !Number.isNaN(pausedAt) ? pausedAt : now;
  return Math.max(0, end - start - (s.paused_total_seconds ?? 0) * 1000);
}

/**
 * What Start does, decided before the request so no packet arriving right after it is wiped:
 *  - 'resume'       server has a stopped run and the browser holds that same run → keep everything;
 *  - 'resume-adopt' server has a stopped run the browser does not hold (e.g. its storage was cleared)
 *                   → clear the browser's stale data, then follow the server's run;
 *  - 'fresh'        no stopped run on the server (never started, reset, or the server restarted)
 *                   → begin a new run in the browser.
 */
export type StartPlan = 'resume' | 'resume-adopt' | 'fresh';

export function planStart(session: RunStatus | null | undefined, storeRunStartedAt: number | null): StartPlan {
  if (!isPausedRun(session)) return 'fresh';
  return storeRunStartedAt !== null && storeRunStartedAt === runStartMs(session) ? 'resume' : 'resume-adopt';
}

/** Settings sent with Start: a stopped run keeps its own mode and window until it is reset. */
export function startSettings(
  session: (RunStatus & Pick<SessionStatus, 'mode' | 'window_seconds'>) | null | undefined,
  mode: DemoMode, windowSeconds: WindowSecs,
): { mode: DemoMode; window_seconds: number } {
  return isPausedRun(session) && session
    ? { mode: session.mode, window_seconds: session.window_seconds }
    : { mode, window_seconds: windowSeconds };
}

/** Browser data from a run the server no longer holds (it was restarted while the run was stopped). */
export function hasOrphanedRun(session: RunStatus | null | undefined, storeRunId: string | null): boolean {
  return !!storeRunId && !!session && !session.running && !isPausedRun(session);
}
