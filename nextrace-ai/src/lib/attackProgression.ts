// NEXTRACE AI — Who is attacking, who is being hit, who is next and who would follow.
// Pure (no React): derived only from the grouped (significant) activities, the forecast and the
// observed connections. Nothing is named that the data does not support.
//
// Rules
//   victim      the host the forecaster locked on (forecast.target), else the target of the latest
//               activity from the suspicious host. When the predicted next host is then seen being
//               attacked, it becomes the victim: the roles move on instead of freezing on the first host.
//   suspicious  the source of the earliest activity against the victim (stable as packets arrive).
//   next        only while an attack stage is forecast: the victim's busiest observed peer that is an
//               internal unicast host (not flagged suspicious or external; a lateral next victim is never an
//               internet host), not an earlier victim, and not yet attacked when possible. Falls back to an
//               unattacked internal server when the victim has no such peer; otherwise there is no next host.
//   afterNext   the same rule applied once more from the next host: its busiest observed peer that is an
//               internal unicast host, not flagged suspicious, not already suspicious / victim / next, and
//               not yet attacked when possible. It is the host the attack would reach after the next one if
//               it keeps moving along connections that were actually seen (the Attack Path Forecaster
//               expands candidates the same way, along observed edges). No peer → no afterNext. There is
//               deliberately no server fallback here: a host the next one never talked to is not a path.
//   compromised earlier victims of this incident, in order, after the roles moved on. They stay marked
//               (orange, no glow) and are never picked as next or after-next again.

import { isUnicastHost } from './hosts.ts';
import type { ForecastResult } from '@/types/forecast';
import type { LiveEdge, LiveNode } from '@/types/live';
import type { GroupedActivity } from '@/lib/activityGrouping';

export interface AttackRoles {
  suspicious: string | null;
  victim: string | null;
  next: string | null;
  /** Host the attack would reach after `next` (see the rules above). Null whenever `next` is null. */
  afterNext?: string | null;
  /** Earlier victims of this incident (before the roles moved on), oldest first. */
  compromised?: string[];
}

/** What the previous derivation decided, so picks stay stable and the roles can move on. */
export interface RolesMemory {
  /** Victim named by the forecast / the data before any move-on. A change means a different incident. */
  base: string | null;
  victim: string | null;
  next: string | null;
  afterNext: string | null;
  /** The next host was already a target when it was picked: being attacked then is not news. */
  nextWasTarget: boolean;
  /** Earlier victims of this incident, oldest first (empty until the roles move on). */
  earlier?: string[];
}

export const isIpv4 = (s: string | null | undefined): s is string => !!s && /^\d{1,3}(\.\d{1,3}){3}$/.test(s);

/** Same private ranges the live store uses to call a host internal. */
export function isPrivateAddress(ip: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(ip);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  }
  const l = ip.toLowerCase();
  return l.includes(':') && (l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80'));
}

/** An internal, unicast host that the live store has not flagged as suspicious or external. */
export function isInternalHost(ip: string, nodes: readonly LiveNode[]): boolean {
  if (!isUnicastHost(ip) || !isPrivateAddress(ip)) return false;
  const n = nodes.find(x => x.ip === ip);
  return !n || n.type === 'internal' || n.type === 'server';
}

/** Observed peers of `host` with their total packet count, skipping `excluded` and non-hosts. */
function peersOf(host: string, edges: readonly LiveEdge[], excluded: ReadonlySet<string | null>): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of edges) {
    const peer = e.from === host ? e.to : e.to === host ? e.from : null;
    if (!peer || excluded.has(peer) || !isUnicastHost(peer)) continue;
    out.set(peer, (out.get(peer) ?? 0) + (e.packetCount ?? 0));
  }
  return out;
}

/** Unattacked first, then busiest; the previous pick is kept while it is still a valid, unattacked candidate. */
function pickPeer(peers: Map<string, number>, attacked: ReadonlySet<string>, previous: string | null | undefined): string | null {
  if (previous && peers.has(previous) && !attacked.has(previous)) return previous;
  const ranked = [...peers.entries()].sort((a, b) =>
    Number(attacked.has(a[0])) - Number(attacked.has(b[0])) || b[1] - a[1] || a[0].localeCompare(b[0], undefined, { numeric: true }));
  return ranked[0]?.[0] ?? null;
}

