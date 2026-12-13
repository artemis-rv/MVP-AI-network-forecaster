// Decision logic and layout of the attack-prediction entity graph.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDecisionGraph, DIMMED, graphSignature, investigateTarget, MAX_VISIBLE, nodeRadius, predictedAfterNextHost, predictedNextHost,
  predictionNotice, shortestPath, stageStatus, viewStyle, type DecisionInput,
} from '../../src/components/investigation/entity-graph/decision.ts';
import { externalCapacity, frame, layoutGraph, zoneSplit } from '../../src/components/investigation/entity-graph/decisionLayout.ts';
import { ENTITY_SYMBOLS, SYMBOL_COLOR } from '../../src/lib/entitySymbols.ts';

const node = (ip: string, type = 'internal', label = 'Workstation') => ({ id: ip, ip, label, type, x: 0, y: 0 });
const edge = (from: string, to: string, packetCount = 10) =>
  ({ id: `${from}->${to}`, from, to, label: 'TCP', suspicious: false, packetCount, bytes: 1000, lastSeen: '2026-01-01T00:00:00Z' });

const ATTACKER = '194.61.24.102';
const VICTIM = '10.0.0.5';
const NEXT = '10.0.0.200';
const OTHER = '10.0.0.7';
const attack = { current_stage: 'Lateral Movement', is_benign: false };
const roles = { suspicious: ATTACKER, victim: VICTIM, next: NEXT };

const input = (over: Partial<DecisionInput> = {}): DecisionInput => ({
  nodes: [node(ATTACKER, 'suspicious', 'External (suspicious)'), node(VICTIM), node(NEXT, 'server', 'Server'), node(OTHER), node('10.0.0.8')],
  edges: [edge(ATTACKER, VICTIM), edge(VICTIM, NEXT), edge(NEXT, OTHER), edge('10.0.0.8', VICTIM)],
  roles, forecast: attack, running: true,
  ...over,
});

/** A network far larger than the view limit, over three subnets. */
function crowded(over: Partial<DecisionInput> = {}): DecisionInput {
  const hosts = Array.from({ length: 45 }, (_, i) => `10.0.${1 + (i % 3)}.${i + 1}`);
  const base = input();
  return {
    ...base,
    nodes: [...base.nodes, ...hosts.map(ip => node(ip))],
    edges: [...base.edges, ...hosts.map((ip, i) => edge(ip, VICTIM, i + 1))],
    ...over,
  };
}

test('a next host is predicted only for a live attack forecast that names one', () => {
  assert.equal(predictedNextHost(attack, true, roles), NEXT);
  assert.equal(predictedNextHost(null, true, roles), null);
  assert.equal(predictedNextHost({ ...attack, is_benign: true }, true, roles), null);
  assert.equal(predictedNextHost(attack, false, roles), null);
  assert.equal(predictedNextHost(attack, true, { ...roles, next: null }), null);
});

test('without a prediction there is no next node or predicted link, and a calm reason', () => {
  for (const over of [{ forecast: null }, { forecast: { current_stage: 'Normal Activity', is_benign: true } }, { running: false }]) {
    const g = buildDecisionGraph(input(over));
    assert.equal(g.nextId, null);
    assert.ok(g.nodes.every(n => n.role !== 'next'));
    assert.ok(g.links.every(l => l.kind !== 'predicted'));
    assert.ok(predictionNotice('forecast' in over ? over.forecast : attack, over.running ?? true, null));
  }
  assert.equal(predictionNotice(attack, true, NEXT), null);
});

test('stage text follows the forecast and says when it is no longer current', () => {
  assert.deepEqual(stageStatus(attack, true), { label: 'Current stage', stage: 'Lateral Movement' });
  assert.equal(stageStatus(attack, false).label, 'Last stage');
  assert.equal(stageStatus(null, true).stage, 'Normal Activity');
  assert.equal(stageStatus(null, false).stage, 'No Active Session');
});

