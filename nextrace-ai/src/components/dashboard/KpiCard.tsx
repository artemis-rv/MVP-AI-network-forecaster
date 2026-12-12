import { ReactNode, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { KpiHoverDetails } from '@/data/mockData';

interface KpiCardProps {
  label: string;
  value: number | string;
  comparison: string;
  icon: ReactNode;
  hoverDetails?: KpiHoverDetails;
  onClick?: () => void;
}

// Dot colour for highlighted tooltip rows; the value text itself stays high-contrast.
const DOT: Record<string, string> = {
  critical: 'var(--sd-critical)',
  warning: 'var(--sd-high)',
  live: 'var(--sd-low)',
  primary: 'var(--sd-accent)',
};

// Longer than any figure or IPv4 address shown in the tooltips
const LONG_VALUE = 16;

export function KpiCard({
  label,
  value,
  comparison,
  icon,
  hoverDetails,
  onClick,
}: KpiCardProps) {
  const [timelineHovered, setTimelineHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);

  const cardRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const textValue = typeof value === 'string' && value.length > 6;
  const isTooltipActive = timelineHovered || focused;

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

  const handleTimelineMouseEnter = (e: React.MouseEvent<HTMLDivElement>) => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    setTimelineHovered(true);
    setMousePos({ x: e.clientX, y: e.clientY });
  };

  const handleTimelineMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    setMousePos({ x: e.clientX, y: e.clientY });
  };

  const handleTimelineMouseLeave = () => {
    timeoutRef.current = setTimeout(() => {
      setTimelineHovered(false);
      setMousePos(null);
    }, 50);
  };

  // Calculate dynamic cursor-following position
  const getTooltipCoords = () => {
    const tooltipWidth = 230;
    const tooltipHeight = 150;
    const margin = 12;

    let x = mousePos ? mousePos.x : 0;
    let y = mousePos ? mousePos.y : 0;

    // Fallback if mousePos not set yet
    if (!mousePos && timelineRef.current) {
      const rect = timelineRef.current.getBoundingClientRect();
      x = rect.left + rect.width / 2;
      y = rect.top;
    } else if (!mousePos && cardRef.current) {
      const rect = cardRef.current.getBoundingClientRect();
      x = rect.right - 40;
      y = rect.top + 20;
    }

    // Horizontal offset: place slightly right of cursor
    let calculatedLeft = x + 14;
    if (calculatedLeft + tooltipWidth > window.innerWidth - margin) {
      calculatedLeft = x - tooltipWidth - 14;
    }

    let calculatedTop = y - tooltipHeight - 12;

    if (calculatedTop < margin) {
      calculatedTop = y + 16;
    }

    // Clamp coordinates strictly within viewport bounds
    const finalLeft = Math.max(margin, Math.min(calculatedLeft, window.innerWidth - tooltipWidth - margin));
    const finalTop = Math.max(margin, Math.min(calculatedTop, window.innerHeight - tooltipHeight - margin));

    return { top: finalTop, left: finalLeft };
  };

  const coords = isTooltipActive ? getTooltipCoords() : null;
  const tooltipId = `kpi-tooltip-${label.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;

  return (
    <div
      ref={cardRef}
      className="sd-card sd-kpi"
      tabIndex={0}
      role="button"
      aria-label={`${label}: ${value}. ${comparison}`}
      aria-expanded={isTooltipActive}
      aria-describedby={effectiveHoverDetails ? tooltipId : undefined}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (onClick) {
            e.preventDefault();
            onClick();
          }
        } else if (e.key === 'Escape') {
          setFocused(false);
          setTimelineHovered(false);
        }
      }}
      onClick={onClick}
    >
      {/* Label / value / caption — the value is never repeated in the caption */}
      <div ref={timelineRef} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}
        onMouseEnter={handleTimelineMouseEnter}
        onMouseMove={handleTimelineMouseMove}
        onMouseLeave={handleTimelineMouseLeave}
      >
        <div className="sd-kpi-label">{icon}{label}</div>
        <div className="sd-kpi-value" data-text={textValue}>{value}</div>
        <div className="sd-kpi-caption">{comparison}</div>
      </div>

      {/* Cursor-following details, rendered in a portal */}
      {isTooltipActive && effectiveHoverDetails && coords && createPortal(
        <div className="soc-tooltip" style={{ top: coords.top, left: coords.left }}>
          <div id={tooltipId} role="tooltip" aria-label={`${effectiveHoverDetails.title} details`} className="sd-tooltip-box">
            {effectiveHoverDetails.items.map((item, idx) => (
              <div key={idx} className="sd-tooltip-row">
                <span>{item.label}</span>
                {/* Figures and addresses stay on one line; only long text such as an alert title wraps */}
                <span className={String(item.value).length > LONG_VALUE ? 'sd-num sd-tooltip-long' : 'sd-num'}>
                  {item.highlight && DOT[item.highlight] && (
                    <span className="sd-dot" style={{ '--dot': DOT[item.highlight] } as React.CSSProperties} />
                  )}
                  {item.value}
                </span>
              </div>
            ))}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
