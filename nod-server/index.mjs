// nod. — news briefings by SMS. Mounted by server.js at /nod.
// Bundled from separate modules; no npm dependencies.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// ===== config =====
// Shared configuration. Every secret comes from environment variables.

function env(key, fallback = "") {
  const value = process.env[key];
  return value === undefined || value === null ? fallback : String(value).trim();
}

const BASE = "/nod";

function origin() {
  return env("PUBLIC_ORIGIN", "https://inatico.com").replace(/\/+$/, "");
}

// Countries where Twilio allows the alphanumeric sender "nod" without
// pre-registration (Twilio support article 223133767, checked Dec 2026).
// US and CA need a registered toll-free or 10DLC number first: enable them
// with ALLOWED_COUNTRIES once TWILIO_MESSAGING_SERVICE_SID has such a number.
const COUNTRIES = [
  { code: "SE", name: "Sweden", dial: "46", tz: "Europe/Stockholm", lang: "sv" },
  { code: "NO", name: "Norway", dial: "47", tz: "Europe/Oslo", lang: "no" },
  { code: "DK", name: "Denmark", dial: "45", tz: "Europe/Copenhagen", lang: "da" },
  { code: "FI", name: "Finland", dial: "358", tz: "Europe/Helsinki", lang: "en" },
  { code: "IS", name: "Iceland", dial: "354", tz: "Atlantic/Reykjavik", lang: "en" },
  { code: "GB", name: "United Kingdom", dial: "44", tz: "Europe/London", lang: "en" },
  { code: "DE", name: "Germany", dial: "49", tz: "Europe/Berlin", lang: "de" },
  { code: "CH", name: "Switzerland", dial: "41", tz: "Europe/Zurich", lang: "de" },
  { code: "NL", name: "Netherlands", dial: "31", tz: "Europe/Amsterdam", lang: "en" },
  { code: "LU", name: "Luxembourg", dial: "352", tz: "Europe/Luxembourg", lang: "fr" },
  { code: "IT", name: "Italy", dial: "39", tz: "Europe/Rome", lang: "en", keepZero: true },
  { code: "PT", name: "Portugal", dial: "351", tz: "Europe/Lisbon", lang: "pt" },
  { code: "GR", name: "Greece", dial: "30", tz: "Europe/Athens", lang: "en" },
  { code: "PL", name: "Poland", dial: "48", tz: "Europe/Warsaw", lang: "en" },
  { code: "EE", name: "Estonia", dial: "372", tz: "Europe/Tallinn", lang: "en" },
  { code: "LV", name: "Latvia", dial: "371", tz: "Europe/Riga", lang: "en" },
  { code: "LT", name: "Lithuania", dial: "370", tz: "Europe/Vilnius", lang: "en" },
  { code: "US", name: "United States", dial: "1", tz: "America/New_York", lang: "en", later: true },
  { code: "CA", name: "Canada", dial: "1", tz: "America/Toronto", lang: "en", later: true },
];

function allowedCountries() {
  const list = env("ALLOWED_COUNTRIES");
  if (!list) return COUNTRIES.filter((c) => !c.later);
  const wanted = new Set(list.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean));
  return COUNTRIES.filter((c) => wanted.has(c.code));
}

const LANGUAGES = {
  en: "English",
  sv: "Swedish",
  es: "Spanish",
  fr: "French",
  de: "German",
  no: "Norwegian",
  da: "Danish",
  pt: "Portuguese",
};

const INTERESTS = [
  "World", "US politics", "Swedish politics", "Europe", "Business", "Markets",
  "Personal finance", "Bitcoin", "Crypto", "Startups", "Tech", "AI", "Science",
  "Space", "Climate", "Energy", "Health", "Sports", "Football", "Hockey", "Tennis",
  "Basketball", "Formula 1", "Culture", "Film", "Music", "Books", "Food", "Travel",
  "Fashion", "Gaming", "Crime", "Defense", "Weather", "Real estate", "Education",
  "Opinion", "Africa", "Asia", "Middle East", "Latin America",
];

const MAX_INTERESTS = 12;
const TRIAL_DAYS = 30;
const PRICE_CENTS = 900;
const CONSENT_VERSION = "2026-12-11";
const CONSENT_TEXT =
  "I agree to receive two texts a day from nod. Message and data rates may apply. Cancel anytime from the link in any text.";

function sendHours() {
  return {
    morning: Number(env("MORNING_HOUR", "7")),
    evening: Number(env("EVENING_HOUR", "18")),
  };
}

function maxSegments() {
  const n = Number(env("MAX_SEGMENTS", "1"));
  return Number.isFinite(n) && n >= 1 && n <= 3 ? Math.floor(n) : 1;
}

// ===== util =====
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function secret() {
  const value = env("APP_SECRET");
  if (value.length < 24) throw new HttpError(503, "The service is not configured yet.");
  return value;
}

const b64 = (buf) => Buffer.from(buf).toString("base64url");

