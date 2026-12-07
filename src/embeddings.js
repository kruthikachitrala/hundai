async function fetchNeuralEmbeddings(texts) {
  if (!Array.isArray(texts) || !texts.length) return null;

  if (process.env.OPENAI_API_KEY) {
    try {
      const model = process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small";
      const response = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify({
          model,
          input: texts.map((t) => String(t).slice(0, 8000)),
        }),
      });
      if (!response.ok) return null;
      const json = await response.json();
      if (!Array.isArray(json.data)) return null;
      return json.data.map((item) => item.embedding);
    } catch {
      return null;
    }
  }

  return null;
}

module.exports = { fetchNeuralEmbeddings };
