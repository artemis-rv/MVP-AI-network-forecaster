// NEXTRACE AI — What the Attack Path Forecaster graph draws, worked out from the simulator's own state.
// Pure: no React. The symbols and colours are the shared ones (lib/entitySymbols.ts), so the forecaster
// reads exactly like the Attack Prediction entity graph.
//
// Simulator state -> symbol (first match wins):
//   next        best open candidate's target (the step the simulator takes next)   yellow circle, NEXT tag
//   afterNext   the simulator's own projected step right after next                 faint yellow circle, THEN tag
//   attacker    a 'suspicious' or live-flagged host, or the first step's source     red diamond
//   victim      target of the latest confirmed step (the host attacked now)         orange circle with glow ring
//   compromised every other compromised host (attacked earlier in the chain)        orange body, no glow ring
//   projected   later steps of the simulator's projected plan (inside the K horizon) blue/purple, caption "Projected K+n"
//   none        any other host: internal = blue circle, external = purple square
//
// Links (direction is the way the attack moves, which may be against the traffic direction):
//   attackLatest  the step into the current victim      red arrow, traced in when the step happens
//   attack        earlier confirmed steps               red arrow, a little fainter
//   next          victim side -> next host              thick yellow arrow with a glow, animated while running
//   afterNext     next -> after next                    dashed yellow arrow, width 1.75, opacity 0.55
//   candidate     other open candidates                 thin dashed grey arrow
//   projected     later projected steps                 dotted faint yellow arrow
//   baseline      any other observed link               thin grey line
// Nothing is drawn that the snapshot does not hold: a predicted step with no link between the two hosts
// colours the hosts only, it does not get an invented line.

import { ENTITY_SYMBOLS, symbolExtent, type SymbolKind, type SymbolShape } from '../../lib/entitySymbols.ts';
import { RADIUS } from '../investigation/entity-graph/decision.ts';
import type {
  AttackStep, CandidateEdge, ForecastStepInfo, TopologyEdge, TopologyNode,
} from '@/store/simplifiedSimulatorStore';

export type SimRole = 'next' | 'afterNext' | 'attacker' | 'victim' | 'compromised' | 'projected' | null;
export type SimLinkKind = 'attackLatest' | 'attack' | 'next' | 'afterNext' | 'candidate' | 'projected' | 'baseline';
export type SimStatus = 'idle' | 'running' | 'paused' | 'completed';

export interface SimGraphNode {
  id: string;
  node: TopologyNode;
  role: SimRole;
  /** Shared symbol: 'victim' for the current victim and for earlier compromised hosts (drawn without the glow). */
  kind: SymbolKind;
  shape: SymbolShape;
  scope: 'internal' | 'external';
  radius: number;
  /** Distance from the centre to the outside of the body. */
  extent: number;
  /** Role in words, shown under the address; null for a host with no role. */
  roleText: string | null;
  /** Step number of a projected host. */
  projectedStep?: number;
}

export interface SimGraphLink {
  id: string;
  source: string;
  target: string;
  kind: SimLinkKind;
  /** Label of the link (always shown for the next step, on hover for the others). */
  label: string;
}

export interface SimGraph {
  nodes: SimGraphNode[];
  links: SimGraphLink[];
  nextId: string | null;
  afterNextId: string | null;
  victimId: string | null;
  attackerIds: string[];
  /** Kinds on screen, in legend order, plus whether an earlier compromised host is shown. */
  kinds: SymbolKind[];
  hasCompromised: boolean;
}

export interface SimGraphInput {
  status: SimStatus;
  nodes: readonly TopologyNode[];
  edges: readonly TopologyEdge[];
  compromised: ReadonlySet<string>;
  attackChain: readonly AttackStep[];
  candidateEdges: readonly CandidateEdge[];
  projectedPlan: readonly ForecastStepInfo[];
}

const ROLE_TEXT: Record<Exclude<SimRole, null | 'projected'>, string> = {
  next: 'Next target',
  afterNext: 'Then (after next)',
  attacker: 'Attacker',
  victim: 'Victim',
  compromised: 'Compromised',
};

const samePair = (a: string, b: string, c: string, d: string) => (a === c && b === d) || (a === d && b === c);

export function scopeOf(node: TopologyNode): 'internal' | 'external' {
  return node.category === 'external' || node.category === 'suspicious' ? 'external' : 'internal';
}

/**
 * The host the simulator would attack after the next one: the entry of its own projected plan that follows
 * the next host's entry. Null when the next host is not in the plan, the plan ends there (K horizon), or
 * the entry does not continue from a host the attacker holds by then.
 */
