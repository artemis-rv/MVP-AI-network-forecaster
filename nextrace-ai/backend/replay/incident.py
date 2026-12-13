"""
NEXTRACE AI — recorded-incident replay.

Turns a real capture into a timed stream of live packet events:

  1. read the capture straight out of its archive (never extracted to disk),
  2. run the same detectors Historical PCAP uses (base heuristics + campaign.refine),
  3. pick the stretch around the attack, compress time so it plays in a few minutes,
  4. sample packets per replay second (every conversation stays represented),
  5. label each packet with the detector finding it belongs to (`hint`), so live alerts,
     timeline and graph show exactly what Historical PCAP finds for the same file.

The forecast during replay names the kill-chain stage of the latest finding reached so far and
predicts the next stage in the chain; it never looks ahead in the recording.

The built plan is cached as JSON next to the archive (captures/ is gitignored).
"""
from __future__ import annotations

import json
import logging
import os
import random
import struct
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

REPLAY_DIR = Path(__file__).resolve().parent.parent / "captures" / "replay"
PLAN_VERSION = 4
TARGET_REPLAY_SECONDS = 330      # whole replay ≈ 5½ minutes
EVENTS_PER_SECOND = 55           # packet events emitted per replay second (live UI budget)
SUSPICIOUS_SHARE = 0.7
MAX_MUST_KEEP = 30              # conversation-first packets kept per replay second
LEAD_IN_SECONDS = 150            # real seconds of normal traffic shown before the first finding
TAIL_SECONDS = 420               # real seconds kept after the last finding

KILL_CHAIN = ["Reconnaissance", "Initial Access", "Command & Control", "Lateral Movement", "Data Exfiltration"]

CASES: dict[str, dict[str, Any]] = {
    "case001": {
        "id": "case001",
        "archive": "case001-pcap.zip",
        "title": "The Stolen Szechuan Sauce",
        "subtitle": "DFIR Madness · Case 001",
        "organisation": "Small office network (10.42.85.0/24) with a Windows domain controller/file server and a desktop",
        "hosts": {
            "10.42.85.10": "Domain controller / file server (DC01)",
            "10.42.85.115": "Employee desktop (DESKTOP-SDN1RPT)",
        },
        "summary": ("Recorded at the network edge in September 2020. An internet host scans the domain "
                    "controller, brute-forces RDP, logs in, downloads a malware tool, starts beaconing to a "
                    "C2 server, then moves to the desktop over RDP and infects it too."),
        "source_url": "https://dfirmadness.com/the-stolen-szechuan-sauce/",
        "credit": "Capture © DFIR Madness (dfirmadness.com), used with credit for education.",
    },
}

_plans: dict[str, dict] = {}
_locks: dict[str, threading.Lock] = {k: threading.Lock() for k in CASES}


# ── Catalogue ────────────────────────────────────────────────────────────────

def archive_path(case_id: str) -> Path:
    return REPLAY_DIR / CASES[case_id]["archive"]


def available_cases() -> list[dict]:
    out = []
    for cid, c in CASES.items():
        path = archive_path(cid)
        info = {k: v for k, v in c.items() if k != "archive"}
        info["available"] = path.exists()
        info["prepared"] = cid in _plans or _cache_file(cid).exists()
        if cid in _plans:
            info["stats"] = _plans[cid]["stats"]
        out.append(info)
    return out


def default_case() -> str | None:
    return next((cid for cid in CASES if archive_path(cid).exists()), None)


def _cache_file(case_id: str) -> Path:
    return REPLAY_DIR / f"{case_id}.replay-plan.json"


# ── Plan building ────────────────────────────────────────────────────────────

def _private(ip: str) -> bool:
    return ip.startswith(("10.", "192.168.", "127.")) or (ip.startswith("172.") and ip.split(".")[1].isdigit()
                                                         and 16 <= int(ip.split(".")[1]) <= 31)


_FLAG_NAMES = {"F": "FIN", "S": "SYN", "R": "RST", "P": "PSH", "A": "ACK", "U": "URG"}


