// The marketing site on torchrep.com (and www.). The app itself lives on app.torchrep.com.
//
//   SITE_URL     e.g. https://torchrep.com. Its host (and www.) serve the landing page at "/".
//   WAITLIST_TO  where each waitlist signup and beta tester application is emailed.
// Locally, http://localhost:<port> is the site, http://app.localhost:<port> the app.

import { json, clientIp } from "./util.js";
import { normalizeEmail, normalizeName } from "./auth.js";
import { tooMany, hit } from "./security.js";
import { queueEmail } from "./jobs.js";

export function isSiteHost(env, url) {
  const host = url.hostname;
  if (host === "localhost" || host === "127.0.0.1") return true;
  let site = "";
  try { site = new URL(env.SITE_URL || "").hostname; } catch { return false; }
  return !!site && (host === site || host === `www.${site}`);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DEVICES = ["iphone", "android"];
const TRAINING = ["new", "some", "regular", "daily"];

// Images in emails need absolute URLs, so they always come from the live site.
const siteUrl = (env) => String(env.SITE_URL || "https://torchrep.com").replace(/\/+$/, "");

// Shared checks for both forms. Returns { error, status } or { person, ipKey }.
async function readPerson(request, env, kind) {
  const body = await request.json().catch(() => ({}));
  if (body.company) return { bot: true }; // the hidden field only bots fill in

  const firstName = normalizeName(body.firstName).slice(0, 60);
  const lastName = normalizeName(body.lastName).slice(0, 60);
  const email = normalizeEmail(body.email);
  if (!firstName || !lastName) return { error: "Please add your first and last name.", status: 400 };
  if (email.length > 254 || !EMAIL.test(email)) return { error: "That email doesn't look right.", status: 400 };

  const ipKey = `${kind}-ip:${clientIp(request)}`;
  if (await tooMany(env, ipKey, 8, 60 * 60 * 1000)) {
    return { error: "Too many signups from here. Please try again in an hour.", status: 429 };
  }
  await hit(env, ipKey);
  return { body, person: { firstName, lastName, email } };
}

// The owner's notice, plus a branded confirmation to the person who signed up.
async function notify(env, ctx, { table, ownerTemplate, welcomeTemplate, person, extra = {} }) {
  const { n } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first();
  const to = String(env.WAITLIST_TO || "").trim();
  if (to) {
    await queueEmail(env, ctx, { to, template: ownerTemplate, data: { ...person, ...extra, total: n } });
  } else {
    console.log(`[${table}] WAITLIST_TO is not set; ${person.email} was saved but the owner wasn't emailed.`);
  }
  await queueEmail(env, ctx, {
    to: person.email,
    template: welcomeTemplate,
    data: { firstName: person.firstName, siteUrl: siteUrl(env) },
  });
}

// POST /api/waitlist { firstName, lastName, email }
export async function handleWaitlist(request, env, ctx) {
  if (request.method !== "POST") return json({ error: "Not found." }, 404);
  const r = await readPerson(request, env, "waitlist");
  if (r.bot) return json({ ok: true });
  if (r.error) return json({ error: r.error }, r.status);
  const { firstName, lastName, email } = r.person;

  const row = await env.DB.prepare(
    `INSERT INTO waitlist (email, first_name, last_name, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(email) DO NOTHING RETURNING id`,
  )
    .bind(email, firstName, lastName, Date.now())
    .first();
  // Already on the list: same friendly answer, no second email.
  if (!row) return json({ ok: true });

  await notify(env, ctx, { table: "waitlist", ownerTemplate: "waitlist_signup", welcomeTemplate: "waitlist_welcome", person: r.person });
  return json({ ok: true }, 201);
}

// POST /api/beta { firstName, lastName, email, device, training?, note? }
export async function handleBeta(request, env, ctx) {
  if (request.method !== "POST") return json({ error: "Not found." }, 404);
  const r = await readPerson(request, env, "beta");
  if (r.bot) return json({ ok: true });
  if (r.error) return json({ error: r.error }, r.status);
  const { firstName, lastName, email } = r.person;

  const device = String(r.body.device || "").toLowerCase();
  if (!DEVICES.includes(device)) return json({ error: "Please choose iPhone or Android." }, 400);
  const training = TRAINING.includes(r.body.training) ? r.body.training : null;
  const note = String(r.body.note || "").replace(/\s+/g, " ").trim().slice(0, 500) || null;

  const now = Date.now();
  // Every applicant is on the waitlist too (no separate waitlist email: the beta one says so).
  const [{ results }] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO beta_testers (email, first_name, last_name, device, training, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING RETURNING id`,
    ).bind(email, firstName, lastName, device, training, note, now),
    env.DB.prepare(
      "INSERT INTO waitlist (email, first_name, last_name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO NOTHING",
    ).bind(email, firstName, lastName, now),
  ]);
  // Already applied: same friendly answer, no second email.
  if (!results.length) return json({ ok: true });

  await notify(env, ctx, {
    table: "beta_testers",
    ownerTemplate: "beta_signup",
    welcomeTemplate: "beta_welcome",
    person: r.person,
    extra: { device, training, note },
  });
  return json({ ok: true }, 201);
}
