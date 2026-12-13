// NEXTRACE AI — One collapsible panel, built on the Animate UI (Radix) collapsible primitives.

import { Root as Collapsible, CollapsibleContent, CollapsibleTrigger } from '@animate-ui/react/primitives/radix-ui/collapsible';
import { AnimateIcon } from '@animate-ui/react/icons';
import { ArrowDown01 } from '@/components/animate-ui/icons/hugeicons/arrow-down-01';

export function Disclosure({ open, onOpenChange, label, children, className, id }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className={className ? `hpa-disclosure ${className}` : 'hpa-disclosure'} id={id}>
      <h3 className="hpa-trigger-head">
        <AnimateIcon animateOnHover asChild>
          <CollapsibleTrigger type="button" className="hpa-trigger">
            <ArrowDown01 size={16} aria-hidden="true" className="hpa-chevron" />
            {label}
          </CollapsibleTrigger>
        </AnimateIcon>
      </h3>
      <CollapsibleContent>
        <div className="hpa-disclosed">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