def _dns_name(payload: bytes) -> str | None:
    try:
        o, labels = 12, []
        while o < len(payload) and payload[o]:
            n = payload[o]
            labels.append(payload[o + 1:o + 1 + n].decode("ascii"))
            o += 1 + n
        qtype = struct.unpack("!H", payload[o + 1:o + 3])[0] if o + 3 <= len(payload) else 1
        return f"{({1: 'A', 28: 'AAAA', 5: 'CNAME', 16: 'TXT', 33: 'SRV', 12: 'PTR'}).get(qtype, 'type ' + str(qtype))} {'.'.join(labels)}"
    except Exception:
        return None


def _describe(p: dict) -> tuple[str, str]:
    """Wireshark-style (protocol, info) for one packet record."""
    proto = p["protocol"]
    sp, dp = p["src_port"], p["dst_port"]
    plen = p.get("payload_len", 0)
    payload = bytes.fromhex(p.get("payload_hex") or "")
    if proto == "ICMP":
        t = p.get("icmp_type", -1)
        return "ICMP", {8: "Echo (ping) request", 0: "Echo (ping) reply", 3: "Destination unreachable",
                        11: "Time-to-live exceeded"}.get(t, f"ICMP type {t}")
    if proto == "UDP" and 53 in (sp, dp) and payload:
        name = _dns_name(payload)
        is_resp = sp == 53
        return "DNS", f"Standard query{' response' if is_resp else ''} 0x{payload[:2].hex()} {name or ''}".strip()
    if proto == "TCP":
        if payload[:5] in (b"GET /", b"POST ", b"HEAD ", b"PUT /") or payload[:4] == b"GET ":
            line = payload.split(b"\r\n", 1)[0].decode("latin-1", "replace")
            return "HTTP", line
        if payload[:5] == b"HTTP/":
            return "HTTP", payload.split(b"\r\n", 1)[0].decode("latin-1", "replace")
        flags = ", ".join(_FLAG_NAMES[c] for c in "SFRPAU" if c in p["flags"])
        if plen and 3389 in (sp, dp):
            return "TCP", f"{sp} > {dp} [{flags}] RDP (TLS) Len={plen}"
        if plen and 443 in (sp, dp):
            return "TCP", f"{sp} > {dp} [{flags}] Application Data (TLS) Len={plen}"
        return "TCP", f"{sp} > {dp} [{flags}] Len={plen}"
    if proto == "UDP":
        return "UDP", f"Source port: {sp}  Destination port: {dp}  Len={plen}"
    return proto, proto


def _matchers(findings: list[dict], t_end: float) -> list[tuple]:
    """(hint, src, dst, port or 0, t_from, t_to, severity) — which packets belong to which finding."""
    success = {(f["src_ip"], f["dst_ip"], f["port"]): f["timestamp"]
               for f in findings if f["type"] == "auth_success_indicator"}
    out = []
    for f in findings:
        t, s, d, port, ts = f["type"], f["src_ip"], f["dst_ip"], f["port"], f["timestamp"]
        hint = t.replace("_indicator", "")
        if t == "host_discovery_indicator":
            out.append((hint, s, d, 0, ts - 3, ts + 3))
        elif t == "brute_force_indicator":
            out.append((hint, s, d, port, ts - 1, success.get((s, d, port), t_end)))
        elif t == "tool_download_indicator":
            out.append((hint, s, d, port, ts - 2, ts + 90))
        elif t in ("auth_success_indicator", "c2_beacon_indicator", "lateral_movement_indicator",
                   "large_transfer_indicator"):
            out.append((hint, s, d, port, ts, t_end))
        else:
            out.append((hint, s, d, port, ts - 15, ts + 15))
    return out


def _label(p: dict, matchers: list[tuple]) -> tuple[str, int] | None:
    s, d, ts = p["src_ip"], p["dst_ip"], p["timestamp"]
    for i, (hint, ms, md, mport, a, b) in enumerate(matchers):
        if s == ms and d == md and a <= ts <= b and (mport == 0 or p["dst_port"] == mport):
            return hint, i
    return None


