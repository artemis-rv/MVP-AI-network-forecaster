"""
NEXTRACE AI — Local LLM (Ollama) client for the Investigation Assistant

Runs only on the analyst's own machine. Settings come from the process environment or from the
gitignored file nextrace-ai/.env.local, so the chosen model never ends up in the repository:

    OLLAMA_MODEL=llama3.2:3b          # required — the assistant says it is unavailable without it
    OLLAMA_URL=http://localhost:11434 # optional

Standard library only (no new dependency); every call is bounded by a timeout and never raises
past `chat()` — callers report the model as unavailable on any failure.
"""
from __future__ import annotations

import json
import logging
import os
import re
import urllib.error
import urllib.request
from pathlib import Path

logger = logging.getLogger(__name__)

_ENV_FILE = Path(__file__).resolve().parents[2] / ".env.local"
TIMEOUT_S = 150           # a cold first call loads the model into memory
MAX_ANSWER_CHARS = 3000
NUM_CTX = 4096            # context window: prompt and answer together
ANSWER_TOKENS = 500       # the answer may not grow past this (a small model can repeat itself)
_THINK = re.compile(r"<think>.*?</think>", re.DOTALL)   # reasoning models (deepseek-r1) emit this


def _file_settings() -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        for line in _ENV_FILE.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip().strip('"').strip("'")
    except OSError:
        pass
    return out


def settings() -> tuple[str, str]:
    """(base_url, model) — model is '' when the local LLM is not configured."""
    f = _file_settings()
    url = os.environ.get("OLLAMA_URL") or f.get("OLLAMA_URL") or "http://localhost:11434"
    model = os.environ.get("OLLAMA_MODEL") or f.get("OLLAMA_MODEL") or ""
    return url.rstrip("/"), model.strip()


def _local_only(url: str) -> bool:
    # The assistant sends session facts; keep them on this machine.
    return bool(re.match(r"^http://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$", url))


def status() -> dict:
    url, model = settings()
    if not model:
        return {"enabled": False, "model": None, "reason": "OLLAMA_MODEL not set"}
    if not _local_only(url):
        return {"enabled": False, "model": model, "reason": "OLLAMA_URL must be a localhost address"}
    try:
        with urllib.request.urlopen(f"{url}/api/tags", timeout=3) as resp:  # nosec — localhost only
            names = {m.get("name") for m in json.loads(resp.read().decode("utf-8")).get("models", [])}
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
        return {"enabled": False, "model": model, "reason": "Ollama is not running"}
    wanted = model if ":" in model else f"{model}:latest"
    if wanted not in names:
        return {"enabled": False, "model": model, "reason": f"model not pulled (ollama pull {model})"}
    return {"enabled": True, "model": model, "reason": None}


def chat(system: str, messages: list[dict[str, str]]) -> str | None:
    """Returns the model's answer, or None if the local LLM is unavailable."""
    url, model = settings()
    if not model or not _local_only(url):
        return None
    body = json.dumps({
        "model": model,
        "stream": False,
        "keep_alive": "15m",
        "options": {"temperature": 0.2, "num_ctx": NUM_CTX, "num_predict": ANSWER_TOKENS},
        "messages": [{"role": "system", "content": system}, *messages],
    }).encode("utf-8")
    req = urllib.request.Request(f"{url}/api/chat", data=body, method="POST",
                                 headers={"content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:  # nosec — localhost only
            data = json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        logger.warning("Local LLM unavailable (%s)", type(exc).__name__)
        return None
    text = _THINK.sub("", data.get("message", {}).get("content", "")).strip()
    return text[:MAX_ANSWER_CHARS] or None
