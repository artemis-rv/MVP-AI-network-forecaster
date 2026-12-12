// NEXTRACE AI — Global search ("find in project").
// Builds a flat index from the in-memory stores at the moment the user presses Enter (no store
// subscriptions, nothing recomputed while typing) and ranks plain substring matches, like Ctrl+F in a
// document. Every query token must match (AND); title hits rank above hits in secondary fields.

import { useLiveStore } from '@/store/liveStore';
import { useAlertStore } from '@/store/alertStore';
import { useFindingsStore } from '@/store/findingsStore';
import { useHistoricalStore } from '@/store/historicalStore';
import { useInvestigationStore } from '@/store/investigationStore';
import { useForecastStore } from '@/store/forecastStore';
import { groupHistoricalEvents, significantActivities, type GroupedActivity } from '@/lib/activityGrouping';
import type { HistoricalResult } from '@/types/historical';
import { activityHref } from '@/hooks/useFocusParam';

export type SearchKind = 'IP' | 'Activity' | 'Alert' | 'Report' | 'Finding' | 'Stage' | 'Page';

export interface SearchItem {
  kind: SearchKind;
  title: string;
  subtitle: string;
  href: string;
  /** Alert to select before navigating (the Alerts page opens it). */
  alertId?: string;
  /** Lower-cased title and all searchable text. */
  titleLc: string;
  textLc: string;
}

export interface SearchResult extends SearchItem { score: number }

const PAGES: [string, string, string][] = [
  ['Dashboard', '/', 'overview home kpi'],
  ['Live Monitoring', '/live-monitoring', 'live session packets traffic activities timeline'],
  ['Attack Prediction', '/attack-prediction', 'forecast stage entity graph investigation timeline packet stream raw packets host next target victim'],
  ['Attack Path Forecaster', '/simulation', 'simulation forward paths topology'],
  ['Alerts', '/alerts', 'alert queue triage'],
  ['Historical PCAP', '/historical-pcap', 'pcap capture upload forensic evidence integrity'],
  ['Reports', '/reports', 'report pdf export'],
  ['Model Benchmark', '/model-benchmark', 'model research metrics lstm'],
];

const KIND_ORDER: Record<SearchKind, number> = { IP: 0, Activity: 1, Alert: 2, Finding: 3, Report: 4, Stage: 5, Page: 6 };

function item(kind: SearchKind, title: string, subtitle: string, href: string, extra: (string | number | undefined | null)[] = [], alertId?: string): SearchItem {
  const titleLc = title.toLowerCase();
  return { kind, title, subtitle, href, alertId, titleLc, textLc: `${titleLc} ${subtitle} ${extra.filter(Boolean).join(' ')}`.toLowerCase() };
}

// Historical grouping is the only non-trivial step; cache it per result object.
const histCache = new WeakMap<HistoricalResult, GroupedActivity[]>();
export function historicalActivities(r: HistoricalResult): GroupedActivity[] {
  let acts = histCache.get(r);
  if (!acts) { acts = significantActivities(groupHistoricalEvents(r.suspicious_events)); histCache.set(r, acts); }
  return acts;
}

function activityItem(a: GroupedActivity, origin: string): SearchItem {
  const ports = a.ports.length ? `ports ${a.ports.slice(0, 5).join(', ')}${a.portCount > 5 ? '…' : ''}` : a.protocols.join('/');
  return item('Activity', `${a.label} · ${a.id}`, `${origin} · ${a.sources.join(', ')} → ${a.targets.slice(0, 3).join(', ')} · ${ports}`,
    origin === 'Live' && a.sources[0]
      ? `/attack-prediction?ip=${encodeURIComponent(a.sources[0])}&source=entity&activity=${encodeURIComponent(a.id)}`
      : activityHref(a.id),
    [a.id, a.reason, a.stage, a.severity, a.mitre?.id, a.mitre?.name, ...a.sources, ...a.targets, ...a.ports, ...a.protocols]);
}

