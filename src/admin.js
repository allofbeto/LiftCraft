// Admin API: /api/admin/*. Only accounts with role 'admin' get in, and never while viewing as
// someone. Every action that touches an account is written to the audit log first.
// Admins can't act on themselves or on other admins here, so one admin can't lock out another.
// Admin role changes are deliberately CLI-only (see scripts/set-role.sh).

import { json, UUID_RE, msToIso, sqlTimeToIso } from "./util.js";
import { normalizeEmail, validEmail, sendResetLink, appUrl, startViewAs } from "./auth.js";
import { collectUserData, exportResponse, deleteUserData } from "./account.js";
import { audit } from "./security.js";
import { queueEmail } from "./jobs.js";
import { handleBetaAdmin, setAccountBeta } from "./beta.js";

const summary = (u, sessions) => ({
  id: u.public_id,
  email: u.email,
  firstName: u.first_name,
  lastName: u.last_name,
  role: u.role,
  status: u.status,
  statusReason: u.status_reason || "",
  createdAt: sqlTimeToIso(u.created_at),
  lastActiveAt: msToIso(u.last_active_at),
  passwordChangedAt: msToIso(u.password_changed_at),
  betaSince: msToIso(u.beta_since),
  activeSessions: sessions,
});

async function searchUsers(env, url) {
  const q = (url.searchParams.get("q") || "").trim().toLowerCase().slice(0, 100);
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const now = Date.now();
  const [{ results }, total] = await Promise.all([
    env.DB.prepare(
      `SELECT u.*, (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?1 AND s.impersonator_id IS NULL) AS n
       FROM users u
       WHERE ?2 = '' OR lower(u.email) LIKE ?3 ESCAPE '\\' OR lower(u.first_name || ' ' || u.last_name) LIKE ?3 ESCAPE '\\' OR u.public_id = ?2
       ORDER BY u.id DESC LIMIT 50`,
    )
      .bind(now, q, like)
      .all(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM users").first(),
  ]);
  return json({ users: results.map((u) => summary(u, u.n)), total: total.n });
}

async function userDetail(env, request, admin, target) {
  const now = Date.now();
  const q = (sql, ...a) => env.DB.prepare(sql).bind(...a);
  const [counts, sessions, events] = (await env.DB.batch([
    q(
      `SELECT (SELECT COUNT(*) FROM folders WHERE user_id = ?1) AS folders,
              (SELECT COUNT(*) FROM exercises WHERE user_id = ?1) AS exercises,
              (SELECT COUNT(*) FROM sets WHERE user_id = ?1) AS sets,
              (SELECT COUNT(*) FROM meal_items WHERE user_id = ?1) AS foodsLogged,
              (SELECT COUNT(*) FROM recipes WHERE user_id = ?1) AS recipes,
              (SELECT COUNT(*) FROM body_logs WHERE user_id = ?1) AS bodyLogs`,
      target.id,
    ),
    q(
      `SELECT created_at, last_seen_at, expires_at, user_agent, impersonator_id IS NOT NULL AS view_as
       FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC`,
      target.id,
      now,
    ),
    q(
      `SELECT l.created_at, l.action, l.actor_role, l.details, a.first_name || ' ' || a.last_name AS actor_name
       FROM audit_log l LEFT JOIN users a ON a.public_id = l.actor_id
       WHERE l.target_id = ? ORDER BY l.created_at DESC LIMIT 50`,
      target.public_id,
    ),
  ])).map((r) => r.results);

  await audit(env, request, { actor: admin, action: "admin.view_user", target: target.public_id });
  return json({
    user: summary(target, sessions.filter((s) => !s.view_as).length),
    counts: counts[0],
    sessions: sessions.map((s) => ({
      signedInAt: msToIso(s.created_at),
      lastSeenAt: msToIso(s.last_seen_at),
      expiresAt: msToIso(s.expires_at),
      device: s.user_agent,
      viewAs: !!s.view_as,
    })),
    events: events.map(eventRow),
  });
}

const eventRow = (e) => ({
  at: msToIso(e.created_at),
  action: e.action,
  actorRole: e.actor_role,
  actorName: e.actor_name ?? null,
  targetId: e.target_id ?? undefined,
  details: JSON.parse(e.details || "{}"),
});

// GET /api/admin/waitlist?q= : waitlist signups, newest first, with any beta application and account.
async function waitlist(env, url) {
  const q = (url.searchParams.get("q") || "").trim().toLowerCase().slice(0, 100);
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const [{ results }, total] = await Promise.all([
    env.DB.prepare(
      `SELECT w.*, b.id AS beta_id, b.status AS beta_status, b.redeemed_at AS beta_redeemed, u.public_id AS account_id
       FROM waitlist w LEFT JOIN beta_testers b ON b.email = w.email LEFT JOIN users u ON u.email = w.email
       WHERE ?1 = '' OR lower(w.email) LIKE ?2 ESCAPE '\\' OR lower(w.first_name || ' ' || w.last_name) LIKE ?2 ESCAPE '\\'
       ORDER BY w.created_at DESC LIMIT 200`,
    )
      .bind(q, like)
      .all(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM waitlist").first(),
  ]);
  return json({
    total: total.n,
    people: results.map((w) => ({
      firstName: w.first_name,
      lastName: w.last_name,
      email: w.email,
      joinedAt: msToIso(w.created_at),
      // pending | approved | joined | declined, or null when they never applied to test
      beta: w.beta_id ? (w.beta_redeemed ? "joined" : w.beta_status) : null,
      accountId: w.account_id || null,
    })),
  });
}

async function auditLog(env, url) {
  const limit = Math.min(Number(url.searchParams.get("limit")) || 100, 500);
  const { results } = await env.DB.prepare(
    `SELECT l.*, a.first_name || ' ' || a.last_name AS actor_name
     FROM audit_log l LEFT JOIN users a ON a.public_id = l.actor_id
     ORDER BY l.created_at DESC LIMIT ?`,
  )
    .bind(limit)
    .all();
  return json({ events: results.map(eventRow) });
}

export async function handleAdmin(request, env, url, ctx, admin) {
  if (admin.role !== "admin" || admin.impersonatorId) return json({ error: "Admins only." }, 403);

  const [, , resource, pid, action = ""] = url.pathname.split("/").filter(Boolean); // api/admin/<resource>/<id>/<action>
  const method = request.method;

  if (resource === "users" && !pid && method === "GET") return searchUsers(env, url);
  if (resource === "audit" && !pid && method === "GET") return auditLog(env, url);
  if (resource === "waitlist" && !pid && method === "GET") return waitlist(env, url);
  if (resource === "beta") return handleBetaAdmin(request, env, url, ctx, admin, pid, action);
  if (resource !== "users" || !pid || !UUID_RE.test(pid)) return json({ error: "Not found." }, 404);

  const target = await env.DB.prepare("SELECT * FROM users WHERE public_id = ?").bind(pid).first();
  if (!target) return json({ error: "That account doesn't exist." }, 404);

  const body = method === "POST" ? await request.json().catch(() => ({})) : {};
  const log = (name, details) => audit(env, request, { actor: admin, action: `admin.${name}`, target: target.public_id, details });
  const protectedAccount =
    target.id === admin.id ? "You can't do this to your own account from the admin panel." :
    target.role === "admin" ? "That's an admin account. Remove its admin role first." : null;

  switch (`${method} ${action}`) {
    case "GET ":
      return userDetail(env, request, admin, target);

    case "POST password-reset": {
      const result = await sendResetLink(env, target.email, appUrl(env, url), { ignoreLimit: true });
      await log("password_reset", { result });
      if (result === "suspended") return json({ error: "The account is suspended. Unsuspend it first." }, 409);
      return json({ ok: true, message: `Sent a password reset link to ${target.email}.` });
    }

    case "POST sign-out": {
      const { meta } = await env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND impersonator_id IS NULL")
        .bind(target.id)
        .run();
      await log("sign_out", { sessions: meta.changes });
      return json({ ok: true, message: `Signed out of ${meta.changes} ${meta.changes === 1 ? "session" : "sessions"}.` });
    }

    case "POST email": {
      const email = normalizeEmail(body.email);
      if (!validEmail(email)) return json({ error: "Enter a valid email address." }, 400);
      if (email === target.email) return json({ error: "That's already their email." }, 400);
      if (await env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(email).first()) {
        return json({ error: "Another account already uses that email." }, 409);
      }
      await log("email_change", {});
      await env.DB.batch([
        env.DB.prepare("UPDATE users SET email = ? WHERE id = ?").bind(email, target.id),
        // Reset links sent to the old address stop working.
        env.DB.prepare("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(Date.now(), target.id),
      ]);
      // Tell the old address, so a change the owner didn't ask for doesn't go unnoticed.
      await queueEmail(env, ctx, {
        to: target.email,
        template: "email_changed",
        data: { firstName: target.first_name, newEmail: email },
      }).catch((e) => console.error("email changed email:", e));
      return json({ ok: true, message: `Email changed to ${email}.` });
    }

    case "POST suspend": {
      if (protectedAccount) return json({ error: protectedAccount }, 403);
      const reason = String(body.reason || "").replace(/\s+/g, " ").trim().slice(0, 200);
      if (!reason) return json({ error: "Add a short reason. It's saved in the audit log." }, 400);
      await log("suspend", { reason });
      await env.DB.batch([
        env.DB.prepare("UPDATE users SET status = 'suspended', status_reason = ? WHERE id = ?").bind(reason, target.id),
        env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND impersonator_id IS NULL").bind(target.id),
      ]);
      return json({ ok: true, message: "Account suspended and signed out everywhere." });
    }

    case "POST unsuspend": {
      await log("unsuspend", {});
      await env.DB.prepare("UPDATE users SET status = 'active', status_reason = '' WHERE id = ?").bind(target.id).run();
      return json({ ok: true, message: "Account is active again." });
    }

    case "GET export": {
      const data = await collectUserData(env, { id: target.id, publicId: target.public_id });
      await log("export", {});
      return exportResponse(data, target.public_id);
    }

    case "POST delete": {
      if (protectedAccount) return json({ error: protectedAccount }, 403);
      if (normalizeEmail(body.confirm) !== target.email) {
        return json({ error: "Type the account's email exactly to confirm." }, 400);
      }
      await log("delete", {});
      await queueEmail(env, ctx, { to: target.email, template: "account_deleted", data: { firstName: target.first_name } })
        .catch((e) => console.error("account deleted email:", e));
      await deleteUserData(env, target.id);
      return json({ ok: true, message: "Account and all its data deleted." });
    }

    case "POST beta":
      return setAccountBeta(env, request, admin, target, !!body.on);

    case "POST view-as": {
      if (protectedAccount) return json({ error: protectedAccount }, 403);
      return startViewAs(env, request, admin, target);
    }
  }
  return json({ error: "Not found." }, 404);
}
