// Platform news: what's new in TorchRep, written by an admin.
//   GET  /api/news                 the posts live right now, newest first, each with whether this user has seen it
//   POST /api/news/seen { ids }    this user has had them opened (so they don't pop open again)
//   GET/POST/DELETE /api/admin/news[/:id]   list, publish, stop or resume broadcasting, delete (admin site only)

import { json, msToIso } from "./util.js";
import { audit } from "./security.js";

const LIVE = "stopped_at IS NULL AND (ends_at IS NULL OR ends_at > ?)";
const MAX_TITLE = 80;
const MAX_BODY = 1500;

export async function handleNews(request, env, url, user) {
  const sub = url.pathname.split("/").filter(Boolean)[2];
  if (!sub && request.method === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT n.id, n.title, n.body, n.created_at, s.seen_at FROM news n
       LEFT JOIN news_seen s ON s.news_id = n.id AND s.user_id = ?
       WHERE ${LIVE} ORDER BY n.created_at DESC, n.id DESC LIMIT 10`
    ).bind(user.id, Date.now()).all();
    return json({ news: results.map((n) => ({ id: n.id, title: n.title, body: n.body, at: msToIso(n.created_at), seen: !!n.seen_at })) });
  }
  if (sub === "seen" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter(Number.isInteger).slice(0, 20);
    if (ids.length) {
      await env.DB.batch(ids.map((id) =>
        env.DB.prepare("INSERT OR IGNORE INTO news_seen (user_id, news_id, seen_at) SELECT ?, id, ? FROM news WHERE id = ?").bind(user.id, Date.now(), id)));
    }
    return json({ ok: true });
  }
  return json({ error: "Not found." }, 404);
}

const adminRow = (n, now) => ({
  id: n.id,
  title: n.title,
  body: n.body,
  createdAt: msToIso(n.created_at),
  endsAt: msToIso(n.ends_at),
  stoppedAt: msToIso(n.stopped_at),
  live: !n.stopped_at && (!n.ends_at || n.ends_at > now),
  seen: n.seen || 0,
});

export async function handleNewsAdmin(request, env, admin, id) {
  const method = request.method;
  const now = Date.now();
  if (!id) {
    if (method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT n.*, (SELECT COUNT(*) FROM news_seen s WHERE s.news_id = n.id) AS seen FROM news n ORDER BY n.created_at DESC, n.id DESC LIMIT 100"
      ).all();
      return json({ news: results.map((n) => adminRow(n, now)) });
    }
    if (method !== "POST") return json({ error: "Not found." }, 404);
    const body = await request.json().catch(() => ({}));
    const title = String(body.title || "").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
    const text = String(body.body || "").replace(/\r\n?/g, "\n").trim().slice(0, MAX_BODY);
    if (!title || !text) return json({ error: "Give the post a title and a message." }, 400);
    let endsAt = null;
    if (body.endsAt) {
      endsAt = Date.parse(body.endsAt);
      if (!Number.isFinite(endsAt) || endsAt <= now) return json({ error: "The end time has to be in the future." }, 400);
    }
    const { meta } = await env.DB.prepare("INSERT INTO news (title, body, created_at, ends_at) VALUES (?, ?, ?, ?)").bind(title, text, now, endsAt).run();
    await audit(env, request, { actor: admin, action: "admin.news_publish", details: { news: meta.last_row_id, title } });
    return json({ ok: true, id: meta.last_row_id }, 201);
  }
  const row = await env.DB.prepare("SELECT * FROM news WHERE id = ?").bind(Number(id) || 0).first();
  if (!row) return json({ error: "That post is gone." }, 404);
  if (method === "DELETE") {
    await env.DB.prepare("DELETE FROM news WHERE id = ?").bind(row.id).run();
    await audit(env, request, { actor: admin, action: "admin.news_delete", details: { news: row.id, title: row.title } });
    return json({ ok: true });
  }
  if (method !== "POST") return json({ error: "Not found." }, 404);
  const body = await request.json().catch(() => ({}));
  if (typeof body.live !== "boolean") return json({ error: "Nothing to change." }, 400);
  // Stopping keeps the post; broadcasting again clears the stop and any end time that has passed.
  await env.DB.prepare("UPDATE news SET stopped_at = ?, ends_at = CASE WHEN ? THEN NULL ELSE ends_at END WHERE id = ?")
    .bind(body.live ? null : now, body.live ? 1 : 0, row.id).run();
  await audit(env, request, { actor: admin, action: body.live ? "admin.news_resume" : "admin.news_stop", details: { news: row.id, title: row.title } });
  return json({ ok: true });
}
