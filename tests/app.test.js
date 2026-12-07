const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createApp } = require("../server");

/**
 * In-process HTTP request/response dispatcher that exercises server.js
 * handleRequest directly without requiring OS socket bind/connect permissions.
 */
function invokeApp(app, { method = "GET", url = "/", headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.headers = { host: "localhost:3000", ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) };
    req.socket = { remoteAddress: "127.0.0.1", encrypted: false };
    req._encoding = null;
    req.setEncoding = (enc) => {
      req._encoding = enc;
    };

    const resHeaders = {};
    const chunks = [];
    let statusCode = 200;

    const res = new EventEmitter();
    res.headersSent = false;
    res.destroyed = false;
    res.writeHead = (code, hdrs = {}) => {
      statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) {
        resHeaders[k.toLowerCase()] = v;
      }
      res.headersSent = true;
      return res;
    };
    res.write = (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return true;
    };
    res.end = (chunk) => {
      if (chunk !== undefined && chunk !== null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      const rawBuffer = Buffer.concat(chunks);
      resolve({
        status: statusCode,
        headers: resHeaders,
        buffer: rawBuffer,
        text: () => rawBuffer.toString("utf8"),
        json: () => JSON.parse(rawBuffer.toString("utf8")),
      });
    };

    app.handleRequest(req, res).catch(reject);

    queueMicrotask(() => {
      if (body !== null && body !== undefined) {
        const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
        req.emit("data", req._encoding ? buf.toString(req._encoding) : buf);
      }
      req.emit("end");
    });
  });
}

/**
 * Builds a valid multi-page PDF Buffer with real Helvetica text objects
 * so pdfjs-dist extracts text exactly like a production PDF brochure.
 */
function buildTestPdf(pagesLines) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const fontId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pagesChildren = [];
  const pagesPlaceholderId = addObj("");

  for (const lines of pagesLines) {
    const streamCommands = ["BT", "/F1 11 Tf", "50 760 Td", "15 TL"];
    for (const line of lines) {
      const escaped = String(line)
        .replace(/\\/g, "\\\\")
        .replace(/\(/g, "\\(")
        .replace(/\)/g, "\\)");
      streamCommands.push(`(${escaped}) Tj T*`);
    }
    streamCommands.push("ET");
    const streamBody = streamCommands.join("\n");
    const contentId = addObj(
      `<< /Length ${Buffer.byteLength(streamBody, "latin1")} >>\nstream\n${streamBody}\nendstream`,
    );
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesPlaceholderId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pagesChildren.push(`${pageId} 0 R`);
  }

  objects[pagesPlaceholderId - 1] = `<< /Type /Pages /Kids [${pagesChildren.join(" ")}] /Count ${pagesChildren.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesPlaceholderId} 0 R >>`);

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

function buildMultipartUpload(files, fields = {}) {
  const boundary = "----AtlasTestBoundary7d9f";
  const chunks = [];
  for (const [key, val] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${val}\r\n`,
        "utf8",
      ),
    );
  }
  for (const file of files) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${file.filename}"\r\nContent-Type: application/pdf\r\n\r\n`,
        "utf8",
      ),
    );
    chunks.push(file.buffer);
    chunks.push(Buffer.from("\r\n", "utf8"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(chunks),
  };
}

