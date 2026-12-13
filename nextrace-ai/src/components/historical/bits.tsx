// NEXTRACE AI — Small shared pieces of the Historical page.

import type { AlertSeverity } from '@/types/alert';

const WORD: Record<AlertSeverity, string> = { CRITICAL: 'Critical', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low' };

/** Severity as a coloured mark plus a word, so it never relies on colour or on low-contrast coloured text. */
export function Severity({ level }: { level: AlertSeverity }) {
  return (
    <span className="hpa-sev" data-sev={level}>
      <i aria-hidden />
      {WORD[level]}
    </span>
  );
}

const TECHNICAL = /(\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?(?::\d{1,5})?|HACT-\d+)/g;

/** Renders addresses, ports and ids inside a sentence in the mono face. Text stays React text. */
export function Tech({ text }: { text: string }) {
  return (
    <>
      {text.split(TECHNICAL).map((part, i) => (i % 2 ? <span key={i} className="hpa-mono">{part}</span> : part))}
    </>
  );
}
