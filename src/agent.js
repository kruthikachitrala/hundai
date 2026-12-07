const { VARIANT_KEYWORDS } = require("./taxonomy");

function uniqueStrings(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const clean = String(item || "").replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

/**
 * Strips raw PDF extraction artifacts (variant matrix "S S S S" / "- - S" markers,
 * bullet/dot symbols, Wingdings glyphs, pipe delimiters) so extracted brochure facts
 * read as clean, natural language.
 */
function cleanBrochureText(raw) {
  let text = String(raw || "");
  // Remove private-use / symbol font glyphs and decorative bullets
  text = text.replace(/[\uE000-\uF8FF●○■□▪▫◆◇✓✔✕✖✗✘•·]/g, " ");
  // Remove dot leaders and multi-dash dividers
  text = text.replace(/\.{2,}|-{2,}|–{2,}|_{2,}/g, " ");
  // Clean matrix columns like "S | S | S | S", "| - | - | S | S", or trailing "S S S S"
  text = text.replace(/(?:^|\s|\|)(?:[S\-–*#]|Std)(?:\s*\|\s*(?:[S\-–*#]|Std)){1,}\s*(?=\||$)/gi, " ");
  text = text.replace(/(?:\|\s*[S\-–*#]\s*){2,}/gi, " ");
  text = text.replace(/(?:^|\s)[S\-–*](?:\s+[S\-–*]){1,}(?=\s|$)/g, " ");
  text = text.replace(/\s*\|\s*[S\-–*#]\s*$/gi, "");
  // Replace remaining pipe column separators with clean comma phrasing
  text = text.replace(/\s*\|\s*/g, ", ");
  // Tidy punctuation and whitespace
  text = text.replace(/\s*,\s*,+/g, ", ");
  text = text.replace(/^[,\-–:;.\s]+|[,\-–:;\s]+$/g, "");
  text = text.replace(/\s{2,}/g, " ").trim();
  return text;
}

function splitLinesAndClauses(text) {
  return String(text || "")
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((line) => cleanBrochureText(line))
    .filter((s) => s.length >= 8 && /[a-zA-Z]{2,}/.test(s));
}

function extractCategoryFacts(chunks, regex, maxItems = 5) {
  const matches = [];
  for (const chunk of chunks) {
    const lines = splitLinesAndClauses(chunk.content);
    for (const line of lines) {
      if (regex.test(line)) {
        matches.push({ text: line, documentName: chunk.documentName, pageNumber: chunk.pageNumber });
      }
    }
  }
  const deduped = [];
  const seen = new Set();
  for (const item of matches) {
    const key = item.text.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(item);
      if (deduped.length >= maxItems) break;
    }
  }
  return deduped;
}

function extractModelProfile(modelName, chunks) {
  const engine = extractCategoryFacts(
    chunks,
    /\b(engine|cc|turbo|gdi|crdi|kappa|mpi|petrol|diesel|cng|bi-?fuel|ps\b|kw\b|bhp|nm\b|torque|powertrain)\b/i,
    4,
  );
  const performance = extractCategoryFacts(
    chunks,
    /\b(transmission|dct|ivt|amt|manual|automatic|6-?speed|7-?speed|drive\s*mode|traction|mileage|km\/?l|kmpl|suspension|paddle\s*shift)\b/i,
    4,
  );
  const safety = extractCategoryFacts(
    chunks,
    /\b(safety|airbag|adas|smartsense|esc|vsm|hac|abs|ebd|tpms|isofix|disc\s*brake|camera|surround\s*view|blind\s*spot|lane|collision|ncap|hill)\b/i,
    5,
  );
  const comfort = extractCategoryFacts(
    chunks,
    /\b(comfort|ventilated|sunroof|panoramic|climate|ac\b|captain|seat|seats|recline|legroom|thigh|armrest|sunshade|cruise|smart\s*key|memory)\b/i,
    5,
  );
  const technology = extractCategoryFacts(
    chunks,
    /\b(infotainment|touchscreen|bluelink|bose|speaker|cluster|digital|wireless|carplay|android\s*auto|ota|voice|nfc|key|usb|navigation)\b/i,
    5,
  );
  const dimensions = extractCategoryFacts(
    chunks,
    /\b(length|width|height|wheelbase|boot|luggage|litres|seating|6-?seater|7-?seater|5-?seater|fuel\s*tank|tyre|wheel|mm\b|ground\s*clearance)\b/i,
    4,
  );
  const variants = extractCategoryFacts(
    chunks,
    /\b(variant|executive|prestige|platinum|signature|knight|era|magna|sportz|asta|sx\(o\)|sx\b|ex\b|n6|n8|corporate)\b/i,
    8,
  );

  return {
    modelName,
    chunks,
    engine,
    performance,
    safety,
    comfort,
    technology,
    dimensions,
    variants,
  };
}

function summarizeConcise(text, maxLen = 180) {
  const cleaned = cleanBrochureText(text);
  if (cleaned.length <= maxLen) return cleaned;
  const cut = cleaned.lastIndexOf(" ", maxLen - 3);
  return `${cleaned.slice(0, cut > 40 ? cut : maxLen - 3).trim()}…`;
}

function formatCellFacts(facts, fallback = "Not mentioned in the uploaded brochure") {
  if (!facts || !facts.length) return fallback;
  return facts
    .slice(0, 3)
    .map((f) => summarizeConcise(f.text, 175))
    .join("<br>");
}

function buildMissingCoverageNotice({ indexedDocuments, indexedModels, missingModels }) {
  if (!indexedDocuments.length) {
    return [
      "### No Brochures Uploaded Yet",
      "I don't have any Hyundai PDF brochures in your library yet. Because I only share verified details from your brochures and never guess specifications, please upload at least one brochure first.",
      "",
      "**How to get started:** Open **Your brochures** in the sidebar, upload the Hyundai PDF brochures you want to explore (such as Alcazar, Creta, i20, or Aura), and ask your question once indexing finishes.",
    ].join("\n");
  }

  if (missingModels.length && missingModels.length >= 1) {
    const available = indexedModels.length ? indexedModels.join(", ") : "None";
    return `> **Note:** You haven't uploaded a brochure for **${missingModels.join(", ")}** yet (currently available: **${available}**). I won't guess specifications for models without an uploaded brochure.`;
  }

  return "";
}

function scoreModelForNeeds(profile, customerNeeds) {
  const allText = profile.chunks.map((c) => c.content).join(" ").toLowerCase();
  const reasons = [];
  let score = 0;

  if (customerNeeds.includes("family_space")) {
    if (/\b(6-?seater|7-?seater|3rd\s*row|third\s*row|captain\s*seat)\b/i.test(allText)) {
      score += 3;
      reasons.push("offers 6- or 7-seater family seating configurations");
    } else if (/\b(suv|boot|rear\s*ac|isofix|spacious)\b/i.test(allText)) {
      score += 1;
      reasons.push("provides family-friendly cabin space and rear passenger features");
    }
  }
  if (customerNeeds.includes("city_commute")) {
    if (/\b(hatchback|compact|sedan|ivt|amt|1\.2\s*l|kappa|cng)\b/i.test(allText)) {
      score += 2;
      reasons.push("is easy to maneuver in city traffic with efficient powertrain options");
    }
  }
  if (customerNeeds.includes("boot_space")) {
    if (/\b(sedan|boot\s*space|luggage|402\s*l|433\s*l|litres)\b/i.test(allText)) {
      score += 2;
      reasons.push("highlights generous boot capacity for luggage");
    }
  }
  if (customerNeeds.includes("cng")) {
    if (/\bcng|bi-?fuel|hy-?cng\b/i.test(allText)) {
      score += 3;
      reasons.push("includes a factory Bi-Fuel CNG option");
    }
  }
  if (customerNeeds.includes("diesel")) {
    if (/\bcrdi|diesel\b/i.test(allText)) {
      score += 3;
      reasons.push("offers a CRDi Diesel engine");
    }
  }
  if (customerNeeds.includes("performance")) {
    if (/\bturbo|gdi|dct|160\s*ps|253\s*nm|paddle\s*shift\b/i.test(allText)) {
      score += 3;
      reasons.push("delivers strong performance with a Turbo GDi / DCT setup");
    }
  }
  if (customerNeeds.includes("safety_priority")) {
    if (/\badas|6\s*airbags|esc|vsm|tpms\b/i.test(allText)) {
      score += 2;
      reasons.push("comes equipped with comprehensive active and passive safety systems");
    }
  }
  if (customerNeeds.includes("automatic")) {
    if (/\b(dct|ivt|amt|automatic|6at)\b/i.test(allText)) {
      score += 2;
      reasons.push("offers convenient automatic transmission choices");
    }
  }

  return { modelName: profile.modelName, score, reasons };
}

function extractDetectedVariants(chunks) {
  const detected = new Map();
  const variantRegex = new RegExp(
    `\\b(${VARIANT_KEYWORDS.map((v) => v.replace(/[()]/g, "\\$&")).join("|")})\\b`,
    "gi",
  );

  for (const chunk of chunks) {
    const lines = splitLinesAndClauses(chunk.content);
    for (const line of lines) {
      const found = line.match(variantRegex);
      if (!found) continue;
      for (const rawName of found) {
        const cleanName = rawName.toUpperCase() === "SX(O)" || rawName.length <= 3
          ? rawName.toUpperCase()
          : rawName[0].toUpperCase() + rawName.slice(1).toLowerCase();
        if (!detected.has(cleanName)) {
          detected.set(cleanName, []);
        }
        const bucket = detected.get(cleanName);
        if (bucket.length < 4 && !bucket.some((b) => b.text === line)) {
          bucket.push({ text: line });
        }
      }
    }
  }
  return detected;
}

function synthesizeDeterministicAnswer(retrieval) {
  const { analysis, indexedDocuments, indexedModels, missingModels, evidence, byModel } = retrieval;

  if (!indexedDocuments.length) {
    return buildMissingCoverageNotice({ indexedDocuments, indexedModels, missingModels });
  }

  const missingBanner = buildMissingCoverageNotice({ indexedDocuments, indexedModels, missingModels });

  if (!evidence.length) {
    const available = indexedModels.join(", ");
    const parts = [];
    if (missingBanner) parts.push(missingBanner, "");
    parts.push(
      "### Not Covered in Uploaded Brochures",
      `I checked your uploaded brochures (**${available}**) for *"${analysis.question}"*, but couldn't find supporting details on that topic.`,
      "",
      "To avoid guessing any specifications, try asking about engine options, safety features, comfort, technology, dimensions, or variants covered in those brochures—or upload an additional Hyundai PDF brochure.",
    );
    return parts.join("\n");
  }

  const profiles = Object.entries(byModel).map(([modelName, chunks]) => extractModelProfile(modelName, chunks));
  const sections = [];
  if (missingBanner) {
    sections.push(missingBanner);
  }

  // 1. Model Comparison or Recommendation Comparison
  if (
    (analysis.intent === "model_comparison" || analysis.intent === "recommendation_comparison" || analysis.intent === "recommendation")
    && profiles.length >= 2
  ) {
    const modelNames = profiles.map((p) => p.modelName);
    sections.push(`### Hyundai ${modelNames.join(" vs ")}`);
    sections.push(
      `Here is a clear side-by-side comparison of the **${modelNames.join("** and **")}** based on your uploaded Hyundai brochures:`,
    );

    const header = `| Category | ${modelNames.join(" | ")} |`;
    const divider = `| --- | ${modelNames.map(() => "---").join(" | ")} |`;
    const rows = [
      `| **Engine & Powertrain** | ${profiles.map((p) => formatCellFacts(p.engine)).join(" | ")} |`,
      `| **Performance & Transmission** | ${profiles.map((p) => formatCellFacts(p.performance)).join(" | ")} |`,
      `| **Safety & ADAS** | ${profiles.map((p) => formatCellFacts(p.safety)).join(" | ")} |`,
      `| **Comfort & Seating** | ${profiles.map((p) => formatCellFacts(p.comfort)).join(" | ")} |`,
      `| **Technology & Infotainment** | ${profiles.map((p) => formatCellFacts(p.technology)).join(" | ")} |`,
      `| **Dimensions & Space** | ${profiles.map((p) => formatCellFacts(p.dimensions)).join(" | ")} |`,
    ];
    sections.push([header, divider, ...rows].join("\n"));

    sections.push(
      analysis.intent === "recommendation" || analysis.intent === "recommendation_comparison"
        ? "### Which One Should You Choose?"
        : "### Key Takeaways",
    );

    if (analysis.customerNeeds.length) {
      const rankings = profiles
        .map((p) => scoreModelForNeeds(p, analysis.customerNeeds))
        .sort((a, b) => b.score - a.score);
      for (const rank of rankings) {
        const reasonList = rank.reasons.length
          ? `It ${rank.reasons.join(" and ")}.`
          : "Compare its features in the table above against your daily priorities.";
        sections.push(`- **Choose the ${rank.modelName}** if that matches your needs — ${reasonList}`);
      }
    } else {
      for (const p of profiles) {
        const highlights = uniqueStrings([
          ...p.engine.slice(0, 1).map((f) => summarizeConcise(f.text, 130)),
          ...p.comfort.slice(0, 1).map((f) => summarizeConcise(f.text, 130)),
          ...p.safety.slice(0, 1).map((f) => summarizeConcise(f.text, 130)),
        ]);
        sections.push(
          `- **Hyundai ${p.modelName}:** ${highlights.length ? highlights.join(". ") + "." : "See the comparison table above for full details."}`,
        );
      }
    }
  } else if (analysis.intent === "variant_comparison" && profiles.length >= 1) {
    const profile = profiles[0];
    const variantMap = extractDetectedVariants(profile.chunks);
    sections.push(`### Hyundai ${profile.modelName} — Variant Comparison`);

    if (variantMap.size >= 1) {
      sections.push(
        `Here is how the **${profile.modelName}** trims compare based on your uploaded brochure:`,
      );
      const tableLines = [
        "| Variant / Trim | Key Highlights & Equipment |",
        "| --- | --- |",
      ];
      for (const [variantName, entries] of [...variantMap.entries()].slice(0, 8)) {
        const details = entries
          .slice(0, 3)
          .map((e) => summarizeConcise(e.text, 190))
          .join("<br>");
        tableLines.push(`| **${variantName}** | ${details} |`);
      }
      sections.push(tableLines.join("\n"));
    } else {
      sections.push(
        `Here are the key trim and specification highlights found for the **${profile.modelName}**:`,
      );
      for (const chunk of profile.chunks.slice(0, 4)) {
        const lines = splitLinesAndClauses(chunk.content).slice(0, 3);
        if (lines.length) {
          sections.push(`- **${chunk.sectionHint}:** ${lines.join("; ")}.`);
        }
      }
    }
  } else if (analysis.intent === "feature_list" && profiles.length >= 1) {
    const profile = profiles[0];
    sections.push(`### Hyundai ${profile.modelName} — Key Features & Specifications`);
    sections.push(`Here is a structured overview of what the **${profile.modelName}** offers:`);

    const categories = [
      ["Engine & Powertrain", profile.engine],
      ["Performance & Transmission", profile.performance],
      ["Safety & ADAS", profile.safety],
      ["Comfort & Convenience", profile.comfort],
      ["Technology & Infotainment", profile.technology],
      ["Dimensions & Space", profile.dimensions],
    ];
    for (const [label, facts] of categories) {
      if (!facts.length) continue;
      sections.push(`#### ${label}`);
      for (const fact of facts.slice(0, 4)) {
        sections.push(`- ${summarizeConcise(fact.text, 220)}`);
      }
    }
  } else {
    // Conversational ChatGPT-style Q&A grouped cleanly by topic
    const titleModels = profiles.map((p) => p.modelName).join(" & ");
    sections.push(`### Hyundai ${titleModels || "Guide"}`);

    const grouped = new Map();
    for (const chunk of evidence.slice(0, 6)) {
      const key = `${chunk.vehicleModel} — ${chunk.sectionHint}`;
      if (!grouped.has(key)) grouped.set(key, []);
      const lines = splitLinesAndClauses(chunk.content);
      for (const line of lines) {
        const bucket = grouped.get(key);
        if (bucket.length < 3 && !bucket.includes(line)) {
          bucket.push(line);
        }
      }
    }

    for (const [heading, bullets] of grouped.entries()) {
      if (!bullets.length) continue;
      sections.push(`#### ${heading}`);
      for (const b of bullets) {
        sections.push(`- ${summarizeConcise(b, 220)}`);
      }
    }

    if (analysis.intent === "recommendation" && profiles.length === 1) {
      const p = profiles[0];
      const evalResult = scoreModelForNeeds(p, analysis.customerNeeds);
      if (evalResult.reasons.length) {
        sections.push("### Recommendation Summary");
        sections.push(`The **${p.modelName}** is a strong match because it ${evalResult.reasons.join(" and ")}.`);
      }
    }
  }

  // Unsupported / completeness check
  const missingAspects = [];
  if (/\b(price|cost|ex-?showroom|on-?road)\b/i.test(analysis.question)) {
    const hasPrice = evidence.some((e) => /\b(rs\.?|inr|₹|lakh|ex-showroom)\b/i.test(e.content));
    if (!hasPrice) {
      missingAspects.push("Pricing and ex-showroom figures are not included in your uploaded brochures.");
    }
  }
  if (missingAspects.length) {
    sections.push(`> **Note:** ${missingAspects.join(" ")}`);
  }

  const docNames = uniqueStrings(evidence.map((e) => e.documentName)).join(", ");
  sections.push(`*Grounded in your uploaded brochure(s): ${docNames}. Use **View retrieved sources** below if you want to inspect the underlying extracts.*`);

  return sections.join("\n\n");
}

function buildLlmContext(retrieval) {
  const { indexedDocuments, indexedModels, missingModels, evidence } = retrieval;
  const evidenceBlock = evidence
    .slice(0, 14)
    .map((chunk, idx) => (
      `[Excerpt ${idx + 1} | Model: ${chunk.vehicleModel} | Section: ${chunk.sectionHint}]\n${cleanBrochureText(chunk.content)}`
    ))
    .join("\n\n---\n\n");

  return {
    indexedSummary: indexedDocuments.map((d) => `${d.original_name} (${d.vehicle_model})`).join("; "),
    indexedModels: indexedModels.join(", "),
    missingModels: missingModels.join(", "),
    evidenceBlock,
  };
}

function buildConsultantSystemPrompt(region, ctx) {
  return [
    "You are Hyundai Atlas, a friendly, articulate Hyundai Automotive Consultant (similar in clarity and polish to ChatGPT).",
    `User market/region context: ${region}.`,
    "RESPONSE STYLE & GROUNDING RULES:",
    "1. Write in clear, natural, easy-to-understand English—like a knowledgeable showroom consultant explaining things smoothly to a buyer.",
    "2. Base every specification, feature, and comparison strictly on the Retrieved Brochure Excerpts below. NEVER invent or guess numbers, prices, features, or specs.",
    "3. DO NOT include page numbers (like 'p. 4', '[p. 4]', or '(page 2)') anywhere in your answer, and NEVER output raw PDF artifacts like 'S S S S', dot leaders, bullet glyphs, or pipe dumps.",
    "4. Use clean Markdown headings (###), concise bullet points, and well-balanced Markdown comparison tables with equal rows and level of detail for every compared vehicle (covering Engine Specifications, Safety, Comfort, Technology, and Performance).",
    "5. If a requested model's brochure is missing or a specific detail isn't in the excerpts, state that plainly and politely.",
    "6. End with a single brief italicized line naming the brochure(s) used (the UI already provides an expandable source drawer).",
    "",
    `Available Brochures: ${ctx.indexedSummary || "None"}`,
    `Missing Requested Models: ${ctx.missingModels || "None"}`,
  ].join("\n");
}

async function callOpenAiCompatibleConsultant({
  endpoint,
  apiKey,
  providerName,
  model,
  question,
  history,
  region,
  retrieval,
}) {
  const ctx = buildLlmContext(retrieval);
  const systemPrompt = buildConsultantSystemPrompt(region, ctx);

  const messages = [
    { role: "system", content: systemPrompt },
    ...history.slice(-6).map((m) => ({ role: m.role, content: String(m.content).slice(0, 1500) })),
    {
      role: "user",
      content: `Customer Question:\n${question}\n\nRetrieved Brochure Excerpts:\n${ctx.evidenceBlock || "(No matching excerpts retrieved)"}`,
    },
  ];

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(40000),
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 1600,
      messages,
    }),
  });

  if (!response.ok) {
    throw new Error(`${providerName} API returned HTTP ${response.status}`);
  }
  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error(`${providerName} API returned an empty completion.`);
  return { answer: text, engine: `${providerName} (${model}) + Hybrid RAG` };
}

async function callGeminiConsultant({ question, history, region, retrieval }) {
  const ctx = buildLlmContext(retrieval);
  const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
  const systemInstruction = buildConsultantSystemPrompt(region, ctx);

  const historyText = history
    .slice(-6)
    .map((m) => `${m.role === "user" ? "Customer" : "Atlas"}: ${String(m.content).slice(0, 1000)}`)
    .join("\n\n");

  const prompt = [
    historyText ? `Recent Conversation:\n${historyText}\n` : "",
    `Customer Question:\n${question}`,
    `\nRetrieved Brochure Excerpts:\n${ctx.evidenceBlock || "(No matching excerpts retrieved)"}`,
  ].join("\n");

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(40000),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 1600 },
    }),
  });

  if (!response.ok) {
    throw new Error(`Gemini API returned HTTP ${response.status}`);
  }
  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim();
  if (!text) throw new Error("Gemini API returned an empty response.");
  return { answer: text, engine: `Gemini (${model}) + Hybrid RAG` };
}

