// NEXTRACE AI — Context for the local Investigation Assistant
//
// Builds small, typed facts from the whole app for one question:
//   • LIVE (session, forecast incl. likely target, attack path, risk entities, activities) and
//     FORENSIC (the analysed PCAP) are separate sections, never merged.
//   • Project-wide search: the question's words are matched against the same index as the top-bar
//     search, so any host, activity, alert, report or page it mentions comes along as a SEARCH MATCH.
//   • Role-scoped: only what the signed-in role can open is sent (the server drops the rest again).
// Rules: never packet payloads or alert free text; the free text that goes (titles, summaries) is cut to
// the server's safe character set; every list is capped so the prompt fits a 3B model.

import { useLiveStore } from '@/store/liveStore';
import { useAlertStore } from '@/store/alertStore';
import { useFindingsStore } from '@/store/findingsStore';
import { useHistoricalStore } from '@/store/historicalStore';
import { useInvestigationStore } from '@/store/investigationStore';
import { useForecastStore } from '@/store/forecastStore';
import { useAppStore } from '@/store/appStore';
import { significantActivities, SEVERITY_RANK, type GroupedActivity } from '@/lib/activityGrouping';
import { buildSearchIndex, historicalActivities, matchQuestion, type SearchResult } from '@/lib/globalSearch';
import { toExplainRequest } from '@/lib/explainFacts';
import { deriveAttackRoles } from '@/components/prediction/attackRoles';
import { deriveRiskEntities } from '@/utils/entityRisk';
import type { AssistantChatRequest, AssistantMatch } from '@/services/api';

const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const isIp = (s: string | null | undefined): s is string => !!s && /^(?:\d{1,3}\.){3}\d{1,3}$/.test(s);
const SEV: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };

