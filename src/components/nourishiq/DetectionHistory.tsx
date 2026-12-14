import { useMemo, useState } from "react";
import { History, RefreshCw, Search, Video, Upload, MapPin } from "lucide-react";
import type { DetectionHistoryItem, HealthStatus } from "@/types/diseaseRecognition";
import { resolveBackendAssetUrl } from "@/services/nourishiq/diseaseRecognitionService";

interface DetectionHistoryProps {
  detections: DetectionHistoryItem[];
  loading: boolean;
  onRefresh: () => void;
}

function statusBadge(status: HealthStatus) {
  switch (status) {
    case "healthy":
      return { label: "Healthy", cls: "bg-leaf-soft text-leaf border-leaf/25" };
    case "suspected_disease":
      return {
        label: "Suspected Disease",
        cls: "bg-destructive/10 text-destructive border-destructive/25",
      };
    case "uncertain":
      return { label: "Uncertain", cls: "bg-sun-soft text-sun border-sun/25" };
    default:
      return {
        label: "Background / No Leaf",
        cls: "bg-secondary text-muted-foreground border-border",
      };
  }
}

export default function DetectionHistory({
  detections,
  loading,
  onRefresh,
}: DetectionHistoryProps) {
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [cropSearch, setCropSearch] = useState<string>("");

  const filtered = useMemo(() => {
    return detections.filter((item) => {
      if (sourceFilter !== "all" && item.source !== sourceFilter) return false;
      if (statusFilter !== "all" && item.health_status !== statusFilter) return false;
      if (cropSearch.trim()) {
        const q = cropSearch.trim().toLowerCase();
        const hay = `${item.crop} ${item.disease} ${item.polyhouse_zone || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [detections, sourceFilter, statusFilter, cropSearch]);

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-xs space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border/60 pb-3">
        <div>
          <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
            <History className="h-4 w-4 text-primary" />
            AI Disease Detection History
          </h4>
          <p className="text-[11px] text-muted-foreground">
            SQLite-backed record of uploaded leaf analyses and consistent live camera detections.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-input bg-card text-xs font-bold text-foreground hover:bg-secondary transition-colors cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={cropSearch}
            onChange={(e) => setCropSearch(e.target.value)}
            placeholder="Filter by crop, disease, or zone..."
            className="w-full h-9 pl-8 pr-3 rounded-xl border border-input bg-card text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </div>

        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className="h-9 px-3 rounded-xl border border-input bg-card text-xs font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
        >
          <option value="all">All Detection Sources</option>
          <option value="live_webcam">Live IP Webcam</option>
          <option value="image_upload">Uploaded Image</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 px-3 rounded-xl border border-input bg-card text-xs font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
        >
          <option value="all">All Health Statuses</option>
          <option value="suspected_disease">Suspected Disease</option>
          <option value="healthy">Healthy</option>
          <option value="uncertain">Uncertain</option>
          <option value="background">Background / No Leaf</option>
        </select>
      </div>

      {/* History List */}
      {filtered.length === 0 ? (
        <div className="py-8 text-center text-xs text-muted-foreground">
          {detections.length === 0
            ? "No AI disease detections recorded yet."
            : "No detection records match the current filters."}
        </div>
      ) : (
        <div className="divide-y divide-border/60 max-h-96 overflow-y-auto pr-1">
          {filtered.map((item) => {
            const badge = statusBadge(item.health_status);
            const snap = resolveBackendAssetUrl(item.image_ref);

            return (
              <div
                key={item.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {snap ? (
                    <img
                      src={snap}
                      alt={`${item.crop} ${item.disease}`}
                      className="h-11 w-11 rounded-xl object-cover border border-border shrink-0"
                    />
                  ) : (
                    <div className="h-11 w-11 rounded-xl bg-secondary flex items-center justify-center text-muted-foreground shrink-0">
                      {item.source === "live_webcam" ? (
                        <Video className="h-4 w-4" />
                      ) : (
                        <Upload className="h-4 w-4" />
                      )}
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-foreground truncate">
                        {item.crop} — {item.disease}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      {item.alert_status === "active" && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-destructive text-white">
                          Alert Triggered
                        </span>
                      )}
                      {item.alert_status === "deduplicated" && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-secondary text-muted-foreground">
                          Cooldown Deduped
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-0.5 flex flex-wrap items-center gap-2">
                      <span>{new Date(item.timestamp).toLocaleString()}</span>
                      <span>·</span>
                      <span>
                        {item.source === "live_webcam" ? "Live IP Webcam" : "Image Upload"}
                      </span>
                      {item.polyhouse_zone && (
                        <span className="inline-flex items-center gap-1">
                          · <MapPin className="h-3 w-3" /> {item.polyhouse_zone}
                        </span>
                      )}
                    </p>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <span className="font-extrabold text-foreground text-sm tabular-nums">
                    {(item.confidence * 100).toFixed(1)}%
                  </span>
                  <span className="block text-[10px] text-muted-foreground font-mono">
                    {item.id}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
