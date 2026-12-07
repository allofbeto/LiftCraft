// Two-step sign-in for admin accounts: a 6-digit code from an authenticator app (TOTP, RFC 6238),
// with one-time recovery codes for a lost phone. Only accounts with role 'admin' use it.
//
//   MFA_ENCRYPTION_KEY  secret (wrangler secret put / .dev.vars): any long random string. Authenticator
//                       secrets are encrypted with it before they reach the database.
//
// Flow: /api/login checks the password and, for an admin, returns a short-lived challenge instead of a
// session. /api/login/mfa trades the challenge plus a code for the session. An admin who hasn't enrolled
// yet is shown a secret to add to their app, and the first valid code finishes enrollment.

import { toHex, sha256, randomToken } from "./util.js";
import { audit, tooMany, hit } from "./security.js";

const STEP_MS = 30_000;
const DIGITS = 6;
const CHALLENGE_MINUTES = 5; // entering a code
const SETUP_MINUTES = 20; // first time: they have to install an app and add the key
const MAX_ATTEMPTS_PER_CHALLENGE = 5;
const FAILS_PER_ACCOUNT = 10;
const FAIL_WINDOW = 15 * 60_000;
const RECOVERY_CODES = 8;
const ISSUER = "TorchRep";

/* ---------- base32 (RFC 4648) ---------- */

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes) {
  let bits = 0, value = 0, out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text) {
  let bits = 0, value = 0;
  const out = [];
  for (const ch of String(text).toUpperCase().replace(/[\s=-]/g, "")) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("bad base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/* ---------- TOTP ---------- */

async function hotp(secretBytes, counter) {
  const key = await crypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new ArrayBuffer(8);
  const view = new DataView(msg);
  view.setUint32(0, Math.floor(counter / 2 ** 32));
  view.setUint32(4, counter >>> 0);
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const o = h[19] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** DIGITS).padStart(DIGITS, "0");
}

// The step the code belongs to (this one, or one either side to allow for clock drift), or null.
// Steps at or before `lastStep` are refused, so a code works once.
export async function verifyTotp(secretBase32, code, lastStep = 0, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null;
  const secret = base32Decode(secretBase32);
  const current = Math.floor(now / STEP_MS);
  let found = null;
  for (const step of [current - 1, current, current + 1]) {
    // Check every window (no early exit) so timing doesn't reveal which one matched.
    const ok = (await hotp(secret, step)) === code;
    if (ok && step > lastStep) found = step;
  }
  return found;
}

export const newSecret = () => base32Encode(crypto.getRandomValues(new Uint8Array(20)));

export const otpauthUri = (email, secret) =>
  `otpauth://totp/${encodeURIComponent(ISSUER)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=${DIGITS}&period=30`;

/* ---------- encrypting the secret at rest ---------- */

async function aesKey(env) {
  const raw = String(env.MFA_ENCRYPTION_KEY || "");
  if (raw.length < 16) throw new Error("MFA_ENCRYPTION_KEY is not set (16+ characters).");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptSecret(env, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), new TextEncoder().encode(secret));
  return `${toHex(iv)}:${toHex(data)}`;
}

export async function decryptSecret(env, stored) {
  const [iv, data] = String(stored).split(":");
  const bytes = (hex) => new Uint8Array(hex.match(/.{2}/g).map((h) => parseInt(h, 16)));
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(iv) }, await aesKey(env), bytes(data));
  return new TextDecoder().decode(plain);
}

/* ---------- recovery codes ---------- */

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
const normalizeRecovery = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

function newRecoveryCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  const s = [...bytes].map((b) => CODE_CHARS[b % 32]).join("");
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

/* ---------- sign-in steps ---------- */

// Called by login() once the password is right and the account is an admin.
// Returns { error, status } or { mfa } for the browser.
export async function startChallenge(env, user, adminHost) {
  if (!String(env.MFA_ENCRYPTION_KEY || "") || String(env.MFA_ENCRYPTION_KEY).length < 16) {
    console.error("MFA_ENCRYPTION_KEY is not set; admin sign-in is blocked until it is.");
    return { error: "Admin sign-in isn't set up on this server yet (MFA_ENCRYPTION_KEY).", status: 500 };
  }
  const enrolled = !!user.mfa_secret;
  const pending = enrolled ? null : newSecret();
  const token = randomToken();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM mfa_challenges WHERE user_id = ?").bind(user.id), // one at a time
    env.DB.prepare(
      "INSERT INTO mfa_challenges (token_hash, user_id, pending_secret, admin_host, expires_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(await sha256(token), user.id, pending ? await encryptSecret(env, pending) : null, adminHost ? 1 : 0, Date.now() + (enrolled ? CHALLENGE_MINUTES : SETUP_MINUTES) * 60_000),
  ]);
  return {
    mfa: enrolled
      ? { challenge: token, mode: "verify" }
      : { challenge: token, mode: "setup", secret: pending, uri: otpauthUri(user.email, pending) },
  };
}

