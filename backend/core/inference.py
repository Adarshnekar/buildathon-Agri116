"""Single-instance TensorFlow/Keras plant disease inference engine."""

from __future__ import annotations

import json
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import numpy as np
from PIL import Image

from backend import config
from backend.core.preprocessing import bgr_frame_to_pil, preprocess_pil_image


class ModelNotLoadedError(RuntimeError):
    """Raised when inference is requested while the Keras model is unavailable."""


def parse_class_label(class_label: str) -> tuple[str, str, bool, bool]:
    """Parse PlantVillage class label into (crop, disease_name, is_healthy, is_background)."""
    if class_label == "Background_without_leaves":
        return "No Plant / Background", "Background Without Leaves", False, True

    if "___" in class_label:
        raw_crop, raw_disease = class_label.split("___", 1)
    else:
        raw_crop, raw_disease = "Unknown", class_label

    crop = (
        raw_crop.replace("Pepper,_bell", "Bell Pepper")
        .replace("_", " ")
        .strip()
    )
    is_healthy = raw_disease.strip().lower() == "healthy"
    disease = "Healthy" if is_healthy else raw_disease.replace("_", " ").strip()
    return crop, disease, is_healthy, False


def _softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - np.max(logits)
    exps = np.exp(shifted)
    return exps / np.sum(exps)