function createAgentService({ ragService }) {
  async function generateConsultativeAnswer({ userId, question, history = [], region = "India" }) {
    const retrieval = await ragService.retrieveEvidence(userId, question);
    const { indexedDocuments, evidence, analysis } = retrieval;

    if (!indexedDocuments.length || !evidence.length) {
      return {
        answer: synthesizeDeterministicAnswer(retrieval),
        engine: "Grounded RAG Guardrail",
        intent: analysis.intent,
        citations: [],
        indexedModels: retrieval.indexedModels,
        missingModels: retrieval.missingModels,
      };
    }

    let answer;
    let engine = "Hybrid RAG + Grounded Spec Synthesizer";

    if (process.env.GROQ_API_KEY) {
      try {
        const res = await callOpenAiCompatibleConsultant({
          endpoint: "https://api.groq.com/openai/v1/chat/completions",
          apiKey: process.env.GROQ_API_KEY,
          providerName: "Groq",
          model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
          question,
          history,
          region,
          retrieval,
        });
        answer = res.answer;
        engine = res.engine;
      } catch (err) {
        console.warn("Groq synthesis failed, falling back to deterministic RAG synthesizer:", err.message);
      }
    } else if (process.env.OPENAI_API_KEY) {
      try {
        const res = await callOpenAiCompatibleConsultant({
          endpoint: "https://api.openai.com/v1/chat/completions",
          apiKey: process.env.OPENAI_API_KEY,
          providerName: "OpenAI",
          model: process.env.OPENAI_MODEL || "gpt-4o-mini",
          question,
          history,
          region,
          retrieval,
        });
        answer = res.answer;
        engine = res.engine;
      } catch (err) {
        console.warn("OpenAI synthesis failed, falling back to deterministic RAG synthesizer:", err.message);
      }
    } else if (process.env.GEMINI_API_KEY) {
      try {
        const res = await callGeminiConsultant({ question, history, region, retrieval });
        answer = res.answer;
        engine = res.engine;
      } catch (err) {
        console.warn("Gemini synthesis failed, falling back to deterministic RAG synthesizer:", err.message);
      }
    }

    if (!answer) {
      answer = synthesizeDeterministicAnswer(retrieval);
    }

    const citations = evidence.slice(0, 8).map((chunk) => ({
      documentId: chunk.documentId,
      documentName: chunk.documentName,
      vehicleModel: chunk.vehicleModel,
      pageNumber: chunk.pageNumber,
      sectionHint: chunk.sectionHint,
      score: chunk.score,
      excerpt: cleanBrochureText(chunk.content).slice(0, 360),
    }));

    return {
      answer,
      engine,
      intent: analysis.intent,
      citations,
      indexedModels: retrieval.indexedModels,
      missingModels: retrieval.missingModels,
    };
  }

  return {
    generateConsultativeAnswer,
  };
}

module.exports = {
  createAgentService,
  synthesizeDeterministicAnswer,
  cleanBrochureText,
};