export function afterNextStep(plan: readonly ForecastStepInfo[], nextId: string | null, compromised: ReadonlySet<string>): ForecastStepInfo | null {
  if (!nextId) return null;
  const i = plan.findIndex(p => p.targetId === nextId);
  const step = i >= 0 ? plan[i + 1] : undefined;
  if (!step) return null;
  const holds = compromised.has(step.sourceId) || step.sourceId === nextId;
  if (!holds || step.targetId === nextId || compromised.has(step.targetId)) return null;
  return step;
}

export function buildForecastGraph(input: SimGraphInput): SimGraph {
  const { status, nodes, edges, compromised, attackChain, projectedPlan } = input;
  // A completed run has no next step, even if paths remain beyond the K horizon.
  const open = status === 'completed' ? [] : input.candidateEdges;
  const best = open[0] ?? null;
  const ids = new Set(nodes.map(n => n.id));
  const nextId = best && ids.has(best.target) ? best.target : null;
  const after = afterNextStep(projectedPlan, nextId, compromised);
  const afterNextId = after && ids.has(after.targetId) ? after.targetId : null;
  const latest = attackChain.length > 0 ? attackChain[attackChain.length - 1] : null;
  const victimId = latest && ids.has(latest.targetId) ? latest.targetId : null;

  // Attackers come from the data: a threat-actor host, a host the live store flagged suspicious
  // (internal ones included), or the source of the first step. A step from a host to itself is the
  // simulator's foothold placeholder and names no attacker.
  // A host the attack has reached is a victim first, as in the entity graph: a flag raised on it later
  // (because it now attacks others) does not turn it into the attacker. An outside host reached by a step
  // (C2 or exfiltration destination) is not "compromised" by it.
  const reached = new Set(attackChain.filter(s => s.sourceId !== s.targetId).map(s => s.targetId));
  const byId = new Map(nodes.map(n => [n.id, n]));
  const attackers = new Set(nodes.filter(n => n.category === 'suspicious' || (n.flagged && !reached.has(n.id))).map(n => n.id));
  const first = attackChain[0];
  if (first && first.sourceId !== first.targetId && ids.has(first.sourceId)) attackers.add(first.sourceId);
  const isOutside = (id: string) => { const n = byId.get(id); return !!n && scopeOf(n) === 'external'; };

  // Later steps of the projected plan, beyond the next and after-next hosts.
  const afterIdx = after ? projectedPlan.indexOf(after) : -1;
  const nextIdx = nextId ? projectedPlan.findIndex(p => p.targetId === nextId) : -1;
  const from = Math.max(afterIdx, nextIdx) + 1;
  const projected = projectedPlan.filter((p, i) =>
    p.status === 'projected' && i >= from && !compromised.has(p.targetId) && p.targetId !== nextId && p.targetId !== afterNextId);
  const projectedById = new Map(projected.map(p => [p.targetId, p]));

  const kinds = new Set<SymbolKind>();
  let hasCompromised = false;
  const outNodes: SimGraphNode[] = nodes.map(node => {
    const scope = scopeOf(node);
    let role: SimRole = null;
    if (node.id === nextId) role = 'next';
    else if (node.id === afterNextId) role = 'afterNext';
    else if (attackers.has(node.id)) role = 'attacker';
    else if (node.id === victimId && !isOutside(node.id)) role = 'victim';
    else if (compromised.has(node.id) && !isOutside(node.id)) role = 'compromised';
    else if (projectedById.has(node.id)) role = 'projected';

    const kind: SymbolKind =
      role === 'next' ? 'next'
        : role === 'afterNext' ? 'afterNext'
          : role === 'attacker' ? 'suspicious'
            : role === 'victim' || role === 'compromised' ? 'victim'
              : scope;
    // An earlier compromised host outside the organisation keeps the external square.
    const shape: SymbolShape = role === 'compromised' && scope === 'external' ? 'square' : ENTITY_SYMBOLS[kind].shape;
    const radius = role === 'next' ? RADIUS.next
      : role === 'afterNext' ? RADIUS.afterNext
        : role === 'attacker' || role === 'victim' ? RADIUS.stage
          : role === 'compromised' ? RADIUS.afterNext
            : RADIUS.other;

    if (role === 'compromised') hasCompromised = true;
    else kinds.add(kind);

    const step = projectedById.get(node.id);
    return {
      id: node.id,
      node,
      role,
      kind,
      shape,
      scope,
      radius,
      extent: symbolExtent(shape, radius),
      roleText: role === 'projected' ? `Projected K+${step?.step ?? '?'}` : role ? ROLE_TEXT[role] : null,
      projectedStep: step?.step,
    };
  });

  const links: SimGraphLink[] = edges.filter(e => ids.has(e.source) && ids.has(e.target)).map(edge => {
    // Chain steps are confirmed, and so is an observed attack link between compromised hosts
    // (the step-0 entry skips the gateway, so it matches no single link).
    const stepIdx = attackChain.findIndex(s => samePair(s.sourceId, s.targetId, edge.source, edge.target));
    const step = stepIdx >= 0 ? attackChain[stepIdx] : undefined;
    const observed = edge.isObservedAttack && compromised.has(edge.source) && compromised.has(edge.target);
    const base = { id: edge.id, source: edge.source, target: edge.target };

    if (step || observed) {
      const isLatest = !!step && step === latest;
      return {
        ...base,
        source: step?.sourceId ?? edge.source,
        target: step?.targetId ?? edge.target,
        kind: isLatest ? 'attackLatest' : 'attack',
        label: step ? `Attack step ${step.step}: ${step.techniqueId} (${edge.protocol})` : `Observed attack (${edge.protocol})`,
      };
    }
    if (best && nextId && samePair(best.source, best.target, edge.source, edge.target)) {
      return { ...base, source: best.source, target: best.target, kind: 'next', label: `Next: ${best.techniqueId} · risk ${best.priority}` };
    }
    if (after && afterNextId && samePair(after.sourceId, after.targetId, edge.source, edge.target)) {
      return { ...base, source: after.sourceId, target: after.targetId, kind: 'afterNext', label: `Then: ${after.techniqueId} · risk ${after.riskScore}` };
    }
    const cand = open.find(c => samePair(c.source, c.target, edge.source, edge.target));
    if (cand) {
      return { ...base, source: cand.source, target: cand.target, kind: 'candidate', label: `Candidate: ${cand.techniqueId} · risk ${cand.priority}` };
    }
    const proj = projected.find(p => samePair(p.sourceId, p.targetId, edge.source, edge.target));
    if (proj) {
      return { ...base, source: proj.sourceId, target: proj.targetId, kind: 'projected', label: `Projected K+${proj.step}: ${proj.techniqueId}` };
    }
    return { ...base, kind: 'baseline', label: edge.protocol };
  });

  const order: SymbolKind[] = ['suspicious', 'victim', 'next', 'afterNext', 'internal', 'external'];
  return {
    nodes: outNodes,
    links,
    nextId,
    afterNextId,
    victimId,
    attackerIds: [...attackers],
    kinds: order.filter(k => kinds.has(k)),
    hasCompromised,
  };
}

