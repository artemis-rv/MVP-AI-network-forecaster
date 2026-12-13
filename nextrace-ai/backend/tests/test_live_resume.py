"""
Live Monitoring: Stop pauses the run, Start resumes it from the same point, only Reset clears it.
Covers LiveSession (benign generator) and ReplayRun (synthetic plan, no capture archive needed).
"""
import asyncio
import time
import unittest

from backend.replay.incident import ReplayRun
from backend.services.live_session import LiveSession


class ReplayRunPauseTest(unittest.TestCase):
    def _run(self) -> ReplayRun:
        run = ReplayRun("case001")
        run.plan = {
            "events": [{"offset": i * 0.05, "recorded_ts": 1000.0 + i, "n": i} for i in range(40)],
            "findings": [],
            "stats": {"replay_seconds": 2.0, "speed": 1.0, "replay_from": 1000.0},
        }
        run.begin()
        return run

    def test_paused_clock_releases_nothing_and_resume_continues_with_next_event(self):
        run = self._run()
        time.sleep(0.12)
        first = run.next_events()
        self.assertTrue(first)
        run.pause()
        frozen = run.elapsed()
        time.sleep(0.3)
        self.assertEqual(run.elapsed(), frozen)
        self.assertEqual(run.next_events(), [])
        self.assertEqual(run.status()["state"], "paused")
        run.resume()
        self.assertAlmostEqual(run.elapsed(), frozen, delta=0.02)   # the gap is skipped, not played
        time.sleep(0.12)
        second = run.next_events()
        self.assertTrue(second)
        self.assertEqual(second[0]["n"], first[-1]["n"] + 1)        # no gap, no repeat
        self.assertEqual(run.status()["state"], "playing")


class LiveSessionResumeTest(unittest.IsolatedAsyncioTestCase):
    async def test_stop_pauses_start_resumes_reset_clears(self):
        s = LiveSession("test-client")
        self.assertEqual(s.start("benign", 15), "started")
        await asyncio.sleep(0.6)
        start_time = s.start_time
        s.pause()
        paused = s.get_status()
        self.assertFalse(paused["running"])
        self.assertTrue(paused["paused"])
        self.assertGreater(paused["packet_count"], 0)
        self.assertTrue(paused["active_entities"])

        await asyncio.sleep(0.5)
        held = s.get_status()
        self.assertEqual(held["packet_count"], paused["packet_count"])     # nothing produced while paused
        self.assertEqual(held["active_seconds"], paused["active_seconds"])  # paused time is not traffic time

        self.assertEqual(s.start("benign", 15), "resumed")
        self.assertEqual(s.start_time, start_time)                          # same run
        self.assertGreaterEqual(s.get_status()["paused_total_seconds"], 0.45)
        await asyncio.sleep(0.6)
        resumed = s.get_status()
        self.assertGreater(resumed["packet_count"], paused["packet_count"])  # counters continue
        self.assertGreaterEqual(len(resumed["active_entities"]), len(paused["active_entities"]))
        self.assertEqual(s.start("benign", 15), "running")

        s.reset()
        cleared = s.get_status()
        self.assertEqual(cleared["packet_count"], 0)
        self.assertEqual(cleared["active_entities"], [])
        self.assertIsNone(cleared["start_time"])
        self.assertFalse(cleared["paused"])

        await asyncio.sleep(0.01)
        self.assertEqual(s.start("benign", 15), "started")                  # a new run after reset
        self.assertNotEqual(s.start_time, start_time)
        s.reset()

    async def test_resume_shifts_the_filling_window_past_the_gap(self):
        s = LiveSession("test-client-2")
        s.start("benign", 15)
        await asyncio.sleep(0.2)
        s.pause()
        window_start = s._window_start
        await asyncio.sleep(0.3)
        s.start("benign", 15)
        self.assertGreaterEqual((s._window_start - window_start).total_seconds(), 0.29)
        s.reset()


if __name__ == "__main__":
    unittest.main()
