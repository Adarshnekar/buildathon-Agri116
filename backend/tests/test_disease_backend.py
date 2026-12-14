"""Automated backend & inference test suite for NourishIQ Disease Recognition."""

from __future__ import annotations

import io
import json
import time
from pathlib import Path

import cv2
import numpy as np
import pytest
from PIL import Image

from backend import config
from backend.app import create_app
from backend.core.inference import DiseaseModelEngine, parse_class_label
from backend.core.preprocessing import InvalidImageError, load_pil_from_bytes
from backend.services.alerts import AlertService
from backend.services.camera import (
    CameraUrlValidationError,
    LiveCameraService,
    TemporalPredictionSmoother,
    _HttpMjpegCapture,
    validate_camera_url,
)
from backend.services.history import HistoryService


def _make_jpeg_bytes(color: tuple[int, int, int] = (46, 125, 50), size: tuple[int, int] = (200, 200)) -> bytes:
    img = Image.new("RGB", size, color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=95)
    return buf.getvalue()


class _FakeDeterministicEngine(DiseaseModelEngine):
    """Lightweight test engine allowing deterministic probability vectors without loading 213 MB weights."""

    def __init__(self, target_index: int = 30, target_prob: float = 0.94) -> None:
        super().__init__()
        self.target_index = target_index
        self.target_prob = target_prob
        self.model_loaded = True
        self.input_shape = (None, 160, 160, 3)
        self.output_shape = (None, 39)

    def load_model(self, force: bool = False) -> bool:
        self.model_loaded = True
        return True

    def _run_model(self, batch_tensor: np.ndarray) -> np.ndarray:
        assert batch_tensor.shape == (1, 160, 160, 3)
        probs = np.full((39,), (1.0 - self.target_prob) / 38.0, dtype=np.float32)
        probs[self.target_index] = self.target_prob
        return probs


class _FakeVideoCapture:
    """Thread-safe fake OpenCV capture yielding synthetic BGR leaf-toned frames."""

    def __init__(self, frame_bgr: np.ndarray) -> None:
        self._frame = frame_bgr
        self._opened = True

    def isOpened(self) -> bool:
        return self._opened

    def read(self) -> tuple[bool, np.ndarray]:
        if not self._opened:
            return False, np.empty((0, 0, 3), dtype=np.uint8)
        time.sleep(0.02)
        return True, self._frame.copy()

    def release(self) -> None:
        self._opened = False


def test_class_labels_exact_order_and_disease_json_alignment() -> None:
    labels = json.loads(config.CLASS_LABELS_PATH.read_text(encoding="utf-8"))
    diseases = json.loads(config.DISEASE_INFO_PATH.read_text(encoding="utf-8"))

    assert len(labels) == 39
    assert len(diseases) == 39
    assert labels[0] == "Apple___Apple_scab"
    assert labels[4] == "Background_without_leaves"
    assert labels[28] == "Strawberry___healthy"
    assert labels[30] == "Tomato___Early_blight"
    assert labels[38] == "Tomato___healthy"
    assert [d["name"] for d in diseases] == labels


def test_parse_class_label_variants() -> None:
    assert parse_class_label("Tomato___Early_blight") == ("Tomato", "Early blight", False, False)
    assert parse_class_label("Tomato___healthy") == ("Tomato", "Healthy", True, False)
    assert parse_class_label("Pepper,_bell___Bacterial_spot") == ("Bell Pepper", "Bacterial spot", False, False)
    assert parse_class_label("Background_without_leaves") == (
        "No Plant / Background",
        "Background Without Leaves",
        False,
        True,
    )


def test_missing_model_handling(tmp_path: Path) -> None:
    missing_path = tmp_path / "does_not_exist.keras"
    engine = DiseaseModelEngine(model_path=missing_path)
    assert engine.load_model() is False
    assert engine.model_loaded is False
    assert "not found" in (engine.model_error or "").lower()

    history = HistoryService(db_path=tmp_path / "test.db")
    alerts = AlertService(history)
    app = create_app(
        engine=engine,
        history_service=history,
        alert_service=alerts,
        captures_dir=tmp_path / "captures",
        preload_model=False,
    )
    client = app.test_client()

    health_res = client.get("/api/health")
    assert health_res.status_code == 200
    assert health_res.get_json()["status"] == "degraded"

    pred_res = client.post(
        "/api/predict",
        data={"image": (io.BytesIO(_make_jpeg_bytes()), "leaf.jpg")},
        content_type="multipart/form-data",
    )
    assert pred_res.status_code == 503
    assert pred_res.get_json()["error"] == "model_unavailable"


