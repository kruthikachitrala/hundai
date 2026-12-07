const HYUNDAI_MODELS = [
  { canonical: "Alcazar", patterns: [/\balcazar\b/i] },
  { canonical: "Creta N Line", patterns: [/\bcreta\s*n\s*line\b/i] },
  { canonical: "Creta Electric", patterns: [/\bcreta\s*electric\b/i, /\bcreta\s*ev\b/i] },
  { canonical: "Creta", patterns: [/\bcreta\b/i] },
  { canonical: "i20 N Line", patterns: [/\bi20\s*n\s*line\b/i] },
  { canonical: "i20", patterns: [/\bi20\b/i] },
  { canonical: "Aura", patterns: [/\baura\b/i] },
  { canonical: "Verna", patterns: [/\bverna\b/i] },
  { canonical: "Venue N Line", patterns: [/\bvenue\s*n\s*line\b/i] },
  { canonical: "Venue", patterns: [/\bvenue\b/i] },
  { canonical: "Exter", patterns: [/\bexter\b/i] },
  { canonical: "Grand i10 Nios", patterns: [/\bgrand\s*i10\s*nios\b/i, /\bnios\b/i] },
  { canonical: "Tucson", patterns: [/\btucson\b/i] },
  { canonical: "IONIQ 5", patterns: [/\bioniq\s*5\b/i] },
  { canonical: "IONIQ 6", patterns: [/\bioniq\s*6\b/i] },
  { canonical: "Kona Electric", patterns: [/\bkona\s*electric\b/i, /\bkona\b/i] },
  { canonical: "Santa Fe", patterns: [/\bsanta\s*fe\b/i] },
  { canonical: "Elantra", patterns: [/\belantra\b/i] },
];

const VARIANT_KEYWORDS = [
  "executive", "prestige", "platinum", "signature", "knight", "adventure",
  "e", "ex", "s", "s(o)", "sx", "sx(o)", "sx tech", "sx(o) connect",
  "era", "magna", "sportz", "sportz(o)", "asta", "asta(o)",
  "corporate", "n6", "n8", "n10",
];

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "between", "brochure", "brochures",
  "by", "can", "car", "cars", "compare", "comparison", "could", "details", "do",
  "does", "explain", "features", "for", "from", "give", "have", "help", "how",
  "hyundai", "i", "in", "include", "into", "is", "it", "its", "list", "me",
  "model", "models", "my", "of", "on", "or", "our", "pdf", "please", "provide",
  "recommend", "recommendation", "say", "should", "show", "spec", "specs",
  "specification", "specifications", "tell", "that", "the", "their", "them",
  "there", "these", "this", "those", "to", "under", "us", "vehicle", "vehicles",
  "vs", "versus", "what", "when", "where", "which", "who", "with", "would", "you",
  "your",
]);

const AUTOMOTIVE_SYNONYMS = {
  engine: ["powertrain", "cc", "displacement", "turbo", "gdi", "crdi", "kappa", "mpi", "diesel", "petrol", "cng", "ps", "kw", "nm", "torque"],
  power: ["ps", "kw", "bhp", "hp", "torque", "nm", "rpm", "output"],
  performance: ["ps", "kw", "torque", "nm", "turbo", "acceleration", "transmission", "dct", "ivt", "amt", "drive", "mode", "mileage", "fuel"],
  mileage: ["fuel", "efficiency", "kmpl", "arai", "economy"],
  safety: ["airbag", "airbags", "adas", "level", "esc", "vsm", "hac", "abs", "ebd", "tpms", "isofix", "camera", "sensor", "bvm", "svm", "fca", "lka", "bca"],
  comfort: ["ventilated", "seat", "seats", "sunroof", "panoramic", "climate", "ac", "rear", "captain", "legroom", "armrest", "leatherette", "ambient", "cushion", "recline"],
  technology: ["infotainment", "touchscreen", "bluelink", "bose", "speaker", "cluster", "digital", "wireless", "charger", "carplay", "android", "ota", "voice", "usb", "nfc", "key"],
  tech: ["infotainment", "touchscreen", "bluelink", "bose", "digital", "wireless", "carplay", "android", "adas"],
  variants: ["variant", "trim", "trims", "executive", "prestige", "platinum", "signature", "sx", "asta", "sportz", "magna", "ex", "e", "s"],
  variant: ["variants", "trim", "trims", "executive", "prestige", "platinum", "signature", "sx", "asta", "sportz", "magna"],
  dimensions: ["length", "width", "height", "wheelbase", "boot", "luggage", "ground", "clearance", "fuel", "tank", "tyre", "wheel", "seater"],
  family: ["seater", "6", "7", "5", "spacious", "boot", "rear", "captain", "isofix", "airbags", "comfort"],
  city: ["compact", "hatchback", "sedan", "ivt", "amt", "automatic", "mileage", "cng", "parking", "camera"],
  highway: ["turbo", "diesel", "crdi", "cruise", "adas", "boot", "stability", "esc", "6-speed", "7-speed", "dct"],
  boot: ["luggage", "litres", "l", "space", "cargo", "trunk"],
  price: ["cost", "budget", "ex-showroom", "affordable", "value"],
  automatic: ["dct", "ivt", "at", "amt", "torque", "converter", "paddle"],
};

