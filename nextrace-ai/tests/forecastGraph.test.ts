// Attack Path Forecaster graph: simulator state mapped onto the shared host symbols, and its layout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  afterNextStep, buildForecastGraph, COLUMN_GAP, layoutForecastGraph, ROW_GAP, type SimGraphInput,
} from '../src/components/simulation/forecastGraphModel.ts';
import type { AttackStep, CandidateEdge, ForecastStepInfo, TopologyEdge, TopologyNode } from '../src/store/simplifiedSimulatorStore.ts';

const host = (ip: string, category: TopologyNode['category'], name = ip): TopologyNode => ({
  id: ip, ip, name, role: name, category, zone: category === 'external' || category === 'suspicious' ? 'Internet' : 'LAN',
  os: '', ports: '', vulnerabilities: [], criticality: 'Medium', baseRisk: 40,
});
const link = (id: string, source: string, target: string, isObservedAttack = false): TopologyEdge =>
  ({ id, source, target, protocol: 'TCP', isObservedAttack });
const chainStep = (step: number, sourceId: string, targetId: string): AttackStep => ({
  step, sourceId, targetId, techniqueId: 'T1190', technique: 'T1190: x', tactic: 'Initial Access',
  priority: 90, confidence: 90, timeWindow: '', reason: '', mitigation: '',
});
const cand = (source: string, target: string, priority: number): CandidateEdge => ({
  source, target, priority, confidence: 90, reason: '', techniqueId: 'T1021', technique: 'T1021: x', tactic: 'Lateral Movement', mitigation: '',
});
const planStep = (step: number, sourceId: string, targetId: string, status: ForecastStepInfo['status'] = 'projected'): ForecastStepInfo => ({
  step, sourceId, sourceName: sourceId, targetId, targetName: targetId, targetIp: targetId, targetRole: '', tactic: '',
  techniqueId: `T${step}`, techniqueName: '', confidence: 90, riskScore: 80, timeWindow: '', reason: '', mitigation: '', status,
});

const A = '198.51.100.44', GW = '10.0.0.1', WEB = '10.0.1.10', APP = '10.0.2.15', HR = '10.0.2.60', ADMIN = '10.0.2.55', DC = '10.0.3.5', DB = '10.0.3.20';
const NODES = [host(A, 'suspicious'), host(GW, 'gateway'), host(WEB, 'server'), host(APP, 'server'), host(HR, 'workstation'), host(ADMIN, 'workstation'), host(DC, 'server'), host(DB, 'database')];
const EDGES = [
  link('e-threat-gw', A, GW, true), link('e-gw-web', GW, WEB, true), link('e-web-app', WEB, APP), link('e-web-hr', WEB, HR),
  link('e-app-admin', APP, ADMIN), link('e-hr-admin', HR, ADMIN), link('e-admin-dc', ADMIN, DC), link('e-app-db', APP, DB), link('e-dc-db', DC, DB),
];
const PLAN = [planStep(1, WEB, APP), planStep(2, APP, DB), planStep(3, APP, ADMIN), planStep(4, ADMIN, DC)];

const atStart = (): SimGraphInput => ({
  status: 'running', nodes: NODES, edges: EDGES, compromised: new Set([A, GW, WEB]),
  attackChain: [chainStep(0, A, WEB)], candidateEdges: [cand(WEB, APP, 100), cand(WEB, HR, 85)], projectedPlan: PLAN,
});

