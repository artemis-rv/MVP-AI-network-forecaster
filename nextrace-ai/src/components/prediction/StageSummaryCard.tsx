// NEXTRACE AI — Compact stage summary: current → next stage, time to the next host,
// and the hosts that matter (suspicious · victim · next · then, after next), each with its graph symbol.
// Clicking an IP opens it in the entity box.

import { ArrowRight, Clock, Target } from 'lucide-react';
import type { ForecastResult } from '@/types/forecast';
import { forecastTone, toneColor, toneMix, toneTint, type Tone } from '@/lib/riskTone';
import { stageIcon } from './stageIcon';
import { AFTER_NEXT_STYLE, roleStyle, type AttackRoles, type HostRole, type RoleStyle } from './attackRoles';
import { EntitySymbolIcon } from '@/components/ui/EntitySymbol';
import { HoverFacts, HoverInfo } from '@/components/ui/motion/HoverInfo';

export function StageSummaryCard({ forecast, isLive, roles, selectedIp, onSelectIp, nextIp, nextNotice, hoverIp, onHoverIp }: {
  forecast: ForecastResult | null;
  isLive: boolean;
  roles: AttackRoles;
  selectedIp: string | null;
  onSelectIp: (ip: string) => void;
  /** Predicted next host, or null when there is no live attack forecast. */
  nextIp: string | null;
  /** Why there is no predicted host. */
  nextNotice: string | null;
  /** Host hovered here or in the graph. */
  hoverIp: string | null;
  onHoverIp: (ip: string | null) => void;
}) {
  const current = forecast?.current_stage ?? (isLive ? 'Normal Activity' : 'No Active Session');
  const isBenign = forecast?.is_benign ?? true;
  const next = !isBenign && isLive && forecast?.predicted_next_stage ? forecast.predicted_next_stage : 'N/A';
  const tone = forecastTone(forecast, isLive);
  const evidence = forecast?.supporting_features.slice(0, 3) ?? [];
  const currentCard = evidence.length > 0
    ? <HoverFacts title={current} hint={evidence.join(' · ')} />
    : undefined;
  const nextCard = forecast && next !== 'N/A'
    ? <HoverFacts title={next} hint="Rule-based forecast, not observed traffic." rows={[
        ['Confidence', `${Math.round(forecast.confidence * 100)}%`],
        ['Time window', forecast.time_window || 'N/A'],
        ...(forecast.target ? [['Target', forecast.target] as [string, string]] : []),
      ]} />
    : undefined;
  const confidence = forecast ? `${Math.round(forecast.confidence * 100)}%` : null;
  const ipCard = (ip: string, role: CardRole) => (
    <HoverFacts title={ip} hint="Click to show it in the entity box." rows={[
      ['Role', styleFor(role).label],
      ...(role === 'next' && confidence ? [['Forecast confidence', confidence] as [string, string]] : []),
      ...(role === 'afterNext' ? [['Basis', 'Observed connections'] as [string, string]] : []),
    ]} />
  );

  return (
    <div style={cardStyle}>
      <h3 style={titleStyle}>Stage</h3>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'stretch', gap: 6 }}>
        <StageBox label={forecast && !isLive && current !== 'No Active Session' ? 'Last' : 'Current'} stage={current} tone={tone} card={currentCard} />
        <div style={{ display: 'flex', alignItems: 'center', color: 'var(--text-muted)' }}><ArrowRight size={13} /></div>
        <StageBox label="Next" stage={next} tone={next === 'N/A' ? 'neutral' : tone} muted={next === 'N/A'} predicted card={nextCard} />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
        <InfoRow icon={<Clock size={11} />} label="Time to next host" value={!isBenign && isLive ? forecast?.time_window ?? 'N/A' : 'N/A'} />
        <InfoRow icon={<Target size={11} />} label="Likely next target"
          value={nextIp
            ? <IpButton ip={nextIp} role="next" card={ipCard(nextIp, 'next')} selected={selectedIp === nextIp} hovered={hoverIp === nextIp} onClick={onSelectIp} onHover={onHoverIp} />
            : <span style={{ fontWeight: 500, color: 'var(--text-muted)' }}>{nextNotice}</span>} />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border-subtle)' }}>
        {(['suspicious', 'victim', 'next', 'afterNext'] as const).map(role => {
          // The host after next is shown only together with a predicted next host.
          const ip = role === 'next' ? nextIp : role === 'afterNext' ? (nextIp ? afterNextOf(roles, nextIp) : null) : roles[role];
          if (role === 'afterNext' && !ip) return null;
          return (
          <div key={role} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
            <EntitySymbolIcon kind={role} size={14} />
            <span style={{ color: 'var(--text-muted)' }}>{styleFor(role).label}</span>
            <span style={{ marginLeft: 'auto' }}>
              {ip
                ? <IpButton ip={ip} role={role} card={ipCard(ip, role)} selected={selectedIp === ip} hovered={hoverIp === ip} onClick={onSelectIp} onHover={onHoverIp} />
                : <span style={{ color: 'var(--text-muted)' }}>—</span>}
            </span>
          </div>
          );
        })}
      </div>
    </div>
  );
}

