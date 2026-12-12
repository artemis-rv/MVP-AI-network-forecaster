// Unit tests for the radial 2D layout. Run with `npm test`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addressKey, arcPath, chordPath, labelOrientation, nodeSize, orderClusters, radialLayout, ringRadius,
} from '../../src/components/investigation/entity-graph/radialLayout.ts';
import { GROUP_PALETTE, groupColor } from '../../src/components/investigation/entity-graph/palette.ts';

const clusters = [
  { id: 'ext', scope: 'external' as const, label: 'External (internet)' },
  { id: 'b', scope: 'internal' as const, label: '10.42.85.0/24' },
  { id: 'a', scope: 'internal' as const, label: '10.9.1.0/24' },
  { id: 'u', scope: 'unknown' as const, label: 'Unknown' },
];

test('groups are ordered internal (numerically), external, unknown', () => {
  assert.deepEqual(orderClusters(clusters).map(c => c.id), ['a', 'b', 'ext', 'u']);
  assert.ok(addressKey('10.9.1.5') < addressKey('10.42.85.1'));
  assert.ok(addressKey('not-an-ip') > addressKey('255.255.255.255'));
});

test('hosts are grouped contiguously, ordered by address, clockwise from 12 o\'clock', () => {
  const nodes = [
    { id: 'x1', clusterId: 'ext', ip: '194.61.24.102' },
    { id: 'n10', clusterId: 'b', ip: '10.42.85.10' },
    { id: 'n2', clusterId: 'b', ip: '10.42.85.2' },
    { id: 'a1', clusterId: 'a', ip: '10.9.1.1' },
  ];
  const l = radialLayout(nodes, clusters, { radius: 100 });
  const order = [...l.points.entries()].sort((p, q) => p[1].angle - q[1].angle).map(([id]) => id);
  assert.deepEqual(order, ['a1', 'n2', 'n10', 'x1']);
  const first = l.points.get('a1')!;
  assert.ok(Math.abs(first.x) < 1e-9 && Math.abs(first.y + 100) < 1e-9, 'first host at the top');
  for (const p of l.points.values()) assert.ok(Math.abs(Math.hypot(p.x, p.y) - 100) < 1e-9, 'on the ring');
  assert.deepEqual(l.arcs.map(a => [a.clusterId, a.count]), [['a', 1], ['b', 2], ['ext', 1]]);
  // A gap separates groups: the step between groups is larger than inside a group.
  const ang = (id: string) => l.points.get(id)!.angle;
  assert.ok(ang('n2') - ang('a1') > ang('n10') - ang('n2') + 1e-9);
});

test('layout is deterministic and independent of input order', () => {
  const nodes = [{ id: 'p', clusterId: 'b', ip: '10.42.85.3' }, { id: 'q', clusterId: 'b', ip: '10.42.85.1' }, { id: 'r', clusterId: 'a', ip: '10.9.1.1' }];
  const a = radialLayout(nodes, clusters);
  const b = radialLayout([...nodes].reverse(), clusters);
  assert.deepEqual([...a.points.entries()].sort(), [...b.points.entries()].sort());
});

test('empty and single-host graphs', () => {
  const empty = radialLayout([], clusters);
  assert.equal(empty.points.size, 0);
  assert.equal(empty.arcs.length, 0);
  const one = radialLayout([{ id: 'only', clusterId: 'a' }], clusters, { radius: 50 });
  assert.deepEqual([one.points.get('only')!.x.toFixed(6), one.points.get('only')!.y.toFixed(6)], ['0.000000', '-50.000000']);
});

test('ring grows with the host count so labels keep their spacing', () => {
  assert.equal(ringRadius(3), 150);
  assert.ok(ringRadius(400) > ringRadius(200));
  assert.ok(Math.abs((2 * Math.PI * ringRadius(400, 16)) / 400 - 16) < 1e-9);
});

test('labels never read upside down: left half flips and anchors at the end', () => {
  assert.deepEqual(labelOrientation(0), { rotate: 0, anchor: 'start' });
  assert.deepEqual(labelOrientation(Math.PI), { rotate: 360, anchor: 'end' });
  assert.equal(labelOrientation(-Math.PI / 2).anchor, 'start');
  assert.equal(labelOrientation((3 * Math.PI) / 4).anchor, 'end');
});

test('chord, arc and node size helpers', () => {
  assert.equal(chordPath({ x: 100, y: 0 }, { x: 0, y: 100 }, 0.5), 'M100,0 Q25,25 0,100');
  assert.match(arcPath(100, 0, Math.PI / 2), /^M100\.0,0\.0 A100\.0,100\.0 0 0 1 0\.0,100\.0$/);
  assert.equal(arcPath(100, 1, 1), '');
  assert.equal(nodeSize(0, 100), 3.5);
  assert.equal(nodeSize(100, 100), 12);
  assert.equal(nodeSize(5, 0), 3.5);
  assert.ok(nodeSize(25, 100) < nodeSize(50, 100));
});

test('group colours: internal groups cycle the palette; external / unknown fixed; no role colours used', () => {
  assert.equal(groupColor('internal', 0), GROUP_PALETTE[0]);
  assert.equal(groupColor('internal', GROUP_PALETTE.length), GROUP_PALETTE[0]);
  assert.notEqual(groupColor('external', 0), groupColor('unknown', 0));
  for (const c of GROUP_PALETTE) assert.ok(!['#ef4444', '#f97316', '#eab308', '#f59e0b'].includes(c));
});
