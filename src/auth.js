// Accounts, sessions, sign-in, password reset, and admin "view as" sessions.

import { queueEmail, enqueue, runJob } from "./jobs.js";
import { json, jsonWithCookies, toHex, fromHex, sha256, timingSafeEqual, randomToken, clientIp } from "./util.js";
import { audit, tooMany, hit } from "./security.js";
import { codeRequired, claimCode, releaseCode, attachCode } from "./beta.js";
import { startChallenge, finishChallenge } from "./mfa.js";

export { json, toHex };

const SESSION_DAYS = 14;
const ADMIN_SESSION_HOURS = 12; // sessions on the admin site are shorter
const VIEW_AS_MINUTES = 30;
const HANDOFF_SECONDS = 60;
const PBKDF2_ITERATIONS = 100000; // Workers caps PBKDF2 at 100k
const SEEN_EVERY_MS = 5 * 60e3; // "last active" is written at most this often
const MINUTE = 60e3;

export async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromHex(saltHex), iterations: PBKDF2_ITERATIONS },
    key,
    256,
  );
  return toHex(bits);
}

export async function passwordMatches(password, row) {
  // Hash even when there's no account so response time doesn't reveal which emails exist.
  const hash = await hashPassword(password, row ? row.password_salt : "00".repeat(16));
  return !!row && timingSafeEqual(hash, row.password_hash);
}

const newSalt = () => toHex(crypto.getRandomValues(new Uint8Array(16)));

/* ---------- cookies and sessions ---------- */

export function getCookie(request, name) {
  const match = (request.headers.get("cookie") || "").match(new RegExp(`(?:^|; )${name}=([^;]+)`));
  return match ? match[1] : null;
}

const cookie = (name, value, url, maxAgeSec) =>
  `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${url.protocol === "https:" ? "; Secure" : ""}`;
const clearCookie = (name) => `${name}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;

const userAgent = (request) => String(request.headers.get("user-agent") || "").slice(0, 200);

// `mfa` marks a session that passed the second sign-in step. Admin sessions without it don't count (see currentUser).
export async function createSession(env, request, userId, { impersonatorId = null, minutes = SESSION_DAYS * 1440, mfa = false } = {}) {
  const token = randomToken();
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at, user_agent, impersonator_id, mfa_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(await sha256(token), userId, now + minutes * MINUTE, now, now, userAgent(request), impersonatorId, mfa ? now : null)
    .run();
  return { token, cookie: cookie("session", token, new URL(request.url), minutes * 60) };
}

// The signed-in user, or null. `impersonatorId` is set when an admin is viewing as this user.
export async function currentUser(request, env, ctx, token = getCookie(request, "session")) {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const tokenHash = await sha256(token);
  const now = Date.now();
  const row = await env.DB.prepare(
    `SELECT u.id, u.public_id, u.email, u.first_name, u.last_name, u.role, u.status,
            u.squad_reactions, u.squad_meal_nudge, u.training_days, u.avatar_at, u.beta_since, s.impersonator_id, s.last_seen_at, s.mfa_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  )
    .bind(tokenHash, now)
    .first();
  if (!row) return null;
  if (row.status !== "active" && !row.impersonator_id) return null; // suspended
  // On the admin site a session counts only after the second step. This also covers sessions from
  // before MFA existed and accounts promoted to admin later. (Viewing as someone is the admin's own
  // MFA'd session.) The app doesn't ask admins for it: its sessions can't reach the admin API.
  if (row.role === "admin" && !row.impersonator_id && !row.mfa_at && isAdminHost(new URL(request.url))) return null;

  if (!row.last_seen_at || now - row.last_seen_at > SEEN_EVERY_MS) {
    const writes = [env.DB.prepare("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?").bind(now, tokenHash)];
    // An admin viewing the account doesn't count as the user being active.
    if (!row.impersonator_id) writes.push(env.DB.prepare("UPDATE users SET last_active_at = ? WHERE id = ?").bind(now, row.id));
    const done = env.DB.batch(writes).catch((e) => console.error("last seen:", e));
    if (ctx) ctx.waitUntil(done);
    else await done;
  }
  return {
    id: row.id, // internal; never sent to the browser
    publicId: row.public_id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    role: row.role,
    squad: squadSettings(row),
    avatarAt: row.avatar_at || 0,
    betaSince: row.beta_since,
    impersonatorId: row.impersonator_id,
  };
}