def test_invalid_and_corrupted_image_handling(tmp_path: Path) -> None:
    engine = _FakeDeterministicEngine()
    history = HistoryService(db_path=tmp_path / "test.db")
    app = create_app(
        engine=engine,
        history_service=history,
        alert_service=AlertService(history),
        captures_dir=tmp_path / "captures",
        preload_model=False,
    )
    client = app.test_client()

    # Empty upload
    res_missing = client.post("/api/predict")
    assert res_missing.status_code == 400

    # Unsupported extension
    res_ext = client.post(
        "/api/predict",
        data={"image": (io.BytesIO(b"hello"), "notes.txt")},
        content_type="multipart/form-data",
    )
    assert res_ext.status_code == 400
    assert res_ext.get_json()["error"] == "invalid_image"

    # Corrupted JPEG payload
    res_corrupt = client.post(
        "/api/predict",
        data={"image": (io.BytesIO(b"\xff\xd8\xff\xe0corrupted_garbage"), "bad.jpg")},
        content_type="multipart/form-data",
    )
    assert res_corrupt.status_code == 400
    assert res_corrupt.get_json()["error"] == "invalid_image"

    with pytest.raises(InvalidImageError):
        load_pil_from_bytes(b"", filename="empty.png")


def test_camera_url_validation_restricts_to_local_network() -> None:
    assert validate_camera_url("http://192.168.1.105:8080/video") == "http://192.168.1.105:8080/video"
    assert validate_camera_url("http://172.30.221.94:8080") == "http://172.30.221.94:8080/video"
    assert validate_camera_url("http://172.30.221.94:8080/") == "http://172.30.221.94:8080/video"
    assert validate_camera_url("172.30.221.94:8080") == "http://172.30.221.94:8080/video"
    assert validate_camera_url("http://172.30.221.94:8080/shot.jpg") == "http://172.30.221.94:8080/shot.jpg"
    assert validate_camera_url("http://10.0.0.42:8080/video") == "http://10.0.0.42:8080/video"
    assert validate_camera_url("http://172.16.5.9:8080/video") == "http://172.16.5.9:8080/video"
    assert validate_camera_url("http://localhost:8080/video") == "http://localhost:8080/video"
    assert validate_camera_url("http://polyhouse-cam.local:8080/video") == "http://polyhouse-cam.local:8080/video"

    for bad_url in [
        "",
        "ftp://192.168.1.105/video",
        "http://8.8.8.8:8080/video",
        "https://example.com/stream",
        "http://169.254.169.254/latest/meta-data",
        "http://192.168.1.105:99999/video",
    ]:
        with pytest.raises(CameraUrlValidationError):
            validate_camera_url(bad_url)


def test_confidence_threshold_and_health_states() -> None:
    pil = Image.new("RGB", (180, 180), (40, 120, 50))

    # Below 80% threshold -> uncertain
    uncertain_engine = _FakeDeterministicEngine(target_index=30, target_prob=0.65)
    res_unc = uncertain_engine.predict_pil(pil, source="image_upload", confidence_threshold=0.80)
    assert res_unc["health_status"] == "uncertain"

    # Above 80% threshold & diseased -> suspected_disease
    disease_engine = _FakeDeterministicEngine(target_index=30, target_prob=0.91)
    res_dis = disease_engine.predict_pil(pil, source="image_upload", confidence_threshold=0.80)
    assert res_dis["health_status"] == "suspected_disease"
    assert res_dis["crop"] == "Tomato"
    assert res_dis["disease"] == "Early blight"

    # Healthy class above threshold -> healthy
    healthy_engine = _FakeDeterministicEngine(target_index=38, target_prob=0.95)
    res_hlth = healthy_engine.predict_pil(pil, source="image_upload", confidence_threshold=0.80)
    assert res_hlth["health_status"] == "healthy"

    # Background class -> background
    bg_engine = _FakeDeterministicEngine(target_index=4, target_prob=0.92)
    res_bg = bg_engine.predict_pil(pil, source="image_upload", confidence_threshold=0.80)
    assert res_bg["health_status"] == "background"


