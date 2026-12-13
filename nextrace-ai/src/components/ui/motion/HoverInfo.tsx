// NEXTRACE AI — Hover (and keyboard focus) card on the Animate UI (Radix) hover-card primitive.
// Content is rendered as React text/elements only: never pass unsanitised HTML.

import {
  Root as HoverCard, HoverCardContent, HoverCardPortal, HoverCardTrigger,
} from '@animate-ui/react/primitives/radix-ui/hover-card';
import './motion.css';

/** `children` must be a single element that forwards its ref and props (a DOM element is fine). */
export function HoverInfo({ children, content, side = 'top', align = 'center', openDelay = 300 }: {
  children: React.ReactNode;
  content: React.ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  openDelay?: number;
}) {
  return (
    <HoverCard openDelay={openDelay} closeDelay={80}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardPortal>
        {/* React events bubble through portals: a click on the card must not also click the row behind it. */}
        <HoverCardContent className="nx-hovercard" side={side} align={align} sideOffset={8} collisionPadding={12} onClick={e => e.stopPropagation()}>
          {content}
        </HoverCardContent>
      </HoverCardPortal>
    </HoverCard>
  );
}

/** Standard hover-card body: a title, label/value rows and an optional hint line. */
export function HoverFacts({ title, rows = [], hint }: {
  title: React.ReactNode;
  rows?: [label: string, value: React.ReactNode][];
  hint?: React.ReactNode;
}) {
  return (
    <>
      <div className="nx-hovercard__title">{title}</div>
      {rows.length > 0 && (
        <dl className="nx-hovercard__rows">
          {rows.map(([label, value]) => (
            <div key={label} style={{ display: 'contents' }}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {hint && <div className="nx-hovercard__hint">{hint}</div>}
    </>
  );
}
