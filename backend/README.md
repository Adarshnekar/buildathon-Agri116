# NourishIQ AI Plant Disease Recognition Backend

Modular Python 3.11 + Flask + TensorFlow/Keras + OpenCV + SQLite inference service powering the **AI Disease Recognition** module inside QuantumGrow's **NourishIQ**.

## Architecture

- `app.py` — Flask REST API & MJPEG live streaming server (port `8000`).
- `config.py` — Environment-configurable paths, thresholds, upload limits, and timeouts.
- `core/preprocessing.py` — Shared deterministic preprocessing pipeline (`160x160` RGB, `[0..255]` float32 for EfficientNetB4 internal rescaling) used identically for uploaded photos and OpenCV BGR camera frames.
- `core/inference.py` — Thread-safe single-instance Keras loader and classifier for the 39 PlantVillage classes. Extracts pre-sigmoid logits from `dense_1` to break float32 sigmoid saturation ties and compute calibrated softmax confidence scores.
- `services/camera.py` — Decoupled OpenCV MJPEG capture thread and inference worker thread, bounded reconnection retries, 5-frame temporal prediction smoothing, local-network URL validation (`192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`, `localhost`, `.local`), and automatic resource/prediction cleanup on disconnect.
- `services/alerts.py` & `services/history.py` — SQLite persistence (`backend/data/disease_history.db`) with alert consistency checks and cooldown-based duplicate suppression.
- `scripts/validate_model.py` & `scripts/test_camera.py` — Standalone verification utilities.

## Licensing & Model Setup

The trained model `plant_disease_recog_model_pwp.keras` and 39-class label schema originate from the reference project `kumarvivek9088/Plant-Disease-Recognition-System`. Note that the reference GitHub repository does not include an explicit open-source `LICENSE` file; accordingly, model binaries are **not redistributed or committed** in this repository.

Download the model locally for authorized demonstration/research use:
1. Download `plant_disease_recog_model_pwp.keras` from:
   https://drive.google.com/file/d/1Ond7UzrNOfdAXWedjlZr2sDXYU6MRBuj/view?usp=sharing
2. Place it at:
   `backend/models/plant_disease_recog_model_pwp.keras`

## Setup & Run (Windows PowerShell)

```powershell
# 1. Create Python 3.11 virtual environment
py -3.11 -m venv backend\.venv

# 2. Install Python dependencies
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt

# 3. Validate model shapes, labels, and upload/camera parity
backend\.venv\Scripts\python.exe -m backend.scripts.validate_model

# 4. Run Flask API server on port 8000
backend\.venv\Scripts\python.exe -m backend.app
```

## Run Tests

```powershell
backend\.venv\Scripts\python.exe -m pytest backend\tests\test_disease_backend.py -v
```
