const MAX_TOTAL_UPLOAD_BYTES = 60 * 1024 * 1024; // 60 MB total per request
const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024; // 25 MB per file

function readBodyBuffer(request, maxBytes = MAX_TOTAL_UPLOAD_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let oversized = false;

    request.on("data", (chunk) => {
      if (oversized) return;
      total += chunk.length;
      if (total > maxBytes) {
        oversized = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });

    request.on("end", () => {
      if (oversized) {
        reject(Object.assign(new Error("Upload exceeds the 60 MB request limit."), { status: 413 }));
        return;
      }
      resolve(Buffer.concat(chunks));
    });

    request.on("error", reject);
  });
}

function parseContentDisposition(headerValue) {
  const result = {};
  if (!headerValue) return result;
  for (const part of headerValue.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex === -1) continue;
    const key = part.slice(0, eqIndex).trim().toLowerCase();
    let value = part.slice(eqIndex + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

async function parseMultipartForm(request) {
  const contentType = request.headers["content-type"] || "";
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!boundaryMatch) {
    throw Object.assign(new Error("Expected multipart/form-data with boundary."), { status: 400 });
  }
  const boundary = boundaryMatch[1] || boundaryMatch[2];
  const buffer = await readBodyBuffer(request);

  const boundaryBuf = Buffer.from(`--${boundary}`);
  const headerEndBuf = Buffer.from("\r\n\r\n");

  const fields = {};
  const files = [];

  let start = buffer.indexOf(boundaryBuf);
  if (start === -1) {
    throw Object.assign(new Error("Malformed multipart payload."), { status: 400 });
  }

  while (start !== -1) {
    start += boundaryBuf.length;
    if (buffer.slice(start, start + 2).equals(Buffer.from("--"))) {
      break; // closing boundary
    }
    if (buffer.slice(start, start + 2).equals(Buffer.from("\r\n"))) {
      start += 2;
    }

    const nextBoundary = buffer.indexOf(boundaryBuf, start);
    if (nextBoundary === -1) break;

    const part = buffer.slice(start, nextBoundary - 2); // strip trailing \r\n before boundary
    const headerEnd = part.indexOf(headerEndBuf);
    if (headerEnd === -1) {
      start = nextBoundary;
      continue;
    }

    const rawHeaders = part.slice(0, headerEnd).toString("utf8");
    const body = part.slice(headerEnd + 4);
    const headers = {};
    for (const line of rawHeaders.split("\r\n")) {
      const colonIndex = line.indexOf(":");
      if (colonIndex !== -1) {
        headers[line.slice(0, colonIndex).trim().toLowerCase()] = line.slice(colonIndex + 1).trim();
      }
    }

    const disposition = parseContentDisposition(headers["content-disposition"]);
    const fieldName = disposition.name;
    if (!fieldName) {
      start = nextBoundary;
      continue;
    }

    if (disposition.filename !== undefined) {
      if (body.length > MAX_SINGLE_FILE_BYTES) {
        throw Object.assign(
          new Error(`File "${disposition.filename}" exceeds the 25 MB per-file limit.`),
          { status: 413 },
        );
      }
      if (disposition.filename) {
        files.push({
          fieldName,
          filename: disposition.filename,
          contentType: headers["content-type"] || "application/octet-stream",
          buffer: body,
        });
      }
    } else {
      fields[fieldName] = body.toString("utf8");
    }

    start = nextBoundary;
  }

  return { fields, files };
}

module.exports = {
  parseMultipartForm,
  MAX_SINGLE_FILE_BYTES,
  MAX_TOTAL_UPLOAD_BYTES,
};
