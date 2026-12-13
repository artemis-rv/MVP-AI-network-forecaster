// NEXTRACE AI — Traffic windows for the sparkline. The analyzer omits windows with no packets; they are
// put back with a count of zero so that each bar's position matches its time.

import type { HistoricalResult, TemporalWindow } from '@/types/historical';

/** Above this the capture's timestamps are too far apart to draw every window; only recorded ones are shown. */
const MAX_WINDOWS = 50_000;

function emptyWindow(index: number, start: number, width: number): TemporalWindow {
  return {
    window_index: index, window_start: start, window_end: start + width,
    packet_count: 0, byte_count: 0, flow_count: 0, unique_src_ips: 0, unique_dst_ips: 0, unique_dst_ports: 0,
    tcp_count: 0, udp_count: 0, icmp_count: 0, mean_packet_size: 0, connection_rate: 0, suspicious_ratio: 0,
  };
}

export function denseWindows(result: HistoricalResult): TemporalWindow[] {
  const { temporal_windows: recorded, window_seconds: width, start_timestamp: start, end_timestamp: end } = result;
  if (recorded.length === 0 || !(width > 0)) return recorded;
  const last = Math.max(Math.floor((end - start) / width), ...recorded.slice(-1).map(w => w.window_index));
  if (!(last < MAX_WINDOWS)) return recorded;
  const byIndex = new Map(recorded.map(w => [w.window_index, w]));
  return Array.from({ length: last + 1 }, (_, i) => byIndex.get(i) ?? emptyWindow(i, start + i * width, width));
}

/** Window number of a timestamp, by the analyzer's own bucketing. The slack covers its 3-decimal rounding. */
export function windowIndexOf(timestamp: number, result: HistoricalResult): number {
  return Math.max(0, Math.floor((timestamp - result.start_timestamp + 0.001) / result.window_seconds));
}
