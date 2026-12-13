// NEXTRACE AI — Linear attack path: who initiated flagged traffic towards whom, worst path first.
// Hosts are linked only where an activity recorded that source and target; nothing is inferred.

import { SEVERITY_RANK, type GroupedActivity } from '@/lib/activityGrouping';

export interface PathHop {
  from: string;
  /** Host the path continues through. */
  to: string;
  /** Other targets of the same source. */
  others: string[];
  /** The source's activities that recorded `to` as a target, most severe first. */
  activities: GroupedActivity[];
}

const real = (ips: string[]) => ips.filter(ip => ip && ip !== 'multiple_targets');

export function attackPaths(activities: GroupedActivity[]): PathHop[][] {
  const bySource = new Map<string, GroupedActivity[]>();
  for (const a of [...activities].sort((x, y) => x.firstSeen - y.firstSeen)) {
    if (!real(a.targets).length) continue;
    for (const src of real(a.sources)) bySource.set(src, [...(bySource.get(src) ?? []), a]);
  }

  const paths: PathHop[][] = [];
  const used = new Set<string>();

  const hopFrom = (from: string): PathHop | null => {
    const worstFirst = [...bySource.get(from)!].sort((x, y) => SEVERITY_RANK[y.severity] - SEVERITY_RANK[x.severity]);
    const targets = [...new Set(worstFirst.flatMap(a => real(a.targets)))].filter(t => t !== from);
    // Continue through a target that itself initiated flagged traffic; otherwise the worst-hit target.
    const to = targets.find(t => bySource.has(t) && !used.has(t)) ?? targets[0];
    if (!to) return null;
    return { from, to, others: targets.filter(t => t !== to), activities: worstFirst.filter(a => a.targets.includes(to)) };
  };

  // Start with sources that nothing else targeted, then whatever is left (cycles).
  const targeted = new Set([...bySource.values()].flat().flatMap(a => real(a.targets)));
  const sources = [...bySource.keys()].sort((a, b) => Number(targeted.has(a)) - Number(targeted.has(b)));
  for (const start of sources) {
    let from = start;
    const path: PathHop[] = [];
    while (bySource.has(from) && !used.has(from)) {
      used.add(from);
      const hop = hopFrom(from);
      if (!hop) break;
      path.push(hop);
      from = hop.to;
    }
    if (path.length) paths.push(path);
  }

  // Only the first few rows are shown, so the worst path comes first, then the earliest.
  const worst = (p: PathHop[]) => Math.max(...p.flatMap(h => h.activities.map(a => SEVERITY_RANK[a.severity])));
  const first = (p: PathHop[]) => Math.min(...p.flatMap(h => h.activities.map(a => a.firstSeen)));
  return paths.sort((p, q) => worst(q) - worst(p) || first(p) - first(q));
}
