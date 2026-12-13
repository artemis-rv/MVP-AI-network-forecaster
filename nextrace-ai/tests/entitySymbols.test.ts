// Shared host symbols: one definition for every attack graph, legend and role pill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENTITY_SYMBOLS, LEGEND_KINDS, symbolExtent, symbolKindOf, symbolPath } from '../src/lib/entitySymbols.ts';

test('the user-facing rules: red diamond, orange circle with glow, yellow next, blue internal, purple square external', () => {
  assert.deepEqual([ENTITY_SYMBOLS.suspicious.shape, ENTITY_SYMBOLS.suspicious.color], ['diamond', '#EF4444']);
  assert.deepEqual([ENTITY_SYMBOLS.victim.shape, ENTITY_SYMBOLS.victim.halo], ['circle', true]);
  assert.equal(ENTITY_SYMBOLS.next.color, '#FACC15');
  assert.equal(ENTITY_SYMBOLS.afterNext.color, ENTITY_SYMBOLS.next.color);
  assert.ok(ENTITY_SYMBOLS.afterNext.faint && ENTITY_SYMBOLS.afterNext.fill < ENTITY_SYMBOLS.next.fill);
  assert.equal(ENTITY_SYMBOLS.internal.color, '#3B82F6');
  assert.deepEqual([ENTITY_SYMBOLS.external.shape, ENTITY_SYMBOLS.external.color], ['square', '#A855F7']);
  for (const k of LEGEND_KINDS) assert.ok(ENTITY_SYMBOLS[k].label.length > 0, k);
});

test('role wins over a flag, a flag wins over where the host is', () => {
  assert.equal(symbolKindOf({ role: 'next', flagged: true, scope: 'internal' }), 'next');
  assert.equal(symbolKindOf({ role: 'victim', flagged: true, scope: 'internal' }), 'victim');
  assert.equal(symbolKindOf({ role: 'attacker', scope: 'internal' }), 'suspicious');
  assert.equal(symbolKindOf({ flagged: true, scope: 'internal' }), 'suspicious');
  assert.equal(symbolKindOf({ scope: 'internal' }), 'internal');
  assert.equal(symbolKindOf({ scope: 'external' }), 'external');
});

test('SVG paths are closed and centred', () => {
  assert.equal(symbolPath('square', 10), 'M-8.5 -8.5H8.5V8.5H-8.5Z');
  assert.equal(symbolPath('diamond', 10, 5, 5), 'M5 -8L18 5L5 18L-8 5Z');
  assert.match(symbolPath('circle', 4), /^M-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0Z$/);
  assert.equal(symbolExtent('circle', 10), 10);
  assert.ok(symbolExtent('diamond', 10) > symbolExtent('circle', 10));
});

test('an earlier victim is orange without the glow ring; if it now attacks others it is suspicious', () => {
  assert.equal(symbolKindOf({ role: 'compromised', scope: 'internal' }), 'compromised');
  assert.equal(symbolKindOf({ role: 'compromised', flagged: true, scope: 'internal' }), 'suspicious');
  assert.deepEqual([ENTITY_SYMBOLS.compromised.color, ENTITY_SYMBOLS.compromised.halo], [ENTITY_SYMBOLS.victim.color, false]);
});
