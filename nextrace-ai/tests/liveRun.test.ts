// Live run lifecycle: Stop pauses, Start resumes the same run, only Reset starts over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeElapsedMs, hasOrphanedRun, isPausedRun, planStart, runStartMs, startSettings } from '../src/lib/liveRun.ts';

const START = '2026-12-13T10:00:00.000Z';
const t = (iso: string) => Date.parse(iso);
const status = (over: Record<string, unknown> = {}) => ({
  running: false, start_time: START, paused: true, paused_at: '2026-12-13T10:01:00.000Z', paused_total_seconds: 0,
  mode: 'suspicious' as const, window_seconds: 30, ...over,
});

test('a paused run is one the server holds but is not running', () => {
  assert.equal(isPausedRun(status()), true);
  assert.equal(isPausedRun(status({ running: true, paused: false })), false);
  assert.equal(isPausedRun(status({ paused: false, start_time: null })), false);
  assert.equal(isPausedRun(null), false);
  assert.equal(runStartMs(status()), t(START));
  assert.equal(runStartMs(status({ start_time: null })), null);
});

test('elapsed traffic time leaves out paused gaps and holds while paused', () => {
  // paused after 60 s of traffic: the clock holds at 60 s however late it is read
  assert.equal(activeElapsedMs(status(), t('2026-12-13T11:00:00.000Z')), 60_000);
  // resumed after a 30 s pause, read 90 s after the start → 60 s of traffic
  const running = status({ running: true, paused: false, paused_at: null, paused_total_seconds: 30 });
  assert.equal(activeElapsedMs(running, t('2026-12-13T10:01:30.000Z')), 60_000);
  assert.equal(activeElapsedMs(status({ start_time: null }), Date.now()), null);
});

test('Start resumes when the browser holds the same run, adopts the server run otherwise', () => {
  assert.equal(planStart(status(), t(START)), 'resume');
  assert.equal(planStart(status(), t(START) + 1000), 'resume-adopt');
  assert.equal(planStart(status(), null), 'resume-adopt');
});

test('Start begins a new run when the server holds no stopped run (never started, reset or restarted)', () => {
  assert.equal(planStart(null, null), 'fresh');
  assert.equal(planStart(status({ paused: false, start_time: null, paused_at: null }), t(START)), 'fresh');
  assert.equal(planStart(status({ running: true, paused: false }), t(START)), 'fresh');
});

test('a stopped run resumes with its own mode and window, not the page selection', () => {
  assert.deepEqual(startSettings(status(), 'benign', 15), { mode: 'suspicious', window_seconds: 30 });
  assert.deepEqual(startSettings(status({ paused: false, start_time: null }), 'benign', 15), { mode: 'benign', window_seconds: 15 });
  assert.deepEqual(startSettings(null, 'benign', 10), { mode: 'benign', window_seconds: 10 });
});

test('browser data is orphaned when the server lost the stopped run', () => {
  const empty = status({ paused: false, start_time: null, paused_at: null });
  assert.equal(hasOrphanedRun(empty, 'LIVE-20261213-100000'), true);
  assert.equal(hasOrphanedRun(status(), 'LIVE-20261213-100000'), false);
  assert.equal(hasOrphanedRun(empty, null), false);
  assert.equal(hasOrphanedRun(status({ running: true, paused: false }), 'LIVE-20261213-100000'), false);
});
