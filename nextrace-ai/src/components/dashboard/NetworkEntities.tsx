import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldAlert, Shield, Server, Activity } from 'lucide-react';
import type { DashboardEntity } from '@/utils/entityRisk';
import { scoreTone, toneColor } from '@/lib/riskTone';
import { HoverFacts, HoverInfo } from '@/components/ui/motion/HoverInfo';
import { Pager } from '@/components/ui/motion/Pager';
import { usePaged } from '@/components/ui/motion/usePaged';
import { Tabs } from '@/components/ui/Tabs';

const PAGE_SIZE = 5;
const FILTERS = ['ALL', 'HIGH', 'MEDIUM', 'LOW'] as const;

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
  });
  const paged = usePaged(filteredNodes, PAGE_SIZE);
  // Back to page 1 when the filter or search changes, or when the KPI card jumps to this table
  const [seen, setSeen] = useState({ activeFilter, searchTerm, highlighted });
  if (seen.activeFilter !== activeFilter || seen.searchTerm !== searchTerm || seen.highlighted !== highlighted) {
    setSeen({ activeFilter, searchTerm, highlighted });
    if (seen.activeFilter !== activeFilter || seen.searchTerm !== searchTerm || highlighted) paged.setPage(1);
  }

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

      {/* Filter tabs over the paged table */}
      <Tabs
        tabs={FILTERS.map(tab => ({
          id: tab,
          label: tab === 'ALL' ? 'All' : tab.charAt(0) + tab.slice(1).toLowerCase(),
          count: tab === 'ALL' ? counts.total : tab === 'HIGH' ? counts.high : tab === 'MEDIUM' ? counts.medium : counts.low,
        }))}
        active={activeFilter}
        onChange={setFilter}
      >
        <div className="sd-entity-panel">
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
                {paged.pageItems.length > 0 ? paged.pageItems.map(node => (
                  <HoverInfo key={node.id} content={
                    <HoverFacts
                      title={node.ip}
                      rows={[
                        ['Role', node.label],
                        ['Risk', `${node.riskLevel} · ${node.riskScore}`],
                        ['Status', node.status],
                        ['Activities', node.threatCount],
                      ]}
                      hint={node.reasons.map((reason, i) => <div key={i}>{reason}</div>)}
                    />
                  }>
                    <tr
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
                          <span className="sd-dot" style={{ '--dot': toneColor(scoreTone(node.riskScore)) } as React.CSSProperties} />
                          {node.riskLevel}
                        </span>
                        <span className="sd-meta sd-num" style={{ marginLeft: 6, color: toneColor(scoreTone(node.riskScore)), fontWeight: 600 }}>{node.riskScore}</span>
                      </td>
                      <td>{node.status}</td>
                      <td className="sd-meta">
                        {node.topActivity}
                        {node.threatCount > 1 && <span> +{node.threatCount - 1}</span>}
                      </td>
                    </tr>
                  </HoverInfo>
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

          {paged.pageCount > 1 && (
            <div className="nx-pager-row">
              <span className="nx-pager-row__count">{paged.first}–{paged.last} of {paged.total}</span>
              <Pager page={paged.page} pageCount={paged.pageCount} onChange={paged.setPage} label="Top risk entities pages" />
            </div>
          )}
        </div>
      </Tabs>
    </section>
  );
}
