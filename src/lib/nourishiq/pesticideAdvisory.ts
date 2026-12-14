import type { DiseasePrediction } from "@/types/diseaseRecognition";

export type PesticideCategory =
  | "Insecticides"
  | "Fungicides"
  | "Biological pesticides";

export interface CatalogPesticideOption {
  category: PesticideCategory;
  name: string;
  targetUse: string;
}

export const PESTICIDE_CATALOG: Record<PesticideCategory, CatalogPesticideOption[]> = {
  Insecticides: [
    {
      category: "Insecticides",
      name: "Coragen (Chlorantraniliprole)",
      targetUse: "Caterpillars, fruit borers, and leaf-chewing larvae",
    },
    {
      category: "Insecticides",
      name: "Proclaim (Emamectin benzoate)",
      targetUse: "Lepidopteran larvae, thrips, and leaf-eating pests",
    },
    {
      category: "Insecticides",
      name: "Avaunt (Indoxacarb)",
      targetUse: "Chewing caterpillars and pod/fruit borers",
    },
    {
      category: "Insecticides",
      name: "Benevia (Cyantraniliprole)",
      targetUse: "Sucking & chewing vectors (whiteflies, thrips, leafminers)",
    },
    {
      category: "Insecticides",
      name: "Mospilan (Acetamiprid)",
      targetUse: "Aphids, whiteflies, leafhoppers, and psyllid vectors",
    },
    {
      category: "Insecticides",
      name: "Oberon (Spiromesifen)",
      targetUse: "Spider mites and whitefly nymphs on foliage",
    },
  ],
  Fungicides: [
    {
      category: "Fungicides",
      name: "Amistar (Azoxystrobin)",
      targetUse: "Broad-spectrum foliar blights, leaf spots, rusts, and mildew",
    },
    {
      category: "Fungicides",
      name: "Dithane M-45 (Mancozeb)",
      targetUse: "Protective contact spray for early/late blight and leaf spots",
    },
    {
      category: "Fungicides",
      name: "Curzate (Cymoxanil + Mancozeb)",
      targetUse: "Curative & protective control for late blight and downy oomycetes",
    },
    {
      category: "Fungicides",
      name: "Cabrio Top (Pyraclostrobin + Metiram)",
      targetUse: "Early blight, late blight, target spot, and anthracnose",
    },
    {
      category: "Fungicides",
      name: "Sulfex (Sulphur)",
      targetUse: "Powdery mildew and preventive mite suppression",
    },
    {
      category: "Fungicides",
      name: "Trichoderma-based biofungicide",
      targetUse: "Biocontrol foliar/root-zone antagonism against fungal pathogens",
    },
  ],
  "Biological pesticides": [
    {
      category: "Biological pesticides",
      name: "Neem oil / Azadirachtin",
      targetUse: "Soft-bodied pests (whiteflies, aphids, mites) & mild mildew",
    },
    {
      category: "Biological pesticides",
      name: "Bio-Catch (Beauveria bassiana)",
      targetUse: "Entomopathogenic biocontrol for whiteflies, thrips, and mites",
    },
    {
      category: "Biological pesticides",
      name: "Bacillus thuringiensis (Bt)",
      targetUse: "Targeted biological control of caterpillars and loopers",
    },
    {
      category: "Biological pesticides",
      name: "Trichoderma harzianum",
      targetUse: "Beneficial fungal antagonist against blight, rot, and wilt pathogens",
    },
  ],
};

export interface PesticideSprayAdvisory {
  shouldSuggestSpray: boolean;
  headline: string;
  rationale: string;
  primaryRecommendations: CatalogPesticideOption[];
  safetyNote: string;
}

const ALL_OPTIONS: CatalogPesticideOption[] = [
  ...PESTICIDE_CATALOG.Insecticides,
  ...PESTICIDE_CATALOG.Fungicides,
  ...PESTICIDE_CATALOG["Biological pesticides"],
];

function pickByNames(names: string[]): CatalogPesticideOption[] {
  const byName = new Map(ALL_OPTIONS.map((item) => [item.name, item]));
  return names.map((n) => byName.get(n)).filter((item): item is CatalogPesticideOption => Boolean(item));
}

