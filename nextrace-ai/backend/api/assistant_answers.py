"""
NEXTRACE AI — Conclusions and direct answers for the Investigation Assistant.

The local model is small: it swaps attacker and victim, reports logins that never happened and invents
buttons. So the conclusions it gets wrong are computed here, and a question with one right answer is
answered from the facts without the model. The facts are already cut down to the signed-in role.

Every matcher is deliberately narrow: whatever is not clearly recognised goes to the model.
"""
from __future__ import annotations

import ipaddress
import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, List, Optional, Tuple

if TYPE_CHECKING:  # types only: assistant.py imports this module
    from backend.api.assistant import ActivityFacts, ReportDetail, SessionFacts

OUTBOUND = {"tool_download", "c2_channel", "data_transfer"}   # start on the compromised host
PLACEHOLDER_STAGES = {None, "", "N/A", "No Active Session"}

ACTION_Q = re.compile(
    r"\b(should|recommend\w*|actions?|respond|response|mitigat\w*|contain\w*|block\w*|stop|fix|remediat\w*|handle|"
    r"priorit\w*|attention|next steps?|(can|do) (i|we) do)\b"
    r"|\b(do|check|investigate|tackle|address|look at)\b.{0,60}\bfirst\b", re.IGNORECASE)
HOW_Q = re.compile(r"\bhow (do|can|should|would) (i|we|you)\b|\bhow to\b|\bwhere (do|can) (i|we)\b|\bsteps to\b",
                   re.IGNORECASE)
COMPARE_Q = re.compile(r"\b(compar\w*|versus|vs)\b", re.IGNORECASE)

AREA_NAME = {"live": "live demo/replay session", "forensic": "analysed capture"}

_KEY_EVENT = {   # category -> plain-language conclusion (small models miss these inside raw activity lines)
    "auth_success": "Brute force SUCCEEDED: {src} logged in to {dst}{port}",
    "tool_download": "Malicious tool downloaded: compromised host {src} downloaded an executable from {dst}{port}",
    "c2_channel": "Command & Control: compromised host {src} has a possible C2 channel to {dst}{port}",
    "lateral_movement": "Lateral movement from {src} to {dst}{port}",
    "data_transfer": "Possible data exfiltration from {src} to {dst}{port}",
    "auth_probe": "Brute-force login attempts from {src} against {dst}{port}",
    "port_scan": "Port scan from {src} against {dst}",
    "icmp_recon": "Host discovery from {src} against {dst}",
}


# ── Conclusions computed from activities ───────────────────────────────────────
def capped(shown: List[str], total: int) -> str:
    """'a, b (+3 more)': a capped list never reads as the whole list."""
    more = total - len(shown)
    return ", ".join(shown) + (f" (+{more} more)" if more > 0 else "")


def side_lines(acts: List["ActivityFacts"], given=None) -> List[str]:
    """Who attacks and who is attacked. A host that is both was compromised and is now attacking others.
    `given` is the same split computed by the app over ALL activities (the list here may be capped).
    A side with no known host is left out: 'none' would claim there is no attacker."""
    if given is not None:
        rows = [("Attacker hosts", given.attackers, given.attacker_total),
                ("Victim hosts", given.victims, given.victim_total),
                ("Compromised hosts (attacked, and now attacking others)", given.pivots, given.pivot_total)]
    else:
        sources = {ip for a in acts if a.category not in OUTBOUND for ip in a.sources}
        targets = {ip for a in acts if a.category not in OUTBOUND for ip in a.targets}
        pivots = sources & targets
        rows = [("Attacker hosts", sorted(sources - pivots), 0), ("Victim hosts", sorted(targets - pivots), 0),
                ("Compromised hosts (attacked, and now attacking others)", sorted(pivots), 0)]
    return [f"{name}: {capped(list(ips), total)}" for name, ips, total in rows if ips]


def key_events(acts: List["ActivityFacts"]) -> List[str]:
    order = list(_KEY_EVENT)
    out = []
    for a in sorted((a for a in acts if a.category in _KEY_EVENT), key=lambda a: order.index(a.category)):
        if not a.sources or not a.targets:
            continue
        port = f" (port {a.ports[0]})" if a.ports else ""
        text = _KEY_EVENT[a.category]
        # "Beaconing" and "exfiltration" only where the activity shows it (its label says which).
        if a.category == "c2_channel" and "beacon" in a.label.lower():
            text = "Command & Control: compromised host {src} is beaconing to C2 server {dst}{port}"
        if a.category == "data_transfer" and _stays_inside(a):
            text = "Internal data staging (nothing left the network): {src} moved data to {dst}{port}"
        out.append("- " + text.format(src=", ".join(a.sources), dst=", ".join(a.targets), port=port))
    return out


def login_line(acts: List["ActivityFacts"]) -> List[str]:
    """Without a successful login in the data, the model must not claim the attacker got in."""
    if not acts or any(a.category == "auth_success" for a in acts):
        return []
    return ["Note: no successful login was observed, so whether the attacker got into any host is unconfirmed. "
            "Never say a host was logged into or breached."]


def host_role(ip: str, a: "ActivityFacts") -> str:
    """One host's side of one activity, in words."""
    if ip in a.sources:
        other = ", ".join(a.targets)
        doing = (f"is the compromised host sending to attacker server {other}" if a.category in OUTBOUND
                 else f"is the ATTACKER against {other}")
    else:
        other = ", ".join(a.sources)
        doing = (f"is the attacker's server receiving from compromised host {other}" if a.category in OUTBOUND
                 else f"is the VICTIM; the attacker is {other}")
    return f"- {a.label} ({a.id}, {a.severity}): {ip} {doing}"


def host_summary(ip: str, acts: List["ActivityFacts"]) -> str:
    """One sentence on a host's part in the whole chain, so a compromised pivot is not told as only one side."""
    inward = [a for a in acts if a.category not in OUTBOUND]
    attacked_by = sorted({x for a in inward if ip in a.targets for x in a.sources if x != ip})
    attacking = sorted({x for a in inward if ip in a.sources for x in a.targets if x != ip})
    if attacked_by and attacking:
        return (f"In short: {ip} looks compromised: {', '.join(attacked_by)} attacked it and it is now attacking "
                f"{', '.join(attacking)}.")
    if attacked_by:
        return f"In short: {ip} is a victim, attacked by {', '.join(attacked_by)}."
    if attacking:
        return f"In short: {ip} is an attacker, acting against {', '.join(attacking)}."
    sending = sorted({x for a in acts if a.category in OUTBOUND and ip in a.sources for x in a.targets})
    if sending:
        return f"In short: {ip} is sending traffic out to {', '.join(sending)}; check it for compromise."
    if any(a.category in OUTBOUND and ip in a.targets for a in acts):
        return f"In short: {ip} is an external server receiving traffic from a monitored host."
    return ""


