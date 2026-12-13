// NEXTRACE AI — Historical overview indicator extraction.
// Pure functions: every item is taken verbatim from the analysis result or the grouped activities.
// Nothing is inferred beyond what the detectors reported (no usernames, no passwords, no guessed domains).

import type { SuspiciousEvent } from '@/types/historical';
import type { GroupedActivity } from '@/lib/activityGrouping';
import type { DashboardEntity } from '@/utils/entityRisk';
import { isInternalIp } from '@/lib/socPlaybook';

/** DOM id of the overview's Indicators section (the Decision Strip's indicator count scrolls to it). */
export const INDICATORS_SECTION_ID = 'hist-overview-indicators';

export interface ResourceIndicator {
  key: string;
  /** e.g. "GET" or "Signature" */
  kind: string;
  /** e.g. "/coreupdater.exe" or "cmd.exe" */
  value: string;
  /** True for executables / scripts (.exe, .dll, .ps1, .bat, .msi, …). */
  executable: boolean;
  src: string;
  dst: string;
  port: number;
  count: number;
}

export interface DomainIndicator {
  domain: string;
  src: string;
  dst: string;
  count: number;
}

export interface FlaggedEntity {
  ip: string;
  status: string;
  riskLevel: DashboardEntity['riskLevel'];
  riskScore: number;
  external: boolean;
}

export interface CredentialIndicator {
  key: string;
  kind: 'valid_use' | 'guessing';
  text: string;
  activityId: string;
}

export interface OverviewIndicators {
  resources: ResourceIndicator[];
  domains: DomainIndicator[];
  flagged: FlaggedEntity[];
  credentials: CredentialIndicator[];
}

const EXEC_RE = /\.(exe|dll|ps1|bat|cmd|msi|scr|vbs|js|hta|jar|sh|elf|bin)$/i;
const HTTP_RE = /^(GET|POST|PUT|HEAD|DELETE|PATCH|OPTIONS)\s+(\S+)/i;
const SIG_RE = /Matched '([^']+)' signature/i;
// Hostname with at least one dot and an alphabetic TLD; IPs never match because the TLD must be letters.
const HOST_RE = /\b((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})\b/gi;
// Things that look like hostnames but are file names in detector text.
const FILE_EXT_RE = /\.(exe|dll|ps1|bat|cmd|msi|scr|vbs|js|hta|jar|sh|elf|bin|php|asp|aspx|html?|txt|zip|rar|7z|py|pl|cgi)$/i;

const SERVICE_PORTS: Record<number, string> = {
  21: 'FTP', 22: 'SSH', 23: 'Telnet', 135: 'RPC', 139: 'NetBIOS', 445: 'SMB',
  3389: 'RDP', 5985: 'WinRM', 5986: 'WinRM', 1433: 'MSSQL', 3306: 'MySQL', 5900: 'VNC',
};

function isDnsEvent(e: SuspiciousEvent): boolean {
  return /dns/i.test(e.type) || e.port === 53;
}

/** Requested files/URLs and matched payload signatures, deduplicated by (kind, value, src, dst). */
export function extractResources(events: SuspiciousEvent[]): ResourceIndicator[] {
  const map = new Map<string, ResourceIndicator>();
  for (const e of events) {
    const info = e.payload_info?.trim();
    if (!info) continue;
    let kind: string | null = null;
    let value: string | null = null;
    const http = HTTP_RE.exec(info);
    if (http) {
      kind = http[1].toUpperCase();
      value = http[2];
    } else {
      const sig = SIG_RE.exec(info);
      if (sig) { kind = 'Signature'; value = sig[1]; }
    }
    if (!kind || !value) continue;
    const key = `${kind}|${value}|${e.src_ip}|${e.dst_ip}`;
    const prev = map.get(key);
    if (prev) { prev.count += 1; continue; }
    const path = value.split('?')[0];
    map.set(key, {
      key, kind, value,
      executable: EXEC_RE.test(path),
      src: e.src_ip, dst: e.dst_ip, port: e.port, count: 1,
    });
  }
  return [...map.values()].sort((a, b) => Number(b.executable) - Number(a.executable) || b.count - a.count);
}

