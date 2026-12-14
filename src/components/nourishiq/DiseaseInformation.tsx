import { AlertTriangle, BookOpen, ShieldCheck, SprayCan, Stethoscope } from "lucide-react";
import type { DiseasePrediction } from "@/types/diseaseRecognition";
import {
  buildPesticideSprayAdvisory,
  PESTICIDE_CATALOG,
  type PesticideCategory,
} from "@/lib/nourishiq/pesticideAdvisory";

interface DiseaseInformationProps {
  prediction: DiseasePrediction | null;
}

const CATEGORIES: PesticideCategory[] = [
  "Insecticides",
  "Fungicides",
  "Biological pesticides",
];

export default function DiseaseInformation({ prediction }: DiseaseInformationProps) {
  if (!prediction) {
    return null;
  }

  const sprayAdvisory = buildPesticideSprayAdvisory(prediction);
  const primaryNames = new Set(sprayAdvisory.primaryRecommendations.map((p) => p.name));

  return (
    <div className="space-y-4">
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

      {/* Curated Pesticide Spray Advisory (Shown when NOT healthy) */}
      {sprayAdvisory.shouldSuggestSpray && (
        <div className="rounded-2xl border border-warning/35 bg-warning-soft/25 p-5 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-warning/25 pb-3">
            <div>
              <h4 className="text-sm font-extrabold text-foreground flex items-center gap-2">
                <SprayCan className="h-4 w-4 text-warning" />
                Pesticide Spray Recommendation
              </h4>
              <p className="text-xs font-semibold text-warning mt-0.5">
                {sprayAdvisory.headline}
              </p>
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-destructive/10 text-destructive border border-destructive/25 self-start sm:self-auto">
              Not Healthy · Action Suggested
            </span>
          </div>

          <p className="text-xs text-muted-foreground leading-relaxed">
            {sprayAdvisory.rationale}
          </p>

          {/* Primary Matched Spray Options */}
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-foreground">
              Primary Suggested Sprays for Detected Condition
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {sprayAdvisory.primaryRecommendations.map((item) => (
                <div
                  key={item.name}
                  className="rounded-xl border border-warning/30 bg-card p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-foreground">{item.name}</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-primary/10 text-primary shrink-0">
                      {item.category}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">{item.targetUse}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Full Categorized Polyhouse Spray Reference */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
            {CATEGORIES.map((category) => (
              <div
                key={category}
                className="rounded-xl border border-border bg-card p-3.5 space-y-2"
              >
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-primary">
                  {category}
                </p>
                <ol className="space-y-1 text-[11px]">
                  {PESTICIDE_CATALOG[category].map((prod, idx) => {
                    const isMatched = primaryNames.has(prod.name);
                    return (
                      <li
                        key={prod.name}
                        className={`flex items-start justify-between gap-1.5 rounded-lg px-2 py-1 ${
                          isMatched
                            ? "bg-leaf-soft/50 text-foreground font-bold"
                            : "text-muted-foreground"
                        }`}
                      >
                        <span>
                          {idx + 1}. {prod.name}
                        </span>
                        {isMatched && (
                          <span className="text-[9px] uppercase font-extrabold text-leaf shrink-0 mt-0.5">
                            Match
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-warning/30 bg-card/80 p-3 text-[11px] text-muted-foreground flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
            <p>{sprayAdvisory.safetyNote}</p>
          </div>
        </div>
      )}
    </div>
  );
}
