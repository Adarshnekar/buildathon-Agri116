"""CLI camera stream diagnostic script for Android IP Webcam.

Usage:
    backend\\.venv\\Scripts\\python.exe -m backend.scripts.test_camera --url http://192.168.1.105:8080/video
"""

from __future__ import annotations

import argparse
import json
import sys
import time

import cv2

from backend import config
from backend.core.inference import DiseaseModelEngine
from backend.services.camera import (
    CameraUrlValidationError,
    LiveCameraService,
    validate_camera_url,
)


def main() -> int:
    parser = argparse.ArgumentParser(description="Test IP Webcam stream and run single-frame plant disease inference.")
    parser.add_argument(
        "--url",
        default=config.DEFAULT_CAMERA_URL,
        help=f"Local-network camera URL (default: {config.DEFAULT_CAMERA_URL})",
    )
    parser.add_argument("--frames", type=int, default=3, help="Number of frames to read before closing.")
    args = parser.parse_args()

    try:
        validated = validate_camera_url(args.url)
        print(f"URL validated: {validated}")
    except CameraUrlValidationError as exc:
        print(f"URL validation rejected: {exc}", file=sys.stderr)
        return 2

    cap = LiveCameraService._default_capture_factory(validated)
    if not cap.isOpened():
        print(f"ERROR: Could not open camera stream at {validated}.", file=sys.stderr)
        return 1
    print(f"Capture opened via mode={getattr(cap, 'mode', 'opencv')}")

    engine = DiseaseModelEngine()
    model_ok = engine.load_model()
    print(f"Model loaded: {model_ok}")

    captured = 0
    for _ in range(args.frames):
        ok, frame = cap.read()
        if not ok or frame is None:
            print("WARNING: Failed to read frame from camera.")
            continue
        captured += 1
        print(f"Frame {captured}: shape={frame.shape}")
        if model_ok:
            pred = engine.predict_bgr_frame(frame, source="live_webcam")
            print("Prediction:", json.dumps({
                "crop": pred["crop"],
                "disease": pred["disease"],
                "confidence": pred["confidence"],
                "health_status": pred["health_status"],
            }, indent=2))
        time.sleep(0.3)

    cap.release()
    print(f"Camera test finished ({captured} frames read).")
    return 0 if captured > 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
