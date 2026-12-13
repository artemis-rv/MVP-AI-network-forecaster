// Roles of the current attack: suspicious, victim, next, the host after next, and moving on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveAttackRoles, deriveAttackState, isInternalHost, type RolesMemory } from '../src/lib/attackProgression.ts';
import type { GroupedActivity } from '../src/lib/activityGrouping.ts';
import type { ForecastResult } from '../src/types/forecast.ts';
import type { LiveEdge, LiveNode } from '../src/types/live.ts';

const ATTACKER = '194.61.24.102';
const VICTIM = '10.0.0.5';
const NEXT = '10.0.0.20';
const AFTER = '10.0.0.30';
const QUIET = '10.0.0.40';
const SERVER = '10.0.0.50';

const node = (ip: string, type: LiveNode['type'] = 'internal'): LiveNode => ({ id: ip, ip, label: ip, type, x: 0, y: 0 });
const edge = (from: string, to: string, packetCount = 10): LiveEdge =>
  ({ id: `${from}->${to}`, from, to, label: 'TCP', suspicious: false, packetCount, bytes: 0, lastSeen: '2026-01-01T00:00:00Z' });
const activity = (sources: string[], targets: string[], firstSeen: number, lastSeen = firstSeen + 1000) =>
  ({ id: `${sources}>${targets}@${firstSeen}`, sources, targets, firstSeen, lastSeen }) as unknown as GroupedActivity;
const forecast = (over: Partial<ForecastResult> = {}) =>
  ({ current_stage: 'Lateral Movement', is_benign: false, target: VICTIM, confidence: 0.8, ...over }) as ForecastResult;

const nodes = [node(ATTACKER, 'suspicious'), node(VICTIM), node(NEXT), node(AFTER), node(QUIET), node(SERVER, 'server')];
const edges = [
  edge(ATTACKER, VICTIM, 500),
  edge(VICTIM, NEXT, 80), edge(VICTIM, QUIET, 5),
  edge(NEXT, AFTER, 40), edge(NEXT, QUIET, 3), edge(NEXT, ATTACKER, 99),
];
const firstAttack = [activity([ATTACKER], [VICTIM], 1_000)];

test('suspicious, victim, next and the host after next come from the activities and observed peers', () => {
  const roles = deriveAttackRoles(forecast(), firstAttack, nodes, edges);
  assert.deepEqual(roles, { suspicious: ATTACKER, victim: VICTIM, next: NEXT, afterNext: AFTER, compromised: [] });
});

test('no next host and no host after it without an attack forecast', () => {
  for (const f of [null, forecast({ is_benign: true })]) {
    const roles = deriveAttackRoles(f, firstAttack, nodes, edges);
    assert.equal(roles.next, null);
    assert.equal(roles.afterNext, null);
  }
});

test('the host after next must be an internal unicast host that is not already part of the attack', () => {
  const PUBLIC = '8.8.8.8';
  const FLAGGED = '10.0.0.66';
  const only = (peer: string, type: LiveNode['type'] = 'internal') => deriveAttackRoles(
    forecast(), firstAttack, [...nodes, node(peer, type)], [edge(ATTACKER, VICTIM), edge(VICTIM, NEXT), edge(NEXT, peer, 900), edge(NEXT, VICTIM, 900)],
  ).afterNext;
  assert.equal(only(PUBLIC, 'external'), null, 'external peer');
  assert.equal(only(FLAGGED, 'suspicious'), null, 'flagged peer');
  assert.equal(only('10.0.0.255'), null, 'broadcast');
  assert.equal(only('224.0.0.251'), null, 'multicast');
  assert.equal(only(AFTER), AFTER);
  assert.ok(isInternalHost(AFTER, nodes) && !isInternalHost(ATTACKER, nodes));
});

test('nothing is named after next when the next host has no other observed peer', () => {
  const roles = deriveAttackRoles(forecast(), firstAttack, nodes, [edge(ATTACKER, VICTIM), edge(VICTIM, NEXT)]);
  assert.equal(roles.next, NEXT);
  assert.equal(roles.afterNext, null);
});

test('an unattacked host after next is preferred over a busier attacked one', () => {
  const acts = [...firstAttack, activity([ATTACKER], [QUIET], 2_000)];
  const roles = deriveAttackRoles(forecast(), acts, nodes, [...edges, edge(NEXT, QUIET, 1000)]);
  assert.equal(roles.afterNext, AFTER);
});

