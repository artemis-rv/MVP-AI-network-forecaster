// Unit tests for the 3D graph's text-overlay layout helpers (label declutter, zones, framing, text).
// Run with `npm test` (Node's built-in test runner; Node strips the TypeScript types).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compactCount, declutter, edgeLabelText, fitInView, isAttackPath, nodeLabelPriority, zoneBounds, type LabelBox, type NodeLabelFacts,
} from '../../src/components/investigation/entity-graph/overlayLayout.ts';

const VIEW = { w: 800, h: 500 };
const box = (id: string, x: number, y: number, priority: number, extra: Partial<LabelBox> = {}): LabelBox => ({ id, x, y, w: 100, h: 30, priority, ...extra });

test('declutter: overlapping labels — the higher priority one stays', () => {
  const out = declutter([box('low', 100, 100, 1), box('high', 120, 110, 10)], VIEW);
  assert.deepEqual([...out.keys()], ['high']);
});

test('declutter: non-overlapping labels all stay; order of input does not matter', () => {
  const a = declutter([box('a', 0, 0, 1), box('b', 300, 0, 1), box('c', 0, 200, 1)], VIEW);
  const b = declutter([box('c', 0, 200, 1), box('a', 0, 0, 1), box('b', 300, 0, 1)], VIEW);
  assert.equal(a.size, 3);
  assert.deepEqual([...a.keys()].sort(), [...b.keys()].sort());
});

test('declutter: a blocked label moves to its first free alternative instead of disappearing', () => {
  const out = declutter([
    box('role', 100, 100, 100),
    box('next', 110, 105, 50, { alternatives: [{ x: 110, y: 40 }, { x: 260, y: 100 }] }),
  ], VIEW);
  assert.equal(out.get('role'), 0);
  assert.equal(out.get('next'), 1);   // above
});

test('declutter: reserved UI areas and the viewport edge are never covered', () => {
  const toolbar = { x: 0, y: 0, w: 800, h: 48 };
  const out = declutter([box('under-toolbar', 50, 10, 99), box('free', 50, 100, 1), box('off-screen', 760, 480, 99)], VIEW, 3, [toolbar]);
  assert.deepEqual([...out.keys()], ['free']);
});

test('declutter: empty input', () => {
  assert.equal(declutter([], VIEW).size, 0);
});

const facts = (f: Partial<NodeLabelFacts>): NodeLabelFacts => ({
  selected: false, hovered: false, role: null, threat: 'none', isCluster: false, inFocus: false, dimmed: false, packets: 0, ...f,
});

test('label priority: selection > hover > forecast role > finding > group > plain, dimmed last', () => {
  const order = [
    nodeLabelPriority(facts({ selected: true })),
    nodeLabelPriority(facts({ hovered: true })),
    nodeLabelPriority(facts({ role: 'next' })),
    nodeLabelPriority(facts({ threat: 'high' })),
    nodeLabelPriority(facts({ isCluster: true })),
    nodeLabelPriority(facts({ packets: 1e9 })),
    nodeLabelPriority(facts({ dimmed: true })),
  ];
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1] > order[i], `rank ${i - 1} should beat rank ${i}`);
});

test('zone bounds: centroid, furthest member plus padding, minimum radius; bad points ignored', () => {
  const b = zoneBounds([{ x: -10, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: NaN, y: 0, z: 0 }], 5, 1);
  assert.deepEqual(b?.center, { x: 0, y: 0, z: 0 });
  assert.equal(b?.radius, 15);
  assert.equal(zoneBounds([{ x: 3, y: 3, z: 3 }], 2, 20)?.radius, 20);
  assert.equal(zoneBounds([]), null);
});

test('fit in view: every sphere ends up inside the frustum, centred', () => {
  const tan = Math.tan((40 * Math.PI) / 360);
  const items = [{ x: -50, y: 0, z: 0, r: 10 }, { x: 150, y: 20, z: 30, r: 10 }, { x: 40, y: -60, z: -20, r: 5 }];
  const f = fitInView(items, tan * 1.6, tan);
  assert.ok(f);
  assert.equal(f.cx, 50);   // (-60 + 160) / 2
  for (const it of items) {
    const depth = f.d - it.z;
    assert.ok(Math.abs(it.x - f.cx) + it.r <= depth * tan * 1.6 + 1e-6);
    assert.ok(Math.abs(it.y - f.cy) + it.r <= depth * tan + 1e-6);
  }
  assert.equal(fitInView([], tan, tan), null);
});

test('edge label text: protocol and compact packet count, singular/plural, capped protocol list', () => {
  assert.equal(edgeLabelText(['TCP'], 5949), 'TCP · 5.9k pkts');
  assert.equal(edgeLabelText(['DNS'], 1), 'DNS · 1 pkt');
  assert.equal(edgeLabelText(['TCP', 'UDP', 'DNS', 'TCP'], 20), 'TCP/UDP +1 · 20 pkts');
  assert.equal(edgeLabelText([], 0), 'traffic · 0 pkts');
  assert.equal(compactCount(1_250_000), '1.3M');
  assert.equal(compactCount(-5), '0');
});

test('attack path matches the 2D graph: suspicious ↔ victim only', () => {
  assert.equal(isAttackPath('suspicious', 'victim'), true);
  assert.equal(isAttackPath('victim', 'suspicious'), true);
  assert.equal(isAttackPath('victim', 'next'), false);
  assert.equal(isAttackPath(null, 'victim'), false);
});