test('roles: attacker red diamond, current victim orange with glow, next yellow, after next from the plan', () => {
  const g = buildForecastGraph(atStart());
  const role = (id: string) => g.nodes.find(n => n.id === id)!;
  assert.equal(g.nextId, APP);
  assert.equal(g.afterNextId, DB);
  assert.equal(g.victimId, WEB);
  assert.deepEqual(g.attackerIds, [A]);
  assert.deepEqual([role(A).role, role(A).kind, role(A).shape], ['attacker', 'suspicious', 'diamond']);
  assert.deepEqual([role(WEB).role, role(WEB).kind, role(WEB).shape], ['victim', 'victim', 'circle']);
  assert.deepEqual([role(GW).role, role(GW).kind], ['compromised', 'victim']);
  assert.deepEqual([role(APP).role, role(APP).kind, role(APP).roleText], ['next', 'next', 'Next target']);
  assert.deepEqual([role(DB).role, role(DB).kind], ['afterNext', 'afterNext']);
  assert.deepEqual([role(ADMIN).role, role(ADMIN).roleText, role(ADMIN).kind], ['projected', 'Projected K+3', 'internal']);
  assert.deepEqual([role(HR).role, role(HR).kind, role(HR).roleText], [null, 'internal', null]);
  assert.ok(role(APP).radius > role(WEB).radius && role(WEB).radius > role(HR).radius);
  assert.deepEqual(g.kinds, ['suspicious', 'victim', 'next', 'afterNext', 'internal']);
  assert.equal(g.hasCompromised, true);
});

test('links follow the attack: red steps, yellow next, dashed then, candidates and projected, the rest baseline', () => {
  const kinds = Object.fromEntries(buildForecastGraph(atStart()).links.map(l => [l.id, l.kind]));
  assert.deepEqual(kinds, {
    'e-threat-gw': 'attack', 'e-gw-web': 'attack', 'e-web-app': 'next', 'e-app-db': 'afterNext', 'e-web-hr': 'candidate',
    'e-app-admin': 'projected', 'e-hr-admin': 'baseline', 'e-admin-dc': 'projected', 'e-dc-db': 'baseline',
  });
  const next = buildForecastGraph(atStart()).links.find(l => l.kind === 'next')!;
  assert.deepEqual([next.source, next.target], [WEB, APP]);
  assert.match(next.label, /^Next: T1021 · risk 100$/);
});

test('after a step the next host becomes the victim, the old victim is compromised, and the step traces in', () => {
  const g = buildForecastGraph({
    ...atStart(),
    compromised: new Set([A, GW, WEB, APP]),
    attackChain: [chainStep(0, A, WEB), chainStep(1, WEB, APP)],
    candidateEdges: [cand(APP, DB, 100), cand(APP, ADMIN, 90), cand(WEB, HR, 85)],
    projectedPlan: [planStep(1, WEB, APP, 'active'), ...PLAN.slice(1)],
  });
  const role = (id: string) => g.nodes.find(n => n.id === id)!.role;
  assert.deepEqual([role(APP), role(WEB), role(DB), role(ADMIN)], ['victim', 'compromised', 'next', 'afterNext']);
  const kinds = Object.fromEntries(g.links.map(l => [l.id, l.kind]));
  assert.equal(kinds['e-web-app'], 'attackLatest');
  assert.equal(kinds['e-app-db'], 'next');
  // DB is next and ADMIN after next, so the plan entry ADMIN -> DC is the projected one.
  assert.equal(kinds['e-app-admin'], 'afterNext');
  assert.equal(kinds['e-admin-dc'], 'projected');
});

test('a completed run has no next or after-next host', () => {
  const g = buildForecastGraph({ ...atStart(), status: 'completed' });
  assert.equal(g.nextId, null);
  assert.equal(g.afterNextId, null);
  assert.ok(!g.links.some(l => l.kind === 'next' || l.kind === 'afterNext' || l.kind === 'candidate'));
});

test('no after-next host past the plan end, or when the step does not continue from a held host', () => {
  const held = new Set([A, WEB]);
  assert.equal(afterNextStep([planStep(1, WEB, APP)], APP, held), null);
  assert.equal(afterNextStep([planStep(1, WEB, APP), planStep(2, HR, DC)], APP, held), null);
  assert.equal(afterNextStep([planStep(1, WEB, APP), planStep(2, APP, DB)], APP, held)?.targetId, DB);
  assert.equal(afterNextStep(PLAN, null, held), null);
});

test('no invented link: a predicted step between hosts with no link only colours the hosts', () => {
  const g = buildForecastGraph({ ...atStart(), candidateEdges: [cand(WEB, DC, 100)], projectedPlan: [planStep(1, WEB, DC)] });
  assert.equal(g.nextId, DC);
  assert.ok(!g.links.some(l => l.kind === 'next'));
  assert.equal(g.links.length, EDGES.length);
});