def test_temporal_smoothing_across_five_frames() -> None:
    smoother = TemporalPredictionSmoother(window_size=5)
    eng_disease = _FakeDeterministicEngine(target_index=30, target_prob=0.90)
    eng_healthy = _FakeDeterministicEngine(target_index=38, target_prob=0.85)
    pil = Image.new("RGB", (160, 160), (50, 120, 40))

    # Push 3 disease frames and 2 healthy frames -> disease wins with consistent_frames=3
    for _ in range(3):
        out = smoother.push(eng_disease.predict_pil(pil, source="live_webcam"), 0.80)
    for _ in range(2):
        out = smoother.push(eng_healthy.predict_pil(pil, source="live_webcam"), 0.80)

    assert out["class_label"] == "Tomato___Early_blight"
    assert out["consistent_frames"] == 3
    assert out["temporal_samples"] == 5
    assert out["health_status"] == "suspected_disease"


def test_alert_duplicate_prevention_and_history_filtering(tmp_path: Path) -> None:
    fake_now = [100.0]
    history = HistoryService(db_path=tmp_path / "hist.db")
    alerts = AlertService(history, cooldown_sec=60, time_fn=lambda: fake_now[0])

    pred = {
        "class_label": "Tomato___Early_blight",
        "crop": "Tomato",
        "disease": "Early blight",
        "confidence": 0.92,
        "health_status": "suspected_disease",
        "top_predictions": [],
        "cause": "Alternaria solani",
        "cure": "Remove infected leaves.",
    }

    det1, alt1 = alerts.evaluate_and_record(
        prediction=pred,
        source="live_webcam",
        image_ref="/api/captures/a1.jpg",
        polyhouse_zone="Zone A",
        consistent_frames=3,
        require_consistency=True,
    )
    assert det1["alert_status"] == "active"
    assert alt1 is not None

    # Repeat within cooldown -> deduplicated
    fake_now[0] = 115.0
    det2, alt2 = alerts.evaluate_and_record(
        prediction=pred,
        source="live_webcam",
        image_ref=None,
        polyhouse_zone="Zone A",
        consistent_frames=4,
        require_consistency=True,
    )
    assert det2["alert_status"] == "deduplicated"
    assert alt2 is None

    # Past cooldown -> new alert allowed
    fake_now[0] = 170.0
    det3, alt3 = alerts.evaluate_and_record(
        prediction=pred,
        source="live_webcam",
        image_ref="/api/captures/a2.jpg",
        polyhouse_zone="Zone A",
        consistent_frames=5,
        require_consistency=True,
    )
    assert det3["alert_status"] == "active"
    assert alt3 is not None

    assert len(history.list_alerts()) == 2
    assert len(history.list_detections(source="live_webcam")) == 3
    assert len(history.list_detections(source="image_upload")) == 0
    assert len(history.list_detections(crop="tomato")) == 3