// ── Layout: left to right, the way the attack moves (internet on the left, crown jewels on the right) ──

export const COLUMN_GAP = 190;
export const ROW_GAP = 160;
const PER_COLUMN = 5;

/** Fixed places for the default enterprise topology: [column, row]. */
const FIXED: Record<string, [number, number]> = {
  '198.51.100.44': [0, 1], // Attacker
  '10.0.0.1':      [1, 1], // Gateway
  '10.0.1.10':     [2, 1], // DMZ Web App
  '10.0.2.15':     [3, 0], // App Core Server
  '10.0.2.60':     [3, 2], // HR Workstation
  '10.0.2.55':     [4, 1], // Admin Workstation
  '10.0.3.20':     [5, 0], // Production SQL Database
  '10.0.3.5':      [5, 2], // Domain Controller
};

const CATEGORY_TIER: Record<TopologyNode['category'], number> = {
  suspicious: 0, external: 0, gateway: 1, server: 2, workstation: 3, internal: 3, database: 4,
};

/** Centre of every host. Tiers become columns; a tier with more than five hosts takes several columns. */
export function layoutForecastGraph(nodes: readonly TopologyNode[]): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  if (nodes.length > 0 && nodes.every(n => FIXED[n.ip])) {
    for (const n of nodes) {
      const [c, r] = FIXED[n.ip];
      out.set(n.id, { x: c * COLUMN_GAP, y: r * ROW_GAP });
    }
    return out;
  }
  const tiers: TopologyNode[][] = [[], [], [], [], []];
  for (const n of nodes) tiers[CATEGORY_TIER[n.category] ?? 3].push(n);
  const columns: TopologyNode[][] = [];
  for (const tier of tiers) {
    for (let i = 0; i < tier.length; i += PER_COLUMN) columns.push(tier.slice(i, i + PER_COLUMN));
  }
  const tallest = Math.max(1, ...columns.map(c => c.length));
  columns.forEach((col, c) => {
    const offset = ((tallest - col.length) * ROW_GAP) / 2;
    col.forEach((n, r) => out.set(n.id, { x: c * COLUMN_GAP, y: offset + r * ROW_GAP }));
  });
  return out;
}
