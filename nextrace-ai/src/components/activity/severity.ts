// Severity palette shared by activity components (kept out of .tsx so fast refresh stays intact).
// Values are CSS variables, so mix them with color-mix() for a lighter shade — never append hex alpha.
import type { AlertSeverity } from '@/types/alert';
import { toneColor, toneTint } from '@/lib/riskTone';

export const SEVERITY_STYLE: Record<AlertSeverity, { color: string; bg: string }> = {
  CRITICAL: { color: toneColor('critical'), bg: toneTint('critical') },
  HIGH:     { color: toneColor('high'),     bg: toneTint('high') },
  MEDIUM:   { color: toneColor('medium'),   bg: toneTint('medium') },
  LOW:      { color: toneColor('low'),      bg: toneTint('low') },
};