def test_live_camera_worker_and_stale_prediction_cleanup(tmp_path: Path) -> None:
    engine = _FakeDeterministicEngine(target_index=30, target_prob=0.93)
    history = HistoryService(db_path=tmp_path / "cam.db")
    alerts = AlertService(history, cooldown_sec=60)
    frame = np.full((240, 320, 3), (40, 130, 50), dtype=np.uint8)

    cam = LiveCameraService(
        engine,
        alerts,
        captures_dir=tmp_path / "captures",
        capture_factory=lambda _url: _FakeVideoCapture(frame),
    )

    status = cam.connect(
        "http://192.168.1.105:8080/video",
        inference_interval_sec=0.25,
        confidence_threshold=0.80,
        polyhouse_zone="Zone A",
    )
    assert status["connected"] is True

    # Wait for >= 3 inferences so temporal smoother + alert trigger
    deadline = time.monotonic() + 4.0
    latest = None
    while time.monotonic() < deadline:
        latest = cam.get_latest_prediction()
        if latest["prediction"] and latest["prediction"]["consistent_frames"] >= 3:
            break
        time.sleep(0.1)

    assert latest is not None
    assert latest["prediction"] is not None
    assert latest["prediction"]["crop"] == "Tomato"
    assert latest["prediction"]["disease"] == "Early blight"
    assert latest["last_alert"] is not None

    # Disconnecting must clear stale predictions immediately
    disc = cam.disconnect()
    assert disc["status"] == "disconnected"
    assert disc["has_prediction"] is False
    assert disc["stream_fps"] == 0.0
    assert disc["inference_latency_ms"] is None
    after_disc = cam.get_latest_prediction()
    assert after_disc["prediction"] is None
    assert after_disc["connected"] is False


def test_http_mjpeg_and_snapshot_fallback_capture(tmp_path: Path) -> None:
    """Verify _HttpMjpegCapture decodes live HTTP MJPEG and /shot.jpg endpoints."""
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    import threading

    jpg_bytes = _make_jpeg_bytes((35, 115, 45), (160, 160))

    class _Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:
            return

        def do_GET(self) -> None:
            if self.path == "/shot.jpg":
                self.send_response(200)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Content-Length", str(len(jpg_bytes)))
                self.end_headers()
                self.wfile.write(jpg_bytes)
                return

            if self.path == "/video":
                self.send_response(200)
                self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
                self.end_headers()
                try:
                    for _ in range(5):
                        self.wfile.write(
                            b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpg_bytes + b"\r\n"
                        )
                        self.wfile.flush()
                        time.sleep(0.02)
                except OSError:
                    pass
                return

            self.send_response(404)
            self.end_headers()

    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    port = server.server_address[1]
    srv_thread = threading.Thread(target=server.serve_forever, daemon=True)
    srv_thread.start()

    try:
        # 1. Direct HTTP MJPEG stream test
        mjpeg_cap = _HttpMjpegCapture(f"http://127.0.0.1:{port}/video", timeout_sec=3.0)
        assert mjpeg_cap.isOpened() is True
        assert mjpeg_cap.mode == "http_mjpeg"
        ok, frame = mjpeg_cap.read()
        assert ok is True and frame is not None and frame.shape == (160, 160, 3)
        mjpeg_cap.release()

        # 2. Direct /shot.jpg snapshot capture test
        shot_cap = _HttpMjpegCapture(f"http://127.0.0.1:{port}/shot.jpg", timeout_sec=3.0)
        assert shot_cap.isOpened() is True
        assert shot_cap.mode == "http_snapshot"
        ok2, frame2 = shot_cap.read()
        assert ok2 is True and frame2 is not None and frame2.shape == (160, 160, 3)
        shot_cap.release()
    finally:
        server.shutdown()
        server.server_close()


def test_real_model_loading_and_upload_vs_camera_parity(tmp_path: Path) -> None:
    """Runs against the real downloaded .keras model if present in backend/models/."""
    if not config.MODEL_PATH.exists():
        pytest.skip("Model binary not present in backend/models/")

    engine = DiseaseModelEngine()
    assert engine.load_model() is True
    assert tuple(engine.input_shape or ()) == (None, 160, 160, 3)
    assert tuple(engine.output_shape or ()) == (None, 39)

    # Create deterministic leaf-like RGB/BGR image and check upload vs camera parity
    rng = np.random.default_rng(42)
    rgb = rng.integers(0, 255, size=(180, 180, 3), dtype=np.uint8)
    pil_img = Image.fromarray(rgb, mode="RGB")
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)

    pred_upload = engine.predict_pil(pil_img, source="image_upload")
    pred_camera = engine.predict_bgr_frame(bgr, source="live_webcam")

    assert pred_upload["class_label"] == pred_camera["class_label"]
    assert abs(pred_upload["confidence"] - pred_camera["confidence"]) < 1e-6
