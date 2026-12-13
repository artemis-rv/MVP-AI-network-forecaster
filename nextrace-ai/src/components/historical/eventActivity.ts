// NEXTRACE AI — Which grouped activity owns an indicator, and which of several activities is the worst.
// One rule for the whole page, so the narrative, the timeline, the indicator rows and the stage line agree.

import { classify, fromSuspiciousEvent, SEVERITY_RANK, type GroupedActivity } from '@/lib/activityGrouping';
import type { SuspiciousEvent } from '@/types/historical';

/** Highest severity, then earliest first seen. */
export function mostSevere(activities: GroupedActivity[]): GroupedActivity | null {
  return activities.reduce<GroupedActivity | null>((worst, a) => {
    if (!worst) return a;
    const diff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[worst.severity];
    return diff > 0 || (diff === 0 && a.firstSeen < worst.firstSeen) ? a : worst;
  }, null);
}

/** The activity this indicator was grouped into: same category, source, port, target and time span. */
export function activityForEvent(e: SuspiciousEvent, activities: GroupedActivity[]): GroupedActivity | undefined {
  const category = classify(fromSuspiciousEvent(e));
  const ts = e.timestamp * 1000;
  const candidates = activities.filter(a => a.category === category && a.sources.includes(e.src_ip)
    // The port list is capped, so a port beyond the cap cannot rule an activity out.
    && (!e.port || a.ports.includes(e.port) || a.portCount > a.ports.length)
    && ts >= a.firstSeen && ts <= a.lastSeen);
  return candidates.find(a => a.targets.includes(e.dst_ip))
    ?? candidates.find(a => a.targets.includes('multiple_targets'));
}