# ── The item a question points at ──────────────────────────────────────────────
ITEM_REF = re.compile(r"\b(this|it|that|here)\b(?!\s+(capture|pcap|file|report|page|session|simulation|network|"
                      r"forecast|prediction|analysis|dashboard))", re.IGNORECASE)


def pick_item(f: "SessionFacts", question: str, alert_in_play: bool) -> Tuple[str, str]:
    """(kind, host) of the open item "this" refers to: the noun in the question decides, else the alert,
    activity or host that is open. ("", "") when the question points at nothing."""
    if not ITEM_REF.search(question):
        return "", ""
    o, alert = f.open, f.open_alert if alert_in_play else None
    low = question.lower()
    if alert and re.search(r"\balert\b", low):
        return "alert", ""
    if o.activity_id and re.search(r"\bactivity\b", low):
        return "activity", ""
    if o.host and re.search(r"\b(host|ip|machine|device|computer|server)\b", low):
        return "host", o.host
    if alert:
        return "alert", ""
    if o.activity_id:
        return "activity", ""
    return ("host", o.host) if o.host else ("", "")


# ── Direct answers ─────────────────────────────────────────────────────────────
@dataclass
class Scope:
    """What the server already decided about this question."""
    want: List[str]
    area: str
    live_asked: bool
    forensic_ctx: bool
    ips: List[str]
    pages: List[str]                      # pages the role can open
    report: Optional["ReportDetail"]      # the report this question would be answered from
    follow_up: bool = False               # earlier turns exist, so "this" may mean what they were about


Answer = Optional[Tuple[str, str]]        # (text, data area)


def in_live(f: "SessionFacts", ip: str) -> bool:
    return (any(ip in a.sources or ip in a.targets for a in f.activities) or any(e.ip == ip for e in f.entities)
            or any(ip in (a.source_ip, a.destination_ip) for a in f.alerts)
            or (f.attack_path is not None and ip in (f.attack_path.attacker, f.attack_path.victim, f.attack_path.next_target))
            or (f.forecast is not None and f.forecast.target == ip))


def in_pcap(f: "SessionFacts", ip: str) -> bool:
    p = f.pcap
    return p is not None and (any(ip in a.sources or ip in a.targets for a in p.activities)
                              or any(h.ip == ip for h in p.hosts)
                              or any(x.startswith(ip + " ") for x in p.top_sources + p.top_destinations))


def _acts(f: "SessionFacts", area: str) -> List["ActivityFacts"]:
    return (f.pcap.activities if f.pcap else []) if area == "forensic" else f.activities


def _areas(f: "SessionFacts", s: Scope) -> List[str]:
    """The data areas of this question that actually hold activity data."""
    out = []
    if "live" in s.want:
        out.append("live")
    if "forensic" in s.want and f.pcap is not None:
        out.append("forensic")
    return out


def _demo(f: "SessionFacts", area: str) -> str:
    return "\n(Demo capture: synthetic packets, not real traffic.)" if area == "forensic" and f.pcap and f.pcap.demo else ""


_VERBS = (r"(block|isolate|quarantine|export|download|save|generate|resolve|acknowledge|close|delete|remove|disable|"
          r"deactivate|enable|activate|start|stop|reset)")
_DO_IT_Q = re.compile(rf"^\s*(please\s+)?{_VERBS}\b|\b(can|could|will|would) you\s+(please\s+)?"
                      rf"({_VERBS}|create|add|upload)\b", re.IGNORECASE)


