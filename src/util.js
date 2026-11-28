// Small helpers shared across the Worker.

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

// Like json(), but can set several cookies (a plain headers object only holds one set-cookie).
export function jsonWithCookies(data, cookies, status = 200) {
  const headers = new Headers({ "content-type": "application/json" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(JSON.stringify(data), { status, headers });
}

export const toHex = (buf) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const fromHex = (hex) =>
  new Uint8Array(hex.match(/.{2}/g).map((h) => parseInt(h, 16)));

export async function sha256(text) {
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

export function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// 256-bit random token as 64 hex characters (sessions, reset links).
export const randomToken = () => toHex(crypto.getRandomValues(new Uint8Array(32)));

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Cloudflare sets this to the visitor's real IP address.
export const clientIp = (request) => request.headers.get("cf-connecting-ip") || "";

// users.created_at is SQLite "YYYY-MM-DD HH:MM:SS" in UTC; send ISO 8601 to clients.
export const sqlTimeToIso = (s) => (s ? `${String(s).replace(" ", "T")}Z` : null);
export const msToIso = (ms) => (ms ? new Date(ms).toISOString() : null);
