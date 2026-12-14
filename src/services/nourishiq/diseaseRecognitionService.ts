import { db } from "@/lib/firebase";
import { ref as dbRef, set } from "firebase/database";
import type {
  BackendHealthResponse,
  CameraPredictionResponse,
  CameraStatusResponse,
  DetectionHistoryItem,
  DiseaseAlertRecord,
  DiseasePrediction,
  HistoryResponse,
  PredictUploadResponse,
} from "@/types/diseaseRecognition";

/**
 * Resolve configurable AI backend base URL.
 * Empty string defaults to same-origin `/api/*` routed via Vite dev proxy (`http://localhost:8000`).
 */
const RAW_BASE_URL = (import.meta.env.VITE_AI_BACKEND_URL as string | undefined) ?? "";
export const AI_BACKEND_BASE_URL = RAW_BASE_URL.replace(/\/+$/, "");

export function resolveBackendAssetUrl(relativeOrAbsolute?: string | null): string | null {
  if (!relativeOrAbsolute) return null;
  if (/^https?:\/\//i.test(relativeOrAbsolute)) return relativeOrAbsolute;
  return `${AI_BACKEND_BASE_URL}${relativeOrAbsolute.startsWith("/") ? "" : "/"}${relativeOrAbsolute}`;
}

export class BackendApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 500, code = "backend_error") {
    super(message);
    this.name = "BackendApiError";
    this.status = status;
    this.code = code;
  }
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    if (!response.ok) {
      throw new BackendApiError(
        `AI backend returned HTTP ${response.status} (${response.statusText})`,
        response.status,
        "http_error"
      );
    }
  }

  if (!response.ok) {
    const errObj = (payload && typeof payload === "object" ? payload : {}) as {
      message?: string;
      error?: string;
    };
    throw new BackendApiError(
      errObj.message || `Request failed with status ${response.status}`,
      response.status,
      errObj.error || "api_error"
    );
  }

  return payload as T;
}

