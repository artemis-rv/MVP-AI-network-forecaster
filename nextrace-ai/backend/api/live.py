"""NEXTRACE AI — Live Session REST API (per-user, keyed by X-Client-Id header)"""
from __future__ import annotations

from fastapi import APIRouter, Header, HTTPException

from backend.models.schemas import LiveStartRequest
from backend.services.session_manager import session_manager

router = APIRouter()

_VALID_MODES   = {"benign", "suspicious"}
_VALID_WINDOWS = {5, 10, 15, 30, 60}


def _require_client_id(client_id: str | None) -> str:
    """Validate and return the client_id from the X-Client-Id header."""
    if not client_id or len(client_id) > 128:
        raise HTTPException(
            status_code=400,
            detail="Missing or invalid X-Client-Id header. "
                   "Generate a UUID in the browser and send it with every request.",
        )
    return client_id


@router.get("/live/status")
async def live_status(x_client_id: str | None = Header(default=None)) -> dict:
    """Return the current live-session state for this client."""
    cid = _require_client_id(x_client_id)
    entry = await session_manager.get_or_create(cid)
    if entry is None:
        raise HTTPException(status_code=503, detail="Server at session capacity. Try again later.")
    return entry.session.get_status()


@router.post("/live/start")
async def live_start(body: LiveStartRequest, x_client_id: str | None = Header(default=None)) -> dict:
    """Start a new live run for this client, or resume the stopped (paused) one from where it stopped."""
    cid = _require_client_id(x_client_id)
    if body.mode not in _VALID_MODES:
        raise HTTPException(status_code=422, detail=f"Invalid mode '{body.mode}'. Use: {_VALID_MODES}")
    if body.window_seconds not in _VALID_WINDOWS:
        raise HTTPException(status_code=422, detail=f"Invalid window. Use: {sorted(_VALID_WINDOWS)}")

    entry = await session_manager.get_or_create(cid)
    if entry is None:
        raise HTTPException(status_code=503, detail="Server at session capacity. Try again later.")

    session = entry.session
    if session.running:
        return {"message": "Session already running", "result": "running", "status": session.get_status()}

    # A stopped run keeps its traffic mode and window until it is reset.
    if session.paused and (body.mode != session.mode or body.window_seconds != session.window_seconds):
        raise HTTPException(
            status_code=409,
            detail=(f"A stopped run exists ({session.mode}, {session.window_seconds}s window). "
                    "Start resumes it with the same settings; reset it to change mode or window."),
        )

    result = session.start(mode=body.mode, window_seconds=body.window_seconds)
    message = "Live demo session resumed" if result == "resumed" else "Live demo session started"
    return {"message": message, "result": result, "status": session.get_status()}


@router.post("/live/stop")
async def live_stop(x_client_id: str | None = Header(default=None)) -> dict:
    """Stop (pause) the live run for this client. Everything is kept; Start resumes it."""
    cid = _require_client_id(x_client_id)
    entry = await session_manager.get(cid)
    if entry is None:
        return {"message": "No session is running", "status": None}
    if not entry.session.running:
        return {"message": "No session is running", "status": entry.session.get_status()}

    entry.session.pause()
    return {"message": "Live demo session stopped (paused; Start resumes it)", "status": entry.session.get_status()}


@router.post("/live/reset")
async def live_reset(x_client_id: str | None = Header(default=None)) -> dict:
    """Clear the live run for this client. The next Start begins a new run."""
    cid = _require_client_id(x_client_id)
    entry = await session_manager.get(cid)
    if entry:
        entry.session.reset()
        return {"message": "Live demo session reset", "status": entry.session.get_status()}
    return {"message": "Live demo session reset", "status": None}


@router.get("/live/summary")
async def live_summary(x_client_id: str | None = Header(default=None)) -> dict:
    """Return aggregated traffic information for the current session."""
    cid = _require_client_id(x_client_id)
    entry = await session_manager.get_or_create(cid)
    if entry is None:
        raise HTTPException(status_code=503, detail="Server at session capacity. Try again later.")
    return entry.session.get_status()
