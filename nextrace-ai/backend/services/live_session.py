"""
NEXTRACE AI — Live Session Service
Runs the packet generator as an asyncio background task,
accumulates events, computes temporal windows, and
broadcasts to registered WebSocket clients.

Each browser tab receives its own LiveSession instance via SessionManager,
keyed by an anonymous client_id UUID generated in the browser.

This session namespace is intentionally isolated from
historical-PCAP processing (see SRS §6 — Data Isolation).
"""
from __future__ import annotations

import asyncio
import copy
import json
import random
from datetime import datetime, timezone
from typing import Any, Optional

from backend.traffic.generator import generate_event
from backend.features.engineering import compute_temporal_state
from backend.forecasting.engine import RuleBasedForecastEngine

# ─── Type alias for WebSocket client queues ───────────────────
Queue = asyncio.Queue

# Partial temporal state is pushed this often inside a window, so the UI fills within ~1 s of Start
# instead of waiting for the first full window (15 s by default).
PARTIAL_TICK_SECONDS = 1.0
# A provisional forecast (on a copy of the engine) is shown this long after Start if none exists yet.
PROVISIONAL_FORECAST_AFTER = 3.0


class LiveSession:
    """Per-user live-demo session (one instance per browser tab via SessionManager)."""

    def __init__(self, session_id: str = "live_demo_001") -> None:
        self.session_id: str = session_id
        self.running: bool = False
        self.mode: str = "benign"
        self.window_seconds: int = 15
        self.start_time: Optional[datetime] = None

        # Rolling event buffer (current window)
        self._window_events: list[dict] = []
        self._window_start: Optional[datetime] = None

        # Lifetime totals
        self.packet_count: int = 0
        self.benign_count: int = 0
        self.suspicious_count: int = 0

        # Active entities (IP addresses seen)
        self._entity_set: set[str] = set()

        # WebSocket broadcast queue (one per connected client)
        self._client_queues: list[Queue] = []

        # Forecasting
        self._forecast_engine: RuleBasedForecastEngine = RuleBasedForecastEngine()
        self._current_forecast: dict = self._default_forecast()

        # Suspicious mode plays a real attack capture when one is installed; None = synthetic generator
        self._replay = None

        # Background tasks
        self._gen_task: Optional[asyncio.Task] = None
        self._window_task: Optional[asyncio.Task] = None

    # ─── Client management ────────────────────────────────────

    def register_client(self) -> Queue:
        q: Queue = asyncio.Queue(maxsize=500)
        self._client_queues.append(q)
        return q

    def unregister_client(self, q: Queue) -> None:
        self._client_queues = [c for c in self._client_queues if c is not q]

    def _broadcast(self, msg: dict) -> None:
        data = json.dumps(msg)
        for q in self._client_queues:
            try:
                q.put_nowait(data)
            except asyncio.QueueFull:
                pass  # Drop if client is too slow — never block the generator

    # ─── Start / Stop ─────────────────────────────────────────

    def start(self, mode: str, window_seconds: int) -> None:
        if self.running:
            return
        self.mode = mode
        self.window_seconds = max(5, min(window_seconds, 60))
        self.running = True
        self.start_time = datetime.now(timezone.utc)
        self._window_start = self.start_time
        self._window_events = []
        self.packet_count = 0
        self.benign_count = 0
        self.suspicious_count = 0
        self._entity_set = set()

        # Kick off async generator (or the attack capture, for suspicious mode) + window timer
        loop = asyncio.get_event_loop()
        from backend.replay.incident import ReplayRun, default_case
        case_id = default_case() if mode == "suspicious" else None
        if case_id:
            self._replay = ReplayRun(case_id)
            self._gen_task = loop.create_task(self._run_replay())
        else:
            self._replay = None
            self._gen_task = loop.create_task(self._run_generator())
        self._window_task = loop.create_task(self._run_window_timer())

    def stop(self) -> None:
        self.running = False
        if self._gen_task and not self._gen_task.done():
            self._gen_task.cancel()
        if self._window_task and not self._window_task.done():
            self._window_task.cancel()
        self._gen_task = None
        self._window_task = None
        self._replay = None
        # Reset counters and entities for clean slate
        self.packet_count = 0
        self.benign_count = 0
        self.suspicious_count = 0
        self._entity_set = set()
        self._window_events = []
        # Reset forecasting state for next session
        self._forecast_engine.reset()
        self._current_forecast = self._default_forecast()
        # Broadcast final session status + reset forecast
        self._broadcast_status()
        self._broadcast({"type": "forecast_update", "data": self._current_forecast})

    # ─── Generator loop ───────────────────────────────────────

    async def _run_generator(self) -> None:
        """Produce events rapidly to simulate continuous network traffic (20-100 pkts/sec)."""
        try:
            while self.running:
                # Variable rate: continuous and high volume
                delay = random.uniform(0.01, 0.05) if self.mode == "suspicious" else random.uniform(0.02, 0.08)
                await asyncio.sleep(delay)

                event = generate_event(self.mode)

                # Accumulate in window
                self._window_events.append(event)
                self.packet_count += 1
                if event["classification"] == "suspicious":
                    self.suspicious_count += 1
                else:
                    self.benign_count += 1

                # Track entities
                self._entity_set.add(event["src_ip"])
                self._entity_set.add(event["dst_ip"])

                # Broadcast individual packet event
                self._broadcast({"type": "packet_event", "data": event})

        except asyncio.CancelledError:
            pass

    async def _run_replay(self) -> None:
        """Play a recorded capture: events are released on the plan's compressed timeline."""
        from backend.replay.incident import get_plan
        run = self._replay
        try:
            self._broadcast_status()
            try:
                run.plan = await asyncio.to_thread(get_plan, run.case_id)
            except Exception as exc:
                run.error = str(exc)
                self._broadcast_status()
                return
            import time as _time
            run.started_at = _time.monotonic()
            self._window_start = datetime.now(timezone.utc)
            self._window_events = []
            last_status = 0.0
            last_reached = -1
            while self.running and self._replay is run:
                await asyncio.sleep(0.1)
                for event in run.next_events():
                    self._window_events.append(event)
                    self.packet_count += 1
                    if event["classification"] == "suspicious":
                        self.suspicious_count += 1
                    else:
                        self.benign_count += 1
                    self._entity_set.add(event["src_ip"])
                    self._entity_set.add(event["dst_ip"])
                    self._broadcast({"type": "packet_event", "data": event})
                reached = sum(1 for f in run.plan["findings"] if f["offset"] <= run.elapsed())
                if reached != last_reached:
                    last_reached = reached
                    self._current_forecast = run.forecast()
                    self._broadcast({"type": "forecast_update", "data": self._current_forecast})
                if run.elapsed() - last_status >= 1.0 or run.done:
                    last_status = run.elapsed()
                    self._broadcast_status()
                if run.done:
                    # Recording finished: hold the final state until the user stops the session.
                    self._broadcast({"type": "forecast_update", "data": run.forecast()})
                    break
        except asyncio.CancelledError:
            pass

    def _forecast_for(self, state: dict, events: list[dict], provisional: bool = False) -> dict:
        if self._replay is not None:
            return self._replay.forecast() if self._replay.plan else self._current_forecast
        engine = copy.deepcopy(self._forecast_engine) if provisional else self._forecast_engine
        return engine.predict(state, self.mode, self._observed_target(events))

    # ─── Temporal window timer ────────────────────────────────

    async def _run_window_timer(self) -> None:
        """Pushes a partial temporal state every second and the final state (plus forecast) per window."""
        provisional_sent = False
        try:
            while self.running:
                await asyncio.sleep(PARTIAL_TICK_SECONDS)
                if not self.running:
                    break

                now = datetime.now(timezone.utc)
                window_start = self._window_start or now
                elapsed = (now - window_start).total_seconds()

                if elapsed < self.window_seconds:
                    # Partial window: same features over the events seen so far, flagged as partial.
                    partial = compute_temporal_state(self._window_events[:], window_start, now, self.window_seconds)
                    partial["partial"] = True
                    partial["window_progress"] = round(min(1.0, elapsed / self.window_seconds), 3)
                    self._broadcast({"type": "temporal_state", "data": partial})

                    if not provisional_sent and elapsed >= PROVISIONAL_FORECAST_AFTER and self._window_events:
                        provisional_sent = True
                        self._broadcast_provisional_forecast(partial)
                    continue

                self._close_window(window_start, now)

        except asyncio.CancelledError:
            pass

    def _close_window(self, window_start: datetime, window_end: datetime) -> None:
        events_snapshot = self._window_events[:]
        state = compute_temporal_state(events_snapshot, window_start, window_end, self.window_seconds)
        state["partial"] = False
        state["window_progress"] = 1.0
        # Reset for next window
        self._window_events = []
        self._window_start = window_end

        self._broadcast({"type": "temporal_state", "data": state})

        # Alerts are raised by the frontend activity-grouping layer (one alert per grouped
        # activity, see src/lib/activityGrouping.ts) — not per packet or per window here.

        try:
            forecast = self._forecast_for(state, events_snapshot)
            self._current_forecast = forecast
            self._broadcast({"type": "forecast_update", "data": forecast})
        except Exception:
            pass  # Never let forecasting crash the generator loop

        self._broadcast_status()

    @staticmethod
    def _observed_target(events: list[dict]) -> Optional[str]:
        suspicious_dsts = [e["dst_ip"] for e in events if e.get("classification") == "suspicious"]
        return max(set(suspicious_dsts), key=suspicious_dsts.count) if suspicious_dsts else None

    def _broadcast_provisional_forecast(self, partial: dict) -> None:
        """Early forecast from the partial first window, computed on a copy so the real sequence is untouched."""
        try:
            forecast = dict(self._forecast_for(partial, self._window_events[:], provisional=True))
            forecast["provisional"] = True
            self._current_forecast = forecast
            self._broadcast({"type": "forecast_update", "data": forecast})
            self._broadcast_status()
        except Exception:
            pass

    def broadcast_alert(self, alert: dict) -> None:
        """Relay a grouped-activity alert (created via the alerts API) to all live clients."""
        self._broadcast({"type": "new_alert", "data": alert})

    # ─── Status helpers ───────────────────────────────────────

    def _broadcast_status(self) -> None:
        self._broadcast({"type": "session_status", "data": self.get_status()})

    def get_status(self) -> dict:
        return {
            "session_id":      self.session_id,
            "running":         self.running,
            "mode":            self.mode,
            "start_time":      self.start_time.isoformat().replace("+00:00", "") + "Z" if self.start_time else None,
            "packet_count":    self.packet_count,
            "benign_count":    self.benign_count,
            "suspicious_count": self.suspicious_count,
            "window_seconds":  self.window_seconds,
            "active_entities": list(self._entity_set),
            "replay":          self._replay.status() if self._replay is not None else None,
        }


    # ─── Default / placeholder forecast ──────────────────────────
    @staticmethod
    def _default_forecast() -> dict:
        """Returned when no session is active or engine has not run yet."""
        return {
            "current_stage":        "No Active Session",
            "predicted_next_stage": "N/A",
            "confidence":           0.0,
            "time_window":          "N/A",
            "target":               "N/A",
            "supporting_features": ["Start a live demo session to generate forecasts."],
            "feature_contributions": [],
            "state_sequence":        [],
            "is_benign":             True,
            "demo_label":           "Deterministic demo prediction — not a trained ML model",
            "stage_probabilities": [
                {"stage": "Reconnaissance",   "probability": 0.0},
                {"stage": "Initial Access",   "probability": 0.0},
                {"stage": "Lateral Movement", "probability": 0.0},
                {"stage": "Data Exfiltration","probability": 0.0},
            ],
        }

    def get_current_forecast(self) -> dict:
        return self._current_forecast


# ─── Backward-compat default instance (used by /api/forecast/current) ────────
# All live routes now get their session from SessionManager instead.
live_session = LiveSession()
