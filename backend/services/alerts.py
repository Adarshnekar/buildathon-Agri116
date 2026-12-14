"""Alert evaluation and duplicate prevention service."""

from __future__ import annotations

import threading
import time
from typing import Any, Callable, Optional

from backend import config
from backend.services.history import HistoryService


class AlertService:
    """Evaluates disease detections and suppresses duplicate alert spam."""

    def __init__(
        self,
        history_service: HistoryService,
        cooldown_sec: int = config.ALERT_COOLDOWN_SEC,
        time_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        self.history = history_service
        self.cooldown_sec = max(1, int(cooldown_sec))
        self._time_fn = time_fn
        self._lock = threading.Lock()
        self._recent_alert_timestamps: dict[tuple[str, str], float] = {}

    def evaluate_and_record(
        self,
        *,
        prediction: dict[str, Any],
        source: str,
        image_ref: Optional[str] = None,
        polyhouse_zone: Optional[str] = None,
        consistent_frames: int = 1,
        require_consistency: bool = False,
        min_consistent_frames: int = config.ALERT_CONSECUTIVE_REQUIRED,
    ) -> tuple[dict[str, Any], Optional[dict[str, Any]]]:
        """Persist a detection record and create an alert only when warranted & not duplicated."""
        health_status = prediction["health_status"]
        class_label = prediction["class_label"]
        zone_key = (polyhouse_zone or "").strip()

        should_alert = health_status == "suspected_disease"
        if should_alert and require_consistency and consistent_frames < min_consistent_frames:
            should_alert = False

        alert_status = "none"
        created_alert: Optional[dict[str, Any]] = None

        if should_alert:
            key = (class_label, zone_key)
            now_mono = self._time_fn()
            with self._lock:
                last_mono = self._recent_alert_timestamps.get(key)
                if last_mono is not None and (now_mono - last_mono) < self.cooldown_sec:
                    alert_status = "deduplicated"
                else:
                    self._recent_alert_timestamps[key] = now_mono
                    alert_status = "active"

        detection_record = self.history.record_detection(
            source=source,
            crop=prediction["crop"],
            disease=prediction["disease"],
            class_label=class_label,
            confidence=prediction["confidence"],
            health_status=health_status,
            image_ref=image_ref,
            polyhouse_zone=polyhouse_zone,
            alert_status=alert_status,
            top_predictions=prediction.get("top_predictions", []),
            cause=prediction.get("cause"),
            cure=prediction.get("cure"),
        )

        if alert_status == "active":
            created_alert = self.history.record_alert(
                detection_id=detection_record["id"],
                class_label=class_label,
                crop=prediction["crop"],
                disease=prediction["disease"],
                confidence=prediction["confidence"],
                polyhouse_zone=polyhouse_zone,
                image_ref=image_ref,
                consistent_frames=consistent_frames,
            )

        return detection_record, created_alert

    def reset_cooldowns(self) -> None:
        with self._lock:
            self._recent_alert_timestamps.clear()