test('current, next and attacker are identified, with one predicted hop', () => {
  const g = buildDecisionGraph(input());
  assert.equal(g.currentId, VICTIM);
  assert.equal(g.nextId, NEXT);
  assert.equal(g.attackerId, ATTACKER);
  const predicted = g.links.filter(l => l.kind === 'predicted');
  assert.equal(predicted.length, 1);
  assert.deepEqual([predicted[0].source, predicted[0].target], [VICTIM, NEXT]);
  // The observed link between the same pair is not drawn a second time.
  assert.equal(g.links.filter(l => [l.source, l.target].sort().join() === [VICTIM, NEXT].sort().join()).length, 1);
  assert.equal(g.links.find(l => l.kind === 'attack')?.source, ATTACKER);
});

test('the predicted host and its hop are always yellow, whatever the forecast', () => {
  for (const forecast of [attack, { current_stage: 'Reconnaissance', is_benign: false }]) {
    const g = buildDecisionGraph(input({ forecast }));
    assert.equal(g.nodes.find(n => n.id === NEXT)?.color, SYMBOL_COLOR.next);
    assert.equal(viewStyle(g, {}).links.find(l => l.predicted)?.color, SYMBOL_COLOR.next);
  }
});

test('the predicted host is the largest node', () => {
  const g = buildDecisionGraph(input());
  const next = nodeRadius(g.nodes.find(n => n.id === NEXT)!);
  for (const n of g.nodes) if (n.id !== NEXT) assert.ok(nodeRadius(n, true) < next, n.id);
});

test('small networks are not clustered', () => {
  const g = buildDecisionGraph(input());
  assert.equal(g.nodes.length, 5);
  assert.ok(g.nodes.every(n => !n.members));
});

test('large networks collapse into groups without losing a host', () => {
  const g = buildDecisionGraph(crowded());
  assert.ok(g.nodes.length <= MAX_VISIBLE, `${g.nodes.length} nodes`);
  const listed = g.nodes.flatMap(n => n.members ?? [n.ip]);
  assert.equal(listed.length, 50);
  assert.equal(new Set(listed).size, 50);
  for (const ip of [ATTACKER, VICTIM, NEXT]) assert.ok(g.nodes.some(n => n.ip === ip && !n.members), ip);
  // Links into a group are merged: one per drawn pair.
  const pairs = g.links.map(l => [l.source, l.target].sort().join());
  assert.equal(new Set(pairs).size, pairs.length);
});

test('many address ranges are merged so the limit still holds', () => {
  const hosts = Array.from({ length: 40 }, (_, i) => `10.${i}.0.1`);
  const base = input();
  const g = buildDecisionGraph({ ...base, nodes: [...base.nodes, ...hosts.map(ip => node(ip))] });
  assert.ok(g.nodes.length <= MAX_VISIBLE, `${g.nodes.length} nodes`);
  assert.equal(g.nodes.flatMap(n => n.members ?? [n.ip]).length, 45);
});

test('a host selected inside a group is pulled out of it', () => {
  const first = buildDecisionGraph(crowded());
  const hidden = first.nodes.find(n => n.members)!.members![0];
  const g = buildDecisionGraph(crowded({ selectedIp: hidden }));
  assert.ok(g.nodes.some(n => n.ip === hidden && !n.members));
  assert.deepEqual(g.path, [VICTIM, hidden]);
});

test('hosts already drawn stay drawn when traffic changes', () => {
  const first = buildDecisionGraph(crowded());
  const base = crowded();
  const busier = base.edges.map((e, i) => ({ ...(e as ReturnType<typeof edge>), packetCount: 1000 - i }));
  const second = buildDecisionGraph({ ...base, edges: busier, previousVisible: new Set(first.nodes.map(n => n.id)) });
  assert.deepEqual(second.nodes.map(n => n.id), first.nodes.map(n => n.id));
});

test('the signature ignores packet counts but not membership', () => {
  const a = buildDecisionGraph(input());
  const base = input();
  const b = buildDecisionGraph({ ...base, edges: base.edges.map(e => ({ ...(e as object), packetCount: 999 })) });
  assert.equal(graphSignature(a), graphSignature(b));
  assert.notEqual(graphSignature(a), graphSignature(buildDecisionGraph(input({ running: false }))));
});

