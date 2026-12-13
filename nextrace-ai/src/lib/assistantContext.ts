// NEXTRACE AI — Context for the local Investigation Assistant
//
// Builds small, typed facts from the whole app for one question: the page the analyst is on, what is
// open on it, and the data each page shows — taken from the same stores, helpers and shared constants
// the pages use. The server decides which of these sections reach the model (live and forensic are kept
// apart there) and drops everything the signed-in role cannot open.
// Rules: never packet payloads, passwords, e-mail addresses or URL query strings; free text is cut to
// the server's safe character set; every list is capped so the prompt fits a 3B model.

import { useLiveStore } from '@/store/liveStore';
import { useAlertStore } from '@/store/alertStore';
import { useFindingsStore } from '@/store/findingsStore';
import { useHistoricalStore } from '@/store/historicalStore';
import { useInvestigationStore } from '@/store/investigationStore';
import { useForecastStore } from '@/store/forecastStore';
import { DEFAULT_ENTERPRISE_NODES, useSimplifiedSimulatorStore } from '@/store/simplifiedSimulatorStore';
import { useAssistantFocus } from '@/store/assistantFocusStore';
import { useAppStore } from '@/store/appStore';
import { significantActivities, SEVERITY_RANK, type GroupedActivity } from '@/lib/activityGrouping';
import { buildSearchIndex, historicalActivities, matchQuestion, type SearchResult } from '@/lib/globalSearch';
import { isHostAddress, toExplainRequest } from '@/lib/explainFacts';
import { affectedAssets, alertView, buildStageMap, liveActivityOf, recommendedActions, recommendedActionsFor, type RecommendedAction } from '@/lib/socPlaybook';
import { alertMentions, alertSpan, byPriority, canonicalIp, firstReason, summariseAlerts } from '@/lib/alertFacts';
import { nextSteps } from '@/lib/reportBuilder';
import { statsOf } from '@/lib/useSessionAlerts';
import { deriveAttackRoles, rememberedRolesMemory } from '@/components/prediction/attackRoles';
import { predictedNextHost } from '@/components/investigation/entity-graph/decision';
import { buildOverviewIndicators, type OverviewIndicators } from '@/components/historical/overviewIndicators';
import { mostSevere } from '@/components/historical/eventActivity';
import { clock } from '@/components/historical/format';
import { tacticBreakdown } from '@/components/dashboard/ThreatBreakdown';
import { deriveRiskEntities, type DashboardEntity } from '@/utils/entityRisk';
import { BASELINE, DATASET, MODELS, PLANNED, RESULTS, SELECTED, SELECTED_REASON, SPLIT_NOTE, TASKS, type TaskKey } from '@/data/benchmarkData';
import {
  ADMIN_CARDS, CORE_SERVICES, DEGRADED_BANNER, EVENTS, JOBS, RECENT_ACTIVITY, RESOURCE_USAGE, SERVICES,
} from '@/data/adminSampleData';
import {
  apiService, type AssistantAlertDetail, type AssistantChatRequest, type AssistantMatch, type AssistantPcap, type AssistantReportDetail,
} from '@/services/api';
import type { Alert } from '@/types/alert';
import type { Report } from '@/types/report';

const isIp = (s: string | null | undefined): s is string => !!s && !s.includes('/') && isHostAddress(s);
const SEV: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };

/** Same character set the server accepts for free-text fields (arrows and bullets kept readable). */
export const safeText = (s: string | undefined | null, max: number) =>
  (s ?? '')
    .replace(/→/g, '->').replace(/[·•]/g, ';').replace(/…/g, '...').replace(/[“”"]/g, "'")
    .replace(/×/g, 'x').replace(/[−–—]/g, '-').replace(/ = /g, ' is ')
    .replace(/[^A-Za-z0-9 /&()+.,:;'%#>_-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();

type Facts = AssistantChatRequest['facts'];
export type AssistantRole = Facts['role'];

/** Pages each role can open — mirrors the route guards in App.tsx. */
export const ROLE_PAGES: Record<AssistantRole, string[]> = {
  soc: ['Dashboard', 'Live Monitoring', 'Attack Prediction', 'Attack Path Forecaster', 'Alerts', 'Historical PCAP', 'Reports', 'Model Benchmark'],
  admin: ['Dashboard', 'Reports', 'Model Benchmark', 'User Management', 'System Health'],
};

const PAGE_BY_PATH: [RegExp, string][] = [
  [/^\/attack-prediction/, 'Attack Prediction'], [/^\/investigation/, 'Attack Prediction'],
  [/^\/live-monitoring/, 'Live Monitoring'], [/^\/alerts/, 'Alerts'], [/^\/historical-pcap/, 'Historical PCAP'],
  [/^\/reports/, 'Reports'], [/^\/simulation/, 'Attack Path Forecaster'], [/^\/model-benchmark/, 'Model Benchmark'],
  [/^\/admin/, 'User Management'], [/^\/system-status/, 'System Health'], [/^\/$/, 'Dashboard'],
];
export const pageOf = (href: string) => PAGE_BY_PATH.find(([re]) => re.test(href.split('?')[0]))?.[1] ?? 'Dashboard';

export interface AssistantLocation { pathname: string; search: string }

/** The page and the item open on it — what "this" and "here" refer to. */
export function openItems({ pathname, search }: AssistantLocation) {
  const page = pageOf(pathname);
  const params = new URLSearchParams(search);
  const focus = useAssistantFocus.getState();
  const host = page === 'Attack Prediction' ? params.get('ip') : page === 'Historical PCAP' ? focus.hostIp : null;
  const activity = focus.activityId ?? (page === 'Attack Prediction' ? params.get('activity') : null);
  const report = page === 'Reports' ? pathname.match(/^\/reports\/([^/]+)/)?.[1] : null;
  return {
    page,
    open: {
      host: isIp(host) ? host : null,
      activity_id: activity && /^[A-Z]{2,5}-\d{1,6}$/.test(activity) ? activity : null,
      // The drawer is on screen only while the selected alert is in the table.
      alert_id: page === 'Alerts' ? useAlertStore.getState().alerts.find(a => a.id === useAlertStore.getState().selectedAlertId)?.id ?? null : null,
      report_id: report ? safeText(decodeURIComponent(report), 60) : null,
    },
  };
}

/** Quick questions for the current page. Each is asked of the model like any typed question. */
export function chipsFor(role: AssistantRole, location: AssistantLocation): string[] {
  const { page, open } = openItems(location);
  if (role === 'admin') {
    switch (page) {
      case 'Reports': return ['Which reports exist?', 'What is the newest report?'];
      case 'Model Benchmark': return ['Which model performed best?', 'What do these metrics mean?'];
      case 'User Management': return ['How many users are active?', 'Who has the Admin role?'];
      case 'System Health': return ['Which service is degraded?', 'Are these values live measurements?'];
      default: return ['How many SOC analysts are active?', 'Is any service degraded?'];
    }
  }
  const about = open.activity_id ? 'this activity' : open.host ? 'this host' : open.alert_id ? 'this alert' : null;
  const onItem = about ? [`What is ${about} doing?`, `What should I do about ${about}?`] : [];
  const byPage: Record<string, string[]> = {
    'Dashboard': ['What needs attention now?', 'Which host is most at risk?', 'What do these cards mean?'],
    'Live Monitoring': ['What is happening right now?', 'Which host is the attacker?', 'What should I do first?'],
    'Attack Prediction': ['What is the next stage and target?', 'Why is this predicted?', 'What should I do first?'],
    'Attack Path Forecaster': ['What does this simulation show?', 'Which step should be blocked first?'],
    'Alerts': ['Which alert should I handle first?', 'How many alerts are open?'],
    'Historical PCAP': ['Who is the attacker in this capture?', 'What should I do first?', 'What indicators were found?'],
    'Reports': ['Summarise this report', 'What are the recommendations?'],
    'Model Benchmark': ['Which model performed best?', 'What do these metrics mean?', 'Why is LSTM + Attention selected?'],
  };
  return [...onItem, ...(byPage[page] ?? [])].slice(0, 3);
}

const involves = (a: GroupedActivity, ips: string[]) => ips.some(ip => a.sources.includes(ip) || a.targets.includes(ip));

/** Activities most relevant first (the open one, then hosts asked about), then by severity. */
function pickActivities(acts: GroupedActivity[], ips: string[], openId: string | null, cap: number) {
  return [...acts]
    .sort((a, b) => Number(b.id === openId) - Number(a.id === openId)
      || Number(involves(b, ips)) - Number(involves(a, ips)) || SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
    .slice(0, cap);
}

const toAction = (r: RecommendedAction) => ({ priority: r.priority, action: safeText(r.action, 260), activities: r.activityIds.slice(0, 6) });

/** The top actions, plus those of the open activity so "what should I do about this" has them. */
function actionsFor(acts: GroupedActivity[], openId: string | null, cap: number) {
  const open = acts.find(a => a.id === openId);
  const top = recommendedActions(acts, cap);
  const own = open ? recommendedActionsFor(open).filter(r => !top.some(t => t.action === r.action)) : [];
  return [...top.slice(0, cap - Math.min(own.length, 3)), ...own.slice(0, 3)].map(toAction);
}

const toEntity = (roles: Record<string, string>) => (e: DashboardEntity) => ({
  ip: e.ip, risk: e.riskLevel, status: safeText(e.status, 60),
  role: roles[e.ip] ? safeText(roles[e.ip], 60) : null, activities: e.threatCount,
});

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

/** A report (or a finding in it) is live, forensic or simulated by what it was built from, not by its title. */
function reportArea(r: SearchResult): AssistantMatch['area'] {
  const id = r.href.match(/^\/reports\/([^/?]+)/)?.[1];
  const type = id && useFindingsStore.getState().reportList.find(x => x.report_id === decodeURIComponent(id))?.report_type;
  return type === 'historical' ? 'forensic' : type === 'live' || type === 'simulation' ? type : null;
}

function toMatches(question: string, pages: Set<string>): AssistantMatch[] {
  return matchQuestion(buildSearchIndex(), question, 12)
    .map(r => ({
      source: matchSource(r), kind: r.kind, title: safeText(r.title, 140), detail: safeText(r.subtitle, 220),
      page: pageOf(r.href), area: reportArea(r),
    }))
    .filter(m => pages.has(m.page) && m.title)
    .slice(0, 8);
}

/** Times are the analyst's local time, as the pages show them. */
const localTime = (ms: number) => {
  const d = new Date(ms < 1e11 ? ms * 1000 : ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

const toAlert = (a: Alert) => ({
  id: safeText(a.id, 40), title: safeText(a.title, 100), severity: a.severity, status: a.status,
  source_ip: isIp(a.source_ip) ? canonicalIp(a.source_ip) : null,
  destination_ip: isIp(a.destination_ip) ? canonicalIp(a.destination_ip) : null,
  event_count: Math.max(0, Math.round(a.event_count)),
  raised: Number.isNaN(Date.parse(a.created_at)) ? '' : localTime(Date.parse(a.created_at)),
});

/** "[Immediate] x — why" as words: brackets and dashes do not survive the server's character set. */
const actionText = (line: string) => line.replace(/^\[([^\]]+)\]\s*/, '$1: ').replace(/\.?\s+—\s+/, '. Why: ');

/** One alert in full, as its drawer shows it. */
function alertDetail(stored: Alert): AssistantAlertDetail {
  const live = useLiveStore.getState();
  const a = alertView(stored, liveActivityOf(stored, live.runStartedAt, live.activities));
  return {
    ...toAlert(a),
    category: safeText(a.category, 30),
    confidence: Math.min(100, Math.max(0, Math.round(a.confidence))),
    explanation: safeText(a.explanation ?? a.description, 420),
    actions: (a.recommended_actions ?? []).slice(0, 4).map(s => safeText(actionText(s), 320)),
    assets: (a.affected_assets ?? []).slice(0, 4).map(s => safeText(s, 120)),
    last_seen: Number.isNaN(Date.parse(a.last_seen)) ? '' : localTime(Date.parse(a.last_seen)),
  };
}

/** Every alert the server keeps (it returns at most 1000 per request). */
async function everyAlert(): Promise<Alert[]> {
  const first = await apiService.getAlerts({ limit: '1000' });
  const out = [...first.alerts];
  while (out.length < first.total && out.length < 5000) {
    const next = await apiService.getAlerts({ limit: '1000', offset: String(out.length) });
    if (!next.alerts.length) break;
    out.push(...next.alerts);
  }
  return out;
}

/** "ALT-0012", "ALT12", "alt 12" and "alert #12" all name the same alert. */
const ALERT_ID = /\b(?:alt[\s#_-]*|alert\s*(?:#|no\.|number|id)\s*)(\d{1,6})(?!\d|\.\d)/gi;
export const alertIds = (text: string) =>
  [...new Set([...text.matchAll(ALERT_ID)].map(m => `ALT-${String(Number(m[1])).padStart(4, '0')}`))];

/** A question that points back at something said before ("what do I do about it?", "that one"). */
const REFERS_BACK = /\b(it|its)\b|\b(that|this|the same) (one|alert)\b|\b(that|this)\s*[?.!]*\s*$/i;

export interface AssistantTurn { role: 'user' | 'assistant'; text: string }

/**
 * The alert ids a follow-up refers to: those of the last exchange that named any, looking back only through
 * questions that themselves pointed back. One id is that alert; several leave it unclear.
 */
export function referredAlerts(question: string, history: AssistantTurn[]): string[] {
  // "What does it mean to acknowledge an alert?" asks about alerts in general, not about the last one.
  if (alertIds(question).length || !REFERS_BACK.test(question) || /\b(an|any) alert\b|\balerts\b/i.test(question)) return [];
  let answered: string[] = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    const ids = alertIds(turn.text);
    if (turn.role === 'assistant') { answered = ids; continue; }
    if (ids.length) return ids;
    if (answered.length) return answered;
    if (!REFERS_BACK.test(turn.text)) break;
  }
  return [];
}

/**
 * The alert section of the facts. The Alerts page counts every run kept by the server; the rest of the app
 * the current run. Table filters never change these figures.
 */
async function alertFacts(question: string, onAlerts: boolean, openId: string | null, askedIps: string[], referred: string[]) {
  const live = useLiveStore.getState();
  const store = useAlertStore.getState();
  const fetched = await everyAlert().catch(() => null);
  const filters = Object.entries(store.filters).filter(([, v]) => v);
  const allAlerts = fetched ?? (filters.length ? [] : store.alerts);     // filtered rows are not "all alerts"
  const runAlerts = live.runId ? allAlerts.filter(a => a.dedupe_key?.startsWith(`${live.runId}|`)) : [];
  const scoped = onAlerts ? allAlerts : runAlerts;
  const ordered = byPriority(scoped);
  const counted = !fetched && onAlerts && store.stats ? store.stats : statsOf(scoped);
  const summary = summariseAlerts(ordered, askedIps, isIp);
  const askedIds = (referred.length === 1 ? referred : alertIds(question)).slice(0, 10);
  const named = askedIds.map(id => allAlerts.find(a => a.id === id)).filter((a): a is Alert => !!a);
  const unclear = referred.length > 1 ? referred.slice(0, 8) : [];
  const onScreen = openId ? allAlerts.find(a => a.id === openId) ?? store.alerts.find(a => a.id === openId) : undefined;
  const top = ordered.find(a => a.status !== 'RESOLVED');
  return {
    runAlerts,
    facts: {
      alert_scope: onAlerts ? 'all runs' as const : 'current run' as const,
      demo_alerts: scoped.some(a => a.simulation),
      alert_filter: onAlerts ? safeText(filters.map(([k, v]) => `${k} ${v}`).join(', '), 80) : '',
      alert_counts: { OPEN: counted.open, ACKNOWLEDGED: counted.acknowledged, IN_PROGRESS: counted.in_progress, RESOLVED: counted.resolved },
      alert_severity: { CRITICAL: counted.critical, HIGH: counted.high, MEDIUM: counted.medium, LOW: counted.low },
      alerts: ordered.slice(0, 20).map(toAlert),
      alert_first_reason: safeText(firstReason(ordered), 300),
      alert_groups: scoped.length ? summary.groups : [],
      alert_kinds: summary.kinds.map(k => ({ ...k, kind: safeText(k.kind, 30), titles: k.titles.map(t => safeText(t, 100)) })),
      alert_kinds_absent: scoped.length ? summary.kindsAbsent : [],
      alert_hosts: summary.hosts.map(h => ({
        ...h, source_rows: h.source_rows.map(toAlert), destination_rows: h.destination_rows.map(toAlert),
      })),
      alert_span: alertSpan(scoped, localTime),
      alert_mentions: alertMentions(ordered, question),
      alert_host_total: summary.hostTotal,
      alert_logins: summary.logins.slice(0, 4).map(toAlert),
      alert_login_total: summary.logins.length,
      open_alert: onScreen ? alertDetail(onScreen) : null,
      top_alert: top && !unclear.length ? alertDetail(top) : null,
      named_alerts: named.slice(0, 3).map(alertDetail),
      asked_alerts: named.map(toAlert),
      unclear_alert_ids: unclear,
      unknown_alert_ids: fetched ? askedIds.filter(id => !named.some(a => a.id === id)).map(id => safeText(id, 40)) : [],
    },
  };
}

/** The indicator rows of the Historical PCAP page as short lines, most significant first. */
function indicatorLines(ind: OverviewIndicators): { lines: string[]; count: number } {
  const clean = (v: string) => v.split('?')[0].replace(/\/\/[^/@\s]*@/, '//');     // no query strings or URL credentials
  const rows: [number, string][] = [
    ...ind.resources.map((r): [number, string] => [r.executable ? 100 : 50,
      `${r.kind === 'Signature' ? 'Signature match' : `${r.kind} request`}: ${clean(r.value)} (${r.src} -> ${r.dst}:${r.port})${r.executable ? ' executable' : ''}`]),
    ...ind.credentials.map((c): [number, string] => [c.kind === 'valid_use' ? 95 : 70,
      `${c.kind === 'valid_use' ? 'Credential use' : 'Credential guessing'}: ${c.text}`]),
    ...ind.domains.map((d): [number, string] => [60, `Suspicious domain: ${d.domain} (${d.src} -> ${d.dst})`]),
    ...ind.flagged.map((f): [number, string] => [f.riskLevel === 'High' ? 80 : f.riskLevel === 'Medium' ? 40 : 30,
      `Flagged host: ${f.ip} (${f.status}${f.external ? ', external' : ''}), ${f.riskLevel} risk ${f.riskScore}`]),
  ];
  const lines = rows.sort((a, b) => b[0] - a[0]).slice(0, 7).map(([, text]) => safeText(text, 200));
  const missing = [
    ind.resources.length === 0 && 'requested files or signatures',
    ind.domains.length === 0 && 'suspicious domains',
    ind.credentials.length === 0 && 'credential activity',
  ].filter(Boolean);
  if (missing.length) lines.push(safeText(`Not observed in this capture: ${missing.join(', ')}`, 200));
  return { lines, count: rows.length };
}

/** Activities oldest first, as one line each: what happened in what order. */
const timelineLines = (acts: GroupedActivity[]) => [...acts]
  .sort((a, b) => a.firstSeen - b.firstSeen)
  .slice(0, 12)
  .map(a => safeText(`${clock(a.firstSeen)} ${a.label} (${a.severity}): ${a.sources.join(', ')} -> ${a.targets.slice(0, 3).join(', ')}`, 200));

/** Data staged between internal hosts is collection, not exfiltration: nothing left the network. */
const stageSent = (a: GroupedActivity): GroupedActivity =>
  a.category === 'data_transfer' && a.label === 'Internal Data Staging' ? { ...a, stage: 'Collection' } : a;

/** Activities that start on the compromised host: their source is not an attacker, their target not a victim. */
const OUTBOUND = new Set(['tool_download', 'c2_channel', 'data_transfer']);

/** Attackers, victims and pivots over ALL activities (the list that is sent is capped). */
function sidesOf(acts: GroupedActivity[]) {
  const inward = acts.filter(a => !OUTBOUND.has(a.category));
  const sources = new Set(inward.flatMap(a => a.sources).filter(isHostAddress));
  const targets = new Set(inward.flatMap(a => a.targets).filter(isHostAddress));
  const pivots = [...sources].filter(ip => targets.has(ip)).sort();
  const only = (from: Set<string>) => [...from].filter(ip => !pivots.includes(ip)).sort();
  const attackers = only(sources), victims = only(targets);
  return {
    attackers: attackers.slice(0, 10), attacker_total: attackers.length,
    victims: victims.slice(0, 10), victim_total: victims.length,
    pivots: pivots.slice(0, 10), pivot_total: pivots.length,
  };
}

/** Everything the Historical PCAP page derives from the analysis, with the page's own helpers. */
function pcapFacts(focusIps: string[], openId: string | null): AssistantPcap | null {
  const hist = useHistoricalStore.getState();
  const r = hist.result;
  if (!r) return null;
  const acts = historicalActivities(r);
  const { entities } = deriveRiskEntities(acts);
  const ind = indicatorLines(buildOverviewIndicators(r.suspicious_events, acts, entities));
  const demo = !!(hist.isDemo || r.is_demo);
  const actions = recommendedActions(acts, Infinity);
  return {
    file: safeText(hist.jobMeta?.filename ?? (demo ? 'demo capture' : 'uploaded capture'), 80),
    demo,
    evidence_status: hist.integrity?.status ?? null,
    captured: r.start_timestamp ? safeText(`${localTime(r.start_timestamp)} to ${localTime(r.end_timestamp)} local time`, 48) : null,
    totals: { packets: r.packet_count, flows: r.flow_count, duration_seconds: Math.round(r.duration_seconds) },
    protocols: r.protocol_distribution.slice(0, 5)
      .map(p => safeText(`${p.protocol} ${r.packet_count ? Math.round((p.count / r.packet_count) * 100) : 0}%`, 30)),
    stages: [
      ...buildStageMap(acts.filter(a => stageSent(a) === a)).filter(s => s.status === 'observed').map(s => s.stage),
      ...(acts.some(a => stageSent(a) !== a) ? ['Collection'] : []),
    ],
    activity_count: acts.length,
    top_sources: r.top_src_ips.filter(x => isIp(x.ip)).slice(0, 5).map(x => `${x.ip} (${x.count})`),
    top_destinations: r.top_dst_ips.filter(x => isIp(x.ip)).slice(0, 5).map(x => `${x.ip} (${x.count})`),
    activities: toExplainRequest('historical', pickActivities(acts, focusIps, openId, 8).map(stageSent), { packets: 0, flows: 0, duration_seconds: 0 }).activities,
    hosts: entities.filter(e => isIp(e.ip)).slice(0, 6).map(toEntity({})),
    assets: affectedAssets(acts).filter(a => isIp(a.ip)).slice(0, 6)
      .map(a => ({ ip: a.ip, role: safeText(a.role, 60), impact: safeText(a.impact, 90), severity: a.severity })),
    actions: actionsFor(acts, openId, 8),
    action_count: actions.length,
    next_steps: (acts.length ? nextSteps(acts) : []).slice(0, 4).map(s => safeText(s, 220)),
    indicators: ind.lines,
    indicator_count: ind.count,
    lead_activity: mostSevere(acts)?.id ?? null,
    host_count: entities.filter(e => isIp(e.ip)).length,
    asset_count: affectedAssets(acts).filter(a => isIp(a.ip)).length,
    sides: sidesOf(acts),
    timeline: timelineLines(acts),
  };
}

const textList = (...values: unknown[]): string[] =>
  values.flatMap(v => (Array.isArray(v) ? v : [v])).filter((v): v is string => typeof v === 'string' && !!v.trim());

/** Anything shaped like an IPv4 or IPv6 address inside a text; isIp() then validates it. */
const ADDRESS = /\b(?:\d{1,3}\.){3}\d{1,3}\b|(?<![\w:.])(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}(?![\w:])/g;

/** A report reduced to what it concludes. Works for reports built in the browser and on the server. */
function reportDetail(r: Report): AssistantReportDetail {
  const section = (title: string) => r.sections.find(s => s.title === title)?.content ?? {};
  const exec = r.sections.find(s => s.title === 'Executive Summary' || s.title === 'Simulation Summary')?.content ?? {};
  const summary = [...new Set(textList(exec.summary, exec.in_plain_language, exec.assessment_text, section('Final Assessment').assessment_text))];
  const figures = r.metadata.kpis?.map(k => `${k.label}: ${k.value}`)
    ?? Object.entries({ Packets: exec.total_packets, Flows: exec.total_flows, 'Suspicious events': exec.suspicious_events })
      .filter(([, v]) => typeof v === 'number').map(([k, v]) => `${k}: ${v}`);
  const actions: { priority: string; action: string }[] = section('Recommended Actions').actions ?? [];
  return {
    id: safeText(r.report_id, 60),
    title: safeText(r.title, 100),
    type: r.report_type,
    generated: localTime(r.generated_at),
    demo: !!r.metadata.is_demo,
    finding_count: r.findings.length,
    severity: typeof exec.overall_severity === 'string' ? safeText(exec.overall_severity, 20) : null,
    figures: figures.slice(0, 6).map(s => safeText(s, 60)),
    summary: summary.slice(0, 4).map(s => safeText(s, 320)),
    findings: [...r.findings].sort((a, b) => (SEV[b.severity] ?? 0) - (SEV[a.severity] ?? 0)).slice(0, 6)
      .map(f => safeText(`${f.severity} ${f.title}: ${f.summary}`, 200)),
    actions: actions.slice(0, 5).map(a => safeText(`${a.priority}: ${a.action}`, 260)),
    next_steps: textList(exec.what_to_investigate_next).slice(0, 4).map(s => safeText(s, 220)),
    hosts: [...new Set(JSON.stringify([r.sections, r.findings]).match(ADDRESS) ?? [])].filter(isIp).slice(0, 64),
  };
}

/** The report list, plus the report on screen (or newest) and the newest one about an analysed capture. */
async function reportFacts(role: AssistantRole, openId: string | null): Promise<Pick<Facts, 'reports' | 'report_details' | 'report_count'>> {
  await useFindingsStore.getState().fetchReportList();
  const { reportList, localReports } = useFindingsStore.getState();
  const newestHistorical = reportList.find(r => r.report_type === 'historical');
  const listed = reportList.slice(0, 5);
  if (newestHistorical && !listed.includes(newestHistorical)) listed[listed.length - 1] = newestHistorical;
  const reports = listed.map(r => ({
    title: safeText(r.title, 100), type: safeText(r.report_type, 30), generated: localTime(r.generated_at),
    finding_count: r.finding_count,
    top_findings: [...(localReports[r.report_id]?.findings ?? [])]
      .sort((a, b) => (SEV[b.severity] ?? 0) - (SEV[a.severity] ?? 0))
      .slice(0, 3).map(x => safeText(`${x.severity}: ${x.title}`, 120)),
  }));
  const report_count = reportList.length;
  if (role === 'admin') return { reports, report_count, report_details: [] };     // report contents are SOC data
  const ids = [...new Set([openId ?? reportList[0]?.report_id, newestHistorical?.report_id])].filter((id): id is string => !!id);
  const full = await Promise.all(ids.slice(0, 2).map(id => localReports[id] ?? apiService.getReport(id).catch(() => null)));
  return { reports, report_count, report_details: full.filter((r): r is Report => !!r).map(reportDetail) };
}

function benchmarkFacts(): Facts['benchmark'] {
  const tasks = Object.keys(TASKS) as TaskKey[];
  return {
    dataset: safeText(DATASET, 80),
    selected: MODELS[SELECTED].label,
    reason: safeText(SELECTED_REASON, 200),
    baseline: MODELS[BASELINE].label,
    splits: Object.values(SPLIT_NOTE).map(s => safeText(s, 80)),
    planned: PLANNED.map(s => safeText(s, 40)),
    tasks: tasks.map(k => ({
      name: TASKS[k].title, target: safeText(TASKS[k].target.replace(/^y = 1 if/, 'positive if'), 160),
      positive_test: TASKS[k].positive.test, note: safeText(TASKS[k].note, 360),
    })),
    rows: tasks.flatMap(k => RESULTS[k].map(r => ({
      task: TASKS[k].title, split: r.split, model: MODELS[r.modelKey].label, accuracy: r.accuracy,
      precision: r.precision, recall: r.recall, f1: r.f1, fpr: r.fpr, roc_auc: r.rocAuc, pr_auc: r.prAuc,
    }))),
  };
}

function adminFacts(): Pick<Facts, 'users' | 'user_count' | 'active_user_count' | 'system'> {
  const { users } = useAppStore.getState();
  const analysts = users.filter(u => u.role === 'SOC Analyst' && u.status === 'Active').length;
  return {
    user_count: users.length,
    active_user_count: users.filter(u => u.status === 'Active').length,
    // Names, roles and status only — never passwords or e-mail addresses.
    users: users.slice(0, 20).map(u => ({
      name: safeText(u.name, 60), role: safeText(u.role, 30), status: safeText(u.status, 20), last_active: safeText(u.lastActive, 40),
    })),
    system: {
      banner: safeText(`${DEGRADED_BANNER.title}. ${DEGRADED_BANNER.detail}`, 200),
      services: SERVICES.map(s => safeText(`${s.name} ${s.status}`, 80)),
      resources: RESOURCE_USAGE.map(r => safeText(`${r.label} ${r.val}%`, 40)),
      jobs: safeText(`${JOBS.active} active, ${JOBS.completedToday} completed today, telemetry sources ${JOBS.telemetrySources} connected`, 120),
      events: EVENTS.slice(0, 6).map(e => safeText(`${e.time}: ${e.message}`, 160)),
      dashboard: [
        `Active SOC Analysts ${analysts}`, `Active Data Sources ${ADMIN_CARDS.dataSources}`,
        `Running Analysis Jobs ${ADMIN_CARDS.runningJobs}`, `System Status card: ${ADMIN_CARDS.systemStatus}`,
        `Core services: ${CORE_SERVICES.map(s => `${s.service} ${s.status}`).join(', ')}`,
        `Recent user activity: ${RECENT_ACTIVITY.slice(0, 3).map(a => `${a.user} ${a.action} ${a.time}`).join('; ')}`,
      ].map(s => safeText(s, 160)),
    },
  };
}

function simulationFacts(): Facts['simulation'] {
  const s = useSimplifiedSimulatorStore.getState();
  const node = (id: string) => {
    const n = s.snapshotNodes.find(x => x.id === id);
    return n ? `${n.name} (${n.ip})` : id;
  };
  const sample = s.snapshotNodes.some(n => DEFAULT_ENTERPRISE_NODES.some(d => d.id === n.id));
  return {
    topology: s.snapshotNodes.length ? (sample ? 'sample' : 'live hosts') : null,
    status: s.status,
    step: s.currentStep,
    horizon: s.k,
    compromised: [...s.compromisedNodes].slice(0, 10).map(id => safeText(node(id), 90)),
    steps: s.attackChain.slice(-6).map(x => safeText(
      `Step ${x.step}: ${node(x.sourceId)} -> ${node(x.targetId)}, ${x.technique}, confidence ${x.confidence}%. Mitigation: ${x.mitigation}`, 240)),
    projected: s.projectedPlan.filter(p => p.status === 'projected').slice(0, 5).map(p => safeText(
      `Step ${p.step}: ${p.sourceName} -> ${p.targetName} (${p.targetIp}), ${p.techniqueName}, confidence ${p.confidence}%. Mitigation: ${p.mitigation}`, 240)),
  };
}

export async function buildAssistantFacts(question: string, location: AssistantLocation, history: AssistantTurn[] = []): Promise<Facts> {
  const role: AssistantRole = useAppStore.getState().userRole === 'admin' ? 'admin' : 'soc';
  const pages = new Set(ROLE_PAGES[role]);
  const { page, open } = openItems(location);
  const soc = role === 'soc';
  const askedIps = [...new Set((question.match(ADDRESS) ?? []).filter(isIp).map(canonicalIp))].slice(0, 4);
  const focusIps = [...new Set([...askedIps, ...(open.host ? [open.host] : [])])];

  const reportsPart = pages.has('Reports') ? await reportFacts(role, open.report_id) : { reports: [], report_details: [], report_count: 0 };
  const base: Facts = {
    role, page, open,
    mode: null, running: false, totals: { packets: 0, flows: 0, duration_seconds: 0 },
    forecast: null, attack_path: null, entities: [], activities: [], actions: [], observed_stages: [], findings: [],
    alert_scope: 'current run', demo_alerts: false, alert_counts: {}, alert_severity: {}, alerts: [], open_alert: null,
    top_alert: null, named_alerts: [], asked_alerts: [], unknown_alert_ids: [], unclear_alert_ids: [],
    alert_span: null, alert_mentions: [], alert_first_reason: '', alert_groups: [], alert_kinds: [],
    alert_kinds_absent: [], alert_hosts: [], alert_host_total: 0, alert_logins: [], alert_login_total: 0,
    dashboard: null, ...reportsPart, pcap: null, simulation: null, benchmark: benchmarkFacts(), users: [], system: null,
    matches: toMatches(question, pages),
    activity_count: 0, urgent_count: 0, suspicious_packets: 0, benign_packets: 0, entity_count: 0, sides: null,
    timeline: [], alert_filter: '', user_count: 0, active_user_count: 0,
  };
  if (!soc) return { ...base, ...adminFacts() };

  // ── Live session (same derivations as Dashboard, Live Monitoring and Attack Prediction) ──
  const live = useLiveStore.getState();
  const { currentForecast: f } = useForecastStore.getState();
  const running = live.session?.running ?? false;
  const liveActs = significantActivities(live.activities);
  const ts = live.trafficSummary;
  const span = ts.firstTs && ts.lastTs ? (ts.lastTs - ts.firstTs) / 1000 : 0;
  const liveReq = toExplainRequest('live', pickActivities(liveActs, focusIps, open.activity_id, 10).map(stageSent), { packets: ts.total, flows: liveActs.length, duration_seconds: span });
  // Same inputs and the same remembered state as the Attack Prediction page, so after the roles move on
  // the assistant names the same victim and next host as the graph and the stage card.
  const roles = liveActs.length ? deriveAttackRoles(f, liveActs, live.liveNodes, live.liveEdges, rememberedRolesMemory()) : null;
  const next = predictedNextHost(f, running, roles);
  const hostRoles = live.session?.replay?.hosts ?? {};
  const risk = deriveRiskEntities(live.activities);
  const entities = [...risk.entities]
    .sort((a, b) => Number(focusIps.includes(b.ip)) - Number(focusIps.includes(a.ip)) || b.riskScore - a.riskScore)
    .filter(e => isIp(e.ip))
    .slice(0, 6)
    .map(toEntity(hostRoles));
  const { investigation, findings } = useInvestigationStore.getState();
  const investigated = isIp(investigation?.selectedEntityIp) ? investigation!.selectedEntityIp : null;

  // "It" means the item on screen when there is one, else the alert the conversation was about.
  const referred = open.alert_id || open.activity_id || open.host ? [] : referredAlerts(question, history);
  const alerts = await alertFacts(question, page === 'Alerts', open.alert_id, askedIps, referred);
  const runStats = statsOf(alerts.runAlerts);

  return {
    ...base,
    mode: live.session?.mode ?? null,
    running,
    paused: !running && !!live.session?.paused,
    totals: liveReq.totals,
    forecast: f ? {
      current_stage: safeText(f.current_stage, 40), predicted_next_stage: safeText(f.predicted_next_stage, 40),
      confidence: f.confidence, is_benign: f.is_benign,
      target: isIp(f.target) ? f.target : null,
      time_window: f.time_window ? safeText(f.time_window, 40) : null,
      evidence: (f.supporting_features ?? []).slice(0, 5).map(s => safeText(s, 160)).filter(Boolean),
    } : null,
    attack_path: roles && (roles.suspicious || roles.victim || next)
      ? { attacker: isIp(roles.suspicious) ? roles.suspicious : null, victim: isIp(roles.victim) ? roles.victim : null, next_target: isIp(next) ? next : null }
      : null,
    entities,
    activities: liveReq.activities,
    actions: actionsFor(liveActs, open.activity_id, 6),
    observed_stages: [...new Set(liveActs.map(a => stageSent(a).stage))],
    activity_count: liveActs.length,
    urgent_count: liveActs.filter(a => SEVERITY_RANK[a.severity] >= SEVERITY_RANK.HIGH).length,
    suspicious_packets: Math.max(0, Math.round(ts.suspicious)),
    benign_packets: Math.max(0, Math.round(ts.benign)),
    entity_count: risk.entities.filter(e => isIp(e.ip)).length,
    sides: sidesOf(liveActs),
    timeline: timelineLines(liveActs),
    // The store prepends, so the first entries are the latest ones.
    findings: investigated ? findings.slice(0, 3).map(x => ({
      host: investigated, summary: safeText(x.summary, 300),
      current_stage: safeText(x.currentStage, 40), predicted_next: safeText(x.predictedNext, 40),
    })) : [],
    ...alerts.facts,
    dashboard: {
      total_alerts: runStats.total,
      high_risk_entities: risk.counts.high,
      resolved: runStats.resolved,
      top_tactic: safeText(tacticBreakdown(liveActs)[0]?.stage, 60) || null,
      severity: { CRITICAL: runStats.critical, HIGH: runStats.high, MEDIUM: runStats.medium, LOW: runStats.low },
      tactics: tacticBreakdown(liveActs).slice(0, 6)
        .map(t => safeText(`${t.stage}: ${t.activities} activities, ${t.events} packets, mainly ${t.topActivityLabel}`, 120)),
    },
    pcap: pcapFacts(focusIps, open.activity_id),
    simulation: simulationFacts(),
  };
}

/** A few lines computed from the current page's own data, for when the model cannot answer. */
export function offlineSummary(x: Facts): string {
  const first = (a: { priority: string; action: string }[]) => (a[0] ? `First action (${a[0].priority}): ${a[0].action}` : '');
  const lines = (...l: (string | false | null | undefined)[]) => l.filter(Boolean).join('\n');
  const none = 'There is no data on this page to summarise.';
  switch (x.page) {
    case 'Historical PCAP': {
      const p = x.pcap;
      if (!p) return 'No capture has been analysed yet.';
      return lines(`${p.file}${p.demo ? ' (demo capture)' : ''}: ${p.totals.packets.toLocaleString()} packets, ${p.activity_count} suspicious activities.`,
        p.stages.length > 0 && `Stages observed: ${p.stages.join(', ')}.`, first(p.actions));
    }
    case 'Reports': {
      const d = x.report_details.find(r => r.id === x.open.report_id) ?? x.report_details[0];
      if (d) return lines(`${d.title}: ${d.finding_count} findings.`, d.summary[0], d.actions[0] && `First action: ${d.actions[0]}`);
      return x.reports.length ? `${x.report_count} reports listed; newest: ${x.reports[0].title}.` : 'No report has been generated yet.';
    }
    case 'Model Benchmark': {
      const b = x.benchmark;
      if (!b) return none;
      const best = b.tasks.map(t => {
        const top = b.rows.filter(r => r.task === t.name && r.split === 'Test').sort((a, c) => c.pr_auc - a.pr_auc)[0];
        return top ? `${t.name}: highest test PR-AUC is ${top.model} (${top.pr_auc.toFixed(3)}).` : '';
      });
      return lines(`Selected model: ${b.selected}.`, ...best);
    }
    case 'User Management':
      return `${x.user_count} demo accounts, ${x.active_user_count} active.`;
    case 'System Health':
      return x.system ? lines(`Sample values shown on the page (not live measurements): ${x.system.banner}`) : none;
    case 'Attack Path Forecaster': {
      const s = x.simulation;
      return s && s.steps.length ? lines(`Simulation ${s.status}, step ${s.step} of ${s.horizon}.`, s.steps[s.steps.length - 1]) : 'No simulation has been run yet.';
    }
    case 'Alerts': {
      const total = Object.values(x.alert_counts).reduce((n, v) => n + v, 0);
      if (!total) return 'There are no alerts.';
      const a = x.alerts.find(r => r.status !== 'RESOLVED');
      return lines(`${total} alerts, ${x.alert_counts.OPEN ?? 0} open.`, a && `Handle first: ${a.id}, ${a.severity} ${a.title} (${a.source_ip ?? '?'} -> ${a.destination_ip ?? '?'}).`);
    }
    default: {
      if (x.role === 'admin') return x.system ? `Sample values shown on the dashboard (not live measurements): ${x.system.dashboard.slice(0, 4).join(', ')}.` : none;
      if (!x.activities.length) return `The live session is ${x.running ? 'running' : x.paused ? 'paused' : 'stopped'}; no suspicious activity is shown.`;
      const a = x.activities[0];
      return lines(`${x.activity_count} suspicious activities; most severe: ${a.label} (${a.sources.join(', ')} -> ${a.targets.join(', ')}).`,
        x.forecast && !x.forecast.is_benign && `Forecast: ${x.forecast.current_stage}, next ${x.forecast.predicted_next_stage}.`, first(x.actions));
    }
  }
}
