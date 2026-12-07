const {
  extractModelsFromText,
  extractQueryTerms,
  computeDenseVector,
  cosineSimilarity,
  VARIANT_KEYWORDS,
} = require("./taxonomy");
const { fetchNeuralEmbeddings } = require("./embeddings");

const ASPECT_KEYWORDS = {
  engine: ["engine", "powertrain", "cc", "turbo", "gdi", "crdi", "kappa", "mpi", "diesel", "petrol", "cng", "ps", "kw", "nm", "torque", "displacement", "cylinder"],
  safety: ["safety", "airbag", "airbags", "adas", "esc", "vsm", "hac", "abs", "ebd", "tpms", "isofix", "camera", "sensor", "brake", "hill", "bvm", "svm"],
  comfort: ["comfort", "ventilated", "sunroof", "panoramic", "climate", "ac", "captain", "seat", "seats", "legroom", "recline", "armrest", "sunshade", "cushion"],
  technology: ["technology", "infotainment", "touchscreen", "bluelink", "bose", "cluster", "digital", "wireless", "carplay", "android", "ota", "voice", "nfc", "key"],
  performance: ["performance", "power", "torque", "transmission", "dct", "ivt", "amt", "manual", "automatic", "drive", "mode", "mileage", "kmpl", "suspension"],
  dimensions: ["dimension", "length", "width", "height", "wheelbase", "boot", "luggage", "tank", "capacity", "seater", "wheel", "tyre", "ground", "clearance"],
  variants: ["variant", "variants", "trim", "trims", ...VARIANT_KEYWORDS],
};

function analyzeQuery(question) {
  const q = String(question || "").trim();
  const lower = q.toLowerCase();
  const targetModels = extractModelsFromText(q);

  const isComparison = /\b(vs\.?|versus|compare|comparison|difference|differ|better\s+than|between)\b/i.test(q);
  const isVariantQuery = /\b(variants?|trims?|grades?|executive|prestige|platinum|signature|asta|sportz|magna|sx\(o\)|sx|n6|n8)\b/i.test(q);
  const isRecommendation = /\b(recommend|suggest|should\s+i\s+(?:buy|choose|pick|get)|which\s+(?:one|car|hyundai|model|suv|sedan|hatchback)|best\s+(?:for|suited)|suit(?:s|able)?)\b/i.test(q);
  const isFeatureList = /\b(feature\s*list|list\s+(?:of\s+)?features|all\s+features|key\s+features|what\s+features|highlights|specifications|specs)\b/i.test(q);

  let intent = "specification_qa";
  if (isComparison && targetModels.length >= 2) {
    intent = isRecommendation ? "recommendation_comparison" : "model_comparison";
  } else if (isRecommendation) {
    intent = targetModels.length >= 2 ? "recommendation_comparison" : "recommendation";
  } else if (isVariantQuery && targetModels.length <= 1) {
    intent = "variant_comparison";
  } else if (isComparison && targetModels.length === 1) {
    intent = isVariantQuery ? "variant_comparison" : "model_comparison";
  } else if (isFeatureList) {
    intent = "feature_list";
  }

  const requestedAspects = [];
  for (const [aspect, keywords] of Object.entries(ASPECT_KEYWORDS)) {
    if (keywords.some((kw) => lower.includes(kw))) {
      requestedAspects.push(aspect);
    }
  }
  if (!requestedAspects.length) {
    requestedAspects.push("engine", "safety", "comfort", "technology", "performance");
  }

  const customerNeeds = [];
  if (/\b(family|6\s*seater|7\s*seater|third\s*row|3rd\s*row|kids|parents)\b/i.test(q)) customerNeeds.push("family_space");
  if (/\b(city|urban|commute|traffic|parking|compact)\b/i.test(q)) customerNeeds.push("city_commute");
  if (/\b(highway|touring|long\s*drive|cruise|outstation)\b/i.test(q)) customerNeeds.push("highway_touring");
  if (/\b(boot|luggage|trunk|storage)\b/i.test(q)) customerNeeds.push("boot_space");
  if (/\b(budget|value|affordable|economical|mileage|fuel\s*efficiency)\b/i.test(q)) customerNeeds.push("value_efficiency");
  if (/\b(cng|bi-?fuel)\b/i.test(q)) customerNeeds.push("cng");
  if (/\b(diesel|crdi)\b/i.test(q)) customerNeeds.push("diesel");
  if (/\b(turbo|sporty|enthusiast|performance)\b/i.test(q)) customerNeeds.push("performance");
  if (/\b(automatic|dct|ivt|amt)\b/i.test(q)) customerNeeds.push("automatic");
  if (/\b(adas|safety|6\s*airbags)\b/i.test(q)) customerNeeds.push("safety_priority");

  return {
    question: q,
    intent,
    targetModels,
    requestedAspects,
    customerNeeds,
  };
}

