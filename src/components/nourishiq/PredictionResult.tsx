import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  Info,
  Layers,
  MapPin,
  ScanLine,
  ShieldAlert,
  Sparkles,
  Video,
  Upload,
} from "lucide-react";
import type { DiseasePrediction, HealthStatus } from "@/types/diseaseRecognition";
import { resolveBackendAssetUrl } from "@/services/nourishiq/diseaseRecognitionService";

interface PredictionResultProps {
  prediction: DiseasePrediction | null;
  isInactive?: boolean;
  emptyMessage?: string;
}

function getStatusStyles(status?: HealthStatus, isInactive?: boolean) {
  if (isInactive || !status) {
    return {
      label: "Inactive / Disconnected",
      badgeClass: "bg-secondary text-muted-foreground border-border",
      cardAccentClass: "border-border",
      scoreClass: "text-muted-foreground",
      Icon: ScanLine,
    };
  }

  switch (status) {
    case "healthy":
      return {
        label: "Healthy",
        badgeClass: "bg-leaf-soft text-leaf border-leaf/30",
        cardAccentClass: "border-leaf/35",
        scoreClass: "text-leaf",
        Icon: CheckCircle2,
      };
    case "suspected_disease":
      return {
        label: "Suspected Disease",
        badgeClass: "bg-destructive/10 text-destructive border-destructive/30",
        cardAccentClass: "border-destructive/35",
        scoreClass: "text-destructive",
        Icon: ShieldAlert,
      };
    case "uncertain":
      return {
        label: "Uncertain Prediction",
        badgeClass: "bg-sun-soft text-sun border-sun/30",
        cardAccentClass: "border-sun/35",
        scoreClass: "text-sun",
        Icon: HelpCircle,
      };
    case "background":
    default:
      return {
        label: "Background / No Leaf",
        badgeClass: "bg-secondary text-muted-foreground border-border",
        cardAccentClass: "border-border",
        scoreClass: "text-muted-foreground",
        Icon: Layers,
      };
  }
}

export default function PredictionResult({
  prediction,
  isInactive = false,
  emptyMessage = "Connect an IP Webcam or upload a plant leaf photograph to view AI classification results.",
}: PredictionResultProps) {
  if (!prediction) {
    const idleStyle = getStatusStyles(undefined, true);
    return (
      <div className="rounded-2xl border border-border bg-card p-5 shadow-2xs space-y-3">
        <div className="flex items-center justify-between border-b border-border/60 pb-3">
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Classification Output
          </span>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${idleStyle.badgeClass}`}
          >
            <idleStyle.Icon className="h-3.5 w-3.5" />
            {idleStyle.label}
          </span>
        </div>
        <div className="py-6 text-center space-y-1.5">
          <ScanLine className="h-8 w-8 mx-auto text-muted-foreground/60" />
          <p className="text-xs font-semibold text-foreground">No Active Prediction</p>
          <p className="text-[11px] text-muted-foreground max-w-md mx-auto">{emptyMessage}</p>
        </div>
      </div>
    );
  }

  const styles = getStatusStyles(prediction.health_status, isInactive);
  const snapshotUrl = resolveBackendAssetUrl(prediction.image_ref);

  return (
    <div className={`rounded-2xl border bg-card p-5 shadow-xs space-y-4 ${styles.cardAccentClass}`}>
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-border/60 pb-3.5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${styles.badgeClass}`}
            >
              <styles.Icon className="h-3.5 w-3.5" />
              {styles.label}
            </span>

            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-secondary text-muted-foreground text-[10px] font-semibold">
              {prediction.source === "live_webcam" ? (
                <>
                  <Video className="h-3 w-3" />
                  Live IP Webcam
                </>
              ) : (
                <>
                  <Upload className="h-3 w-3" />
                  Image Upload
                </>
              )}
            </span>

            {prediction.polyhouse_zone && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-semibold">
                <MapPin className="h-3 w-3" />
                {prediction.polyhouse_zone}
              </span>
            )}
          </div>

          <h4 className="text-lg font-extrabold text-foreground tracking-tight pt-1">
            {prediction.crop} — {prediction.disease}
          </h4>
          <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
            <Clock className="h-3 w-3" />
            <span>{new Date(prediction.timestamp).toLocaleString()}</span>
            {prediction.temporal_samples && prediction.consistent_frames && (
              <span className="ml-1 font-semibold text-foreground">
                · Temporal smoothing: {prediction.consistent_frames}/{prediction.temporal_samples} frames consistent
              </span>
            )}
          </p>
        </div>

        {/* Confidence Readout */}
        <div className="flex items-center gap-3 self-start sm:self-auto">
          {snapshotUrl && (
            <img
              src={snapshotUrl}
              alt={`${prediction.crop} snapshot`}
              className="h-14 w-14 rounded-xl object-cover border border-border shrink-0"
            />
          )}
          <div className="text-right">
            <span className={`text-2xl font-black tabular-nums ${styles.scoreClass}`}>
              {prediction.confidence_percent.toFixed(1)}%
            </span>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Model Score (Thr {Math.round(prediction.confidence_threshold * 100)}%)
            </p>
          </div>
        </div>
      </div>

      {/* Top Candidate Scores */}
      {prediction.top_predictions && prediction.top_predictions.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
            <Sparkles className="h-3 w-3 text-primary" />
            Top Whole-Image Classification Candidates (39-Class Model)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {prediction.top_predictions.map((cand, idx) => (
              <div
                key={cand.class_label}
                className={`rounded-xl border px-3 py-2 text-xs ${
                  idx === 0
                    ? "border-primary/30 bg-primary-soft/20"
                    : "border-border bg-secondary/30"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-foreground truncate">{cand.crop}</span>
                  <span className="font-mono font-bold text-[11px] tabular-nums text-foreground">
                    {(cand.confidence * 100).toFixed(1)}%
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground truncate">{cand.disease}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Classifier Scope & Accuracy Disclaimer */}
      <div className="rounded-xl border border-border/80 bg-secondary/40 p-3 text-[11px] text-muted-foreground flex items-start gap-2">
        <Info className="h-4 w-4 shrink-0 text-primary mt-0.5" />
        <p>
          <strong className="text-foreground">Model Scope Notice:</strong> AI model confidence reflects
          whole-image pattern similarity across 39 PlantVillage classes and does{" "}
          <strong>not</strong> represent verified diagnostic accuracy or individual leaf/plant bounding-box
          localization. Visually inspect foliage and consult an agronomist before applying chemical treatments.
        </p>
      </div>

      {prediction.health_status === "uncertain" && (
        <div className="rounded-xl border border-sun/30 bg-sun-soft/50 p-3 text-[11px] text-sun flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <p>
            Confidence is below the configured {Math.round(prediction.confidence_threshold * 100)}%
            threshold. Reposition the camera closer to a single well-lit leaf against a clean background
            and re-evaluate.
          </p>
        </div>
      )}
    </div>
  );
}
