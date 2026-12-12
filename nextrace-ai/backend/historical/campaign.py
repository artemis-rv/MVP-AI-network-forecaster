"""
NEXTRACE AI — campaign detectors for real captures.

The base heuristics in analyzer.py were written for short synthetic captures. On a real
organisation capture (hours of Windows, Microsoft and CDN traffic) some of them misfire, and the
steps an intruder takes after getting in — tool download, C2 beaconing, lateral movement — go
unseen. `refine()` runs after the base detectors and:

  • keeps a brute-force finding only when it really looks like many short, failed attempts,
    and reports when one of those connections turns into a long interactive session;
  • drops "flood" findings that are just the brute force itself;
  • replaces the per-flow "large transfer" rule with an outbound-vs-inbound check per host pair;
  • adds host-discovery probes, executable downloads over HTTP, periodic C2 beaconing
    (timing only — no IP lists), and remote-service logins between internal hosts.

Every finding is derived from packet headers, timing and plaintext request lines.
"""
from __future__ import annotations

import ipaddress
import re
import statistics
import uuid
from collections import defaultdict
from typing import Any

# ── Thresholds ────────────────────────────────────────────────────────────────
BRUTE_MIN_ATTEMPTS = 20          # connections to one auth service from one source
BRUTE_SHORT_PKTS = 30            # a failed attempt is a short connection
BRUTE_SHORT_SHARE = 0.6          # share of attempts that must be short
BRUTE_BURST_SECONDS = 600        # …and at least BRUTE_MIN_ATTEMPTS short ones within this span
SESSION_MIN_PKTS = 400           # an attempt that grows past this became a real session
SESSION_MIN_SECONDS = 120

EXFIL_MIN_BYTES = 1_000_000      # outbound payload from one internal host to one external host
EXFIL_RATIO = 1.5                # …and clearly more out than in

BEACON_MIN_CHECKINS = 50
BEACON_MIN_SPAN = 1800           # seconds
BEACON_MAX_CV = 1.0              # jitter: stdev / mean of check-in gaps
BEACON_GAP_RANGE = (10.0, 900.0)
BEACON_MAX_CONNECTIONS = 10      # beacons reuse a few long-lived connections
BEACON_BURST_GAP = 2.0           # packets closer than this belong to one check-in

DISCOVERY_WINDOW = 3.0           # seconds for an ICMP + TCP probe pair against one host

REMOTE_SERVICES = {3389: "RDP", 5985: "WinRM", 5986: "WinRM", 22: "SSH", 23: "Telnet", 5900: "VNC"}
AUTH_SERVICE_NAMES = {21: "FTP", 22: "SSH", 23: "Telnet", 445: "SMB", 3389: "RDP", 5900: "VNC",
                      1433: "MSSQL", 3306: "MySQL", 5432: "PostgreSQL"}
_EXEC_RE = re.compile(rb"^(GET|POST) (/\S*?\.(exe|dll|ps1|bat|cmd|vbs|hta|scr|msi|jar|sh|elf|bin))(\?\S*)? HTTP/1\.[01]",
                      re.IGNORECASE)


def _private(ip: str) -> bool:
    try:
        a = ipaddress.ip_address(ip)
        return a.is_private and not a.is_multicast and not a.is_loopback
    except ValueError:
        return False


def _event(etype: str, ts: float, src: str, dst: str, proto: str, severity: str, reason: str,
           port: int = 0, bytes_count: int | None = None, payload_info: str | None = None) -> dict:
    return {
        "event_id": str(uuid.uuid4()), "type": etype, "timestamp": ts,
        "src_ip": src, "dst_ip": dst, "port": port, "protocol": proto,
        "severity": severity, "reason": reason, "bytes": bytes_count,
        "payload_info": payload_info, "demo_label": "Suspicious Activity Indicator",
    }


def _mins(seconds: float) -> str:
    return f"{seconds / 60:.1f} min" if seconds < 5400 else f"{seconds / 3600:.1f} h"


