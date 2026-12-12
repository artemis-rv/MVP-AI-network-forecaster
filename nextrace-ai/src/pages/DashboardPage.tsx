import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { DashboardHeader } from '@/components/dashboard/DashboardHeader';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { AttackForecast } from '@/components/dashboard/AttackForecast';
import { NetworkEntities } from '@/components/dashboard/NetworkEntities';
import { LatestReports } from '@/components/dashboard/LatestReports';
import { ThreatBreakdown, tacticBreakdown } from '@/components/dashboard/ThreatBreakdown';
import { kpiData } from '@/data/mockData';
import { useLiveStore } from '@/store/liveStore';
import { useAlertStore } from '@/store/alertStore';
import { deriveRiskEntities } from '@/utils/entityRisk';
import { significantActivities } from '@/lib/activityGrouping';
import {
  ShieldAlert, Shield, Crosshair, CheckCircle
} from 'lucide-react';

const kpiIcons = [
  <ShieldAlert size={20} />,
  <Shield size={20} />,
  <Crosshair size={20} />,
  <CheckCircle size={20} />,
];

export function DashboardPage() {
  const navigate = useNavigate();
  const { session, activities, runId } = useLiveStore();
  const { stats, alerts, fetchStats, fetchAlerts } = useAlertStore();
  const [entityRiskFilter, setEntityRiskFilter] = useState<'ALL' | 'HIGH' | 'MEDIUM' | 'LOW'>('ALL');
  const [highlightEntities, setHighlightEntities] = useState(false);
  const isLive = session?.running ?? false;

  useEffect(() => {
    fetchStats();
    fetchAlerts();
  }, [fetchStats, fetchAlerts]);

  // Top Risk Entities: derived only from grouped activities observed in the current live session
  const { entities, counts: entityCounts } = useMemo(() => deriveRiskEntities(activities), [activities]);

  // Attack categories (MITRE tactic per grouped activity). The Top Tactic KPI and the category chart
  // share this ranking: most activities first, then most events.
  const significant = useMemo(() => significantActivities(activities), [activities]);
  const tactics = useMemo(() => tacticBreakdown(significant), [significant]);

  // While a live session runs, refresh alert counts often so the KPIs track new alerts promptly
  useEffect(() => {
    if (!isLive) return;
    const t = setInterval(() => { fetchStats(); fetchAlerts(); }, 3000);
    return () => clearInterval(t);
  }, [isLive, fetchStats, fetchAlerts]);

  const handleKpiClick = (kpiId: string, defaultLink: string) => {
    if (kpiId === 'entities') {
      // Smoothly scroll down to Top Risk Entities table and activate High filter
      setEntityRiskFilter('HIGH');
      setHighlightEntities(true);
      const el = document.getElementById('top-risk-entities');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      setTimeout(() => setHighlightEntities(false), 2000);
      return;
    }
    if (kpiId === 'resolutions') {
      navigate('/alerts?filter=RESOLVED');
      return;
    }
    navigate(defaultLink);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minHeight: '100%' }}>
      {/* Header */}
      <DashboardHeader />

      {/* KPI Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: 12,
          flexShrink: 0,
        }}
      >
        {kpiData.map((kpi, i) => {
          const links = ['/alerts', '/live-monitoring', '/attack-prediction', '/reports'];

          let val = kpi.value;
          let comp = kpi.comparison;
          let hoverDetails = kpi.hoverDetails;

          if (kpi.id === 'alerts') {
            val = stats?.total ?? alerts.length;
            const unresolved = (stats?.open ?? 0) + (stats?.in_progress ?? 0);
            comp = unresolved === 0 ? 'none unresolved' : unresolved === val ? 'unresolved threats' : `${unresolved} still unresolved`;
            const latest = [...alerts].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at))[0];
            hoverDetails = {
              title: 'Alert summary',
              items: [
                { label: 'Total Alerts', value: stats?.total ?? alerts.length },
                { label: 'Unresolved', value: unresolved, highlight: 'warning' as const },
                { label: 'Critical', value: stats?.critical ?? 0, highlight: 'critical' as const },
                { label: 'High', value: stats?.high ?? 0, highlight: 'warning' as const },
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
                { label: 'Suspicious Sources', value: entities.filter(e => e.status !== 'Targeted asset').length, highlight: 'critical' as const },
                { label: 'Targeted Assets', value: entities.filter(e => e.status === 'Targeted asset').length, highlight: 'warning' as const },
                { label: 'Top Entity IP', value: entities.find(e => e.riskLevel === 'High')?.ip || 'None', highlight: 'primary' as const },
                { label: 'Total Tracked', value: entityCounts.total },
              ]
            };
          } else if (kpi.id === 'tactic') {
            const top = tactics[0];
            val = top?.stage ?? '—';
            comp = top
              ? `${top.activities} activit${top.activities === 1 ? 'y' : 'ies'} · ${top.events.toLocaleString()} events`
              : 'no attack activity observed';
            hoverDetails = {
              title: 'Events by tactic',
              items: tactics.length
                ? tactics.map((t, idx) => ({ label: t.stage, value: `${t.activities} · ${t.events.toLocaleString()} ev`, highlight: idx === 0 ? 'critical' as const : undefined }))
                : [{ label: 'Status', value: 'No attack activity observed', highlight: 'primary' as const }],
            };
          } else if (kpi.id === 'resolutions') {
            val = stats?.resolved ?? 0;
            comp = 'resolved alerts';
            hoverDetails = {
              title: 'Recent Resolutions',
              items: [
                { label: 'Total Resolved', value: String(stats?.resolved ?? 0), highlight: 'live' as const }
              ]
            };
          }

          return (
            <KpiCard
              key={kpi.id}
              label={kpi.label}
              value={val}
              comparison={comp}
              color={kpi.color as 'critical' | 'warning' | 'primary' | 'secondary'}
              icon={kpiIcons[i]}
              delay={i * 80}
              hoverDetails={hoverDetails}
              onClick={() => handleKpiClick(kpi.id, links[i])}
            />
          );
        })}
      </div>

      {/* Forecast (left) · Top risk entities + latest reports (right); fills the rest of the screen */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
          gridTemplateRows: 'minmax(0, 1fr)',
          gap: 16,
          flex: 1,
          minHeight: 640,
        }}
      >
        {/* Left: forecast at its natural height, reports fill the rest · Right: risk entities full height */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0, minHeight: 0 }}>
          <div style={{ flexShrink: 0 }}>
            <AttackForecast />
          </div>
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <LatestReports />
          </div>
        </div>
        <div style={{ minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ flexShrink: 0 }}>
            <ThreatBreakdown
              tactics={tactics}
              alertStats={stats}
              onTacticClick={t => navigate(`/live-monitoring?focus=${encodeURIComponent(t.topActivityId)}`)}
              onSeverityClick={sev => navigate(`/alerts?severity=${sev}`)}
              onAllAlertsClick={() => navigate('/alerts?severity=ALL')}
            />
          </div>
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <NetworkEntities
            entities={entities}
            sessionLabel={runId ? `${runId}${isLive ? '' : ' (stopped)'}` : null}
            riskFilter={entityRiskFilter}
            onRiskFilterChange={setEntityRiskFilter}
            highlighted={highlightEntities}
          />
          </div>
        </div>
      </div>

      {/* Footer */}
      <footer
        style={{
          borderTop: '1px solid var(--border-subtle)',
          padding: '12px 0 0',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          flexShrink: 0,
        }}
      >
        <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 500 }}>
          <strong style={{ color: 'var(--primary)' }}>NEXTRACE AI</strong>
          &nbsp;|&nbsp;Network Attack Forecasting &amp; Forensic Intelligence
        </div>
        <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
          {['Documentation', 'Support', 'Feedback'].map((link) => (
            <a
              key={link}
              href="#"
              style={{ fontSize: 12, color: 'var(--text-muted)', textDecoration: 'none', fontWeight: 500 }}
              onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--primary)')}
              onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--text-muted)')}
            >
              {link}
            </a>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--color-live)', fontWeight: 600 }}>
            <div
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: 'var(--color-live)',
                animation: 'pulse-dot 2s infinite',
              }}
            />
            All Systems Operational
          </div>
        </div>
      </footer>
    </div>
  );
}
