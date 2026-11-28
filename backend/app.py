"""Kerair backend: polls the Atmocube public feed, stores history in SQLite,
and serves a small JSON API plus the built web front end.

Run from the project root:
    .venv/Scripts/python -m uvicorn backend.app:app --port 8000
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import sqlite3
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException, Query
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent.parent
log = logging.getLogger("kerair")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")


def _load_env() -> None:
    """Read KEY=VALUE lines from .env without overriding real environment variables."""
    env = ROOT / ".env"
    if not env.exists():
        return
    for line in env.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip())


_load_env()
ATMO_PUBLIC_ID = os.environ.get("ATMO_PUBLIC_ID", "")
POLL_SECONDS = max(30, int(os.environ.get("ATMO_POLL_SECONDS", "60")))
DB_PATH = Path(os.environ.get("KERAIR_DB", ROOT / "data" / "kerair.db"))
ATMO_URL = "https://api.atmocube.app/v1/public/latest_measurements/{id}/?level=true"

# Metrics we keep, in display order: key -> (label, unit, decimals)
METRICS: dict[str, tuple[str, str, int]] = {
    "iaqi": ("Air quality index", "", 0),
    "co2": ("CO₂", "ppm", 0),
    "temperature": ("Temperature", "°C", 1),
    "humidity": ("Humidity", "%", 0),
    "pm1": ("PM1", "µg/m³", 1),
    "pm25": ("PM2.5", "µg/m³", 1),
    "pm4": ("PM4", "µg/m³", 1),
    "pm10": ("PM10", "µg/m³", 1),
    "voc": ("TVOC", "ppm", 3),
    "vocindex": ("VOC index", "", 0),
    "noxindex": ("NOx index", "", 0),
    "ch2o": ("Formaldehyde", "ppm", 3),
    "noise": ("Noise", "dB", 0),
    "light": ("Light", "lux", 0),
    "pressure": ("Pressure", "hPa", 1),
    "abs_humidity": ("Absolute humidity", "g/m³", 1),
}

state: dict = {"latest": None, "last_poll": None, "last_error": None}


def db() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def init_db() -> None:
    with db() as conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS readings ("
            " ts INTEGER NOT NULL, metric TEXT NOT NULL, value REAL NOT NULL, level TEXT,"
            " PRIMARY KEY (metric, ts)) WITHOUT ROWID"
        )


def parse(payload: dict) -> dict:
    """Turn the Atmo payload into {ts, device, metrics: {key: {value, level}}}."""
    ts = int(datetime.fromisoformat(payload["dtm"].replace("Z", "+00:00")).timestamp())
    metrics = {}
    for key in METRICS:
        item = payload.get(key)
        if isinstance(item, dict) and isinstance(item.get("value"), (int, float)):
            metrics[key] = {"value": item["value"], "level": item.get("level")}
    return {"ts": ts, "device": payload.get("device_name") or "Atmocube", "metrics": metrics}


def store(reading: dict) -> None:
    rows = [(reading["ts"], k, m["value"], m["level"]) for k, m in reading["metrics"].items()]
    with db() as conn:
        conn.executemany("INSERT OR IGNORE INTO readings VALUES (?,?,?,?)", rows)


async def poll_once(client: httpx.AsyncClient) -> None:
    resp = await client.get(ATMO_URL.format(id=ATMO_PUBLIC_ID))
    resp.raise_for_status()
    reading = parse(resp.json())
    await asyncio.to_thread(store, reading)
    state.update(latest=reading, last_poll=int(time.time()), last_error=None)


async def poll_forever() -> None:
    async with httpx.AsyncClient(timeout=20) as client:
        while True:
            try:
                await poll_once(client)
            except Exception as exc:  # keep polling whatever happens
                state["last_error"] = f"{type(exc).__name__}: {exc}"
                log.warning("Atmo poll failed: %s", state["last_error"])
            await asyncio.sleep(POLL_SECONDS)


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    task = None
    if ATMO_PUBLIC_ID:
        task = asyncio.create_task(poll_forever())
    else:
        state["last_error"] = "ATMO_PUBLIC_ID is not set (see .env.example)"
        log.error(state["last_error"])
    yield
    if task:
        task.cancel()


app = FastAPI(title="Kerair", lifespan=lifespan)


@app.get("/api/meta")
def meta() -> dict:
    return {
        "metrics": [
            {"key": k, "label": label, "unit": unit, "decimals": dec}
            for k, (label, unit, dec) in METRICS.items()
        ],
        "poll_seconds": POLL_SECONDS,
    }


@app.get("/api/latest")
def latest() -> dict:
    return {
        "reading": state["latest"],
        "last_poll": state["last_poll"],
        "error": state["last_error"],
        "now": int(time.time()),
    }


@app.get("/api/history")
def history(metric: str, hours: float = Query(24, gt=0, le=24 * 366), points: int = Query(300, ge=10, le=2000)) -> dict:
    """Averaged series for one metric: [[ts, avg, min, max], ...] in time order."""
    if metric not in METRICS:
        raise HTTPException(404, "unknown metric")
    end = int(time.time())
    start = end - int(hours * 3600)
    bucket = max(60, int(hours * 3600 / points) // 60 * 60)
    with db() as conn:
        rows = conn.execute(
            "SELECT (ts / ?) * ?, AVG(value), MIN(value), MAX(value) FROM readings"
            " WHERE metric = ? AND ts >= ? GROUP BY 1 ORDER BY 1",
            (bucket, bucket, metric, start),
        ).fetchall()
    return {"metric": metric, "start": start, "end": end, "bucket": bucket, "points": rows}


@app.get("/api/export.csv")
def export(hours: float = Query(24, gt=0, le=24 * 366)):
    from fastapi.responses import PlainTextResponse

    start = int(time.time()) - int(hours * 3600)
    with db() as conn:
        rows = conn.execute(
            "SELECT ts, metric, value, level FROM readings WHERE ts >= ? ORDER BY ts, metric", (start,)
        ).fetchall()
    lines = ["time_utc,metric,value,level"]
    for ts, metric, value, level in rows:
        iso = datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        lines.append(f"{iso},{metric},{json.dumps(value)},{level or ''}")
    return PlainTextResponse(
        "\n".join(lines) + "\n",
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=kerair.csv"},
    )


DIST = ROOT / "frontend" / "dist"
if DIST.exists():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="web")
