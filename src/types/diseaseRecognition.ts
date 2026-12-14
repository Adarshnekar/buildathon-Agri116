export type DetectionSource = "live_webcam" | "image_upload";

export type HealthStatus =
  | "healthy"
  | "suspected_disease"
  | "uncertain"
  | "background";

export type CameraConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

export type AlertStatus = "none" | "active" | "deduplicated" | "acknowledged";

export interface TopPrediction {
  class_label: string;
  crop: string;
  disease: string;
  confidence: number;
}

export interface DiseasePrediction {
  class_label: string;
  crop: string;
  disease: string;
  confidence: number;
  confidence_percent: number;
  confidence_threshold: number;
  health_status: HealthStatus;
  status_label: string;
  is_healthy: boolean;
  is_background: boolean;
  description: string;
  cause: string;
  cure: string;
  symptoms: string[];
  recommendations: string[];
  top_predictions: TopPrediction[];
  timestamp: string;
  source: DetectionSource;
  polyhouse_zone?: string | null;
  detection_id?: string;
  image_ref?: string | null;
  alert_status?: AlertStatus;
  // Temporal smoothing metadata (live webcam)
  raw_latest_class?: string;
  raw_latest_confidence?: number;
  temporal_window_size?: number;
  temporal_samples?: number;
  consistent_frames?: number;
  inference_latency_ms?: number;
}

export interface DiseaseAlertRecord {
  id: string;
  detection_id: string;
  created_at: string;
  class_label: string;
  crop: string;
  disease: string;
  confidence: number;
  polyhouse_zone?: string | null;
  image_ref?: string | null;
  status: "active" | "acknowledged";
  consistent_frames: number;
  acknowledged_at?: string | null;
}

export interface DetectionHistoryItem {
  id: string;
  timestamp: string;
  source: DetectionSource;
  crop: string;
  disease: string;
  class_label: string;
  confidence: number;
  health_status: HealthStatus;
  image_ref?: string | null;
  polyhouse_zone?: string | null;
  alert_status: AlertStatus;
  top_predictions: TopPrediction[];
  cause?: string | null;
  cure?: string | null;
}

export interface BackendHealthResponse {
  status: "ok" | "degraded";
  service: string;
  timestamp: string;
  model: {
    model_loaded: boolean;
    model_path: string;
    model_error: string | null;
    input_shape: (number | null)[];
    output_shape: (number | null)[];
    num_classes: number;
    normalization_included: boolean;
  };
  camera: {
    status: CameraConnectionStatus;
    connected: boolean;
  };
}

export interface CameraStatusResponse {
  status: CameraConnectionStatus;
  connected: boolean;
  camera_url: string | null;
  last_valid_url: string | null;
  polyhouse_zone: string | null;
  inference_interval_sec: number;
  confidence_threshold: number;
  reconnect_attempts: number;
  max_reconnect_retries: number;
  frames_captured: number;
  inferences_run: number;
  last_frame_at: string | null;
  stream_fps: number;
  inference_latency_ms: number | null;
  capture_mode: string | null;
  error: string | null;
  has_prediction: boolean;
}

export interface CameraPredictionResponse {
  camera_status: CameraConnectionStatus;
  connected: boolean;
  prediction: DiseasePrediction | null;
  last_alert: DiseaseAlertRecord | null;
  error: string | null;
}

export interface PredictUploadResponse {
  prediction: DiseasePrediction;
  detection: DetectionHistoryItem;
  alert: DiseaseAlertRecord | null;
}

export interface HistoryResponse {
  detections: DetectionHistoryItem[];
  alerts: DiseaseAlertRecord[];
  total: number;
}
