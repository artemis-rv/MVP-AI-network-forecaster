// Entity graph adapter + cluster tests. Run with `npm test` (Node's built-in runner; Node ≥ 22.18 strips TS types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraphModel, entityKind, logicalCluster, neighbourIndex } from '../../src/components/investigation/entity-graph/adapter.ts';
import {
  buildRenderSpec, clusterAnchors, clusterNodeId, createRenderCache, defaultExpanded, forceCluster, reconcile,
  type RenderNode,
} from '../../src/components/investigation/entity-graph/clusters.ts';

const node = (ip: string, type = 'internal', label = 'Workstation') => ({ id: ip, ip, label, type, x: 0, y: 0 });
const edge = (from: string, to: string, extra: Record<string, unknown> = {}) =>
  ({ id: `${from}->${to}`, from, to, label: 'TCP', suspicious: false, packetCount: 10, bytes: 1000, lastSeen: '2026-01-01T00:00:00Z', ...extra });

test('empty input gives an empty model', () => {
  const m = buildGraphModel({ nodes: [], edges: [] });
  assert.deepEqual(m.entities, []);
  assert.deepEqual(m.edges, []);
  assert.deepEqual(m.clusters, []);
  const spec = buildRenderSpec(m, { expanded: defaultExpanded(m) });
  assert.equal(spec.nodes.length, 0);
});

test('malformed records are dropped, not rendered', () => {
  const m = buildGraphModel({
    nodes: [null, 42, 'x', {}, { id: '' }, { id: 'a', ip: '10.0.0.1', type: 'bogus' }, node('10.0.0.2'), node('10.0.0.2')],
    edges: [null, {}, { from: '10.0.0.1' }, edge('10.0.0.1', '10.0.0.2', { packetCount: -5, bytes: Number.NaN })],
  });
  assert.equal(m.entities.length, 2);
  assert.equal(m.dropped.nodes, 6);           // null, 42, 'x', {}, empty id, duplicate
  assert.equal(m.dropped.edges, 3);
  const bogus = m.entities.find(e => e.id === 'a')!;
  assert.equal(bogus.classification, 'unknown');
  assert.equal(m.edges[0].packetCount, 0);
  assert.equal(m.edges[0].bytes, 0);
});

test('edges with missing endpoints are dropped', () => {
  const m = buildGraphModel({ nodes: [node('10.0.0.1')], edges: [edge('10.0.0.1', '10.9.9.9')] });
  assert.equal(m.edges.length, 0);
  assert.equal(m.dropped.edges, 1);
});

test('labels are sanitised and length-limited', () => {
  const m = buildGraphModel({ nodes: [{ id: 'h', ip: '10.0.0.5', type: 'internal', label: '<img src=x onerror=alert(1)>\u0007' + 'y'.repeat(500) }], edges: [] });
  const label = m.entities[0].label;
  assert.ok(label.length <= 120);
  assert.ok(!label.includes('\u0007'));
});

test('kinds follow the live classification and never invent infrastructure', () => {
  assert.equal(entityKind('10.0.0.1', 'Workstation', 'internal'), 'workstation');
  assert.equal(entityKind('10.0.0.200', 'Server', 'server'), 'server');
  assert.equal(entityKind('8.8.8.8', 'External', 'external'), 'external');
  assert.equal(entityKind('10.0.0.1', 'Server (suspicious)', 'suspicious'), 'server');
  assert.equal(entityKind('194.61.24.102', 'External (suspicious)', 'suspicious'), 'external');
  assert.equal(entityKind('10.0.0.9', 'Host (suspicious)', 'suspicious'), 'unknown');
  assert.equal(entityKind('10.0.0.1', 'Core router', 'internal'), 'infrastructure');
  assert.equal(entityKind('10.0.0.1', 'Workstation', 'internal'), 'workstation'); // address alone never makes a router
});

test('logical clusters: internal /24, one external group, unknown otherwise', () => {
  assert.deepEqual(logicalCluster('10.42.85.10', 'internal'), { id: '10.42.85.0/24', scope: 'internal' });
  assert.deepEqual(logicalCluster('203.0.113.9', 'external'), { id: 'external', scope: 'external' });
  assert.deepEqual(logicalCluster('not-an-ip', 'internal'), { id: 'unknown', scope: 'unknown' });
  assert.deepEqual(logicalCluster('fd00:1:2:3::5', 'internal'), { id: 'fd00:1:2:3::/64', scope: 'internal' });
});

test('risk and roles map to threat and a predicted edge', () => {
  const m = buildGraphModel({
    nodes: [node('10.0.0.1'), node('10.0.0.2'), node('1.2.3.4', 'suspicious', 'External (suspicious)')],
    edges: [edge('1.2.3.4', '10.0.0.1', { suspicious: true })],
    roles: { suspicious: '1.2.3.4', victim: '10.0.0.1', next: '10.0.0.2' },
    riskByIp: { '10.0.0.1': 'High' },
  });
  const byIp = Object.fromEntries(m.entities.map(e => [e.ip, e]));
  assert.equal(byIp['10.0.0.1'].threat, 'high');
  assert.equal(byIp['10.0.0.1'].role, 'victim');
  assert.equal(byIp['1.2.3.4'].threat, 'suspicious');
  assert.equal(byIp['10.0.0.2'].threat, 'none');
  const predicted = m.edges.filter(e => e.kind === 'predicted');
  assert.equal(predicted.length, 1);
  assert.equal(predicted[0].source, '10.0.0.1');
  assert.equal(predicted[0].target, '10.0.0.2');
  assert.equal(m.edges.filter(e => e.kind === 'inferred' || e.kind === 'mitigated').length, 0); // no fabricated overlays
});

