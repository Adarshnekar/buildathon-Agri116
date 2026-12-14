import React, { useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import {
  diseaseRecognitionApi,
  syncDiseaseEventToFirebase,
} from "@/services/nourishiq/diseaseRecognitionService";
import type {
  DiseaseAlertRecord,
  DiseasePrediction,
} from "@/types/diseaseRecognition";

interface ImageUploadProps {
  backendOnline: boolean;
  modelLoaded: boolean;
  confidenceThreshold: number;
  polyhouseZone: string;
  onPredictionComplete: (prediction: DiseasePrediction) => void;
  onAlertTriggered: (alert: DiseaseAlertRecord) => void;
  onHistoryMutated: () => void;
}

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/jpg", "image/png"]);

export default function ImageUpload({
  backendOnline,
  modelLoaded,
  confidenceThreshold,
  polyhouseZone,
  onPredictionComplete,
  onAlertTriggered,
  onHistoryMutated,
}: ImageUploadProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const validateAndSelectFile = (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);

    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    const validExt = ["jpg", "jpeg", "png"].includes(ext);
    const validMime = file.type ? ALLOWED_MIME.has(file.type.toLowerCase()) : validExt;

    if (!validExt && !validMime) {
      const msg = "Unsupported image format. Please select a JPG, JPEG, or PNG plant leaf photograph.";
      setErrorMsg(msg);
      toast.error("Invalid Image Format", { description: msg });
      return;
    }

    if (file.size === 0) {
      const msg = "Selected file is empty (0 bytes). Please choose another image.";
      setErrorMsg(msg);
      toast.error("Empty Image File", { description: msg });
      return;
    }

    if (file.size > MAX_BYTES) {
      const msg = "Image exceeds the 10 MB upload limit. Please compress or crop the photograph.";
      setErrorMsg(msg);
      toast.error("Image Too Large", { description: msg });
      return;
    }

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }

    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    validateAndSelectFile(e.target.files?.[0]);
    e.target.value = "";
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    validateAndSelectFile(e.dataTransfer.files?.[0]);
  };

  const handleClear = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(null);
    setPreviewUrl(null);
    setErrorMsg(null);
  };

  const handleAnalyse = async () => {
    if (!selectedFile) {
      setErrorMsg("Please select or capture a plant leaf photograph first.");
      return;
    }

    setErrorMsg(null);
    setIsAnalyzing(true);
    try {
      const res = await diseaseRecognitionApi.predictImage(selectedFile, {
        zone: polyhouseZone,
        confidenceThreshold,
      });

      onPredictionComplete(res.prediction);
      onHistoryMutated();

      if (res.alert) {
        onAlertTriggered(res.alert);
      }

      void syncDiseaseEventToFirebase({
        prediction: res.prediction,
        detection: res.detection,
        alert: res.alert,
      });

      toast.success("AI Leaf Classification Complete", {
        description: `${res.prediction.crop} — ${res.prediction.disease} (${res.prediction.confidence_percent.toFixed(1)}%)`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Image analysis failed.";
      setErrorMsg(msg);
      toast.error("Analysis Failed", { description: msg });
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Hidden Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".jpg,.jpeg,.png,image/jpeg,image/png"
        onChange={handleFileChange}
        className="hidden"
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/jpeg,image/png"
        capture="environment"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Drag-and-Drop / Preview Card */}
      {!previewUrl ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors ${
            isDragging
              ? "border-primary bg-primary-soft/30"
              : "border-input bg-secondary/20 hover:bg-secondary/35"
          }`}
        >
          <div className="mx-auto h-12 w-12 rounded-2xl bg-secondary flex items-center justify-center text-primary">
            <Upload className="h-6 w-6" />
          </div>
          <p className="text-xs font-bold text-foreground mt-3">
            Drag & Drop a Plant Leaf Photo, or Browse from Device
          </p>
          <p className="text-[11px] text-muted-foreground mt-1">
            Supports JPG, JPEG, and PNG up to 10 MB. Uses the same 160×160 Keras pipeline as live camera mode.
          </p>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 transition-colors cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Browse Image</span>
            </button>

            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-input bg-card text-xs font-bold text-foreground hover:bg-secondary transition-colors cursor-pointer"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>Take Mobile Photo</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-secondary/20 p-4 space-y-4">
          <div className="flex flex-col sm:flex-row gap-4 items-center">
            <img
              src={previewUrl}
              alt="Selected plant foliage preview"
              className="h-48 w-full sm:w-64 rounded-xl object-contain bg-black/5 border border-border shrink-0"
            />

            <div className="flex-1 w-full space-y-3">
              <div>
                <p className="text-xs font-bold text-foreground truncate">
                  {selectedFile?.name}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {selectedFile ? `${(selectedFile.size / 1024).toFixed(1)} KB` : ""} · Ready for
                  TensorFlow/Keras inference (160×160 RGB)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleAnalyse}
                  disabled={!backendOnline || !modelLoaded || isAnalyzing}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isAnalyzing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Analysing Image...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Analyse Image</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isAnalyzing}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-input bg-card text-xs font-bold text-foreground hover:bg-secondary transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Replace</span>
                </button>

                <button
                  type="button"
                  onClick={handleClear}
                  disabled={isAnalyzing}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-destructive/30 bg-card text-xs font-bold text-destructive hover:bg-destructive/10 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Image Upload / Inference Error</p>
            <p className="text-[11px] mt-0.5">{errorMsg}</p>
          </div>
        </div>
      )}
    </div>
  );
}
