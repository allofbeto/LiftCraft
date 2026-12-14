// Response hardening, cross-site request blocking, rate limits and the audit log.

import { json, clientIp } from "./util.js";

// The browser may only load code from this site. Exercise photos come from jsDelivr.
// Inline styles stay allowed because the UI sets a few style attributes from JavaScript.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://cdn.jsdelivr.net",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export function withSecurityHeaders(response, url) {
  const res = new Response(response.body, response);
  const h = res.headers;
  h.set("content-security-policy", CSP);
  h.set("x-content-type-options", "nosniff");
  h.set("x-frame-options", "DENY");
  h.set("referrer-policy", "strict-origin-when-cross-origin");
  h.set("permissions-policy", "camera=(self), microphone=(), geolocation=(self), payment=(), usb=()");
  h.set("cross-origin-opener-policy", "same-origin");
  if (url.protocol === "https:") h.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  if (url.pathname.startsWith("/api/")) h.set("cache-control", "no-store");
  return res;
}

// Defense in depth on top of SameSite cookies: a page on another site can't make
// state-changing API calls with a signed-in visitor's cookie.
export function rejectCrossSite(request, url) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return null;
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if ((site && site !== "same-origin" && site !== "none") || (origin && origin !== url.origin)) {
    return json({ error: "Cross-site request blocked." }, 403);
  }
  return null;
}

/* ---------- rate limits ---------- */
// One row per attempt. The nightly cleanup deletes rows older than a day.

export async function tooMany(env, key, limit, windowMs) {
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM throttles WHERE key = ? AND created_at > ?")
    .bind(key, Date.now() - windowMs)
    .first();
  return n >= limit;
}

export async function hit(env, ...keys) {
  const now = Date.now();
  await env.DB.batch(keys.map((k) => env.DB.prepare("INSERT INTO throttles (key, created_at) VALUES (?, ?)").bind(k, now)));
}

/* ---------- audit log ---------- */
// Records security-relevant events: every admin action, plus password, email, export and
// deletion events. Rows name accounts by public UUID only, so they hold no profile data
// and survive account deletion. Kept for one year.

export async function audit(env, request, { actor = null, action, target = null, details = {} }) {
  await env.DB.prepare(
    "INSERT INTO audit_log (created_at, actor_id, actor_role, action, target_id, details, ip) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(Date.now(), actor?.publicId ?? null, actor?.role ?? "", action, target, JSON.stringify(details), clientIp(request))
    .run();
}
