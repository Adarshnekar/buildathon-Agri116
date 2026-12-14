import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Loader2,
  Play,
  RefreshCw,
  Square,
  Video,
  VideoOff,
  Wifi,
  SlidersHorizontal,
} from "lucide-react";
import { toast } from "sonner";
import {
  BackendApiError,
  diseaseRecognitionApi,
  syncDiseaseEventToFirebase,
} from "@/services/nourishiq/diseaseRecognitionService";
import type {
  CameraConnectionStatus,
  CameraStatusResponse,
  DiseaseAlertRecord,
  DiseasePrediction,
} from "@/types/diseaseRecognition";

interface LiveCameraProps {
  backendOnline: boolean;
  modelLoaded: boolean;
  confidenceThreshold: number;
  polyhouseZone: string;
  onPredictionUpdate: (prediction: DiseasePrediction | null) => void;
  onAlertTriggered: (alert: DiseaseAlertRecord) => void;
  onHistoryMutated: () => void;
}

const DEFAULT_CAMERA_URL =
  (import.meta.env.VITE_DEFAULT_CAMERA_URL as string | undefined)?.trim() ||
  "http://172.30.221.94:8080/video";

function connectionBadge(status: CameraConnectionStatus) {
  switch (status) {
    case "connected":
      return {
        label: "Connected · Streaming",
        cls: "bg-leaf-soft text-leaf border-leaf/30",
      };
    case "connecting":
      return {
        label: "Connecting...",
        cls: "bg-water-soft text-water border-water/30",
      };
    case "reconnecting":
      return {
        label: "Reconnecting...",
        cls: "bg-sun-soft text-sun border-sun/30",
      };
    case "error":
      return {
        label: "Stream Error",
        cls: "bg-destructive/10 text-destructive border-destructive/30",
      };
    case "disconnected":
    default:
      return {
        label: "Disconnected",
        cls: "bg-secondary text-muted-foreground border-border",
      };
  }
}

