import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldAlert, Shield, Server, Activity } from 'lucide-react';
import type { DashboardEntity, EntityRiskLevel } from '@/utils/entityRisk';

const COLLAPSED_ROWS = 5;
const LEVEL_DOT: Record<EntityRiskLevel, string> = { High: 'var(--sd-critical)', Medium: 'var(--sd-medium)', Low: 'var(--sd-text-secondary)' };

export interface NetworkEntitiesProps {
  /** Entities of the current live session (see utils/entityRisk), already in priority order. */
  entities: DashboardEntity[];
  sessionLabel?: string | null;
  riskFilter?: 'ALL' | 'HIGH' | 'MEDIUM' | 'LOW';
  onRiskFilterChange?: (filter: 'ALL' | 'HIGH' | 'MEDIUM' | 'LOW') => void;
  highlighted?: boolean;
}

export function NetworkEntities({
  entities,
  sessionLabel,
  riskFilter: externalFilter,
  onRiskFilterChange,
  highlighted,
}: NetworkEntitiesProps) {
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState('');
  const [internalFilter, setInternalFilter] = useState<'ALL' | 'HIGH' | 'MEDIUM' | 'LOW'>('ALL');
  const [showAll, setShowAll] = useState(false);

  const activeFilter = externalFilter !== undefined ? externalFilter : internalFilter;
  const setFilter = onRiskFilterChange || setInternalFilter;

  const counts = {
    total: entities.length,
    high: entities.filter(e => e.riskLevel === 'High').length,
    medium: entities.filter(e => e.riskLevel === 'Medium').length,
    low: entities.filter(e => e.riskLevel === 'Low').length,
  };

  // Filter by risk and search
  const filteredNodes = entities.filter(n => {
    if (activeFilter === 'HIGH' && n.riskLevel !== 'High') return false;
    if (activeFilter === 'MEDIUM' && n.riskLevel !== 'Medium') return false;
    if (activeFilter === 'LOW' && n.riskLevel !== 'Low') return false;
    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      return n.ip.includes(q) || n.label.toLowerCase().includes(q) || n.status.toLowerCase().includes(q);
    }
    return true;
  }).slice(0, 10);
  const shownNodes = showAll ? filteredNodes : filteredNodes.slice(0, COLLAPSED_ROWS);

  const getTypeIcon = (type: string) => {
    const color = 'var(--sd-text-secondary)';
    switch (type) {
      case 'suspicious': return <ShieldAlert size={14} color={color} />;
      case 'server': return <Server size={14} color={color} />;
      case 'external': return <Activity size={14} color={color} />;
      case 'internal': default: return <Shield size={14} color={color} />;
    }
  };

  const openEntity = (ip: string) => navigate(`/attack-prediction?ip=${encodeURIComponent(ip)}&source=entity`);

  if (entities.length === 0) {
    return (
      <section id="top-risk-entities" className="sd-card sd-column sd-entities" data-highlight={!!highlighted} aria-label="Top risk entities">
        <h2 className="sd-section-title">Top risk entities</h2>
        <div className="sd-empty">
          <strong>No suspicious entities detected</strong>
          <div className="sd-meta">
            {sessionLabel
              ? 'Hosts appear here only after they take part in a grouped suspicious activity.'
              : 'Start Live Monitoring — entities are scored from observed suspicious activity, not from the topology.'}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section id="top-risk-entities" className="sd-card sd-column sd-entities" data-highlight={!!highlighted} aria-label="Top risk entities">
      {/* Header */}
      <div className="sd-card-head">
        <h2 className="sd-section-title">Top risk entities</h2>
        <input
          type="text"
          className="sd-search"
          placeholder="Search IP or Role..."
          aria-label="Search entities by IP or role"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
      </div>

      {/* Filter Tabs */}
      <div className="sd-tabs">
        {(['ALL', 'HIGH', 'MEDIUM', 'LOW'] as const).map(tab => {
          const count = tab === 'ALL' ? counts.total : tab === 'HIGH' ? counts.high : tab === 'MEDIUM' ? counts.medium : counts.low;
          return (
            <button type="button" key={tab} aria-pressed={activeFilter === tab} onClick={() => setFilter(tab)}>
              {tab === 'ALL' ? 'All' : tab.charAt(0) + tab.slice(1).toLowerCase()}
              <span className="sd-num">{count}</span>
            </button>
          );
        })}
      </div>

      {/* Table */}
      <div className="sd-table-wrap">
        <table className="sd-table">
          <thead>
            <tr>
              <th>Entity (IP)</th>
              <th>Risk</th>
              <th>Status</th>
              <th>Evidence</th>
            </tr>
          </thead>
          <tbody>
            {shownNodes.length > 0 ? shownNodes.map(node => (
              <tr
                key={node.id}
                tabIndex={0}
                onClick={() => openEntity(node.ip)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openEntity(node.ip); } }}
              >
                <td>
                  <span className="sd-cell-inline">
                    {getTypeIcon(node.type)}
                    <span className="sd-strong">{node.ip}</span>
                  </span>
                </td>
                <td className="sd-nowrap">
                  <span className="sd-badge">
                    <span className="sd-dot" style={{ '--dot': LEVEL_DOT[node.riskLevel] } as React.CSSProperties} />
                    {node.riskLevel}
                  </span>
                  <span className="sd-meta sd-num" style={{ marginLeft: 6 }}>{node.riskScore}</span>
                </td>
                <td>{node.status}</td>
                <td className="sd-meta" title={node.reasons.join('\n')}>
                  {node.topActivity}
                  {node.threatCount > 1 && <span> +{node.threatCount - 1}</span>}
                </td>
              </tr>
            )) : (
              <tr>
                <td colSpan={4} className="sd-meta" style={{ textAlign: 'center', padding: '20px 10px' }}>
                  No suspicious entities {activeFilter !== 'ALL' ? `with ${activeFilter.toLowerCase()} risk` : ''} {searchTerm ? `matching "${searchTerm}"` : ''}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {filteredNodes.length > COLLAPSED_ROWS && (
        <button type="button" className="sd-link" style={{ alignSelf: 'flex-start' }} aria-expanded={showAll} onClick={() => setShowAll(v => !v)}>
          {showAll ? 'Show fewer' : `Show ${filteredNodes.length - COLLAPSED_ROWS} more`}
        </button>
      )}
    </section>
  );
}
