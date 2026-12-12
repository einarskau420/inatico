import { createHmac, timingSafeEqual } from "node:crypto";

export function stripeConfigured() {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

export async function createCheckout({ phone, name, language, interests, origin }) {
  const params = new URLSearchParams();
  params.set("mode", "subscription");
  const base = (process.env.NOD_BASE_PATH || "/nod").replace(/\/+$/, "") || "/nod";
  params.set("success_url", `${origin}${base}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`);
  params.set("cancel_url", `${origin}${base}/#trial`);
  params.set("client_reference_id", phone);
  params.set("metadata[phone]", phone);
  params.set("metadata[name]", name);
  params.set("metadata[language]", language);
  params.set("metadata[interests]", interests.join(", "));
  params.set("subscription_data[trial_period_days]", "30");
  params.set("subscription_data[metadata][phone]", phone);
  params.set("line_items[0][quantity]", "1");

  if (process.env.STRIPE_PRICE_ID) {
    params.set("line_items[0][price]", process.env.STRIPE_PRICE_ID);
  } else {
    params.set("line_items[0][price_data][currency]", "usd");
    params.set("line_items[0][price_data][unit_amount]", "900");
    params.set("line_items[0][price_data][recurring][interval]", "month");
    params.set("line_items[0][price_data][product_data][name]", "nod.");
  }

  const payload = await stripe("/v1/checkout/sessions", { method: "POST", body: params });
  return { id: payload.id, url: payload.url };
}

export async function retrieveSession(sessionId) {
  if (!/^cs_/.test(sessionId)) return null;
  return stripe(`/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, { method: "GET" });
}

export function verifyStripeSignature(raw, header) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const parts = header.split(",").map((part) => part.split("="));
  const timestamp = parts.find(([key]) => key === "t")?.[1];
  const signatures = parts.filter(([key]) => key === "v1").map(([, value]) => value);
  if (!timestamp || !signatures.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest("hex");
  return signatures.some((signature) => {
    const left = Buffer.from(signature);
    const right = Buffer.from(expected);
    return left.length === right.length && timingSafeEqual(left, right);
  });
}

async function stripe(path, { method, body }) {
  const response = await fetch(`https://api.stripe.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body,
    signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error?.message || `Stripe ${response.status}`);
  }
  return payload;
}