test('an external host outside the attack is a purple square, an external host the attack reached stays a plain square', () => {
  const ext = host('203.0.113.9', 'external');
  const g = buildForecastGraph({ ...atStart(), nodes: [...NODES, ext], compromised: new Set([A, GW, WEB]) });
  const e = g.nodes.find(n => n.id === ext.ip)!;
  assert.deepEqual([e.kind, e.shape, e.scope], ['external', 'square', 'external']);
  const g2 = buildForecastGraph({ ...atStart(), nodes: [...NODES, ext], compromised: new Set([A, GW, WEB, ext.ip]) });
  const e2 = g2.nodes.find(n => n.id === ext.ip)!;
  // An outside host the attack reached (C2 or exfiltration destination) is not compromised: plain external square.
  assert.deepEqual([e2.role, e2.shape], [null, 'square']);
});

test('layout: default topology runs left to right; live hosts fill columns of at most five without overlap', () => {
  const fixed = layoutForecastGraph(NODES);
  assert.deepEqual(fixed.get(A), { x: 0, y: ROW_GAP });
  assert.deepEqual(fixed.get(DB), { x: 5 * COLUMN_GAP, y: 0 });

  const live = [
    host('203.0.113.1', 'suspicious'), ...Array.from({ length: 7 }, (_, i) => host(`198.18.0.${i + 1}`, 'external')),
    ...Array.from({ length: 6 }, (_, i) => host(`10.1.0.${i + 1}`, 'workstation')), host('10.1.0.200', 'server'),
  ];
  const pos = layoutForecastGraph(live);
  assert.equal(pos.size, live.length);
  const seen = new Set([...pos.values()].map(p => `${p.x},${p.y}`));
  assert.equal(seen.size, live.length);
  const perColumn = new Map<number, number>();
  for (const p of pos.values()) perColumn.set(p.x, (perColumn.get(p.x) ?? 0) + 1);
  assert.ok([...perColumn.values()].every(c => c <= 5));
  // Internet side first: every external host sits left of every internal one.
  const maxExternalX = Math.max(...live.filter(n => n.category === 'external' || n.category === 'suspicious').map(n => pos.get(n.id)!.x));
  const minInternalX = Math.min(...live.filter(n => n.category !== 'external' && n.category !== 'suspicious').map(n => pos.get(n.id)!.x));
  assert.ok(maxExternalX < minInternalX);
});

test('live topology: an internal host flagged suspicious is the red diamond even when the victim is listed first', () => {
  const V = '10.42.85.20', N = '10.42.85.30', S = '10.42.85.115';
  const nodes = [host(V, 'workstation'), host(N, 'workstation'), { ...host(S, 'workstation'), flagged: true }];
  const g = buildForecastGraph({
    status: 'idle', nodes, edges: [link('a', S, V, true), link('b', V, N)], compromised: new Set([S, V]),
    attackChain: [chainStep(0, S, V)], candidateEdges: [cand(V, N, 80)], projectedPlan: [],
  });
  const role = (id: string) => g.nodes.find(n => n.id === id)!;
  assert.deepEqual([role(S).role, role(S).kind, role(S).shape], ['attacker', 'suspicious', 'diamond']);
  assert.deepEqual([role(V).role, role(V).kind], ['victim', 'victim']);
  assert.equal(role(N).role, 'next');
});

test('a foothold step from a host to itself names no attacker', () => {
  const V = '10.42.85.20', N = '10.42.85.30';
  const g = buildForecastGraph({
    status: 'idle', nodes: [host(V, 'workstation'), host(N, 'workstation')], edges: [link('b', V, N)], compromised: new Set([V]),
    attackChain: [chainStep(0, V, V)], candidateEdges: [], projectedPlan: [],
  });
  assert.deepEqual(g.attackerIds, []);
  assert.equal(g.nodes.find(n => n.id === V)!.role, 'victim');
});