test('the path runs from the current host to the selected one', () => {
  assert.deepEqual(buildDecisionGraph(input({ selectedIp: OTHER })).path, [VICTIM, NEXT, OTHER]);
  // Falls back to any connection when traffic only flowed towards the current host.
  assert.deepEqual(buildDecisionGraph(input({ selectedIp: ATTACKER })).path, [VICTIM, ATTACKER]);
  const lonely = input({ selectedIp: '10.0.0.99' });
  assert.deepEqual(buildDecisionGraph({ ...lonely, nodes: [...lonely.nodes, node('10.0.0.99')] }).path, []);
  assert.deepEqual(shortestPath([], 'a', 'a'), ['a']);
});

test('path links are emphasised and point away from the current host', () => {
  const g = buildDecisionGraph(input({ selectedIp: OTHER }));
  const { links } = viewStyle(g, { selectedIp: OTHER });
  const step = links.find(l => l.source === NEXT && l.target === OTHER)!;
  assert.ok(step.arrow && step.opacity > 0.8);
  const predicted = links.find(l => l.predicted)!;
  assert.equal(predicted.width, 3);
  const quiet = links.find(l => [l.source, l.target].includes('10.0.0.8'))!;
  assert.equal(quiet.width, 1);
  assert.ok(quiet.opacity >= 0.2 && quiet.opacity <= 0.25);
});

test('hovering keeps the 1-hop neighbourhood and dims the rest', () => {
  const g = buildDecisionGraph(input());
  const { nodes, links } = viewStyle(g, { hoverId: NEXT });
  for (const id of [NEXT, VICTIM, OTHER]) assert.equal(nodes.get(id)!.opacity, 1);
  for (const id of [ATTACKER, '10.0.0.8']) assert.equal(nodes.get(id)!.opacity, DIMMED);
  assert.ok(DIMMED >= 0.15 && DIMMED <= 0.2);
  assert.ok(links.filter(l => l.source !== NEXT && l.target !== NEXT).every(l => l.opacity <= DIMMED));
});

test('forward hops come only from a supplied overlay and only while previewing', () => {
  assert.ok(buildDecisionGraph(input()).links.every(l => l.kind !== 'forward'));
  const overlays = { forecast: [{ from: NEXT, to: OTHER }] };
  const g = buildDecisionGraph(input({ overlays }));
  assert.equal(viewStyle(g, {}).links.filter(l => l.dashed).length, 0);
  assert.equal(viewStyle(g, { forwardPreview: true }).links.filter(l => l.dashed).length, 1);
  assert.ok(buildDecisionGraph(input({ overlays, running: false })).links.every(l => l.kind !== 'forward'));
});

test('the investigate cue picks the most urgent host that is not already open', () => {
  const g = buildDecisionGraph(input());
  assert.equal(investigateTarget(g, null)?.ip, NEXT);
  assert.equal(investigateTarget(g, NEXT)?.ip, VICTIM);
  assert.equal(investigateTarget(buildDecisionGraph(input({ running: false })), null)?.ip, VICTIM);
  assert.equal(investigateTarget(buildDecisionGraph(input({ roles: { suspicious: null, victim: null, next: null } })), null), null);
});

const SIZE = { width: 800, height: 560 };

test('layout is deterministic and keeps the attack path central and left to right', () => {
  const g = buildDecisionGraph(input());
  const a = layoutGraph(g, { ...SIZE, mode: 'force' });
  assert.deepEqual([...a], [...layoutGraph(g, { ...SIZE, mode: 'force' })]);
  const [attacker, victim, next] = [ATTACKER, VICTIM, NEXT].map(id => a.get(id)!);
  assert.ok(attacker.x < victim.x && victim.x < next.x);
  assert.equal(victim.y, next.y);
  assert.ok(Math.abs(next.x) < SIZE.width * 0.3, `next is not peripheral: ${next.x}`);
});

