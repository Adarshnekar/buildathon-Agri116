"""Configuration settings for the NourishIQ AI Plant Disease Recognition backend."""

from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
MODELS_DIR = BASE_DIR / "models"
CAPTURES_DIR = Path(os.getenv("CAPTURES_DIR", str(DATA_DIR / "captures")))

MODEL_FILENAME = "plant_disease_recog_model_pwp.keras"
MODEL_PATH = Path(os.getenv("MODEL_PATH", str(MODELS_DIR / MODEL_FILENAME)))

CLASS_LABELS_PATH = DATA_DIR / "class_labels.json"
DISEASE_INFO_PATH = DATA_DIR / "plant_disease.json"
SQLITE_DB_PATH = Path(os.getenv("SQLITE_DB_PATH", str(DATA_DIR / "disease_history.db")))

HOST = os.getenv("BACKEND_HOST", "0.0.0.0")
PORT = int(os.getenv("BACKEND_PORT", "8000"))
DEBUG = os.getenv("FLASK_DEBUG", "false").lower() == "true"

# Model preprocessing expectations (verified against Keras model input)
IMAGE_WIDTH = 160
IMAGE_HEIGHT = 160
EXPECTED_NUM_CLASSES = 39

# Upload constraints
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_BYTES", str(10 * 1024 * 1024)))  # 10 MB
ALLOWED_IMAGE_EXTENSIONS = {"jpg", "jpeg", "png"}

# Live IP Webcam / Inference defaults
DEFAULT_CONFIDENCE_THRESHOLD = float(os.getenv("DEFAULT_CONFIDENCE_THRESHOLD", "0.80"))
DEFAULT_INFERENCE_INTERVAL_SEC = float(os.getenv("DEFAULT_INFERENCE_INTERVAL_SEC", "1.0"))
MIN_INFERENCE_INTERVAL_SEC = 0.25
MAX_INFERENCE_INTERVAL_SEC = 10.0

TEMPORAL_WINDOW_SIZE = 5
ALERT_CONSECUTIVE_REQUIRED = 3
ALERT_COOLDOWN_SEC = int(os.getenv("ALERT_COOLDOWN_SEC", "60"))

CAMERA_RECONNECT_MAX_RETRIES = 5
CAMERA_RECONNECT_BASE_DELAY_SEC = 1.5
CAMERA_OPEN_TIMEOUT_MS = 5000
CAMERA_READ_TIMEOUT_MS = 5000
DEFAULT_CAMERA_URL = os.getenv("DEFAULT_CAMERA_URL", "http://172.30.221.94:8080/video")

CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173",
    ).split(",")
    if origin.strip()
]