// The Torch Squad settings stored on the users row.
export const squadSettings = (row) => ({
  reactions: row.squad_reactions || "full",
  mealNudge: !!row.squad_meal_nudge,
  trainingDays: row.training_days || 3,
});

// What the browser gets to know about an account.
export const publicUser = (u) => ({
  id: u.publicId ?? u.public_id,
  email: u.email,
  firstName: u.firstName ?? u.first_name,
  lastName: u.lastName ?? u.last_name,
  role: u.role,
  squad: u.squad ?? squadSettings(u),
  avatarAt: u.avatarAt ?? u.avatar_at ?? 0, // when the profile picture last changed; 0 is none
  beta: !!(u.betaSince ?? u.beta_since), // beta testers get the feedback button
});

/* ---------- validation ---------- */

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const normalizeEmail = (v) => String(v || "").trim().toLowerCase();
export const validEmail = (email) => EMAIL_RE.test(email) && email.length <= 254;

// A tiny blocklist of the most-guessed passwords (NIST SP 800-63B: screen against
// commonly used values). A production app would check a larger corpus / HIBP range API.
const COMMON_PASSWORDS = new Set([
  "password", "password1", "password123", "12345678", "123456789", "1234567890",
  "qwerty123", "qwertyuiop", "11111111", "iloveyou", "admin123", "welcome1",
  "letmein1", "football", "baseball", "sunshine", "princess", "monkey123", "abc12345",
]);

// Collapse internal whitespace and strip control characters from a display name.
export const normalizeName = (v) => String(v || "").replace(/\s+/g, " ").replace(/[\x00-\x1f\x7f]/g, "").trim();

// Returns an error message, or null when the password is acceptable.
function passwordProblem(password, email) {
  if (password.length < 8) return "Password must be at least 8 characters.";
  if (password.length > 200) return "Password is too long.";
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return "That password is too common. Please choose a stronger one.";
  if (password.toLowerCase() === email || password.toLowerCase() === email.split("@")[0])
    return "Your password can't be your email address.";
  return null;
}

/* ---------- the app site and the admin site ---------- */
// Production: APP_URL (app.torchrep.com) and ADMIN_URL (admin.torchrep.com). The marketing site
// on torchrep.com is src/site.js.
// Local dev: localhost:<port> is the marketing site, app.localhost:<port> the app and admin.localhost:<port>
// the admin panel. Browsers resolve *.localhost to this machine.
// The request-origin fallback is safe on Workers because Cloudflare only routes your own hostnames here.

const isLocal = (url) => /(^|\.)localhost$/.test(url.hostname) || url.hostname === "127.0.0.1";
export const isAdminHost = (url) => url.hostname.startsWith("admin.");
const localBase = (url, sub) => `${url.protocol}//${sub}localhost${url.port ? `:${url.port}` : ""}`;
const trim = (s) => String(s || "").replace(/\/+$/, "");

export const appUrl = (env, url) =>
  isLocal(url) ? localBase(url, "app.") : trim(env.APP_URL) || (isAdminHost(url) ? "" : url.origin);
export const adminUrl = (env, url) => (isLocal(url) ? localBase(url, "admin.") : trim(env.ADMIN_URL));

/* ---------- sign up, log in, log out ---------- */