def _build(case_id: str) -> dict:
    from backend.capture.fast_reader import read_records
    from backend.historical.flow_builder import build_flows
    from backend.historical.feature_engineering import aggregate_temporal_windows
    from backend.historical.analyzer import _detect_suspicious_activity, _STAGE_MAPPING
    from backend.historical.campaign import refine

    t_start = time.time()
    packets = read_records(str(archive_path(case_id)))
    packets.sort(key=lambda p: p["timestamp"])
    flows = build_flows(packets)
    windows = aggregate_temporal_windows(packets, flows, 15.0)
    findings = refine(packets, flows, _detect_suspicious_activity(packets, flows, windows))
    if not findings:
        raise ValueError("No attack activity detected in this capture — nothing to replay.")

    cap_start, cap_end = packets[0]["timestamp"], packets[-1]["timestamp"]
    w0 = max(cap_start, findings[0]["timestamp"] - LEAD_IN_SECONDS)
    w1 = min(cap_end, max(f["timestamp"] for f in findings) + TAIL_SECONDS)
    speed = max(1.0, (w1 - w0) / TARGET_REPLAY_SECONDS)
    matchers = _matchers(findings, cap_end)

    rng = random.Random(1)
    buckets: dict[int, list[tuple[dict, tuple | None]]] = {}
    for p in packets:
        if p["timestamp"] < w0 or p["timestamp"] > w1 or p["protocol"] not in ("TCP", "UDP", "ICMP"):
            continue
        buckets.setdefault(int((p["timestamp"] - w0) / speed), []).append((p, _label(p, matchers)))

    events: list[dict] = []
    for sec in sorted(buckets):
        items = buckets[sec]
        chosen: set[int] = set()
        seen_keys: set[tuple] = set()
        must: list[int] = []
        for i, (p, lab) in enumerate(items):          # first packet of every conversation (service-port keyed)
            svc = min(p["src_port"], p["dst_port"]) if p["src_port"] and p["dst_port"] else 0
            req = p.get("payload_hex", "").startswith(("474554", "504f5354"))   # "GET", "POST"
            key = (p["src_ip"], p["dst_ip"], svc, p["protocol"], lab[0] if lab else None, req)
            if key not in seen_keys:
                seen_keys.add(key)
                must.append(i)
        must.sort(key=lambda i: (items[i][1] is None, not items[i][0].get("payload_hex", "").startswith(("474554", "504f5354"))))
        chosen.update(must[:MAX_MUST_KEEP])
        sus = [i for i, (_, lab) in enumerate(items) if lab and i not in chosen]
        ben = [i for i, (_, lab) in enumerate(items) if not lab and i not in chosen]
        room = max(0, EVENTS_PER_SECOND - len(chosen))
        n_sus = min(len(sus), int(room * SUSPICIOUS_SHARE) if ben else room)
        chosen.update(rng.sample(sus, n_sus))
        chosen.update(rng.sample(ben, min(len(ben), room - n_sus)))
        for i in sorted(chosen, key=lambda i: items[i][0]["timestamp"]):
            p, lab = items[i]
            proto, info = _describe(p)
            ev = {
                "offset": round((p["timestamp"] - w0) / speed, 3),
                "recorded_ts": p["timestamp"],
                "protocol": proto,
                "src_ip": p["src_ip"], "dst_ip": p["dst_ip"],
                "src_port": p["src_port"], "dst_port": p["dst_port"],
                "packet_size": p["size"],
                "direction": "outbound" if _private(p["src_ip"]) and not _private(p["dst_ip"])
                             else "inbound" if not _private(p["src_ip"]) else "internal",
                "classification": "suspicious" if lab else "benign",
                "payload_info": info,
            }
            if lab:
                ev["hint"] = lab[0]
                ev["finding"] = lab[1]
            events.append(ev)

    stage_findings = []
    for i, f in enumerate(findings):
        stage, label = _STAGE_MAPPING.get(f["type"], ("Observed Activity", "Security Event"))
        stage_findings.append({
            "index": i, "type": f["type"], "stage": stage, "label": label,
            "severity": f["severity"], "reason": f["reason"],
            "src_ip": f["src_ip"], "dst_ip": f["dst_ip"], "port": f["port"],
            "recorded_ts": f["timestamp"],
            "offset": round(max(0.0, (f["timestamp"] - w0) / speed), 3),
        })

    plan = {
        "version": PLAN_VERSION,
        "case_id": case_id,
        "events": events,
        "findings": stage_findings,
        "stats": {
            "capture_packets": len(packets),
            "capture_start": cap_start, "capture_end": cap_end,
            "replay_from": w0, "replay_to": w1,
            "speed": round(speed, 2),
            "replay_seconds": round((w1 - w0) / speed, 1),
            "events": len(events),
            "findings": len(stage_findings),
            "build_seconds": round(time.time() - t_start, 1),
        },
    }
    logger.info("Replay plan for %s: %s", case_id, plan["stats"])
    return plan


