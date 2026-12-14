"""Shared deterministic image preprocessing for uploaded images and live webcam frames."""

from __future__ import annotations

import io
from pathlib import Path
from typing import Optional

import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from backend import config


class InvalidImageError(ValueError):
    """Raised when an uploaded or captured image is invalid, empty, or corrupted."""


def validate_upload_metadata(filename: Optional[str], raw_bytes: bytes) -> None:
    """Validate file size and allowed extension before decoding image data."""
    if not raw_bytes:
        raise InvalidImageError("Uploaded image file is empty.")

    if len(raw_bytes) > config.MAX_UPLOAD_BYTES:
        max_mb = config.MAX_UPLOAD_BYTES / (1024 * 1024)
        raise InvalidImageError(
            f"Image exceeds maximum allowed size of {max_mb:.0f} MB."
        )

    if filename:
        ext = Path(filename).suffix.lower().lstrip(".")
        if ext and ext not in config.ALLOWED_IMAGE_EXTENSIONS:
            raise InvalidImageError(
                f"Unsupported file extension '.{ext}'. Allowed formats: JPG, JPEG, PNG."
            )


def load_pil_from_bytes(raw_bytes: bytes, filename: Optional[str] = None) -> Image.Image:
    """Validate and decode image bytes into an RGB PIL Image."""
    validate_upload_metadata(filename, raw_bytes)

    try:
        with Image.open(io.BytesIO(raw_bytes)) as probe:
            fmt = (probe.format or "").upper()
            probe.verify()
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        raise InvalidImageError("Uploaded file is corrupted or not a valid image.") from exc

    if fmt not in {"JPEG", "PNG"}:
        raise InvalidImageError(
            f"Unsupported image encoding '{fmt or 'unknown'}'. Please upload a JPG, JPEG, or PNG image."
        )

    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            transposed = ImageOps.exif_transpose(img)
            return transposed.convert("RGB")
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        raise InvalidImageError("Failed to decode image pixel data.") from exc


def bgr_frame_to_pil(frame_bgr: np.ndarray) -> Image.Image:
    """Convert an OpenCV BGR uint8 frame to an RGB PIL Image."""
    if frame_bgr is None or not isinstance(frame_bgr, np.ndarray) or frame_bgr.size == 0:
        raise InvalidImageError("Camera frame is empty or invalid.")
    if frame_bgr.ndim != 3 or frame_bgr.shape[2] != 3:
        raise InvalidImageError(
            f"Expected 3-channel BGR camera frame, got shape {frame_bgr.shape}."
        )
    frame_rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
    return Image.fromarray(frame_rgb)


def preprocess_pil_image(pil_image: Image.Image) -> np.ndarray:
    """Resize RGB image to (160, 160) float32 [0..255] tensor matching EfficientNetB4 input.

    The trained `plant_disease_recog_model_pwp.keras` model embeds internal EfficientNetB4
    Rescaling and Normalization layers, so pixel values must remain in the [0, 255] range.
    Using PIL Bilinear resizing ensures exact parity between uploaded files and live frames.
    """
    rgb_image = pil_image.convert("RGB")
    resized = rgb_image.resize(
        (config.IMAGE_WIDTH, config.IMAGE_HEIGHT),
        resample=Image.Resampling.BILINEAR,
    )
    arr = np.asarray(resized, dtype=np.float32)
    return np.expand_dims(arr, axis=0)


def pil_to_jpeg_bytes(pil_image: Image.Image, quality: int = 88) -> bytes:
    """Encode an RGB PIL image as JPEG bytes for snapshot archival."""
    buf = io.BytesIO()
    pil_image.convert("RGB").save(buf, format="JPEG", quality=quality)
    return buf.getvalue()
