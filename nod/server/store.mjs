import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { nodRoot } from "./paths.mjs";

const dataDir = resolve(nodRoot, "data");
const file = resolve(dataDir, "subscribers.json");

function read() {
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function write(rows) {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(file, JSON.stringify(rows, null, 2));
}

export function normalizePhone(input) {
  const digits = String(input || "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return null;
  if (digits.length === 10) return `+1${digits}`;
  return `+${digits}`;
}

export function saveSignup({ phone, name, language, interests }) {
  const rows = read();
  const now = new Date().toISOString();
  let row = rows.find((item) => item.phone === phone);
  if (!row) {
    row = {
      phone,
      status: "pending",
      name,
      language,
      interests,
      startedAt: null,
      trialEnds: null,
      canceledAt: null,
      smsSent: false,
      stripeSessionId: null,
      updatedAt: now,
    };
    rows.push(row);
  } else if (row.status !== "trial") {
    Object.assign(row, { name, language, interests, status: "pending", updatedAt: now });
  } else {
    Object.assign(row, { name, language, interests, updatedAt: now });
  }
  write(rows);
  return row;
}

export function attachSession(phone, sessionId) {
  const rows = read();
  const row = rows.find((item) => item.phone === phone);
  if (!row) return null;
  row.stripeSessionId = sessionId;
  write(rows);
  return row;
}

export function activateTrial(phone) {
  const rows = read();
  const row = rows.find((item) => item.phone === phone);
  if (!row) return null;
  const already = row.status === "trial";
  if (!already) {
    const now = new Date();
    row.status = "trial";
    row.startedAt = now.toISOString();
    row.trialEnds = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
    row.canceledAt = null;
  }
  const shouldText = !row.smsSent;
  write(rows);
  return { row, shouldText };
}

export function markSmsSent(phone) {
  const rows = read();
  const row = rows.find((item) => item.phone === phone);
  if (!row) return;
  row.smsSent = true;
  write(rows);
}

export function cancelTrial(phone) {
  const rows = read();
  const existing = rows.find((row) => row.phone === phone);
  if (!existing) return null;
  existing.status = "canceled";
  existing.canceledAt = new Date().toISOString();
  write(rows);
  return existing;
}

export function findTrial(phone) {
  return read().find((row) => row.phone === phone) || null;
}

export function displayPhone(phone) {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+1 ${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  }
  return phone;
}
