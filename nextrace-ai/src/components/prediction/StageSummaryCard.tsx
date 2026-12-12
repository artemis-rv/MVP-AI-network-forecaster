// NEXTRACE AI — Compact stage summary: current → next stage, time to the next host,
// and the three hosts that matter (suspicious · victim · next). Clicking an IP opens it in the entity box.

import { ArrowRight, Clock, Target } from 'lucide-react';
import type { ForecastResult } from '@/types/forecast';
import { STAGE_COLORS } from '@/types/forecast';
import { stageIcon } from './stageIcon';
import { ROLE_STYLE, type AttackRoles, type HostRole } from './attackRoles';

export function StageSummaryCard({ forecast, isLive, roles, selectedIp, onSelectIp }: {
  forecast: ForecastResult | null;
  isLive: boolean;
  roles: AttackRoles;
  selectedIp: string | null;
  onSelectIp: (ip: string) => void;
}) {
  const current = forecast?.current_stage ?? (isLive ? 'Normal Activity' : 'No Active Session');
  const isBenign = forecast?.is_benign ?? true;
  const next = !isBenign && forecast?.predicted_next_stage ? forecast.predicted_next_stage : 'N/A';

  return (
    <div style={cardStyle}>
      <h3 style={titleStyle}>Stage</h3>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'stretch', gap: 6 }}>
        <StageBox label="Current" stage={current} />
        <div style={{ display: 'flex', alignItems: 'center', color: 'var(--text-muted)' }}><ArrowRight size={13} /></div>
        <StageBox label="Next" stage={next} muted={next === 'N/A'} />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
        <InfoRow icon={<Clock size={11} />} label="Time to next host" value={!isBenign ? forecast?.time_window ?? 'N/A' : 'N/A'} />
        <InfoRow icon={<Target size={11} />} label="Likely next target"
          value={roles.next ? <IpButton ip={roles.next} role="next" selected={selectedIp === roles.next} onClick={onSelectIp} /> : 'N/A'} />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border-subtle)' }}>
        {(['suspicious', 'victim', 'next'] as HostRole[]).map(role => (
          <div key={role} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: ROLE_STYLE[role].color, flexShrink: 0 }} />
            <span style={{ color: 'var(--text-muted)' }}>{ROLE_STYLE[role].label}</span>
            <span style={{ marginLeft: 'auto' }}>
              {roles[role]
                ? <IpButton ip={roles[role]!} role={role} selected={selectedIp === roles[role]} onClick={onSelectIp} />
                : <span style={{ color: 'var(--text-muted)' }}>—</span>}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function StageBox({ label, stage, muted }: { label: string; stage: string; muted?: boolean }) {
  const c = STAGE_COLORS[stage] ?? STAGE_COLORS['No Active Session'];
  return (
    <div style={{
      padding: '6px 8px', borderRadius: 8, minWidth: 0,
      background: muted ? 'var(--bg-workspace)' : c.bg, border: `1px solid ${muted ? 'var(--border-subtle)' : c.border}`,
    }}>
      <div style={{ fontSize: 9, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>{label}</div>
      <div title={stage} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 800, color: muted ? 'var(--text-secondary)' : c.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        <span style={{ display: 'inline-flex', flexShrink: 0 }}>{stageIcon(stage, 11)}</span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{stage}</span>
      </div>
    </div>
  );
}

function InfoRow({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
      <span style={{ color: 'var(--text-muted)', display: 'inline-flex' }}>{icon}</span>
      <span style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span style={{ marginLeft: 'auto', fontWeight: 700, color: 'var(--text-primary)', textAlign: 'right' }}>{value}</span>
    </div>
  );
}

function IpButton({ ip, role, selected, onClick }: { ip: string; role: HostRole; selected: boolean; onClick: (ip: string) => void }) {
  const s = ROLE_STYLE[role];
  return (
    <button type="button" onClick={() => onClick(ip)} title={`Show ${ip} in the entity box`}
      style={{
        fontSize: 11, fontWeight: 700, fontFamily: 'var(--font-mono)', padding: '2px 8px', borderRadius: 999, cursor: 'pointer',
        color: s.color, background: s.bg, border: `1px solid ${selected ? s.color : `${s.color}55`}`,
        boxShadow: selected ? `0 0 0 2px ${s.shadow}` : 'none',
      }}>
      {ip}
    </button>
  );
}

const cardStyle: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-default)',
  boxShadow: 'var(--shadow-sm)', padding: 14,
};
const titleStyle: React.CSSProperties = { fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 10px' };