def _how_to(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """The real controls of each page. Asked how, the model describes menus and buttons that do not exist."""
    if HOW_Q.search(q):
        return _controls(f, q, s)
    if _DO_IT_Q.search(q):
        out = _controls(f, q, s)
        cannot = "I cannot change anything in NEXTRACE AI: I only answer questions."
        return (f"{cannot}\n{out[0]}", out[1]) if out else (cannot, "other")
    return None


def _controls(f: "SessionFacts", q: str, s: Scope) -> Answer:
    low = q.lower()

    def has(pattern: str) -> bool:
        return re.search(pattern, low) is not None

    admin = f.role == "admin"
    if not admin and has(r"\b(block|isolat\w*|quarantin\w*|firewall|contain)\b"):
        lines = ["NEXTRACE AI cannot block or isolate a host: it detects and reports. Do it with your firewall or "
                 "endpoint tools."]
        for area in _areas(f, s):
            rows = (f.pcap.actions if area == "forensic" else f.actions)[:3]
            if rows:
                lines += [f"Recommended for the {AREA_NAME[area]}:", *[f"- [{r.priority}] {r.action}" for r in rows]]
        return ("\n".join(lines), s.area)
    if has(r"\breports?\b") and has(r"\b(export|download|save|print)\b"):
        return ("Open the report on the Reports page and use 'Export JSON', 'Export MD' or 'Export PDF'.", "other")
    if has(r"\breports?\b") and has(r"\b(creat\w*|generat\w*|make|build|export|download|save|print|get|new)\b"):
        if admin:
            return ("Reports are created by a SOC analyst from Attack Prediction or Historical PCAP. On the Reports "
                    "page you can open one and export it as JSON, MD or PDF.", "other")
        return ("Reports are created from two places:\n"
                "- Attack Prediction: 'Session Report' for the live run, or the entity report icon on a host.\n"
                "- Historical PCAP: 'Create incident report' after an analysis.\n"
                "The Reports page lists them; open one to export it as JSON, MD or PDF.", "other")
    names = [u.name.split()[0].lower() for u in f.users if u.name.strip()]
    if (has(r"\b(disabl\w*|deactivat\w*|enabl\w*|activat\w*|add|creat\w*|delet\w*|remov\w*|edit|chang\w*)\b")
            and (has(r"\b(users?|accounts?|him|her|someone|somebody)\b") or any(has(rf"\b{re.escape(n)}\b") for n in names)
                 or (admin and has(r"\b(disabl|deactivat|reactivat)")))):
        if "User Management" not in s.pages:
            return ("User accounts are managed by an administrator on the User Management page; your role cannot "
                    "open it.", "other")
        return ("On the User Management page:\n"
                "- Disable or enable: press the power button on the user's row ('Deactivate User' / 'Activate User') "
                "and confirm. You cannot disable your own account.\n"
                "- Add: 'Add User'. Edit: the pencil button. Delete: the bin button.", "other")
    if "Alerts" not in s.pages:
        return None
    if has(r"\balerts?\b|\b(it|this)\b" if f.page == "Alerts" else r"\balerts?\b") \
            and has(r"\b(resolv\w*|close|acknowledg\w*|ack|reopen|take ownership|triage)\b"):
        return ("On the Alerts page, open the alert from the queue. Then:\n"
                "- 'Acknowledge alert' marks an open alert as acknowledged (no assignee is recorded).\n"
                "- 'Mark in progress' starts work on an acknowledged one.\n"
                "- 'Resolve alert' closes it; 'Reopen alert (mark open)' undoes that.\n"
                "- 'Investigate entity' opens the source host in Attack Prediction.", "other")
    if has(r"\b(pcaps?|capture file|capture)\b") and has(r"\b(upload\w*|analy[sz]\w*|load|import|open)\b"):
        return ("On the Historical PCAP page, choose a .pcap or .pcapng file and press 'Analyze PCAP', or press "
                "'Load Demo PCAP' for the built-in demo. 'New Analysis' starts over.", "other")
    if has(r"\b(simulat\w*|forecaster|what[- ]if)\b"):
        return ("On the Attack Path Forecaster page, set the horizon with the K slider and press 'Start simulation'. "
                "Then 'Next step' or 'Auto play'; 'Previous' and 'Reset' go back. It is a simulation only.", "other")
    if has(r"\b(live|monitoring|session|demo traffic)\b") and has(r"\b(start|stop|reset|begin|end|run)\b"):
        return ("On the Live Monitoring page, choose the traffic mode and time window, then press 'Start Live Demo'. "
                "'Stop' ends the run; 'Reset' clears the session and its entities.", "other")
    return None


def _system_pages(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """Admin dashboard and System Health show fixed sample values, which the model presents as measurements."""
    y = f.system
    if y is None or "system" not in s.want:
        return None
    note = "These are fixed sample values, not live measurements."
    low = q.lower()
    if re.search(r"\b(live|real)\b.*\b(measurement|value|reading|number|figure|data)", low):
        return (f"No. {note[0].upper()}{note[1:]}", "other")
    if re.search(r"\b(users?|accounts?|analysts?|reports?|models?|benchmark)\b", low):
        return None
    if re.search(r"\b(degraded|down|unhealthy|failing|broken)\b|\bservices?\b.*\bhealth|\bsystem\b.*\b(health\w*|ok|okay|status)\b", low):
        lines = []
        pairs = [x.rsplit(" ", 1) for x in y.services if " " in x]
        bad = [name for name, state in pairs if state != "Healthy"]
        if pairs:
            lines.append(f"System Health page: {', '.join(bad)} shown as Degraded; the other {len(pairs) - len(bad)} "
                         "services Healthy." if bad else f"System Health page: all {len(pairs)} services Healthy.")
        card = [x for x in y.dashboard if x.startswith(("System Status card", "Core services"))]
        if card:
            lines.append("Admin Dashboard page: " + "; ".join(card) + ".")
        if lines:
            return ("\n".join([*lines, note]), "other")
        return None
    if ACTION_Q.search(q):
        return (f"There is nothing to act on from these pages. {note} System Health offers no control beyond "
                "'Refresh Status'.", "other")
    return None


def _not_in_capture(f: "SessionFacts", q: str, s: Scope) -> Answer:
    if (f.pcap is None or not s.ips or s.live_asked or not s.forensic_ctx
            or not all(in_live(f, ip) and not in_pcap(f, ip) for ip in s.ips)):
        return None
    ips = ", ".join(s.ips)
    return (f"{ips} is not in the analysed capture. It does appear in the live session, which is kept separate. "
            f"Ask about it as live, for example: what is {s.ips[0]} doing live?", "forensic")


def _report_mentions(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """'What does the report say about X' when the report never mentions X."""
    d = s.report
    if (d is None or not s.ips or not d.hosts or not ("reports" in s.want)
            or not re.search(r"\breports?\b|\b(say|says|mention\w*)\b", q, re.IGNORECASE)):
        return None
    missing = [ip for ip in s.ips if ip not in d.hosts]
    if len(missing) != len(s.ips):
        return None
    lines = [f"The {d.title} ({d.type} report, {d.generated}) does not mention {', '.join(missing)}."]
    others = [o.title for o in f.report_details if o.id != d.id and any(ip in o.hosts for ip in missing)]
    if others:
        lines.append(f"It is mentioned in: {', '.join(others)}.")
    area = {"historical": "forensic", "live": "live"}.get(d.type, "other")
    return ("\n".join(lines), area)


_NEXT_STAGE_Q = re.compile(r"\bnext (stage|target|host|move|attack)\b|\bforecast\w*\b|\bpredict\w*\b|"
                           r"\b(happens?|comes?) next\b|\bwill (the attacker|it|they) do next\b", re.IGNORECASE)


def _no_alerts_in_capture(f: "SessionFacts", q: str, s: Scope) -> Answer:
    if (not s.forensic_ctx or s.live_asked or "reports" in s.want or f.named_alerts or f.unknown_alert_ids
            or not (re.search(r"\balerts?\b", q, re.IGNORECASE) or _NEXT_STAGE_Q.search(q))
            or re.search(r"\b(model|benchmark|lstm)\b", q, re.IGNORECASE)):
        return None
    return ("Alerts and next-stage forecasts belong to the live session; an analysed capture has neither. "
            "Ask about live alerts or the live forecast.", "forensic")


def _item_actions(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """'What should I do about this / about X': that item's own recommended actions, word for word.
    Asked to describe one item, the model leaves them out."""
    if not ACTION_Q.search(q) or COMPARE_Q.search(q) or {"simulation", "reports", "benchmark"} & set(s.want):
        return None
    kind, host = pick_item(f, q, "alerts" in s.want) if not s.ips else ("", "")
    if not kind and len(s.ips) == 1:
        kind, host = "host", s.ips[0]
    if kind == "alert":
        return None                                  # the alert's own actions are in the facts the model gets
    blocks = []
    for area in _areas(f, s):
        acts = _acts(f, area)
        if kind == "activity":
            own = [a for a in acts if a.id == f.open.activity_id]
        elif kind == "host":
            own = [a for a in acts if host in a.sources or host in a.targets]
        else:
            return None
        ids = {a.id for a in own}
        rows = [r for r in (f.pcap.actions if area == "forensic" else f.actions) if ids & set(r.activities)]
        if not rows:
            continue
        subject = f"{own[0].id} ({own[0].label}, {own[0].severity})" if kind == "activity" else host
        blocks.append("\n".join([f"For {subject} in the {AREA_NAME[area]}, in order:",
                                 *[f"{i}. [{r.priority}] {r.action}" for i, r in enumerate(rows[:5], 1)]]) + _demo(f, area))
    return ("\n".join(blocks), s.area) if blocks else None


_OUT_DATA_Q = re.compile(
    r"\bexfiltrat\w*|\b(data|information|files?)\b.{0,40}\b(upload\w*|sent|sending|left|leav\w*|transferr\w*|stol\w*|leak\w*)\b|"
    r"\b(upload\w*|sent|send|sending|transferr\w*|stol\w*|leak\w*)\b.{0,20}\b(data|information)\b", re.IGNORECASE)


def _transfer_row(a: "ActivityFacts") -> str:
    size = f", {a.bytes:,} bytes" if a.bytes else ""
    port = f" (port {a.ports[0]})" if a.ports else ""
    return f"- {', '.join(a.sources)} -> {', '.join(a.targets)}{port}{size} ({a.id}, {a.severity})"


def _outbound_data(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """'Was any data uploaded?' is answered by the outbound-transfer activities and nothing else."""
    if not _OUT_DATA_Q.search(q) or ACTION_Q.search(q) or {"simulation", "reports", "benchmark"} & set(s.want):
        return None
    host = s.ips[0] if len(s.ips) == 1 else pick_item(f, q, False)[1]
    blocks = []
    for area in _areas(f, s):
        moved = [a for a in _acts(f, area) if a.category == "data_transfer"
                 and (not host or host in a.sources or host in a.targets)]
        own = [a for a in moved if not _stays_inside(a)]
        inside = [a for a in moved if _stays_inside(a)]
        lines = [f"Possible data exfiltration in the {AREA_NAME[area]}:" if own else
                 f"No outbound data transfer (possible exfiltration){f' involving {host}' if host else ''} "
                 f"was observed in the {AREA_NAME[area]}."]
        lines += [_transfer_row(a) for a in own]
        if inside:
            lines += ["Data moved between internal hosts (staging, not exfiltration):",
                      *[_transfer_row(a) for a in inside]]
        if not moved:
            blocks.append(lines[0])
            continue
        if re.search(r"\bfiles?\b", q, re.IGNORECASE):
            lines.append("Which files or what content was in the transfer cannot be seen from this analysis.")
        blocks.append("\n".join(lines) + _demo(f, area))
    return ("\n".join(blocks), s.area) if blocks else None


_KINDS = ((r"brute[- ]?force|credential|password", ("auth_probe", "auth_success"), "brute-force"),
          (r"port ?scan|\bscans?\b", ("port_scan",), "port-scan"), (r"flood|burst|\bd?dos\b", ("traffic_flood",), "traffic-burst"),
          (r"lateral", ("lateral_movement",), "lateral-movement"), (r"exfil|transfer", ("data_transfer",), "data-transfer"),
          (r"recon|icmp|ping", ("icmp_recon",), "reconnaissance"))


def _row(a: "ActivityFacts") -> str:
    ports = f"; ports {', '.join(map(str, a.ports[:8]))}" if a.ports else ""
    return (f"- {a.id} {a.label} ({a.severity}): {', '.join(a.sources)} -> {', '.join(a.targets)}{ports}; "
            f"{a.event_count:,} events")


def _compare_activities(f: "SessionFacts", q: str, area: str) -> Answer:
    """Two named activities, or the activities of one kind. With only one, say so: the model compares it
    with itself."""
    acts = _acts(f, area)
    ids = {x.upper() for x in re.findall(r"\b[A-Z]{2,5}-\d{1,6}\b", q, re.IGNORECASE)}
    if ids:
        own = [a for a in acts if a.id in ids]
        return ("\n".join(_row(a) for a in own) + _demo(f, area), area) if len(own) > 1 else None
    if not re.search(r"\b(activit\w+|attacks?|attempts|two|both|scans|bursts|transfers)\b", q, re.IGNORECASE):
        return None
    for pattern, categories, name in _KINDS:
        if re.search(pattern, q, re.IGNORECASE):
            own = [a for a in acts if a.category in categories]
            if not own:
                return (f"There is no {name} activity in the {AREA_NAME[area]} to compare.", area)
            head = (f"There is only one {name} activity in the {AREA_NAME[area]}, so there is nothing to compare it with:"
                    if len(own) == 1 else f"{len(own)} {name} activities in the {AREA_NAME[area]}:")
            return ("\n".join([head, *[_row(a) for a in own]]) + _demo(f, area), area)
    return None


def _only_alerts(f: "SessionFacts", s: Scope) -> bool:
    """The live session holds no activity but there are alerts: "nothing observed" would be false."""
    return "live" in s.want and not f.activities and bool(f.alert_counts)


def _kind_exists(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """'Were there brute force attempts (from X)?' Asked about an address with none, the model answers no
    for everyone."""
    if (not re.match(r"\s*((were|was|is|are) there\b|any\b)", q, re.IGNORECASE) or ACTION_Q.search(q)
            or {"reports", "benchmark", "simulation"} & set(s.want)):
        return None
    found = next(((c, n) for pattern, c, n in _KINDS if re.search(pattern, q, re.IGNORECASE)), None)
    if found is None:
        return None
    categories, name = found
    if _only_alerts(f, s):
        return None
    blocks = []
    for area in _areas(f, s):
        own = [a for a in _acts(f, area) if a.category in categories]
        mine = [a for a in own if set(s.ips) & {*a.sources, *a.targets}] if s.ips else own
        label = AREA_NAME[area]
        if mine:
            lines = [f"Yes, {name} activity was observed in the {label}:", *[_row(a) for a in mine]]
        elif own:
            lines = [f"None involving {', '.join(s.ips)}. Other {name} activity in the {label}:", *[_row(a) for a in own]]
        else:
            lines = [f"No {name} activity was observed in the {label}."]
        blocks.append("\n".join(lines) + _demo(f, area))
    return ("\n".join(blocks), s.area) if blocks else None


def _compare(f: "SessionFacts", q: str, s: Scope) -> Answer:
    if not COMPARE_Q.search(q) or "benchmark" in s.want:
        return None
    areas = _areas(f, s)
    if len(areas) == 1 and not s.ips:
        out = _compare_activities(f, q, areas[0])
        if out:
            return out
    if len(s.ips) >= 2:
        blocks = []
        for ip in s.ips[:3]:
            for area in areas:
                acts = [a for a in _acts(f, area) if ip in a.sources or ip in a.targets]
                if acts:
                    blocks.append("\n".join([f"{ip} in the {AREA_NAME[area]}: {host_summary(ip, _acts(f, area))[10:]}",
                                             *[host_role(ip, a) for a in acts]]) + _demo(f, area))
        return ("\n".join(blocks), s.area) if blocks else None
    if s.live_asked and len(areas) == 2 and not s.ips:
        p = f.pcap
        lines = [f"Analysed capture{' (demo)' if p.demo else ''}: {p.activity_count} suspicious activities.",
                 *side_lines(p.activities, p.sides)]
        if p.stages:
            lines.append(f"Stages: {', '.join(p.stages)}")
        if f.activities:
            lines.append(f"Live demo/replay session ({'running' if f.running else 'stopped'}): "
                         f"{f.activity_count or len(f.activities)} suspicious activities.")
            lines += side_lines(f.activities, f.sides)
            if f.observed_stages:
                lines.append(f"Stages: {', '.join(f.observed_stages)}")
        else:
            lines.append("Live demo/replay session: no suspicious activity.")
        hosts = [{x for a in acts for x in (*a.sources, *a.targets)} for acts in (p.activities, f.activities)]
        both = sorted(hosts[0] & hosts[1])
        lines.append(f"Hosts in both: {', '.join(both)}" if both else "The two share no host.")
        return ("\n".join(lines), "both")
    if len(areas) == 1 and re.search(r"\b(sources|attackers)\b", q, re.IGNORECASE):
        acts = _acts(f, areas[0])
        sources = list(dict.fromkeys(ip for a in acts for ip in a.sources))[:4]
        if len(sources) < 2:
            return None
        lines = [f"Sources of suspicious activity in the {AREA_NAME[areas[0]]}:"]
        for ip in sources:
            own = [a for a in acts if ip in a.sources]
            lines.append(f"- {ip}: " + "; ".join(f"{a.label} -> {', '.join(a.targets)} ({a.severity})" for a in own))
        return ("\n".join(lines) + _demo(f, areas[0]), areas[0])
    return None


_HOST_DOING_Q = re.compile(r"\bwhat\b.*\b(doing|up to|done|did)\b", re.IGNORECASE)
_HOST_ROLE_WORD = re.compile(r"\b(attacker|victim|malicious|safe|infected|compromised|attacking|attacked)\b", re.IGNORECASE)


def _host_role_question(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """'Is this host the attacker?' and 'what is X doing?': the model inverts attacker and victim, and leaves
    out activities (the critical one included)."""
    yes_no = re.match(r"\s*(is|was|are|does|did|has)\b", q, re.IGNORECASE) and _HOST_ROLE_WORD.search(q)
    if not yes_no and (not _HOST_DOING_Q.search(q) or ACTION_Q.search(q)
                       or {"simulation", "reports", "benchmark"} & set(s.want)):
        return None
    if len(s.ips) == 1:
        ip = s.ips[0]
    elif not s.ips:
        kind, ip = pick_item(f, q, "alerts" in s.want)
        if kind != "host":
            return None
    else:
        return None
    areas = [a for a in _areas(f, s) if any(ip in x.sources or ip in x.targets for x in _acts(f, a))]
    if not areas:
        where = " or the ".join(AREA_NAME[a] for a in _areas(f, s))
        return (f"{ip} has no suspicious activity listed in the {where}.", s.area) if where else None
    lines = []
    for area in areas:
        acts = _acts(f, area)
        own = [a for a in acts if ip in a.sources or ip in a.targets]
        lines.append(f"In the {AREA_NAME[area]}: {host_summary(ip, acts)[10:]}")
        lines += [host_role(ip, a) for a in own]
        if not any(a.category == "auth_success" and ip in (*a.sources, *a.targets) for a in own):
            lines.append("No successful login involving it was observed.")
        lines[-1] += _demo(f, area)
    return ("\n".join(lines), s.area)


_GOT_IN_Q = re.compile(r"\b(get|got|gets|gain\w*) (in\b|into|access)|\bbreach(ed)?\b|\bcompromised\b|\bsucce(ed|eded|ssful)\b|"
                       r"\bsuccessfully\b|\blog(ged)? ?in\b|\bbroke in\b|\bhacked\b", re.IGNORECASE)


def _got_in(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """'Did the attacker get in?' — the model says yes without any successful login in the data."""
    if (not re.match(r"\s*(did|has|have|was|were|is|are|which|what hosts?|any)\b", q, re.IGNORECASE)
            or not _GOT_IN_Q.search(q) or ACTION_Q.search(q) or s.ips or re.search(r"\d+\.\d+\.\d+\.\d+", q)
            or "simulation" in s.want or "reports" in s.want or "benchmark" in s.want):
        return None
    if _only_alerts(f, s):
        return None
    blocks = []
    for area in _areas(f, s):
        acts, label = _acts(f, area), AREA_NAME[area]
        if not acts:
            blocks.append(f"No suspicious activity in the {label}, so nothing shows a compromise.")
            continue
        wins = [a for a in acts if a.category == "auth_success"]
        if wins:
            lines = [f"Yes, in the {label}:", *key_events(wins)]
        else:
            lines = [f"Unconfirmed. No successful login was observed in the {label}, so there is no evidence that "
                     "the attacker logged in to any host."]
        events = key_events([a for a in acts if a.category != "auth_success"])
        if events:
            lines += ["What was observed:", *events[:5]]
        sources = {ip for a in acts if a.category not in OUTBOUND for ip in a.sources}
        pivots = sorted(sources & {ip for a in acts if a.category not in OUTBOUND for ip in a.targets})
        if pivots and not wins:
            lines.append(f"{', '.join(pivots)} was attacked and then attacked others, a sign it may be compromised: "
                         "check its logins.")
        blocks.append("\n".join(lines) + _demo(f, area))
    return ("\n".join(blocks), s.area) if blocks else None


_ORDER_Q = re.compile(r"\b(happened|came|occurred|started|seen) first\b|\btimeline\b|\bstep[ -]by[ -]step\b|"
                      r"\bhow did\b.*\b(start|begin)\b|"
                      r"\bin (what |which |time )?order\b|\bsequence\b|\bwhat was the first\b|"
                      # "what happened" too: told freely, the model credits one host's actions to another
                      r"\bwhat('?s| has| had)? (happened|happening|going on)\b(?! (to|on|with))|"
                      r"\bwhat is (happening|going on)\b(?! (to|on|with))|"
                      r"\bsummari[sz]e (this|the) (capture|pcap|attack|incident|session)\b", re.IGNORECASE)


def _duration(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """'How long did it last?': the model rounds the capture's start and end times."""
    p = f.pcap
    if (p is None or "forensic" not in _areas(f, s) or s.live_asked or "reports" in s.want or "simulation" in s.want
            or not re.search(r"\bhow long\b.*\b(attack|capture|pcap|last)\w*", q, re.IGNORECASE)):
        return None
    minutes, seconds = divmod(p.totals.duration_seconds, 60)
    length = f"{minutes} min {seconds} s" if minutes else f"{seconds} s"
    lines = [f"The analysed capture covers {length}{f' ({p.captured})' if p.captured else ''}."]
    if p.timeline:
        lines.append(f"The first suspicious activity starts at {p.timeline[0][:8]} and the last one listed starts at "
                     f"{p.timeline[-1][:8]} (local time).")
    return ("\n".join(lines) + _demo(f, "forensic"), "forensic")


def _timeline(f: "SessionFacts", q: str, s: Scope) -> Answer:
    if not _ORDER_Q.search(q) or ACTION_Q.search(q) or "simulation" in s.want or "reports" in s.want:
        return None
    blocks = []
    for area in _areas(f, s):
        rows = f.pcap.timeline if area == "forensic" else f.timeline
        total = f.pcap.activity_count if area == "forensic" else (f.activity_count or len(f.activities))
        if not rows:
            continue
        head = f"In the {AREA_NAME[area]}, in time order (local time)"
        head += f" (first {len(rows)} of {total}):" if total > len(rows) else ":"
        lines = [head, *[f"{i}. {row}" for i, row in enumerate(rows, 1)]]
        if not any(a.category == "auth_success" for a in _acts(f, area)):
            lines.append("No successful login was observed.")
        blocks.append("\n".join(lines) + _demo(f, area))
    return ("\n".join(blocks), s.area) if blocks else None


def _blocked(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """'Has anything been blocked?' The model says yes, because an action to block is recommended."""
    if (not re.match(r"\s*(has|have|was|were|is|are|did)\b", q, re.IGNORECASE) or "simulation" in s.want
            or not re.search(r"\b(blocked|isolated|quarantined|contained|mitigated|block (it|them|anything))\b", q, re.IGNORECASE)):
        return None
    return ("No. NEXTRACE AI does not block or isolate anything: it detects and recommends. Whether someone blocked "
            "it elsewhere (firewall, endpoint tools) is not known here.", "other")


def _ongoing(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """A capture is over; the model calls its activities 'still ongoing'."""
    if (f.pcap is None or _areas(f, s) != ["forensic"] or "reports" in s.want
            or not re.search(r"\bstill\b|\bongoing\b|\bfinished\b|\bover yet\b|\bstopped\b", q, re.IGNORECASE)):
        return None
    span = f" It covers {f.pcap.captured}." if f.pcap.captured else ""
    return (f"Nothing in an analysed capture is ongoing: it is a file of past traffic.{span} It cannot show whether "
            "the hosts are still active; for that, ask about the live session." + _demo(f, "forensic"), "forensic")


_INTERNAL = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8",
                                               "169.254.0.0/16", "fc00::/7", "fe80::/10", "::1/128")]


def _internal(ip: str) -> bool:
    address = ipaddress.ip_network(ip, strict=False).network_address
    return any(address.version == n.version and address in n for n in _INTERNAL)


def _stays_inside(a: "ActivityFacts") -> bool:
    return bool(a.targets) and all(t != "multiple_targets" and _internal(t) for t in a.targets)


def _internal_external(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """Private or public is a matter of the address, which the model gets wrong."""
    if (not re.search(r"\b(internal|external|public|private)\b", q, re.IGNORECASE) or {"reports", "benchmark"} & set(s.want)
            or not re.search(r"\b(hosts?|ips?|addresses|attackers?|sources?|victims?|it|this|these|they)\b|\d\.\d|::", q,
                             re.IGNORECASE) or _OUT_DATA_Q.search(q)):
        return None
    asked = s.ips or ([f.open.host] if f.open.host and ITEM_REF.search(q) else [])
    blocks = []
    for area in _areas(f, s):
        hosts = list(dict.fromkeys(x for a in _acts(f, area) for x in (*a.sources, *a.targets) if x != "multiple_targets"))
        if asked:
            hosts = [h for h in hosts if h in asked]
        inside = [h for h in hosts if _internal(h)]
        outside = [h for h in hosts if not _internal(h)]
        if hosts:
            blocks.append("\n".join(x for x in (
                f"Hosts in the suspicious activity of the {AREA_NAME[area]}, by address range:",
                f"- Internal (private range): {capped(inside[:10], len(inside))}" if inside else "",
                f"- External (public range): {capped(outside[:10], len(outside))}" if outside else "") if x))
    return ("\n".join(blocks), s.area) if blocks else None


def _ports(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """'Which ports were scanned?' The model lists every port it can see, whatever happened on it."""
    if (not re.search(r"\b(which|what)\b.*\bports?\b", q, re.IGNORECASE) or ACTION_Q.search(q)
            or {"reports", "benchmark", "simulation"} & set(s.want)):
        return None
    scan = re.search(r"\bscan\w*", q, re.IGNORECASE)
    blocks = []
    for area in _areas(f, s):
        own = [a for a in _acts(f, area) if a.ports and (not scan or a.category == "port_scan")
               and (not s.ips or set(s.ips) & {*a.sources, *a.targets})]
        if own:
            lines = [f"- {', '.join(map(str, a.ports[:20]))}: {a.label}, {', '.join(a.sources)} -> {', '.join(a.targets)}"
                     for a in own]
            blocks.append("\n".join([f"Ports {'scanned' if scan else 'involved'} in the {AREA_NAME[area]}:", *lines])
                          + _demo(f, area))
        elif scan:
            blocks.append(f"No port scan was observed in the {AREA_NAME[area]}.")
    return ("\n".join(blocks), s.area) if blocks else None


def _false_positive(f: "SessionFacts", q: str, s: Scope) -> Answer:
    if (not re.search(r"\bfalse[- ](positive|alarm)\b", q, re.IGNORECASE) or "benchmark" in s.want
            or re.search(r"\brate\b", q, re.IGNORECASE)):
        return None
    return ("That cannot be told from here: activities are flagged by detection rules and nothing in the app confirms "
            "them. Check the hosts' own logs and whether the traffic was expected.", "other")


_ABOUT_IT_Q = re.compile(r"\b(about|explain|fix|close|resolve|handle) (it|that|this)\b|\bthat one\b|\bis it (serious|bad|open|resolved)\b",
                         re.IGNORECASE)


def _which_alert(f: "SessionFacts", q: str) -> Answer:
    """'What do I do about it?' after several alerts: told to ask which, the model picks one or makes up steps."""
    if not f.unclear_alert_ids or f.open_alert is not None or not (_ABOUT_IT_Q.search(q) or ACTION_Q.search(q)):
        return None
    return (f"Which alert do you mean? My last answer named {', '.join(f.unclear_alert_ids)}. Give me one id.", "live")


# Only questions about remaining work: "which alert came in first?" or "anything about DNS?" are not.
_LEFT_Q = re.compile(r"\b(left|remaining|outstanding|pending|waiting|to do|dealt with|still open)\b|"
                     r"\b(work on|do|handle|check|tackle) (next|first)\b|\bwhat(\'s| is)? next\b|"
                     r"\b(are|am) (we|i) (all )?(done|finished|clear)\b|\bany (open|unresolved)\b", re.IGNORECASE)


def _all_resolved(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """With every alert resolved, asked what is left or next, the model says work remains."""
    total = sum(f.alert_counts.values())
    if (not total or f.alert_counts.get("RESOLVED") != total or "alerts" not in s.want or "live" in s.want
            or f.asked_alerts or f.unknown_alert_ids or f.open_alert is not None or s.ips or not _LEFT_Q.search(q)
            or {"reports", "benchmark", "simulation", "forensic"} & set(s.want)):
        return None
    return (f"All {total} alerts are resolved; nothing is waiting. The app does not record whether the recommended "
            "actions were carried out.", "live")


def _no_alert_open(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """'What does this alert mean?' with none open: the model picks one itself and then describes it wrongly."""
    if (f.page != "Alerts" or f.open_alert is not None or f.named_alerts or s.follow_up or not f.alerts
            or not re.search(r"\bthis (alert|one)\b|\bthis (mean|doing)\b", q, re.IGNORECASE)):
        return None
    top = next((a for a in f.alerts if a.status != "RESOLVED"), f.alerts[0])
    return (f"No alert is open, so I cannot tell which one you mean. Open one in the table or give me its id, for "
            f"example {top.id} ({top.severity} {top.title}), the first one to handle.", "live")


def _no_simulation(f: "SessionFacts", q: str, s: Scope) -> Answer:
    y = f.simulation
    if ("simulation" not in s.want or s.live_asked or (y is not None and (y.status != "idle" or y.steps))
            or not re.search(r"\b(attacker|victim|target|block\w*|first|should|show\w*|compromised|happen\w*|path|step)\b",
                             q, re.IGNORECASE)):
        return None
    lines = ["No simulation has been run yet. On the Attack Path Forecaster page, set the horizon with the K slider "
             "and press 'Start simulation', then 'Next step' or 'Auto play'."]
    if re.search(r"\b(attacker|victim|target|compromised)\b", q, re.IGNORECASE):
        ap = f.attack_path
        if ap and (ap.attacker or ap.victim):
            lines.append(f"In the live demo/replay session (not a simulation): attacker {ap.attacker or 'unknown'}, "
                         f"victim {ap.victim or 'unknown'}.")
        elif f.activities:
            lines += ["In the live demo/replay session (not a simulation):", *side_lines(f.activities, f.sides)]
        else:
            lines.append("The live session shows no attack either.")
    return ("\n".join(lines), "other")


_METRIC_PATTERNS = (("fpr", r"false[- ]positive|\bfpr\b", "FPR"), ("pr_auc", r"\bpr[- ]?auc\b", "PR-AUC"),
                    ("roc_auc", r"\broc\b|(?<!pr[- ])\bauc\b", "ROC-AUC"), ("f1", r"\bf1\b|\bf[- ]score\b", "F1"),
                    ("accuracy", r"\baccura\w*", "accuracy"), ("precision", r"\bprecision\b", "precision"),
                    ("recall", r"\brecall\b", "recall"))


def _score(key: str, value: float) -> str:
    return f"{value:.3f}" if key.endswith("_auc") else f"{value:.1f}%"


def _benchmark(f: "SessionFacts", q: str, s: Scope) -> Answer:
    """Numbers and rankings are looked up: the model misreads the table and drops the task they belong to."""
    b = f.benchmark
    low = q.lower()
    if (b is None or not b.rows or "benchmark" not in s.want
            or not (f.page == "Model Benchmark"
                    or re.search(r"benchmark|lstm|transformer|logistic|\bf1\b|auc|\bfpr\b|false[- ]positive", low))):
        return None
    if re.search(r"\b(live|running|real[- ]time)\b.*\b(forecast|predict|app|lstm|model)|\bapp\b.*\buses?\b", low):
        return ("No. The live forecast in the running app is rule-based. The models on the Model Benchmark page are "
                "offline research results.", "other")
    test = {t.name: [r for r in b.rows if r.task == t.name and r.split == "Test"] for t in b.tasks}
    split = "Validation" if "validation" in low else "Test"
    tasks = [t.name for t in b.tasks]
    if re.search(r"\b(10|ten) ?(s\b|sec)", low):
        tasks = [n for n in tasks if "10" in n] or tasks
    elif re.search(r"\b(5|five) flows?\b|next[- ]?5", low):
        tasks = [n for n in tasks if "5" in n] or tasks
    models = []
    if re.search(r"logistic|regression|\blr\b|baseline", low):
        models.append("Logistic Regression")
    if re.search(r"attention", low):
        models.append("LSTM + Attention")
    if re.search(r"simple lstm|plain lstm", low) or ("lstm" in low and "attention" not in low):
        models.append("Simple LSTM")
    if "lstm" in low and not re.search(r"attention|simple|plain", low):
        models.append("LSTM + Attention")           # "the LSTM" could be either one: give both
    if "transformer" in low:
        models.append("Transformer")
    metrics = [(k, label) for k, pattern, label in _METRIC_PATTERNS if re.search(pattern, low)]

    def row(task: str, model: str):
        return next((r for r in b.rows if r.task == task and r.model == model and r.split == split), None)

    def ranking() -> List[str]:
        out = []
        for name in tasks:
            if test.get(name):
                top = max(test[name], key=lambda r: r.pr_auc)
                out.append(f"- {name}: {top.model} ranks best (test PR-AUC {top.pr_auc:.3f})")
        return out

    selected = f"Selected model: {b.selected}" + (f", because it has {b.reason}." if b.reason else ".")

    def rows_of(model: str, label_split: str) -> str:
        return "; ".join(f"{n}: PR-AUC {r.pr_auc:.3f}, F1 {r.f1:.1f}%" for n in tasks
                         for r in b.rows if r.task == n and r.model == model and r.split == label_split)

    if re.search(r"\bplanned\b|\bcoming next\b|\bfuture (models?|work)\b", low) and b.planned:
        return (f"Planned, not yet benchmarked: {', '.join(b.planned)}.", "other")
    if re.search(r"\boverfit", low):
        out = [f"- {m}, {sp}: {rows_of(m, sp)}" for m in (models or [b.selected]) for sp in ("Validation", "Test")]
        return ("\n".join(["The page does not measure overfitting. Validation and test are different, unseen attack days, "
                           "so a gap between them is not proof of it:", *out]), "other")
    if models and re.search(r"\bwhy\b.*\b(bad\w*|poor\w*|worse|worst|low\w*|fail\w*|weak\w*|perform\w*)", low):
        out = [f"- {m}: {rows_of(m, 'Test')}" for m in models]
        return ("\n".join(["The page does not say why. Its figures on the unseen test day:", *out, *ranking()]), "other")
    if re.search(r"\b(good enough|reliable|trust\w*|production[- ]ready)\b", low):
        notes = [f"- {t.name}: {t.note}" for t in b.tasks if t.name in tasks and t.note]
        return ("\n".join(["These are research results; the live app does not use these models.",
                           f"{b.selected} on the unseen test day: {rows_of(b.selected, 'Test')}.",
                           "How to read them:", *notes]), "other")
    if re.search(r"\bwhy\b.*\b(select|chos|choose|picked|used)", low):
        rows = [f"- {n}: " + "; ".join(f"{r.model} {r.pr_auc:.3f}" for r in sorted(test[n], key=lambda r: -r.pr_auc))
                for n in tasks if test.get(n)]
        return ("\n".join([selected, "Test PR-AUC (ranking quality, higher is better):", *rows]), "other")
    want_best = re.search(r"\b(lowest|highest|best|worst|top|most|least|which model|who wins|winner)\b", low)
    if metrics and want_best and len(models) < 2:
        out = []
        for key, label in metrics:
            for name in tasks:
                rows = [r for r in b.rows if r.task == name and r.split == split]
                if not rows:
                    continue
                low_is_good = key == "fpr"
                if re.search(r"\blowest\b|\bleast\b", low):
                    pick, word = min, "lowest"
                elif re.search(r"\bhighest\b|\bmost\b", low):
                    pick, word = max, "highest"
                elif "worst" in low:
                    pick, word = (max if low_is_good else min), "worst"
                else:
                    pick, word = (min if low_is_good else max), "best"
                r = pick(rows, key=lambda x: getattr(x, key))
                out.append(f"- {name}: {word} {label} is {r.model}, {_score(key, getattr(r, key))}")
        return ("\n".join([f"{split} split:", *out]), "other") if out else None
    if models and (metrics or COMPARE_Q.search(q) or len(models) > 1):
        keys = metrics or [("f1", "F1"), ("precision", "precision"), ("recall", "recall"), ("fpr", "FPR"), ("pr_auc", "PR-AUC")]
        out = []
        for name in tasks:
            for model in models:
                r = row(name, model)
                if r:
                    out.append(f"- {name}, {model}: " + ", ".join(f"{label} {_score(k, getattr(r, k))}" for k, label in keys))
        return ("\n".join([f"{split} split:", *out]), "other") if out else None
    if re.search(r"\b(performed|performs|best|winner|wins|top model|better)\b", low) and not metrics:
        return ("\n".join([*ranking(), selected]), "other")
    if re.search(r"\bmetrics?\b.*\bmean|\bmean\w*\b.*\bmetrics?\b|what do (these|the) (numbers|figures|metrics|scores)", low):
        chance = [f"- {t.name}: {t.target}; positive in {t.positive_test} of test windows" for t in b.tasks]
        return ("\n".join([
            "- Accuracy: windows classified right", "- Precision: alerts that were real attacks",
            "- Recall: attacks that were caught", "- F1: balance of precision and recall",
            "- FPR: benign windows wrongly alerted (lower is better)",
            "- ROC-AUC, PR-AUC: ranking quality over all thresholds",
            "PR-AUC by chance equals the share of positive windows:", *chance]), "other")
    if re.match(r"\s*(explain|what is|what's|describe|summari[sz]e)( me)? (this|these|the page|this page)\b", low) \
            or (f.page == "Model Benchmark" and ACTION_Q.search(q) and not models):
        return ("\n".join([
            f"This page shows offline research results on {b.dataset}: four models predicting attacks on an unseen "
            "test day.", *[f"- Task '{t.name}': {t.target}" for t in b.tasks],
            "Ranking by test PR-AUC:", *ranking(), selected,
            "The live forecast in the app is rule-based and does not use these models."]), "other")
    return None


_SOC_RULES = (_not_in_capture, _report_mentions, _no_alerts_in_capture, _blocked, _false_positive, _ongoing,
              _item_actions, _kind_exists, _compare, _host_role_question, _got_in, _internal_external, _outbound_data, _ports,
              _duration, _timeline, _all_resolved, _no_alert_open, _no_simulation)
# These read the activities of one session or capture. A question about alerts is about the alerts, which cover
# every run: it goes to the model with the alert figures.
_ACTIVITY_RULES = (_kind_exists, _compare, _host_role_question, _got_in, _internal_external, _outbound_data, _ports,
                   _timeline)


def direct_answer(f: "SessionFacts", question: str, s: Scope) -> Answer:
    """An answer computed from the facts, or None to ask the model."""
    which = _which_alert(f, question)
    if which:
        return which
    how = _how_to(f, question, s)
    if how:
        return how
    if HOW_Q.search(question):
        return None
    rules = (_SOC_RULES if f.role == "soc" else (_system_pages,)) + (_benchmark,)
    about_alerts = "alerts" in s.want and (f.named_alerts or re.search(r"\balerts?\b|\bALT-\d", question, re.IGNORECASE))
    if about_alerts:
        rules = tuple(r for r in rules if r not in _ACTIVITY_RULES)
    for rule in rules:
        out = rule(f, question, s)
        if out:
            return out
    return None
