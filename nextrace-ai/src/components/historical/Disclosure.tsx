// NEXTRACE AI — One collapsible panel, built on the Animate UI (Radix) accordion primitives.

import { ChevronDown } from 'lucide-react';
import {
  Accordion, AccordionContent, AccordionHeader, AccordionItem, AccordionTrigger,
} from '@/components/kit/animate-ui/accordion';

export function Disclosure({ open, onOpenChange, label, children, className, id }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <Accordion type="single" collapsible value={open ? 'panel' : ''} onValueChange={(v: string) => onOpenChange(v === 'panel')}
      className={className ? `hpa-disclosure ${className}` : 'hpa-disclosure'} id={id}>
      <AccordionItem value="panel">
        <AccordionHeader>
          <AccordionTrigger className="hpa-trigger">
            <ChevronDown size={16} aria-hidden className="hpa-chevron" />
            {label}
          </AccordionTrigger>
        </AccordionHeader>
        <AccordionContent>
          <div className="hpa-disclosed">{children}</div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
