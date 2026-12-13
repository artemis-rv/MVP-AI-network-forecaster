// NEXTRACE AI — Host roles for the current attack: who is attacking, who is being hit, who is next,
// and who would follow. The derivation is pure and lives in lib/attackProgression.ts (tested); the
// colours and symbols are the shared ones in lib/entitySymbols.ts.

import { useEffect, useMemo } from 'react';
import { ENTITY_SYMBOLS, symbolMix, symbolText, symbolTint } from '@/lib/entitySymbols';
import { deriveAttackState, type AttackRoles, type RolesMemory } from '@/lib/attackProgression';
import type { Tone } from '@/lib/riskTone';
import type { ForecastResult } from '@/types/forecast';
import type { LiveEdge, LiveNode, PacketEvent } from '@/types/live';
import type { GroupedActivity } from '@/lib/activityGrouping';

export { deriveAttackRoles, deriveAttackState, isIpv4, type AttackRoles, type RolesMemory } from '@/lib/attackProgression';

export type HostRole = 'suspicious' | 'victim' | 'next';

export interface RoleStyle { label: string; color: string; text: string; bg: string; shadow: string }

const styleOf = (kind: 'suspicious' | 'victim' | 'next' | 'afterNext'): RoleStyle => {
  const s = ENTITY_SYMBOLS[kind];
  return { label: s.label, color: s.color, text: symbolText(s.color), bg: symbolTint(s.color), shadow: symbolMix(s.color, 30) };
};

// Role identity, not a risk scale. `color` marks symbols, dots and borders; `text` keeps AA contrast on
// `bg` in the light and the dark theme. Same colours as the entity graph (lib/entitySymbols.ts).
export const ROLE_STYLE: Record<HostRole, RoleStyle> = {
  suspicious: styleOf('suspicious'),
  victim: styleOf('victim'),
  next: styleOf('next'),
};

/** The host the attack would reach after the next one (graph and stage card only). */
export const AFTER_NEXT_STYLE: RoleStyle = styleOf('afterNext');

/**
 * Style of a role. The predicted next host is always yellow now, whatever the forecast's risk tone
 * (the tone still colours the forecast figures elsewhere); `_forecast` is kept for existing callers.
 */
export function roleStyle(role: HostRole, _forecast?: Tone): RoleStyle {
  return ROLE_STYLE[role];
}

// Kept across remounts of the page (navigating away and back), so a move-on of the roles is not lost.
// A different incident (another base victim) or a new run (no activities) replaces it.
let rolesMemory: RolesMemory | null = null;

/** What the Attack Prediction page last derived (read-only), so other views name the same roles after a move-on. */
export function rememberedRolesMemory(): RolesMemory | null {
  return rolesMemory;
}

export function useAttackRoles(
  forecast: ForecastResult | null,
  significant: GroupedActivity[],
  nodes: LiveNode[],
  edges: LiveEdge[],
): AttackRoles {
  const state = useMemo(
    () => deriveAttackState(forecast, significant, nodes, edges, rolesMemory),
    [forecast, significant, nodes, edges],
  );
  // Remembered once the render is committed, for the next derivation.
  useEffect(() => { rolesMemory = state.memory; }, [state]);
  return state.roles;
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
