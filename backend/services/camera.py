"""Live IP Webcam capture, MJPEG streaming, temporal smoothing, and inference workers."""

from __future__ import annotations

import ipaddress
import threading
import time
import uuid
from collections import Counter, deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Generator, Optional
from urllib.parse import urlparse, urlunparse
import urllib.request

import cv2
import numpy as np

from backend import config
from backend.core.inference import DiseaseModelEngine, ModelNotLoadedError
from backend.core.preprocessing import bgr_frame_to_pil, pil_to_jpeg_bytes
from backend.services.alerts import AlertService


class CameraUrlValidationError(ValueError):
    """Raised when an IP Webcam URL is invalid or outside approved local networks."""


def validate_camera_url(raw_url: str) -> str:
    """Validate, restrict to local-network endpoints, and normalize base URLs to /video."""
    url = (raw_url or "").strip()
    if not url:
        raise CameraUrlValidationError("Camera URL is required.")

    if "://" not in url:
        url = f"http://{url}"

    parsed = urlparse(url)
    scheme = (parsed.scheme or "").lower()
    if scheme not in {"http", "https", "rtsp"}:
        raise CameraUrlValidationError(
            "Unsupported camera URL scheme. Use http://, https://, or rtsp:// on your local network."
        )

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname:
        raise CameraUrlValidationError("Camera URL must include a valid local IP address or hostname.")

    try:
        port = parsed.port
    except ValueError as exc:
        raise CameraUrlValidationError("Camera URL port must be an integer between 1 and 65535.") from exc

    if port is not None and not (1 <= port <= 65535):
        raise CameraUrlValidationError("Camera URL port must be between 1 and 65535.")

    def _finalize_normalized() -> str:
        path = parsed.path or ""
        if scheme in {"http", "https"} and path in {"", "/"}:
            return urlunparse(parsed._replace(path="/video"))
        return url

    if hostname == "localhost" or hostname.endswith(".local"):
        return _finalize_normalized()

    try:
        ip = ipaddress.ip_address(hostname)
    except ValueError as exc:
        raise CameraUrlValidationError(
            f"Host '{hostname}' is not an approved local-network IP address, 'localhost', or '.local' hostname."
        ) from exc

    if ip.is_link_local or ip.is_unspecified or ip.is_multicast:
        raise CameraUrlValidationError(
            f"Address '{hostname}' is link-local or reserved and cannot be used as a camera endpoint."
        )

    if not (ip.is_private or ip.is_loopback):
        raise CameraUrlValidationError(
            f"Public address '{hostname}' is blocked. Only private LAN addresses (192.168.x.x, 10.x.x.x, 172.16-31.x.x) or localhost are allowed."
        )

    return _finalize_normalized()


