// NEXTRACE AI — Historical page formatting helpers (display only).

import type { GroupedActivity } from '@/lib/activityGrouping';

export function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', { hour12: false });
}

export function dateTime(ts: number | null): string {
  return ts ? new Date(ts * 1000).toLocaleString('en-US', { hour12: false }) : '—';
}

export function formatBytes(b: number): string {
  if (b >= 1_048_576) return `${(b / 1_048_576).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${b} B`;
}

export function formatDuration(s: number): string {
  if (s >= 60) return `${Math.floor(s / 60)}m ${(s % 60).toFixed(0)}s`;
  return `${s.toFixed(1)}s`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

export const realHosts = (ips: string[]) => ips.filter(ip => ip && ip !== 'multiple_targets');

/** The analyzer writes 'multiple_targets' for a sweep across many hosts. */
export const hostName = (ip: string) => (ip === 'multiple_targets' ? 'multiple hosts' : ip);

/** "10.0.0.5", "192.168.1.10 +1" or "multiple hosts". */
export function hostSummary(ips: string[]): string {
  if (ips.includes('multiple_targets')) return 'multiple hosts';
  const h = realHosts(ips);
  if (h.length === 0) return 'unknown host';
  return h.length === 1 ? h[0] : `${h[0]} +${h.length - 1}`;
}

/** Like hostSummary, but names both hosts when there are two. */
export function hostNames(ips: string[]): string {
  const h = realHosts(ips);
  return h.length === 2 && !ips.includes('multiple_targets') ? h.join(', ') : hostSummary(ips);
}

/** "port 22, 3389 · TCP" from what the activity recorded. */
export function portProto(a: GroupedActivity): string {
  const proto = a.protocols.join('/');
  if (a.portCount === 0) return proto;
  const ports = a.portCount > 3 ? `${a.portCount} ports` : `port ${a.ports.slice(0, 3).join(', ')}`;
  return proto ? `${ports} · ${proto}` : ports;
}