def _fmt_bytes(b: int) -> str:
    return f"{b / 1_048_576:.1f} MB" if b >= 1_048_576 else f"{b / 1024:.0f} KB"


def refine(packets: list[dict[str, Any]], flows: list[dict[str, Any]],
           events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict] = []
    compromised: dict[str, float] = {}             # host → earliest time it was taken over
    attackers: set[str] = set()

    def mark(host: str, ts: float) -> None:
        if host not in compromised or ts < compromised[host]:
            compromised[host] = ts

    # ── Brute force: validate, and find the attempt that became a session ─────
    flows_by_key: dict[tuple, list[dict]] = defaultdict(list)
    for f in flows:
        flows_by_key[(f["src_ip"], f["dst_ip"], f["dst_port"])].append(f)

    brute_ranges: list[tuple[str, str, float, float]] = []
    session_flows: list[dict] = []
    for ev in events:
        if ev["type"] != "brute_force_indicator":
            continue
        key = (ev["src_ip"], ev["dst_ip"], ev["port"])
        fl = flows_by_key.get(key, [])
        short = [f for f in fl if f["packet_count"] <= BRUTE_SHORT_PKTS]
        if len(fl) < BRUTE_MIN_ATTEMPTS or len(short) / max(1, len(fl)) < BRUTE_SHORT_SHARE:
            continue                                   # ordinary repeated use of a service
        starts = sorted(f["first_seen"] for f in short)
        j, burst = 0, 0
        for i, t in enumerate(starts):
            while t - starts[j] > BRUTE_BURST_SECONDS:
                j += 1
            burst = max(burst, i - j + 1)
        if burst < BRUTE_MIN_ATTEMPTS:
            continue                                   # spread over hours: normal reconnects, not guessing
        svc = AUTH_SERVICE_NAMES.get(key[2], f"port {key[2]}")
        t0 = min(f["first_seen"] for f in short)
        t1 = max(f["last_seen"] for f in short)
        ev = dict(ev)
        ev["reason"] = (f"{svc} brute force: {len(fl):,} connection attempts from {key[0]} to {key[1]}:{key[2]}, "
                        f"{len(short):,} of them short-lived (failed logins), over {_mins(t1 - t0)}.")
        ev["timestamp"] = t0
        out.append(ev)
        attackers.add(key[0])
        brute_ranges.append((key[0], key[1], t0, t1))
        session_flows += [f for f in fl if f["packet_count"] >= SESSION_MIN_PKTS
                          and (f["last_seen"] - f["first_seen"]) >= SESSION_MIN_SECONDS]

    # When does each long session cross the "real session" mark?
    want = {(f["src_ip"], f["dst_ip"], f["src_port"], f["dst_port"]): f for f in session_flows}
    crossed: dict[tuple, float] = {}
    if want:
        counts: dict[tuple, int] = defaultdict(int)
        for p in packets:
            k = (p["src_ip"], p["dst_ip"], p["src_port"], p["dst_port"])
            if k in want and k not in crossed:
                counts[k] += 1
                if counts[k] >= SESSION_MIN_PKTS:
                    crossed[k] = p["timestamp"]
    for k, f in want.items():
        ts = crossed.get(k, f["first_seen"])
        svc = AUTH_SERVICE_NAMES.get(f["dst_port"], f"port {f['dst_port']}")
        out.append(_event(
            "auth_success_indicator", ts, f["src_ip"], f["dst_ip"], "TCP", "critical",
            f"Brute force succeeded: {f['src_ip']} kept an interactive {svc} session open to {f['dst_ip']} "
            f"for {_mins(f['last_seen'] - f['first_seen'])} ({f['packet_count']:,} packets, "
            f"{_fmt_bytes(f['byte_count'])} sent by the attacker).",
            port=f["dst_port"], bytes_count=f["byte_count"]))
        mark(f["dst_ip"], ts)

    # ── Keep other base findings, minus the noisy ones ────────────────────────
    for ev in events:
        t = ev["type"]
        if t in ("brute_force_indicator", "large_transfer_indicator"):
            continue
        if t == "high_rate_indicator":
            if any(a - 15 <= ev["timestamp"] <= b + 15 for _, _, a, b in brute_ranges):
                continue                               # that "flood" is the brute force itself
            m = re.search(r"avg size: (\d+)B", ev.get("reason", ""))
            if m and int(m.group(1)) >= 250:
                continue                               # full-size packets: a big download, not a flood
        out.append(ev)

    # ── One pass over packets for discovery, downloads, beacons, volumes ──────
    icmp_req: dict[tuple, list[float]] = defaultdict(list)
    tcp_probe: dict[tuple, list[tuple[float, int, str]]] = defaultdict(list)
    downloads: list[tuple[float, str, str, int, str]] = []
    beacon_pkts: dict[tuple, list[float]] = defaultdict(list)
    beacon_ports: dict[tuple, set] = defaultdict(set)
    volume: dict[tuple, list[int]] = defaultdict(lambda: [0, 0, 0])   # out, in, port of max
    port_bytes: dict[tuple, dict[int, int]] = defaultdict(lambda: defaultdict(int))

    for p in packets:
        s, d, proto = p["src_ip"], p["dst_ip"], p["protocol"]
        plen = p.get("payload_len", p.get("size", 0))
        s_in, d_in = _private(s), _private(d)
        if proto == "ICMP" and not s_in and d_in:
            icmp_req[(s, d)].append(p["timestamp"])
        elif proto == "TCP" and not s_in and d_in and p["flags"] in ("S", "A"):
            tcp_probe[(s, d)].append((p["timestamp"], p["dst_port"], p["flags"]))
        if proto == "TCP" and p.get("payload_hex") and s_in and not d_in:
            head = bytes.fromhex(p["payload_hex"][:192])
            m = _EXEC_RE.match(head)
            if m:
                downloads.append((p["timestamp"], s, d, p["dst_port"], m.group(2).decode("latin-1")))
        if proto == "TCP" and s_in and not d_in and plen > 0:
            k = (s, d, p["dst_port"])
            beacon_pkts[k].append(p["timestamp"])
            beacon_ports[k].add(p["src_port"])
        if s_in != d_in and plen:
            inside, outside = (s, d) if s_in else (d, s)
            v = volume[(inside, outside)]
            v[0 if s_in else 1] += plen
            port_bytes[(inside, outside)][p["dst_port"] if s_in else p["src_port"]] += plen

    # Host discovery: ICMP echo plus bare TCP SYN/ACK probes against one host within seconds
    for (s, d), times in icmp_req.items():
        probes = tcp_probe.get((s, d), [])
        for t in times:
            near = [x for x in probes if abs(x[0] - t) <= DISCOVERY_WINDOW]
            if near:
                kinds = ", ".join(f"{'SYN' if fl == 'S' else 'ACK'} to {port}" for _, port, fl in near[:4])
                out.append(_event("host_discovery_indicator", t, s, d, "ICMP", "medium",
                                  f"Host discovery probe from external {s} to {d}: ICMP echo plus TCP {kinds} "
                                  f"within {DISCOVERY_WINDOW:.0f} s (Nmap-style ping sweep).",
                                  payload_info="Echo (ping) request"))
                attackers.add(s)
                break

    # Executable downloads over plaintext HTTP
    for ts, s, d, port, path in sorted(downloads):
        from_attacker = d in attackers
        out.append(_event(
            "tool_download_indicator", ts, s, d, "TCP", "critical" if from_attacker else "high",
            f"{s} downloaded executable {path} over HTTP from external {d}:{port}"
            + (" — the same host that attacked this network earlier." if from_attacker else "."),
            port=port, payload_info=f"GET {path} HTTP/1.1"))
        mark(s, ts)

    # C2 beaconing: regular check-ins over a few long-lived connections
    for (s, d, port), times in beacon_pkts.items():
        if len(times) < BEACON_MIN_CHECKINS or times[-1] - times[0] < BEACON_MIN_SPAN:
            continue
        if len(beacon_ports[(s, d, port)]) > BEACON_MAX_CONNECTIONS:
            continue
        bursts = [times[0]]
        for t in times[1:]:
            if t - bursts[-1] > BEACON_BURST_GAP:
                bursts.append(t)
        if len(bursts) < BEACON_MIN_CHECKINS:
            continue
        gaps = [b - a for a, b in zip(bursts, bursts[1:])]
        mean = statistics.mean(gaps)
        cv = statistics.pstdev(gaps) / mean if mean else 99
        med = statistics.median(gaps)
        if cv > BEACON_MAX_CV or not (BEACON_GAP_RANGE[0] <= med <= BEACON_GAP_RANGE[1]):
            continue
        after = ""
        if s in compromised and compromised[s] <= bursts[0]:
            after = f", starting {_mins(bursts[0] - compromised[s])} after the host was compromised"
        out.append(_event(
            "c2_beacon_indicator", bursts[0], s, d, "TCP", "critical",
            f"C2 beaconing: {s} checked in with external {d}:{port} {len(bursts)} times, about every "
            f"{med:.0f} s (jitter {cv * 100:.0f}%), over {_mins(bursts[-1] - bursts[0])}{after}.",
            port=port))
        attackers.add(d)

    # Lateral movement: remote-service sessions between internal hosts
    for f in flows:
        port = f["dst_port"]
        s, d = f["src_ip"], f["dst_ip"]
        if port not in REMOTE_SERVICES or not (_private(s) and _private(d)) or f["packet_count"] < 20:
            continue
        svc = REMOTE_SERVICES[port]
        was = s in compromised and compromised[s] <= f["first_seen"]
        out.append(_event(
            "lateral_movement_indicator", f["first_seen"], s, d, f["protocol"],
            "critical" if was else "medium",
            f"Lateral movement: {s} opened a {svc} session to internal host {d} "
            f"({f['packet_count']:,} packets over {_mins(f['last_seen'] - f['first_seen'])})"
            + (f" — {_mins(f['first_seen'] - compromised[s])} after {s} was compromised." if was else "."),
            port=port, bytes_count=f["byte_count"]))
        if was:
            mark(d, f["first_seen"])

    # Outbound volume: more data leaving to one external host than coming back
    for (inside, outside), (sent, recv, _) in volume.items():
        if sent < EXFIL_MIN_BYTES or sent < EXFIL_RATIO * recv:
            continue
        ports = port_bytes[(inside, outside)]
        port = max(ports, key=ports.get)
        first = next((p["timestamp"] for p in packets
                      if p["src_ip"] == inside and p["dst_ip"] == outside), 0.0)
        note = ""
        if outside in attackers:
            note = f" {outside} is the external host that attacked this network"
            note += " (an interactive RDP session also carries screen data)." if port == 3389 else "."
        out.append(_event(
            "large_transfer_indicator", first, inside, outside, "TCP", "high",
            f"Outbound data volume: {inside} sent {_fmt_bytes(sent)} to external {outside}:{port} "
            f"but received only {_fmt_bytes(recv)}.{note}",
            port=port, bytes_count=sent))

    # Collapse repeated base findings (e.g. one ICMP anomaly per window) to their first occurrence
    seen: set[tuple] = set()
    final: list[dict] = []
    for ev in sorted(out, key=lambda e: e["timestamp"]):
        key = (ev["type"], ev["src_ip"], ev["dst_ip"], ev["port"])
        if key in seen and ev["type"] not in ("tool_download_indicator",):
            continue
        seen.add(key)
        final.append(ev)
    return final
