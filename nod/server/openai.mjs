import { openaiKey, openaiModel } from "./env.mjs";

const OPENAI = "https://api.openai.com/v1/chat/completions";

const schema = {
  type: "object",
  additionalProperties: false,
  properties: {
    morning: { type: "string" },
    evening: { type: "string" },
  },
  required: ["morning", "evening"],
};

export function openaiConfigured() {
  return openaiKey().length > 0;
}

export async function complete(headlines) {
  const key = openaiKey();
  if (!key) return null;

  const response = await fetch(OPENAI, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      model: openaiModel(),
      temperature: 0.4,
      max_tokens: 300,
      messages: [
        {
          role: "developer",
          content:
            "You write two SMS news briefings from the headlines given. Use only those headlines. Do not add events, numbers, or quotes that are not in them. Morning is the overnight and morning picture. Evening is what is still moving. Each text is under 140 characters, plain English, no emoji, no hashtags, no sign-off. Start morning with \"Morning.\" and evening with \"Evening.\"",
        },
        {
          role: "user",
          content: JSON.stringify({ headlines }),
        },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name: "nod_briefing", strict: true, schema },
      },
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`OpenAI ${response.status}: ${detail.slice(0, 180)}`);
  }

  const payload = await response.json();
  const text = payload.choices?.[0]?.message?.content;
  if (!text) throw new Error("OpenAI returned an empty briefing");
  const parsed = JSON.parse(text);
  return {
    morning: clip(parsed.morning),
    evening: clip(parsed.evening),
    model: openaiModel(),
  };
}

function clip(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= 160) return text;
  return `${text.slice(0, 157).trimEnd()}…`;
}