const SECTION_RULES = [
  {
    section: "Engine & Performance",
    patterns: [/\b(engine|displacement|cc|turbo|gdi|crdi|kappa|powertrain|max\.?\s*power|max\.?\s*torque|transmission|dct|ivt|amt|drive\s*mode|suspension|brakes|fuel\s*type)\b/i],
  },
  {
    section: "Safety & ADAS",
    patterns: [/\b(safety|airbag|adas|smartSense|smartsense|esc|vsm|hac|abs|ebd|tpms|isofix|blind\s*spot|surround\s*view|lane\s*keep|forward\s*collision|hill\s*start|disc\s*brake)\b/i],
  },
  {
    section: "Infotainment & Technology",
    patterns: [/\b(infotainment|touchscreen|bluelink|bose|digital\s*cluster|wireless\s*charg|apple\s*carplay|android\s*auto|digital\s*key|ota|ambient\s*sound|navigation|voice\s*recognition)\b/i],
  },
  {
    section: "Comfort & Convenience",
    patterns: [/\b(comfort|convenience|ventilated|sunroof|panoramic|climate\s*control|captain\s*seat|thigh\s*support|powered\s*seat|memory\s*seat|rear\s*ac|sunshade|cruise\s*control|smart\s*key|push\s*button)\b/i],
  },
  {
    section: "Dimensions & Capacity",
    patterns: [/\b(dimension|overall\s*length|overall\s*width|overall\s*height|wheelbase|boot\s*space|luggage|fuel\s*tank|seating\s*capacity|tyre|wheel\s*size)\b/i],
  },
  {
    section: "Variants & Features",
    patterns: [/\b(variant|executive|prestige|platinum|signature|sx\(o\)|asta|sportz|magna|feature\s*list|key\s*features|available\s*in)\b/i],
  },
  {
    section: "Exterior & Interior",
    patterns: [/\b(exterior|interior|headlamp|led|drl|alloy\s*wheel|grille|roof\s*rail|dual\s*tone|upholstery|leatherette|cockpit|cabin)\b/i],
  },
];

function detectVehicleModel(filename, sampleText = "") {
  const cleanFile = String(filename || "").replace(/[_-]+/g, " ");
  for (const model of HYUNDAI_MODELS) {
    if (model.patterns.some((re) => re.test(cleanFile))) {
      return model.canonical;
    }
  }

  const headText = String(sampleText || "").slice(0, 6000);
  let bestModel = null;
  let bestHits = 0;
  for (const model of HYUNDAI_MODELS) {
    let hits = 0;
    for (const pattern of model.patterns) {
      const globalPattern = new RegExp(pattern.source, "gi");
      const matches = headText.match(globalPattern);
      if (matches) hits += matches.length;
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestModel = model.canonical;
    }
  }
  return bestModel || "Hyundai (General)";
}