async function signup(request, env, url, ctx) {
  const body = await request.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  const firstName = normalizeName(body.firstName);
  const lastName = normalizeName(body.lastName);
  const password = String(body.password || "");

  if (!firstName || !lastName) return json({ error: "First and last name are required." }, 400);
  if (firstName.length > 60 || lastName.length > 60) return json({ error: "Name is too long." }, 400);
  if (!validEmail(email)) return json({ error: "Enter a valid email address." }, 400);
  const problem = passwordProblem(password, email);
  if (problem) return json({ error: problem }, 400);
  // FormData sends a checked box as "on"; API callers send true.
  if (!(body.terms === true || body.terms === "on")) {
    return json({ error: "Please agree to the Terms and Conditions to create an account." }, 400);
  }

  // Beta code: required while sign-up is invite-only, and honored whenever one is given.
  const rawCode = String(body.code || "").trim();
  if (!rawCode && codeRequired(env)) {
    return json({ error: "TorchRep is invite-only for now. Enter the beta code from your invite email, or join the waitlist at torchrep.com." }, 403);
  }
  let invite = null;
  if (rawCode) {
    const claim = await claimCode(env, request, rawCode);
    if (claim.error) return json({ error: claim.error }, claim.status);
    invite = claim.id;
  }

  const salt = newSalt();
  const hash = await hashPassword(password, salt);
  const publicId = crypto.randomUUID();

  let result;
  try {
    result = await env.DB.prepare(
      `INSERT INTO users (public_id, email, first_name, last_name, password_hash, password_salt, password_changed_at, last_active_at, beta_since, terms_accepted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(publicId, email, firstName, lastName, hash, salt, Date.now(), Date.now(), invite ? Date.now() : null, Date.now())
      .run();
  } catch (e) {
    if (invite) await releaseCode(env, invite); // the code wasn't used up after all
    if (String(e).includes("UNIQUE")) return json({ error: "An account with that email already exists." }, 409);
    throw e;
  }
  if (invite) await attachCode(env, invite, publicId);

  const { cookie: c } = await createSession(env, request, result.meta.last_row_id);
  await queueEmail(env, ctx, { to: email, template: "welcome", data: { firstName, appUrl: appUrl(env, url) } })
    .catch((e) => console.error("welcome email:", e)); // the account exists either way
  return json({ user: { id: publicId, email, firstName, lastName, role: "user", squad: squadSettings({}), beta: !!invite } }, 201, { "set-cookie": c });
}

const LOGIN_WINDOW = 15 * MINUTE;
const LOGIN_FAILS_PER_IP = 50;

// Account lockout (OWASP / NIST SP 800-63B): after MAX_FAILED_LOGINS wrong passwords in a row the
// account locks, for 15 minutes at first and twice as long for each lock after that, up to a day.
// It's temporary on purpose: a permanent lock would let anyone shut a stranger out. The owner is
// emailed, and a password reset (proof of the inbox) or an admin clears it.
const MAX_FAILED_LOGINS = 5;
const LOCK_BASE = 15 * MINUTE;
const LOCK_MAX = 24 * 60 * MINUTE;
const FAIL_MEMORY = 24 * 60 * MINUTE; // wrong passwords older than this stop counting
const lockFor = (lockCount) => Math.min(LOCK_MAX, LOCK_BASE * 2 ** Math.min(lockCount, 8));
// One message for a locked account, an unknown email and a busy address: it says nothing about
// whether the account exists, and doesn't reveal the lock's length or when it ends.
const LOCKED_MSG = "Too many failed sign-in attempts. Try again later, or reset your password.";
const lengthText = (ms) => (ms >= 60 * MINUTE ? `${Math.round(ms / (60 * MINUTE))} hour${ms >= 90 * MINUTE ? "s" : ""}` : `${Math.round(ms / MINUTE)} minutes`);

// Starts the lock once, even when several guesses arrive together: only the request that actually
// changes the row records it and sends the email.
async function lockAccount(env, request, url, ctx, row) {
  const now = Date.now();
  const ms = lockFor(row.lock_count);
  const r = await env.DB.prepare(
    "UPDATE users SET locked_until = ?, lock_count = lock_count + 1 WHERE id = ? AND (locked_until IS NULL OR locked_until <= ?)",
  ).bind(now + ms, row.id, now).run();
  if (r.meta.changes !== 1) return;
  await audit(env, request, { actor: { publicId: row.public_id, role: row.role }, action: "login.locked", target: row.public_id, details: { minutes: Math.round(ms / MINUTE) } })
    .catch((e) => console.error("lock audit:", e));
  await queueEmail(env, ctx, { to: row.email, template: "account_locked", data: { firstName: row.first_name, duration: lengthText(ms), appUrl: appUrl(env, url) } })
    .catch((e) => console.error("account locked email:", e));
}

async function login(request, env, url, ctx) {
  const body = await request.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  const password = String(body.password || "");
  const ipKey = `login-ip:${clientIp(request)}`;
  const emailKey = `login:${email}`;
  const now = Date.now();

  if (await tooMany(env, ipKey, LOGIN_FAILS_PER_IP, LOGIN_WINDOW)) return json({ error: LOCKED_MSG }, 429);

  const row = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
  if (!row) {
    // No such account: the same wall after the same number of tries, so a lock can't be used to find accounts.
    if (await tooMany(env, emailKey, MAX_FAILED_LOGINS, LOGIN_WINDOW)) return json({ error: LOCKED_MSG }, 429);
    await passwordMatches(password, null); // same work as a real check
    await hit(env, emailKey, ipKey);
    return json({ error: "Incorrect email or password." }, 401);
  }

  // Count this try before checking the password, so guesses sent in parallel can't get past the
  // limit. A locked account is refused here, even for the right password.
  const tries = await env.DB.prepare(
    `UPDATE users SET
       failed_logins = CASE WHEN last_attempt_at IS NULL OR last_attempt_at < ?1 OR (locked_until IS NOT NULL AND locked_until <= ?2) THEN 1 ELSE failed_logins + 1 END,
       last_attempt_at = ?2,
       locked_until = CASE WHEN locked_until <= ?2 THEN NULL ELSE locked_until END
     WHERE id = ?3 AND (locked_until IS NULL OR locked_until <= ?2)
     RETURNING failed_logins`,
  ).bind(now - FAIL_MEMORY, now, row.id).first();
  if (!tries) {
    await hit(env, ipKey);
    return json({ error: LOCKED_MSG }, 429);
  }
  if (tries.failed_logins > MAX_FAILED_LOGINS) {
    // Over the limit before the lock landed (parallel tries): lock it, and don't check this one.
    await lockAccount(env, request, url, ctx, row);
    return json({ error: LOCKED_MSG }, 429);
  }

  if (!(await passwordMatches(password, row))) {
    await hit(env, ipKey);
    if (tries.failed_logins >= MAX_FAILED_LOGINS) await lockAccount(env, request, url, ctx, row);
    return json({ error: "Incorrect email or password." }, 401);
  }
  if (tries.failed_logins > 1 || row.lock_count) {
    await env.DB.prepare("UPDATE users SET failed_logins = 0, lock_count = 0, last_attempt_at = NULL WHERE id = ?").bind(row.id).run();
  }
  if (row.status !== "active") {
    return json({ error: "This account is suspended. Contact support if you think this is a mistake." }, 403);
  }
  const admin = isAdminHost(url);
  if (admin && row.role !== "admin") return json({ error: "Only admin accounts can sign in here." }, 403);

  // Signing in to the admin site takes the authenticator step instead of a session (src/mfa.js).
  // On the app an admin signs in like anyone else; that session can't be used on the admin site.
  if (admin) {
    const started = await startChallenge(env, row, admin);
    if (started.error) return json({ error: started.error }, started.status);
    return json({ mfa: started.mfa });
  }

  const { cookie: c } = await createSession(env, request, row.id, admin ? { minutes: ADMIN_SESSION_HOURS * 60 } : {});
  return json({ user: publicUser(row) }, 200, { "set-cookie": c });
}

async function loginMfa(request, env) {
  const body = await request.json().catch(() => ({}));
  const r = await finishChallenge(request, env, body);
  if (r.error) return json({ error: r.error, expired: !!r.expired }, r.status);
  const { cookie: c } = await createSession(env, request, r.user.id, {
    minutes: r.adminHost ? ADMIN_SESSION_HOURS * 60 : SESSION_DAYS * 1440,
    mfa: true,
  });
  const extra = r.recoveryCodes ? { recoveryCodes: r.recoveryCodes } : r.recoveryLeft !== undefined ? { recoveryLeft: r.recoveryLeft } : {};
  return json({ user: publicUser(r.user), ...extra }, 200, { "set-cookie": c });
}

async function logout(request, env, url) {
  const token = getCookie(request, "session");
  if (token) {
    const s = await env.DB.prepare("SELECT impersonator_id FROM sessions WHERE token_hash = ?").bind(await sha256(token)).first();
    if (s?.impersonator_id) return stopViewAs(request, env, url);
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  }
  return jsonWithCookies({ ok: true }, [clearCookie("session"), clearCookie("admin_session")]);
}

async function me(request, env, url, ctx) {
  let user = await currentUser(request, env, ctx);
  let restored = null;
  // A "view as" session that ran out drops the admin back into their own account.
  if (!user && getCookie(request, "admin_session")) {
    const adminToken = getCookie(request, "admin_session");
    user = await currentUser(request, env, ctx, adminToken);
    if (user) restored = [cookie("session", adminToken, url, SESSION_DAYS * 86400), clearCookie("admin_session")];
  }
  if (!user) return json({ error: "Not signed in." }, 401);

  let viewAs = null;
  if (user.impersonatorId) {
    const admin = await env.DB.prepare("SELECT first_name, last_name FROM users WHERE id = ?").bind(user.impersonatorId).first();
    viewAs = {
      admin: admin ? `${admin.first_name} ${admin.last_name}` : "An admin",
      returnTo: `${adminUrl(env, url)}/#/user/${user.publicId}`,
    };
  }
  const links = user.role === "admin" && !viewAs ? { adminUrl: adminUrl(env, url) || null, appUrl: appUrl(env, url) || null } : {};
  const data = { user: { ...publicUser(user), viewAs, ...links } };
  return restored ? jsonWithCookies(data, restored) : json(data);
}

