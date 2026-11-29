// The marketing site on torchrep.com (and www.). The app itself lives on app.torchrep.com.
//
//   SITE_URL     e.g. https://torchrep.com. Its host (and www.) serve the landing page at "/".
//   WAITLIST_TO  where each waitlist signup is emailed.
// Locally, http://site.localhost:<port> is the site and http://localhost:<port> the app.

import { json, clientIp } from "./util.js";
import { normalizeEmail, normalizeName } from "./auth.js";
import { tooMany, hit } from "./security.js";
import { queueEmail } from "./jobs.js";

export function isSiteHost(env, url) {
  const host = url.hostname;
  if (host === "site.localhost") return true;
  let site = "";
  try { site = new URL(env.SITE_URL || "").hostname; } catch { return false; }
  return !!site && (host === site || host === `www.${site}`);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// POST /api/waitlist { firstName, lastName, email }
export async function handleWaitlist(request, env, ctx) {
  if (request.method !== "POST") return json({ error: "Not found." }, 404);
  const body = await request.json().catch(() => ({}));
  if (body.company) return json({ ok: true }); // the hidden field only bots fill in

  const firstName = normalizeName(body.firstName).slice(0, 60);
  const lastName = normalizeName(body.lastName).slice(0, 60);
  const email = normalizeEmail(body.email);
  if (!firstName || !lastName) return json({ error: "Please add your first and last name." }, 400);
  if (email.length > 254 || !EMAIL.test(email)) return json({ error: "That email doesn't look right." }, 400);

  const ipKey = `waitlist-ip:${clientIp(request)}`;
  if (await tooMany(env, ipKey, 8, 60 * 60 * 1000)) {
    return json({ error: "Too many signups from here. Please try again in an hour." }, 429);
  }
  await hit(env, ipKey);

  const row = await env.DB.prepare(
    `INSERT INTO waitlist (email, first_name, last_name, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(email) DO NOTHING RETURNING id`,
  )
    .bind(email, firstName, lastName, Date.now())
    .first();
  // Already on the list: same friendly answer, no second email.
  if (!row) return json({ ok: true });

  const to = String(env.WAITLIST_TO || "").trim();
  if (to) {
    const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM waitlist").first();
    await queueEmail(env, ctx, { to, template: "waitlist_signup", data: { firstName, lastName, email, total: n } });
  } else {
    console.log(`[waitlist] WAITLIST_TO is not set; ${email} was saved but not emailed.`);
  }
  return json({ ok: true }, 201);
}
