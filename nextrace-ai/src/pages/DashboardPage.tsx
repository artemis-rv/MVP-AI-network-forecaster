import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { DashboardHeader } from '@/components/dashboard/DashboardHeader';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { AttackForecast } from '@/components/dashboard/AttackForecast';
import { NetworkEntities } from '@/components/dashboard/NetworkEntities';
import { LatestReports } from '@/components/dashboard/LatestReports';
import { SeverityBreakdown, AttackCategories, tacticBreakdown } from '@/components/dashboard/ThreatBreakdown';
import { useLiveStore } from '@/store/liveStore';
import { useAlertStore } from '@/store/alertStore';
import { useSessionAlerts } from '@/lib/useSessionAlerts';
import { isPausedRun } from '@/lib/liveRun';
import { deriveRiskEntities, type DashboardEntity, type EntityRiskLevel } from '@/utils/entityRisk';
import { significantActivities, SEVERITY_RANK, type GroupedActivity } from '@/lib/activityGrouping';
import {
  ShieldAlert, Shield, Crosshair, CheckCircle
} from 'lucide-react';
import '@/components/dashboard/dashboard.css';

// Card identity only (label); every value is computed below from the current run.
const KPI_CARDS = [
  { id: 'alerts', label: 'Total Alerts' },
  { id: 'entities', label: 'High-Risk Entities' },
  { id: 'tactic', label: 'Top Attack Tactic' },
  { id: 'resolutions', label: 'Recent Resolutions' },
] as const;

const kpiIcons = [
  <ShieldAlert size={14} aria-hidden="true" />,
  <Shield size={14} aria-hidden="true" />,
  <Crosshair size={14} aria-hidden="true" />,
  <CheckCircle size={14} aria-hidden="true" />,
];

const LEVEL_RANK: Record<EntityRiskLevel, number> = { High: 2, Medium: 1, Low: 0 };

// High risk first, then worst activity severity, then the newest activity to appear, then score.
// firstSeen, not lastSeen: lastSeen moves with every packet batch and would keep swapping rows.
function orderEntities(entities: DashboardEntity[], activities: GroupedActivity[]): DashboardEntity[] {
  const byId = new Map(activities.map(a => [a.id, a]));
  const priority = (e: DashboardEntity) => {
    const own = e.activityIds.flatMap(id => byId.get(id) ?? []);
    return {
      level: LEVEL_RANK[e.riskLevel],
      severity: Math.max(0, ...own.map(a => SEVERITY_RANK[a.severity])),
      newest: Math.max(0, ...own.map(a => a.firstSeen)),
    };
  };
  return [...entities].sort((x, y) => {
    const a = priority(x), b = priority(y);
    return b.level - a.level || b.severity - a.severity || b.newest - a.newest
      || y.riskScore - x.riskScore || x.ip.localeCompare(y.ip);
  });
}

