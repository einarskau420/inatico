import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { nodRoot } from "./paths.mjs";

function loadEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

// Prefer the inatico site .env on Render/local, then nod/.env for standalone.
loadEnv(resolve(nodRoot, "..", ".env"));
loadEnv(resolve(nodRoot, ".env"));

export function openaiKey() {
  return (process.env.OPENAI_API_KEY || "").trim();
}

export function openaiModel() {
  return (process.env.OPENAI_MODEL || "gpt-4o-mini").trim();
}
