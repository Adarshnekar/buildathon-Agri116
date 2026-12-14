import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  MapPin,
  ServerOff,
  Sliders,
  Upload,
  Video,
} from "lucide-react";
import { toast } from "sonner";
import {
  diseaseRecognitionApi,
  syncAlertAcknowledgeToFirebase,
} from "@/services/nourishiq/diseaseRecognitionService";
import type {
  DiseaseAlertRecord,
  DiseasePrediction,
} from "@/types/diseaseRecognition";
import LiveCamera from "./LiveCamera";
import ImageUpload from "./ImageUpload";
import PredictionResult from "./PredictionResult";
import DiseaseInformation from "./DiseaseInformation";
import DiseaseAlert from "./DiseaseAlert";
import DetectionHistory from "./DetectionHistory";

interface DiseaseRecognitionProps {
  cropName?: string;
  growthStage?: string;
  polyhouseRegion?: string;
  currentTemp?: number;
  currentHumidity?: number;
  currentSoilMoisture?: number;
}

type DetectionMode = "live_camera" | "upload_image";

export default function DiseaseRecognition({
  cropName,
  growthStage,
  polyhouseRegion = "Zone A",
  currentTemp,
  currentHumidity,
  currentSoilMoisture,
}: DiseaseRecognitionProps) {
  const queryClient = useQueryClient();

  const [mode, setMode] = useState<DetectionMode>("upload_image");
  const [confidenceThreshold, setConfidenceThreshold] = useState<number>(0.8);
  const [polyhouseZone, setPolyhouseZone] = useState<string>(polyhouseRegion);
  const [livePrediction, setLivePrediction] = useState<DiseasePrediction | null>(null);
  const [uploadPrediction, setUploadPrediction] = useState<DiseasePrediction | null>(null);

  // Health polling via TanStack Query
  const healthQuery = useQuery({
    queryKey: ["nourishiq", "disease-ai", "health"],
    queryFn: () => diseaseRecognitionApi.getHealth(),
    refetchInterval: 10000,
    retry: false,
  });

  // SQLite Detection History & Alerts via TanStack Query
  const historyQuery = useQuery({
    queryKey: ["nourishiq", "disease-ai", "history"],
    queryFn: () => diseaseRecognitionApi.getHistory({ limit: 100 }),
    refetchInterval: mode === "live_camera" ? 5000 : false,
    retry: false,
  });

  const backendOnline = healthQuery.isSuccess;
  const modelLoaded = Boolean(healthQuery.data?.model?.model_loaded);
  const modelError = healthQuery.data?.model?.model_error;

  const activePrediction = mode === "live_camera" ? livePrediction : uploadPrediction;

  const handleModeSwitch = (nextMode: DetectionMode) => {
    if (nextMode === mode) return;
    if (mode === "live_camera") {
      // Clear stale live prediction immediately on mode switch (LiveCamera unmount also disconnects stream)
      setLivePrediction(null);
    }
    setMode(nextMode);
  };

  const refreshHistory = () => {
    void queryClient.invalidateQueries({ queryKey: ["nourishiq", "disease-ai", "history"] });
  };

  const handleAcknowledgeAlert = async (alertId: string) => {
    try {
      await diseaseRecognitionApi.acknowledgeAlert(alertId);
      void syncAlertAcknowledgeToFirebase(alertId);
      refreshHistory();
      toast.success("Disease alert acknowledged");
    } catch (err) {
      toast.error("Failed to acknowledge alert", {
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  return (
    <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-xs space-y-5">
      {/* Section Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-border/60 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-bold uppercase tracking-wider border border-primary/20">
              <Cpu className="h-3 w-3" />
              TensorFlow / Keras · 39 Classes
            </span>

            {backendOnline ? (
              modelLoaded ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-leaf-soft text-leaf text-[10px] font-bold border border-leaf/25">
                  <CheckCircle2 className="h-3 w-3" />
                  AI Engine Ready
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-sun-soft text-sun text-[10px] font-bold border border-sun/25">
                  <AlertTriangle className="h-3 w-3" />
                  Backend Online · Model File Missing
                </span>
              )
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-secondary text-muted-foreground text-[10px] font-bold border border-border">
                <ServerOff className="h-3 w-3" />
                AI Backend Offline (Port 8000)
              </span>
            )}
          </div>

          <h3 className="text-lg font-extrabold text-foreground tracking-tight mt-1.5">
            AI Disease Recognition
          </h3>
          <p className="text-xs text-muted-foreground">
            Unified 160×160 EfficientNetB4 vision inference across real-time Android IP Webcam streams and uploaded leaf photographs.
          </p>
        </div>

        {/* Mode Switcher */}
        <div className="flex items-center gap-1.5 rounded-xl border border-border bg-secondary/60 p-1 self-start lg:self-auto">
          <button
            type="button"
            onClick={() => handleModeSwitch("live_camera")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              mode === "live_camera"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Video className="h-3.5 w-3.5" />
            <span>Live IP Webcam</span>
          </button>

          <button
            type="button"
            onClick={() => handleModeSwitch("upload_image")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              mode === "upload_image"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Upload Image</span>
          </button>
        </div>
      </div>

      {/* Offline / Missing Model Diagnostic Banner */}
      {!backendOnline && (
        <div className="rounded-xl border border-sun/35 bg-sun-soft/40 p-3.5 text-xs text-foreground flex items-start gap-2.5">
          <ServerOff className="h-4 w-4 text-sun shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Local Python AI Backend is Not Reachable on Port 8000</p>
            <p className="text-[11px] text-muted-foreground">
              Existing NourishIQ crop nutrition, growth tracking, and ESP32 telemetry remain active. To
              enable AI Disease Recognition, start the Flask backend locally with{" "}
              <code className="font-mono text-foreground">
                backend\.venv\Scripts\python.exe -m backend.app
              </code>
              .
            </p>
          </div>
        </div>
      )}

      {backendOnline && !modelLoaded && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Trained Keras Model Missing</p>
            <p className="text-[11px]">
              {modelError ||
                "Download plant_disease_recog_model_pwp.keras into backend/models/ and restart the backend."}
            </p>
          </div>
        </div>
      )}

      {/* Shared Confidence Threshold & Polyhouse Zone Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-border bg-secondary/20 p-3.5 text-xs">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sliders className="h-3.5 w-3.5 text-primary" />
            <span className="font-bold text-foreground">Confidence Threshold:</span>
            <span className="font-mono font-extrabold text-primary tabular-nums">
              {Math.round(confidenceThreshold * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={50}
            max={95}
            step={5}
            value={Math.round(confidenceThreshold * 100)}
            onChange={(e) => setConfidenceThreshold(Number(e.target.value) / 100)}
            aria-label="Confidence threshold percentage"
            className="w-32 accent-primary cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MapPin className="h-3.5 w-3.5 text-leaf" />
            <span className="font-bold text-foreground">Polyhouse Zone:</span>
          </div>
          <input
            type="text"
            value={polyhouseZone}
            onChange={(e) => setPolyhouseZone(e.target.value)}
            placeholder="e.g. Zone A"
            className="h-8 px-2.5 rounded-lg border border-input bg-card text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-44"
          />
        </div>
      </div>

      {/* Active Alerts */}
      <DiseaseAlert
        alerts={historyQuery.data?.alerts || []}
        onAcknowledge={handleAcknowledgeAlert}
      />

      {/* Mode Content */}
      {mode === "live_camera" ? (
        <LiveCamera
          backendOnline={backendOnline}
          modelLoaded={modelLoaded}
          confidenceThreshold={confidenceThreshold}
          polyhouseZone={polyhouseZone}
          onPredictionUpdate={setLivePrediction}
          onAlertTriggered={(_alert: DiseaseAlertRecord) => refreshHistory()}
          onHistoryMutated={refreshHistory}
        />
      ) : (
        <ImageUpload
          backendOnline={backendOnline}
          modelLoaded={modelLoaded}
          confidenceThreshold={confidenceThreshold}
          polyhouseZone={polyhouseZone}
          onPredictionComplete={setUploadPrediction}
          onAlertTriggered={(_alert: DiseaseAlertRecord) => refreshHistory()}
          onHistoryMutated={refreshHistory}
        />
      )}

      {/* Prediction & Advisory Panels */}
      <PredictionResult
        prediction={activePrediction}
        isInactive={mode === "live_camera" && !livePrediction}
      />

      <DiseaseInformation
        prediction={activePrediction}
        cropName={cropName}
        growthStage={growthStage}
        currentTemp={currentTemp}
        currentHumidity={currentHumidity}
        currentSoilMoisture={currentSoilMoisture}
      />

      {/* Detection History */}
      <DetectionHistory
        detections={historyQuery.data?.detections || []}
        loading={historyQuery.isFetching}
        onRefresh={refreshHistory}
      />
    </div>
  );
}
