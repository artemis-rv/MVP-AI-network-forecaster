# Entity Graph (3D) — Attack Prediction page

The Attack Prediction page's **Entity Graph** renders the live session's hosts and traffic as an interactive 3D
force-directed graph (react-force-graph-3d + three.js). The original SVG graph is kept as the 2D view: it is
used automatically when WebGL is unavailable or the 3D renderer fails, and it is always available through the
2D/3D switch.

The graph draws **only real session data**: hosts and edges from the live store, the forecast's roles
(attacker / victim / next target) and per-host risk derived from observed activity. It never invents devices,
links, departments, physical topology, risk scores or predictions.

## Files

| File | Role |
|---|---|
| `src/components/investigation/LiveEntityGraph.tsx` | Public component (same props as before, plus optional `riskByIp`, `overlays`). WebGL probe, error boundary, lazy loading, 2D/3D switch (remembered in `localStorage`). |
| `entity-graph/LiveEntityGraph2D.tsx` | The previous SVG implementation, unchanged apart from its export name. |
| `entity-graph/EntityGraph3D.tsx` | 3D renderer (lazy chunk). Toolbar, search, filters, legend, tooltip, camera, bloom, lifecycle. |
| `entity-graph/EntityDetailsPanel.tsx` | Selected host or group details. Plain React text only. |
| `entity-graph/types.ts` | Graph model types and optional overlay extension points. |
| `entity-graph/adapter.ts` | Pure: `LiveNode[]`/`LiveEdge[]` → `GraphModel`. Validation, kind, threat, logical group, predicted edge. |
| `entity-graph/clusters.ts` | Pure: collapse/expand aggregation, render-object reconciliation, group anchors, cluster force. |
| `entity-graph/geometry.ts` | Per-node Three.js objects (shape per kind, role ring, threat ring, selection ring, lazily created label). |
| `entity-graph/edgeStyle.ts` | Link width/colour/particles/arrows, attack path, the dashed predicted-step tube. |
| `entity-graph/RadialEntityGraph.tsx` | Radial 2D view (lazy chunk, ~15 kB): hosts on a ring by address group, traffic as chords. SVG, no WebGL. |
| `entity-graph/radialLayout.ts` | Pure: ring order (group, then address), positions, chord/arc paths, label orientation, dot size. |
| `entity-graph/labelPass.ts` | Text overlay: logical-group zones, node labels, edge labels; screen-space placement and declutter (~12×/s). |
| `entity-graph/textSprite.ts` | Canvas-drawn label cards and camera-facing rings (fillText only; textures freed with their materials). |
| `entity-graph/overlayLayout.ts` | Pure: label declutter, label priority, zone bounds, camera framing, edge-label text, attack-path rule. |
| `entity-graph/palette.ts`, `perf.ts` | Colours/labels (single source for graph colours, incl. role and zone colours) and performance thresholds. |
| `tests/entity-graph/*.test.ts` | Unit tests (`npm test`, Node's built-in runner). |

`adapter.ts`, `clusters.ts`, `overlayLayout.ts`, `types.ts`, `palette.ts` and `perf.ts` have no framework or `@/`
imports and use `.ts` import extensions, so Node runs them directly in tests.

## Integration

```tsx
<LiveEntityGraph
  nodes={liveNodes} edges={liveEdges} running={isLive}
  focusIp={entityIp ?? undefined} roles={roles} riskByIp={riskByIp} isExpanded
  onNodeSelect={ip => selectEntity(ip)}   // '' when the selection is cleared
/>
```

`AttackPredictionPage` computes `riskByIp` from `deriveRiskEntities(activities)` (the same scoring the dashboard
uses). Selection is two-way: clicking a host calls `onNodeSelect(ip)`; a `focusIp` from the page (stage card,
`?ip=` URL) selects that host and flies the camera to it without echoing back; a background click clears.

## Data mapping (adapter)

- **Validation.** Records are treated as untrusted. Non-objects, missing ids, duplicates and edges whose
  endpoints are not known hosts are dropped and counted (shown in the status line). Text is stripped of control
  characters and capped at 120 characters. Counts must be finite and non-negative.
- **Kind** (`workstation | server | infrastructure | external | unknown`) comes from the live store's own
  classification. For `suspicious` hosts — a behaviour flag, not a device type — the kind is recovered from the
  address (public → external) or the session-supplied label ("…server…", "…workstation…"), otherwise `unknown`.
  **Router/gateway is shown only when the host's label says so**; it is never inferred from an address.
- **Threat** is a separate overlay: `high` when the risk scoring says High, `suspicious` for suspicious hosts or
  Medium risk, else `none`. Kind sets the shape and body colour; threat sets an amber/red halo, so type and
  severity stay distinguishable.
- **Logical group** = private IPv4 /24 (IPv6 /64), one shared "External (internet)" group, or "Unknown".
  This is address-prefix grouping for readability, **not verified subnet or physical topology**; the details
  panel says so.
- **Predicted edge** = the forecast's `roles.victim → roles.next`, drawn dashed yellow, only when both hosts
  exist in the session.

## Extension points (`types.ts → GraphOverlays`)

`forecast[]`, `inferred[]`, `mitigations[]` (verified blocks), `temporal`. These are typed hooks for future
backend features: nothing in the app produces them yet and nothing is drawn unless real data is passed through
the `overlays` prop. Inferred and mitigated edges have their own colours in `palette.ts`.

## 3D device symbols and default styling

- Each host has a `deviceType` (adapter: `deviceTypeOf(kind)`), taken only from its own classification and
  label: server → rack with lit slots, workstation → open laptop, router (only when the record names one) →
  disc with antennas, external → wire globe, anything unproven → plain sphere. Collapsed groups are spheres.
- Forecast roles colour the device body in the role colour and add an emblem above it: suspicious (attacker) →
  red spiked marker (slow spin), victim → orange target rings (always facing the camera), next → yellow arrow
  pointing at the host (bobbing).
- Default view: IP-only labels, thin neutral edges; only the forecast path is coloured (attacker → victim red
  with flow particles and arrowheads, victim → next dashed yellow). No coloured rings around hosts; findings,
  kind and role text, and edge labels (protocol · packets) appear only while a host is hovered or selected.
  Group zones are neutral dashed outlines.
- Symbols are low-poly procedural meshes (no downloaded models). Geometries and materials are created once per
  symbol / colour / state and shared by all nodes (their `dispose` is a no-op, so the library's per-node
  cleanup cannot free a shared resource); each host is two meshes plus, for role hosts, one emblem mesh.
  Only the ≤3 role emblems and the selection ring animate.

## Radial view

The view switch has three options: **3D**, **2D** (the original SVG graph) and **Radial**. The choice is
remembered in `localStorage`.

- Every host in the session sits on one ring, ordered by logical group (internal /24 prefixes numerically, then
  external, then unknown) and by address inside a group. A small gap and a coloured arc mark each group, and
  each group has its own colour (`GROUP_PALETTE` / `groupColor` in `palette.ts`; red, orange, amber and yellow
  are left out because they mean roles and findings). The groups are address prefixes, not verified subnets.
- Chords are observed traffic between two hosts (both directions merged), thicker for more packets. Suspicious
  traffic is amber. The forecast's attack path (suspicious ↔ victim) is red, and the predicted step is a dashed
  yellow arrow.
- Dot size = the host's traffic volume. Forecast roles get a ring in the role colour and a SUSPICIOUS / VICTIM /
  NEXT badge after the IP; hosts with a finding and no role get a dashed amber/red ring.
- Labels point outward and are flipped on the left half so they never read upside down. When there are too
  many hosts for labels to be readable at the current zoom, only role hosts and the hovered or selected host's
  neighbourhood keep their labels; scroll to zoom in (drag to pan) and the rest appear.
- Hover shows a tooltip (IP, role, kind, finding, group, packets, peers) and fades everything outside the host's
  neighbourhood; click selects the host, the same as in the other views.
- Above 600 hosts only the busiest are drawn, plus every host with a role or finding; the header says how many
  are hidden.
- Measured (dev build, synthetic 300 hosts / 446 chords, test tab only): one hover update takes 20–105 ms.

## Reading the graph

- **Labels.** Every host carries a label card: its IP, then the forecast role badge (SUSPICIOUS / VICTIM / NEXT)
  or its kind (and "high risk" / "suspicious" when there is a finding). Groups carry their prefix and host count;
  links carry protocol and packet volume ("TCP · 5.9k pkts"); the forecast step reads "Predicted next step".
  Labels keep a constant on-screen size and are placed each pass in priority order — selection, hover, forecast
  roles, findings, groups, then traffic volume — trying below / above / right / left of the node; a label with
  no free spot is hidden rather than overlapping. Labels never go under the toolbar, legend, status line or
  details panel. The Tag button turns labels off.
- **Forecast roles** use the 2D graph's `ROLE_STYLE` colours (suspicious red, victim orange, next yellow): a
  bold camera-facing ring, a larger body and the badge on the label. Hosts with a finding but no role get a thin
  amber/red ring.
- **Attack path** (traffic between the forecast's suspicious host and its victim, as in the 2D graph): thick red
  links, arrowheads and flowing particles in the traffic direction. The **predicted step** (victim → next) is a
  dashed yellow tube with an arrowhead. Both appear only when the forecast names hosts that exist in the session.
- **Logical-group zones**: each expanded group with visible hosts is a translucent dashed disc with its own label
  (internal /24 blue, external violet, unknown grey). Links between groups pull weakly, so groups settle apart.
- **Hover / selection focus**: hovering a host previews its neighbourhood; selecting it keeps the focus. Hosts,
  links, zones and labels outside the focus are dimmed.
- **Legend**: closed by default, opened from the toolbar (Layers button) as a compact panel.
- **Framing**: the first frame happens ~0.5 s after mount and again after the layout settles; "Fit" frames every
  host, label and zone in camera space (the library's own zoom-to-fit only sees node centres).

## Rendering decisions

- **Stable layout under live traffic.** The library restarts its simulation whenever it receives a new
  `graphData` object. Render objects are therefore reconciled by id (positions kept), and a new `graphData` is
  passed only when hosts change or a new link appears. Traffic counters are refreshed by re-applying style
  accessors (throttled to 1.5 s), which does not reheat the layout. The live store keeps a sliding window of the
  last 50 edges; a link that leaves the window while both hosts remain stays drawn, dimmed and without particles
  (it was observed earlier in this session), until the next host-set change.
- **Groups.** Up to 60 hosts open fully; above that the graph starts as a group overview (one sphere per
  logical group, links summed). Groups expand/collapse individually or all at once. A hard cap (1500 rendered
  hosts) collapses the largest groups first.
- **Forces.** d3 charge/link forces plus a custom cluster-attraction force toward deterministic group anchors.
  No DAG mode (traffic graphs are cyclic).
- **Bloom.** A subtle `UnrealBloomPass` (strength 0.35, threshold 0.92) plus an `OutputPass`, added through
  `postProcessingComposer()`. Only the selection ring and particles are bright enough to glow; role/threat rings
  and labels are deliberately below the threshold so the glow never dominates the scene. The background is painted with `scene.background`; the library's clear colour came out
  washed-out through the composer render target.
- **Adaptive effects.** Bloom off above 300 rendered nodes; particles off above 400 rendered links (the toolbar
  tooltips say why); edge labels off above 250 rendered links; at most 140 node-label and 40 edge-label
  candidates per pass, and node label textures are only created for candidates (bounded GPU memory).
- **Link objects.** The library rebuilds every link object when the width accessor changes, so link width does
  not depend on hover/selection (only colour and particles do), and edge labels/zones live on their own scene
  layer instead of inside link objects.
- **Camera.** Orbit controls. Auto-fit follows the graph as it grows until the user moves the camera; "Fit"
  re-enables it; collapse/expand always refit.

## Security

- No HTML rendering of traffic data: the library's `nodeLabel`/`linkLabel` (which render HTML strings) are not
  used. Tooltips, the details panel and search results are React text; group labels on canvas use
  `fillText`.
- No external assets: no fonts, textures or CDNs are loaded by the graph.
- The graph only reads what the page already holds for the signed-in user; no new API calls or endpoints.

## Lifecycle and fallback

- `hasWebGL()` probes once (and releases the probe context). Without WebGL the 3D chunk is never downloaded.
- `GraphErrorBoundary` catches renderer failures (e.g. context creation) and shows the 2D view with a notice.
- On unmount the library disposes scene objects, controls, renderer and composer; the component also disposes
  its bloom/output passes and calls `renderer.forceContextLoss()` after the library's teardown, so repeated
  mounts never exhaust the browser's WebGL context limit (StrictMode-safe).

## Verification (recorded 2026-12-12)

- `npm test`: 35/35 pass (adapter 17 + overlay layout 10 + radial layout 8) (empty, malformed, missing endpoints, sanitising, kinds, logical groups,
  risk/roles/predicted edge, disconnected + cyclic, collapse aggregation, filters, stable identity, sliding-window
  retention, render cap, cluster force, timing).
- Adapter + layout rebuild (Node): 0.7 ms @ 50 hosts, 1.3 ms @ 200, 6.3 ms @ 1000 (2 edges/host).
- `npx tsc --noEmit -p .`, `npm run build` and `npx oxlint` (0 errors; warning count unchanged from the baseline
  of 23 — the 7 in `LiveEntityGraph2D.tsx` are the original component's).
- Bundle: three.js and the graph are a separate lazy chunk (~1.52 MB, ~406 kB gzip); the main chunk contains no
  three.js.
- Browser (Suspicious Demo replay): selection ↔ page focus and `?ip=`, camera fly-to, neighbour highlight,
  details panel values, search, kind filter, threats-only, collapse/expand, background clear.
- 20 × 2D/3D mount/unmount: no "Too many active WebGL contexts" warning; one canvas left.
- WebGL blocked before first mount → 2D view, 3D switch disabled, 3D chunk not requested. WebGL failing at
  mount → error boundary → 2D view with notice.
- Render cost per frame (full composer chain, GPU-synchronised with a 1-px `readPixels`; synthetic store data in
  the test tab only, removed afterwards; the in-app browser pane was hidden, so rAF FPS was throttled and is not
  reported):

  | Hosts | View | Rendered | Draw calls | Median / p95 ms | Bloom |
  |---|---|---|---|---|---|
  | 50 | default (expanded) | 50 | 141 | 3.6 / 7.7 | on |
  | 200 | collapsed overview | 5 groups | 52 | 2.2 / 3.9 | on |
  | 200 | all expanded | 200 | 563 | 5.4 / 8.0 | on |
  | 1000 | collapsed overview | 17 groups | 542 | 6.2 / 10.7 | on |
  | 1000 | all expanded | 1000 | 2526 | 12.6 / 21.1 | off (auto) |

- Readability pass (Suspicious Demo replay, 1440×900): all 7 hosts labelled with forecast roles, 4 group zones,
  attack path and predicted step visible; hover dims everything outside the neighbourhood; labels avoid the
  details panel. Label pass cost per run (synthetic data, test tab only): 50 hosts 0.4 ms; 200 hosts 0.4 ms
  collapsed / 1.1 ms expanded; 1000 hosts 0.3 ms collapsed / 2.4 ms expanded (median), ~230 label sprites at most.

## Limitations

- The backend provides no router/gateway/subnet/VLAN metadata, so grouping is logical (address prefix) only.
- The live store's own classification is used as-is (e.g. a broadcast address such as `x.x.x.255` may arrive
  typed as a server).
- Each host and link is its own mesh; at ~1000 expanded hosts draw calls reach ~2.5k. Instanced meshes would be
  the next optimisation if larger graphs are needed.
- The live edge window is 50 edges; older traffic is only visible as dimmed retained links until the host set
  changes.

## Rollback

1. Replace `src/components/investigation/LiveEntityGraph.tsx` with the contents of
   `entity-graph/LiveEntityGraph2D.tsx`, renaming `LiveEntityGraph2D`/`LiveEntityGraph2DProps` back to
   `LiveEntityGraph`/`LiveEntityGraphProps` (and dropping its first comment line).
2. Remove the `riskByIp` prop, its `useMemo` and the `deriveRiskEntities` import from `AttackPredictionPage.tsx`.
3. Delete `src/components/investigation/entity-graph/`, `tests/entity-graph/` and the `test` script.
4. `npm uninstall react-force-graph-3d three @types/three`.

The labels/zones overlay is self-contained in `labelPass.ts`, `textSprite.ts` and `overlayLayout.ts`; the
"Tag" toolbar button turns labels off at runtime without code changes.