class _HttpMjpegCapture:
    """Reliable HTTP MJPEG / snapshot fallback capture when OpenCV VideoCapture cannot open the stream."""

    def __init__(self, url: str, timeout_sec: float = 4.0) -> None:
        self.url = url
        self.timeout_sec = timeout_sec
        self._resp: Any = None
        self._buffer = bytearray()
        self._opened = False
        self.mode = "http_mjpeg"
        self._shot_url = self._derive_shot_url(url)
        self._open()

    @staticmethod
    def _derive_shot_url(url: str) -> str:
        parsed = urlparse(url)
        return urlunparse(parsed._replace(path="/shot.jpg", query="", fragment=""))

    def _open(self) -> None:
        parsed = urlparse(self.url)
        if parsed.path.rstrip("/").endswith("shot.jpg"):
            # Explicit snapshot endpoint mode
            self.mode = "http_snapshot"
            if self._probe_snapshot() is not None:
                self._opened = True
            return

        try:
            req = urllib.request.Request(self.url, headers={"User-Agent": "QuantumGrow-NourishIQ/1.0"})
            resp = urllib.request.urlopen(req, timeout=self.timeout_sec)
            content_type = (resp.headers.get("Content-Type") or "").lower()
            if resp.status == 200 and ("multipart" in content_type or "jpeg" in content_type or "octet-stream" in content_type):
                self._resp = resp
                self._opened = True
                self.mode = "http_mjpeg"
                return
            resp.close()
        except Exception:
            pass

        # Fallback to /shot.jpg if MJPEG streaming endpoint failed while host is reachable
        if self._probe_snapshot() is not None:
            self.mode = "http_snapshot"
            self._opened = True

    def _probe_snapshot(self) -> Optional[np.ndarray]:
        try:
            req = urllib.request.Request(self._shot_url, headers={"User-Agent": "QuantumGrow-NourishIQ/1.0"})
            with urllib.request.urlopen(req, timeout=self.timeout_sec) as resp:
                data = resp.read()
            arr = np.frombuffer(data, dtype=np.uint8)
            frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if frame is not None and frame.size > 0:
                return frame
        except Exception:
            return None
        return None

    def isOpened(self) -> bool:
        return self._opened

    def read(self) -> tuple[bool, Optional[np.ndarray]]:
        if not self._opened:
            return False, None

        if self.mode == "http_snapshot":
            frame = self._probe_snapshot()
            if frame is None:
                self._opened = False
                return False, None
            time.sleep(0.05)
            return True, frame

        if self._resp is None:
            self._opened = False
            return False, None

        try:
            while self._opened:
                start = self._buffer.find(b"\xff\xd8")
                end = self._buffer.find(b"\xff\xd9", start + 2) if start != -1 else -1
                if start != -1 and end != -1:
                    jpg = bytes(self._buffer[start : end + 2])
                    del self._buffer[: end + 2]
                    arr = np.frombuffer(jpg, dtype=np.uint8)
                    frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                    if frame is not None and frame.size > 0:
                        return True, frame
                    continue

                chunk = self._resp.read(16384)
                if not chunk:
                    self._opened = False
                    return False, None
                self._buffer.extend(chunk)
                if len(self._buffer) > 4 * 1024 * 1024:
                    del self._buffer[:-65536]
        except Exception:
            self._opened = False
            return False, None
        return False, None

    def release(self) -> None:
        self._opened = False
        if self._resp is not None:
            try:
                self._resp.close()
            except Exception:
                pass
            self._resp = None


class TemporalPredictionSmoother:
    """Smooths predictions across a sliding window of N recent camera frames."""

    def __init__(self, window_size: int = config.TEMPORAL_WINDOW_SIZE) -> None:
        self.window_size = max(1, int(window_size))
        self._buffer: deque[dict[str, Any]] = deque(maxlen=self.window_size)

    def clear(self) -> None:
        self._buffer.clear()

    def push(
        self,
        prediction: dict[str, Any],
        confidence_threshold: float,
    ) -> dict[str, Any]:
        self._buffer.append(prediction)
        window = list(self._buffer)
        window_count = len(window)

        # Aggregate confidence weight per class across the recent window
        weighted_scores: dict[str, float] = {}
        class_counts: Counter[str] = Counter()
        latest_for_class: dict[str, dict[str, Any]] = {}

        for item in window:
            lbl = item["class_label"]
            class_counts[lbl] += 1
            weighted_scores[lbl] = weighted_scores.get(lbl, 0.0) + float(item["confidence"])
            latest_for_class[lbl] = item

        winning_label = max(
            weighted_scores.keys(),
            key=lambda lbl: (weighted_scores[lbl], class_counts[lbl]),
        )
        consistent_frames = int(class_counts[winning_label])
        avg_confidence = weighted_scores[winning_label] / consistent_frames
        base = dict(latest_for_class[winning_label])

        threshold = max(0.05, min(float(confidence_threshold), 0.99))
        is_background = bool(base.get("is_background"))
        is_healthy = bool(base.get("is_healthy"))

        if is_background:
            health_status = "background"
            status_label = "Background / No Leaf Detected"
        elif avg_confidence < threshold:
            health_status = "uncertain"
            status_label = "Uncertain Prediction"
        elif is_healthy:
            health_status = "healthy"
            status_label = "Healthy"
        else:
            health_status = "suspected_disease"
            status_label = "Suspected Disease"

        base["confidence"] = round(avg_confidence, 4)
        base["confidence_percent"] = round(avg_confidence * 100.0, 2)
        base["confidence_threshold"] = threshold
        base["health_status"] = health_status
        base["status_label"] = status_label
        base["raw_latest_class"] = prediction["class_label"]
        base["raw_latest_confidence"] = prediction["confidence"]
        base["temporal_window_size"] = self.window_size
        base["temporal_samples"] = window_count
        base["consistent_frames"] = consistent_frames
        base["timestamp"] = prediction["timestamp"]
        return base


