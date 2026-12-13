// NEXTRACE AI — Alert figures for the Investigation Assistant
// Everything is computed over ALL alerts of the scope (the table filters do not apply): counts by
// severity, status, kind and host, and the order to handle them in.

import type { Alert, AlertSeverity, AlertStatus } from '@/types/alert';

export const ALERT_SEVERITIES: AlertSeverity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const SEVERITY_ORDER: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
const STATUS_ORDER: Record<AlertStatus, number> = { OPEN: 0, ACKNOWLEDGED: 1, IN_PROGRESS: 2, RESOLVED: 3 };

/** Tie-break inside one severity: how far into the attack the alert's category says it is. */
const URGENCY: [category: string, what: string][] = [
  ['INITIAL_ACCESS', 'a successful login'], ['C2', 'command and control'], ['LATERAL_MOVEMENT', 'lateral movement'],
  ['EXFILTRATION', 'a data transfer'], ['MALWARE', 'a tool download'], ['BRUTE_FORCE', 'brute-force attempts'],
  ['ANOMALY', 'anomalous traffic'], ['POLICY', 'a policy rule'], ['OTHER', 'other activity'], ['RECONNAISSANCE', 'reconnaissance'],
];
const urgency = (a: Alert) => {
  const i = URGENCY.findIndex(([category]) => category === a.category);
  return i < 0 ? URGENCY.length : i;
};

/** Open before acknowledged before in progress; then severity, kind, events, newest. */
export function byPriority(alerts: Alert[]): Alert[] {
  return [...alerts].sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9)
    || (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9)
    || urgency(a) - urgency(b) || b.event_count - a.event_count || b.created_at.localeCompare(a.created_at));
}

const status = (s: AlertStatus) => s.replace('_', ' ');

/** One spelling per address (IPv6 compressed, lower case), as the server writes it. */
export function canonicalIp(ip: string): string {
  if (!ip.includes(':')) return ip;
  try { return new URL(`http://[${ip}]`).hostname.slice(1, -1); } catch { return ip; }
}

/** Why the first unresolved alert of an ordered list comes first; '' when everything is resolved. */
export function firstReason(ordered: Alert[]): string {
  const [first, ...rest] = ordered.filter(a => a.status !== 'RESOLVED');
  if (!first) return '';
  const parts: string[] = [];
  const peers = rest.filter(a => a.status === first.status && a.severity === first.severity);
  parts.push(`it is ${first.severity} and ${status(first.status)}`);
  if (peers.length) {
    const what = URGENCY[urgency(first)]?.[1] ?? 'its kind';
    const same = peers.filter(a => urgency(a) === urgency(first));
    parts.push(same.length < peers.length
      ? `of the ${peers.length + 1} ${status(first.status)} ${first.severity} alerts, ${what} ranks first`
      : `the ${peers.length + 1} ${status(first.status)} ${first.severity} alerts are the same kind`);
    if (same.length) {
      parts.push(same.every(a => a.event_count < first.event_count)
        ? `it has the most events of those (${first.event_count.toLocaleString('en-US')})` : 'it is the newest of the equal ones');
    }
  }
  const worse = rest.filter(a => SEVERITY_ORDER[a.severity] < SEVERITY_ORDER[first.severity]).length;
  if (worse) parts.push(`${worse} more severe alerts are not listed first because they are already acknowledged or in progress`);
  return parts.join('; ');
}

/** The alert's kind in the words an analyst asks with. */
export function kindOf(a: Alert): string {
  const title = a.title.toLowerCase();
  switch (a.category) {
    case 'BRUTE_FORCE': case 'INITIAL_ACCESS': return 'brute force';
    case 'MALWARE': return 'malware download';
    case 'C2': return title.includes('dns') ? 'suspicious DNS' : 'command and control';
    case 'LATERAL_MOVEMENT': return 'lateral movement';
    case 'EXFILTRATION': return title.includes('staging') ? 'internal data staging' : 'data exfiltration';
    case 'RECONNAISSANCE': return title.includes('scan') || title.includes('network sweep') ? 'port scan' : 'ping reconnaissance';
    case 'ANOMALY': return title.includes('burst') ? 'traffic burst' : 'anomaly';
    default: return a.category.toLowerCase().replace(/_/g, ' ');
  }
}

/** Kinds analysts ask about; the ones with no alert are stated as absent. */
const ASKED_KINDS = ['brute force', 'malware download', 'command and control', 'lateral movement', 'port scan',
  'ping reconnaissance', 'data exfiltration', 'traffic burst'];

const unresolved = (a: Alert) => a.status !== 'RESOLVED';

export interface AlertGroup {
  severity: AlertSeverity; open: number; acknowledged: number; in_progress: number; resolved: number; ids: string[];
}
export interface AlertKind { kind: string; total: number; unresolved: number; titles: string[]; ids: string[] }
export interface AlertHost<Row = Alert> {
  ip: string; total: number; unresolved: number; ids: string[];
  unresolved_severity: Record<AlertSeverity, number>;
  source_total: number; source_ids: string[]; destination_total: number; destination_ids: string[];
  /** The alerts themselves, for hosts the question names. */
  source_rows: Row[]; destination_rows: Row[];
  logins_to: string[]; logins_from: string[];
}
export interface AlertSpan {
  oldest_id: string; oldest_at: string; newest_id: string; newest_at: string; last_seen_id: string; last_seen_at: string;
}
export interface AlertMention { word: string; total: number; unresolved: number; ids: string[] }

