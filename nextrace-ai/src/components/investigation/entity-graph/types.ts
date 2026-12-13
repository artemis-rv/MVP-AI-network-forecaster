// NEXTRACE AI — Entity graph model types.
// The adapter maps the live store's LiveNode / LiveEdge contracts into these; the 3D renderer and the
// details panel only read these. Nothing here is written back to application state.

/** Device kind. 'unknown' whenever the data does not say — kinds are never guessed into existence. */
export type EntityKind = 'workstation' | 'server' | 'infrastructure' | 'external' | 'unknown';

/**
 * Device symbol drawn for a host. Derived only from the host's own classification and label (see
 * `deviceTypeOf`); anything the data does not say is 'unknown'.
 */
export type DeviceType = 'server' | 'workstation' | 'router' | 'external' | 'unknown';

/** Threat overlay, separate from kind so type and severity stay visually distinguishable. */
export type ThreatLevel = 'none' | 'suspicious' | 'high';

/**
 * observed  — traffic actually seen in the session (LiveEdge)
 * inferred  — relationship derived from evidence, not seen as traffic (overlay only)
 * predicted — forecast progression (victim → next target, or forecast overlay)
 * mitigated — a block verified at a control point (overlay only)
 */
export type EdgeKind = 'observed' | 'inferred' | 'predicted' | 'mitigated';

export type RiskLevel = 'High' | 'Medium' | 'Low';

/** The live store's own classification, preserved as-is ('unknown' only for malformed records). */
export type SourceClassification = 'internal' | 'suspicious' | 'server' | 'external' | 'unknown';

/** Logical grouping scope. Groups come from IP prefixes — they are not verified physical topology. */
export type ClusterScope = 'internal' | 'external' | 'unknown';

export interface GraphEntity {
  id: string;
  ip: string;
  label: string;
  kind: EntityKind;
  /** Symbol for the 3D view; same evidence as `kind`, never guessed. */
  deviceType: DeviceType;
  classification: SourceClassification;
  threat: ThreatLevel;
  risk: RiskLevel | null;
  /** Attack-forecast role, when the forecast names this host. */
  role: 'suspicious' | 'victim' | 'next' | null;
  clusterId: string;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  protocol: string;
  suspicious: boolean;
  packetCount: number;
  bytes: number;
  lastSeen: string | null;
  /** Human-readable origin for non-observed edges (e.g. "Forecast: next target"). */
  note?: string;
}

export interface GraphCluster {
  id: string;
  label: string;
  scope: ClusterScope;
  memberIds: string[];
  threat: ThreatLevel;
}

export interface GraphModel {
  entities: GraphEntity[];
  edges: GraphEdge[];
  clusters: GraphCluster[];
  /** Records rejected as malformed (missing id/ip, unknown endpoints…). */
  dropped: { nodes: number; edges: number };
}

// ── Optional extension points ────────────────────────────────────────────────
// Typed hooks for future backend features. The graph draws them only when real data is passed in;
// nothing in the app produces them yet, and the adapter never fabricates them.

export interface ForecastOverlay {
  from: string;          // entity id (IP)
  to: string;
  stage?: string;
  confidence?: number;   // 0..1, as reported by the forecaster
}

export interface InferredRelationship {
  from: string;
  to: string;
  reason: string;
}

export interface VerifiedMitigation {
  from: string;
  to: string;
  rule: string;
  verifiedAt: string;    // ISO time the control point confirmed the block
}

export interface TemporalOverlay {
  windowStart: string;
  windowEnd: string;
  activeEntityIds: string[];
}

export interface GraphOverlays {
  forecast?: ForecastOverlay[];
  inferred?: InferredRelationship[];
  mitigations?: VerifiedMitigation[];
  temporal?: TemporalOverlay;
}

export interface AdapterRoles {
  suspicious?: string | null;
  victim?: string | null;
  next?: string | null;
  /** Host the attack would reach after `next` (lib/attackProgression.ts). Drawn by the decision graph only. */
  afterNext?: string | null;
  /** Earlier victims of this incident, drawn as compromised (orange, no glow) by the decision graph. */
  compromised?: readonly string[] | null;
}

export interface AdapterInput {
  /** LiveNode[] from the live store; typed as unknown[] because records are validated here. */
  nodes: readonly unknown[];
  edges: readonly unknown[];
  roles?: AdapterRoles;
  riskByIp?: Readonly<Record<string, RiskLevel>>;
  overlays?: GraphOverlays;
}