// The predicted stage is dashed, like on the dashboard, so it is not told apart by colour alone.
function StageBox({ label, stage, tone, muted, predicted, card }: { label: string; stage: string; tone: Tone; muted?: boolean; predicted?: boolean; card?: React.ReactNode }) {
  const box = (
    <div tabIndex={card ? 0 : undefined} style={{
      padding: '6px 8px', borderRadius: 8, minWidth: 0,
      background: muted ? 'var(--bg-workspace)' : toneTint(tone),
      border: `1px ${predicted && !muted ? 'dashed' : 'solid'} ${muted ? 'var(--border-subtle)' : toneMix(tone, 60)}`,
    }}>
      <div style={{ fontSize: 9, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>{label}</div>
      <div title={card ? undefined : stage} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 800, color: muted ? 'var(--text-secondary)' : toneColor(tone), lineHeight: 1.25 }}>
        <span style={{ display: 'inline-flex', flexShrink: 0 }}>{stageIcon(stage, 11)}</span>
        <span style={{ minWidth: 0 }}>{stage}</span>
      </div>
    </div>
  );
  return card ? <HoverInfo content={card}>{box}</HoverInfo> : box;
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

type CardRole = HostRole | 'afterNext';
const styleFor = (role: CardRole): RoleStyle => (role === 'afterNext' ? AFTER_NEXT_STYLE : roleStyle(role));

/** The host after next, unless it repeats another role. */
function afterNextOf(roles: AttackRoles, nextIp: string): string | null {
  const ip = roles.afterNext ?? null;
  return ip && ip !== nextIp && ip !== roles.victim && ip !== roles.suspicious ? ip : null;
}

function IpButton({ ip, role, card, selected, hovered, onClick, onHover }: {
  ip: string; role: CardRole; card: React.ReactNode; selected: boolean; hovered: boolean;
  onClick: (ip: string) => void; onHover: (ip: string | null) => void;
}) {
  const s = styleFor(role);
  // The prediction after next is weaker: dashed border, like the predicted stage box.
  const faint = role === 'afterNext';
  return (
    <HoverInfo content={card}>
    <button type="button" onClick={() => onClick(ip)} aria-label={`Show ${ip} in the entity box`}
      onMouseEnter={() => onHover(ip)} onMouseLeave={() => onHover(null)} onFocus={() => onHover(ip)} onBlur={() => onHover(null)}
      style={{
        fontSize: 11, fontWeight: 700, fontFamily: 'var(--font-mono)', padding: '2px 8px', borderRadius: 999, cursor: 'pointer',
        color: s.text, background: s.bg, border: `1px ${faint ? 'dashed' : 'solid'} ${selected || hovered ? s.color : `color-mix(in srgb, ${s.color} ${faint ? 55 : 40}%, transparent)`}`,
        boxShadow: selected || hovered ? `0 0 0 2px ${s.shadow}` : 'none',
      }}>
      {ip}
    </button>
    </HoverInfo>
  );
}

const cardStyle: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-default)',
  boxShadow: 'var(--shadow-sm)', padding: 14,
};
const titleStyle: React.CSSProperties = { fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 10px' };
