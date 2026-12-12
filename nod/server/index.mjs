import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import "./env.mjs";
import { basePath, nodRoot } from "./paths.mjs";
import { openaiConfigured } from "./openai.mjs";
import { getBriefing } from "./briefing.mjs";
import { smsConfigured, sendSms, welcomeText } from "./sms.mjs";
import { createCheckout, retrieveSession, stripeConfigured, verifyStripeSignature } from "./stripe.mjs";
import {
  activateTrial,
  attachSession,
  cancelTrial,
  displayPhone,
  findTrial,
  markSmsSent,
  normalizePhone,
  saveSignup,
} from "./store.mjs";

const root = nodRoot;
const port = Number(process.env.PORT || 8734);

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".mp4": "video/mp4",
  ".ico": "image/x-icon",
};

function stripBase(pathname) {
  if (pathname === basePath) return "/";
  if (pathname.startsWith(basePath + "/")) return pathname.slice(basePath.length) || "/";
  return null;
}

export async function handleRequest(request, response) {
  try {
    const url = new URL(request.url || "/", `http://${request.headers.host}`);
    const localPath = stripBase(url.pathname);
    if (localPath === null) {
      send(response, 404, { error: "Not found" });
      return;
    }
    if (localPath.startsWith("/api/")) {
      const raw = await readRaw(request);
      const apiUrl = new URL(localPath + url.search, url.origin);
      await route(request, response, apiUrl, raw);
      return;
    }
    await serveStatic(response, localPath, request.headers.range);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Server error";
    send(response, 500, { error: message });
  }
}

