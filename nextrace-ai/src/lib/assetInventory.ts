// NEXTRACE AI — Asset details for the organisation's own hosts (entity panel, Attack Prediction page).
//
// Data rule: nothing here is made up. A host has an inventory record only when the backend names it
// (the live session's `replay.hosts` map, e.g. "Domain controller / file server (DC01)"). No source in
// the project carries CVEs, operating systems or criticality for live hosts, so those stay "no record".
// Everything else shown is read from packets this session actually observed.
//
// Which hosts get the section: a single unicast IPv4 host on a private (RFC 1918) address, the same rule
// the live map uses for "internal", that is not drawn as the suspicious host. Victim and predicted next
// hosts qualify; suspicious and external hosts do not.

import { isUnicastHost } from './hosts.ts';
import type { PacketEvent } from '../types/live.ts';

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function ipv4ToInt(ip: string): number | null {
  const m = IPV4.exec(ip);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some(p => p > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

/** RFC 1918 private IPv4 address. */
export function isPrivateIpv4(ip: string): boolean {
  if (ipv4ToInt(ip) === null) return false;
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
}

/**
 * True when the entity panel should show "Vulnerabilities and details" for this host:
 * an organisation-owned host (private unicast IPv4) that is not the suspicious host.
 */
export function isOrganisationHost(ip: string | null | undefined, displayedRole?: string | null): boolean {
  if (!ip || displayedRole === 'suspicious') return false;
  return isPrivateIpv4(ip) && isUnicastHost(ip);
}

export interface AssetRecord {
  ip: string;
  role: string;
  hostname: string | null;
  /** CVE identifiers on record. Empty when the source lists none. */
  vulnerabilities: string[];
}

/** "Domain controller / file server (DC01)" → role + hostname. Text without a trailing "(NAME)" is all role. */
export function parseHostRole(text: string): { role: string; hostname: string | null } {
  const t = text.trim();
  const m = /^(.*\S)\s*\(([^()]+)\)$/.exec(t);
  return m ? { role: m[1].trim(), hostname: m[2].trim() } : { role: t, hostname: null };
}

/** The inventory record the backend sent for this IP, or null when it has none. */
export function inventoryRecord(ip: string, hosts: Record<string, string> | null | undefined): AssetRecord | null {
  const text = hosts?.[ip];
  if (!text || !text.trim()) return null;
  return { ip, ...parseHostRole(text), vulnerabilities: [] };
}

/** First CIDR range named in a network description ("Small office network (10.42.85.0/24) ..."). */
export function organisationNetwork(description: string | null | undefined): string | null {
  const m = /\b(\d{1,3}(?:\.\d{1,3}){3}\/\d{1,2})\b/.exec(description ?? '');
  if (!m) return null;
  const [base, bits] = m[1].split('/');
  return ipv4ToInt(base) !== null && Number(bits) <= 32 ? m[1] : null;
}

export function ipInCidr(ip: string, cidr: string): boolean {
  const [base, bitsText] = cidr.split('/');
  const a = ipv4ToInt(ip);
  const b = ipv4ToInt(base);
  const bits = Number(bitsText);
  if (a === null || b === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  if (bits === 0) return true;
  const mask = (0xffffffff << (32 - bits)) >>> 0;
  return ((a & mask) >>> 0) === ((b & mask) >>> 0);
}

export interface ServicePort {
  port: number;
  /** Protocol labels seen on that port, most packets first (e.g. ["DNS"], ["TCP", "HTTP"]). */
  protocols: string[];
  packets: number;
}

// Ports at or above this are client (ephemeral) ports on common systems, never counted as services.
const EPHEMERAL_FROM = 32768;

/**
 * Ports this host served in the observed packets: in each packet to or from the host, the host's own
 * port counts when it is the lower of the two ports and below the ephemeral range. Busiest first.
 */
export function observedServicePorts(events: readonly PacketEvent[], ip: string, limit = 6): ServicePort[] {
  const byPort = new Map<number, { packets: number; protocols: Map<string, number> }>();
  for (const e of events) {
    let own: number, other: number;
    if (e.src_ip === ip) { own = e.src_port; other = e.dst_port; }
    else if (e.dst_ip === ip) { own = e.dst_port; other = e.src_port; }
    else continue;
    if (!own || !other || own >= other || own >= EPHEMERAL_FROM) continue;
    const entry = byPort.get(own) ?? { packets: 0, protocols: new Map<string, number>() };
    entry.packets += 1;
    const proto = e.protocol || 'Unknown';
    entry.protocols.set(proto, (entry.protocols.get(proto) ?? 0) + 1);
    byPort.set(own, entry);
  }
  return [...byPort.entries()]
    .map(([port, v]) => ({
      port,
      packets: v.packets,
      protocols: [...v.protocols.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([p]) => p),
    }))
    .sort((x, y) => y.packets - x.packets || x.port - y.port)
    .slice(0, Math.max(0, limit));
}
