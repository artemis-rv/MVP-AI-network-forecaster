// NEXTRACE AI — Host roles for the current attack: who is attacking, who is being hit, who is next.
// Derived from the grouped (significant) activities, the forecast and the observed connections.

import { useMemo, useRef } from 'react';
import type { ForecastResult } from '@/types/forecast';
import type { LiveEdge, LiveNode, PacketEvent } from '@/types/live';
import type { GroupedActivity } from '@/lib/activityGrouping';

export interface AttackRoles {
  suspicious: string | null;
  victim: string | null;
  next: string | null;
}

export type HostRole = 'suspicious' | 'victim' | 'next';

export const ROLE_STYLE: Record<HostRole, { label: string; color: string; bg: string; shadow: string }> = {
  suspicious: { label: 'Suspicious', color: '#ef4444', bg: '#fee2e2', shadow: 'rgba(239,68,68,0.3)' },
  victim:     { label: 'Victim',     color: '#f97316', bg: '#ffedd5', shadow: 'rgba(249,115,22,0.3)' },
  next:       { label: 'Next',       color: '#eab308', bg: '#fef9c3', shadow: 'rgba(234,179,8,0.3)' },
};

export const isIpv4 = (s: string | null | undefined): s is string => !!s && /^\d{1,3}(\.\d{1,3}){3}$/.test(s);

export function deriveAttackRoles(
  forecast: ForecastResult | null,
  significant: GroupedActivity[],
  nodes: LiveNode[],
  edges: LiveEdge[],
  previousNext: string | null = null,
): AttackRoles {
  const latest = [...significant].sort((a, b) => b.lastSeen - a.lastSeen);

  // Victim: the host the backend locked on as target (stable for the session),
  // else the target of the latest activity.
  let victim: string | null = isIpv4(forecast?.target) ? forecast!.target : null;
  // Suspicious: the host attacking the victim — the source of the earliest activity against it,
  // so it does not jump between attackers as new packets arrive.
  const byFirst = [...significant].sort((a, b) => a.firstSeen - b.firstSeen);
  const suspicious = (victim ? byFirst.find(a => a.targets.includes(victim!))?.sources.find(s => s !== victim) : null)
    ?? latest[0]?.sources[0] ?? null;
  if (!victim && suspicious) {
    victim = latest.find(a => a.sources.includes(suspicious))?.targets.find(t => t !== suspicious) ?? null;
  }
  if (victim === suspicious) victim = null;

  // Next: only when an attack stage is forecast — the victim's busiest peer not yet attacked.
  let next: string | null = null;
  if (forecast && !forecast.is_benign && victim) {
    const attacked = new Set(significant.flatMap(a => [...a.sources, ...a.targets]));
    const excluded = new Set([suspicious, victim]);
    const peerTraffic = new Map<string, number>();
    for (const e of edges) {
      const peer = e.from === victim ? e.to : e.to === victim ? e.from : null;
      if (!peer || excluded.has(peer)) continue;
      peerTraffic.set(peer, (peerTraffic.get(peer) ?? 0) + (e.packetCount ?? 0));
    }
    // Keep the previous pick while it is still a valid candidate, so it does not flicker with traffic.
    if (previousNext && peerTraffic.has(previousNext) && !attacked.has(previousNext)) {
      return { suspicious, victim, next: previousNext };
    }
    const ranked = [...peerTraffic.entries()].sort((a, b) =>
      Number(attacked.has(a[0])) - Number(attacked.has(b[0])) || b[1] - a[1]);
    next = ranked[0]?.[0]
      ?? nodes.find(n => n.type === 'server' && !excluded.has(n.ip) && !attacked.has(n.ip))?.ip
      ?? null;
  }

  return { suspicious, victim, next };
}

export function useAttackRoles(
  forecast: ForecastResult | null,
  significant: GroupedActivity[],
  nodes: LiveNode[],
  edges: LiveEdge[],
): AttackRoles {
  const prevNext = useRef<string | null>(null);
  return useMemo(() => {
    const roles = deriveAttackRoles(forecast, significant, nodes, edges, prevNext.current);
    prevNext.current = roles.next;
    return roles;
  }, [forecast, significant, nodes, edges]);
}

/** True when a raw packet is one of the packets that make up a grouped activity. When `others` is
 *  given, a packet that a more specific activity (one listing that exact port) claims is not
 *  credited to a broad one whose port list is capped (e.g. SSH brute force vs. a port scan). */
export function packetMatchesActivity(e: PacketEvent, a: GroupedActivity, others: GroupedActivity[] = []): boolean {
  if (!rawMatch(e, a)) return false;
  if (!capped(a)) return true;
  return !others.some(o => o.id !== a.id && !capped(o) && o.ports.includes(e.dst_port) && rawMatch(e, o));
}

const capped = (a: GroupedActivity) => a.portCount > a.ports.length;

function rawMatch(e: PacketEvent, a: GroupedActivity): boolean {
  if (e.classification !== 'suspicious') return false;
  if (!a.sources.includes(e.src_ip) || !a.targets.includes(e.dst_ip)) return false;
  if (a.ports.length > 0 && !capped(a) && !a.ports.includes(e.dst_port)) return false;
  const ts = Date.parse(e.timestamp);
  return Number.isNaN(ts) || (ts >= a.firstSeen - 1000 && ts <= a.lastSeen + 1000);
}

/** "Port Scan : 22, 80, 443 +9" */
export function activityPortLabel(a: GroupedActivity): string {
  if (a.ports.length === 0) return a.protocols.join('/') || '—';
  const shown = a.ports.slice(0, 3).join(', ');
  const more = a.portCount - Math.min(3, a.ports.length);
  return more > 0 ? `${shown} +${more}` : shown;
}
