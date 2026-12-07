const MAX_PDF_PAGES = 250;

let pdfJsModulePromise = null;

async function getPdfJs() {
  if (!pdfJsModulePromise) {
    pdfJsModulePromise = import("pdfjs-dist/legacy/build/pdf.mjs").then((mod) => mod);
  }
  return pdfJsModulePromise;
}

function reconstructStructuredPageText(items) {
  const positioned = [];
  for (const item of items) {
    if (!item || typeof item.str !== "string") continue;
    const text = item.str.replace(/\s+/g, " ");
    if (!text.trim()) continue;
    const transform = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
    const x = Number(transform[4] || 0);
    const y = Number(transform[5] || 0);
    const width = Number(item.width || 0);
    positioned.push({ text: text.trim(), x, y, width, hasEOL: Boolean(item.hasEOL) });
  }

  if (!positioned.length) return "";

  // Sort top-to-bottom (descending PDF y), then left-to-right (ascending x)
  positioned.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
    return a.x - b.x;
  });

  const rows = [];
  let currentRow = [positioned[0]];
  let currentY = positioned[0].y;

  for (let i = 1; i < positioned.length; i += 1) {
    const item = positioned[i];
    if (Math.abs(item.y - currentY) <= 3.5) {
      currentRow.push(item);
    } else {
      rows.push(currentRow);
      currentRow = [item];
      currentY = item.y;
    }
  }
  if (currentRow.length) rows.push(currentRow);

  const lines = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let line = "";
    let prevEnd = null;
    for (const cell of row) {
      if (prevEnd !== null) {
        const gap = cell.x - prevEnd;
        if (gap > 22) {
          line += " | ";
        } else if (gap > 2) {
          line += " ";
        }
      }
      line += cell.text;
      prevEnd = cell.x + Math.max(cell.width, cell.text.length * 4);
    }
    const cleaned = line
      .replace(/[\uE000-\uF8FF]/g, " ")
      .replace(/\.{3,}/g, " ")
      .replace(/\s+\|\s+/g, " | ")
      .replace(/\s{2,}/g, " ")
      .trim();
    if (cleaned) lines.push(cleaned);
  }

  return lines.join("\n");
}

function isPdfBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;
  const header = buffer.slice(0, 1024).toString("latin1");
  return header.includes("%PDF-");
}

async function extractPdfPages(buffer) {
  if (!isPdfBuffer(buffer)) {
    throw new Error("The uploaded file is not a valid PDF document.");
  }

  const pdfjs = await getPdfJs();
  const data = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const loadingTask = pdfjs.getDocument({
    data,
    useWorkerFetch: false,
    isEvalSupported: false,
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;
  try {
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new Error(`PDF has ${pdf.numPages} pages, which exceeds the ${MAX_PDF_PAGES}-page limit.`);
    }

    const pages = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = reconstructStructuredPageText(content.items || []);
      if (text) {
        pages.push({ pageNumber, text });
      }
    }

    if (!pages.length) {
      throw new Error(
        "No selectable text could be extracted from this PDF. It appears to be scanned/image-only without an embedded text layer.",
      );
    }

    return { totalPages: pdf.numPages, pages };
  } finally {
    await pdf.destroy();
  }
}

module.exports = {
  extractPdfPages,
  isPdfBuffer,
  MAX_PDF_PAGES,
};