async function requestWithOfflineGuard<T>(
  input: string,
  init?: RequestInit,
  timeoutMs = 15000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${AI_BACKEND_BASE_URL}${input}`, {
      ...init,
      signal: controller.signal,
    });
    return await parseJsonResponse<T>(response);
  } catch (err) {
    if (err instanceof BackendApiError) throw err;
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new BackendApiError(
        "AI backend request timed out. Check if the local Python server on port 8000 is busy or offline.",
        504,
        "backend_timeout"
      );
    }
    throw new BackendApiError(
      "Cannot reach local AI Disease Recognition backend (port 8000). Start the Python Flask server to enable image & webcam inference.",
      0,
      "backend_offline"
    );
  } finally {
    clearTimeout(timer);
  }
}

export const diseaseRecognitionApi = {
  getHealth(): Promise<BackendHealthResponse> {
    return requestWithOfflineGuard<BackendHealthResponse>("/api/health", undefined, 4000);
  },

  predictImage(
    file: File,
    options?: { zone?: string; confidenceThreshold?: number }
  ): Promise<PredictUploadResponse> {
    const form = new FormData();
    form.append("image", file);
    if (options?.zone) {
      form.append("zone", options.zone);
    }
    if (options?.confidenceThreshold !== undefined) {
      form.append("confidence_threshold", String(options.confidenceThreshold));
    }

    return requestWithOfflineGuard<PredictUploadResponse>(
      "/api/predict",
      {
        method: "POST",
        body: form,
      },
      25000
    );
  },

  connectCamera(params: {
    url: string;
    inferenceIntervalSec?: number;
    confidenceThreshold?: number;
    polyhouseZone?: string;
  }): Promise<CameraStatusResponse> {
    return requestWithOfflineGuard<CameraStatusResponse>(
      "/api/camera/connect",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: params.url,
          inference_interval_sec: params.inferenceIntervalSec,
          confidence_threshold: params.confidenceThreshold,
          polyhouse_zone: params.polyhouseZone,
        }),
      },
      8000
    );
  },

  disconnectCamera(): Promise<CameraStatusResponse> {
    return requestWithOfflineGuard<CameraStatusResponse>(
      "/api/camera/disconnect",
      { method: "POST" },
      5000
    );
  },

  reconnectCamera(): Promise<CameraStatusResponse> {
    return requestWithOfflineGuard<CameraStatusResponse>(
      "/api/camera/reconnect",
      { method: "POST" },
      8000
    );
  },

  updateCameraSettings(params: {
    inferenceIntervalSec?: number;
    confidenceThreshold?: number;
    polyhouseZone?: string;
  }): Promise<CameraStatusResponse> {
    return requestWithOfflineGuard<CameraStatusResponse>(
      "/api/camera/settings",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inference_interval_sec: params.inferenceIntervalSec,
          confidence_threshold: params.confidenceThreshold,
          polyhouse_zone: params.polyhouseZone,
        }),
      },
      5000
    );
  },

  getCameraStatus(): Promise<CameraStatusResponse> {
    return requestWithOfflineGuard<CameraStatusResponse>("/api/camera/status", undefined, 4000);
  },

  getCameraPrediction(): Promise<CameraPredictionResponse> {
    return requestWithOfflineGuard<CameraPredictionResponse>(
      "/api/camera/prediction",
      undefined,
      4000
    );
  },

  getCameraStreamUrl(cacheBustToken: number | string): string {
    return `${AI_BACKEND_BASE_URL}/api/camera/stream?t=${cacheBustToken}`;
  },

  getHistory(filters?: {
    source?: string;
    health_status?: string;
    crop?: string;
    zone?: string;
    alert_status?: string;
    limit?: number;
  }): Promise<HistoryResponse> {
    const query = new URLSearchParams();
    if (filters?.source && filters.source !== "all") query.set("source", filters.source);
    if (filters?.health_status && filters.health_status !== "all")
      query.set("health_status", filters.health_status);
    if (filters?.crop && filters.crop !== "all") query.set("crop", filters.crop);
    if (filters?.zone && filters.zone !== "all") query.set("zone", filters.zone);
    if (filters?.alert_status && filters.alert_status !== "all")
      query.set("alert_status", filters.alert_status);
    if (filters?.limit) query.set("limit", String(filters.limit));
    const qs = query.toString();
    return requestWithOfflineGuard<HistoryResponse>(
      `/api/history${qs ? `?${qs}` : ""}`,
      undefined,
      5000
    );
  },

  acknowledgeAlert(alertId: string): Promise<{ acknowledged: boolean; alert_id: string }> {
    return requestWithOfflineGuard(
      `/api/alerts/${encodeURIComponent(alertId)}/acknowledge`,
      { method: "POST" },
      5000
    );
  },
};

/**
 * Synchronize meaningful disease recognition events to Firebase RTDB
 * under `nourishIQ/diseaseRecognition/{latest,alerts,history}` without
 * blocking or failing local inference when Firebase is offline/unavailable.
 */
export async function syncDiseaseEventToFirebase(params: {
  prediction: DiseasePrediction;
  detection?: DetectionHistoryItem | null;
  alert?: DiseaseAlertRecord | null;
}): Promise<void> {
  const { prediction, detection, alert } = params;

  // Never stream continuous uncertain or background frames to Firebase
  if (
    prediction.health_status !== "suspected_disease" &&
    prediction.health_status !== "healthy"
  ) {
    return;
  }

  try {
    const summaryPayload = {
      crop: prediction.crop,
      disease: prediction.disease,
      classLabel: prediction.class_label,
      confidence: prediction.confidence,
      confidencePercent: prediction.confidence_percent,
      healthStatus: prediction.health_status,
      source: prediction.source,
      polyhouseZone: prediction.polyhouse_zone || "Unassigned",
      timestamp: prediction.timestamp,
      alertStatus: prediction.alert_status || "none",
    };

    await set(dbRef(db, "nourishIQ/diseaseRecognition/latest"), summaryPayload);

    if (detection) {
      await set(
        dbRef(db, `nourishIQ/diseaseRecognition/history/${detection.id}`),
        {
          id: detection.id,
          timestamp: detection.timestamp,
          source: detection.source,
          crop: detection.crop,
          disease: detection.disease,
          confidence: detection.confidence,
          healthStatus: detection.health_status,
          polyhouseZone: detection.polyhouse_zone || null,
          alertStatus: detection.alert_status,
          imageRef: detection.image_ref || null,
        }
      );
    }

    if (alert) {
      await set(dbRef(db, `nourishIQ/diseaseRecognition/alerts/${alert.id}`), {
        id: alert.id,
        detectionId: alert.detection_id,
        createdAt: alert.created_at,
        crop: alert.crop,
        disease: alert.disease,
        confidence: alert.confidence,
        polyhouseZone: alert.polyhouse_zone || null,
        consistentFrames: alert.consistent_frames,
        status: alert.status,
      });
    }
  } catch {
    // Preserve local inference functionality if Firebase RTDB is unavailable
  }
}

export async function syncAlertAcknowledgeToFirebase(alertId: string): Promise<void> {
  try {
    await set(
      dbRef(db, `nourishIQ/diseaseRecognition/alerts/${alertId}/status`),
      "acknowledged"
    );
  } catch {
    // Ignore offline Firebase failure
  }
}
