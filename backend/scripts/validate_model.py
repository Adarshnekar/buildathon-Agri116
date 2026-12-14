"""Model validation script for NourishIQ Plant Disease Recognition.

Usage:
    backend\\.venv\\Scripts\\python.exe -m backend.scripts.validate_model
"""

from __future__ import annotations

import argparse
import io
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from backend import config
from backend.core.inference import DiseaseModelEngine
from backend.core.preprocessing import load_pil_from_bytes


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate NourishIQ Keras model and preprocessing parity.")
    parser.add_argument("--image", type=str, default=None, help="Optional sample image path to run inference on.")
    args = parser.parse_args()

    print("=== NourishIQ Model Validation ===")
    engine = DiseaseModelEngine()
    loaded = engine.load_model()
    info = engine.get_health_info()
    print(json.dumps(info, indent=2))

    if not loaded:
        print("FAIL: Model could not be loaded.", file=sys.stderr)
        return 1

    assert tuple(info["input_shape"]) == (None, 160, 160, 3), f"Unexpected input shape: {info['input_shape']}"
    assert tuple(info["output_shape"]) == (None, 39), f"Unexpected output shape: {info['output_shape']}"
    assert len(engine.class_labels) == 39, "Class label count must be 39."
    assert engine.class_labels[0] == "Apple___Apple_scab"
    assert engine.class_labels[4] == "Background_without_leaves"
    assert engine.class_labels[-1] == "Tomato___healthy"
    print("PASS: Input shape (None, 160, 160, 3), output shape (None, 39), and 39-class label ordering verified.")

    if args.image:
        sample_path = Path(args.image)
        raw = sample_path.read_bytes()
        pil_img = load_pil_from_bytes(raw, filename=sample_path.name)
        upload_pred = engine.predict_pil(pil_img, source="image_upload")

        # Save PIL image as BGR frame & encode/decode identically to live camera pipeline
        rgb_np = np.asarray(pil_img.convert("RGB"))
        bgr_np = cv2.cvtColor(rgb_np, cv2.COLOR_RGB2BGR)
        cam_pred = engine.predict_bgr_frame(bgr_np, source="live_webcam")

        assert upload_pred["class_label"] == cam_pred["class_label"], "Upload vs camera frame class mismatch!"
        assert abs(upload_pred["confidence"] - cam_pred["confidence"]) < 1e-6, "Confidence parity mismatch!"

        # Also test encoded JPEG camera snapshot round-trip
        ok, buf = cv2.imencode(".jpg", bgr_np, [int(cv2.IMWRITE_JPEG_QUALITY), 100])
        assert ok
        roundtrip_pil = load_pil_from_bytes(bytes(buf), filename="frame.jpg")
        roundtrip_pred = engine.predict_pil(roundtrip_pil, source="image_upload")
        assert roundtrip_pred["class_label"] == cam_pred["class_label"], "JPEG round-trip class mismatch!"

        print("Upload Prediction:", json.dumps({
            "class_label": upload_pred["class_label"],
            "crop": upload_pred["crop"],
            "disease": upload_pred["disease"],
            "confidence": upload_pred["confidence"],
            "health_status": upload_pred["health_status"],
        }, indent=2))
        print("PASS: Upload image and BGR camera frame produce identical predictions.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
