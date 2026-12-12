import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const nodRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const basePath = (process.env.NOD_BASE_PATH || "/nod").replace(/\/+$/, "") || "/nod";