/** Domain names that literally appear in detector payload text (and in the reason of DNS-related events). */
export function extractDomains(events: SuspiciousEvent[]): DomainIndicator[] {
  const map = new Map<string, DomainIndicator>();
  for (const e of events) {
    const texts = [e.payload_info ?? ''];
    if (isDnsEvent(e)) texts.push(e.reason);
    for (const text of texts) {
      for (const m of text.matchAll(HOST_RE)) {
        const raw = m[1];
        const idx = m.index ?? 0;
        // Skip URL paths ("/coreupdater.exe") and file names ("cmd.exe"), but keep URL hosts ("http://evil.com").
        if (idx > 0 && text[idx - 1] === '/' && !(idx > 1 && text[idx - 2] === '/')) continue;
        if (FILE_EXT_RE.test(raw)) continue;
        const domain = raw.toLowerCase().replace(/\.$/, '');
        const prev = map.get(domain);
        if (prev) prev.count += 1;
        else map.set(domain, { domain, src: e.src_ip, dst: e.dst_ip, count: 1 });
      }
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

/** Entities the risk model flagged: high risk, or acting as a source / pivot. */
export function extractFlaggedEntities(entities: DashboardEntity[]): FlaggedEntity[] {
  return entities
    .filter(e => e.riskLevel === 'High' || e.status === 'Suspicious source' || e.status === 'Compromised pivot')
    .map(e => ({ ip: e.ip, status: e.status, riskLevel: e.riskLevel, riskScore: e.riskScore, external: !isInternalIp(e.ip) }))
    .sort((a, b) => b.riskScore - a.riskScore);
}

const hosts = (ips: string[]) => ips.filter(ip => ip && ip !== 'multiple_targets');

function serviceText(ports: number[]): string {
  const p = ports[0];
  if (p === undefined) return '';
  const svc = SERVICE_PORTS[p];
  return svc ? ` over ${svc} (port ${p})` : ` on port ${p}`;
}

/**
 * Evidence of credential use or guessing. The capture does not expose account names or passwords,
 * so only the hosts, service and port are reported.
 */
export function extractCredentialEvidence(activities: GroupedActivity[]): CredentialIndicator[] {
  const out: CredentialIndicator[] = [];
  for (const a of activities) {
    const src = hosts(a.sources).join(', ') || 'unknown source';
    const tgts = hosts(a.targets);
    const dst = tgts.join(', ') || 'unknown target';
    if (a.category === 'auth_success') {
      out.push({
        key: `${a.id}-ok`, kind: 'valid_use', activityId: a.id,
        text: `Valid credentials used: ${src} logged in to ${dst}${serviceText(a.ports)}`,
      });
    } else if (a.category === 'auth_probe') {
      const port = a.ports[0];
      const target = tgts.length === 1 && port !== undefined ? `${tgts[0]}:${port}` : dst;
      const svc = port !== undefined && SERVICE_PORTS[port] ? ` (${SERVICE_PORTS[port]})` : '';
      out.push({
        key: `${a.id}-guess`, kind: 'guessing', activityId: a.id,
        text: `Credential guessing against ${target}${svc} from ${src} — ${a.eventCount.toLocaleString()} indicator${a.eventCount === 1 ? '' : 's'}`,
      });
    }
  }
  // Confirmed use first
  return out.sort((x, y) => (x.kind === y.kind ? 0 : x.kind === 'valid_use' ? -1 : 1));
}

export function buildOverviewIndicators(
  events: SuspiciousEvent[], activities: GroupedActivity[], entities: DashboardEntity[],
): OverviewIndicators {
  return {
    resources: extractResources(events),
    domains: extractDomains(events),
    flagged: extractFlaggedEntities(entities),
    credentials: extractCredentialEvidence(activities),
  };
}
