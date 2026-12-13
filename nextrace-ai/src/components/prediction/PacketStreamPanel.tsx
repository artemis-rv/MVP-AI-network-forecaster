// NEXTRACE AI — Raw packet stream for the Attack Prediction page, Wireshark-style: all traffic, newest first.
// The selected host's packets are highlighted (blue); an activity chosen in the entity box highlights the
// packets that make up that activity (red). "Only this host" works like a display filter.

import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimateIcon } from '@animate-ui/react/icons';
import { Cancel01 } from '@/components/animate-ui/icons/hugeicons/cancel-01';
import { Pager } from '@/components/ui/motion/Pager';
import { usePaged } from '@/components/ui/motion/usePaged';
import type { PacketEvent } from '@/types/live';
import type { GroupedActivity } from '@/lib/activityGrouping';
import { activityPortLabel, packetMatchesActivity } from './attackRoles';
import { severityTone, toneColor, toneMix } from '@/lib/riskTone';

const PAGE_SIZE = 25;

type Row = PacketEvent & { id?: string; matched: boolean; host: boolean; fromSamples?: boolean };

export function PacketStreamPanel({ events, entityIp, activity, allActivities, onClearActivity }: {
  events: (PacketEvent & { id?: string })[];   // newest first
  entityIp: string | null;
  activity: GroupedActivity | null;
  allActivities: GroupedActivity[];
  onClearActivity: () => void;
}) {
  const [matchedOnly, setMatchedOnly] = useState(false);
  const [hostOnly, setHostOnly] = useState(false);
  const firstMatchRef = useRef<HTMLTableRowElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const rows = useMemo<Row[]>(() => {
    const tagged: Row[] = events.map(e => ({
      ...e,
      host: !!entityIp && (e.src_ip === entityIp || e.dst_ip === entityIp),
      matched: !!activity && packetMatchesActivity(e, activity, allActivities),
    }));
    // Packets older than the live buffer: fall back to the samples captured when the activity was grouped.
    if (activity && !tagged.some(r => r.matched)) {
      const samples: Row[] = [...activity.samples].sort((a, b) => b.ts - a.ts).map((s, i) => ({
        id: `sample-${i}`, timestamp: new Date(s.ts).toISOString(), protocol: s.protocol, src_ip: s.src, dst_ip: s.dst,
        src_port: s.srcPort ?? 0, dst_port: s.dstPort, packet_size: s.bytes ?? 0, direction: '', classification: 'suspicious',
        payload_info: s.info, matched: true, host: true, fromSamples: true,
      }));
      return [...samples, ...tagged];
    }
    return tagged;
  }, [events, entityIp, activity, allActivities]);

  const matchCount = rows.filter(r => r.matched).length;
  const hostCount = rows.filter(r => r.host).length;
  const fromSamples = rows.some(r => r.fromSamples);
  const visible = activity && matchedOnly ? rows.filter(r => r.matched)
    : entityIp && hostOnly ? rows.filter(r => r.host)
    : rows;
  const isHit = (r: Row) => (activity ? r.matched : r.host);

  const paged = usePaged(visible, PAGE_SIZE);
  const { setPage } = paged;

  // A new highlight (activity or host) opens the page holding its first packet.
  const jumpKey = `${activity?.id ?? ''}|${entityIp ?? ''}`;
  const [jumpedKey, setJumpedKey] = useState<string | null>(null);
  if (jumpKey !== jumpedKey) {
    setJumpedKey(jumpKey);
    const first = visible.findIndex(isHit);
    setPage(first < 0 ? 1 : Math.floor(first / PAGE_SIZE) + 1);
  }

  // Then bring that packet into view — scrolling only the table, not the page (the page itself is
  // scrolled to this panel by the caller).
  useEffect(() => {
    const box = scrollRef.current, row = firstMatchRef.current;
    if (!box || !row) return;
    const header = box.querySelector('thead')?.getBoundingClientRect().height ?? 0;
    box.scrollTo({ top: Math.max(0, row.offsetTop - header), behavior: 'smooth' });
  }, [jumpedKey]);

  let firstMatchAssigned = false;
  // Highlighted packets take the severity of the chosen activity.
  const tone = severityTone(activity?.severity);

  return (
    <div>
      {entityIp && !activity && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '8px 14px', background: 'rgba(99,102,241,0.06)', borderBottom: '1px solid rgba(99,102,241,0.25)', fontSize: 11 }}>
          <span style={{ width: 8, height: 8, borderRadius: 2, background: 'var(--primary)' }} />
          <span style={{ color: 'var(--text-secondary)' }}>
            Highlighting <strong style={{ color: 'var(--primary)', fontFamily: 'var(--font-mono)' }}>{entityIp}</strong>
            {' '}· {hostCount} of {rows.length} packet{rows.length === 1 ? '' : 's'}
          </span>
          <label style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--text-secondary)', cursor: 'pointer' }}>
            <input type="checkbox" checked={hostOnly} onChange={e => { setHostOnly(e.target.checked); setPage(1); }} /> Only this host
          </label>
        </div>
      )}
      {activity && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '8px 14px', background: toneMix(tone, 6), borderBottom: `1px solid ${toneMix(tone, 25)}`, fontSize: 11 }}>
          <span style={{ width: 8, height: 8, borderRadius: 2, background: toneColor(tone) }} />
          <span style={{ color: 'var(--text-secondary)' }}>
            Highlighting <strong style={{ color: toneColor(tone) }}>{activity.label} : {activityPortLabel(activity)}</strong> ({activity.severity})
            {' '}· {matchCount} packet{matchCount === 1 ? '' : 's'}
            {fromSamples && <span style={{ color: 'var(--text-muted)' }}> (captured samples — older than the live buffer)</span>}
          </span>
          <label style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--text-secondary)', cursor: 'pointer' }}>
            <input type="checkbox" checked={matchedOnly} onChange={e => { setMatchedOnly(e.target.checked); setPage(1); }} /> Highlighted only
          </label>
          <AnimateIcon animateOnHover asChild>
            <button type="button" onClick={onClearActivity} title="Clear highlight" aria-label="Clear highlight"
              style={{ display: 'flex', padding: 3, borderRadius: 4, border: '1px solid var(--border-subtle)', background: 'var(--bg-card)', color: 'var(--text-muted)', cursor: 'pointer' }}>
              <Cancel01 size={11} aria-hidden="true" />
            </button>
          </AnimateIcon>
        </div>
      )}

      <div ref={scrollRef} style={{ overflowX: 'auto', maxHeight: 340, overflowY: 'auto', position: 'relative' }}>
        {visible.length === 0 ? (
          <div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>
            {entityIp && hostOnly ? `No packets for ${entityIp} in the buffer.` : 'No packets yet — start Live Monitoring to capture traffic.'}
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead style={{ position: 'sticky', top: 0, zIndex: 1 }}>
              <tr style={{ background: 'var(--bg-workspace)' }}>
                {['Time', 'Proto', 'Source', 'Destination', 'Size', 'Info'].map(c => (
                  <th key={c} style={{ padding: '7px 12px', textAlign: 'left', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', fontSize: 10, whiteSpace: 'nowrap', borderBottom: '1px solid var(--border-default)' }}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {paged.pageItems.map((r, i) => {
                const hit = isHit(r);
                const isFirst = hit && !firstMatchAssigned;
                if (isFirst) firstMatchAssigned = true;
                const susp = r.classification === 'suspicious';
                return (
                  <tr key={r.id ?? i} ref={isFirst ? firstMatchRef : undefined}
                    style={{
                      borderBottom: '1px solid var(--border-subtle)',
                      background: r.matched ? toneMix(tone, 6) : r.host ? 'rgba(99,102,241,0.10)' : 'transparent',
                      boxShadow: r.matched ? `inset 3px 0 0 ${toneColor(tone)}` : r.host ? 'inset 3px 0 0 var(--primary)' : 'none',
                      opacity: (activity || entityIp) && !hit ? 0.5 : 1,
                    }}>
                    <td style={{ ...td, color: 'var(--text-muted)' }}>{new Date(r.timestamp).toLocaleTimeString('en-US', { hour12: false })}</td>
                    <td style={{ ...td, fontWeight: 700 }}>{r.protocol}</td>
                    <td style={{ ...td, color: r.matched ? toneColor(tone) : r.src_ip === entityIp ? 'var(--primary)' : 'var(--text-secondary)', fontWeight: r.src_ip === entityIp ? 700 : 400 }}>{r.src_ip}<span style={port}>:{r.src_port}</span></td>
                    <td style={{ ...td, color: r.matched ? toneColor(tone) : r.dst_ip === entityIp ? 'var(--primary)' : 'var(--text-secondary)', fontWeight: r.dst_ip === entityIp ? 700 : 400 }}>{r.dst_ip}<span style={port}>:{r.dst_port}</span></td>
                    <td style={{ ...td, color: 'var(--text-muted)' }}>{r.packet_size}B</td>
                    <td title={r.payload_info} style={{ ...td, maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', color: r.matched ? toneColor(tone) : susp ? toneColor('medium') : 'var(--text-secondary)' }}>{r.payload_info || '-'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {paged.pageCount > 1 && (
        <div className="nx-pager-row">
          <span className="nx-pager-row__count">{paged.first}–{paged.last} of {paged.total.toLocaleString()} packets, newest first</span>
          <Pager page={paged.page} pageCount={paged.pageCount} label="Packet stream pages"
            onChange={n => { setPage(n); scrollRef.current?.scrollTo({ top: 0 }); }} />
        </div>
      )}
    </div>
  );
}

const td: React.CSSProperties = { padding: '5px 12px', fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' };
const port: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 10 };