class DiseaseModelEngine:
    """Thread-safe singleton wrapper around `plant_disease_recog_model_pwp.keras`."""

    def __init__(
        self,
        model_path: Optional[Path] = None,
        labels_path: Optional[Path] = None,
        disease_info_path: Optional[Path] = None,
    ) -> None:
        self.model_path = Path(model_path or config.MODEL_PATH)
        self.labels_path = Path(labels_path or config.CLASS_LABELS_PATH)
        self.disease_info_path = Path(disease_info_path or config.DISEASE_INFO_PATH)

        self._load_lock = threading.Lock()
        self._predict_lock = threading.Lock()

        self.class_labels: list[str] = self._load_class_labels()
        self.disease_info_map: dict[str, dict[str, Any]] = self._load_disease_info()

        self.model: Any = None
        self._feature_model: Any = None
        self._dense_weights: Optional[tuple[np.ndarray, np.ndarray]] = None
        self.model_loaded: bool = False
        self.model_error: Optional[str] = None
        self.input_shape: Optional[tuple[Any, ...]] = None
        self.output_shape: Optional[tuple[Any, ...]] = None
        self.normalization_included: bool = True

    def _load_class_labels(self) -> list[str]:
        with open(self.labels_path, "r", encoding="utf-8") as fh:
            labels = json.load(fh)
        if len(labels) != config.EXPECTED_NUM_CLASSES:
            raise ValueError(
                f"Expected {config.EXPECTED_NUM_CLASSES} class labels, got {len(labels)}."
            )
        return labels

    def _load_disease_info(self) -> dict[str, dict[str, Any]]:
        with open(self.disease_info_path, "r", encoding="utf-8") as fh:
            items = json.load(fh)
        info_map: dict[str, dict[str, Any]] = {}
        for item in items:
            info_map[item["name"]] = item
        return info_map

    def load_model(self, force: bool = False) -> bool:
        """Load the Keras model once per process. Returns True if loaded cleanly."""
        if self.model_loaded and not force:
            return True

        with self._load_lock:
            if self.model_loaded and not force:
                return True

            if not self.model_path.exists():
                self.model_loaded = False
                self.model_error = (
                    f"Model file not found at '{self.model_path}'. "
                    "Download plant_disease_recog_model_pwp.keras and place it in backend/models/."
                )
                return False

            try:
                import tensorflow as tf  # Local import keeps startup diagnostics clean

                loaded = tf.keras.models.load_model(str(self.model_path), compile=False)
                in_shape = tuple(loaded.input_shape)
                out_shape = tuple(loaded.output_shape)

                if len(in_shape) != 4 or in_shape[1:4] != (
                    config.IMAGE_HEIGHT,
                    config.IMAGE_WIDTH,
                    3,
                ):
                    raise ValueError(
                        f"Unexpected model input shape {in_shape}; expected (None, 160, 160, 3)."
                    )
                if len(out_shape) != 2 or out_shape[1] != len(self.class_labels):
                    raise ValueError(
                        f"Unexpected model output shape {out_shape}; expected (None, {len(self.class_labels)})."
                    )

                # Inspect head activation: the trained model's final Dense layer uses sigmoid,
                # which can saturate multiple outputs to float32 1.0. Extracting pre-sigmoid
                # logits from the penultimate layer preserves exact rankings & calibrated softmax.
                feature_model = None
                dense_weights = None
                try:
                    last_layer = loaded.layers[-1]
                    activation = getattr(last_layer, "activation", None)
                    act_name = getattr(activation, "__name__", "")
                    if act_name == "sigmoid" and len(loaded.layers) >= 2:
                        penultimate = loaded.layers[-2]
                        model_inputs = loaded.inputs[0] if len(loaded.inputs) == 1 else loaded.inputs
                        feature_model = tf.keras.Model(
                            inputs=model_inputs,
                            outputs=penultimate.output,
                        )
                        w, b = last_layer.get_weights()
                        dense_weights = (np.asarray(w, dtype=np.float32), np.asarray(b, dtype=np.float32))
                except Exception:
                    feature_model = None
                    dense_weights = None

                self.model = loaded
                self._feature_model = feature_model
                self._dense_weights = dense_weights
                self.input_shape = in_shape
                self.output_shape = out_shape
                self.model_loaded = True
                self.model_error = None
                return True
            except Exception as exc:
                self.model = None
                self._feature_model = None
                self._dense_weights = None
                self.model_loaded = False
                self.model_error = f"Failed to load Keras model: {exc}"
                return False

    def _run_model(self, batch_tensor: np.ndarray) -> np.ndarray:
        """Execute thread-safe forward pass returning normalized probability vector (39,)."""
        if not self.model_loaded or self.model is None:
            if not self.load_model():
                raise ModelNotLoadedError(
                    self.model_error or "Plant disease recognition model is not loaded."
                )

        with self._predict_lock:
            if self._feature_model is not None and self._dense_weights is not None:
                features = self._feature_model(batch_tensor, training=False).numpy()
                w, b = self._dense_weights
                logits = (features @ w + b)[0]
                return _softmax(logits)

            raw_output = self.model(batch_tensor, training=False)
            vec = np.asarray(raw_output[0], dtype=np.float32)
            total = float(np.sum(vec))
            if 0.98 <= total <= 1.02 and np.all(vec >= 0.0):
                return vec
            return _softmax(vec)

    def predict_pil(
        self,
        pil_image: Image.Image,
        *,
        source: str,
        confidence_threshold: float = config.DEFAULT_CONFIDENCE_THRESHOLD,
        polyhouse_zone: Optional[str] = None,
    ) -> dict[str, Any]:
        """Run unified preprocessing + inference on a validated RGB PIL image."""
        batch_tensor = preprocess_pil_image(pil_image)
        probs = self._run_model(batch_tensor)

        sorted_indices = np.argsort(probs)[::-1]
        top_idx = int(sorted_indices[0])
        top_prob = float(probs[top_idx])
        class_label = self.class_labels[top_idx]
        crop, disease, is_healthy, is_background = parse_class_label(class_label)

        threshold = max(0.05, min(float(confidence_threshold), 0.99))

        if is_background:
            health_status = "background"
            status_label = "Background / No Leaf Detected"
        elif top_prob < threshold:
            health_status = "uncertain"
            status_label = "Uncertain Prediction"
        elif is_healthy:
            health_status = "healthy"
            status_label = "Healthy"
        else:
            health_status = "suspected_disease"
            status_label = "Suspected Disease"

        meta = self.disease_info_map.get(class_label, {})
        cause = meta.get("cause", "Refer to agricultural specialist for verification.")
        cure = meta.get("cure", "Consult a qualified agronomist before chemical intervention.")
        symptoms = meta.get("symptoms", [])

        if health_status == "background":
            description = (
                "The frame appears to depict background scenery without an identifiable plant leaf. "
                "Position a leaf clearly in center frame with diffuse lighting and run inference again."
            )
        elif health_status == "uncertain":
            description = (
                f"Model top candidate is {crop} — {disease} ({top_prob * 100:.1f}%), which is below "
                f"the {threshold * 100:.0f}% confidence threshold. Capture a clearer close-up of the affected leaf."
            )
        elif health_status == "healthy":
            description = (
                f"Foliage matches healthy {crop} leaf reference patterns with {top_prob * 100:.1f}% model score. "
                "Continue routine polyhouse monitoring."
            )
        else:
            description = (
                f"Visual patterns resemble {disease} on {crop}. "
                "This is an AI image classification screening result, not a confirmed laboratory diagnosis."
            )

        top_predictions = []
        for idx in sorted_indices[:3]:
            lbl = self.class_labels[int(idx)]
            c_name, d_name, _, _ = parse_class_label(lbl)
            top_predictions.append(
                {
                    "class_label": lbl,
                    "crop": c_name,
                    "disease": d_name,
                    "confidence": round(float(probs[int(idx)]), 4),
                }
            )

        return {
            "class_label": class_label,
            "crop": crop,
            "disease": disease,
            "confidence": round(top_prob, 4),
            "confidence_percent": round(top_prob * 100.0, 2),
            "confidence_threshold": threshold,
            "health_status": health_status,
            "status_label": status_label,
            "is_healthy": is_healthy,
            "is_background": is_background,
            "description": description,
            "cause": cause,
            "cure": cure,
            "symptoms": symptoms,
            "recommendations": [cure] if cure and cure != "Not applicable." else [],
            "top_predictions": top_predictions,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "source": source,
            "polyhouse_zone": polyhouse_zone,
        }

    def predict_bgr_frame(
        self,
        frame_bgr: np.ndarray,
        *,
        source: str = "live_webcam",
        confidence_threshold: float = config.DEFAULT_CONFIDENCE_THRESHOLD,
        polyhouse_zone: Optional[str] = None,
    ) -> dict[str, Any]:
        """Run the exact same inference pipeline on an OpenCV BGR video frame."""
        pil_image = bgr_frame_to_pil(frame_bgr)
        return self.predict_pil(
            pil_image,
            source=source,
            confidence_threshold=confidence_threshold,
            polyhouse_zone=polyhouse_zone,
        )

    def get_health_info(self) -> dict[str, Any]:
        return {
            "model_loaded": self.model_loaded,
            "model_path": str(self.model_path),
            "model_error": self.model_error,
            "input_shape": list(self.input_shape) if self.input_shape else [None, 160, 160, 3],
            "output_shape": list(self.output_shape) if self.output_shape else [None, len(self.class_labels)],
            "num_classes": len(self.class_labels),
            "normalization_included": self.normalization_included,
        }
