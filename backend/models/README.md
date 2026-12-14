# Model Directory

Place the trained TensorFlow/Keras plant disease recognition model here:

```
backend/models/plant_disease_recog_model_pwp.keras
```

Download from Google Drive (referenced by `kumarvivek9088/Plant-Disease-Recognition-System`):
- URL: https://drive.google.com/file/d/1Ond7UzrNOfdAXWedjlZr2sDXYU6MRBuj/view?usp=sharing

Or using `gdown` inside `backend/.venv`:
```powershell
backend\.venv\Scripts\python.exe -m gdown --id 1Ond7UzrNOfdAXWedjlZr2sDXYU6MRBuj -O backend/models/plant_disease_recog_model_pwp.keras
```

> **Note:** Model binary files (`*.keras`, `*.h5`, `*.pb`) are excluded from Git via `.gitignore`.
