// NEXTRACE AI — Entity graph performance configuration (bounds and adaptive effects).

export const PERF = {
  /** Above this many entities, groups start collapsed (organisation overview). */
  autoCollapseAbove: 60,
  /** Hard cap on rendered nodes; beyond it, the largest expanded groups are collapsed. */
  maxRenderedNodes: 1500,
  /** Bloom is switched off above this many rendered nodes. */
  bloomMaxNodes: 300,
  /** Directional particles are switched off above this many rendered links. */
  particleMaxLinks: 400,
  /** Simulation budget: stops early instead of running until fully cold. */
  cooldownTicks: 220,
  warmupTicks: 30,
  /** Attribute-only refreshes (traffic counters) are throttled to this interval. */
  attributeRefreshMs: 1500,
  /** Label pass: at most this many node / edge label candidates per pass (bounds label textures too). */
  maxNodeLabels: 140,
  maxEdgeLabels: 40,
  /** Edge labels are only drawn while the rendered graph has at most this many links. */
  edgeLabelMaxLinks: 250,
} as const;
