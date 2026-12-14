"""Flask REST API & MJPEG streaming server for NourishIQ Plant Disease Recognition."""

from __future__ import annotations

import atexit
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from flask import Flask, Response, jsonify, request, send_from_directory
from flask_cors import CORS
from werkzeug.exceptions import RequestEntityTooLarge

from backend import config
from backend.core.inference import DiseaseModelEngine, ModelNotLoadedError
from backend.core.preprocessing import InvalidImageError, load_pil_from_bytes, pil_to_jpeg_bytes
from backend.services.alerts import AlertService
from backend.services.camera import CameraUrlValidationError, LiveCameraService
from backend.services.history import HistoryService


def create_app(
    *,
    engine: Optional[DiseaseModelEngine] = None,
    history_service: Optional[HistoryService] = None,
    alert_service: Optional[AlertService] = None,
    camera_service: Optional[LiveCameraService] = None,
    captures_dir: Optional[Path] = None,
    preload_model: bool = True,
) -> Flask:
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = config.MAX_UPLOAD_BYTES
    CORS(app, resources={r"/api/*": {"origins": config.CORS_ORIGINS}})

    resolved_captures_dir = Path(captures_dir or config.CAPTURES_DIR)
    resolved_captures_dir.mkdir(parents=True, exist_ok=True)

    resolved_engine = engine or DiseaseModelEngine()
    if preload_model:
        resolved_engine.load_model()

    resolved_history = history_service or HistoryService()
    resolved_alerts = alert_service or AlertService(resolved_history)
    resolved_camera = camera_service or LiveCameraService(
        resolved_engine,
        resolved_alerts,
        captures_dir=resolved_captures_dir,
    )

    app.extensions["disease_engine"] = resolved_engine
    app.extensions["history_service"] = resolved_history
    app.extensions["alert_service"] = resolved_alerts
    app.extensions["camera_service"] = resolved_camera
    app.extensions["captures_dir"] = resolved_captures_dir

    atexit.register(resolved_camera.disconnect)

    @app.errorhandler(RequestEntityTooLarge)
    def handle_large_payload(_err: RequestEntityTooLarge) -> tuple[Any, int]:
        max_mb = config.MAX_UPLOAD_BYTES / (1024 * 1024)
        return (
            jsonify(
                {
                    "error": "image_too_large",
                    "message": f"Uploaded image exceeds maximum limit of {max_mb:.0f} MB.",
                }
            ),
            413,
        )

    @app.get("/api/health")
    def health() -> tuple[Any, int]:
        model_info = resolved_engine.get_health_info()
        cam_status = resolved_camera.get_status()
        return (
            jsonify(
                {
                    "status": "ok" if model_info["model_loaded"] else "degraded",
                    "service": "nourishiq-disease-ai",
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "model": model_info,
                    "camera": {
                        "status": cam_status["status"],
                        "connected": cam_status["connected"],
                    },
                }
            ),
            200,
        )

    @app.post("/api/predict")
    def predict_image() -> tuple[Any, int]:
        if "image" not in request.files and "file" not in request.files:
            return (
                jsonify(
                    {
                        "error": "missing_image",
                        "message": "No image file provided. Send multipart form field 'image'.",
                    }
                ),
                400,
            )

        file_storage = request.files.get("image") or request.files.get("file")
        assert file_storage is not None
        raw_bytes = file_storage.read()
        zone = (request.form.get("zone") or request.form.get("polyhouse_zone") or "").strip() or None

        threshold_raw = request.form.get("confidence_threshold")
        try:
            threshold = (
                float(threshold_raw)
                if threshold_raw is not None and threshold_raw != ""
                else config.DEFAULT_CONFIDENCE_THRESHOLD
            )
        except ValueError:
            return (
                jsonify(
                    {
                        "error": "invalid_threshold",
                        "message": "confidence_threshold must be a numeric value between 0.05 and 0.99.",
                    }
                ),
                400,
            )

        try:
            pil_image = load_pil_from_bytes(raw_bytes, filename=file_storage.filename)
        except InvalidImageError as exc:
            return jsonify({"error": "invalid_image", "message": str(exc)}), 400

        try:
            prediction = resolved_engine.predict_pil(
                pil_image,
                source="image_upload",
                confidence_threshold=threshold,
                polyhouse_zone=zone,
            )
        except ModelNotLoadedError as exc:
            return (
                jsonify(
                    {
                        "error": "model_unavailable",
                        "message": str(exc),
                    }
                ),
                503,
            )

        snapshot_name = (
            f"upload_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}.jpg"
        )
        (resolved_captures_dir / snapshot_name).write_bytes(
            pil_to_jpeg_bytes(pil_image, quality=88)
        )
        image_ref = f"/api/captures/{snapshot_name}"

        detection_record, created_alert = resolved_alerts.evaluate_and_record(
            prediction=prediction,
            source="image_upload",
            image_ref=image_ref,
            polyhouse_zone=zone,
            consistent_frames=1,
            require_consistency=False,
        )

        prediction["detection_id"] = detection_record["id"]
        prediction["image_ref"] = image_ref
        prediction["alert_status"] = detection_record["alert_status"]

        return (
            jsonify(
                {
                    "prediction": prediction,
                    "detection": detection_record,
                    "alert": created_alert,
                }
            ),
            200,
        )

    @app.post("/api/camera/connect")
    def camera_connect() -> tuple[Any, int]:
        payload = request.get_json(silent=True) or {}
        url = payload.get("url", "")
        zone = payload.get("zone") or payload.get("polyhouse_zone")
        interval_raw = payload.get("inference_interval_sec")
        threshold_raw = payload.get("confidence_threshold")

        try:
            interval = float(interval_raw) if interval_raw is not None else None
            threshold = float(threshold_raw) if threshold_raw is not None else None
        except (TypeError, ValueError):
            return (
                jsonify(
                    {
                        "error": "invalid_parameters",
                        "message": "inference_interval_sec and confidence_threshold must be numbers.",
                    }
                ),
                400,
            )

        try:
            status = resolved_camera.connect(
                url,
                inference_interval_sec=interval,
                confidence_threshold=threshold,
                polyhouse_zone=zone,
            )
        except CameraUrlValidationError as exc:
            return jsonify({"error": "invalid_camera_url", "message": str(exc)}), 400

        return jsonify(status), 200

    @app.post("/api/camera/disconnect")
    def camera_disconnect() -> tuple[Any, int]:
        status = resolved_camera.disconnect()
        return jsonify(status), 200

    @app.post("/api/camera/reconnect")
    def camera_reconnect() -> tuple[Any, int]:
        try:
            status = resolved_camera.reconnect()
        except CameraUrlValidationError as exc:
            return jsonify({"error": "invalid_camera_url", "message": str(exc)}), 400
        return jsonify(status), 200

    @app.post("/api/camera/settings")
    def camera_settings() -> tuple[Any, int]:
        payload = request.get_json(silent=True) or {}
        try:
            interval = (
                float(payload["inference_interval_sec"])
                if "inference_interval_sec" in payload and payload["inference_interval_sec"] is not None
                else None
            )
            threshold = (
                float(payload["confidence_threshold"])
                if "confidence_threshold" in payload and payload["confidence_threshold"] is not None
                else None
            )
        except (TypeError, ValueError):
            return (
                jsonify(
                    {
                        "error": "invalid_parameters",
                        "message": "Numeric inference_interval_sec / confidence_threshold required.",
                    }
                ),
                400,
            )
        zone = payload.get("polyhouse_zone") or payload.get("zone")
        status = resolved_camera.update_settings(
            inference_interval_sec=interval,
            confidence_threshold=threshold,
            polyhouse_zone=zone,
        )
        return jsonify(status), 200

    @app.get("/api/camera/status")
    def camera_status() -> tuple[Any, int]:
        return jsonify(resolved_camera.get_status()), 200

    @app.get("/api/camera/stream")
    def camera_stream() -> Response | tuple[Any, int]:
        status = resolved_camera.get_status()
        if status["status"] == "disconnected":
            return (
                jsonify(
                    {
                        "error": "camera_disconnected",
                        "message": "Camera is disconnected. Connect to an IP Webcam URL first.",
                    }
                ),
                409,
            )

        return Response(
            resolved_camera.iter_mjpeg_frames(),
            mimetype="multipart/x-mixed-replace; boundary=frame",
            headers={
                "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
                "Pragma": "no-cache",
            },
        )

    @app.get("/api/camera/prediction")
    def camera_prediction() -> tuple[Any, int]:
        return jsonify(resolved_camera.get_latest_prediction()), 200

    @app.get("/api/history")
    def get_history() -> tuple[Any, int]:
        source = request.args.get("source")
        health_status = request.args.get("health_status")
        crop = request.args.get("crop")
        zone = request.args.get("zone") or request.args.get("polyhouse_zone")
        alert_status = request.args.get("alert_status")
        try:
            limit = int(request.args.get("limit", "100"))
        except ValueError:
            limit = 100

        detections = resolved_history.list_detections(
            source=source,
            health_status=health_status,
            crop=crop,
            polyhouse_zone=zone,
            alert_status=alert_status,
            limit=limit,
        )
        alerts = resolved_history.list_alerts(limit=50)
        return (
            jsonify(
                {
                    "detections": detections,
                    "alerts": alerts,
                    "total": len(detections),
                }
            ),
            200,
        )

    @app.get("/api/alerts")
    def get_alerts() -> tuple[Any, int]:
        status = request.args.get("status")
        return jsonify({"alerts": resolved_history.list_alerts(status=status)}), 200

    @app.post("/api/alerts/<alert_id>/acknowledge")
    def acknowledge_alert(alert_id: str) -> tuple[Any, int]:
        updated = resolved_history.acknowledge_alert(alert_id)
        if not updated:
            return jsonify({"error": "not_found", "message": "Alert ID not found."}), 404
        return jsonify({"acknowledged": True, "alert_id": alert_id}), 200

    @app.get("/api/captures/<path:filename>")
    def serve_capture(filename: str) -> Any:
        return send_from_directory(str(resolved_captures_dir), filename)

    return app


if __name__ == "__main__":
    application = create_app()
    application.run(host=config.HOST, port=config.PORT, debug=config.DEBUG, threaded=True)