test('disconnected and cyclic graphs are kept intact', () => {
  const m = buildGraphModel({
    nodes: [node('10.0.0.1'), node('10.0.0.2'), node('10.0.0.3'), node('10.0.1.7')],
    edges: [edge('10.0.0.1', '10.0.0.2'), edge('10.0.0.2', '10.0.0.3'), edge('10.0.0.3', '10.0.0.1')],
  });
  const spec = buildRenderSpec(m, { expanded: defaultExpanded(m) });
  assert.equal(spec.nodes.length, 4);   // 10.0.1.7 has no edges but is still shown
  assert.equal(spec.links.length, 3);   // the cycle survives (no DAG forcing)
  const idx = neighbourIndex(m.edges);
  assert.deepEqual([...idx.get('10.0.0.1')!.nodes].sort(), ['10.0.0.2', '10.0.0.3']);
  assert.equal(idx.get('10.0.1.7'), undefined);
});

test('collapsing a group aggregates its traffic into one node and summed links', () => {
  const m = buildGraphModel({
    nodes: [node('10.0.0.1'), node('10.0.0.2'), node('8.8.8.8', 'external', 'External'), node('9.9.9.9', 'external', 'External')],
    edges: [edge('10.0.0.1', '8.8.8.8'), edge('10.0.0.2', '9.9.9.9', { suspicious: true }), edge('10.0.0.1', '10.0.0.2')],
  });
  const spec = buildRenderSpec(m, { expanded: new Set(['10.0.0.0/24']) });
  const ext = spec.nodes.find(n => n.id === clusterNodeId('external'))!;
  assert.equal(ext.memberCount, 2);
  const toExt = spec.links.filter(l => l.target === clusterNodeId('external'));
  assert.equal(toExt.length, 2);
  const allCollapsed = buildRenderSpec(m, { expanded: new Set() });
  assert.equal(allCollapsed.nodes.length, 2);
  assert.equal(allCollapsed.links.length, 1);         // internal↔internal traffic folds into its group
  assert.equal(allCollapsed.links[0].packetCount, 20);
  assert.equal(allCollapsed.links[0].suspicious, true);
});

test('filters hide kinds and non-threat entities', () => {
  const m = buildGraphModel({
    nodes: [node('10.0.0.1'), node('10.0.0.200', 'server', 'Server'), node('10.0.0.3', 'suspicious', 'Workstation (suspicious)')],
    edges: [],
  });
  const all = defaultExpanded(m);
  assert.equal(buildRenderSpec(m, { expanded: all, hiddenKinds: new Set(['server']) }).nodes.length, 2);
  assert.deepEqual(buildRenderSpec(m, { expanded: all, threatsOnly: true }).nodes.map(n => n.id), ['10.0.0.3']);
});

test('render objects keep identity and position across attribute-only updates', () => {
  const nodes = [node('10.0.0.1'), node('10.0.0.2')];
  const m1 = buildGraphModel({ nodes, edges: [edge('10.0.0.1', '10.0.0.2')] });
  const cache = createRenderCache();
  const anchors = clusterAnchors(m1.clusters);
  const r1 = reconcile(cache, buildRenderSpec(m1, { expanded: defaultExpanded(m1) }), anchors);
  assert.equal(r1.structureChanged, true);
  const obj = r1.nodes[0];
  obj.x = 123; // the force engine moves it

  const m2 = buildGraphModel({ nodes, edges: [edge('10.0.0.1', '10.0.0.2', { packetCount: 99 })] });
  const r2 = reconcile(cache, buildRenderSpec(m2, { expanded: defaultExpanded(m2) }), anchors);
  assert.equal(r2.structureChanged, false);
  assert.equal(r2.nodes[0], obj);
  assert.equal(r2.nodes[0].x, 123);
  assert.equal(r2.links[0].packetCount, 99);

  const m3 = buildGraphModel({ nodes: [...nodes, node('10.0.0.3')], edges: [] });
  const r3 = reconcile(cache, buildRenderSpec(m3, { expanded: defaultExpanded(m3) }), anchors);
  assert.equal(r3.structureChanged, true);
  assert.equal(r3.nodes.find(n => n.id === '10.0.0.1'), obj);
});

test('large graphs start collapsed and the render cap is enforced', () => {
  const many = Array.from({ length: 300 }, (_, i) => node(`10.${Math.floor(i / 200)}.${(i % 200) >> 6}.${i % 64 + 1}`));
  const m = buildGraphModel({ nodes: many, edges: [] });
  assert.equal(defaultExpanded(m).size, 0);
  const capped = buildRenderSpec(m, { expanded: new Set(m.clusters.map(c => c.id)), maxRenderedNodes: 100 });
  const devices = capped.nodes.filter(n => n.kind !== 'cluster').length;
  assert.ok(devices <= 100, `devices=${devices}`);
});

