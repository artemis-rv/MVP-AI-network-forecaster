// NEXTRACE AI — Compact tab strip (replaces long single-column scrolling on analysis pages),
// on the Animate UI (Radix) tabs primitives: the indicator slides and arrow keys move between tabs.

import { Content, List, Root, Trigger } from '@animate-ui/react/primitives/radix-ui/tabs';
import { AutoHeight } from '@animate-ui/react/primitives/effects/auto-height';
import './motion/motion.css';

export interface TabDef<T extends string> {
  id: T;
  label: string;
  count?: number;
}

export function Tabs<T extends string>({ tabs, active, onChange, tourId, aside, children }: {
  tabs: TabDef<T>[];
  active: T;
  onChange: (id: T) => void;
  tourId?: string;
  /** Shown at the right end of the tab row. */
  aside?: React.ReactNode;
  /** Panel of the active tab. */
  children?: React.ReactNode;
}) {
  return (
    <Root value={active} onValueChange={id => onChange(id as T)}>
      <div data-tour={tourId} style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 8 }}>
        <List className="nx-tabs" style={{ flex: 1, minWidth: 0 }}>
          {tabs.map(t => (
            <Trigger key={t.id} value={t.id} className="nx-tab">
              {t.label}
              {t.count !== undefined && <span className="nx-tab__count">{t.count}</span>}
            </Trigger>
          ))}
        </List>
        {aside}
      </div>
      {children !== undefined && (
        <AutoHeight>
          <Content key={active} value={active} tabIndex={-1}>{children}</Content>
        </AutoHeight>
      )}
    </Root>
  );
}