test('external hosts have their own zone, and every node stays in view', () => {
  for (const data of [input(), crowded()]) {
    const g = buildDecisionGraph(data);
    for (const mode of ['force', 'radial', '3d'] as const) {
      const pos = layoutGraph(g, { ...SIZE, mode });
      const f = frame(SIZE.width, SIZE.height);
      assert.equal(pos.size, g.nodes.length);
      for (const p of pos.values()) {
        assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
        assert.ok(p.x >= f.minX - 1 && p.x <= f.maxX + 1 && p.y >= f.minY - 1 && p.y <= f.maxY + 1);
      }
    }
    const pos = layoutGraph(g, { ...SIZE, mode: 'force' });
    const split = zoneSplit(g.nodes, SIZE.width)!;
    for (const n of g.nodes) assert.ok(n.external ? pos.get(n.id)!.x < split.divider : pos.get(n.id)!.x > split.divider, n.ip);
  }
});

test('hosts in a small network do not overlap', () => {
  const g = buildDecisionGraph(input());
  for (const mode of ['force', 'radial'] as const) {
    const pos = [...layoutGraph(g, { ...SIZE, mode }).values()];
    for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) {
      assert.ok(Math.abs(pos[i].x - pos[j].x) > 60 || Math.abs(pos[i].y - pos[j].y) > 50, `${mode} ${i}/${j}`);
    }
  }
});

test('placed hosts stay put when a new one appears', () => {
  const before = layoutGraph(buildDecisionGraph(input()), { ...SIZE, mode: 'force' });
  const base = input();
  const g = buildDecisionGraph({ ...base, nodes: [...base.nodes, node('10.0.0.50')] });
  const after = layoutGraph(g, { ...SIZE, mode: 'force', previous: before });
  for (const [id, p] of before) assert.deepEqual(after.get(id), p, id);
});

test('selecting the suspicious host keeps the attack arrow pointing at the victim', () => {
  const g = buildDecisionGraph(input({ selectedIp: ATTACKER }));
  const link = viewStyle(g, { selectedIp: ATTACKER }).links.find(l => [l.source, l.target].includes(ATTACKER))!;
  assert.deepEqual([link.source, link.target], [ATTACKER, VICTIM]);
  assert.ok(link.arrow && link.opacity > 0.8);
});

test('a path step against the observed traffic gets no arrow', () => {
  const g = buildDecisionGraph(input({ selectedIp: '10.0.0.8' }));
  assert.deepEqual(g.path, [VICTIM, '10.0.0.8']);
  const step = viewStyle(g, { selectedIp: '10.0.0.8' }).links.find(l => [l.source, l.target].includes('10.0.0.8'))!;
  assert.ok(!step.arrow && step.width === 2);
});

test('the predicted hop is not used as a route to other hosts', () => {
  const base = input();
  const unseen = { ...base, edges: [edge(ATTACKER, VICTIM), edge(NEXT, OTHER)] };
  assert.deepEqual(buildDecisionGraph({ ...unseen, selectedIp: OTHER }).path, []);
  assert.deepEqual(buildDecisionGraph({ ...unseen, selectedIp: NEXT }).path, [VICTIM, NEXT]);
});

test('a host that turns suspicious is drawn even when the view is full', () => {
  const first = buildDecisionGraph(crowded());
  const late = '10.0.9.9';
  const base = crowded();
  const g = buildDecisionGraph({
    ...base,
    nodes: [...base.nodes, node(late, 'suspicious')],
    edges: [...base.edges, edge(late, VICTIM, 5000)],
    previousVisible: new Set(first.nodes.map(n => n.id)),
  });
  assert.ok(g.nodes.some(n => n.ip === late && !n.members));
  assert.ok(g.nodes.length <= MAX_VISIBLE);
});

test('the cue does not claim a current attack when the session is stopped or benign', () => {
  const stopped = buildDecisionGraph(input({ running: false }));
  assert.doesNotMatch(investigateTarget(stopped, null)!.reason, /current/);
  assert.match(investigateTarget(buildDecisionGraph(input()), NEXT, true)!.reason, /current/);
});