/* ---------- password reset ---------- */

const RESET_MINUTES = 30;
const RESETS_PER_HOUR = 3; // per account; protects the inbox owner and the email quota
const FORGOTS_PER_IP_HOUR = 10;
const BAD_RESET_LINK = "This reset link is invalid or has expired. Request a new one.";

// Always gives the same answer, and does the work after responding, so neither the reply
// nor its timing reveals whether an account exists.
async function forgotPassword(request, env, url, ctx) {
  const body = await request.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  if (!validEmail(email)) return json({ error: "Enter a valid email address." }, 400);
  const ipKey = `forgot-ip:${clientIp(request)}`;
  if (await tooMany(env, ipKey, FORGOTS_PER_IP_HOUR, 60 * MINUTE)) {
    return json({ error: "Too many requests. Try again in an hour." }, 429);
  }
  await hit(env, ipKey);
  ctx.waitUntil(sendResetLink(env, email, appUrl(env, url)).catch((e) => console.error("password reset:", e)));
  return json({ ok: true, message: "If an account exists for that email, we've sent a link to reset your password." });
}

// Returns "sent", "limited", "suspended" or "no-account". Admins may skip the hourly limit.
export async function sendResetLink(env, email, base, { ignoreLimit = false } = {}) {
  const user = await env.DB.prepare("SELECT id, first_name, status FROM users WHERE email = ?").bind(email).first();
  if (!user) return "no-account";
  if (user.status !== "active") return "suspended";

  const now = Date.now();
  if (!ignoreLimit) {
    const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ? AND created_at > ?")
      .bind(user.id, now - 60 * MINUTE)
      .first();
    if (n >= RESETS_PER_HOUR) {
      console.warn(`password reset: rate limit hit for user ${user.id}`);
      return "limited";
    }
  }

  const token = randomToken();
  const expiresAt = now + RESET_MINUTES * MINUTE;
  await env.DB.prepare("INSERT INTO password_resets (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256(token), user.id, now, expiresAt)
    .run();

  // The token rides in the URL fragment, which browsers never send to servers or in Referer headers.
  const link = `${base}/#reset=${token}`;
  const id = await enqueue(
    env,
    "email",
    { to: email, template: "password_reset", data: { firstName: user.first_name, link, minutes: RESET_MINUTES } },
    { expiresAt }, // no point retrying past the link's lifetime
  );
  await runJob(env, id);
  return "sent";
}

async function resetPassword(request, env, url, ctx) {
  const body = await request.json().catch(() => ({}));
  const token = String(body.token || "");
  const password = String(body.password || "");
  if (!/^[0-9a-f]{64}$/.test(token)) return json({ error: BAD_RESET_LINK }, 400);

  const tokenHash = await sha256(token);
  const now = Date.now();
  const row = await env.DB.prepare(
    `SELECT u.* FROM password_resets r JOIN users u ON u.id = r.user_id
     WHERE r.token_hash = ? AND r.used_at IS NULL AND r.expires_at > ?`,
  )
    .bind(tokenHash, now)
    .first();
  if (!row || row.status !== "active") return json({ error: BAD_RESET_LINK }, 400);

  // Check the password before using up the link, so a weak choice doesn't burn it.
  const problem = passwordProblem(password, row.email);
  if (problem) return json({ error: problem }, 400);

  // Claim the link atomically so two submissions can't both succeed.
  const claimed = await env.DB.prepare(
    "UPDATE password_resets SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?",
  )
    .bind(now, tokenHash, now)
    .run();
  if (claimed.meta.changes !== 1) return json({ error: BAD_RESET_LINK }, 400);

  const salt = newSalt();
  const hash = await hashPassword(password, salt);
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET password_hash = ?, password_salt = ?, password_changed_at = ?, failed_logins = 0, lock_count = 0, locked_until = NULL, last_attempt_at = NULL WHERE id = ?")
      .bind(hash, salt, now, row.id),
    // Any other outstanding links stop working, and every existing session is signed out.
    env.DB.prepare("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(now, row.id),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(row.id),
  ]);
  await audit(env, request, { actor: { publicId: row.public_id, role: row.role }, action: "password.reset", target: row.public_id });

  await queueEmail(env, ctx, {
    to: row.email,
    template: "password_changed",
    data: { firstName: row.first_name, appUrl: appUrl(env, url) },
  }).catch((e) => console.error("password changed email:", e));
  // An admin signs in again afterwards, so the authenticator step can't be skipped.
  if (row.role === "admin") return json({ ok: true, signIn: true });
  const { cookie: c } = await createSession(env, request, row.id);
  return json({ user: publicUser(row) }, 200, { "set-cookie": c });
}