// POST /api/login/mfa  { challenge, code }.  Returns { error, status } or { user, adminHost, recoveryCodes?, recoveryLeft? }.
export async function finishChallenge(request, env, body) {
  const bad = { error: "That sign-in expired. Go back and sign in again.", status: 401, expired: true };
  const token = String(body.challenge || "");
  if (!/^[0-9a-f]{64}$/.test(token)) return bad;
  const tokenHash = await sha256(token);
  const now = Date.now();

  // Count the attempt before checking it, so parallel guesses can't beat the limit.
  const ch = await env.DB.prepare(
    "UPDATE mfa_challenges SET attempts = attempts + 1 WHERE token_hash = ? AND expires_at > ? RETURNING user_id, pending_secret, admin_host, attempts",
  ).bind(tokenHash, now).first();
  if (!ch) return bad;
  if (ch.attempts > MAX_ATTEMPTS_PER_CHALLENGE) {
    await env.DB.prepare("DELETE FROM mfa_challenges WHERE token_hash = ?").bind(tokenHash).run();
    return { error: "Too many wrong codes. Sign in again.", status: 429 };
  }

  const user = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(ch.user_id).first();
  if (!user || user.role !== "admin" || user.status !== "active") return bad;

  const key = `mfa:${user.id}`;
  if (await tooMany(env, key, FAILS_PER_ACCOUNT, FAIL_WINDOW)) {
    return { error: "Too many wrong codes. Wait 15 minutes and try again.", status: 429 };
  }
  const actor = { publicId: user.public_id, role: user.role };
  const fail = async (why) => {
    await hit(env, key);
    await audit(env, request, { actor, action: "mfa.failed", target: user.public_id, details: { why } });
    return { error: "That code isn't right. Check the code and try again.", status: 401 };
  };
  const code = String(body.code || "").trim();
  const done = () => env.DB.prepare("DELETE FROM mfa_challenges WHERE token_hash = ?").bind(tokenHash);

  // Enrolling: the first valid code from the new secret turns MFA on.
  if (ch.pending_secret) {
    const secret = await decryptSecret(env, ch.pending_secret);
    const step = await verifyTotp(secret, code, 0);
    if (step === null) return fail("setup");
    const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
    const enroll = await env.DB.prepare(
      "UPDATE users SET mfa_secret = ?, mfa_enabled_at = ?, mfa_last_step = ? WHERE id = ? AND mfa_secret IS NULL",
    ).bind(await encryptSecret(env, secret), now, step, user.id).run();
    if (enroll.meta.changes !== 1) return bad; // enrolled in another tab first
    await env.DB.batch([
      env.DB.prepare("DELETE FROM mfa_recovery_codes WHERE user_id = ?").bind(user.id),
      ...(await Promise.all(codes.map(async (c) =>
        env.DB.prepare("INSERT INTO mfa_recovery_codes (user_id, code_hash) VALUES (?, ?)").bind(user.id, await sha256(normalizeRecovery(c))),
      ))),
      done(),
    ]);
    await audit(env, request, { actor, action: "mfa.enroll", target: user.public_id });
    return { user, adminHost: !!ch.admin_host, recoveryCodes: codes };
  }

  // Signing in: an authenticator code, or a recovery code.
  if (/^\d{6}$/.test(code)) {
    const secret = await decryptSecret(env, user.mfa_secret);
    const step = await verifyTotp(secret, code, user.mfa_last_step);
    if (step === null) return fail("code");
    // Moving the last-used step forward is what makes the code single-use, even across parallel requests.
    const used = await env.DB.prepare("UPDATE users SET mfa_last_step = ? WHERE id = ? AND mfa_last_step < ?").bind(step, user.id, step).run();
    if (used.meta.changes !== 1) return fail("replay");
    await done().run();
    await audit(env, request, { actor, action: "mfa.login", target: user.public_id });
    return { user, adminHost: !!ch.admin_host };
  }

  const recovery = normalizeRecovery(code);
  if (recovery.length !== 10) return fail("format");
  const spent = await env.DB.prepare(
    "UPDATE mfa_recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL",
  ).bind(now, user.id, await sha256(recovery)).run();
  if (spent.meta.changes !== 1) return fail("recovery");
  await done().run();
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM mfa_recovery_codes WHERE user_id = ? AND used_at IS NULL").bind(user.id).first();
  await audit(env, request, { actor, action: "mfa.recovery_used", target: user.public_id, details: { left: n } });
  return { user, adminHost: !!ch.admin_host, recoveryLeft: n };
}
