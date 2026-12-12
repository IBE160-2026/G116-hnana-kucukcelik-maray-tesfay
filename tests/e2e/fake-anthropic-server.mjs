// A small fake Anthropic Messages API for the E2E test (Story 3.4,
// Decision 7). Permanent test tool: plain Node ESM, no dependencies.
//
//   node tests/e2e/fake-anthropic-server.mjs          (port FAKE_ANTHROPIC_PORT, default 4011)
//
// POST …/v1/messages with `stream: true` is answered in the Messages SSE
// format (content-type text/event-stream): message_start,
// content_block_start, ping, content_block_delta (text_delta chunks),
// content_block_stop, message_delta (stop_reason end_turn, usage),
// message_stop. The answer is picked by the top-level key of
// body.output_config.format.schema.properties: sections (summaries),
// concepts (key_concepts), cards (flashcards), questions (quiz), with the
// fixed answers of tests/e2e/fixture.ts — the single source, imported
// directly (Node 24 strips the .ts file's types itself, so no loader or
// generated copy is needed). Any other request (also the short-answer
// feedback call) gets an HTTP 400 error, so an unexpected call fails
// visibly instead of getting some answer.
//
// Story 6.1 + 6.2 (spec 6): the Document Q&A call (output schema with the
// keys found, answer and source_pages) is answered by qaAnswerFor and counted
// as "qa": a question naming "VM" is not in the Document (found false, no
// pages); any other question is answered with page 1's own text (so the
// grounding check verifies it, source page 1); a follow-up (the request has
// an <earlier_question>) starts with "Enklere sagt: ".
//
// GET /health → 200 "ok"; GET /__stats → JSON counts per kind plus "qa",
// "other" and "keyMismatch".
// Never logs a request header or body (the app sends a dummy key anyway).
//
// Review patch (2026-11-24): a POST whose x-api-key header is not the dummy
// key of tests/e2e/guards.ts is answered with 401 (the SDK does not retry
// it) and counted as keyMismatch, not as a call; the E2E test requires
// keyMismatch 0, so the app server's dummy key is proven at run time (V2).
// answerFor and apiKeyMatches are exported for tests/unit/e2e-fixture.test.ts,
// and the server only listens when this file is run, not when imported (V12).

import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { FIXED_ANSWERS, GENERATION_KINDS } from "./fixture.ts";
import { E2E_DUMMY_ANTHROPIC_KEY } from "./guards.ts";

const PORT = Number(process.env.FAKE_ANTHROPIC_PORT ?? 4011);
const HOST = "127.0.0.1";
/** Characters per text_delta chunk. */
const CHUNK = 200;

const stats = Object.fromEntries([...GENERATION_KINDS, "qa", "other", "keyMismatch"].map((kind) => [kind, 0]));
let messageCounter = 0;

function sendJson(res, status, value) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}

function sendError(res, message) {
  stats.other += 1;
  sendJson(res, 400, {
    type: "error",
    error: { type: "invalid_request_error", message: `fake-anthropic-server: ${message}` },
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** True when the request carries the dummy key (the header value is never logged). */
export function apiKeyMatches(headers) {
  return headers?.["x-api-key"] === E2E_DUMMY_ANTHROPIC_KEY;
}

/** The fixed answer for the request, or null when it is not one of the four. */
export function answerFor(body) {
  const properties = body?.output_config?.format?.schema?.properties;
  if (!properties || typeof properties !== "object") return null;
  const keys = Object.keys(properties);
  if (keys.length !== 1) return null;
  return Object.hasOwn(FIXED_ANSWERS, keys[0]) ? FIXED_ANSWERS[keys[0]] : null;
}

/** The text of the request's user message (a string or text content blocks). */
function userText(body) {
  const content = body?.messages?.[0]?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((block) => (typeof block?.text === "string" ? block.text : "")).join("\n\n");
  }
  return "";
}

/** The fixed Q&A answer for a Q&A request, or null when it is not one. */
export function qaAnswerFor(body) {
  const properties = body?.output_config?.format?.schema?.properties;
  if (!properties || typeof properties !== "object") return null;
  const keys = Object.keys(properties).sort().join(",");
  if (keys !== "answer,found,source_pages") return null;
  const text = userText(body);
  const question = /<student_question>\n([\s\S]*?)\n<\/student_question>/.exec(text)?.[1] ?? "";
  if (/\bVM\b/.test(question)) {
    return { kind: "qa", answer: { found: false, answer: "Dokumentet sier ikke noe om dette.", source_pages: [] } };
  }
  const page1 = /<page n="1">\n([\s\S]*?)\n<\/page>/.exec(text)?.[1] ?? "";
  const followUp = text.includes("<earlier_question>");
  return {
    kind: "qa",
    answer: { found: true, answer: followUp ? `Enklere sagt: ${page1}` : page1, source_pages: [1] },
  };
}

function event(res, name, data) {
  res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
}

function streamAnswer(res, model, text) {
  messageCounter += 1;
  const inputTokens = 1000;
  const outputTokens = Math.max(1, Math.ceil(text.length / 4));
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  event(res, "message_start", {
    type: "message_start",
    message: {
      id: `msg_fake_${messageCounter}`,
      type: "message",
      role: "assistant",
      model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: inputTokens, output_tokens: 1 },
    },
  });
  event(res, "content_block_start", {
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  event(res, "ping", { type: "ping" });
  for (let at = 0; at < text.length; at += CHUNK) {
    event(res, "content_block_delta", {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: text.slice(at, at + CHUNK) },
    });
  }
  event(res, "content_block_stop", { type: "content_block_stop", index: 0 });
  event(res, "message_delta", {
    type: "message_delta",
    delta: { stop_reason: "end_turn", stop_sequence: null },
    usage: { input_tokens: inputTokens, output_tokens: outputTokens },
  });
  event(res, "message_stop", { type: "message_stop" });
  res.end();
}

const server = createServer(async (req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  try {
    if (req.method === "GET" && path === "/health") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
      return;
    }
    if (req.method === "GET" && path === "/__stats") {
      sendJson(res, 200, stats);
      return;
    }
    if (req.method !== "POST" || !path.endsWith("/v1/messages")) {
      await readBody(req);
      sendError(res, `unexpected ${req.method} ${path}`);
      return;
    }
    const raw = await readBody(req);
    if (!apiKeyMatches(req.headers)) {
      stats.keyMismatch += 1;
      sendJson(res, 401, {
        type: "error",
        error: { type: "authentication_error", message: "fake-anthropic-server: not the E2E dummy key" },
      });
      return;
    }
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      sendError(res, "body is not JSON");
      return;
    }
    if (body?.stream !== true) {
      sendError(res, "only streaming requests are answered");
      return;
    }
    const fixed = answerFor(body) ?? qaAnswerFor(body);
    if (!fixed) {
      sendError(res, "not one of the four generation calls or a Q&A call");
      return;
    }
    stats[fixed.kind] += 1;
    streamAnswer(res, typeof body.model === "string" ? body.model : "fake-model", JSON.stringify(fixed.answer));
  } catch {
    if (!res.headersSent) sendError(res, "internal error");
    else res.end();
  }
});

// Only when run (`node tests/e2e/fake-anthropic-server.mjs`), not imported.
const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  server.listen(PORT, HOST, () => {
    console.log(`fake-anthropic-server listening on http://${HOST}:${PORT}`);
  });

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}
