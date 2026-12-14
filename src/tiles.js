// Map tiles for the Atlas, fetched for signed-in users only and passed on from the tile provider.
// The provider's key is a secret that stays on the server (MAPTILER_KEY), and the provider only ever sees this Worker,
// never a person's IP address or which area they are looking at. Routes are not involved at all: they are drawn on the device.
import { json } from "./auth.js";
import { tooMany, hit } from "./security.js";

const STYLES = { light: "streets-v2", dark: "streets-v2-dark" }; // chosen by the app's theme; only these two can be asked for
const MIN_Z = 3, MAX_Z = 17;
const UPSTREAM_PER_HOUR = 800; // tiles this user can pull from the provider per hour (cache hits are free)

export async function handleTiles(request, env, url, ctx, user) {
  if (request.method !== "GET") return json({ error: "Not found." }, 404);
  const on = Boolean(env.MAPTILER_KEY);
  if (url.pathname === "/api/tiles/status") return noStore(json({ on }));
  // Only whole numbers in range reach the provider URL, so this can never be pointed at anything else.
  const m = url.pathname.match(/^\/api\/tiles\/(\d{1,2})\/(\d{1,6})\/(\d{1,6})\.png$/);
  if (!m) return json({ error: "Not found." }, 404);
  const z = Number(m[1]), x = Number(m[2]), y = Number(m[3]), STYLE = STYLES[url.searchParams.get("s")] || STYLES.light;
  if (z < MIN_Z || z > MAX_Z || x >= 2 ** z || y >= 2 ** z) return json({ error: "Bad tile." }, 400);
  if (!on) return json({ error: "The real map isn't set up." }, 404);

  const cache = caches.default, key = new Request(`https://tiles.invalid/${STYLE}/${z}/${x}/${y}.png`);
  const cached = await cache.match(key);
  if (cached) return tileOut(cached.body, cached.headers.get("content-type"));

  if (await tooMany(env, `tiles:${user.id}`, UPSTREAM_PER_HOUR, 3600_000)) return json({ error: "Too many map tiles. Try again later." }, 429);
  await hit(env, `tiles:${user.id}`);
  let up;
  try {
    up = await fetch(`https://api.maptiler.com/maps/${STYLE}/256/${z}/${x}/${y}.png?key=${encodeURIComponent(env.MAPTILER_KEY)}`, { headers: { accept: "image/png", "user-agent": "TorchRepTiles/1" } });
  } catch { return json({ error: "Map unavailable." }, 502); }
  const type = up.headers.get("content-type") || "";
  if (!up.ok || !type.startsWith("image/")) return json({ error: "Map unavailable." }, 502); // never pass the provider's error (or key) along
  const body = await up.arrayBuffer();
  ctx.waitUntil(cache.put(key, new Response(body, { headers: { "content-type": type, "cache-control": "public, max-age=604800" } })));
  return tileOut(body, type);
}

const noStore = (res) => { res.headers.set("cache-control", "no-store"); return res; };
const tileOut = (body, type) => new Response(body, { headers: { "content-type": type || "image/png", "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } });
