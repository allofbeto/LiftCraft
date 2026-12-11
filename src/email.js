// Sends one email through Resend's HTTP API.
//
// Config:
//   RESEND_API_KEY  secret. Without it, emails are printed to the log instead of sent (handy for wrangler dev).
//   EMAIL_FROM      e.g. "TorchRep <no-reply@yourdomain.com>". The domain must be verified in Resend.
//   EMAIL_REPLY_TO  optional.
//
// To switch providers later, only this function needs to change.

const RESEND_URL = "https://api.resend.com/emails";

export async function sendEmail(env, { to, subject, html, text, idempotencyKey }) {
  if (!env.RESEND_API_KEY) {
    console.log(`[email] RESEND_API_KEY is not set, so this email was logged instead of sent.
To: ${to}
Subject: ${subject}

${text}`);
    return { id: null, logged: true };
  }
  if (!env.EMAIL_FROM) throw permanent("EMAIL_FROM is not set.");

  const res = await fetch(RESEND_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      "content-type": "application/json",
      // Resend drops repeats of the same key for 24 hours, so a retry after a timeout can't double-send.
      ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [to],
      subject,
      html,
      text,
      ...(env.EMAIL_REPLY_TO ? { reply_to: env.EMAIL_REPLY_TO } : {}),
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (res.ok) return res.json();

  const detail = (await res.text().catch(() => "")).slice(0, 300);
  const err = new Error(`Resend ${res.status}: ${detail}`);
  // 429 and 5xx are worth retrying. Any other 4xx means the request itself is wrong.
  if (res.status !== 429 && res.status < 500) err.permanent = true;
  throw err;
}

function permanent(message) {
  const err = new Error(message);
  err.permanent = true;
  return err;
}