/* ---------- admin "view as" ---------- */
// 1. On the admin site, startViewAs makes a one-time code (60 seconds) and returns an app link
//    carrying it in the URL fragment, which never reaches servers or logs.
// 2. The app posts the code to /api/view-as/begin, which trades it for a 30-minute read-only
//    session as the user. Any session already open in that browser on the app site is parked in
//    the admin_session cookie and restored on exit (or when the view-as session runs out).

export async function startViewAs(env, request, admin, target) {
  const url = new URL(request.url);
  const base = appUrl(env, url);
  if (!base) return json({ error: "APP_URL isn't configured." }, 500);
  const token = randomToken();
  await env.DB.prepare("INSERT INTO view_as_handoffs (token_hash, admin_id, user_id, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256(token), admin.id, target.id, Date.now() + HANDOFF_SECONDS * 1000)
    .run();
  await audit(env, request, {
    actor: admin,
    action: "admin.view_as.start",
    target: target.public_id,
    details: { minutes: VIEW_AS_MINUTES },
  });
  return json({ ok: true, url: `${base}/#view-as=${token}` });
}

async function beginViewAs(request, env, url) {
  const body = await request.json().catch(() => ({}));
  const token = String(body.token || "");
  const bad = json({ error: "That view-as link has expired. Start again from the admin panel." }, 400);
  if (!/^[0-9a-f]{64}$/.test(token)) return bad;
  // Deleting it is what makes the code single-use.
  const handoff = await env.DB.prepare(
    "DELETE FROM view_as_handoffs WHERE token_hash = ? AND expires_at > ? RETURNING admin_id, user_id",
  )
    .bind(await sha256(token), Date.now())
    .first();
  if (!handoff) return bad;
  const admin = await env.DB.prepare("SELECT role FROM users WHERE id = ?").bind(handoff.admin_id).first();
  if (admin?.role !== "admin") return bad;

  const { cookie: c } = await createSession(env, request, handoff.user_id, { impersonatorId: handoff.admin_id, minutes: VIEW_AS_MINUTES });
  const cookies = [c];
  const existing = getCookie(request, "session");
  if (existing && (await currentUser(request, env, null, existing))?.impersonatorId == null) {
    cookies.push(cookie("admin_session", existing, url, SESSION_DAYS * 86400));
  }
  return jsonWithCookies({ ok: true }, cookies);
}

async function stopViewAs(request, env, url) {
  const token = getCookie(request, "session");
  const adminToken = getCookie(request, "admin_session");
  if (token) {
    const tokenHash = await sha256(token);
    const s = await env.DB.prepare(
      `SELECT s.impersonator_id, u.public_id AS target, a.public_id AS admin_id, a.role AS admin_role
       FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN users a ON a.id = s.impersonator_id
       WHERE s.token_hash = ?`,
    )
      .bind(tokenHash)
      .first();
    if (s?.impersonator_id) {
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
      await audit(env, request, {
        actor: { publicId: s.admin_id, role: s.admin_role },
        action: "admin.view_as.end",
        target: s.target,
      });
    }
  }
  return jsonWithCookies({ ok: true, adminUrl: adminUrl(env, url) || null }, [
    adminToken ? cookie("session", adminToken, url, SESSION_DAYS * 86400) : clearCookie("session"),
    clearCookie("admin_session"),
  ]);
}

/* ---------- routes ---------- */

// Handles the routes that work without a signed-in user. Returns null for anything else.
// The admin site only offers log in, log out and "who am I".
export async function handleAuth(request, env, url, ctx) {
  const route = `${request.method} ${url.pathname}`;
  switch (route) {
    case "POST /api/login":
      return login(request, env, url, ctx);
    case "POST /api/login/mfa":
      return loginMfa(request, env);
    case "POST /api/logout":
      return logout(request, env, url);
    case "GET /api/me":
      return me(request, env, url, ctx);
  }
  if (isAdminHost(url)) return null;
  switch (route) {
    case "POST /api/signup":
      return signup(request, env, url, ctx);
    case "POST /api/password/forgot":
      return forgotPassword(request, env, url, ctx);
    case "POST /api/password/reset":
      return resetPassword(request, env, url, ctx);
    case "POST /api/view-as/begin":
      return beginViewAs(request, env, url);
    case "POST /api/view-as/stop":
      return stopViewAs(request, env, url);
  }
  return null;
}