/** Same character set the server accepts for free-text fields (arrows and bullets kept readable). */
export const safeText = (s: string | undefined | null, max: number) =>
  (s ?? '')
    .replace(/→/g, '->').replace(/[·•]/g, ';').replace(/…/g, '...').replace(/[“”"]/g, "'")
    .replace(/[^A-Za-z0-9 /&()+.,:;'%#>_-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

type Facts = AssistantChatRequest['facts'];
export type AssistantRole = Facts['role'];

/** Pages each role can open — mirrors the route guards in App.tsx. */
export const ROLE_PAGES: Record<AssistantRole, string[]> = {
  soc: ['Dashboard', 'Live Monitoring', 'Attack Prediction', 'Attack Path Forecaster', 'Alerts', 'Historical PCAP', 'Reports', 'Model Benchmark'],
  admin: ['Dashboard', 'Reports', 'Model Benchmark', 'User Management', 'System Health'],
};

const PAGE_BY_PATH: [RegExp, string][] = [
  [/^\/attack-prediction/, 'Attack Prediction'], [/^\/live-monitoring/, 'Live Monitoring'], [/^\/alerts/, 'Alerts'],
  [/^\/historical-pcap/, 'Historical PCAP'], [/^\/reports/, 'Reports'], [/^\/simulation/, 'Attack Path Forecaster'],
  [/^\/model-benchmark/, 'Model Benchmark'], [/^\/admin/, 'User Management'], [/^\/system-status/, 'System Health'],
  [/^\/$/, 'Dashboard'],
];
const pageOf = (href: string) => PAGE_BY_PATH.find(([re]) => re.test(href.split('?')[0]))?.[1] ?? 'Dashboard';

function intents(q: string) {
  const t = q.toLowerCase();
  const has = (...w: string[]) => w.some(x => t.includes(x));
  return {
    ips: [...new Set(q.match(IPV4) ?? [])].filter(isIp).slice(0, 4),
    alerts: has('alert', 'triage', 'open ', 'unresolved', 'resolved', 'acknowledg'),
    findings: has('finding', 'investigat', 'observation', 'conclusion'),
    reports: has('report', 'summary', 'summar', 'document', 'export'),
    pcap: has('pcap', 'capture', 'historical', 'upload', 'file', 'offline', 'forensic', 'evidence file'),
  };
}

const involves = (a: GroupedActivity, ips: string[]) => ips.some(ip => a.sources.includes(ip) || a.targets.includes(ip));

/** Activities most relevant to the question first (hosts it names), then by severity. */
function pickActivities(acts: GroupedActivity[], ips: string[], cap: number) {
  return [...acts]
    .sort((a, b) => Number(involves(b, ips)) - Number(involves(a, ips)) || SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
    .slice(0, cap);
}

/** Which data area a search hit comes from — keeps live and forensic apart for the model. */
function matchSource(r: SearchResult): AssistantMatch['source'] {
  const sub = r.subtitle.toLowerCase();
  switch (r.kind) {
    case 'Activity': return sub.startsWith('pcap') ? 'forensic' : 'live';
    case 'IP': return sub.includes('live') ? 'live' : sub.includes('alerts') ? 'alerts' : 'forensic';
    case 'Alert': return 'alerts';
    case 'Report': return 'reports';
    case 'Finding': return sub.startsWith('investigation') ? 'investigation' : 'reports';
    case 'Stage': return 'forecast';
    default: return 'page';
  }
}

function toMatches(question: string, pages: Set<string>): AssistantMatch[] {
  return matchQuestion(buildSearchIndex(), question, 12)
    .map(r => ({ source: matchSource(r), kind: r.kind, title: safeText(r.title, 140), detail: safeText(r.subtitle, 220), page: pageOf(r.href) }))
    .filter(m => pages.has(m.page) && m.title)
    .slice(0, 8);
}

const fmtTime = (s: number) => new Date(s < 1e11 ? s * 1000 : s).toISOString().slice(0, 16).replace('T', ' ');

export function buildAssistantFacts(question: string): Facts {
  const role: AssistantRole = useAppStore.getState().userRole === 'admin' ? 'admin' : 'soc';
  const pages = new Set(ROLE_PAGES[role]);
  const canLive = pages.has('Live Monitoring');
  const canAlerts = pages.has('Alerts');
  const canPcap = pages.has('Historical PCAP');
  const canReports = pages.has('Reports');

  const want = intents(question);
  const live = useLiveStore.getState();
  const { currentForecast: f } = useForecastStore.getState();
  const { investigation, findings } = useInvestigationStore.getState();
  const { alerts } = useAlertStore.getState();
  const { reportList, localReports } = useFindingsStore.getState();
  const hist = useHistoricalStore.getState();

  const selected = canLive && isIp(investigation?.selectedEntityIp) ? investigation!.selectedEntityIp : null;
  const focusIps = [...want.ips, ...(selected && !want.ips.includes(selected) ? [selected] : [])];

  // ── Live session ──
  const liveActs = canLive ? significantActivities(live.activities) : [];
  const ts = live.trafficSummary;
  const span = canLive && ts.firstTs && ts.lastTs ? (ts.lastTs - ts.firstTs) / 1000 : 0;
  const liveReq = toExplainRequest('live', pickActivities(liveActs, focusIps, 10), { packets: canLive ? ts.total : 0, flows: liveActs.length, duration_seconds: span });

  const attackForecast = canLive && f && !f.is_benign ? f : null;
  const roles = canLive && liveActs.length ? deriveAttackRoles(attackForecast, liveActs, live.liveNodes, live.liveEdges) : null;
  const hostRoles = live.session?.replay?.hosts ?? {};
  const risk = canLive ? deriveRiskEntities(liveActs).entities : [];
  const entities: Facts['entities'] = [...risk]
    .sort((a, b) => Number(focusIps.includes(b.ip)) - Number(focusIps.includes(a.ip)) || b.riskScore - a.riskScore)
    .filter(e => isIp(e.ip))
    .slice(0, 6)
    .map(e => ({ ip: e.ip, risk: e.riskLevel, status: safeText(e.status, 60), role: hostRoles[e.ip] ? safeText(hostRoles[e.ip], 60) : null, activities: e.threatCount }));

  // ── Alerts: counts always; details when asked about alerts or a host ──
  const counts = { OPEN: 0, ACKNOWLEDGED: 0, IN_PROGRESS: 0, RESOLVED: 0 } as Record<string, number>;
  if (canAlerts) alerts.forEach(a => { counts[a.status] = (counts[a.status] ?? 0) + 1; });
  let alertRows: Facts['alerts'] = [];
  if (canAlerts && (want.alerts || focusIps.length)) {
    const pool = focusIps.length ? alerts.filter(a => focusIps.includes(a.source_ip ?? '') || focusIps.includes(a.destination_ip ?? '')) : alerts;
    const seen = new Map<string, (typeof alerts)[number]>();
    for (const a of pool) {     // one row per alert kind + host pair, most severe kept
      const key = `${a.title.replace(/^escalated:\s*/i, '')}|${a.source_ip}|${a.destination_ip}`;
      const prev = seen.get(key);
      if (!prev || (SEV[a.severity] ?? 0) > (SEV[prev.severity] ?? 0)) seen.set(key, a);
    }
    alertRows = [...seen.values()]
      .sort((a, b) => Number(a.status === 'RESOLVED') - Number(b.status === 'RESOLVED') || (SEV[b.severity] ?? 0) - (SEV[a.severity] ?? 0))
      .slice(0, 8)
      .map(a => ({
        id: safeText(a.id, 40), title: safeText(a.title, 100), severity: a.severity, status: a.status,
        source_ip: isIp(a.source_ip) ? a.source_ip : null, destination_ip: isIp(a.destination_ip) ? a.destination_ip : null,
        event_count: Math.max(0, Math.round(a.event_count)),
      }));
  }

  // ── Investigation findings: when asked, or when the open investigation is about a named host ──
  const findingRows: Facts['findings'] = canLive && (want.findings || (selected && want.ips.includes(selected)) || (!want.ips.length && selected))
    ? findings.slice(-3).map(x => ({
        host: selected, summary: safeText(x.summary, 300),
        current_stage: safeText(x.currentStage, 40), predicted_next: safeText(x.predictedNext, 40),
      }))
    : [];

  // ── Reports: only when asked ──
  const reportRows: Facts['reports'] = canReports && want.reports
    ? reportList.slice(0, 5).map(r => {
        const full = localReports[r.report_id];
        return {
          title: safeText(r.title, 100), type: safeText(r.report_type, 30),
          generated: fmtTime(r.generated_at),
          finding_count: r.finding_count,
          top_findings: (full?.findings ?? [])
            .sort((a, b) => (SEV[b.severity] ?? 0) - (SEV[a.severity] ?? 0))
            .slice(0, 3).map(x => `${x.severity}: ${safeText(x.title, 100)}`),
        };
      })
    : [];

  // ── Forensic (PCAP) analysis: a compact summary whenever one exists; more detail when asked ──
  let pcap: Facts['pcap'] = null;
  const r = hist.result;
  if (canPcap && r) {
    const acts = historicalActivities(r);
    const detailed = want.pcap || (liveActs.length === 0 && ts.total === 0) || acts.some(a => involves(a, want.ips));
    pcap = {
      file: safeText(hist.jobMeta?.filename ?? (r.is_demo ? 'demo capture' : 'uploaded capture'), 80),
      captured: r.start_timestamp ? safeText(`${fmtTime(r.start_timestamp)} to ${fmtTime(r.end_timestamp)} UTC`, 40) : null,
      totals: { packets: r.packet_count, flows: r.flow_count, duration_seconds: Math.round(r.duration_seconds) },
      stages: [...new Set(acts.map(a => a.stage))].slice(0, 7),
      activity_count: acts.length,
      top_sources: r.top_src_ips.filter(x => isIp(x.ip)).slice(0, 5).map(x => `${x.ip} (${x.count})`),
      top_destinations: r.top_dst_ips.filter(x => isIp(x.ip)).slice(0, 5).map(x => `${x.ip} (${x.count})`),
      activities: toExplainRequest('historical', pickActivities(acts, focusIps, detailed ? 8 : 3), { packets: 0, flows: 0, duration_seconds: 0 }).activities,
    };
  }

  return {
    role,
    mode: canLive ? (live.session?.mode ?? null) : null,
    running: canLive ? (live.session?.running ?? false) : false,
    selected_ip: selected,
    totals: liveReq.totals,
    forecast: canLive && f ? {
      current_stage: f.current_stage, predicted_next_stage: f.predicted_next_stage, confidence: f.confidence, is_benign: f.is_benign,
      target: isIp(f.target) ? f.target : null,
      time_window: f.time_window ? safeText(f.time_window, 40) : null,
      evidence: (f.supporting_features ?? []).slice(0, 5).map(s => safeText(s, 160)).filter(Boolean),
    } : null,
    attack_path: roles && (roles.suspicious || roles.victim || roles.next)
      ? { attacker: isIp(roles.suspicious) ? roles.suspicious : null, victim: isIp(roles.victim) ? roles.victim : null, next_target: isIp(roles.next) ? roles.next : null }
      : null,
    entities,
    activities: liveReq.activities,
    observed_stages: [...new Set(liveActs.map(a => a.stage))],
    alert_counts: canAlerts ? counts : {},
    alerts: alertRows,
    findings: findingRows,
    reports: reportRows,
    pcap,
    matches: toMatches(question, pages),
    requested: (['alerts', 'findings', 'reports', 'pcap'] as const).filter(k => want[k]),
  };
}