/** `inside` internal hosts and `outside` external ones, the attacker, victim and next included. */
function mixed(inside: number, outside: number, over: Partial<DecisionInput> = {}): DecisionInput {
  const internal = [VICTIM, NEXT, ...Array.from({ length: inside - 2 }, (_, i) => `10.0.0.${20 + i}`)];
  const external = [ATTACKER, ...Array.from({ length: outside - 1 }, (_, i) => `93.184.216.${10 + i}`)];
  return input({
    nodes: [...internal.map(ip => node(ip)), ...external.map((ip, i) => node(ip, i ? 'external' : 'suspicious', 'External'))],
    edges: [edge(ATTACKER, VICTIM), edge(VICTIM, NEXT), ...[...internal.slice(2), ...external.slice(1)].map(ip => edge(VICTIM, ip))],
    ...over,
  });
}

test('external hosts beyond what the column holds are grouped, and labels do not collide', () => {
  const size = { width: 672, height: 496 };
  for (const [inside, outside] of [[6, 10], [10, 6], [8, 5]]) {
    const g = buildDecisionGraph(mixed(inside, outside, { maxExternal: externalCapacity(size.height) }));
    assert.ok(g.nodes.filter(n => n.external).length <= 5);
    assert.equal(g.nodes.filter(n => n.external).flatMap(n => n.members ?? [n.ip]).length, outside);
    const pos = layoutGraph(g, { ...size, mode: 'force' });
    const column = g.nodes.filter(n => n.external).map(n => pos.get(n.id)!);
    for (let i = 0; i < column.length; i++) for (let j = i + 1; j < column.length; j++) {
      assert.ok(Math.abs(column[i].y - column[j].y) >= 55, `${inside}+${outside}: ${column[i].y} ${column[j].y}`);
    }
  }
});

test('an external predicted host stays in the external zone, clear of the attacker', () => {
  const PUBLIC = '8.8.8.8';
  const base = mixed(4, 2);
  const g = buildDecisionGraph({
    ...base,
    nodes: [...base.nodes, node(PUBLIC, 'external', 'External')],
    edges: [...base.edges, edge(VICTIM, PUBLIC)],
    roles: { ...roles, next: PUBLIC },
  });
  for (const size of [{ width: 672, height: 496 }, SIZE, { width: 420, height: 340 }]) {
    const pos = layoutGraph(g, { ...size, mode: 'force' });
    assert.ok(pos.get(PUBLIC)!.x < zoneSplit(g.nodes, size.width)!.divider);
    assert.ok(Math.abs(pos.get(PUBLIC)!.y - pos.get(ATTACKER)!.y) >= 75);
  }
});

test('new links and repeated layouts do not move hosts on a small canvas', () => {
  const size = { width: 656, height: 504 };
  const base = mixed(14, 2);
  const g = buildDecisionGraph(base);
  assert.equal(g.nodes.length, MAX_VISIBLE);
  const first = layoutGraph(g, { ...size, mode: 'force' });
  assert.deepEqual([...layoutGraph(g, { ...size, mode: 'force', previous: first })].sort(), [...first].sort());
  const linked = buildDecisionGraph({ ...base, edges: [...base.edges, edge('10.0.0.21', '10.0.0.29')] });
  const after = layoutGraph(linked, { ...size, mode: 'force', previous: first });
  for (const [id, p] of first) assert.deepEqual(after.get(id), p, id);
  // A crowded case where the relaxation cannot fully clear a host of a fixed place.
  const busy = buildDecisionGraph(mixed(18, 1));
  const laid = layoutGraph(busy, { ...size, mode: 'force' });
  assert.deepEqual([...layoutGraph(busy, { ...size, mode: 'force', previous: laid })].sort(), [...laid].sort());
});

