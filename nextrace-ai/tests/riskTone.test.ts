// Risk colour mapping and the contrast of the colours behind it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DARK_TONE, forecastTone, scoreTone, severityTone, worstTone } from '../src/lib/riskTone.ts';

test('score bands: 85+ critical, 65-84 high, 40-64 medium, below 40 low', () => {
  const expected: [number, string][] = [
    [100, 'critical'], [95, 'critical'], [85, 'critical'], [84, 'high'], [65, 'high'],
    [64, 'medium'], [40, 'medium'], [39, 'low'], [0, 'low'],
  ];
  for (const [score, tone] of expected) assert.equal(scoreTone(score), tone, String(score));
});

test('a score is banded by the whole number shown, and a missing score is neutral', () => {
  assert.equal(scoreTone(84.6), 'critical');
  assert.equal(scoreTone(84.4), 'high');
  for (const none of [null, undefined, Number.NaN]) assert.equal(scoreTone(none), 'neutral');
});

test('severity decides the tone, whatever the confidence', () => {
  assert.equal(severityTone('CRITICAL'), 'critical');
  assert.equal(severityTone('High'), 'high');
  assert.equal(severityTone('medium'), 'medium');
  assert.equal(severityTone('LOW'), 'low');
  assert.equal(severityTone('warning'), 'medium');
  assert.equal(severityTone(''), 'neutral');
  assert.equal(severityTone(undefined), 'neutral');
});

test('the worst severity of a list', () => {
  assert.equal(worstTone(['low', 'critical', 'high']), 'critical');
  assert.equal(worstTone(['low']), 'low');
  assert.equal(worstTone([]), 'neutral');
});

test('a forecast takes a risk tone only while it is live and names an attack', () => {
  const attack = { confidence: 0.95, is_benign: false, current_stage: 'Lateral Movement' };
  assert.equal(forecastTone(attack, true), 'critical');
  assert.equal(forecastTone({ ...attack, confidence: 0.7 }, true), 'high');
  assert.equal(forecastTone(attack, false), 'neutral');
  assert.equal(forecastTone(null, true), 'neutral');
  assert.equal(forecastTone({ ...attack, current_stage: 'No Active Session' }, true), 'neutral');
  assert.equal(forecastTone({ ...attack, is_benign: true }, true), 'ok');
});

// ── Contrast (WCAG AA, 4.5:1) of the --risk-* variables in both themes ──
const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function variables(selector: string): Record<string, string> {
  const blocks = [...css.matchAll(/^([^\s{}/;][^{};]*?)\s*\{([^}]*)\}/gm)].filter(m => m[1].trim() === selector);
  const found: Record<string, string> = {};
  for (const block of blocks) for (const m of block[2].matchAll(/--(risk-[a-z-]+):\s*(#[0-9a-fA-F]{6})/g)) found[m[1]] = m[2];
  return found;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// Card, page and raised surfaces the pages use.
const SURFACES = {
  ':root': ['#FFFFFF', '#F8FAFC', '#F1F5F9'],
  '[data-theme="dark"]': ['#020617', '#0B0F19', '#0F172A', '#111827', '#1E293B', '#1F2937'],
};

const mix = (fg: string, bg: string, share: number): string => `#${[1, 3, 5]
  .map(i => Math.round(parseInt(fg.slice(i, i + 2), 16) * share + parseInt(bg.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, '0'))
  .join('')}`;

test('the hex tones of the WebGL graph are the dark-theme variables', () => {
  const v = variables('[data-theme="dark"]');
  for (const [tone, hex] of Object.entries(DARK_TONE)) assert.equal(hex, v[`risk-${tone}`], tone);
});

test('a tone stays readable on the faint tints that components lay behind it', () => {
  // [tone share of the tint, surfaces under it]: top-bar pill, active entity row, matched packet row; timeline pills.
  const tints: Record<string, [number, string[]][]> = {
    ':root': [[0.06, ['#FFFFFF']], [0.04, ['#FFFFFF', '#F8FAFC']]],
    '[data-theme="dark"]': [[0.06, ['#111827', '#0B0F19']]],
  };
  for (const [selector, cases] of Object.entries(tints)) {
    const v = variables(selector);
    for (const tone of ['critical', 'high', 'medium', 'low', 'neutral', 'ok']) {
      for (const [share, surfaces] of cases) {
        for (const surface of surfaces) {
          const ratio = contrast(v[`risk-${tone}`], mix(v[`risk-${tone}`], surface, share));
          assert.ok(ratio >= 4.5, `${selector} ${tone} at ${share} on ${surface}: ${ratio.toFixed(2)}`);
        }
      }
    }
  }
  // Selected alert row, which carries the severity-coloured confidence figure.
  for (const [selector, fill] of [[':root', '#EFF3F9'], ['[data-theme="dark"]', '#22304A']]) {
    const v = variables(selector);
    for (const tone of ['critical', 'high', 'medium', 'low']) assert.ok(contrast(v[`risk-${tone}`], fill) >= 4.5, `${selector} ${tone} on ${fill}`);
  }
});

test('every tone is readable as text and under the on-tone colour, in both themes', () => {
  for (const [selector, surfaces] of Object.entries(SURFACES)) {
    const v = variables(selector);
    for (const tone of ['critical', 'high', 'medium', 'low', 'neutral', 'ok']) {
      const colour = v[`risk-${tone}`];
      assert.ok(colour && v[`risk-${tone}-bg`], `${selector} defines ${tone}`);
      for (const bg of [...surfaces, v[`risk-${tone}-bg`]]) {
        assert.ok(contrast(colour, bg) >= 4.5, `${selector} ${tone} on ${bg}: ${contrast(colour, bg).toFixed(2)}`);
      }
      assert.ok(contrast(v['risk-on'], colour) >= 4.5, `${selector} on-tone over ${tone}`);
    }
  }
});