export function DashboardPage() {
  const navigate = useNavigate();
  const { session, activities, runId } = useLiveStore();
  // Alerts of the current live run only (the backend keeps alerts from earlier runs too)
  const { stats, alerts } = useSessionAlerts();
  const [entityRiskFilter, setEntityRiskFilter] = useState<'ALL' | 'HIGH' | 'MEDIUM' | 'LOW'>('ALL');
  const [highlightEntities, setHighlightEntities] = useState(false);
  const isLive = session?.running ?? false;


  // Top Risk Entities: derived only from grouped activities observed in the current live session
  const { entities, counts: entityCounts } = useMemo(() => deriveRiskEntities(activities), [activities]);
  // One order for the table and the "Top Entity IP" hover
  const rankedEntities = useMemo(() => orderEntities(entities, activities), [entities, activities]);

  // Attack categories (MITRE tactic per grouped activity). The Top Tactic KPI takes the most active
  // one (most activities, then events); the category list orders the same tactics by severity.
  const significant = useMemo(() => significantActivities(activities), [activities]);
  const tactics = useMemo(() => tacticBreakdown(significant), [significant]);


  // The alert store keeps its filters for the whole session, so one left over from an earlier visit
  // would hide the alerts asked for here. Clear them first; the URL then applies its own.
  const openAlerts = (url: string) => {
    useAlertStore.getState().resetFilters();
    navigate(url);
  };

  const handleKpiClick = (kpiId: string, defaultLink: string) => {
    if (kpiId === 'entities') {
      // Smoothly scroll down to Top Risk Entities table and activate High filter
      setEntityRiskFilter('HIGH');
      setHighlightEntities(true);
      const el = document.getElementById('top-risk-entities');
      if (el) {
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
      }
      setTimeout(() => setHighlightEntities(false), 2000);
      return;
    }
    if (kpiId === 'resolutions') {
      openAlerts('/alerts?filter=RESOLVED');
      return;
    }
    if (kpiId === 'alerts') {
      openAlerts(defaultLink);
      return;
    }
    navigate(defaultLink);
  };

  return (
    <div className="soc-dashboard">
      <DashboardHeader />

      <div className="sd-grid">
        {/* Primary focal point: the forecast and the next decision */}
        <div className="sd-area-forecast">
          <AttackForecast alerts={alerts} onReviewAlerts={sev => openAlerts(`/alerts?severity=${sev}`)} />
        </div>

        <div className="sd-area-severity">
          <SeverityBreakdown
            alertStats={stats}
            alerts={alerts}
            onSeverityClick={sev => openAlerts(`/alerts?severity=${sev}`)}
            onAllAlertsClick={() => openAlerts('/alerts?severity=ALL')}
          />
        </div>

        <div className="sd-area-kpis">
        {KPI_CARDS.map((kpi, i) => {
          const links = ['/alerts', '/live-monitoring', '/attack-prediction', '/reports'];

          let val: string | number = 0;
          let comp = '';
          let hoverDetails: React.ComponentProps<typeof KpiCard>['hoverDetails'];

          if (kpi.id === 'alerts') {
            val = stats.total;
            const unresolved = stats.open + stats.in_progress;
            comp = unresolved === 0 ? 'none unresolved' : unresolved === val ? 'unresolved threats' : `${unresolved} still unresolved`;
            const latest = [...alerts].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at))[0];
            hoverDetails = {
              title: 'Alert summary',
              items: [
                { label: 'Total Alerts', value: stats.total },
                { label: 'Unresolved', value: unresolved },
                { label: 'Critical', value: stats.critical, highlight: stats.critical > 0 ? 'critical' as const : undefined },
                { label: 'High', value: stats.high, highlight: stats.high > 0 ? 'warning' as const : undefined },
                { label: 'Latest', value: latest?.title ?? 'None yet' },
              ],
            };
          } else if (kpi.id === 'entities') {
            // Dynamically map to Top Risk Entities!
            val = entityCounts.high;
            comp = entityCounts.high > 0 ? 'requiring attention' : 'all entities normal';
            hoverDetails = {
              title: 'Top Risk Entities',
              items: [
                { label: 'High-Risk Entities', value: entityCounts.high },
                { label: 'Suspicious Sources', value: entities.filter(e => e.status !== 'Targeted asset').length },
                { label: 'Targeted Assets', value: entities.filter(e => e.status === 'Targeted asset').length },
                { label: 'Top Entity IP', value: rankedEntities.find(e => e.riskLevel === 'High')?.ip || 'None', highlight: 'primary' as const },
                { label: 'Total Tracked', value: entityCounts.total },
              ]
            };
          } else if (kpi.id === 'tactic') {
            const top = tactics[0];
            val = top?.stage ?? '—';
            comp = top
              ? `Most active · ${top.activities} activit${top.activities === 1 ? 'y' : 'ies'} · ${top.events.toLocaleString()} events`
              : 'no attack activity observed';
            hoverDetails = {
              title: 'Events by tactic',
              items: tactics.length
                ? tactics.map(t => ({ label: t.stage, value: `${t.activities} · ${t.events.toLocaleString()} ev` }))
                : [{ label: 'Status', value: 'No attack activity observed', highlight: 'primary' as const }],
            };
          } else if (kpi.id === 'resolutions') {
            val = stats.resolved;
            comp = 'resolved alerts';
            hoverDetails = {
              title: 'Recent Resolutions',
              items: [
                { label: 'Total Resolved', value: String(stats.resolved), highlight: 'live' as const }
              ]
            };
          }

          return (
            <KpiCard
              key={kpi.id}
              label={kpi.label}
              value={val}
              comparison={comp}
              icon={kpiIcons[i]}
              hoverDetails={hoverDetails}
              onClick={() => handleKpiClick(kpi.id, links[i])}
            />
          );
        })}
        </div>

        <div className="sd-area-entities">
          <NetworkEntities
            entities={rankedEntities}
            sessionLabel={runId ? `${runId}${isLive ? '' : isPausedRun(session) ? ' (paused)' : ' (stopped)'}` : null}
            riskFilter={entityRiskFilter}
            onRiskFilterChange={setEntityRiskFilter}
            highlighted={highlightEntities}
          />
        </div>

        <div className="sd-area-tactics">
          <AttackCategories
            tactics={tactics}
            activities={significant}
            onTacticClick={t => navigate(`/live-monitoring?focus=${encodeURIComponent(t.topActivityId)}`)}
          />
        </div>

        <div className="sd-area-reports">
          <LatestReports />
        </div>
      </div>
    </div>
  );
}