function sign(payload) {
  const body = b64(JSON.stringify(payload));
  const mac = createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

function unsign(token) {
  const [body, mac] = String(token || "").split(".");
  if (!body || !mac) return null;
  const expected = createHmac("sha256", secret()).update(body).digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
function randomCode(length = 10) {
  const bytes = randomBytes(length);
  let out = "";
  for (const byte of bytes) out += ALPHABET[byte % ALPHABET.length];
  return out;
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && timingSafeEqual(x, y);
}

// Phone numbers: the country is chosen in the form, the number may be typed
// nationally (with or without the trunk 0) or internationally.
function normalizePhone(countryCode, input) {
  const raw = String(input || "").trim();
  const allowed = allowedCountries();
  let digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("00")) digits = `+${digits.slice(2)}`;
  if (digits.startsWith("+")) {
    const e164 = `+${digits.slice(1).replace(/\D/g, "")}`;
    const country = countryOf(e164);
    if (!country || !allowed.some((c) => c.code === country.code)) return null;
    return validLength(e164) ? { phone: e164, country } : null;
  }
  const country = allowed.find((c) => c.code === String(countryCode || "").toUpperCase());
  if (!country) return null;
  let national = digits.replace(/\D/g, "");
  if (national.startsWith(country.dial) && national.length > 9) national = national.slice(country.dial.length);
  if (!country.keepZero) national = national.replace(/^0+/, "");
  const e164 = `+${country.dial}${national}`;
  return validLength(e164) ? { phone: e164, country } : null;
}

function validLength(e164) {
  const n = e164.length - 1;
  return n >= 8 && n <= 15;
}

function countryOf(e164) {
  const digits = String(e164 || "").replace(/\D/g, "");
  let best = null;
  for (const c of COUNTRIES) {
    if (digits.startsWith(c.dial) && (!best || c.dial.length > best.dial.length)) best = c;
  }
  return best;
}

function maskPhone(e164) {
  const s = String(e164 || "");
  if (s.length < 7) return s;
  return `${s.slice(0, 4)} ••• ${s.slice(-3)}`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function localParts(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next++;
      try {
        results[index] = { ok: true, value: await worker(items[index], index) };
      } catch (error) {
        results[index] = { ok: false, error };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

function log(event, data = {}) {
  // Never log full phone numbers, names or keys.
  const clean = { ...data };
  if (clean.phone) clean.phone = maskPhone(clean.phone);
  console.log(JSON.stringify({ event, ...clean }));
}

// ===== gsm =====
// Keep every text inside the GSM-7 alphabet so one SMS stays one billed
// segment (160 chars). Non-GSM letters are transliterated, not dropped.

const BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const EXTENDED = "^{}\\[~]|€";
const BASIC_SET = new Set(BASIC);
const EXT_SET = new Set(EXTENDED);

const MAP = {
  "‘": "'", "’": "'", "‚": "'", "“": '"', "”": '"', "„": '"', "«": '"', "»": '"',
  "–": "-", "—": "-", "−": "-", "…": "...", "•": "-", "·": "-", "\u00a0": " ",
  "\u2009": " ", "\u202f": " ", "\t": " ",
  á: "a", â: "a", ã: "a", ā: "a", ą: "a", ă: "a",
  Á: "A", Â: "A", Ã: "A", À: "A", Ā: "A", Ą: "A",
  ç: "c", ć: "c", č: "c", Ć: "C", Č: "C",
  ê: "e", ë: "e", ē: "e", ę: "e", ě: "e", È: "E", Ê: "E", Ë: "E", Ę: "E", Ě: "E",
  í: "i", î: "i", ï: "i", ī: "i", Í: "I", Î: "I", Ï: "I", Ì: "I",
  ó: "o", ô: "o", õ: "o", ō: "o", ő: "o", Ó: "O", Ô: "O", Õ: "O", Ò: "O", Ő: "O",
  ú: "u", û: "u", ū: "u", ű: "u", ů: "u", Ú: "U", Û: "U", Ù: "U", Ű: "U",
  ý: "y", ÿ: "y", Ý: "Y", ł: "l", Ł: "L", ń: "n", ň: "n", Ń: "N",
  ś: "s", š: "s", ş: "s", Ś: "S", Š: "S", ź: "z", ż: "z", ž: "z", Ź: "Z", Ż: "Z", Ž: "Z",
  ř: "r", Ř: "R", ď: "d", Ď: "D", ť: "t", Ť: "T", ð: "d", Ð: "D", þ: "th", Þ: "Th",
};

function toGsm(text) {
  let out = "";
  for (const ch of String(text || "").normalize("NFC")) {
    if (BASIC_SET.has(ch) || EXT_SET.has(ch)) out += ch;
    else if (MAP[ch] !== undefined) out += MAP[ch];
    else {
      const plain = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      out += [...plain].every((c) => BASIC_SET.has(c)) ? plain : "";
    }
  }
  return out.replace(/[ ]{2,}/g, " ").trim();
}

function gsmLength(text) {
  let n = 0;
  for (const ch of text) n += EXT_SET.has(ch) ? 2 : 1;
  return n;
}

function segments(text) {
  const n = gsmLength(text);
  return n <= 160 ? 1 : Math.ceil(n / 153);
}

// Clip to a GSM length budget, preferring a sentence end, then a word end.
function clip(text, budget) {
  const clean = toGsm(text).replace(/\s+/g, " ").trim();
  if (gsmLength(clean) <= budget) return clean;
  let cut = "";
  for (const ch of clean) {
    if (gsmLength(cut + ch) > budget) break;
    cut += ch;
  }
  const sentence = cut.lastIndexOf(". ");
  if (sentence > budget * 0.55) return cut.slice(0, sentence + 1);
  const word = cut.lastIndexOf(" ");
  let base = (word > budget * 0.5 ? cut.slice(0, word) : cut).replace(/[,;:\s]+$/, "");
  while (base && gsmLength(`${base}...`) > budget) base = base.slice(0, -1);
  return `${base.trimEnd()}...`;
}

// ===== stripe =====
// Stripe is the system of record: customers carry the subscriber profile in
// metadata, subscriptions carry billing state. No separate database needed.
function stripeConfigured() {
  return env("STRIPE_SECRET_KEY").length > 0;
}

function encode(params, prefix = "", out = new URLSearchParams()) {
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((item, i) => {
        if (item !== null && typeof item === "object") encode(item, `${name}[${i}]`, out);
        else out.append(`${name}[${i}]`, String(item));
      });
    } else if (typeof value === "object") encode(value, name, out);
    else out.append(name, String(value));
  }
  return out;
}

async function stripe(path, { method = "GET", params, idempotencyKey } = {}) {
  if (!stripeConfigured()) throw new HttpError(503, "Payments are not connected yet.");
  let url = `https://api.stripe.com${path}`;
  const headers = { Authorization: `Bearer ${env("STRIPE_SECRET_KEY")}`, "Stripe-Version": "2024-06-20" };
  let body;
  if (params && method === "GET") {
    url += `${url.includes("?") ? "&" : "?"}${encode(params)}`;
  } else if (params) {
    body = encode(params);
    headers["Content-Type"] = "application/x-www-form-urlencoded";
  }
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const response = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(20000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message || `Stripe ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

const quote = (value) => String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");

async function searchOne(query) {
  const result = await stripe("/v1/customers/search", { params: { query, limit: 10 } });
  return (result.data || []).find((c) => !c.deleted && c.metadata?.app === "nod") || null;
}

function findCustomerByPhone(phone) {
  return searchOne(`metadata['app']:'nod' AND metadata['phone']:'${quote(phone)}'`);
}

function findCustomerByCode(code) {
  if (!/^[A-Za-z0-9]{8,16}$/.test(String(code || ""))) return Promise.resolve(null);
  return searchOne(`metadata['app']:'nod' AND metadata['code']:'${quote(code)}'`);
}

function getCustomer(id) {
  return stripe(`/v1/customers/${encodeURIComponent(id)}`);
}

function createCustomer({ phone, name, metadata }) {
  return stripe("/v1/customers", { method: "POST", params: { phone, name, metadata: { app: "nod", ...metadata } } });
}

function updateCustomer(id, { name, metadata }) {
  return stripe(`/v1/customers/${encodeURIComponent(id)}`, { method: "POST", params: { name, metadata } });
}

async function customerSubscriptions(customerId) {
  const result = await stripe("/v1/subscriptions", {
    params: { customer: customerId, status: "all", limit: 20 },
  });
  return (result.data || []).filter((s) => s.metadata?.app === "nod");
}

function liveSubscription(subscriptions) {
  return subscriptions.find((s) => ["trialing", "active", "past_due", "incomplete"].includes(s.status)) || null;
}

async function createCheckout({ customerId, trial, origin, language }) {
  const params = {
    mode: "subscription",
    customer: customerId,
    client_reference_id: customerId,
    success_url: `${origin}/nod/?checkout=success&session_id={CHECKOUT_SESSION_ID}#trial`,
    cancel_url: `${origin}/nod/#trial`,
    locale: ["sv", "es", "fr", "de", "da", "pt", "en"].includes(language) ? language : language === "no" ? "nb" : "auto",
    metadata: { app: "nod" },
    subscription_data: {
      metadata: { app: "nod" },
      ...(trial
        ? { trial_period_days: TRIAL_DAYS, trial_settings: { end_behavior: { missing_payment_method: "cancel" } } }
        : {}),
    },
    payment_method_collection: "always",
    line_items: [{ quantity: 1 }],
  };
  if (env("STRIPE_PRICE_ID")) params.line_items[0].price = env("STRIPE_PRICE_ID");
  else {
    params.line_items[0].price_data = {
      currency: "usd",
      unit_amount: PRICE_CENTS,
      recurring: { interval: "month" },
      product_data: { name: "nod. news briefing" },
    };
  }
  const session = await stripe("/v1/checkout/sessions", { method: "POST", params });
  return { id: session.id, url: session.url };
}

function retrieveSession(id) {
  if (!/^cs_[A-Za-z0-9_]+$/.test(String(id || ""))) return Promise.resolve(null);
  return stripe(`/v1/checkout/sessions/${encodeURIComponent(id)}`);
}

// Webhooks are verified by fetching the event back from Stripe with the
// secret key, so a forged POST can never change state.
function retrieveEvent(id) {
  if (!/^evt_[A-Za-z0-9_]+$/.test(String(id || ""))) return Promise.resolve(null);
  return stripe(`/v1/events/${encodeURIComponent(id)}`).catch((error) => {
    if (error.status === 404) return null;
    throw error;
  });
}

async function cancelAll(customerId) {
  const subs = await customerSubscriptions(customerId);
  let canceled = 0;
  for (const sub of subs) {
    if (["canceled", "incomplete_expired"].includes(sub.status)) continue;
    await stripe(`/v1/subscriptions/${encodeURIComponent(sub.id)}`, { method: "DELETE" });
    canceled++;
  }
  return canceled;
}

// Every subscriber who should receive texts right now.
async function eligibleSubscribers() {
  const out = new Map();
  let startingAfter;
  for (let page = 0; page < 200; page++) {
    const result = await stripe("/v1/subscriptions", {
      params: { status: "all", limit: 100, "expand[]": "data.customer", starting_after: startingAfter },
    });
    for (const sub of result.data || []) {
      if (sub.metadata?.app !== "nod") continue;
      if (!["trialing", "active"].includes(sub.status)) continue;
      const customer = sub.customer;
      if (!customer || typeof customer !== "object" || customer.deleted) continue;
      if (customer.metadata?.app !== "nod" || customer.metadata?.opted_out === "true") continue;
      if (!customer.metadata?.phone) continue;
      out.set(customer.id, { customer, subscription: sub });
    }
    if (!result.has_more || !result.data?.length) break;
    startingAfter = result.data[result.data.length - 1].id;
  }
  return [...out.values()];
}

async function portalUrl(customerId, returnUrl) {
  const session = await stripe("/v1/billing_portal/sessions", {
    method: "POST",
    params: { customer: customerId, return_url: returnUrl },
  });
  return session.url;
}

const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "customer.subscription.trial_will_end",
  "customer.subscription.deleted",
  "customer.subscription.updated",
  "invoice.payment_failed",
];

async function ensureWebhook(url) {
  const list = await stripe("/v1/webhook_endpoints", { params: { limit: 100 } });
  const existing = (list.data || []).find((w) => w.url === url);
  if (existing) {
    if (existing.status !== "enabled" || WEBHOOK_EVENTS.some((e) => !existing.enabled_events.includes(e) && !existing.enabled_events.includes("*"))) {
      await stripe(`/v1/webhook_endpoints/${existing.id}`, {
        method: "POST",
        params: { disabled: false, enabled_events: WEBHOOK_EVENTS },
      });
    }
    return { id: existing.id, created: false };
  }
  const created = await stripe("/v1/webhook_endpoints", {
    method: "POST",
    params: { url, enabled_events: WEBHOOK_EVENTS, description: "nod. subscriptions" },
  });
  return { id: created.id, created: true };
}

// ===== twilio =====
function smsConfigured() {
  return Boolean(env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && (env("TWILIO_FROM") || env("TWILIO_MESSAGING_SERVICE_SID")));
}

async function twilio(url, { method = "GET", params } = {}) {
  if (!env("TWILIO_ACCOUNT_SID") || !env("TWILIO_AUTH_TOKEN")) throw new HttpError(503, "Texting is not connected yet.");
  const auth = Buffer.from(`${env("TWILIO_ACCOUNT_SID")}:${env("TWILIO_AUTH_TOKEN")}`).toString("base64");
  const headers = { Authorization: `Basic ${auth}` };
  let body;
  if (params) {
    body = new URLSearchParams(params);
    headers["Content-Type"] = "application/x-www-form-urlencoded";
  }
  const response = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(15000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`Twilio ${response.status}: ${payload.message || "request failed"}`);
    error.status = response.status;
    error.code = payload.code;
    throw error;
  }
  return payload;
}