class LiveCameraService:
    """Manages an OpenCV IP Webcam capture thread and a decoupled AI inference worker."""

    def __init__(
        self,
        engine: DiseaseModelEngine,
        alert_service: AlertService,
        captures_dir: Optional[Path] = None,
        capture_factory: Optional[Callable[[str], Any]] = None,
    ) -> None:
        self.engine = engine
        self.alert_service = alert_service
        self.captures_dir = Path(captures_dir or config.CAPTURES_DIR)
        self.captures_dir.mkdir(parents=True, exist_ok=True)
        self._capture_factory = capture_factory or self._default_capture_factory

        self._state_lock = threading.Lock()
        self._frame_lock = threading.Lock()
        self._stop_event = threading.Event()

        self._capture_thread: Optional[threading.Thread] = None
        self._inference_thread: Optional[threading.Thread] = None
        self._cap: Any = None

        self._camera_url: Optional[str] = None
        self._last_valid_url: Optional[str] = None
        self._polyhouse_zone: Optional[str] = "Zone A"
        self._inference_interval_sec: float = config.DEFAULT_INFERENCE_INTERVAL_SEC
        self._confidence_threshold: float = config.DEFAULT_CONFIDENCE_THRESHOLD

        self._status: str = "disconnected"  # disconnected | connecting | connected | reconnecting | error
        self._error_message: Optional[str] = None
        self._reconnect_attempts: int = 0
        self._frames_captured: int = 0
        self._inferences_run: int = 0
        self._last_frame_at: Optional[str] = None
        self._stream_fps: float = 0.0
        self._inference_latency_ms: Optional[float] = None
        self._capture_mode: Optional[str] = None
        self._frame_timestamps: deque[float] = deque(maxlen=30)

        self._latest_frame_bgr: Optional[np.ndarray] = None
        self._latest_jpeg_bytes: Optional[bytes] = None
        self._latest_prediction: Optional[dict[str, Any]] = None
        self._last_alert: Optional[dict[str, Any]] = None
        self._last_logged_signature: Optional[tuple[str, str]] = None

        self._smoother = TemporalPredictionSmoother(config.TEMPORAL_WINDOW_SIZE)

    @staticmethod
    def _default_capture_factory(url: str) -> Any:
        cap = cv2.VideoCapture(url)
        try:
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            if hasattr(cv2, "CAP_PROP_OPEN_TIMEOUT_MSEC"):
                cap.set(cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, config.CAMERA_OPEN_TIMEOUT_MS)
            if hasattr(cv2, "CAP_PROP_READ_TIMEOUT_MSEC"):
                cap.set(cv2.CAP_PROP_READ_TIMEOUT_MSEC, config.CAMERA_READ_TIMEOUT_MS)
        except Exception:
            pass
        if cap.isOpened():
            return cap
        try:
            cap.release()
        except Exception:
            pass

        parsed = urlparse(url)
        if parsed.scheme in {"http", "https"}:
            http_cap = _HttpMjpegCapture(url, timeout_sec=config.CAMERA_OPEN_TIMEOUT_MS / 1000.0)
            if http_cap.isOpened():
                return http_cap
        return cap

    def connect(
        self,
        url: str,
        *,
        inference_interval_sec: Optional[float] = None,
        confidence_threshold: Optional[float] = None,
        polyhouse_zone: Optional[str] = None,
        skip_url_validation: bool = False,
    ) -> dict[str, Any]:
        """Connect to an IP Webcam stream and start capture + inference workers."""
        validated_url = url if skip_url_validation else validate_camera_url(url)

        # Clean up any active stream before establishing a new one
        self.disconnect()

        with self._state_lock:
            self._camera_url = validated_url
            self._last_valid_url = validated_url
            if inference_interval_sec is not None:
                self._inference_interval_sec = max(
                    config.MIN_INFERENCE_INTERVAL_SEC,
                    min(float(inference_interval_sec), config.MAX_INFERENCE_INTERVAL_SEC),
                )
            if confidence_threshold is not None:
                self._confidence_threshold = max(0.05, min(float(confidence_threshold), 0.99))
            if polyhouse_zone is not None:
                self._polyhouse_zone = polyhouse_zone.strip() or None

            self._status = "connecting"
            self._error_message = None
            self._reconnect_attempts = 0
            self._frames_captured = 0
            self._inferences_run = 0
            self._last_frame_at = None
            self._stream_fps = 0.0
            self._inference_latency_ms = None
            self._capture_mode = None
            self._frame_timestamps.clear()
            self._last_alert = None
            self._last_logged_signature = None
            self._smoother.clear()
            self._stop_event.clear()

            self._capture_thread = threading.Thread(
                target=self._capture_loop,
                name="NourishIQ-CameraCapture",
                daemon=True,
            )
            self._inference_thread = threading.Thread(
                target=self._inference_loop,
                name="NourishIQ-CameraInference",
                daemon=True,
            )
            self._capture_thread.start()
            self._inference_thread.start()

        # Brief wait so immediate unreachable local URLs surface status quickly
        deadline = time.monotonic() + 1.5
        while time.monotonic() < deadline:
            with self._state_lock:
                if self._status in {"connected", "error", "disconnected"}:
                    break
            time.sleep(0.05)

        return self.get_status()

    def reconnect(self) -> dict[str, Any]:
        with self._state_lock:
            target = self._camera_url or self._last_valid_url
            interval = self._inference_interval_sec
            threshold = self._confidence_threshold
            zone = self._polyhouse_zone
        if not target:
            raise CameraUrlValidationError("No previous camera URL available to reconnect.")
        return self.connect(
            target,
            inference_interval_sec=interval,
            confidence_threshold=threshold,
            polyhouse_zone=zone,
        )

    def update_settings(
        self,
        *,
        inference_interval_sec: Optional[float] = None,
        confidence_threshold: Optional[float] = None,
        polyhouse_zone: Optional[str] = None,
    ) -> dict[str, Any]:
        with self._state_lock:
            if inference_interval_sec is not None:
                self._inference_interval_sec = max(
                    config.MIN_INFERENCE_INTERVAL_SEC,
                    min(float(inference_interval_sec), config.MAX_INFERENCE_INTERVAL_SEC),
                )
            if confidence_threshold is not None:
                self._confidence_threshold = max(0.05, min(float(confidence_threshold), 0.99))
            if polyhouse_zone is not None:
                self._polyhouse_zone = polyhouse_zone.strip() or None
        return self.get_status()

    def disconnect(self) -> dict[str, Any]:
        """Stop camera workers, release OpenCV resources, and clear stale predictions."""
        self._stop_event.set()

        cap = None
        with self._state_lock:
            cap = self._cap
            self._cap = None
            cap_thread = self._capture_thread
            inf_thread = self._inference_thread
            self._capture_thread = None
            self._inference_thread = None

        if cap is not None:
            try:
                cap.release()
            except Exception:
                pass

        current = threading.current_thread()
        for worker in (cap_thread, inf_thread):
            if worker is not None and worker is not current and worker.is_alive():
                worker.join(timeout=2.5)

        with self._frame_lock:
            self._latest_frame_bgr = None
            self._latest_jpeg_bytes = None

        with self._state_lock:
            self._status = "disconnected"
            self._error_message = None
            self._reconnect_attempts = 0
            self._stream_fps = 0.0
            self._inference_latency_ms = None
            self._capture_mode = None
            self._frame_timestamps.clear()
            self._latest_prediction = None
            self._last_alert = None
            self._last_logged_signature = None
            self._smoother.clear()

        return self.get_status()

    def _open_stream(self, url: str) -> Any:
        cap = self._capture_factory(url)
        if cap is None or not cap.isOpened():
            if cap is not None:
                try:
                    cap.release()
                except Exception:
                    pass
            return None
        return cap

    def _capture_loop(self) -> None:
        while not self._stop_event.is_set():
            with self._state_lock:
                url = self._camera_url

            if not url:
                break

            cap = self._open_stream(url)
            if cap is None:
                if not self._handle_reconnect_failure(
                    f"Unable to open camera stream at {url}. Verify IP Webcam is running on the same Wi-Fi/LAN."
                ):
                    break
                continue

            with self._state_lock:
                self._cap = cap
                self._status = "connected"
                self._capture_mode = getattr(cap, "mode", "opencv")
                self._error_message = None
                self._reconnect_attempts = 0

            while not self._stop_event.is_set():
                ok, frame = cap.read()
                if not ok or frame is None or frame.size == 0:
                    try:
                        cap.release()
                    except Exception:
                        pass
                    with self._state_lock:
                        self._cap = None
                    if not self._handle_reconnect_failure(
                        "Camera stream interrupted or returned an empty frame."
                    ):
                        return
                    break

                ok_enc, jpeg_buf = cv2.imencode(
                    ".jpg",
                    frame,
                    [int(cv2.IMWRITE_JPEG_QUALITY), 82],
                )
                with self._frame_lock:
                    self._latest_frame_bgr = frame
                    if ok_enc:
                        self._latest_jpeg_bytes = jpeg_buf.tobytes()

                now_mono = time.monotonic()
                with self._state_lock:
                    self._frames_captured += 1
                    self._last_frame_at = datetime.now(timezone.utc).isoformat()
                    self._frame_timestamps.append(now_mono)
                    if len(self._frame_timestamps) >= 2:
                        span = self._frame_timestamps[-1] - self._frame_timestamps[0]
                        self._stream_fps = (
                            round((len(self._frame_timestamps) - 1) / span, 1)
                            if span > 0
                            else 0.0
                        )

                # Yield gently so OpenCV captures at stream pace without spinning 100% CPU
                time.sleep(0.01)

    def _handle_reconnect_failure(self, reason: str) -> bool:
        with self._state_lock:
            self._reconnect_attempts += 1
            attempts = self._reconnect_attempts

        if attempts > config.CAMERA_RECONNECT_MAX_RETRIES or self._stop_event.is_set():
            with self._frame_lock:
                self._latest_frame_bgr = None
                self._latest_jpeg_bytes = None
            with self._state_lock:
                self._status = "error"
                self._error_message = (
                    f"{reason} Automatic reconnection stopped after {config.CAMERA_RECONNECT_MAX_RETRIES} retries."
                )
                self._latest_prediction = None
                self._smoother.clear()
            return False

        with self._state_lock:
            self._status = "reconnecting"
            self._error_message = (
                f"{reason} Reconnecting ({attempts}/{config.CAMERA_RECONNECT_MAX_RETRIES})..."
            )

        delay = min(6.0, config.CAMERA_RECONNECT_BASE_DELAY_SEC * attempts)
        self._stop_event.wait(timeout=delay)
        return not self._stop_event.is_set()

    def _inference_loop(self) -> None:
        while not self._stop_event.is_set():
            with self._state_lock:
                interval = self._inference_interval_sec
                threshold = self._confidence_threshold
                zone = self._polyhouse_zone
                status = self._status

            if status == "connected":
                frame_copy: Optional[np.ndarray] = None
                with self._frame_lock:
                    if self._latest_frame_bgr is not None:
                        frame_copy = self._latest_frame_bgr.copy()

                if frame_copy is not None:
                    try:
                        t_start = time.perf_counter()
                        raw_pred = self.engine.predict_bgr_frame(
                            frame_copy,
                            source="live_webcam",
                            confidence_threshold=threshold,
                            polyhouse_zone=zone,
                        )
                        latency_ms = round((time.perf_counter() - t_start) * 1000.0, 1)
                        smoothed = self._smoother.push(raw_pred, threshold)
                        smoothed["inference_latency_ms"] = latency_ms

                        self._record_meaningful_event(frame_copy, smoothed, zone)

                        with self._state_lock:
                            self._latest_prediction = smoothed
                            self._inference_latency_ms = latency_ms
                            self._inferences_run += 1
                    except ModelNotLoadedError as exc:
                        with self._state_lock:
                            self._error_message = str(exc)
                    except Exception as exc:
                        with self._state_lock:
                            self._error_message = f"Live inference error: {exc}"

            self._stop_event.wait(timeout=interval)

    def _save_snapshot(self, frame_bgr: np.ndarray, prefix: str = "cam") -> str:
        pil_img = bgr_frame_to_pil(frame_bgr)
        jpeg_bytes = pil_to_jpeg_bytes(pil_img, quality=88)
        filename = f"{prefix}_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}.jpg"
        dest = self.captures_dir / filename
        dest.write_bytes(jpeg_bytes)
        return f"/api/captures/{filename}"

    def _record_meaningful_event(
        self,
        frame_bgr: np.ndarray,
        smoothed: dict[str, Any],
        polyhouse_zone: Optional[str],
    ) -> None:
        """Persist confirmed alerts or steady-state transitions without spamming history."""
        health_status = smoothed["health_status"]
        consistent_frames = int(smoothed.get("consistent_frames", 1))
        class_label = smoothed["class_label"]

        if (
            health_status == "suspected_disease"
            and consistent_frames >= config.ALERT_CONSECUTIVE_REQUIRED
        ):
            # Evaluate cooldown before writing an image snapshot to disk
            image_ref = None
            last_alert = self.alert_service.history.get_last_alert_for_class(
                class_label, polyhouse_zone
            )
            with self._state_lock:
                sig = (class_label, health_status)
                changed = sig != self._last_logged_signature
                self._last_logged_signature = sig

            if changed or last_alert is None:
                image_ref = self._save_snapshot(frame_bgr, prefix="alert")

            det, alert = self.alert_service.evaluate_and_record(
                prediction=smoothed,
                source="live_webcam",
                image_ref=image_ref,
                polyhouse_zone=polyhouse_zone,
                consistent_frames=consistent_frames,
                require_consistency=True,
            )
            smoothed["detection_id"] = det["id"]
            smoothed["alert_status"] = det["alert_status"]
            if image_ref:
                smoothed["image_ref"] = image_ref
            if alert is not None:
                with self._state_lock:
                    self._last_alert = alert
            return

        # Log healthy / state transitions once when class changes so history shows monitoring milestones
        if health_status in {"healthy", "suspected_disease"} and consistent_frames >= 2:
            sig = (class_label, health_status)
            with self._state_lock:
                changed = sig != self._last_logged_signature
                if changed:
                    self._last_logged_signature = sig
            if changed:
                image_ref = self._save_snapshot(frame_bgr, prefix="cam")
                det, _ = self.alert_service.evaluate_and_record(
                    prediction=smoothed,
                    source="live_webcam",
                    image_ref=image_ref,
                    polyhouse_zone=polyhouse_zone,
                    consistent_frames=consistent_frames,
                    require_consistency=True,
                )
                smoothed["detection_id"] = det["id"]
                smoothed["alert_status"] = det["alert_status"]
                smoothed["image_ref"] = image_ref

    def get_status(self) -> dict[str, Any]:
        with self._state_lock:
            return {
                "status": self._status,
                "connected": self._status == "connected",
                "camera_url": self._camera_url,
                "last_valid_url": self._last_valid_url,
                "polyhouse_zone": self._polyhouse_zone,
                "inference_interval_sec": self._inference_interval_sec,
                "confidence_threshold": self._confidence_threshold,
                "reconnect_attempts": self._reconnect_attempts,
                "max_reconnect_retries": config.CAMERA_RECONNECT_MAX_RETRIES,
                "frames_captured": self._frames_captured,
                "inferences_run": self._inferences_run,
                "last_frame_at": self._last_frame_at,
                "stream_fps": self._stream_fps,
                "inference_latency_ms": self._inference_latency_ms,
                "capture_mode": self._capture_mode,
                "error": self._error_message,
                "has_prediction": self._latest_prediction is not None,
            }

    def get_latest_prediction(self) -> dict[str, Any]:
        with self._state_lock:
            return {
                "camera_status": self._status,
                "connected": self._status == "connected",
                "prediction": self._latest_prediction,
                "last_alert": self._last_alert,
                "error": self._error_message,
            }

    def iter_mjpeg_frames(self) -> Generator[bytes, None, None]:
        """Yield MJPEG multipart chunks for smooth <img> preview playback."""
        # Wait briefly for initial frame on connect
        wait_deadline = time.monotonic() + 4.0
        while not self._stop_event.is_set():
            with self._frame_lock:
                jpeg = self._latest_jpeg_bytes
            if jpeg is not None:
                break
            with self._state_lock:
                if self._status in {"disconnected", "error"}:
                    return
            if time.monotonic() >= wait_deadline:
                return
            time.sleep(0.05)

        last_sent: Optional[bytes] = None
        while not self._stop_event.is_set():
            with self._state_lock:
                status = self._status
            if status in {"disconnected", "error"}:
                break

            with self._frame_lock:
                jpeg = self._latest_jpeg_bytes

            if jpeg is not None and jpeg is not last_sent:
                last_sent = jpeg
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n\r\n"
                    + jpeg
                    + b"\r\n"
                )
            time.sleep(0.04)
