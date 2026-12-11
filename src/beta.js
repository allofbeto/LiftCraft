// Beta testers: approving applications from the marketing site, one-time sign-up codes, and
// marking accounts as testers.
//
//   Apply    torchrep.com footer form -> beta_testers row, status 'pending' (src/site.js)
//   Approve  admin panel -> a code like K7QM-3XPA, emailed to them. If an account already uses
//            that email, the account becomes a tester directly and no code is needed.
//   Redeem   the code is entered at sign-up on the app (auth.js), once.
//
// SIGNUP_CODE_REQUIRED="true" makes sign-up invite-only: no valid code, no new account.

import { json, clientIp } from "./util.js";
import { appUrl } from "./auth.js";
import { audit, tooMany, hit } from "./security.js";
import { queueEmail } from "./jobs.js";

// 32 characters with no 0/O or 1/I, so a code read off a phone is easy to type. 256 % 32 == 0,
// so taking each random byte mod 32 is unbiased. 8 characters is 40 bits.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newCode() {
  const b = crypto.getRandomValues(new Uint8Array(8));
  const s = [...b].map((x) => ALPHABET[x % 32]).join("");
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

// "k7qm 3xpa", "K7QM3XPA" and "k7qm-3xpa" all become "K7QM-3XPA". Anything else becomes "".
export function normalizeCode(v) {
  const s = String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4)}` : "";
}

export const codeRequired = (env) => String(env.SIGNUP_CODE_REQUIRED || "").toLowerCase() === "true";

const BAD_CODES_PER_IP_HOUR = 20;
const BAD_CODE = "That beta code isn't valid or has already been used. Check your invite email.";

// Claims a code for a sign-up in progress. Returns { id } or { error, status }.
// Call release(id) if the account then fails to be created, and attach(id, publicId) once it is.
export async function claimCode(env, request, raw) {
  const ipKey = `beta-code-ip:${clientIp(request)}`;
  if (await tooMany(env, ipKey, BAD_CODES_PER_IP_HOUR, 60 * 60 * 1000)) {
    return { error: "Too many beta code attempts. Try again in an hour.", status: 429 };
  }
  const code = normalizeCode(raw);
  const row = code
    ? await env.DB.prepare(
        `UPDATE beta_testers SET redeemed_at = ?
         WHERE code = ? AND status = 'approved' AND redeemed_at IS NULL RETURNING id`,
      )
        .bind(Date.now(), code)
        .first()
    : null;
  if (!row) {
    await hit(env, ipKey);
    return { error: BAD_CODE, status: 400 };
  }
  return { id: row.id };
}
export const releaseCode = (env, id) =>
  env.DB.prepare("UPDATE beta_testers SET redeemed_at = NULL WHERE id = ?").bind(id).run();
export const attachCode = (env, id, publicId) =>
  env.DB.prepare("UPDATE beta_testers SET user_public_id = ? WHERE id = ?").bind(publicId, id).run();

/* ---------- admin: applications ---------- */

const application = (r) => ({
  id: r.id,
  firstName: r.first_name,
  lastName: r.last_name,
  email: r.email,
  device: r.device,
  training: r.training,
  note: r.note,
  status: r.status,
  code: r.code,
  appliedAt: new Date(r.created_at).toISOString(),
  decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
  redeemedAt: r.redeemed_at ? new Date(r.redeemed_at).toISOString() : null,
  // The account the code went to, else an account that already uses the email.
  accountId: r.user_public_id || r.account_id || null,
});

// GET /api/admin/beta?status=pending|approved|declined|all
// GET /api/admin/beta?status=&q=&device=&training=&code=&sort=
//   status pending | approved | declined | all     q  name, email or what they wrote
//   device iphone | android    training new | some | regular | daily
//   code   unused | used (approved ones that haven't / have signed up)    sort  newest | oldest | name
async function listApplications(env, url) {
  const status = url.searchParams.get("status") || "pending";
  const q = (url.searchParams.get("q") || "").trim().toLowerCase().slice(0, 100);
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const device = ["iphone", "android"].includes(url.searchParams.get("device")) ? url.searchParams.get("device") : "";
  const training = ["new", "some", "regular", "daily"].includes(url.searchParams.get("training")) ? url.searchParams.get("training") : "";
  const code = ["unused", "used"].includes(url.searchParams.get("code")) ? url.searchParams.get("code") : "";
  const sort = ["newest", "oldest", "name"].includes(url.searchParams.get("sort")) ? url.searchParams.get("sort") : "newest";
  const conds = [["pending", "approved", "declined"].includes(status) ? "b.status = ?1" : "?1 = ?1"];
  conds.push("(?2 = '' OR lower(b.email) LIKE ?3 ESCAPE '\\' OR lower(b.first_name || ' ' || b.last_name) LIKE ?3 ESCAPE '\\' OR lower(b.note) LIKE ?3 ESCAPE '\\')");
  if (device) conds.push(`b.device = '${device}'`);
  if (training) conds.push(`b.training = '${training}'`);
  if (code) conds.push(code === "used" ? "b.status = 'approved' AND b.redeemed_at IS NOT NULL" : "b.status = 'approved' AND b.redeemed_at IS NULL");
  const order = { newest: "b.created_at DESC", oldest: "b.created_at ASC", name: "lower(b.first_name || ' ' || b.last_name)" }[sort];
  const [{ results }, { results: counts }] = await Promise.all([
    env.DB.prepare(
      `SELECT b.*, u.public_id AS account_id FROM beta_testers b LEFT JOIN users u ON u.email = b.email
       WHERE ${conds.join(" AND ")} ORDER BY ${order} LIMIT 200`,
    )
      .bind(status, q, like)
      .all(),
    env.DB.prepare("SELECT status, COUNT(*) AS n FROM beta_testers GROUP BY status").all(),
  ]);
  const byStatus = { pending: 0, approved: 0, declined: 0 };
  for (const c of counts) byStatus[c.status] = c.n;
  return json({ applications: results.map(application), counts: byStatus });
}

async function sendInvite(env, ctx, url, app, code) {
  const base = appUrl(env, url);
  await queueEmail(env, ctx, {
    to: app.email,
    template: "beta_invite",
    data: { firstName: app.first_name, code, link: `${base}/#beta-code=${code}`, appUrl: base },
  });
}

