export function smsConfigured() {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_FROM,
  );
}

export async function sendSms({ to, body }) {
  if (!smsConfigured()) return { sent: false, reason: "sms_not_configured" };

  const sid = process.env.TWILIO_ACCOUNT_SID;
  const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64");
  const form = new URLSearchParams({
    From: process.env.TWILIO_FROM,
    To: to,
    Body: body,
  });

  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form,
      signal: AbortSignal.timeout(10000),
    },
  );

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Twilio ${response.status}: ${detail.slice(0, 180)}`);
  }

  return { sent: true };
}

export function welcomeText({ name, language }) {
  const who = name ? ` ${name}` : "";
  if (language === "sv") {
    return `nod. Hej${who}. Provperioden är igång i 30 dagar, sedan $9 i månaden. Två texter om dagen. Svara STOP för att avsluta.`;
  }
  return `nod. Hi${who}. Your trial is on for 30 days, then $9 a month. Two texts a day. Reply STOP to cancel.`;
}