async function sendSms({ to, body }) {
  const params = { To: to, Body: body };
  if (env("TWILIO_MESSAGING_SERVICE_SID")) params.MessagingServiceSid = env("TWILIO_MESSAGING_SERVICE_SID");
  else params.From = env("TWILIO_FROM");
  const sid = env("TWILIO_ACCOUNT_SID");
  const message = await twilio(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    params,
  });
  return { sid: message.sid, segments: Number(message.num_segments || 1) };
}

// Phone ownership is proven with Twilio Verify (it handles code limits,
// attempts and registered senders per country). The service is found or
// created by name, so no extra setting is needed.
let verifyServiceSid = null;
async function verifyService() {
  if (env("TWILIO_VERIFY_SERVICE_SID")) return env("TWILIO_VERIFY_SERVICE_SID");
  if (verifyServiceSid) return verifyServiceSid;
  const list = await twilio("https://verify.twilio.com/v2/Services?PageSize=50");
  const found = (list.services || []).find((s) => s.friendly_name === "nod");
  if (found) return (verifyServiceSid = found.sid);
  const created = await twilio("https://verify.twilio.com/v2/Services", {
    method: "POST",
    params: { FriendlyName: "nod", CodeLength: "6" },
  });
  return (verifyServiceSid = created.sid);
}

const VERIFY_LOCALE = { en: "en", sv: "sv", es: "es", fr: "fr", de: "de", no: "nb", da: "da", pt: "pt" };

async function startVerification(phone, language) {
  const service = await verifyService();
  await twilio(`https://verify.twilio.com/v2/Services/${service}/Verifications`, {
    method: "POST",
    params: { To: phone, Channel: "sms", Locale: VERIFY_LOCALE[language] || "en" },
  });
}

async function checkVerification(phone, code) {
  const service = await verifyService();
  try {
    const result = await twilio(`https://verify.twilio.com/v2/Services/${service}/VerificationCheck`, {
      method: "POST",
      params: { To: phone, Code: code },
    });
    return result.status === "approved";
  } catch (error) {
    if (error.status === 404) return false; // expired or already used
    throw error;
  }
}

// https://www.twilio.com/docs/usage/webhooks/webhooks-security
function validTwilioSignature(url, params, signature) {
  const token = env("TWILIO_AUTH_TOKEN");
  if (!token || !signature) return false;
  const data = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + params[key], url);
  const expected = createHmac("sha1", token).update(data, "utf8").digest("base64");
  return safeEqual(expected, signature);
}

// ===== news =====
// News pipeline: one grounded web search per interest and edition (shared by
// every subscriber), then one short, cheap composition per subscriber in the
// subscriber's language, using only the found items.
function openaiConfigured() {
  return env("OPENAI_API_KEY").length > 0;
}