function modelMatches(docModel, targetModel) {
  const a = String(docModel || "").trim().toLowerCase();
  const b = String(targetModel || "").trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  // Exact word boundary match so "creta" doesn't falsely swallow "creta electric" unless "creta" was asked
  return a === b || (b === "creta" && a.startsWith("creta")) || (b === "i20" && a.startsWith("i20"));
}

function createRagService(db) {
  const getIndexedDocsStmt = db.prepare(`
    SELECT id, original_name, vehicle_model, page_count, chunk_count, uploaded_at
    FROM documents
    WHERE user_id = ? AND status = 'indexed'
    ORDER BY uploaded_at DESC
  `);

  const getIndexedChunksStmt = db.prepare(`
    SELECT c.id, c.document_id, c.page_number, c.chunk_index, c.vehicle_model,
           c.section_hint, c.content, c.token_count, c.tf_json, c.vector_json, c.embedding_json,
           d.original_name AS document_name
    FROM document_chunks c
    JOIN documents d ON d.id = c.document_id
    WHERE d.user_id = ? AND d.status = 'indexed'
  `);

  function scoreChunks(chunks, queryText, options = {}) {
    if (!chunks.length) return [];

    const { coreTerms, expandedTerms } = extractQueryTerms(queryText);
    const queryDenseVec = computeDenseVector(queryText);
    const queryNeuralVec = options.queryNeuralVec || null;
    const targetModel = options.targetModel || null;
    const boostVariants = Boolean(options.boostVariants);

    // Pre-parse tf maps & compute document frequency for BM25
    const parsed = chunks.map((chunk) => {
      if (!chunk._tf) {
        try {
          chunk._tf = JSON.parse(chunk.tf_json);
        } catch {
          chunk._tf = {};
        }
      }
      if (!chunk._vec) {
        try {
          chunk._vec = JSON.parse(chunk.vector_json);
        } catch {
          chunk._vec = null;
        }
      }
      if (queryNeuralVec && chunk.embedding_json && !chunk._neuralVec) {
        try {
          chunk._neuralVec = JSON.parse(chunk.embedding_json);
        } catch {
          chunk._neuralVec = null;
        }
      }
      return chunk;
    });

    const totalDocs = parsed.length;
    const avgDocLen = parsed.reduce((acc, c) => acc + Math.max(1, c.token_count), 0) / Math.max(1, totalDocs);

    const df = new Map();
    for (const term of expandedTerms) {
      let count = 0;
      for (const chunk of parsed) {
        if (chunk._tf[term]) count += 1;
      }
      df.set(term, count);
    }

    const k1 = 1.3;
    const b = 0.7;

    const scored = [];
    for (const chunk of parsed) {
      if (targetModel && !modelMatches(chunk.vehicle_model, targetModel)) {
        continue;
      }

      let bm25 = 0;
      const matchedCore = [];
      const matchedExpanded = [];

      for (const term of coreTerms) {
        const tf = chunk._tf[term] || 0;
        if (tf > 0) {
          matchedCore.push(term);
          const termDf = df.get(term) || 0;
          const idf = Math.log(1 + (totalDocs - termDf + 0.5) / (termDf + 0.5));
          const denom = tf + k1 * (1 - b + b * (Math.max(1, chunk.token_count) / avgDocLen));
          bm25 += idf * ((tf * (k1 + 1)) / denom);
        }
      }

      for (const term of expandedTerms) {
        if (coreTerms.includes(term)) continue;
        const tf = chunk._tf[term] || 0;
        if (tf > 0) {
          matchedExpanded.push(term);
          const termDf = df.get(term) || 0;
          const idf = Math.log(1 + (totalDocs - termDf + 0.5) / (termDf + 0.5));
          const denom = tf + k1 * (1 - b + b * (Math.max(1, chunk.token_count) / avgDocLen));
          bm25 += 0.35 * idf * ((tf * (k1 + 1)) / denom);
        }
      }

      const denseSim = chunk._vec ? Math.max(0, cosineSimilarity(queryDenseVec, chunk._vec)) : 0;
      const neuralSim = queryNeuralVec && chunk._neuralVec
        ? Math.max(0, cosineSimilarity(queryNeuralVec, chunk._neuralVec))
        : 0;

      // Phrase / substring bonus for exact multi-word queries
      const lowerContent = chunk.content.toLowerCase();
      let bonus = 0;
      if (boostVariants && (chunk.section_hint === "Variants & Features" || /\b(executive|prestige|platinum|signature|sx\(o\)|asta|sportz|magna)\b/i.test(chunk.content))) {
        bonus += 1.4;
      }
      if (options.preferSection && chunk.section_hint === options.preferSection) {
        bonus += 1.1;
      }
      // Coverage ratio of core terms
      const coverage = coreTerms.length ? matchedCore.length / coreTerms.length : 0;
      bonus += coverage * 2.2;

      // Table-rich specification chunks often carry dense structured facts
      if (lowerContent.includes(" | ")) {
        bonus += 0.25;
      }

      const totalScore = bm25 + denseSim * 4.5 + neuralSim * 7.0 + bonus;
      if (totalScore > 0.35 || matchedCore.length > 0 || denseSim > 0.14 || neuralSim > 0.28) {
        scored.push({
          chunkId: chunk.id,
          documentId: chunk.document_id,
          documentName: chunk.document_name,
          vehicleModel: chunk.vehicle_model,
          pageNumber: chunk.page_number,
          chunkIndex: chunk.chunk_index,
          sectionHint: chunk.section_hint,
          content: chunk.content,
          score: Number(totalScore.toFixed(4)),
          bm25: Number(bm25.toFixed(3)),
          vectorSim: Number(Math.max(denseSim, neuralSim).toFixed(3)),
          matchedTerms: [...new Set([...matchedCore, ...matchedExpanded])].slice(0, 10),
        });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.pageNumber - b.pageNumber);
    return scored;
  }

  function selectDiverseTop(scored, limit = 8) {
    const selected = [];
    const seenChunkIds = new Set();
    const sectionCounts = new Map();

    // First pass: encourage section diversity so a single table doesn't take all slots
    for (const item of scored) {
      if (selected.length >= limit) break;
      const count = sectionCounts.get(item.sectionHint) || 0;
      if (count < 2) {
        selected.push(item);
        seenChunkIds.add(item.chunkId);
        sectionCounts.set(item.sectionHint, count + 1);
      }
    }

    // Second pass: fill remaining slots by highest score
    for (const item of scored) {
      if (selected.length >= limit) break;
      if (!seenChunkIds.has(item.chunkId)) {
        selected.push(item);
        seenChunkIds.add(item.chunkId);
      }
    }

    return selected;
  }

  async function retrieveEvidence(userId, question, options = {}) {
    const analysis = analyzeQuery(question);
    const indexedDocuments = getIndexedDocsStmt.all(userId);
    const indexedModels = [...new Set(indexedDocuments.map((d) => d.vehicle_model))];

    if (!indexedDocuments.length) {
      return {
        analysis,
        indexedDocuments: [],
        indexedModels: [],
        missingModels: analysis.targetModels,
        evidence: [],
        byModel: {},
      };
    }

    const allChunks = getIndexedChunksStmt.all(userId);
    const missingModels = analysis.targetModels.filter(
      (target) => !indexedModels.some((indexed) => modelMatches(indexed, target)),
    );

    let queryNeuralVec = null;
    if (process.env.OPENAI_API_KEY && allChunks.some((c) => c.embedding_json)) {
      const vecs = await fetchNeuralEmbeddings([question]);
      if (vecs && vecs[0]) queryNeuralVec = vecs[0];
    }

    const byModel = {};
    const combinedEvidence = [];
    const seenIds = new Set();

    // Determine which models to scope retrieval to
    const modelsToQuery = analysis.targetModels.length
      ? analysis.targetModels.filter((m) => !missingModels.includes(m))
      : indexedModels;

    if (
      analysis.intent === "model_comparison"
      || analysis.intent === "recommendation_comparison"
      || analysis.intent === "recommendation"
      || analysis.intent === "feature_list"
    ) {
      const perModelLimit = modelsToQuery.length >= 2 ? 8 : 10;
      const aspectQueryBoost = analysis.requestedAspects
        .map((aspect) => (ASPECT_KEYWORDS[aspect] || []).slice(0, 6).join(" "))
        .join(" ");
      const enrichedQuery = `${question} ${aspectQueryBoost}`;

      for (const model of modelsToQuery) {
        const modelScored = scoreChunks(allChunks, enrichedQuery, {
          targetModel: model,
          queryNeuralVec,
          boostVariants: analysis.intent === "variant_comparison",
        });

        // Also pull top chunks per key aspect so engine, safety, comfort, tech are all represented
        const aspectHits = [];
        for (const aspect of ["engine", "safety", "comfort", "technology", "variants", "dimensions"]) {
          const sectionMap = {
            engine: "Engine & Performance",
            safety: "Safety & ADAS",
            comfort: "Comfort & Convenience",
            technology: "Infotainment & Technology",
            variants: "Variants & Features",
            dimensions: "Dimensions & Capacity",
          };
          const aspectScored = scoreChunks(allChunks, `${model} ${(ASPECT_KEYWORDS[aspect] || []).join(" ")}`, {
            targetModel: model,
            preferSection: sectionMap[aspect],
            queryNeuralVec,
          });
          if (aspectScored.length) {
            aspectHits.push(...aspectScored.slice(0, 2));
          }
        }

        const mergedMap = new Map();
        for (const item of [...modelScored, ...aspectHits]) {
          const prev = mergedMap.get(item.chunkId);
          if (!prev || item.score > prev.score) {
            mergedMap.set(item.chunkId, item);
          }
        }
        const mergedSorted = [...mergedMap.values()].sort((a, b) => b.score - a.score);
        const topForModel = selectDiverseTop(mergedSorted, perModelLimit);
        byModel[model] = topForModel;

        for (const item of topForModel) {
          if (!seenIds.has(item.chunkId)) {
            seenIds.add(item.chunkId);
            combinedEvidence.push(item);
          }
        }
      }
    } else if (analysis.intent === "variant_comparison") {
      const targetModel = modelsToQuery[0] || null;
      const variantScored = scoreChunks(
        allChunks,
        `${question} variant trim executive prestige platinum signature sx sx(o) asta sportz magna features difference`,
        {
          targetModel,
          queryNeuralVec,
          boostVariants: true,
        },
      );
      const top = selectDiverseTop(variantScored, options.limit || 10);
      if (targetModel) byModel[targetModel] = top;
      combinedEvidence.push(...top);
    } else {
      const targetModel = analysis.targetModels.length === 1 ? analysis.targetModels[0] : null;
      const scored = scoreChunks(allChunks, question, {
        targetModel,
        queryNeuralVec,
      });
      const top = selectDiverseTop(scored, options.limit || 8);
      for (const item of top) {
        if (!byModel[item.vehicleModel]) byModel[item.vehicleModel] = [];
        byModel[item.vehicleModel].push(item);
        combinedEvidence.push(item);
      }
    }

    combinedEvidence.sort((a, b) => b.score - a.score);

    return {
      analysis,
      indexedDocuments,
      indexedModels,
      missingModels,
      evidence: combinedEvidence,
      byModel,
    };
  }

  return {
    analyzeQuery,
    retrieveEvidence,
  };
}

module.exports = {
  createRagService,
  analyzeQuery,
};
