"""SQLite persistence service for NourishIQ plant disease detection history & alerts."""

from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from backend import config


class HistoryService:
    """Thread-safe SQLite store for detection records and disease alerts."""

    def __init__(self, db_path: Optional[Path] = None) -> None:
        self.db_path = Path(db_path or config.SQLITE_DB_PATH)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS detections (
                    id TEXT PRIMARY KEY,
                    timestamp TEXT NOT NULL,
                    source TEXT NOT NULL,
                    crop TEXT NOT NULL,
                    disease TEXT NOT NULL,
                    class_label TEXT NOT NULL,
                    confidence REAL NOT NULL,
                    health_status TEXT NOT NULL,
                    image_ref TEXT,
                    polyhouse_zone TEXT,
                    alert_status TEXT NOT NULL DEFAULT 'none',
                    top_predictions_json TEXT,
                    cause TEXT,
                    cure TEXT
                )
                """
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_detections_timestamp
                ON detections (timestamp DESC)
                """
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_detections_filters
                ON detections (source, health_status, crop)
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS alerts (
                    id TEXT PRIMARY KEY,
                    detection_id TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    class_label TEXT NOT NULL,
                    crop TEXT NOT NULL,
                    disease TEXT NOT NULL,
                    confidence REAL NOT NULL,
                    polyhouse_zone TEXT,
                    image_ref TEXT,
                    status TEXT NOT NULL DEFAULT 'active',
                    consistent_frames INTEGER NOT NULL DEFAULT 1,
                    acknowledged_at TEXT,
                    FOREIGN KEY (detection_id) REFERENCES detections(id)
                )
                """
            )
            conn.commit()

    def record_detection(
        self,
        *,
        source: str,
        crop: str,
        disease: str,
        class_label: str,
        confidence: float,
        health_status: str,
        image_ref: Optional[str] = None,
        polyhouse_zone: Optional[str] = None,
        alert_status: str = "none",
        top_predictions: Optional[list[dict[str, Any]]] = None,
        cause: Optional[str] = None,
        cure: Optional[str] = None,
        timestamp: Optional[str] = None,
        detection_id: Optional[str] = None,
    ) -> dict[str, Any]:
        record_id = detection_id or f"det_{uuid.uuid4().hex[:12]}"
        ts = timestamp or datetime.now(timezone.utc).isoformat()
        top_json = json.dumps(top_predictions or [])

        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO detections (
                    id, timestamp, source, crop, disease, class_label,
                    confidence, health_status, image_ref, polyhouse_zone,
                    alert_status, top_predictions_json, cause, cure
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record_id,
                    ts,
                    source,
                    crop,
                    disease,
                    class_label,
                    float(confidence),
                    health_status,
                    image_ref,
                    polyhouse_zone,
                    alert_status,
                    top_json,
                    cause,
                    cure,
                ),
            )
            conn.commit()

        return {
            "id": record_id,
            "timestamp": ts,
            "source": source,
            "crop": crop,
            "disease": disease,
            "class_label": class_label,
            "confidence": round(float(confidence), 4),
            "health_status": health_status,
            "image_ref": image_ref,
            "polyhouse_zone": polyhouse_zone,
            "alert_status": alert_status,
            "top_predictions": top_predictions or [],
            "cause": cause,
            "cure": cure,
        }

    def list_detections(
        self,
        *,
        source: Optional[str] = None,
        health_status: Optional[str] = None,
        crop: Optional[str] = None,
        polyhouse_zone: Optional[str] = None,
        alert_status: Optional[str] = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        query = "SELECT * FROM detections WHERE 1=1"
        params: list[Any] = []

        if source and source != "all":
            query += " AND source = ?"
            params.append(source)
        if health_status and health_status != "all":
            query += " AND health_status = ?"
            params.append(health_status)
        if crop and crop != "all":
            query += " AND LOWER(crop) LIKE ?"
            params.append(f"%{crop.lower()}%")
        if polyhouse_zone and polyhouse_zone != "all":
            query += " AND polyhouse_zone = ?"
            params.append(polyhouse_zone)
        if alert_status and alert_status != "all":
            query += " AND alert_status = ?"
            params.append(alert_status)

        safe_limit = max(1, min(int(limit), 500))
        query += " ORDER BY timestamp DESC LIMIT ?"
        params.append(safe_limit)

        with self._lock, self._connect() as conn:
            rows = conn.execute(query, params).fetchall()

        results: list[dict[str, Any]] = []
        for row in rows:
            item = dict(row)
            try:
                item["top_predictions"] = json.loads(item.pop("top_predictions_json") or "[]")
            except json.JSONDecodeError:
                item["top_predictions"] = []
                item.pop("top_predictions_json", None)
            results.append(item)
        return results

    def record_alert(
        self,
        *,
        detection_id: str,
        class_label: str,
        crop: str,
        disease: str,
        confidence: float,
        polyhouse_zone: Optional[str] = None,
        image_ref: Optional[str] = None,
        consistent_frames: int = 1,
        created_at: Optional[str] = None,
    ) -> dict[str, Any]:
        alert_id = f"alt_{uuid.uuid4().hex[:12]}"
        ts = created_at or datetime.now(timezone.utc).isoformat()

        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO alerts (
                    id, detection_id, created_at, class_label, crop, disease,
                    confidence, polyhouse_zone, image_ref, status, consistent_frames
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
                """,
                (
                    alert_id,
                    detection_id,
                    ts,
                    class_label,
                    crop,
                    disease,
                    float(confidence),
                    polyhouse_zone,
                    image_ref,
                    int(consistent_frames),
                ),
            )
            conn.commit()

        return {
            "id": alert_id,
            "detection_id": detection_id,
            "created_at": ts,
            "class_label": class_label,
            "crop": crop,
            "disease": disease,
            "confidence": round(float(confidence), 4),
            "polyhouse_zone": polyhouse_zone,
            "image_ref": image_ref,
            "status": "active",
            "consistent_frames": int(consistent_frames),
        }

    def list_alerts(self, status: Optional[str] = None, limit: int = 50) -> list[dict[str, Any]]:
        query = "SELECT * FROM alerts WHERE 1=1"
        params: list[Any] = []
        if status and status != "all":
            query += " AND status = ?"
            params.append(status)
        query += " ORDER BY created_at DESC LIMIT ?"
        params.append(max(1, min(int(limit), 200)))

        with self._lock, self._connect() as conn:
            rows = conn.execute(query, params).fetchall()
        return [dict(row) for row in rows]

    def acknowledge_alert(self, alert_id: str) -> bool:
        now = datetime.now(timezone.utc).isoformat()
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "UPDATE alerts SET status = 'acknowledged', acknowledged_at = ? WHERE id = ?",
                (now, alert_id),
            )
            conn.execute(
                """
                UPDATE detections
                SET alert_status = 'acknowledged'
                WHERE id IN (SELECT detection_id FROM alerts WHERE id = ?)
                """,
                (alert_id,),
            )
            conn.commit()
            return cur.rowcount > 0

    def get_last_alert_for_class(
        self, class_label: str, polyhouse_zone: Optional[str] = None
    ) -> Optional[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            if polyhouse_zone:
                row = conn.execute(
                    """
                    SELECT * FROM alerts
                    WHERE class_label = ? AND polyhouse_zone = ?
                    ORDER BY created_at DESC LIMIT 1
                    """,
                    (class_label, polyhouse_zone),
                ).fetchone()
            else:
                row = conn.execute(
                    """
                    SELECT * FROM alerts
                    WHERE class_label = ? AND (polyhouse_zone IS NULL OR polyhouse_zone = '')
                    ORDER BY created_at DESC LIMIT 1
                    """,
                    (class_label,),
                ).fetchone()
        return dict(row) if row else None
