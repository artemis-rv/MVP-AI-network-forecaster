import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAlertStore } from '@/store/alertStore';
import { useAppStore } from '@/store/appStore';
import { ShieldAlert, AlertCircle, AlertTriangle, List, Search as SearchIcon } from 'lucide-react';
import { AnimateIcon } from '@animate-ui/react/icons';
import { Refresh } from '@/components/animate-ui/icons/hugeicons/refresh';
import { HoverFacts, HoverInfo } from '@/components/ui/motion/HoverInfo';
import { AlertTable } from '@/components/alerts/AlertTable';
import { AlertDetailsDrawer } from '@/components/alerts/AlertDetailsDrawer';
import '@/components/alerts/alertsTriage.css';

export function AlertsPage() {
  const {
    alerts, stats, filters, loading, error,
    fetchAlerts, fetchStats, setFilter, resetFilters, selectAlert, selectedAlertId
  } = useAlertStore();

  const { addToast } = useAppStore();

  const [searchParams] = useSearchParams();

  useEffect(() => {
    fetchAlerts();
    fetchStats();

    const statusParam = searchParams.get('filter');
    if (statusParam) {
      setFilter('status', statusParam.toUpperCase());
    }
    // Dashboard severity donut → /alerts?severity=CRITICAL
    const severityParam = searchParams.get('severity')?.toUpperCase();
    if (severityParam && ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].includes(severityParam)) {
      setFilter('severity', severityParam);
    } else if (severityParam === 'ALL') {
      setFilter('severity', '');   // dashboard "all alerts" link clears an earlier severity filter
    }
  }, [fetchAlerts, fetchStats, searchParams, setFilter]);

  const activeFiltersCount = Object.values(filters).filter(v => v !== '').length;

  // Extra figures for the KPI hover cards, all from the alert stats.
  const share = (n: number) => (stats?.total ? `${Math.round((n / stats.total) * 100)}%` : '—');

  return (
    <div className="alerts-triage at-page">
      {/* Header */}
      <header className="at-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h1 className="at-title">Alerts</h1>
            {alerts.some(a => a.simulation) && (
              <span className="at-demo-pill">DEMO ALERT DATA</span>
            )}
          </div>
          <p className="at-subtitle">Security Alert Management &amp; Triage Center</p>
        </div>
        <AnimateIcon animateOnHover asChild>
          <button
            type="button"
            className="at-btn"
            onClick={async () => {
              await Promise.all([fetchAlerts(), fetchStats()]);
              addToast('Alert list refreshed', 'success');
            }}
          >
            <span aria-hidden="true" style={{ display: 'inline-flex', animation: loading ? 'spin 1s linear infinite' : 'none' }}>
              <Refresh size={14} />
            </span>
            Refresh
          </button>
        </AnimateIcon>
      </header>

      {/* Summary cards — first visual priority; each one is a filter shortcut */}
      <div data-tour="alert-kpis" className="at-kpis">
        <KpiCard
          title="Critical" tone="critical" count={stats?.critical || 0} icon={<AlertCircle size={16} />}
          hint="Severity filter" alarm
          details={stats ? [['Share of all alerts', share(stats.critical)], ['All alerts', stats.total]] : []}
          detailsHint="Click to list only critical alerts."
          onClick={() => setFilter('severity', 'CRITICAL')} active={filters.severity === 'CRITICAL'}
        />
        <KpiCard
          title="High" tone="high" count={stats?.high || 0} icon={<AlertTriangle size={16} />}
          hint="Severity filter"
          details={stats ? [['Share of all alerts', share(stats.high)], ['All alerts', stats.total]] : []}
          detailsHint="Click to list only high-severity alerts."
          onClick={() => setFilter('severity', 'HIGH')} active={filters.severity === 'HIGH'}
        />
        <KpiCard
          title="Open" tone="open" count={stats?.open || 0} icon={<ShieldAlert size={16} />}
          hint="Awaiting triage"
          details={stats ? [['Acknowledged', stats.acknowledged], ['In progress', stats.in_progress], ['Resolved', stats.resolved]] : []}
          detailsHint="Click to list only open alerts."
          onClick={() => setFilter('status', 'OPEN')} active={filters.status === 'OPEN'}
        />
        <KpiCard
          title="Total Alerts" tone="total" count={stats?.total || 0} icon={<List size={16} />}
          hint="Clear all filters"
          details={stats ? [['Critical', stats.critical], ['High', stats.high], ['Medium', stats.medium], ['Low', stats.low]] : []}
          detailsHint="Click to clear every filter."
          onClick={resetFilters} active={activeFiltersCount === 0}
        />
      </div>

      {/* Filters & Table */}
      <section data-tour="alert-table" className="at-surface">
        <div className="at-filters">
          <label className="at-search">
            <SearchIcon size={15} />
            <input
              type="text"
              placeholder="Search alerts..."
              aria-label="Search alerts"
              value={filters.search}
              onChange={(e) => setFilter('search', e.target.value)}
            />
          </label>

          <select
            aria-label="Severity filter"
            className={`at-select${filters.severity ? ' at-select--active' : ''}`}
            value={filters.severity}
            onChange={(e) => setFilter('severity', e.target.value)}
          >
            <option value="">All Severities</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
          </select>

          <select
            aria-label="Status filter"
            className={`at-select${filters.status ? ' at-select--active' : ''}`}
            value={filters.status}
            onChange={(e) => setFilter('status', e.target.value)}
          >
            <option value="">All Statuses</option>
            <option value="OPEN">Open</option>
            <option value="ACKNOWLEDGED">Acknowledged</option>
            <option value="IN_PROGRESS">In Progress</option>
            <option value="RESOLVED">Resolved</option>
          </select>

          <select
            aria-label="Category filter"
            className={`at-select${filters.category ? ' at-select--active' : ''}`}
            value={filters.category}
            onChange={(e) => setFilter('category', e.target.value)}
          >
            <option value="">All Categories</option>
            <option value="RECONNAISSANCE">Reconnaissance</option>
            <option value="BRUTE_FORCE">Brute Force</option>
            <option value="INITIAL_ACCESS">Initial Access</option>
            <option value="MALWARE">Malware</option>
            <option value="LATERAL_MOVEMENT">Lateral Movement</option>
            <option value="EXFILTRATION">Exfiltration</option>
            <option value="ANOMALY">Anomaly</option>
            <option value="C2">C2</option>
            <option value="POLICY">Policy</option>
          </select>

          {activeFiltersCount > 0 && (
            <button type="button" className="at-btn at-btn--ghost" onClick={resetFilters}>
              Clear Filters
            </button>
          )}
        </div>

        <div style={{ flex: 1, position: 'relative' }}>
          {error ? (
            <div className="at-state at-state--error">{error}</div>
          ) : loading && alerts.length === 0 ? (
            <div className="at-state">Loading alerts...</div>
          ) : (
            <AlertTable
              alerts={alerts}
              selectedId={selectedAlertId}
              onSelect={selectAlert}
              resetKey={Object.values(filters).join('|')}
            />
          )}
        </div>
      </section>

      <AlertDetailsDrawer />
    </div>
  );
}

type KpiTone = 'critical' | 'high' | 'open' | 'total';

function KpiCard({ title, tone, count, icon, hint, details, detailsHint, onClick, active, alarm = false }: {
  title: string; tone: KpiTone; count: number; icon: React.ReactNode; hint: string;
  onClick: () => void; active: boolean; alarm?: boolean;
  details: [label: string, value: React.ReactNode][]; detailsHint: string;
}) {
  return (
    <HoverInfo side="bottom" content={<HoverFacts title={`${title}: ${count}`} rows={details} hint={detailsHint} />}>
      <button
        type="button"
        onClick={onClick}
        aria-pressed={active}
        className={`at-kpi at-kpi--${tone}${active ? ' at-kpi--active' : ''}`}
      >
        <div className="at-kpi__head">
          <span className="at-kpi__label">
            {tone !== 'total' && <span className="at-kpi__dot" aria-hidden />}
            {title}
          </span>
          <span className="at-kpi__icon" aria-hidden>{icon}</span>
        </div>
        <div className={`at-kpi__value${alarm && count > 0 ? ' at-kpi__value--alarm' : ''}`}>{count}</div>
        <div className="at-kpi__hint">{hint}</div>
      </button>
    </HoverInfo>
  );
}