test('radial hosts keep their place when a new one appears', () => {
  const base = input();
  const before = layoutGraph(buildDecisionGraph(base), { ...SIZE, mode: 'radial' });
  const g = buildDecisionGraph({ ...base, nodes: [...base.nodes, node('10.0.0.50'), node('10.0.0.51')] });
  const after = layoutGraph(g, { ...SIZE, mode: 'radial', previous: before });
  for (const [id, p] of before) assert.deepEqual(after.get(id), p, id);
  const points = [...after.values()];
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
    assert.ok(Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y) > 60, `${i}/${j}`);
  }
});

test('broadcast and multicast addresses are never drawn', () => {
  const base = input();
  const g = buildDecisionGraph({
    ...base,
    nodes: [...base.nodes, node('10.0.0.255', 'server'), node('224.0.0.251')],
    edges: [...base.edges, edge(VICTIM, '10.0.0.255', 9000), edge(VICTIM, '224.0.0.251', 9000)],
  });
  assert.ok(!g.nodes.some(n => n.ip.endsWith('.255') || n.ip.startsWith('224.')));
  assert.ok(!g.links.some(l => l.target.includes('255') || l.target.includes('224.')));
});

test('symbols: suspicious red diamond, victim orange circle, next yellow, internal blue, external purple square', () => {
  const PUBLIC = '8.8.8.8';
  const base = input();
  const g = buildDecisionGraph({ ...base, nodes: [...base.nodes, node(PUBLIC, 'external', 'External')], edges: [...base.edges, edge(OTHER, PUBLIC)] });
  const at = (ip: string) => g.nodes.find(n => n.ip === ip)!;
  assert.deepEqual([at(ATTACKER).symbol, at(ATTACKER).shape, at(ATTACKER).color], ['suspicious', 'diamond', SYMBOL_COLOR.suspicious]);
  assert.deepEqual([at(VICTIM).symbol, at(VICTIM).shape, at(VICTIM).color], ['victim', 'circle', SYMBOL_COLOR.victim]);
  assert.deepEqual([at(NEXT).symbol, at(NEXT).color], ['next', SYMBOL_COLOR.next]);
  assert.deepEqual([at(OTHER).symbol, at(OTHER).shape, at(OTHER).color], ['internal', 'circle', SYMBOL_COLOR.internal]);
  assert.deepEqual([at(PUBLIC).symbol, at(PUBLIC).shape, at(PUBLIC).color], ['external', 'square', SYMBOL_COLOR.external]);
  assert.ok(ENTITY_SYMBOLS.victim.halo && !ENTITY_SYMBOLS.next.halo && ENTITY_SYMBOLS.next.dashedRing, 'victim and next are told apart by more than colour');
});

test('an internal host flagged suspicious is a red diamond; the victim stays an orange circle', () => {
  const base = input();
  const nodes = base.nodes.map(n => (n.ip === VICTIM || n.ip === OTHER ? { ...n, type: 'suspicious' as const, label: 'Workstation (suspicious)' } : n));
  const g = buildDecisionGraph({ ...base, nodes });
  assert.deepEqual([g.nodes.find(n => n.ip === OTHER)!.shape, g.nodes.find(n => n.ip === OTHER)!.caption], ['diamond', 'Suspicious']);
  assert.equal(g.nodes.find(n => n.ip === VICTIM)!.shape, 'circle');
});

test('one of our hosts becomes a red diamond when it is the attacker', () => {
  const g = buildDecisionGraph({ ...input(), roles: { suspicious: OTHER, victim: VICTIM, next: NEXT } });
  const h = g.nodes.find(n => n.ip === OTHER)!;
  assert.deepEqual([h.symbol, h.shape, h.caption], ['suspicious', 'diamond', 'Suspicious']);
});

// ── The host after next ──

const AFTER = '10.0.0.9';
const withAfter = (over: Partial<DecisionInput> = {}): DecisionInput => {
  const base = input();
  return {
    ...base,
    nodes: [...base.nodes, node(AFTER)],
    edges: [...base.edges, edge(NEXT, AFTER)],
    roles: { ...roles, afterNext: AFTER },
    ...over,
  };
};