export function deriveAttackState(
  forecast: ForecastResult | null,
  significant: readonly GroupedActivity[],
  nodes: readonly LiveNode[],
  edges: readonly LiveEdge[],
  memory: RolesMemory | null = null,
): { roles: AttackRoles; memory: RolesMemory } {
  const latest = [...significant].sort((a, b) => b.lastSeen - a.lastSeen);
  const byFirst = [...significant].sort((a, b) => a.firstSeen - b.firstSeen);
  // A host that some activity was aimed at (not just one it sent from).
  const targets = new Set(significant.flatMap(a => a.targets.filter(t => !a.sources.includes(t))));
  const attackerOf = (v: string) => byFirst.find(a => a.targets.includes(v))?.sources.find(s => s !== v) ?? null;

  // Victim named by the forecast (locked for the session), else by the latest activity.
  let base: string | null = isIpv4(forecast?.target) && isUnicastHost(forecast!.target!) ? forecast!.target : null;
  let suspicious = (base ? attackerOf(base) : null) ?? latest[0]?.sources[0] ?? null;
  if (!base && suspicious) {
    base = latest.filter(a => a.sources.includes(suspicious)).flatMap(a => a.targets).find(t => t !== suspicious && isUnicastHost(t)) ?? null;
  }
  if (base === suspicious) base = null;

  // Move on: the predicted next host has now been attacked, so it is the victim. A move-on made earlier
  // holds while the same incident goes on (same base victim) and that host is still a target.
  let victim = base;
  let earlier: string[] = [];
  const firstAttacker = suspicious;
  if (base && memory && memory.base === base) {
    const advanced = !!memory.next && !memory.nextWasTarget && targets.has(memory.next);
    const promoted = advanced ? memory.next
      : memory.victim && memory.victim !== base && targets.has(memory.victim) ? memory.victim
        : null;
    if (promoted && promoted !== suspicious && isUnicastHost(promoted)) {
      victim = promoted;
      suspicious = attackerOf(promoted) ?? suspicious;
      // Moving on adds the victim we leave behind to the earlier ones; holding keeps the list.
      const before = memory.earlier ?? [];
      earlier = (advanced && memory.victim ? [...before, memory.victim] : before).filter((ip, i, all) => ip !== promoted && all.indexOf(ip) === i);
    }
  }

  let next: string | null = null;
  let afterNext: string | null = null;
  if (forecast && !forecast.is_benign && victim) {
    const attacked = new Set(significant.flatMap(a => [...a.sources, ...a.targets]));
    // The earlier victims and the attacker of a move-on are not candidates either.
    const excluded = new Set<string | null>([suspicious, victim, base, firstAttacker, ...earlier]);
    const internalPeers = (host: string, skip: ReadonlySet<string | null>) => {
      const peers = peersOf(host, edges, skip);
      for (const ip of [...peers.keys()]) if (!isInternalHost(ip, nodes)) peers.delete(ip);
      return peers;
    };
    next = pickPeer(internalPeers(victim, excluded), attacked, memory?.next)
      ?? nodes.find(n => n.type === 'server' && isInternalHost(n.ip, nodes) && !excluded.has(n.ip) && !attacked.has(n.ip))?.ip
      ?? null;
    if (next) afterNext = pickPeer(internalPeers(next, new Set([...excluded, next])), attacked, memory?.afterNext);
  }

  return {
    roles: { suspicious, victim, next, afterNext, compromised: earlier.filter(ip => ip !== suspicious) },
    memory: { base, victim, next, afterNext, nextWasTarget: !!next && targets.has(next), earlier },
  };
}

/**
 * Roles without memory, or with the previous pick (legacy: the previous next host only, which keeps it
 * stable but cannot move the roles on) or the full memory of the previous call.
 */
export function deriveAttackRoles(
  forecast: ForecastResult | null,
  significant: readonly GroupedActivity[],
  nodes: readonly LiveNode[],
  edges: readonly LiveEdge[],
  previous: string | RolesMemory | null = null,
): AttackRoles {
  const memory: RolesMemory | null = typeof previous === 'string'
    ? { base: null, victim: null, next: previous, afterNext: null, nextWasTarget: true, earlier: [] }
    : previous;
  return deriveAttackState(forecast, significant, nodes, edges, memory).roles;
}