export function buildPesticideSprayAdvisory(
  prediction: DiseasePrediction
): PesticideSprayAdvisory {
  if (prediction.health_status === "healthy" || prediction.health_status === "background") {
    return {
      shouldSuggestSpray: false,
      headline: "No Pesticide Spray Required",
      rationale:
        prediction.health_status === "healthy"
          ? "Foliage appears healthy. Continue routine monitoring without preventive chemical spraying."
          : "No plant leaf detected in frame.",
      primaryRecommendations: [],
      safetyNote: "",
    };
  }

  const label = prediction.class_label.toLowerCase();
  const isUncertain = prediction.health_status === "uncertain";
  const prefix = isUncertain
    ? "Uncertain scan — inspect leaf closely before spraying. If symptoms match, consider:"
    : `Not healthy (${prediction.crop} — ${prediction.disease}) detected. Recommended spray options:`;

  let primaryNames: string[];
  let rationale: string;

  if (label.includes("spider_mites")) {
    primaryNames = [
      "Oberon (Spiromesifen)",
      "Neem oil / Azadirachtin",
      "Bio-Catch (Beauveria bassiana)",
    ];
    rationale =
      "Target two-spotted spider mite colonies on upper and lower leaf surfaces using a dedicated acaricide or biological knockdown.";
  } else if (label.includes("powdery_mildew")) {
    primaryNames = [
      "Sulfex (Sulphur)",
      "Amistar (Azoxystrobin)",
      "Trichoderma-based biofungicide",
      "Neem oil / Azadirachtin",
    ];
    rationale =
      "Powdery mildew spreads rapidly on dry leaf surfaces; sulfur and strobilurin fungicides alongside biological antagonists help halt spore spread.";
  } else if (label.includes("late_blight")) {
    primaryNames = [
      "Curzate (Cymoxanil + Mancozeb)",
      "Cabrio Top (Pyraclostrobin + Metiram)",
      "Amistar (Azoxystrobin)",
      "Dithane M-45 (Mancozeb)",
      "Trichoderma harzianum",
    ];
    rationale =
      "Late blight (Phytophthora infestans) requires fast protective/curative fungicide intervention plus strict humidity control.";
  } else if (
    label.includes("early_blight") ||
    label.includes("leaf_mold") ||
    label.includes("septoria") ||
    label.includes("target_spot") ||
    label.includes("leaf_scorch") ||
    label.includes("black_rot") ||
    label.includes("apple_scab") ||
    label.includes("rust") ||
    label.includes("leaf_spot") ||
    label.includes("leaf_blight") ||
    label.includes("esca")
  ) {
    primaryNames = [
      "Amistar (Azoxystrobin)",
      "Dithane M-45 (Mancozeb)",
      "Cabrio Top (Pyraclostrobin + Metiram)",
      "Trichoderma-based biofungicide",
      "Trichoderma harzianum",
    ];
    rationale =
      "Detected condition corresponds to a foliar fungal infection; rotate protectant and systemic fungicides with Trichoderma biocontrols.";
  } else if (label.includes("yellow_leaf_curl_virus") || label.includes("greening")) {
    primaryNames = [
      "Benevia (Cyantraniliprole)",
      "Mospilan (Acetamiprid)",
      "Neem oil / Azadirachtin",
      "Bio-Catch (Beauveria bassiana)",
    ];
    rationale =
      "Viral/vector-borne decline cannot be reversed chemically once systemic, so spray protocols focus on suppressing whitefly/psyllid insect vectors.";
  } else {
    // Bacterial spot, mosaic virus, or general non-healthy fallback
    primaryNames = [
      "Trichoderma harzianum",
      "Neem oil / Azadirachtin",
      "Bio-Catch (Beauveria bassiana)",
      "Dithane M-45 (Mancozeb)",
    ];
    rationale =
      "Sanitize tools and rogue severely affected foliage first. Use biological protectants and check with an agronomist if bacterial or contact-viral spread is suspected.";
  }

  return {
    shouldSuggestSpray: true,
    headline: prefix,
    rationale,
    primaryRecommendations: pickByNames(primaryNames),
    safetyNote:
      "Advisory only: Follow official product label dosage, PPE, Re-Entry Interval (REI), and Pre-Harvest Interval (PHI) before spraying. Do not mix incompatible pesticides without label confirmation.",
  };
}
