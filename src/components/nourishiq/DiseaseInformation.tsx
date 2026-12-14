import { BookOpen, Droplets, ShieldCheck, Stethoscope, Thermometer, Sprout } from "lucide-react";
import type { DiseasePrediction } from "@/types/diseaseRecognition";

interface DiseaseInformationProps {
  prediction: DiseasePrediction | null;
  cropName?: string;
  growthStage?: string;
  currentTemp?: number;
  currentHumidity?: number;
  currentSoilMoisture?: number;
}

export default function DiseaseInformation({
  prediction,
  cropName,
  growthStage,
  currentTemp,
  currentHumidity,
  currentSoilMoisture,
}: DiseaseInformationProps) {
  return (
    <div className="space-y-4">
      {prediction && (
        <div className="rounded-2xl border border-border bg-card p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between border-b border-border/60 pb-3">
            <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-primary" />
              Disease Reference & Advisory Guidance
            </h4>
            <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
              Advisory Only · No Hardware Auto-Override
            </span>
          </div>

          {/* Description */}
          <div className="text-xs text-muted-foreground leading-relaxed">
            <p>{prediction.description}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {/* Symptoms */}
            <div className="rounded-xl border border-border bg-secondary/30 p-3.5 space-y-1.5">
              <p className="font-bold text-foreground text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                <Stethoscope className="h-3.5 w-3.5 text-sun" />
                Observed Reference Symptoms
              </p>
              {prediction.symptoms && prediction.symptoms.length > 0 ? (
                <ul className="list-disc list-inside text-muted-foreground space-y-1 text-[11px]">
                  {prediction.symptoms.map((sym, i) => (
                    <li key={i}>{sym}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  No specific foliar symptoms catalogued for this state.
                </p>
              )}
            </div>

            {/* Possible Causes */}
            <div className="rounded-xl border border-border bg-secondary/30 p-3.5 space-y-1.5">
              <p className="font-bold text-foreground text-[11px] uppercase tracking-wider">
                Possible Causes & Pathogen Profile
              </p>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                {prediction.cause || "Not applicable."}
              </p>
            </div>
          </div>

          {/* Management Recommendations */}
          <div className="rounded-xl border border-leaf/25 bg-leaf-soft/25 p-3.5 space-y-1.5">
            <p className="font-bold text-leaf text-[11px] uppercase tracking-wider flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" />
              Management Recommendations
            </p>
            {prediction.recommendations && prediction.recommendations.length > 0 ? (
              <ul className="space-y-1 text-xs text-foreground">
                {prediction.recommendations.map((rec, i) => (
                  <li key={i}>• {rec}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">
                {prediction.cure || "Continue routine inspection and polyhouse sanitation."}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Polyhouse Environmental Context (Advisory Context Only) */}
      <div className="rounded-2xl border border-border bg-card p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
            <Sprout className="h-3.5 w-3.5 text-leaf" />
            Live Polyhouse Context ({cropName || "Active Crop"} · {growthStage || "Monitored"})
          </p>
          <span className="text-[10px] text-muted-foreground">
            Contextual ESP32 telemetry — does not alter actuators automatically
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-xl border border-border bg-secondary/30 p-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Thermometer className="h-4 w-4 text-sun" />
              <span>Air Temperature</span>
            </div>
            <strong className="font-bold text-foreground tabular-nums">
              {currentTemp !== undefined ? `${currentTemp}°C` : "—"}
            </strong>
          </div>

          <div className="rounded-xl border border-border bg-secondary/30 p-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Droplets className="h-4 w-4 text-water" />
              <span>Relative Humidity</span>
            </div>
            <strong className="font-bold text-foreground tabular-nums">
              {currentHumidity !== undefined ? `${currentHumidity}%` : "—"}
            </strong>
          </div>

          <div className="rounded-xl border border-border bg-secondary/30 p-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Droplets className="h-4 w-4 text-leaf" />
              <span>Soil Moisture</span>
            </div>
            <strong className="font-bold text-foreground tabular-nums">
              {currentSoilMoisture !== undefined ? `${currentSoilMoisture}%` : "—"}
            </strong>
          </div>
        </div>
      </div>
    </div>
  );
}