test("Hyundai Atlas RAG Assistant end-to-end workflow", async (t) => {
  const savedKeys = {
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  };
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hyundai-atlas-test-"));
  const dbPath = path.join(tmpDir, "test.db");
  const uploadDir = path.join(tmpDir, "uploads");

  const app = createApp({ dbPath, uploadDir, awaitIndexingOnUpload: true });
  t.after(() => {
    for (const [k, v] of Object.entries(savedKeys)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. Access control: unauthenticated requests must be rejected
  const unauthDocs = await invokeApp(app, { method: "GET", url: "/api/documents" });
  assert.equal(unauthDocs.status, 401);

  const unauthChat = await invokeApp(app, {
    method: "POST",
    url: "/api/chat",
    headers: { "Content-Type": "application/json" },
    body: { question: "Tell me about Alcazar" },
  });
  assert.equal(unauthChat.status, 401);

  // 2. Authentication: Register, duplicate email check, invalid login, valid login
  const regRes = await invokeApp(app, {
    method: "POST",
    url: "/api/auth/register",
    headers: { "Content-Type": "application/json" },
    body: {
      name: "Test Consultant",
      email: "consultant@test.com",
      password: "Password123!",
    },
  });
  assert.equal(regRes.status, 201);
  assert.equal(regRes.json().user.email, "consultant@test.com");

  const dupRes = await invokeApp(app, {
    method: "POST",
    url: "/api/auth/register",
    headers: { "Content-Type": "application/json" },
    body: {
      name: "Dup User",
      email: "consultant@test.com",
      password: "Password123!",
    },
  });
  assert.equal(dupRes.status, 409);

  const badLogin = await invokeApp(app, {
    method: "POST",
    url: "/api/auth/login",
    headers: { "Content-Type": "application/json" },
    body: {
      email: "consultant@test.com",
      password: "WrongPassword!",
    },
  });
  assert.equal(badLogin.status, 401);

  const loginRes = await invokeApp(app, {
    method: "POST",
    url: "/api/auth/login",
    headers: { "Content-Type": "application/json" },
    body: {
      email: "consultant@test.com",
      password: "Password123!",
    },
  });
  assert.equal(loginRes.status, 200);
  const setCookie = loginRes.headers["set-cookie"];
  assert.ok(setCookie && setCookie.includes("atlas_session="));
  assert.ok(setCookie.includes("HttpOnly"));
  const cookieHeader = setCookie.split(";")[0];

  const meRes = await invokeApp(app, {
    method: "GET",
    url: "/api/auth/me",
    headers: { Cookie: cookieHeader },
  });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.json().user.name, "Test Consultant");

  // 3. Guardrail when no brochures are uploaded yet
  const noDocsChat = await invokeApp(app, {
    method: "POST",
    url: "/api/chat",
    headers: { "Content-Type": "application/json", Cookie: cookieHeader },
    body: { question: "List Hyundai Alcazar features", region: "India" },
  });
  assert.equal(noDocsChat.status, 200);
  assert.match(noDocsChat.json().assistantMessage.content, /No Brochures Uploaded Yet/i);

  // 4. Upload real PDF brochures for Alcazar, Creta, i20, Aura
  const alcazarPdf = buildTestPdf([
    [
      "HYUNDAI ALCAZAR BROCHURE",
      "Engine & Performance: 1.5l Turbo GDi Petrol 160 PS 253 Nm with 6-Speed MT and 7-Speed DCT.",
      "Diesel Powertrain: 1.5l U2 CRDi Diesel 116 PS 250 Nm with 6-Speed MT and 6-Speed AT.",
      "Seating Capacity: Available in 6-Seater with 2nd row Captain Seats and 7-Seater layouts.",
    ],
    [
      "Safety & Technology: 6 Airbags standard S S S S, Hyundai SmartSense Level 2 ADAS with 19 features • • •, ESC, VSM, HAC, Surround View Monitor.",
      "Comfort & Infotainment: Dual 10.25-inch Integrated Screens, Bose 8-speaker sound system, Panoramic Sunroof, Front & 2nd Row Ventilated Seats, Bluelink.",
      "Variants: Executive, Prestige, Platinum, Signature.",
      "Executive variant offers 6 airbags, LED headlamps, dual-zone climate control.",
      "Prestige variant adds panoramic sunroof and wireless smartphone charger.",
      "Platinum variant adds Level 2 ADAS, 360 camera, and Bose audio.",
      "Signature variant adds 2nd row ventilated seats and Digital Key NFC.",
    ],
  ]);

  const cretaPdf = buildTestPdf([
    [
      "HYUNDAI CRETA BROCHURE",
      "Engine & Powertrain: 1.5l MPi Petrol 115 PS, 1.5l Turbo GDi Petrol 160 PS 7DCT, and 1.5l U2 CRDi Diesel 116 PS.",
      "Seating & Dimensions: 5-Seater SUV, 433 litres boot space, 2610 mm wheelbase.",
    ],
    [
      "Safety & Comfort: 6 Airbags, Level 2 ADAS with 19 features, ESC, TPMS, Voice-enabled Panoramic Sunroof, Front Ventilated Seats.",
      "Technology: Dual 10.25-inch displays, Bose 8-speaker system, Bluelink connected car.",
    ],
  ]);

  const i20Pdf = buildTestPdf([
    [
      "HYUNDAI i20 BROCHURE",
      "Body Style: Premium 5-Seater Hatchback for agile city commuting.",
      "Engine & Transmission: 1.2l Kappa Petrol 83 PS (MT) / 88 PS (IVT Automatic), 114.7 Nm torque.",
      "Safety & Tech: 6 Airbags standard, ESC, HAC, 10.25-inch touchscreen infotainment, Bose 7-speaker system, electric sunroof.",
    ],
  ]);

  const auraPdf = buildTestPdf([
    [
      "HYUNDAI AURA BROCHURE",
      "Body Style: Compact Sedan with 402 litres boot space for family luggage.",
      "Engine & Fuel: 1.2l Kappa Petrol 83 PS (MT / Smart Auto AMT) and 1.2l Bi-Fuel Hy-CNG Duo option.",
      "Safety & Comfort: 6 Airbags standard, ESC, TPMS, cruise control, 8-inch touchscreen, wireless charger, rear AC vents.",
    ],
  ]);

  const uploadPayload = buildMultipartUpload([
    { filename: "Hyundai-Alcazar-Brochure.pdf", buffer: alcazarPdf },
    { filename: "Hyundai-Creta-Brochure.pdf", buffer: cretaPdf },
    { filename: "Hyundai-i20-Brochure.pdf", buffer: i20Pdf },
    { filename: "Hyundai-Aura-Brochure.pdf", buffer: auraPdf },
  ]);

  const uploadRes = await invokeApp(app, {
    method: "POST",
    url: "/api/documents/upload",
    headers: {
      "Content-Type": uploadPayload.contentType,
      Cookie: cookieHeader,
    },
    body: uploadPayload.body,
  });
  assert.equal(uploadRes.status, 201);
  const uploadData = uploadRes.json();
  assert.equal(uploadData.documents.length, 4);
  for (const doc of uploadData.documents) {
    assert.equal(doc.status, "indexed");
    assert.ok(doc.chunk_count > 0);
  }

  // Verify document list & inspection endpoint
  const listRes = await invokeApp(app, {
    method: "GET",
    url: "/api/documents",
    headers: { Cookie: cookieHeader },
  });
  const listData = listRes.json();
  assert.equal(listData.documents.length, 4);
  const models = listData.documents.map((d) => d.vehicle_model);
  assert.ok(models.includes("Alcazar"));
  assert.ok(models.includes("Creta"));
  assert.ok(models.includes("i20"));
  assert.ok(models.includes("Aura"));

  const alcazarDoc = listData.documents.find((d) => d.vehicle_model === "Alcazar");
  const inspectRes = await invokeApp(app, {
    method: "GET",
    url: `/api/documents/${alcazarDoc.id}`,
    headers: { Cookie: cookieHeader },
  });
  assert.equal(inspectRes.status, 200);
  const inspectData = inspectRes.json();
  assert.equal(inspectData.pages.length, 2);
  assert.ok(inspectData.chunks.length >= 2);

  // 5. Test Alcazar feature list
  const alcazarFeatRes = await invokeApp(app, {
    method: "POST",
    url: "/api/chat",
    headers: { "Content-Type": "application/json", Cookie: cookieHeader },
    body: {
      question: "List the features and specifications of the Hyundai Alcazar.",
      region: "India",
    },
  });
  const alcazarFeat = alcazarFeatRes.json();
  assert.match(alcazarFeat.assistantMessage.content, /160 PS|Turbo GDi/i);
  assert.match(alcazarFeat.assistantMessage.content, /Level 2 ADAS|6 Airbags/i);
  assert.doesNotMatch(alcazarFeat.assistantMessage.content, /\[p\.\d+\]/i);
  assert.doesNotMatch(alcazarFeat.assistantMessage.content, /\bS\s+S\s+S\b/);
  assert.doesNotMatch(alcazarFeat.assistantMessage.content, /[•·]{2,}/);
  assert.ok(alcazarFeat.assistantMessage.citations.length > 0);

  // 6. Test Alcazar vs Creta comparison
  const compareRes = await invokeApp(app, {
    method: "POST",
    url: "/api/chat",
    headers: { "Content-Type": "application/json", Cookie: cookieHeader },
    body: {
      question: "Compare Hyundai Alcazar and Hyundai Creta across engine specifications, safety, comfort, technology, and performance.",
      region: "India",
    },
  });
  const compareData = compareRes.json();
  assert.match(compareData.assistantMessage.content, /Alcazar/i);
  assert.match(compareData.assistantMessage.content, /Creta/i);
  assert.match(compareData.assistantMessage.content, /\|.*Engine & Powertrain.*\|/i);
  assert.match(compareData.assistantMessage.content, /6-Seater|7-Seater/i);
  assert.match(compareData.assistantMessage.content, /433 litres/i);
  assert.doesNotMatch(compareData.assistantMessage.content, /\[p\.\d+\]/i);

  // 7. Test Alcazar variants comparison
  const variantsRes = await invokeApp(app, {
    method: "POST",
    url: "/api/chat",
    headers: { "Content-Type": "application/json", Cookie: cookieHeader },
    body: {
      question: "Compare the variants of the Hyundai Alcazar.",
      region: "India",
    },
  });
  const variantsData = variantsRes.json();
  assert.match(variantsData.assistantMessage.content, /Executive/i);
  assert.match(variantsData.assistantMessage.content, /Prestige/i);
  assert.match(variantsData.assistantMessage.content, /Platinum/i);
  assert.match(variantsData.assistantMessage.content, /Signature/i);
  assert.doesNotMatch(variantsData.assistantMessage.content, /\[p\.\d+\]/i);

  // 8. Test i20 vs Aura recommendation based on customer requirements
  const recRes = await invokeApp(app, {
    method: "POST",
    url: "/api/chat",
    headers: { "Content-Type": "application/json", Cookie: cookieHeader },
    body: {
      question: "Should I choose the Hyundai i20 or Aura for family luggage boot space and CNG option?",
      region: "India",
    },
  });
  const recData = recRes.json();
  assert.match(recData.assistantMessage.content, /i20/i);
  assert.match(recData.assistantMessage.content, /Aura/i);
  assert.match(recData.assistantMessage.content, /402 litres|Hy-CNG/i);
  assert.match(recData.assistantMessage.content, /Which One Should You Choose\?/i);

  // 9. Test hallucination guardrail for un-uploaded model (Tucson)
  const missingModelRes = await invokeApp(app, {
    method: "POST",
    url: "/api/chat",
    headers: { "Content-Type": "application/json", Cookie: cookieHeader },
    body: {
      question: "What is the engine torque of the Hyundai Tucson?",
      region: "India",
    },
  });
  const missingData = missingModelRes.json();
  assert.match(missingData.assistantMessage.content, /Tucson/i);
  assert.match(missingData.assistantMessage.content, /haven't uploaded a brochure for/i);

  // 10. Test Groq API integration when GROQ_API_KEY is configured
  const origFetch = globalThis.fetch;
  const origGroqKey = process.env.GROQ_API_KEY;
  const origGroqModel = process.env.GROQ_MODEL;
  let capturedGroqCall = null;
  process.env.GROQ_API_KEY = "test_mock_groq_key";
  process.env.GROQ_MODEL = "llama-3.3-70b-versatile";
  globalThis.fetch = async (url, init) => {
    capturedGroqCall = { url, init, body: JSON.parse(init.body) };
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content:
                "### Hyundai Alcazar vs Creta (Groq Synthesis)\n\n| Feature | Alcazar | Creta |\n| --- | --- | --- |\n| Seating | 6-Seater / 7-Seater | 5-Seater |\n\nSources: [Hyundai-Alcazar-Brochure.pdf, p. 1], [Hyundai-Creta-Brochure.pdf, p. 1]",
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  try {
    const healthRes = await invokeApp(app, { method: "GET", url: "/api/health" });
    assert.equal(healthRes.status, 200);
    assert.match(healthRes.json().llmProvider, /Groq \(llama-3\.3-70b-versatile\)/);

    const groqChatRes = await invokeApp(app, {
      method: "POST",
      url: "/api/chat",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      body: {
        question: "Compare Alcazar and Creta seating",
        region: "India",
      },
    });
    assert.equal(groqChatRes.status, 200);
    const groqData = groqChatRes.json();
    assert.equal(capturedGroqCall.url, "https://api.groq.com/openai/v1/chat/completions");
    assert.equal(capturedGroqCall.init.headers.Authorization, "Bearer test_mock_groq_key");
    assert.equal(capturedGroqCall.body.model, "llama-3.3-70b-versatile");
    assert.match(capturedGroqCall.body.messages[1].content, /Retrieved Brochure Excerpts:/);
    assert.match(groqData.assistantMessage.meta.engine, /Groq \(llama-3\.3-70b-versatile\)/);
    assert.match(groqData.assistantMessage.content, /Groq Synthesis/);
  } finally {
    globalThis.fetch = origFetch;
    if (origGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = origGroqKey;
    if (origGroqModel === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = origGroqModel;
  }

  // 11. Test document vehicle model update & deletion + conversation persistence
  const patchRes = await invokeApp(app, {
    method: "PATCH",
    url: `/api/documents/${alcazarDoc.id}`,
    headers: { "Content-Type": "application/json", Cookie: cookieHeader },
    body: { vehicleModel: "Alcazar Facelift" },
  });
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.json().document.vehicle_model, "Alcazar Facelift");

  const convsRes = await invokeApp(app, {
    method: "GET",
    url: "/api/conversations",
    headers: { Cookie: cookieHeader },
  });
  assert.equal(convsRes.status, 200);
  assert.ok(convsRes.json().conversations.length >= 5);

  const delDocRes = await invokeApp(app, {
    method: "DELETE",
    url: `/api/documents/${alcazarDoc.id}`,
    headers: { Cookie: cookieHeader },
  });
  assert.equal(delDocRes.status, 200);

  // 11. Test logout invalidates session
  const logoutRes = await invokeApp(app, {
    method: "POST",
    url: "/api/auth/logout",
    headers: { Cookie: cookieHeader },
  });
  assert.equal(logoutRes.status, 200);
  const afterLogoutMe = await invokeApp(app, {
    method: "GET",
    url: "/api/auth/me",
    headers: { Cookie: cookieHeader },
  });
  assert.equal(afterLogoutMe.status, 401);
});