def get_plan(case_id: str) -> dict:
    """Build (or load) the replay plan. Blocking — call from a worker thread."""
    if case_id in _plans:
        return _plans[case_id]
    with _locks[case_id]:
        if case_id in _plans:
            return _plans[case_id]
        cache = _cache_file(case_id)
        archive = archive_path(case_id)
        if not archive.exists():
            raise FileNotFoundError(f"Capture archive not found: {archive.name} (place it in backend/captures/replay/).")
        if cache.exists() and cache.stat().st_mtime >= archive.stat().st_mtime:
            try:
                plan = json.loads(cache.read_text(encoding="utf-8"))
                if plan.get("version") == PLAN_VERSION:
                    _plans[case_id] = plan
                    return plan
            except Exception:
                pass
        plan = _build(case_id)
        try:
            tmp = cache.with_suffix(".tmp")
            tmp.write_text(json.dumps(plan, separators=(",", ":")), encoding="utf-8")
            os.replace(tmp, cache)
        except OSError as exc:
            logger.warning("Could not cache replay plan: %s", exc)
        _plans[case_id] = plan
        return plan


def warm_up() -> None:
    """Prepare available plans in the background at startup so the first replay starts instantly."""
    def _run() -> None:
        for cid in CASES:
            if archive_path(cid).exists():
                try:
                    get_plan(cid)
                except Exception as exc:
                    logger.warning("Replay plan %s not prepared: %s", cid, exc)
    threading.Thread(target=_run, name="replay-warmup", daemon=True).start()


# ── Forecast from findings reached so far ───────────────────────────────────

def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _ago(seconds: float) -> str:
    return f"{seconds:.0f} s" if seconds < 90 else f"{seconds / 60:.0f} min"


def replay_forecast(plan: dict, elapsed: float) -> dict:
    """Forecast at `elapsed` replay seconds, using only findings already reached."""
    case = CASES[plan["case_id"]]
    reached = [f for f in plan["findings"] if f["offset"] <= elapsed]
    probs = [{"stage": s, "probability": 0.0} for s in KILL_CHAIN]
    label = "Kill-chain forecast from observed activity"
    if not reached:
        return {
            "current_stage": "Normal Activity", "predicted_next_stage": "Reconnaissance",
            "confidence": 0.0, "time_window": "N/A", "target": "None detected",
            "supporting_features": ["Normal office traffic; no attack activity detected yet."],
            "feature_contributions": [], "state_sequence": [], "is_benign": True,
            "demo_label": label, "stage_probabilities": probs, "replay": True,
        }

    idx = max(KILL_CHAIN.index(f["stage"]) for f in reached if f["stage"] in KILL_CHAIN)
    current = KILL_CHAIN[idx]
    nxt = KILL_CHAIN[min(idx + 1, len(KILL_CHAIN) - 1)]
    latest = reached[-1]
    target = next((f["dst_ip"] for f in reversed(reached) if _private(f["dst_ip"])), latest["src_ip"])
    confidence = round(min(0.95, 0.55 + 0.06 * len(reached) + (0.05 if latest["severity"] == "critical" else 0)), 2)

    # Pace from the recording itself: real time between the stage changes seen so far.
    firsts = {}
    for f in reached:
        firsts.setdefault(f["stage"], f["recorded_ts"])
    times = sorted(firsts.values())
    gaps = [b - a for a, b in zip(times, times[1:])]
    pace = f"~{_ago(sum(gaps) / len(gaps))}" if gaps else "within minutes"

    for p in probs:
        si = KILL_CHAIN.index(p["stage"])
        p["probability"] = 1.0 if si <= idx else (confidence if si == idx + 1 else round(max(0.05, confidence - 0.3 * (si - idx - 1)), 2))

    counts: dict[str, int] = {}
    for f in reached:
        counts[f["label"]] = counts.get(f["label"], 0) + 1
    return {
        "current_stage": current,
        "predicted_next_stage": nxt if idx < len(KILL_CHAIN) - 1 else current,
        "confidence": confidence,
        "time_window": pace,
        "target": target,
        "supporting_features": [f["reason"] for f in reversed(reached)][:5],
        "feature_contributions": [{"feature": k, "value": v, "weight": min(1.0, 0.4 + 0.2 * v)} for k, v in counts.items()],
        "state_sequence": [{"timestamp": time.time(), "stage": f["stage"], "window_end": time.time()} for f in reached][-10:],
        "is_benign": False,
        "demo_label": label,
        "stage_probabilities": probs,
        "replay": True,
    }