test('cluster force pulls nodes toward their anchor', () => {
  const anchors = new Map([['g', { x: 100, y: 0, z: 0 }]]);
  const n: RenderNode = { id: 'n', kind: 'workstation', threat: 'none', clusterId: 'g', label: '', memberCount: 1, entity: null, cluster: null, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  const f = forceCluster(() => anchors, 0.1);
  f.initialize([n]);
  f(1);
  assert.ok((n.vx ?? 0) > 0);
});

for (const size of [50, 200, 1000]) {
  test(`adapter + layout spec timing at ${size} entities`, () => {
    const nodes = Array.from({ length: size }, (_, i) => node(`10.${i >> 16 & 255}.${i >> 8 & 255}.${i & 255}`, i % 7 === 0 ? 'server' : 'internal'));
    const edges = Array.from({ length: size * 2 }, (_, i) => edge(nodes[i % size].ip, nodes[(i * 7 + 3) % size].ip));
    const runs = 20;
    const t0 = performance.now();
    let rendered = 0;
    const cache = createRenderCache();
    for (let r = 0; r < runs; r++) {
      const m = buildGraphModel({ nodes, edges });
      const out = reconcile(cache, buildRenderSpec(m, { expanded: new Set(m.clusters.map(c => c.id)) }), clusterAnchors(m.clusters));
      rendered = out.nodes.length;
    }
    const ms = (performance.now() - t0) / runs;
    console.log(`  ${size} entities / ${size * 2} edges: ${ms.toFixed(2)} ms per full rebuild (${rendered} rendered nodes)`);
    assert.ok(ms < 100, `rebuild too slow: ${ms} ms`);
  });
}

test('links leaving the live edge window are retained (stale) while the node set is unchanged', () => {
  const nodes = [node('10.0.0.1'), node('10.0.0.2'), node('10.0.0.3')];
  const cache = createRenderCache();
  const m1 = buildGraphModel({ nodes, edges: [edge('10.0.0.1', '10.0.0.2'), edge('10.0.0.2', '10.0.0.3')] });
  const anchors = clusterAnchors(m1.clusters);
  reconcile(cache, buildRenderSpec(m1, { expanded: defaultExpanded(m1) }), anchors);
  const key = cache.structureKey;

  // 1→2 drops out of the window: no structure change, link kept and marked stale.
  const m2 = buildGraphModel({ nodes, edges: [edge('10.0.0.2', '10.0.0.3')] });
  const r2 = reconcile(cache, buildRenderSpec(m2, { expanded: defaultExpanded(m2) }), anchors);
  assert.equal(r2.structureChanged, false);
  assert.equal(cache.structureKey, key);
  assert.equal(r2.links.length, 2);
  assert.equal(r2.links.find(l => l.id === 'observed:10.0.0.1->10.0.0.2')?.stale, true);

  // It reappears: fresh again, still no structure change.
  const r3 = reconcile(cache, buildRenderSpec(m1, { expanded: defaultExpanded(m1) }), anchors);
  assert.equal(r3.structureChanged, false);
  assert.equal(r3.links.every(l => !l.stale), true);

  // A node-set change rebuilds and drops links that are no longer observed.
  const m4 = buildGraphModel({ nodes: [...nodes, node('10.0.0.4')], edges: [edge('10.0.0.2', '10.0.0.3')] });
  const r4 = reconcile(cache, buildRenderSpec(m4, { expanded: defaultExpanded(m4) }), anchors);
  assert.equal(r4.structureChanged, true);
  assert.equal(r4.links.length, 1);
});

test('device type follows the host classification; anything unproven is unknown', async () => {
  const { buildGraphModel, deviceTypeOf } = await import('../../src/components/investigation/entity-graph/adapter.ts');
  const m = buildGraphModel({ nodes: [
    { id: '10.0.0.5', ip: '10.0.0.5', label: 'Workstation', type: 'internal', x: 0, y: 0 },
    { id: '10.0.0.9', ip: '10.0.0.9', label: 'Server', type: 'server', x: 0, y: 0 },
    { id: '8.8.8.8', ip: '8.8.8.8', label: 'External', type: 'external', x: 0, y: 0 },
    { id: '10.0.0.7', ip: '10.0.0.7', label: '', type: 'suspicious', x: 0, y: 0 },
    { id: '10.0.0.1', ip: '10.0.0.1', label: 'Gateway router', type: 'internal', x: 0, y: 0 },
  ], edges: [] });
  const dt = Object.fromEntries(m.entities.map(e => [e.ip, e.deviceType]));
  assert.deepEqual(dt, { '10.0.0.5': 'workstation', '10.0.0.9': 'server', '8.8.8.8': 'external', '10.0.0.7': 'unknown', '10.0.0.1': 'router' });
  assert.equal(deviceTypeOf('unknown'), 'unknown');
});