export function buildSearchIndex(): SearchItem[] {
  const out: SearchItem[] = [];
  const live = useLiveStore.getState();
  const { alerts } = useAlertStore.getState();
  const { reportList, localReports } = useFindingsStore.getState();
  const hist = useHistoricalStore.getState().result;
  const inv = useInvestigationStore.getState();
  const forecast = useForecastStore.getState().currentForecast;

  // Hosts: every IP seen anywhere, with what it was involved in
  const ips = new Map<string, { acts: number; alerts: number; where: Set<string> }>();
  const seeIp = (ip: string | undefined, where: string, key?: 'acts' | 'alerts') => {
    if (!ip || !/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return;
    const e = ips.get(ip) ?? { acts: 0, alerts: 0, where: new Set<string>() };
    e.where.add(where); if (key) e[key]++;
    ips.set(ip, e);
  };
  const liveActs = significantActivities(live.activities);
  live.liveNodes.forEach(n => seeIp(n.ip, 'live'));
  liveActs.forEach(a => [...a.sources, ...a.targets].forEach(ip => seeIp(ip, 'live', 'acts')));
  alerts.forEach(a => { seeIp(a.source_ip, 'alerts', 'alerts'); seeIp(a.destination_ip, 'alerts', 'alerts'); });
  if (hist) {
    hist.top_src_ips.forEach(e => seeIp(e.ip, 'pcap'));
    hist.top_dst_ips.forEach(e => seeIp(e.ip, 'pcap'));
  }
  for (const [ip, e] of ips) {
    const parts = [e.acts && `${e.acts} activit${e.acts === 1 ? 'y' : 'ies'}`, e.alerts && `${e.alerts} alert${e.alerts === 1 ? '' : 's'}`, [...e.where].join(' · ')].filter(Boolean);
    const href = e.where.has('live') || e.where.has('alerts')
      ? `/attack-prediction?ip=${encodeURIComponent(ip)}&source=entity`
      : '/historical-pcap';
    // Searchable by what the host did, so "lateral" or "ssh" also surfaces the hosts involved
    const did = liveActs.filter(x => x.sources.includes(ip) || x.targets.includes(ip)).flatMap(x => [x.label, x.mitre?.tactic, x.stage]);
    out.push(item('IP', ip, parts.join(' · '), href, did));
  }

  liveActs.forEach(a => out.push(activityItem(a, 'Live')));
  if (hist) historicalActivities(hist).forEach(a => out.push(activityItem(a, 'PCAP')));

  // Alerts: one whose host pair is already covered by a listed activity is redundant (alerts persist
  // across sessions and activity ids restart each session, so match on hosts, not ids). Repeats of the
  // same alert ("Escalated: …", protocol-order variants) collapse into one row, most severe kept.
  const allActs = [...liveActs, ...(hist ? historicalActivities(hist) : [])];
  const coveredPairs = new Set(allActs.flatMap(x => x.sources.flatMap(src => x.targets.map(dst => `${src}>${dst}`))));
  const SEV: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
  const baseTitle = (t: string) => t.replace(/^escalated:\s*/i, '').replace(/\s*\(.*?\)\s*/g, ' ').trim().toLowerCase();
  const alertByKey = new Map<string, (typeof alerts)[number]>();
  for (const a of alerts) {
    if (a.source_ip && a.destination_ip && coveredPairs.has(`${a.source_ip}>${a.destination_ip}`)) continue;
    const key = `${baseTitle(a.title)}|${a.source_ip}|${a.destination_ip}`;
    const prev = alertByKey.get(key);
    if (!prev || (SEV[a.severity] ?? 0) > (SEV[prev.severity] ?? 0)) alertByKey.set(key, a);
  }
  [...alertByKey.values()].forEach(a => out.push(item('Alert', a.title, `${a.severity} · ${a.status} · ${a.source_ip ?? '—'} → ${a.destination_ip ?? '—'}`, '/alerts',
    [a.id, a.description, a.category, a.protocol, a.source_ip, a.destination_ip, a.activity_id, ...a.tags, ...(a.affected_assets ?? [])], a.id)));

  // Reports (backend list + reports built in this browser) and the findings inside them
  const seenReports = new Set<string>();
  const addReport = (id: string, title: string, type: string, when: number, findings = 0) => {
    if (seenReports.has(id)) return;
    seenReports.add(id);
    const date = new Date(when < 1e11 ? when * 1000 : when).toLocaleString();
    out.push(item('Report', title, `${type} report · ${date}${findings ? ` · ${findings} findings` : ''}`, `/reports/${encodeURIComponent(id)}`, [id, type]));
  };
  Object.values(localReports).forEach(r => {
    addReport(r.report_id, r.title, r.report_type, r.generated_at, r.findings.length);
    r.findings.forEach(f => out.push(item('Finding', f.title, `${f.severity} · in “${r.title}”`, `/reports/${encodeURIComponent(r.report_id)}`,
      [f.id, f.summary, f.category, ...f.evidence])));
  });
  reportList.forEach(r => addReport(r.report_id, r.title, r.report_type, r.generated_at, r.finding_count));

  // Analyst findings for the open investigation
  const invIp = inv.investigation?.selectedEntityIp;
  inv.findings.forEach(f => out.push(item('Finding', f.summary.length > 90 ? `${f.summary.slice(0, 90)}…` : f.summary,
    `Investigation${invIp ? ` · ${invIp}` : ''} · ${f.generatedAt}`,
    invIp ? `/attack-prediction?ip=${encodeURIComponent(invIp)}&source=entity` : '/attack-prediction',
    [f.summary, f.currentStage, f.predictedNext, ...f.observations.map(o => o.text)])));

  if (forecast) {
    out.push(item('Stage', `Current: ${forecast.current_stage}`, `Predicted next: ${forecast.predicted_next_stage} · target ${forecast.target}`, '/attack-prediction',
      [forecast.predicted_next_stage, forecast.target, forecast.time_window, ...forecast.supporting_features]));
  }

  PAGES.forEach(([title, href, kw]) => out.push(item('Page', title, href, href, [kw])));
  return out;
}

// ── Question matching (used by the assistant) ─────────────────────────────────
// Like the search box, but for a sentence: any word may match (OR), items matching more of the
// question's words — especially in their title — rank first.

const STOP = new Set(('a an and are as at be by can could did do does for from give has have how i in is it its me '
  + 'my of on or show tell that the their there these this to was were what when where which who why will with you '
  + 'your about any all been into than then them they up us we our ip ips host hosts please list find get see').split(' '));

/** Common analyst shorthand → words used in the app's own labels. */
const SYNONYMS: Record<string, string[]> = {
  c2: ['command', 'beacon'], cnc: ['command', 'beacon'], beacon: ['beaconing', 'c2'],
  rdp: ['3389', 'rdp'], ssh: ['22', 'ssh'], smb: ['445', 'smb'], dns: ['dns', '53'],
  brute: ['brute', 'auth'], bruteforce: ['brute'], login: ['brute', 'auth'], password: ['brute'],
  scan: ['scan', 'reconnaissance', 'recon'], recon: ['reconnaissance', 'scan'], ping: ['icmp'],
  lateral: ['lateral'], exfil: ['exfiltration', 'transfer'], exfiltration: ['transfer'],
  malware: ['download', 'tool'], download: ['download'], target: ['target', 'victim'], next: ['predicted', 'next'],
  forensic: ['pcap'], pcap: ['pcap'], capture: ['pcap'],
};

export function questionTokens(question: string): string[] {
  const raw = question.toLowerCase().match(/(?:\d{1,3}\.){3}\d{1,3}|[a-z0-9][a-z0-9_-]*/g) ?? [];
  const out = new Set<string>();
  for (const t of raw) {
    if (STOP.has(t) || (t.length < 3 && !/^\d+$/.test(t) && t !== 'c2')) continue;
    out.add(t);
    if (t.length > 4 && t.endsWith('s') && !/^\d/.test(t)) out.add(t.slice(0, -1));   // packets -> packet
    (SYNONYMS[t] ?? []).forEach(s => out.add(s));
  }
  return [...out].slice(0, 16);
}

export function matchQuestion(index: SearchItem[], question: string, limit = 8): SearchResult[] {
  const tokens = questionTokens(question);
  if (!tokens.length) return [];
  const ipTokens = tokens.filter(t => /^(?:\d{1,3}\.){3}\d{1,3}$/.test(t));
  const scored: SearchResult[] = [];
  for (const it of index) {
    let hits = 0, titleHits = 0;
    for (const t of tokens) {
      if (it.titleLc.includes(t)) { titleHits++; hits++; } else if (it.textLc.includes(t)) hits++;
    }
    if (!hits) continue;
    const ipHit = ipTokens.some(ip => it.textLc.includes(ip));
    // Pages when named or when two of the question's words describe them; everything else needs a
    // title hit, a named IP, or a fair share of the words.
    if (it.kind === 'Page' && !titleHits && hits < 2) continue;
    if (!titleHits && !ipHit && hits / tokens.length < 0.34) continue;
    const score = titleHits * 3 + hits + (ipHit ? 12 : 0) + (it.kind === 'IP' && ipHit ? 6 : 0);
    scored.push({ ...it, score });
  }
  scored.sort((a, b) => b.score - a.score || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  const perKind = new Map<SearchKind, number>();
  const out: SearchResult[] = [];
  for (const r of scored) {
    const n = perKind.get(r.kind) ?? 0;
    if (n >= 3) continue;
    perKind.set(r.kind, n + 1);
    out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}

/** Max results per kind, so one noisy kind can't drown the rest. IPs matter most. */
const KIND_CAP: Record<SearchKind, number> = { IP: 6, Activity: 4, Alert: 3, Finding: 3, Report: 3, Stage: 1, Page: 2 };

export function searchIndex(index: SearchItem[], query: string, limit = 15): SearchResult[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/);
  const results: SearchResult[] = [];
  for (const it of index) {
    let ok = true;
    for (const t of tokens) if (!it.textLc.includes(t)) { ok = false; break; }
    if (!ok) continue;
    let score = 0;
    if (it.titleLc === q) score += 100;
    else if (it.titleLc.startsWith(q)) score += 70;
    else if (it.titleLc.includes(q)) score += 50;
    else if (it.textLc.includes(q)) score += 25;
    for (const t of tokens) if (it.titleLc.includes(t)) score += 5;
    if (it.kind === 'IP') score += 60;   // hosts first
    results.push({ ...it, score });
  }
  results.sort((a, b) => b.score - a.score || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.title.localeCompare(b.title));

  // Per-kind caps and no duplicate titles within a kind
  const perKind = new Map<SearchKind, number>();
  const seen = new Set<string>();
  const out: SearchResult[] = [];
  for (const r of results) {
    const n = perKind.get(r.kind) ?? 0;
    const key = `${r.kind}|${r.titleLc}`;
    if (n >= KIND_CAP[r.kind] || seen.has(key)) continue;
    perKind.set(r.kind, n + 1);
    seen.add(key);
    out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}