class ReplayRun:
    """One playback of a plan inside a LiveSession."""

    def __init__(self, case_id: str) -> None:
        self.case_id = case_id
        self.plan: dict | None = None
        self.error: str | None = None
        self.started_at: float | None = None
        self.paused_at: float | None = None
        self.position = 0
        self.done = False

    def begin(self) -> None:
        self.started_at = time.monotonic()
        self.paused_at = None

    def pause(self) -> None:
        """Freeze the replay clock; nothing more is released until resume()."""
        if self.started_at is not None and self.paused_at is None:
            self.paused_at = time.monotonic()

    def resume(self) -> None:
        """Continue from the next packet: the paused gap is skipped, not played."""
        if self.started_at is not None and self.paused_at is not None:
            self.started_at += time.monotonic() - self.paused_at
        self.paused_at = None

    def elapsed(self) -> float:
        if self.started_at is None:
            return 0.0
        return (self.paused_at if self.paused_at is not None else time.monotonic()) - self.started_at

    def status(self) -> dict:
        case = CASES[self.case_id]
        total = self.plan["stats"]["replay_seconds"] if self.plan else None
        reached = [f for f in (self.plan or {}).get("findings", []) if f["offset"] <= self.elapsed()]
        recorded_now = None
        if self.plan and self.started_at is not None:
            st = self.plan["stats"]
            recorded_now = st["replay_from"] + min(self.elapsed(), total or 0) * st["speed"]
        return {
            "case_id": self.case_id, "title": case["title"], "subtitle": case["subtitle"],
            "organisation": case["organisation"], "hosts": case["hosts"], "summary": case["summary"],
            "source_url": case["source_url"], "credit": case["credit"],
            "state": "error" if self.error else "preparing" if self.plan is None else "complete" if self.done
                     else "paused" if self.paused_at is not None else "playing",
            "error": self.error,
            "elapsed": round(self.elapsed(), 1), "duration": total,
            "speed": self.plan["stats"]["speed"] if self.plan else None,
            "recorded_time": recorded_now,
            "findings_reached": len(reached),
            "findings_total": len(self.plan["findings"]) if self.plan else None,
            "latest_finding": reached[-1] if reached else None,
        }

    def next_events(self) -> list[dict]:
        """Events due by now (stamped with the current wall-clock time)."""
        if self.plan is None or self.started_at is None:
            return []
        now_s = self.elapsed()
        evs = self.plan["events"]
        out = []
        while self.position < len(evs) and evs[self.position]["offset"] <= now_s:
            e = dict(evs[self.position])
            e.pop("offset", None)
            e["timestamp"] = _iso_now()
            e["recorded_at"] = datetime.fromtimestamp(e["recorded_ts"], timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            out.append(e)
            self.position += 1
        if self.position >= len(evs):
            self.done = True
        return out

    def forecast(self) -> dict:
        return replay_forecast(self.plan, self.elapsed()) if self.plan else {}