test('the host after next is drawn with a weaker dashed link from the next host', () => {
  const g = buildDecisionGraph(withAfter());
  assert.equal(g.afterNextId, AFTER);
  const n = g.nodes.find(x => x.id === AFTER)!;
  assert.deepEqual([n.role, n.symbol, n.color, n.caption], ['afterNext', 'afterNext', SYMBOL_COLOR.next, 'After next']);
  const hop = g.links.filter(l => l.kind === 'afterNext');
  assert.deepEqual(hop.map(l => [l.source, l.target]), [[NEXT, AFTER]]);
  // It replaces the observed link between the same two hosts.
  assert.equal(g.links.filter(l => [l.source, l.target].sort().join() === [NEXT, AFTER].sort().join()).length, 1);
  const style = viewStyle(g, {});
  const after = style.links.find(l => l.id === hop[0].id)!, next = style.links.find(l => l.predicted)!;
  assert.ok(after.dashed && !after.glow && after.opacity < next.opacity && after.width < next.width);
  assert.equal(after.color, SYMBOL_COLOR.next);
  assert.ok(style.nodes.get(AFTER)!.opacity < 1);
  assert.ok(nodeRadius(n) < nodeRadius(g.nodes.find(x => x.id === NEXT)!));
});

test('no host after next without a live predicted next host, or when it repeats a role', () => {
  assert.equal(buildDecisionGraph(withAfter({ running: false })).afterNextId, null);
  assert.equal(buildDecisionGraph(withAfter({ forecast: { current_stage: 'Normal Activity', is_benign: true } })).afterNextId, null);
  assert.equal(buildDecisionGraph(withAfter({ roles: { ...roles, next: null, afterNext: AFTER } })).afterNextId, null);
  assert.equal(predictedAfterNextHost(attack, true, { ...roles, afterNext: VICTIM }), null);
  assert.equal(predictedAfterNextHost(attack, true, { ...roles, afterNext: '10.0.0.255' }), null);
  const g = buildDecisionGraph(input());
  assert.equal(g.afterNextId, null);
  assert.ok(!g.links.some(l => l.kind === 'afterNext'));
});

test('the host after next is placed further along the path, inside the canvas', () => {
  const g = buildDecisionGraph(withAfter());
  for (const size of [{ width: 900, height: 560 }, { width: 460, height: 420 }]) {
    for (const mode of ['force', 'radial'] as const) {
      const pos = layoutGraph(g, { ...size, mode });
      const f = frame(size.width, size.height);
      const p = pos.get(AFTER)!;
      assert.ok(p.x >= f.minX - 1 && p.x <= f.maxX + 1 && p.y >= f.minY - 1 && p.y <= f.maxY + 1, `${mode} ${size.width}`);
      // On a narrow canvas it is lifted off the line, so it may sit a little to the left of the next host.
      assert.ok(p.x >= pos.get(NEXT)!.x - 40, `${mode} ${size.width}: after next is not behind the next host`);
      const d = Math.hypot(p.x - pos.get(NEXT)!.x, p.y - pos.get(NEXT)!.y);
      assert.ok(d > 60, `${mode} ${size.width}: clear of the next host (${d})`);
    }
  }
});

test('an earlier victim stays marked compromised (orange, no glow) and a paused run says so', () => {
  const g = buildDecisionGraph(input({ roles: { ...roles, compromised: [OTHER] } }));
  const n = g.nodes.find(x => x.id === OTHER)!;
  assert.deepEqual([n.role, n.symbol, n.color, n.caption], ['compromised', 'compromised', SYMBOL_COLOR.victim, 'Compromised']);
  assert.equal(ENTITY_SYMBOLS.compromised.halo, false);
  // The attacker keeps its own role even when listed as an earlier victim.
  assert.equal(buildDecisionGraph(input({ roles: { ...roles, compromised: [ATTACKER] } })).nodes.find(x => x.id === ATTACKER)!.role, 'attacker');
  assert.equal(predictionNotice(attack, false, null, true), 'Session paused. Resume it to predict again.');
  assert.equal(predictionNotice(attack, false, null), 'Session stopped. No live prediction.');
});