export default function LiveCamera({
  backendOnline,
  modelLoaded,
  confidenceThreshold,
  polyhouseZone,
  onPredictionUpdate,
  onAlertTriggered,
  onHistoryMutated,
}: LiveCameraProps) {
  const [cameraUrl, setCameraUrl] = useState<string>(DEFAULT_CAMERA_URL);
  const [inferenceIntervalSec, setInferenceIntervalSec] = useState<number>(1.0);
  const [statusInfo, setStatusInfo] = useState<CameraStatusResponse | null>(null);
  const [cameraStatus, setCameraStatus] = useState<CameraConnectionStatus>("disconnected");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [streamKey, setStreamKey] = useState<number>(0);

  const activeSessionRef = useRef<boolean>(false);
  const lastAlertIdRef = useRef<string | null>(null);
  const lastSyncedDetectionIdRef = useRef<string | null>(null);

  // Clean up active IP Webcam stream when switching modes or leaving NourishIQ
  useEffect(() => {
    return () => {
      if (activeSessionRef.current) {
        activeSessionRef.current = false;
        diseaseRecognitionApi.disconnectCamera().catch(() => undefined);
      }
      onPredictionUpdate(null);
    };
  }, []);

  // Push threshold or interval updates live if connected
  useEffect(() => {
    if (!activeSessionRef.current) return;
    diseaseRecognitionApi
      .updateCameraSettings({
        inferenceIntervalSec,
        confidenceThreshold,
        polyhouseZone,
      })
      .catch(() => undefined);
  }, [inferenceIntervalSec, confidenceThreshold, polyhouseZone]);

  // Poll camera status & latest temporal prediction while stream session is active
  useEffect(() => {
    if (
      cameraStatus === "disconnected" ||
      cameraStatus === "error"
    ) {
      return;
    }

    let cancelled = false;
    const poll = async () => {
      try {
        const [st, predRes] = await Promise.all([
          diseaseRecognitionApi.getCameraStatus(),
          diseaseRecognitionApi.getCameraPrediction(),
        ]);
        if (cancelled) return;

        setStatusInfo(st);
        setCameraStatus(st.status);

        if (st.error) {
          setErrorMessage(st.error);
        } else if (st.status === "connected") {
          setErrorMessage(null);
        }

        if (st.status === "disconnected" || st.status === "error") {
          activeSessionRef.current = false;
          onPredictionUpdate(null);
          return;
        }

        if (predRes.prediction) {
          onPredictionUpdate(predRes.prediction);
          const detId = predRes.prediction.detection_id;
          if (detId && detId !== lastSyncedDetectionIdRef.current) {
            lastSyncedDetectionIdRef.current = detId;
            onHistoryMutated();
            void syncDiseaseEventToFirebase({
              prediction: predRes.prediction,
              alert: predRes.last_alert,
            });
          }
        }

        if (predRes.last_alert && predRes.last_alert.id !== lastAlertIdRef.current) {
          lastAlertIdRef.current = predRes.last_alert.id;
          onAlertTriggered(predRes.last_alert);
          toast.warning(`Consistent Disease Alert: ${predRes.last_alert.crop}`, {
            description: `${predRes.last_alert.disease} detected across ${predRes.last_alert.consistent_frames} frames.`,
          });
          onHistoryMutated();
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof BackendApiError) {
          setErrorMessage(err.message);
        }
      }
    };

    void poll();
    const timer = setInterval(poll, Math.max(500, Math.min(1000, inferenceIntervalSec * 1000)));
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [cameraStatus, inferenceIntervalSec]);

  const handleConnect = async () => {
    setErrorMessage(null);
    setIsBusy(true);
    onPredictionUpdate(null);
    try {
      const res = await diseaseRecognitionApi.connectCamera({
        url: cameraUrl.trim(),
        inferenceIntervalSec,
        confidenceThreshold,
        polyhouseZone,
      });
      setStatusInfo(res);
      setCameraStatus(res.status);
      if (res.camera_url) {
        setCameraUrl(res.camera_url);
      }
      activeSessionRef.current = res.status !== "disconnected" && res.status !== "error";
      setStreamKey((k) => k + 1);
      if (res.error) {
        setErrorMessage(res.error);
      } else {
        toast.success("IP Webcam stream connected", {
          description: `Inference interval set to ${inferenceIntervalSec}s.`,
        });
      }
    } catch (err) {
      activeSessionRef.current = false;
      setCameraStatus("error");
      const msg = err instanceof Error ? err.message : "Failed to connect to camera stream.";
      setErrorMessage(msg);
      toast.error("Camera Connection Failed", { description: msg });
    } finally {
      setIsBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setIsBusy(true);
    activeSessionRef.current = false;
    try {
      const res = await diseaseRecognitionApi.disconnectCamera();
      setStatusInfo(res);
      setCameraStatus("disconnected");
      setErrorMessage(null);
      onPredictionUpdate(null);
      toast.info("IP Webcam disconnected and stale predictions cleared.");
    } catch (err) {
      setCameraStatus("disconnected");
      onPredictionUpdate(null);
      if (err instanceof Error) setErrorMessage(err.message);
    } finally {
      setIsBusy(false);
    }
  };

  const handleReconnect = async () => {
    setIsBusy(true);
    setErrorMessage(null);
    onPredictionUpdate(null);
    try {
      const res = await diseaseRecognitionApi.reconnectCamera();
      setStatusInfo(res);
      setCameraStatus(res.status);
      if (res.camera_url) {
        setCameraUrl(res.camera_url);
      }
      activeSessionRef.current = res.status !== "disconnected" && res.status !== "error";
      setStreamKey((k) => k + 1);
      if (res.error) setErrorMessage(res.error);
    } catch (err) {
      setCameraStatus("error");
      const msg = err instanceof Error ? err.message : "Reconnect failed.";
      setErrorMessage(msg);
    } finally {
      setIsBusy(false);
    }
  };

  const badge = connectionBadge(cameraStatus);
  const canConnect = backendOnline && modelLoaded && !isBusy;
  const isStreaming = cameraStatus === "connected" || cameraStatus === "connecting" || cameraStatus === "reconnecting";

  return (
    <div className="space-y-4">
      {/* Camera Connection Controls */}
      <div className="rounded-2xl border border-border bg-secondary/25 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Video className="h-4 w-4 text-primary" />
            <span className="text-xs font-bold text-foreground">
              Android IP Webcam Stream (Local Network Only)
            </span>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border self-start sm:self-auto ${badge.cls}`}
          >
            <Wifi className="h-3 w-3" />
            {badge.label}
          </span>
        </div>

        <div className="flex flex-col lg:flex-row gap-2.5">
          <input
            type="text"
            value={cameraUrl}
            onChange={(e) => setCameraUrl(e.target.value)}
            placeholder={DEFAULT_CAMERA_URL}
            disabled={isStreaming && !isBusy}
            aria-label="IP Webcam MJPEG Stream URL"
            className="flex-1 h-10 px-3 rounded-xl border border-input bg-card text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-65"
          />

          <div className="flex flex-wrap items-center gap-2">
            {!isStreaming ? (
              <button
                type="button"
                onClick={handleConnect}
                disabled={!canConnect || !cameraUrl.trim()}
                className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 transition-colors cursor-pointer disabled:opacity-50"
              >
                {isBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                <span>Connect</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-destructive text-white text-xs font-bold hover:bg-destructive/90 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Square className="h-3.5 w-3.5" />
                <span>Disconnect</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleReconnect}
              disabled={!canConnect || !cameraUrl.trim()}
              className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl border border-input bg-card text-xs font-bold text-foreground hover:bg-secondary transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isBusy ? "animate-spin" : ""}`} />
              <span>Reconnect</span>
            </button>
          </div>
        </div>

        {/* Frequency Control & Hint */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-3.5 w-3.5 text-primary" />
            <label htmlFor="inference-interval-select" className="font-semibold text-foreground">
              Inference Frequency:
            </label>
            <select
              id="inference-interval-select"
              value={inferenceIntervalSec}
              onChange={(e) => setInferenceIntervalSec(Number(e.target.value))}
              className="h-7 px-2 rounded-lg border border-input bg-card text-[11px] font-bold text-foreground focus:outline-none"
            >
              <option value={0.5}>Every 0.5s (Fast)</option>
              <option value={1.0}>Every 1.0s (Default)</option>
              <option value={2.0}>Every 2.0s</option>
              <option value={3.0}>Every 3.0s</option>
              <option value={5.0}>Every 5.0s (Low CPU)</option>
            </select>
          </div>

          <span>
            Enter base URL or <code className="font-mono text-foreground">/video</code> stream (auto-normalized). Example:{" "}
            <code className="font-mono text-foreground">{DEFAULT_CAMERA_URL}</code>
          </span>
        </div>
      </div>

      {/* Error Banner */}
      {errorMessage && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Camera Stream Notice</p>
            <p className="text-[11px] mt-0.5">{errorMessage}</p>
          </div>
        </div>
      )}

      {/* Live Video Preview Container */}
      <div className="relative rounded-2xl border border-border bg-dark-green/95 overflow-hidden aspect-video max-h-[420px] flex items-center justify-center">
        {isStreaming && streamKey > 0 ? (
          <img
            key={streamKey}
            src={diseaseRecognitionApi.getCameraStreamUrl(streamKey)}
            alt="Live Polyhouse IP Webcam Feed"
            className="w-full h-full object-contain"
          />
        ) : (
          <div className="text-center p-6 space-y-2 text-white/75">
            <VideoOff className="h-10 w-10 mx-auto text-white/45" />
            <p className="text-xs font-bold text-white">IP Webcam Stream Inactive</p>
            <p className="text-[11px] max-w-sm mx-auto text-white/65">
              Launch the IP Webcam app on your Android phone, tap &ldquo;Start server&rdquo;, enter
              the local <code className="text-white">/video</code> URL above, and click Connect.
            </p>
          </div>
        )}

        {/* Stream Metrics Overlay */}
        {statusInfo && isStreaming && (
          <div className="absolute bottom-2.5 left-2.5 right-2.5 flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-black/65 backdrop-blur-xs text-[10px] font-mono text-white">
            <span>FPS: {statusInfo.stream_fps?.toFixed(1) ?? "0.0"}</span>
            <span>
              AI Latency:{" "}
              {statusInfo.inference_latency_ms !== null && statusInfo.inference_latency_ms !== undefined
                ? `${statusInfo.inference_latency_ms.toFixed(0)} ms`
                : "pending"}
            </span>
            <span>Frames: {statusInfo.frames_captured}</span>
            <span>Inferences: {statusInfo.inferences_run}</span>
            <span>Mode: {statusInfo.capture_mode || "opencv"}</span>
          </div>
        )}
      </div>
    </div>
  );
}