/** The oldest and newest alert and the one seen last; `time` words a timestamp for the reader. */
export function alertSpan(alerts: Alert[], time: (ms: number) => string): AlertSpan | null {
  const at = (s: string) => Date.parse(s) || 0;
  const raised = alerts.filter(a => at(a.created_at)).sort((a, b) => at(a.created_at) - at(b.created_at));
  if (!raised.length) return null;
  const oldest = raised[0], newest = raised[raised.length - 1];
  const seen = raised.reduce((best, a) => (at(a.last_seen) > at(best.last_seen) ? a : best), oldest);
  return {
    oldest_id: oldest.id, oldest_at: time(at(oldest.created_at)),
    newest_id: newest.id, newest_at: time(at(newest.created_at)),
    last_seen_id: seen.id, last_seen_at: time(at(seen.last_seen) || at(seen.created_at)),
  };
}

/** Alerts whose title has a protocol or service name (RDP, DNS, ICMP...) that the question uses. */
export function alertMentions(ordered: Alert[], question: string): AlertMention[] {
  const names = [...new Set(ordered.flatMap(a => a.title.match(/\b[A-Z][A-Z0-9]{1,7}\b/g) ?? []))];
  return names.filter(word => new RegExp(`\\b${word}\\b`, 'i').test(question)).slice(0, 4).map(word => {
    const own = ordered.filter(a => new RegExp(`\\b${word}\\b`).test(a.title));
    return { word, total: own.length, unresolved: own.filter(unresolved).length, ids: own.slice(0, 16).map(a => a.id) };
  });
}

/** Counts over every alert given; `ordered` decides which ids are listed first. */
export function summariseAlerts(ordered: Alert[], askedIps: string[], isIp: (s: string | undefined) => boolean) {
  const groups: AlertGroup[] = ALERT_SEVERITIES.map(severity => {
    const own = ordered.filter(a => a.severity === severity);
    const n = (s: AlertStatus) => own.filter(a => a.status === s).length;
    return {
      severity, open: n('OPEN'), acknowledged: n('ACKNOWLEDGED'), in_progress: n('IN_PROGRESS'), resolved: n('RESOLVED'),
      ids: own.slice(0, 16).map(a => a.id),
    };
  });

  const byKind = new Map<string, Alert[]>();
  for (const a of ordered) byKind.set(kindOf(a), [...(byKind.get(kindOf(a)) ?? []), a]);
  const kinds: AlertKind[] = [...byKind].sort((p, q) => q[1].length - p[1].length).slice(0, 10).map(([kind, own]) => ({
    kind, total: own.length, unresolved: own.filter(unresolved).length,
    titles: [...new Set(own.map(a => a.title.replace(/^(escalated|evolved):\s*/i, '')))].slice(0, 3),
    ids: own.slice(0, 8).map(a => a.id),
  }));

  const byHost = new Map<string, Alert[]>();
  for (const a of ordered) {
    for (const ip of new Set([a.source_ip, a.destination_ip].map(x => (x ? canonicalIp(x) : x)))) {
      if (ip && isIp(ip)) byHost.set(ip, [...(byHost.get(ip) ?? []), a]);
    }
  }
  const top = [...byHost.keys()].sort((p, q) => byHost.get(q)!.length - byHost.get(p)!.length);
  // Hosts named in the question are always counted, even with no alert.
  const listed = [...new Set([...askedIps, ...top])].slice(0, 8);
  const sourceCount = (ip: string) => (byHost.get(ip) ?? []).filter(a => a.source_ip && canonicalIp(a.source_ip) === ip).length;
  const topSource = [...top].sort((p, q) => sourceCount(q) - sourceCount(p))[0];
  if (topSource && !listed.includes(topSource)) listed[listed.length - 1] = topSource;
  const hosts: AlertHost[] = listed.map(ip => {
    const own = byHost.get(ip) ?? [];
    const from = own.filter(a => a.source_ip && canonicalIp(a.source_ip) === ip);
    const to = own.filter(a => a.destination_ip && canonicalIp(a.destination_ip) === ip);
    const waiting = own.filter(unresolved);
    return {
      ip, total: own.length, unresolved: waiting.length, ids: own.slice(0, 6).map(a => a.id),
      unresolved_severity: Object.fromEntries(
        ALERT_SEVERITIES.map(s => [s, waiting.filter(a => a.severity === s).length])) as Record<AlertSeverity, number>,
      source_total: from.length, source_ids: from.slice(0, 16).map(a => a.id),
      destination_total: to.length, destination_ids: to.slice(0, 6).map(a => a.id),
      source_rows: askedIps.includes(ip) ? from.slice(0, 8) : [],
      destination_rows: askedIps.includes(ip) ? to.slice(0, 8) : [],
      logins_to: to.filter(a => a.category === 'INITIAL_ACCESS').slice(0, 4).map(a => a.id),
      logins_from: from.filter(a => a.category === 'INITIAL_ACCESS').slice(0, 4).map(a => a.id),
    };
  });

  return {
    groups,
    kinds,
    kindsAbsent: ASKED_KINDS.filter(k => !byKind.has(k)),
    hosts,
    hostTotal: byHost.size,
    logins: ordered.filter(a => a.category === 'INITIAL_ACCESS'),
  };
}
