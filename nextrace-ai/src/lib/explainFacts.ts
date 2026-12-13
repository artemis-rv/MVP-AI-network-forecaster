// NEXTRACE AI — Facts sent to the explanation endpoint
// Only typed, bounded fields leave the browser (ids, categories, IPs, ports, counts) — never payload text.

import { type GroupedActivity, SEVERITY_RANK } from '@/lib/activityGrouping';
import type { ExplainRequest } from '@/services/api';

/** Octets 0-255 without leading zeros: the server rejects anything else, and with it the whole request. */
const IPV4 = /^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\/(3[0-2]|[12]?\d))?$/;
/** IPv4 or IPv6 address or network. IPv6 is checked by the URL parser, so nothing the server rejects gets through. */
export function isHostAddress(ip: string): boolean {
  if (IPV4.test(ip)) return true;
  const [address, prefix, ...rest] = ip.split('/');
  if (!address.includes(':') || rest.length || (prefix !== undefined && !/^\d{1,3}$/.test(prefix))) return false;
  try { new URL(`http://[${address}]`); return true; } catch { return false; }
}
const hostsOnly = (ips: string[]) => ips.filter(ip => ip === 'multiple_targets' || isHostAddress(ip)).slice(0, 10);
/** Whole number inside the server's accepted range, so one odd value does not get the request rejected. */
const bounded = (n: number, max: number) => (Number.isFinite(n) ? Math.min(max, Math.max(0, Math.round(n))) : 0);

export function toExplainRequest(
  context: ExplainRequest['context'],
  activities: GroupedActivity[],
  totals: ExplainRequest['totals'],
): ExplainRequest {
  return {
    context,
    totals: {
      packets: bounded(totals.packets, 1_000_000_000),
      flows: bounded(totals.flows, 1_000_000_000),
      duration_seconds: bounded(totals.duration_seconds, 31_536_000),
    },
    activities: [...activities]
      .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
      .slice(0, 30)
      .map(a => ({
        id: a.id,
        category: a.category,
        label: a.label.replace(/[^A-Za-z0-9 /&()+.,:'-]/g, '').slice(0, 80) || 'Activity',
        severity: a.severity,
        stage: a.stage,
        sources: hostsOnly(a.sources),
        targets: hostsOnly(a.targets),
        ports: a.ports.filter(p => p >= 0 && p <= 65535).slice(0, 50),
        event_count: bounded(a.eventCount, 100_000_000),
        duration_seconds: bounded((a.lastSeen - a.firstSeen) / 1000, 31_536_000),
        bytes: a.bytes === null ? null : bounded(a.bytes, Number.MAX_SAFE_INTEGER),
        mitre_id: a.mitre?.id ?? null,
      })),
  };
}

