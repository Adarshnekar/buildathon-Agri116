import { AlertTriangle, Check, MapPin, ShieldAlert } from "lucide-react";
import type { DiseaseAlertRecord } from "@/types/diseaseRecognition";
import { resolveBackendAssetUrl } from "@/services/nourishiq/diseaseRecognitionService";

interface DiseaseAlertProps {
  alerts: DiseaseAlertRecord[];
  onAcknowledge: (alertId: string) => void;
}

export default function DiseaseAlert({ alerts, onAcknowledge }: DiseaseAlertProps) {
  const activeAlerts = alerts.filter((a) => a.status === "active");
  if (activeAlerts.length === 0) {
    return null;
  }

  return (
    <div className="rounded-2xl border border-destructive/35 bg-destructive/5 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-destructive">
          <ShieldAlert className="h-4 w-4" />
          <h4 className="text-xs font-extrabold uppercase tracking-wider">
            Consistent Disease Detection Alerts ({activeAlerts.length})
          </h4>
        </div>
        <span className="text-[10px] text-muted-foreground font-medium">
          Duplicate suppression active
        </span>
      </div>

      <div className="space-y-2.5">
        {activeAlerts.slice(0, 5).map((alert) => {
          const thumbUrl = resolveBackendAssetUrl(alert.image_ref);
          return (
            <div
              key={alert.id}
              className="rounded-xl border border-destructive/25 bg-card p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
            >
              <div className="flex items-center gap-3">
                {thumbUrl ? (
                  <img
                    src={thumbUrl}
                    alt={`${alert.crop} ${alert.disease}`}
                    className="h-12 w-12 rounded-lg object-cover border border-border shrink-0"
                  />
                ) : (
                  <div className="h-12 w-12 rounded-lg bg-destructive/10 text-destructive flex items-center justify-center shrink-0">
                    <AlertTriangle className="h-5 w-5" />
                  </div>
                )}
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-foreground text-sm">
                      {alert.crop} — {alert.disease}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-destructive/10 text-destructive">
                      {(alert.confidence * 100).toFixed(1)}% score
                    </span>
                    {alert.polyhouse_zone && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-muted-foreground">
                        <MapPin className="h-3 w-3" />
                        {alert.polyhouse_zone}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {new Date(alert.created_at).toLocaleString()} · Confirmed across{" "}
                    {alert.consistent_frames} consistent frame(s). Advisory inspection recommended.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onAcknowledge(alert.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-secondary/50 hover:bg-secondary text-[11px] font-bold text-foreground transition-colors self-start sm:self-auto cursor-pointer"
              >
                <Check className="h-3.5 w-3.5 text-leaf" />
                Acknowledge
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
