// NEXTRACE AI — Relationships: a linear attack path by default (one short Magic UI beam pass for
// direction, then static). The host table and the full graph appear only on expand.

import { useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { AnimatedBeam } from '@/components/kit/magicui/animated-beam';
import { HistoricalNetworkGraph } from '@/components/historical/HistoricalNetworkGraph';
import { scoreTone, toneColor } from '@/lib/riskTone';
import type { GroupedActivity } from '@/lib/activityGrouping';
import { assetRole } from '@/lib/socPlaybook';
import type { EntityRelationship } from '@/types/historical';
import type { DashboardEntity } from '@/utils/entityRisk';
import { attackPaths, type PathHop } from './attackPath';
import { Severity, Tech } from './bits';
import { Disclosure } from './Disclosure';
import { HOSTS_ID } from './ids';
import { plural } from './format';

const PATH_LIMIT = 3;

function Host({ ip, others, onSelect }: { ip: string; others?: string[]; onSelect: (ip: string) => void }) {
  return (
    <button type="button" className="hpa-host" onClick={() => onSelect(ip)} title={others?.length ? `Also targeted: ${others.join(', ')}` : undefined}>
      <span className="hpa-mono hpa-host-ip">{ip}</span>
      <span className="hpa-2">{assetRole(ip)}{others?.length ? `, +${others.length} more targeted` : ''}</span>
    </button>
  );
}

function Link({ hop, onInspect }: { hop: PathHop; onInspect: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const start = useRef<HTMLSpanElement>(null);
  const end = useRef<HTMLSpanElement>(null);
  const [inView, setInView] = useState(false);
  const worst = hop.activities[0];

  // Mount the beam when the path is first seen, so its single pass is not spent off screen.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setInView(true); observer.disconnect(); }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="hpa-link-col">
      <div className="hpa-wire" ref={box}>
        <span ref={start} className="hpa-wire-end" />
        <span ref={end} className="hpa-wire-end hpa-wire-head" />
        {inView && (
          <AnimatedBeam containerRef={box} fromRef={start} toRef={end} pathColor="var(--hp-text-2)" pathWidth={2} pathOpacity={0.6}
            gradientStartColor="var(--hp-accent)" gradientStopColor="var(--hp-accent)" />
        )}
      </div>
      <button type="button" className="hpa-link" onClick={() => onInspect(worst.id)} title={hop.activities.map(a => a.label).join(', ')}>
        {worst.label}{hop.activities.length > 1 ? ` +${hop.activities.length - 1}` : ''}
      </button>
      <Severity level={worst.severity} />
    </div>
  );
}

function EntityTable({ entities, selectedIp, onSelect }: { entities: DashboardEntity[]; selectedIp: string | null; onSelect: (ip: string) => void }) {
  const [search, setSearch] = useState('');
  if (entities.length === 0) return <p className="hpa-2">No suspicious entities detected.</p>;
  const filtered = search ? entities.filter(e => e.ip.toLowerCase().includes(search.toLowerCase())) : entities;

  return (
    <>
      <input type="search" className="hpa-input" placeholder="Search by IP address" aria-label="Search hosts by IP address"
        value={search} onChange={e => setSearch(e.target.value)} />
      <div className="hpa-tablewrap">
        <table className="hpa-table">
          <thead>
            <tr>{['Host', 'Risk', 'Status', 'Activities'].map(c => <th key={c} scope="col">{c}</th>)}</tr>
          </thead>
          <tbody>
            {filtered.map(e => (
              <tr key={e.ip} aria-selected={selectedIp === e.ip} onClick={() => onSelect(e.ip)}>
                <td><button type="button" className="hpa-link hpa-mono">{e.ip}</button></td>
                <td className="hpa-nowrap">{e.riskLevel} <span className="hpa-mono" style={{ color: toneColor(scoreTone(e.riskScore)), fontWeight: 700 }}>{e.riskScore}</span></td>
                <td>{e.status}</td>
                <td className="hpa-2"><Tech text={e.reasons.join('; ')} /></td>
              </tr>
            ))}
            {filtered.length === 0 && <tr><td colSpan={4} className="hpa-2">No IP matches your search.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function RelationshipsSection({
  activities, entities, relationships, selectedIp, hostsOpen, onHostsOpenChange, onPickHost, onShowHost, onInspect,
}: {
  activities: GroupedActivity[];
  entities: DashboardEntity[];
  /** Flagged (suspicious) flows only, as the full graph has always shown. */
  relationships: EntityRelationship[];
  selectedIp: string | null;
  hostsOpen: boolean;
  onHostsOpenChange: (open: boolean) => void;
  /** A host row was chosen in the table: select it and open its activity. */
  onPickHost: (ip: string) => void;
  /** A host on the path was chosen: show it in the table. */
  onShowHost: (ip: string) => void;
  onInspect: (id: string) => void;
}) {
  const paths = useMemo(() => attackPaths(activities), [activities]);
  const [graphOpen, setGraphOpen] = useState(false);
  const [morePaths, setMorePaths] = useState(false);
  const more = paths.length - PATH_LIMIT;

  const row = (path: PathHop[]) => (
    <div key={path[0].from} className="hpa-path">
      <Host ip={path[0].from} onSelect={onShowHost} />
      {path.map(hop => (
        <div key={hop.from} className="hpa-hop">
          <Link hop={hop} onInspect={onInspect} />
          <Host ip={hop.to} others={hop.others} onSelect={onShowHost} />
        </div>
      ))}
    </div>
  );

  return (
    <section className="hpa-card hpa-section" data-tour="hist-relationships">
      <h2 className="hpa-title">Relationships</h2>
      {paths.length === 0 ? <p className="hpa-2">No flagged path between hosts in this capture.</p> : (
        <div>
          {paths.slice(0, PATH_LIMIT).map(row)}
          {more > 0 && (
            <Disclosure open={morePaths} onOpenChange={setMorePaths} label={morePaths ? 'Show fewer paths' : `Show ${plural(more, 'more path')}`}>
              <div>{paths.slice(PATH_LIMIT).map(row)}</div>
            </Disclosure>
          )}
          <p className="hpa-2 hpa-footnote">
            Arrows point from the host that initiated the flagged traffic. Each source gets one arrow; its other
            targets are counted under the host it points to.
          </p>
        </div>
      )}

      <Disclosure id={HOSTS_ID} open={hostsOpen} onOpenChange={onHostsOpenChange} label={`Hosts and their activities (${entities.length})`}>
        <EntityTable entities={entities} selectedIp={selectedIp} onSelect={onPickHost} />
      </Disclosure>
      <Disclosure open={graphOpen} onOpenChange={setGraphOpen} label={`Full relationship graph (${plural(relationships.length, 'flagged flow')})`}>
        <div className="hpa-graph">
          <ReactFlowProvider>
            <HistoricalNetworkGraph relationships={relationships} />
          </ReactFlowProvider>
        </div>
      </Disclosure>
    </section>
  );
}