async function route(request, response, url, raw) {
  if (request.method === "GET" && url.pathname === "/api/health") {
    send(response, 200, {
      ok: true,
      openai: openaiConfigured(),
      sms: smsConfigured(),
      stripe: stripeConfigured(),
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/briefing") {
    send(response, 200, await getBriefing());
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/trial") {
    const phone = normalizePhone(url.searchParams.get("phone"));
    if (!phone) {
      send(response, 400, { error: "Enter a full phone number." });
      return;
    }
    send(response, 200, { trial: publicTrial(findTrial(phone)) });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/checkout") {
    const body = parseJson(raw);
    const signup = readSignup(body);
    if (signup.error) {
      send(response, 400, { error: signup.error });
      return;
    }
    if (!stripeConfigured()) {
      send(response, 503, {
        error: "Stripe is not connected yet. Add STRIPE_SECRET_KEY to the server.",
      });
      return;
    }
    saveSignup(signup);
    const session = await createCheckout({
      ...signup,
      origin: originOf(request),
    });
    attachSession(signup.phone, session.id);
    send(response, 200, { url: session.url });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/checkout/confirm") {
    const body = parseJson(raw);
    const sessionId = String(body.sessionId || "");
    if (!stripeConfigured()) {
      send(response, 503, { error: "Stripe is not connected yet." });
      return;
    }
    const session = await retrieveSession(sessionId);
    if (!session || session.status !== "complete") {
      send(response, 400, { error: "The checkout is not complete." });
      return;
    }
    const phone = normalizePhone(session.metadata?.phone || session.client_reference_id);
    const result = await finishTrial(phone);
    send(response, 200, result);
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/stripe/webhook") {
    if (!verifyStripeSignature(raw, request.headers["stripe-signature"])) {
      send(response, 400, { error: "Invalid signature" });
      return;
    }
    const event = parseJson(raw);
    if (event.type === "checkout.session.completed") {
      const phone = normalizePhone(
        event.data?.object?.metadata?.phone || event.data?.object?.client_reference_id,
      );
      await finishTrial(phone);
    }
    send(response, 200, { received: true });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/trial/cancel") {
    const body = parseJson(raw);
    const phone = normalizePhone(body.phone);
    if (!phone) {
      send(response, 400, { error: "Enter a full phone number." });
      return;
    }
    send(response, 200, { trial: publicTrial(cancelTrial(phone)) });
    return;
  }

  send(response, 404, { error: "Not found" });
}

const LANGUAGES = new Set(["en", "sv", "es", "fr", "de", "no", "da", "pt"]);

function readSignup(body) {
  if (!body.consent) return { error: "Agree to the texts to start the trial." };
  const phone = normalizePhone(body.phone);
  if (!phone) return { error: "Enter a full phone number." };
  const name = String(body.name || "").trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 40) return { error: "Enter your name." };
  const language = String(body.language || "");
  if (!LANGUAGES.has(language)) return { error: "Choose a language." };
  const interests = Array.isArray(body.interests)
    ? body.interests.map((item) => String(item).trim()).filter(Boolean).slice(0, 12)
    : [];
  if (!interests.length) return { error: "Choose at least one interest." };
  return { phone, name, language, interests, consent: true };
}

async function finishTrial(phone) {
  if (!phone) return { trial: null, sms: { sent: false, reason: "missing_phone" } };
  const { row, shouldText } = activateTrial(phone) || {};
  if (!row) return { trial: null, sms: { sent: false, reason: "unknown_number" } };
  let sms = { sent: false, reason: row.smsSent ? "already_sent" : "sms_not_configured" };
  if (shouldText) {
    try {
      sms = await sendSms({
        to: row.phone,
        body: welcomeText({ name: row.name, language: row.language }),
      });
      if (sms.sent) markSmsSent(row.phone);
    } catch (error) {
      sms = { sent: false, reason: error instanceof Error ? error.message : "sms_failed" };
    }
  }
  return { trial: publicTrial(findTrial(phone)), sms };
}

function originOf(request) {
  const proto = request.headers["x-forwarded-proto"] || "http";
  return `${proto}://${request.headers.host}`;
}

function parseJson(raw) {
  if (!raw) return {};
  return JSON.parse(raw);
}

function publicTrial(trial) {
  if (!trial) return null;
  return {
    phone: displayPhone(trial.phone),
    status: trial.status,
    startedAt: trial.startedAt,
    trialEnds: trial.trialEnds,
  };
}

function blocked(pathname) {
  return (
    pathname.startsWith("/server") ||
    pathname.startsWith("/data") ||
    pathname === "/.env" ||
    pathname.startsWith("/.env") ||
    pathname.includes("..")
  );
}

async function serveStatic(response, pathname, range) {
  const requested = pathname === "/" ? "/index.html" : pathname;
  if (blocked(requested)) {
    send(response, 404, { error: "Not found" });
    return;
  }
  const file = normalize(join(root, requested));
  if (!file.startsWith(root)) {
    send(response, 404, { error: "Not found" });
    return;
  }
  try {
    const body = await readFile(file);
    const type = types[extname(file)] || "application/octet-stream";
    if (type === "video/mp4") {
      const headers = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "no-cache" };
      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        let start = m && m[1] ? Number(m[1]) : 0;
        let end = m && m[2] ? Math.min(Number(m[2]), body.length - 1) : body.length - 1;
        if (m && !m[1] && m[2]) {
          start = Math.max(0, body.length - Number(m[2]));
          end = body.length - 1;
        }
        if (!m || (!m[1] && !m[2]) || start > end || start >= body.length) {
          response.writeHead(416, { ...headers, "Content-Range": `bytes */${body.length}` });
          response.end();
          return;
        }
        response.writeHead(206, {
          ...headers,
          "Content-Range": `bytes ${start}-${end}/${body.length}`,
          "Content-Length": end - start + 1,
        });
        response.end(body.subarray(start, end + 1));
        return;
      }
      response.writeHead(200, { ...headers, "Content-Length": body.length });
      response.end(body);
      return;
    }
    response.writeHead(200, {
      "Content-Type": type,
      "Cache-Control": "no-cache",
    });
    response.end(body);
  } catch {
    send(response, 404, { error: "Not found" });
  }
}

function readRaw(request) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > 100_000) {
        reject(new Error("Request is too large"));
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function send(response, status, payload) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

const isMain =
  process.argv[1] &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isMain) {
  const server = createServer((request, response) => {
    handleRequest(request, response);
  });
  server.listen(port, () => {
    console.log(`nod. http://127.0.0.1:${port}${basePath}/`);
  });
}