function extractModelsFromText(text) {
  const found = [];
  const source = String(text || "");
  for (const model of HYUNDAI_MODELS) {
    if (model.patterns.some((re) => re.test(source))) {
      // Avoid double-matching "Creta" when "Creta N Line" or "Creta Electric" already matched exclusively
      if (
        (model.canonical === "Creta" && (found.includes("Creta N Line") || found.includes("Creta Electric")))
        || (model.canonical === "i20" && found.includes("i20 N Line"))
        || (model.canonical === "Venue" && found.includes("Venue N Line"))
      ) {
        const stripped = source
          .replace(/\bcreta\s*n\s*line\b/gi, "")
          .replace(/\bcreta\s*electric\b/gi, "")
          .replace(/\bi20\s*n\s*line\b/gi, "")
          .replace(/\bvenue\s*n\s*line\b/gi, "");
        if (!model.patterns.some((re) => re.test(stripped))) continue;
      }
      found.push(model.canonical);
    }
  }
  return found;
}

function classifySection(text) {
  let bestSection = "Overview & Highlights";
  let bestScore = 0;
  for (const rule of SECTION_RULES) {
    let score = 0;
    for (const pattern of rule.patterns) {
      const matches = text.match(new RegExp(pattern.source, "gi"));
      if (matches) score += matches.length;
    }
    if (score > bestScore) {
      bestScore = score;
      bestSection = rule.section;
    }
  }
  return bestSection;
}

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9.+/-]+/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^[./+-]+|[./+-]+$/g, ""))
    .filter((t) => t.length > 1 || /\d/.test(t));
}

function extractQueryTerms(text) {
  const baseTokens = tokenize(text).filter((t) => !STOP_WORDS.has(t));
  const expanded = new Set(baseTokens);
  for (const token of baseTokens) {
    const synonyms = AUTOMOTIVE_SYNONYMS[token];
    if (synonyms) {
      for (const syn of synonyms) expanded.add(syn);
    }
  }
  return {
    coreTerms: [...new Set(baseTokens)],
    expandedTerms: [...expanded],
  };
}

function hashStringToIndex(str, dims) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % dims;
}

const VECTOR_DIMS = 192;

function computeDenseVector(text) {
  const vec = new Float32Array(VECTOR_DIMS);
  const tokens = tokenize(text).filter((t) => !STOP_WORDS.has(t));
  for (const token of tokens) {
    const idx = hashStringToIndex(`w:${token}`, VECTOR_DIMS);
    vec[idx] += 1.5;
    if (token.length >= 3) {
      const padded = `^${token}$`;
      for (let i = 0; i <= padded.length - 3; i += 1) {
        const tri = padded.slice(i, i + 3);
        const triIdx = hashStringToIndex(`t:${tri}`, VECTOR_DIMS);
        vec[triIdx] += 0.6;
      }
    }
    const synonyms = AUTOMOTIVE_SYNONYMS[token];
    if (synonyms) {
      for (const syn of synonyms.slice(0, 4)) {
        const synIdx = hashStringToIndex(`w:${syn}`, VECTOR_DIMS);
        vec[synIdx] += 0.45;
      }
    }
  }

  let normSq = 0;
  for (let i = 0; i < VECTOR_DIMS; i += 1) {
    normSq += vec[i] * vec[i];
  }
  if (normSq === 0) return Array(VECTOR_DIMS).fill(0);
  const norm = Math.sqrt(normSq);
  const out = new Array(VECTOR_DIMS);
  for (let i = 0; i < VECTOR_DIMS; i += 1) {
    out[i] = Number((vec[i] / norm).toFixed(5));
  }
  return out;
}

function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i += 1) {
    const a = vecA[i];
    const b = vecB[i];
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function buildTermFrequency(text) {
  const tokens = tokenize(text);
  const tf = {};
  for (const token of tokens) {
    tf[token] = (tf[token] || 0) + 1;
  }
  return { tokenCount: tokens.length, tf };
}

module.exports = {
  HYUNDAI_MODELS,
  VARIANT_KEYWORDS,
  detectVehicleModel,
  extractModelsFromText,
  classifySection,
  tokenize,
  extractQueryTerms,
  computeDenseVector,
  cosineSimilarity,
  buildTermFrequency,
};