test('when the predicted next host is attacked, the roles move on', () => {
  const first = deriveAttackState(forecast(), firstAttack, nodes, edges, null);
  assert.equal(first.roles.next, NEXT);
  // The victim now attacks the predicted host (lateral movement). The forecast still names the first victim.
  const acts = [...firstAttack, activity([VICTIM], [NEXT], 5_000)];
  const moved = deriveAttackState(forecast(), acts, nodes, edges, first.memory);
  assert.equal(moved.roles.victim, NEXT, 'the old next host is the victim');
  assert.equal(moved.roles.suspicious, VICTIM, 'its attacker is the host that hit it');
  assert.equal(moved.roles.next, AFTER, 'a new next host from the new victim');
  assert.notEqual(moved.roles.next, VICTIM);
  // And it holds on later updates instead of falling back to the first victim.
  const later = deriveAttackState(forecast(), acts, nodes, edges, moved.memory);
  assert.deepEqual(later.roles, moved.roles);
});

test('without memory the roles stay on the forecast victim (nothing to move on from)', () => {
  const acts = [...firstAttack, activity([VICTIM], [NEXT], 5_000)];
  assert.equal(deriveAttackRoles(forecast(), acts, nodes, edges).victim, VICTIM);
});

test('a next host that was already attacked when it was picked does not move the roles', () => {
  // Every peer of the victim was already hit, so the busiest attacked one is named.
  const acts = [...firstAttack, activity([ATTACKER], [NEXT, QUIET], 500)];
  const first = deriveAttackState(forecast(), acts, nodes, edges, null);
  assert.equal(first.roles.next, NEXT);
  assert.equal(first.memory.nextWasTarget, true);
  assert.equal(deriveAttackState(forecast(), acts, nodes, edges, first.memory).roles.victim, VICTIM);
});

test('a different incident (another forecast victim) starts from its own victim', () => {
  const memory: RolesMemory = { base: '10.0.9.9', victim: NEXT, next: AFTER, afterNext: null, nextWasTarget: false };
  const acts = [...firstAttack, activity([VICTIM], [NEXT], 5_000), activity([NEXT], [AFTER], 6_000)];
  assert.equal(deriveAttackState(forecast(), acts, nodes, edges, memory).roles.victim, VICTIM);
});

test('the previous next host (legacy argument) is kept while it is still a candidate', () => {
  const roles = deriveAttackRoles(forecast(), firstAttack, nodes, edges, QUIET);
  assert.equal(roles.next, QUIET);
});

test('the next host is never an internet host: an external peer of the victim is skipped', () => {
  const C2 = '185.10.10.10';
  const M = '10.0.0.70';
  const ns = [node(ATTACKER, 'suspicious'), node(VICTIM), node(NEXT), node(C2, 'external'), node(M)];
  // The victim talks most to its C2 server, and that server also talked to another internal host.
  const es = [edge(ATTACKER, VICTIM, 500), edge(VICTIM, C2, 300), edge(VICTIM, NEXT, 20), edge(C2, M, 10)];
  const roles = deriveAttackRoles(forecast(), firstAttack, ns, es);
  assert.equal(roles.next, NEXT);
  assert.notEqual(roles.afterNext, M, 'no path through the internet');
  // With only an external peer there is no next host at all (no unattacked internal server either).
  const onlyC2 = deriveAttackRoles(forecast(), firstAttack, ns.filter(n => n.ip !== NEXT), [edge(ATTACKER, VICTIM, 500), edge(VICTIM, C2, 300)]);
  assert.equal(onlyC2.next, null);
});

test('after moving on, the earlier victim stays compromised and is never named next again', () => {
  const ns = [node(ATTACKER, 'suspicious'), node(VICTIM), node(NEXT), node(AFTER)];
  // A chain V -> N -> M where M's only peer is N, an earlier victim by hop 3.
  const es = [edge(ATTACKER, VICTIM, 500), edge(VICTIM, NEXT, 80), edge(NEXT, AFTER, 40)];
  const hop1 = deriveAttackState(forecast(), firstAttack, ns, es, null);
  assert.deepEqual([hop1.roles.victim, hop1.roles.next, hop1.roles.compromised], [VICTIM, NEXT, []]);

  const acts2 = [...firstAttack, activity([ATTACKER], [NEXT], 5_000)];
  const hop2 = deriveAttackState(forecast(), acts2, ns, es, hop1.memory);
  assert.deepEqual([hop2.roles.victim, hop2.roles.next, hop2.roles.compromised], [NEXT, AFTER, [VICTIM]]);

  const acts3 = [...acts2, activity([ATTACKER], [AFTER], 9_000)];
  const hop3 = deriveAttackState(forecast(), acts3, ns, es, hop2.memory);
  assert.equal(hop3.roles.victim, AFTER);
  assert.deepEqual(hop3.roles.compromised, [VICTIM, NEXT]);
  assert.equal(hop3.roles.next, null, 'no unattacked internal peer is left, so nothing is predicted');
  // The remembered state gives the same answer to a second reader (the assistant).
  assert.deepEqual(deriveAttackRoles(forecast(), acts3, ns, es, hop3.memory), hop3.roles);
});
