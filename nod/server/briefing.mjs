import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { complete, openaiConfigured } from "./openai.mjs";
import { nodRoot } from "./paths.mjs";

const FEEDS = [
  "https://feeds.bbci.co.uk/news/rss.xml",
  "https://feeds.npr.org/1001/rss.xml",
];

const dataDir = resolve(nodRoot, "data");

export async function getBriefing() {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  const cached = readCache(day);
  if (cached && (cached.source === "openai" || !openaiConfigured())) return cached;

  const headlines = await loadHeadlines();
  if (!headlines.length && cached) return cached;
  if (!headlines.length) {
    return {
      date: day,
      source: "none",
      morning: "Morning. The briefing is quiet. Nothing reliable came in from the wires.",
      evening: "Evening. Still quiet. The next text lands when the wires do.",
      headlines: [],
    };
  }

  if (openaiConfigured()) {
    try {
      const written = await complete(headlines);
      const briefing = {
        date: day,
        source: "openai",
        model: written.model,
        morning: written.morning,
        evening: written.evening,
        headlines,
      };
      writeCache(day, briefing);
      return briefing;
    } catch (error) {
      console.error(error instanceof Error ? error.message : "OpenAI briefing failed");
    }
  }

  const briefing = {
    date: day,
    source: "headlines",
    morning: stitch("Morning.", headlines.slice(0, 2)),
    evening: stitch("Evening.", headlines.slice(2, 4).length ? headlines.slice(2, 4) : headlines.slice(0, 2)),
    headlines,
  };
  writeCache(day, briefing);
  return briefing;
}

async function loadHeadlines() {
  const batches = await Promise.all(FEEDS.map(fetchTitles));
  const seen = new Set();
  const headlines = [];
  for (const batch of batches) {
    for (const title of batch) {
      const key = title.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      headlines.push(title);
      if (headlines.length >= 8) return headlines;
    }
  }
  return headlines;
}

async function fetchTitles(url) {
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "nod-briefing/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return [];
    return titles(await response.text());
  } catch {
    return [];
  }
}

function titles(xml) {
  const found = [];
  for (const item of xml.split(/<item[\s>]/).slice(1)) {
    const match = item.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
    if (!match) continue;
    const title = decode(match[1]).replace(/\s+/g, " ").trim();
    if (title.length < 28) continue;
    if (/^(bbc news|npr)\b/i.test(title)) continue;
    if (/^(watch|listen|video|photos?)\b/i.test(title)) continue;
    found.push(title);
    if (found.length >= 6) break;
  }
  return found;
}

function decode(value) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function stitch(label, lines) {
  let text = label;
  for (const line of lines) {
    const next = `${text} ${line}.`.replace(/\.\./g, ".");
    if (next.length > 160) break;
    text = next;
  }
  return text;
}

function cachePath(day) {
  return resolve(dataDir, `briefing-${day}.json`);
}

function readCache(day) {
  const path = cachePath(day);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function writeCache(day, briefing) {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(cachePath(day), JSON.stringify(briefing, null, 2));
}