// POST /api/admin/beta/<id>/<approve|decline|resend>
export async function handleBetaAdmin(request, env, url, ctx, admin, id, action) {
  if (!id) {
    if (request.method === "GET") return listApplications(env, url);
    return json({ error: "Not found." }, 404);
  }
  if (request.method !== "POST" || !/^\d+$/.test(id)) return json({ error: "Not found." }, 404);
  const app = await env.DB.prepare("SELECT * FROM beta_testers WHERE id = ?").bind(Number(id)).first();
  if (!app) return json({ error: "That application doesn't exist." }, 404);
  // Applications aren't accounts, so the audit entry names the application, not the person.
  const log = (name, details = {}) => audit(env, request, { actor: admin, action: `admin.beta.${name}`, details: { application: app.id, ...details } });
  const now = Date.now();

  switch (action) {
    case "approve": {
      if (app.status === "approved") return json({ error: "Already approved." }, 409);
      const account = await env.DB.prepare("SELECT id, public_id, first_name FROM users WHERE email = ?").bind(app.email).first();
      if (account) {
        // They already have an account: make it a tester now. No code needed.
        await env.DB.batch([
          env.DB.prepare("UPDATE users SET beta_since = COALESCE(beta_since, ?) WHERE id = ?").bind(now, account.id),
          env.DB.prepare(
            "UPDATE beta_testers SET status = 'approved', decided_at = ?, redeemed_at = ?, user_public_id = ? WHERE id = ?",
          ).bind(now, now, account.public_id, app.id),
        ]);
        await log("approve", { existingAccount: true });
        await audit(env, request, { actor: admin, action: "admin.beta_on", target: account.public_id, details: { application: app.id } });
        await queueEmail(env, ctx, {
          to: app.email,
          template: "beta_access",
          data: { firstName: account.first_name, appUrl: appUrl(env, url) },
        }).catch((e) => console.error("beta access email:", e));
        return json({ ok: true, message: `${app.email} already has an account, so it's now a beta tester. We emailed them.` });
      }
      // A fresh code. A collision on the unique index is astronomically unlikely, but retry anyway.
      let code;
      for (let i = 0; i < 5 && !code; i++) {
        const c = newCode();
        try {
          await env.DB.prepare("UPDATE beta_testers SET status = 'approved', code = ?, decided_at = ?, redeemed_at = NULL WHERE id = ?")
            .bind(c, now, app.id)
            .run();
          code = c;
        } catch (e) {
          if (!String(e).includes("UNIQUE")) throw e;
        }
      }
      if (!code) return json({ error: "Couldn't make a unique code. Try again." }, 500);
      await log("approve");
      await sendInvite(env, ctx, url, app, code);
      return json({ ok: true, code, message: `Approved. We emailed ${app.email} their code, ${code}.` });
    }

    case "decline": {
      if (app.status === "approved" && app.redeemed_at) {
        return json({ error: "They've already joined. Remove beta tester from their account instead." }, 409);
      }
      // Any unused code stops working. No email goes out.
      await env.DB.prepare("UPDATE beta_testers SET status = 'declined', code = NULL, decided_at = ? WHERE id = ?")
        .bind(now, app.id)
        .run();
      await log("decline");
      return json({ ok: true, message: "Declined. No email was sent." });
    }

    case "resend": {
      if (app.status !== "approved" || !app.code || app.redeemed_at) {
        return json({ error: "There's no unused code to resend." }, 409);
      }
      await log("resend");
      await sendInvite(env, ctx, url, app, app.code);
      return json({ ok: true, message: `Sent the code to ${app.email} again.` });
    }
  }
  return json({ error: "Not found." }, 404);
}

/* ---------- admin: an account's tester flag ---------- */

// POST /api/admin/users/<id>/beta { on: true|false }
export async function setAccountBeta(env, request, admin, target, on) {
  const now = Date.now();
  if (on) {
    if (target.beta_since) return json({ error: "They're already a beta tester." }, 409);
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET beta_since = ? WHERE id = ?").bind(now, target.id),
      // An application from the same email counts as approved and used, so its code can't be reused.
      env.DB.prepare(
        `UPDATE beta_testers SET status = 'approved', decided_at = COALESCE(decided_at, ?1),
           redeemed_at = COALESCE(redeemed_at, ?1), user_public_id = COALESCE(user_public_id, ?2)
         WHERE email = ?3`,
      ).bind(now, target.public_id, target.email),
    ]);
    await audit(env, request, { actor: admin, action: "admin.beta_on", target: target.public_id });
    return json({ ok: true, message: "They're a beta tester now." });
  }
  if (!target.beta_since) return json({ error: "They aren't a beta tester." }, 409);
  await env.DB.prepare("UPDATE users SET beta_since = NULL WHERE id = ?").bind(target.id).run();
  await audit(env, request, { actor: admin, action: "admin.beta_off", target: target.public_id });
  return json({ ok: true, message: "They're no longer a beta tester." });
}
