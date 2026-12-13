import { ReactNode, useCallback, useState } from 'react';
import { KpiHoverDetails } from '@/data/mockData';
import { HoverFacts, HoverInfo } from '@/components/ui/motion/HoverInfo';

interface KpiCardProps {
  label: string;
  value: number | string;
  comparison: string;
  icon: ReactNode;
  hoverDetails?: KpiHoverDetails;
  onClick?: () => void;
}

// Dot colour for highlighted hover-card rows; the value text itself stays high-contrast.
// The card is portalled to <body>, so these are the global tokens, not the dashboard's --sd-* ones.
const DOT: Record<string, string> = {
  critical: 'var(--risk-critical)',
  warning: 'var(--risk-high)',
  live: 'var(--risk-ok)',
  primary: 'var(--primary)',
};

export function KpiCard({
  label,
  value,
  comparison,
  icon,
  hoverDetails,
  onClick,
}: KpiCardProps) {
  // Follows the hover card's content being mounted, for aria-expanded
  const [open, setOpen] = useState(false);
  const contentRef = useCallback((node: HTMLDivElement | null) => setOpen(!!node), []);

  const textValue = typeof value === 'string' && value.length > 6;
  const tooltipId = `kpi-tooltip-${label.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;

  // Sync current value with first item of hover details if labels match
  const effectiveHoverDetails = hoverDetails ? {
    ...hoverDetails,
    items: hoverDetails.items.map((item, idx) => {
      if (idx === 0 && (item.label === label || item.label === hoverDetails.title || item.label.startsWith('Total') || item.label.startsWith('High') || item.label.startsWith('Active') || item.label.startsWith('Resolutions'))) {
        return { ...item, value };
      }
      return item;
    }),
  } : undefined;

  const card = (
    <div
      className="sd-card sd-kpi"
      tabIndex={0}
      role="button"
      aria-label={`${label}: ${value}. ${comparison}`}
      aria-expanded={open}
      aria-describedby={effectiveHoverDetails ? tooltipId : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (onClick) {
            e.preventDefault();
            onClick();
          }
        }
      }}
      onClick={onClick}
    >
      {/* Label / value / caption — the value is never repeated in the caption */}
      <div className="sd-kpi-label">{icon}{label}</div>
      <div className="sd-kpi-value" data-text={textValue}>{value}</div>
      <div className="sd-kpi-caption">{comparison}</div>
    </div>
  );

  if (!effectiveHoverDetails) return card;

  return (
    <HoverInfo
      content={
        <div ref={contentRef} id={tooltipId} role="tooltip" aria-label={`${effectiveHoverDetails.title} details`}>
          <HoverFacts
            title={effectiveHoverDetails.title}
            rows={effectiveHoverDetails.items.map(item => [item.label, (
              <>
                {item.highlight && DOT[item.highlight] && (
                  <span className="sd-dot" style={{ '--dot': DOT[item.highlight] } as React.CSSProperties} />
                )}
                {item.value}
              </>
            )])}
          />
        </div>
      }
    >
      {card}
    </HoverInfo>
  );
}