async function openai(path, body, timeout = 60000) {
  const response = await fetch(`https://api.openai.com/v1${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env("OPENAI_API_KEY")}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`OpenAI ${response.status}: ${payload.error?.message?.slice(0, 160) || "failed"}`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

function outputText(payload) {
  if (typeof payload.output_text === "string") return payload.output_text;
  const parts = [];
  for (const item of payload.output || []) {
    if (item.type !== "message") continue;
    for (const c of item.content || []) if (c.type === "output_text") parts.push(c.text);
  }
  return parts.join("");
}

function citedUrls(payload) {
  const urls = new Set();
  for (const item of payload.output || []) {
    if (item.type !== "message") continue;
    for (const c of item.content || []) {
      for (const a of c.annotations || []) if (a.type === "url_citation" && a.url) urls.add(cleanUrl(a.url));
    }
  }
  return urls;
}

function cleanUrl(url) {
  try {
    const u = new URL(url);
    for (const key of [...u.searchParams.keys()]) if (/^utm_/i.test(key)) u.searchParams.delete(key);
    return u.toString();
  } catch {
    return "";
  }
}

const ITEM_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          headline: { type: "string" },
          summary: { type: "string" },
          source: { type: "string" },
          url: { type: "string" },
        },
        required: ["headline", "summary", "source", "url"],
      },
    },
  },
  required: ["items"],
};

async function searchInterest(interest, edition, today) {
  const window =
    edition === "morning"
      ? "reported in the last 18 hours, overnight and this morning"
      : "reported or updated today since the morning";
  const request = (tool) => ({
    model: env("OPENAI_SEARCH_MODEL", "gpt-4.1-mini"),
    tools: [{ type: tool }],
    input: [
      {
        role: "system",
        content:
          "You are a careful news researcher. Search the web and return the two most important, verified news developments for the topic. Use only what your search results state. No speculation, no invented numbers or quotes. Prefer original reporting from established outlets. Each url must be the article you used. Summary: one plain English sentence, max 30 words, in your own words.",
      },
      { role: "user", content: `Topic: ${interest}. Date: ${today}. Only news ${window}. If nothing new and reliable, return an empty list.` },
    ],
    text: { format: { type: "json_schema", name: "news_items", strict: true, schema: ITEM_SCHEMA } },
  });
  let payload;
  try {
    payload = await openai("/responses", request("web_search"), 90000);
  } catch (error) {
    if (error.status !== 400) throw error;
    payload = await openai("/responses", request("web_search_preview"), 90000);
  }
  const cited = citedUrls(payload);
  const parsed = JSON.parse(outputText(payload) || "{}");
  return (parsed.items || [])
    .map((item) => ({ ...item, url: cleanUrl(item.url) }))
    .filter((item) => /^https?:\/\//.test(item.url) && item.headline && item.summary)
    // Only keep links the search tool actually returned.
    .filter((item) => cited.size === 0 || cited.has(item.url) || [...cited].some((u) => sameArticle(u, item.url)))
    .slice(0, 2)
    .map((item) => ({ ...item, interest }));
}

function sameArticle(a, b) {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.hostname === y.hostname && x.pathname.replace(/\/$/, "") === y.pathname.replace(/\/$/, "");
  } catch {
    return false;
  }
}

// Fallback when search fails: public headlines with links back to source.
const FEEDS = ["https://feeds.bbci.co.uk/news/world/rss.xml", "https://feeds.npr.org/1001/rss.xml"];

async function rssItems() {
  const out = [];
  for (const feed of FEEDS) {
    try {
      const response = await fetch(feed, { headers: { "User-Agent": "nod-briefing/2.0" }, signal: AbortSignal.timeout(8000) });
      if (!response.ok) continue;
      const xml = await response.text();
      for (const chunk of xml.split(/<item[\s>]/).slice(1, 6)) {
        const title = chunk.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i)?.[1];
        const link = chunk.match(/<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/i)?.[1];
        if (title && link) out.push({ headline: decode(title).trim(), summary: decode(title).trim(), source: new URL(link.trim()).hostname, url: link.trim(), interest: "World" });
      }
    } catch {}
  }
  return out;
}

function decode(v) {
  return v.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");
}

async function gatherItems(interests, edition, today) {
  const byInterest = new Map();
  if (openaiConfigured()) {
    const results = await pool(interests, 6, (interest) => searchInterest(interest, edition, today));
    results.forEach((r, i) => {
      if (r.ok) byInterest.set(interests[i], r.value);
      else log("news_search_failed", { interest: interests[i], error: r.error?.message });
    });
  }
  const missing = interests.filter((i) => !byInterest.get(i)?.length);
  if (missing.length) {
    const fallback = await rssItems();
    for (const interest of missing) byInterest.set(interest, fallback.slice(0, 2).map((x) => ({ ...x, interest })));
  }
  return byInterest;
}

// Pick at most four items across the subscriber's interests, round robin.
function pickItems(interests, byInterest, max = 4) {
  const picked = [];
  const seen = new Set();
  for (let round = 0; round < 2 && picked.length < max; round++) {
    for (const interest of interests) {
      const item = byInterest.get(interest)?.[round];
      if (item && !seen.has(item.url) && picked.length < max) {
        seen.add(item.url);
        picked.push(item);
      }
    }
  }
  return picked;
}

const OPENERS = {
  en: { morning: "Morning.", evening: "Evening." },
  sv: { morning: "God morgon.", evening: "God kväll." },
  es: { morning: "Buenos días.", evening: "Buenas noches." },
  fr: { morning: "Bonjour.", evening: "Bonsoir." },
  de: { morning: "Guten Morgen.", evening: "Guten Abend." },
  no: { morning: "God morgen.", evening: "God kveld." },
  da: { morning: "Godmorgen.", evening: "Godaften." },
  pt: { morning: "Bom dia.", evening: "Boa noite." },
};

const LANGUAGE_NAMES = { en: "English", sv: "Swedish", es: "Spanish", fr: "French", de: "German", no: "Norwegian (Bokmål)", da: "Danish", pt: "Portuguese" };

async function composeBriefing({ language, edition, items, budget }) {
  const opener = (OPENERS[language] || OPENERS.en)[edition];
  if (!items.length) {
    const quiet = { en: "Quiet on your topics. Nothing new and reliable came in.", sv: "Lugnt i dina ämnen. Inget nytt och säkert har kommit in." };
    return clip(`${opener} ${quiet[language] || quiet.en}`, budget);
  }
  if (!openaiConfigured()) return clip(`${opener} ${items.map((i) => i.headline.replace(/\.$/, "")).join(". ")}.`, budget);
  const payload = await openai(
    "/chat/completions",
    {
      model: env("OPENAI_MODEL", "gpt-4o-mini"),
      temperature: 0.3,
      max_tokens: 400,
      messages: [
        {
          role: "system",
          content: `You write one SMS news briefing in ${LANGUAGE_NAMES[language] || "English"}. Use only the facts in the items. Never add events, names, numbers or quotes that are not in them. Start exactly with "${opener}". Then one short sentence per item, most important first, plain language, no emoji, no hashtags, no links, no sign-off. Hard limit: ${budget - 4} characters in total. Drop the least important items if needed to fit.`,
        },
        { role: "user", content: JSON.stringify(items.map(({ headline, summary, interest }) => ({ topic: interest, headline, summary }))) },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name: "sms", strict: true, schema: { type: "object", additionalProperties: false, properties: { text: { type: "string" } }, required: ["text"] } },
      },
    },
    30000,
  );
  const text = JSON.parse(payload.choices?.[0]?.message?.content || "{}").text || "";
  const clean = toGsm(text);
  return clip(clean.startsWith(toGsm(opener)) ? clean : `${opener} ${clean}`, budget);
}

// ===== messages =====
// Transactional texts. Each one names the price and carries the manage link.
function manageLink(code) {
  return `${origin().replace(/^https?:\/\//, "")}/nod/b/${code}`;
}

const WELCOME = {
  en: (n, l) => `nod. Hi${n}! Your 30-day free trial has started, then $9/month. Briefings arrive around 7:00 and 18:00. Manage or cancel: ${l}`,
  sv: (n, l) => `nod. Hej${n}! Din gratisperiod på 30 dagar har startat, sedan $9/mån. Briefer kommer runt 7:00 och 18:00. Hantera eller avsluta: ${l}`,
  es: (n, l) => `nod. Hola${n}! Tu prueba gratis de 30 dias ha empezado, luego $9/mes. Resumenes hacia las 7:00 y 18:00. Gestionar o cancelar: ${l}`,
  fr: (n, l) => `nod. Bonjour${n} ! Votre essai gratuit de 30 jours commence, puis 9 $/mois. Briefings vers 7h et 18h. Gerer ou annuler : ${l}`,
  de: (n, l) => `nod. Hallo${n}! Deine 30 Tage gratis laufen, danach $9/Monat. Briefings gegen 7:00 und 18:00. Verwalten oder kündigen: ${l}`,
  no: (n, l) => `nod. Hei${n}! Din gratisperiode på 30 dager har startet, deretter $9/mnd. Briefer kommer rundt 7:00 og 18:00. Administrer eller avslutt: ${l}`,
  da: (n, l) => `nod. Hej${n}! Din gratis periode på 30 dage er startet, derefter $9/md. Briefs kommer omkring 7:00 og 18:00. Administrer eller opsig: ${l}`,
  pt: (n, l) => `nod. Ola${n}! O seu teste gratis de 30 dias comecou, depois $9/mes. Resumos por volta das 7:00 e 18:00. Gerir ou cancelar: ${l}`,
};

const NO_TRIAL = {
  en: (n, l) => `nod. Hi${n}! Your plan is active at $9/month. Briefings arrive around 7:00 and 18:00. Manage or cancel: ${l}`,
  sv: (n, l) => `nod. Hej${n}! Din plan är aktiv för $9/mån. Briefer kommer runt 7:00 och 18:00. Hantera eller avsluta: ${l}`,
};

const REMINDER = {
  en: (d, l) => `nod. Your free trial ends ${d}. After that it's $9/month. To stop before then: ${l}`,
  sv: (d, l) => `nod. Din gratisperiod slutar ${d}. Därefter kostar det $9/mån. Avsluta innan dess: ${l}`,
  es: (d, l) => `nod. Tu prueba gratis termina el ${d}. Despues cuesta $9/mes. Para cancelar antes: ${l}`,
  fr: (d, l) => `nod. Votre essai gratuit se termine le ${d}. Ensuite 9 $/mois. Pour annuler avant : ${l}`,
  de: (d, l) => `nod. Deine Gratiszeit endet am ${d}. Danach $9/Monat. Vorher kündigen: ${l}`,
  no: (d, l) => `nod. Gratisperioden din slutter ${d}. Deretter $9/mnd. Avslutt før det: ${l}`,
  da: (d, l) => `nod. Din gratis periode slutter ${d}. Derefter $9/md. Opsig inden da: ${l}`,
  pt: (d, l) => `nod. O seu teste gratis termina a ${d}. Depois custa $9/mes. Para cancelar antes: ${l}`,
};

const GOODBYE = {
  en: "nod. Your plan is canceled and the texts have stopped. You won't be charged again.",
  sv: "nod. Din plan är avslutad och sms:en har slutat. Du debiteras inte igen.",
};

function firstName(name) {
  const first = toGsm(String(name || "").trim().split(/\s+/)[0] || "").slice(0, 20);
  return first ? ` ${first}` : "";
}

function welcomeText({ name, language, code, trial = true }) {
  const table = trial ? WELCOME : NO_TRIAL;
  const fn = table[language] || table.en;
  return toGsm(fn(firstName(name), manageLink(code)));
}

function reminderText({ language, code, endsAt, timeZone }) {
  const date = new Intl.DateTimeFormat(language === "no" ? "nb" : language || "en", {
    day: "numeric",
    month: "short",
    timeZone: timeZone || "UTC",
  }).format(new Date(endsAt * 1000));
  return toGsm((REMINDER[language] || REMINDER.en)(date, manageLink(code)));
}

function goodbyeText(language) {
  return toGsm(GOODBYE[language] || GOODBYE.en);
}

function briefingMessage(text, code, budgetOnly = false) {
  const link = manageLink(code);
  return budgetOnly ? link.length + 1 : `${text}\n${link}`;
}

function briefingBudget(code, segments) {
  const link = manageLink(code).length + 1;
  return (segments <= 1 ? 160 : 153 * segments) - link;
}


// ===== page =====
const shell = (title, body) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>${escapeHtml(title)} — nod.</title>
<meta name="theme-color" content="#141414" />
<link rel="icon" href="/nod/favicon.svg" type="image/svg+xml" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Comfortaa:wght@600&display=swap" rel="stylesheet" />
<link rel="stylesheet" href="/nod/css/styles.css?v=live-1" />
</head>
<body>
<header class="site-header"><div class="wrap nav"><a class="logo" href="/nod/" aria-label="nod. home">nod.</a></div></header>
<main id="main" class="wrap prose">${body}</main>
<footer class="site-footer"><div class="wrap footer-row"><div class="footer-brand"><a class="logo" href="/nod/">nod.</a><p class="footer-meta">The news, twice a day.</p></div><div class="footer-links"><div><h2>Legal</h2><ul><li><a href="/nod/terms.html">Terms</a></li><li><a href="/nod/privacy.html">Privacy</a></li></ul></div></div></div></footer>
</body>
</html>`;

function parse(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function renderManagePage(data) {
  if (!data) {
    return shell("Link not found", `<h1>This link isn’t valid.</h1><p>Check the link in your latest text from nod.</p>`);
  }
  const { customer, subscription, code } = data;
  const last = parse(customer.metadata.last_b, null);
  const sources = parse(customer.metadata.last_s, []);
  const active = subscription && ["trialing", "active", "past_due"].includes(subscription.status);
  let status = "Your plan is canceled. No more texts or charges.";
  if (subscription?.status === "trialing" && subscription.trial_end) {
    const ends = new Date(subscription.trial_end * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: customer.metadata.tz || "UTC" });
    status = `Free trial until ${ends}. After that $9 a month.`;
  } else if (subscription?.status === "active") status = "Active. $9 a month.";
  else if (subscription?.status === "past_due") status = "The last payment didn’t go through. Update your card to keep the texts coming.";

  const briefing = last
    ? `<h2>${last.e === "e" ? "Evening" : "Morning"} briefing · ${escapeHtml(last.d)}</h2><p>${escapeHtml(last.t)}</p>${
        sources.length
          ? `<h2>Sources</h2><ul>${sources.map(([name, url]) => `<li><a href="${escapeHtml(url)}" rel="noopener nofollow" target="_blank">${escapeHtml(name || url)}</a></li>`).join("")}</ul>`
          : ""
      }`
    : `<p>Your first briefing arrives at the next morning or evening edition.</p>`;

  const actions = active
    ? `<h2>Your plan</h2><p>${escapeHtml(status)}</p>
<div class="step-actions">
<button class="button button-secondary" id="portal" type="button">Update card</button>
<button class="button button-primary" id="cancel" type="button">Cancel plan</button>
</div>
<p class="error" id="msg" role="status"></p>
<script>
const code = ${JSON.stringify(code)};
const msg = document.getElementById("msg");
async function post(path) {
  const r = await fetch("/nod/api/" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
  const p = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(p.error || "Something went wrong.");
  return p;
}
document.getElementById("cancel").addEventListener("click", async (e) => {
  const b = e.currentTarget;
  if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Tap again to cancel"; return; }
  b.disabled = true;
  try { await post("manage/cancel"); msg.textContent = "Canceled. The texts have stopped and you won’t be charged again."; b.remove(); document.getElementById("portal").remove(); }
  catch (err) { msg.textContent = err.message; b.disabled = false; }
});
document.getElementById("portal").addEventListener("click", async (e) => {
  e.currentTarget.disabled = true;
  try { location.assign((await post("manage/portal")).url); }
  catch (err) { msg.textContent = err.message; e.currentTarget.disabled = false; }
});
</script>`
    : `<h2>Your plan</h2><p>${escapeHtml(status)}</p><p><a href="/nod/#trial">Start again</a></p>`;

  return shell("Your briefing", `<h1>Your briefing</h1>${briefing}${actions}`);
}

// ===== app =====
const json = (status, payload) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

async function readJson(request) {
  const type = request.headers.get("content-type") || "";
  if (!type.includes("application/json")) throw new HttpError(415, "Send JSON.");
  const text = await request.text();
  if (text.length > 20000) throw new HttpError(413, "Request is too large.");
  try {
    const value = JSON.parse(text || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    throw new HttpError(400, "Invalid request.");
  }
}

// Route name comes from the rewrite (?__p=...) on Vercel, or the path locally.
function routeOf(url) {
  const p = url.searchParams.get("__p");
  if (p !== null) return p.replace(/^\/+|\/+$/g, "");
  return url.pathname.replace(/^\/nod\/api\/?/, "").replace(/^\/api\/?/, "").replace(/\/+$/, "");
}

async function handle(request) {
  const url = new URL(request.url);
  const route = routeOf(url);
  const method = request.method.toUpperCase();
  try {
    if (method === "GET" && route === "health") {
      return json(200, { ok: true, stripe: stripeConfigured(), sms: smsConfigured(), openai: openaiConfigured(), secret: env("APP_SECRET").length >= 24 });
    }
    if (method === "GET" && route === "config") {
      return json(200, {
        countries: allowedCountries().map(({ code, name, dial }) => ({ code, name, dial })),
        languages: LANGUAGES,
        interests: INTERESTS,
        maxInterests: MAX_INTERESTS,
        consentText: CONSENT_TEXT,
      });
    }
    if (method === "POST" && route === "verify/start") return await verifyStart(await readJson(request));
    if (method === "POST" && route === "verify/check") return await verifyCheck(await readJson(request));
    if (method === "POST" && route === "checkout") return await checkout(await readJson(request));
    if (method === "POST" && route === "checkout/confirm") return await confirm(await readJson(request));
    if (method === "POST" && route === "stripe/webhook") return await stripeWebhook(request);
    if (method === "POST" && route === "twilio/inbound") return await twilioInbound(request);
    if (method === "POST" && route === "manage/cancel") return await manageCancel(await readJson(request));
    if (method === "POST" && route === "manage/portal") return await managePortal(await readJson(request));
    if (method === "GET" && route.startsWith("page/")) return await managePage(route.slice(5));
    if ((method === "GET" || method === "POST") && route === "cron") return await cron(request);
    if (method === "POST" && route === "admin/setup") return await adminSetup(request);
    return json(404, { error: "Not found" });
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    if (status >= 500) log("error", { route, error: error?.message });
    return json(status, { error: status >= 500 && !(error instanceof HttpError) ? "Something went wrong. Try again in a moment." : error.message });
  }
}

// ---------- Sign-up ----------

function language(value) {
  return Object.hasOwn(LANGUAGES, value) ? value : null;
}

async function verifyStart(body) {
  const parsed = normalizePhone(body.country, body.phone);
  if (!parsed) throw new HttpError(400, "Enter a mobile number in one of the listed countries.");
  try {
    await startVerification(parsed.phone, language(body.language) || "en");
  } catch (error) {
    log("verify_start_failed", { phone: parsed.phone, error: error.message, code: error.code });
    if (error.status === 429 || error.code === 60203) throw new HttpError(429, "Too many codes sent to this number. Wait a few minutes.");
    if (error.status === 400) throw new HttpError(400, "That number can't receive texts. Check it and try again.");
    throw error;
  }
  return json(200, { ok: true, phone: maskPhone(parsed.phone) });
}

async function verifyCheck(body) {
  const parsed = normalizePhone(body.country, body.phone);
  if (!parsed) throw new HttpError(400, "Enter a mobile number in one of the listed countries.");
  const code = String(body.code || "").replace(/\D/g, "");
  if (code.length < 4 || code.length > 10) throw new HttpError(400, "Enter the code from the text.");
  const ok = await checkVerification(parsed.phone, code);
  if (!ok) throw new HttpError(400, "That code didn't match. Check the text or send a new code.");
  const token = sign({ phone: parsed.phone, country: parsed.country.code, exp: Date.now() + 45 * 60 * 1000 });
  return json(200, { token });
}

function readProfile(body) {
  if (body.consent !== true) throw new HttpError(400, "Agree to the texts to start the trial.");
  const verified = unsign(body.token);
  if (!verified?.phone) throw new HttpError(400, "Verify your number again to continue.");
  const name = String(body.name || "").trim().replace(/\s+/g, " ").slice(0, 40);
  if (!name) throw new HttpError(400, "Enter your name.");
  const lang = language(body.language);
  if (!lang) throw new HttpError(400, "Choose a language.");
  const allowed = new Set(INTERESTS);
  const interests = [...new Set(Array.isArray(body.interests) ? body.interests.map(String) : [])].filter((i) => allowed.has(i)).slice(0, MAX_INTERESTS);
  if (!interests.length) throw new HttpError(400, "Choose at least one interest.");
  const country = countryOf(verified.phone);
  return { phone: verified.phone, country, name, language: lang, interests };
}

async function checkout(body) {
  const profile = readProfile(body);
  let customer = await findCustomerByPhone(profile.phone);
  if (customer) {
    const live = liveSubscription(await customerSubscriptions(customer.id));
    if (live) throw new HttpError(409, "This number already has a nod. plan. Use the link in your texts to manage it.");
  }
  const metadata = {
    phone: profile.phone,
    country: profile.country.code,
    tz: profile.country.tz,
    language: profile.language,
    interests: profile.interests.join("|").slice(0, 500),
    consent_at: new Date().toISOString(),
    consent_version: CONSENT_VERSION,
    opted_out: "false",
  };
  if (customer) {
    customer = await updateCustomer(customer.id, { name: profile.name, metadata });
  } else {
    customer = await createCustomer({ phone: profile.phone, name: profile.name, metadata: { ...metadata, code: randomCode(10), trial_used: "false", welcome_sent: "false" } });
  }
  const trial = customer.metadata?.trial_used !== "true";
  const session = await createCheckout({ customerId: customer.id, trial, origin: origin(), language: profile.language });
  log("checkout_started", { phone: profile.phone, trial });
  return json(200, { url: session.url, trial });
}

// Shared by the redirect confirmation and the webhook. Safe to run twice.
async function activate(customerId, { sendWelcome = true } = {}) {
  let customer = await getCustomer(customerId);
  if (customer.deleted || customer.metadata?.app !== "nod") return null;
  const subs = await customerSubscriptions(customer.id);
  const live = liveSubscription(subs);
  if (!live || !["trialing", "active"].includes(live.status)) return { customer, subscription: live, sms: { sent: false, reason: "not_active" } };
  const patch = {};
  if (!customer.metadata.code) patch.code = randomCode(10);
  if (live.status === "trialing" && customer.metadata.trial_used !== "true") patch.trial_used = "true";
  if (customer.metadata.opted_out === "true") patch.opted_out = "false";
  let sms = { sent: false, reason: customer.metadata.welcome_sent === "true" ? "already_sent" : "pending" };
  if (sendWelcome && customer.metadata.welcome_sent !== "true") {
    patch.welcome_sent = "true"; // claim first, so a racing duplicate skips
    customer = await updateCustomer(customer.id, { metadata: patch });
    try {
      const sent = await sendSms({
        to: customer.metadata.phone,
        body: welcomeText({ name: customer.name, language: customer.metadata.language, code: customer.metadata.code, trial: live.status === "trialing" }),
      });
      sms = { sent: true, sid: sent.sid };
      log("welcome_sent", { phone: customer.metadata.phone });
    } catch (error) {
      await updateCustomer(customer.id, { metadata: { welcome_sent: "false" } }).catch(() => {});
      sms = { sent: false, reason: "sms_failed" };
      log("welcome_failed", { phone: customer.metadata.phone, error: error.message });
    }
  } else if (Object.keys(patch).length) {
    customer = await updateCustomer(customer.id, { metadata: patch });
  }
  return { customer, subscription: live, sms };
}

async function confirm(body) {
  const session = await retrieveSession(String(body.sessionId || ""));
  if (!session || session.metadata?.app !== "nod" || session.status !== "complete") throw new HttpError(400, "The checkout is not complete.");
  // The webhook sends the welcome text; this only reports state (no race).
  const result = await activate(session.customer, { sendWelcome: false });
  if (!result) throw new HttpError(400, "The checkout is not complete.");
  const { customer, subscription, sms } = result;
  return json(200, {
    trial: {
      phone: maskPhone(customer.metadata.phone),
      status: subscription?.status || "pending",
      trialEnds: subscription?.trial_end ? new Date(subscription.trial_end * 1000).toISOString() : null,
    },
    sms: { sent: sms.sent || sms.reason === "already_sent" || sms.reason === "pending" },
  });
}

// ---------- Webhooks ----------

async function stripeWebhook(request) {
  const text = await request.text();
  let id;
  try {
    id = JSON.parse(text).id;
  } catch {
    return json(400, { error: "Invalid payload" });
  }
  const event = await retrieveEvent(id);
  if (!event) return json(400, { error: "Unknown event" });
  const object = event.data?.object || {};
  if (event.type === "checkout.session.completed" && object.metadata?.app === "nod" && object.customer) {
    await activate(object.customer);
  } else if (event.type === "customer.subscription.trial_will_end" && object.metadata?.app === "nod") {
    const customer = await getCustomer(object.customer);
    const key = `reminded_${object.id}`.slice(0, 40);
    if (!customer.deleted && customer.metadata?.opted_out !== "true" && customer.metadata?.[key] !== "true") {
      await updateCustomer(customer.id, { metadata: { [key]: "true" } });
      await sendSms({
        to: customer.metadata.phone,
        body: reminderText({ language: customer.metadata.language, code: customer.metadata.code, endsAt: object.trial_end, timeZone: customer.metadata.tz }),
      }).catch((error) => log("reminder_failed", { error: error.message }));
    }
  } else if (event.type === "customer.subscription.deleted" && object.metadata?.app === "nod") {
    log("subscription_ended", { status: object.status });
  }
  return json(200, { received: true });
}

const STOP_WORDS = new Set(["STOP", "STOPP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "AVSLUTA", "SLUTA", "AVBRYT", "OPTOUT", "ARRET", "ALTO", "BAJA"]);
const HELP_WORDS = new Set(["HELP", "INFO", "HJALP", "HJÄLP", "AIDE", "AYUDA", "HILFE", "AJUDA"]);

async function twilioInbound(request) {
  const text = await request.text();
  const params = Object.fromEntries(new URLSearchParams(text));
  const url = `${origin()}/nod/api/twilio/inbound`;
  if (!validTwilioSignature(url, params, request.headers.get("x-twilio-signature"))) return json(403, { error: "Invalid signature" });
  const word = String(params.Body || "").trim().toUpperCase().replace(/[^A-ZÄÖÅ]/g, "");
  let reply = "";
  if (STOP_WORDS.has(word)) {
    const customer = await findCustomerByPhone(params.From);
    if (customer) {
      await updateCustomer(customer.id, { metadata: { opted_out: "true" } });
      await cancelAll(customer.id);
      log("stop_received", { phone: params.From });
    }
  } else if (HELP_WORDS.has(word)) {
    reply = "nod. news briefings, 2 texts/day, $9/month after a free trial. Manage or cancel with the link in any text, or reply STOP.";
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?><Response>${reply ? `<Message>${escapeHtml(reply)}</Message>` : ""}</Response>`;
  return new Response(xml, { status: 200, headers: { "Content-Type": "text/xml" } });
}

// ---------- Manage page (the link in every text) ----------

async function managePage(code) {
  const customer = await findCustomerByCode(code).catch(() => null);
  if (!customer) return new Response(renderManagePage(null), { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  const sub = liveSubscription(await customerSubscriptions(customer.id));
  return new Response(renderManagePage({ customer, subscription: sub, code }), {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}

async function manageCancel(body) {
  const customer = await findCustomerByCode(body.code);
  if (!customer) throw new HttpError(404, "This link is no longer valid.");
  const count = await cancelAll(customer.id);
  await updateCustomer(customer.id, { metadata: { opted_out: "true" } });
  log("canceled_from_link", { phone: customer.metadata.phone, count });
  await sendSms({ to: customer.metadata.phone, body: goodbyeText(customer.metadata.language) }).catch(() => {});
  return json(200, { ok: true });
}

async function managePortal(body) {
  const customer = await findCustomerByCode(body.code);
  if (!customer) throw new HttpError(404, "This link is no longer valid.");
  try {
    return json(200, { url: await portalUrl(customer.id, `${origin()}/nod/b/${body.code}`) });
  } catch (error) {
    log("portal_failed", { error: error.message });
    throw new HttpError(503, "Card updates aren't available right now. You can still cancel here.");
  }
}

// ---------- Scheduled delivery ----------

function authorized(request) {
  const header = request.headers.get("authorization") || "";
  const secret = env("CRON_SECRET");
  return secret.length >= 16 && safeEqual(header, `Bearer ${secret}`);
}

async function cron(request) {
  if (!authorized(request)) return json(401, { error: "Unauthorized" });
  const result = await runDelivery(new Date());
  return json(200, result);
}

async function runDelivery(now, { dryRun = false } = {}) {
  const hours = sendHours();
  const window = 4; // hours after the send time in which a missed run still delivers
  const subscribers = await eligibleSubscribers();
  // Backstop: welcome anyone the webhook missed (older than 5 minutes).
  if (!dryRun) {
    const missed = subscribers.filter(({ customer, subscription }) => customer.metadata.welcome_sent !== "true" && now.getTime() / 1000 - (subscription.created || 0) > 300);
    await pool(missed, 4, ({ customer }) => activate(customer.id));
  }
  const due = [];
  for (const { customer } of subscribers) {
    const tz = customer.metadata.tz || countryOf(customer.metadata.phone)?.tz || "UTC";
    const { date, hour } = localParts(now, tz);
    for (const edition of ["morning", "evening"]) {
      const start = hours[edition];
      const key = edition === "morning" ? "sent_m" : "sent_e";
      if (hour >= start && hour < start + window && customer.metadata[key] !== date) {
        due.push({ customer, edition, date, key });
      }
    }
  }
  const cap = Number(env("MAX_SENDS_PER_RUN", "2000"));
  const batch = due.slice(0, cap);
  if (!batch.length) return { subscribers: subscribers.length, due: 0, sent: 0, failed: 0 };

  const today = now.toISOString().slice(0, 10);
  const itemsByEdition = {};
  for (const edition of ["morning", "evening"]) {
    const interests = [...new Set(batch.filter((d) => d.edition === edition).flatMap((d) => d.customer.metadata.interests.split("|")))].filter(Boolean);
    if (interests.length) itemsByEdition[edition] = await gatherItems(interests, edition, today);
  }

  const segments = maxSegments();
  const results = await pool(batch, 8, async ({ customer, edition, date, key }) => {
    const code = customer.metadata.code;
    const interests = customer.metadata.interests.split("|").filter(Boolean);
    const items = pickItems(interests, itemsByEdition[edition]);
    const text = await composeBriefing({ language: customer.metadata.language || "en", edition, items, budget: briefingBudget(code, segments) });
    const body = briefingMessage(text, code);
    if (dryRun) return { body };
    // Mark first: a crash after this point can skip one text, never double-send.
    await updateCustomer(customer.id, {
      metadata: {
        [key]: date,
        last_b: JSON.stringify({ d: date, e: edition[0], t: text }).slice(0, 500),
        last_s: JSON.stringify(items.slice(0, 4).map((i) => [i.source.slice(0, 30), i.url])).slice(0, 500),
      },
    });
    const sent = await sendSms({ to: customer.metadata.phone, body });
    return { sid: sent.sid, segments: sent.segments };
  });
  const failed = results.filter((r) => !r.ok);
  for (const f of failed) log("delivery_failed", { error: f.error?.message });
  const out = { subscribers: subscribers.length, due: due.length, sent: results.length - failed.length, failed: failed.length };
  if (dryRun) out.preview = results.filter((r) => r.ok).map((r) => r.value.body);
  log("delivery_run", out);
  return out;
}

async function adminSetup(request) {
  if (!authorized(request)) return json(401, { error: "Unauthorized" });
  const out = {};
  out.webhook = await ensureWebhook(`${origin()}/nod/api/stripe/webhook`).then((w) => ({ ok: true, created: w.created })).catch((e) => ({ ok: false, error: e.message }));
  out.verify = await verifyService().then(() => ({ ok: true })).catch((e) => ({ ok: false, error: e.message }));
  out.twilioInboundUrl = `${origin()}/nod/api/twilio/inbound`;
  return json(200, out);
}

// ===== mount (called by server.js for /nod paths) =====
import { readFile as readStatic } from "node:fs/promises";
import { extname as extOf, resolve as resolvePath, sep as SEP } from "node:path";
import { fileURLToPath } from "node:url";

const STATIC_ROOT = resolvePath(fileURLToPath(new URL("../nod/", import.meta.url)));
const STATIC_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendPlain(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

export { handle, runDelivery, clip, gsmLength, toGsm };

export default async function mount(req, res) {
  try {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;
    if (path.startsWith("/nod-server")) return sendPlain(res, 404, "Not found");
    if (path === "/nod") {
      res.writeHead(301, { Location: `/nod/${url.search}` });
      return res.end();
    }
    const api = path.match(/^\/nod\/api\/([A-Za-z0-9/_-]+)$/);
    const page = path.match(/^\/nod\/b\/([A-Za-z0-9]{6,20})$/);
    if (api || page) {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 100000) return sendPlain(res, 413, "Too large");
        chunks.push(chunk);
      }
      const target = new URL(`http://localhost${path}`);
      target.searchParams.set("__p", api ? api[1] : `page/${page[1]}`);
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (["host", "connection", "content-length", "transfer-encoding"].includes(key)) continue;
        headers.set(key, Array.isArray(value) ? value.join(", ") : String(value));
      }
      const hasBody = !["GET", "HEAD"].includes(req.method);
      const response = await handle(new Request(target, { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined }));
      const out = Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status, { ...Object.fromEntries(response.headers), "Content-Length": out.length });
      return res.end(out);
    }
    if (req.method !== "GET" && req.method !== "HEAD") return sendPlain(res, 404, "Not found");
    let rel = decodeURIComponent(path.slice("/nod".length)) || "/";
    if (rel.endsWith("/")) rel += "index.html";
    const file = resolvePath(STATIC_ROOT, `.${rel}`);
    if (!file.startsWith(STATIC_ROOT + SEP)) return sendPlain(res, 404, "Not found");
    const data = await readStatic(file).catch(() => null);
    if (!data) return sendPlain(res, 404, "Not found");
    res.writeHead(200, {
      "Content-Type": STATIC_TYPES[extOf(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": extOf(file) === ".html" ? "no-cache" : "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
    return res.end(req.method === "HEAD" ? undefined : data);
  } catch (error) {
    log("mount_error", { error: error?.message });
    if (!res.headersSent) sendPlain(res, 500, "Something went wrong");
    else res.end();
  }
}

// Scheduled delivery inside the web process: every 5 minutes, each
// subscriber gets the edition that is due in their own time zone.
let deliveryRunning = false;
async function deliveryTick() {
  if (deliveryRunning || env("NOD_SCHEDULER") === "off" || !stripeConfigured() || !smsConfigured()) return;
  deliveryRunning = true;
  try {
    await runDelivery(new Date());
  } catch (error) {
    log("delivery_error", { error: error?.message });
  } finally {
    deliveryRunning = false;
  }
}
if (env("NOD_SCHEDULER") !== "off" && !process.env.NOD_TEST) {
  setTimeout(deliveryTick, 60 * 1000).unref();
  setInterval(deliveryTick, 5 * 60 * 1000).unref();
}
