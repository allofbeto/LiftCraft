// Feedback from beta testers (the button in the app), and the admin inbox for it.
//   POST /api/feedback               a beta tester sends a bug, idea or note; the owner (WAITLIST_TO) is emailed
//   GET/POST/DELETE /api/admin/feedback[/:id]   list, mark done, tag, delete; GET one for its
//                                    screenshot (admin site only)

import { json, msToIso } from "./util.js";
import { audit, tooMany, hit } from "./security.js";
import { queueEmail } from "./jobs.js";

const KINDS = ["bug", "idea", "other"];
const MAX_LENGTH = 2e3;
const PER_HOUR = 10;
const MAX_SHOT = 9e5; // characters, well inside what a database row holds
const SHOT = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;
export async function handleFeedback(request, env, ctx, user) {
  if (request.method !== "POST") return json({ error: "Not found." }, 404);
  if (!user.betaSince) return json({ error: "Feedback is open to beta testers only." }, 403);
  const body = await request.json().catch(() => ({}));
  const message = String(body.message || "").replace(/\r\n?/g, "\n").trim().slice(0, MAX_LENGTH);
  if (!message) return json({ error: "Write a few words first." }, 400);
  const kind = KINDS.includes(body.kind) ? body.kind : "other";
  const page = String(body.page || "").slice(0, 100);
  const device = (request.headers.get("user-agent") || "").slice(0, 300);
  const key = `feedback:${user.id}`;
  if (await tooMany(env, key, PER_HOUR, 60 * 60 * 1e3)) {
    return json({ error: "That's a lot of feedback. Please try again in an hour." }, 429);
  }
  await hit(env, key);
  const { meta } = await env.DB.prepare("INSERT INTO feedback (user_id, kind, message, page, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(user.id, kind, message, page, device, Date.now()).run();
  const shot = String(body.screenshot || "");
  if (shot.length <= MAX_SHOT && SHOT.test(shot)) {
    await env.DB.prepare("INSERT INTO feedback_shots (feedback_id, image) VALUES (?, ?)").bind(meta.last_row_id, shot).run()
      .catch((e) => console.error("feedback screenshot:", e));
  }
  const to = String(env.WAITLIST_TO || "").trim();
  if (to) {
    await queueEmail(env, ctx, {
      to,
      template: "feedback",
      data: { name: `${user.firstName} ${user.lastName}`.trim(), email: user.email, kind, message, page, device }
    }).catch((e) => console.error("feedback email:", e));
  }
  return json({ ok: true }, 201);
}
const NOTE_MAX = 1500;
const TOPIC_MAX = 60;
const MAX_TAGS = 8;
const cleanTags = (list) => [...new Set(list.map((t) => String(t).replace(/\s+/g, " ").trim().toLowerCase().slice(0, 24)).filter(Boolean))].slice(0, MAX_TAGS);
async function listFeedback(env) {
  const [list, testers] = await env.DB.batch([
    env.DB.prepare(
      `SELECT f.*, u.public_id, u.first_name, u.last_name, u.email,
              EXISTS (SELECT 1 FROM feedback_shots s WHERE s.feedback_id = f.id) AS has_shot
       FROM feedback f JOIN users u ON u.id = f.user_id
       ORDER BY f.id DESC LIMIT 500`
    ),
    // Every beta tester, including those who haven't sent anything, plus anyone else who has.
    env.DB.prepare(
      `SELECT u.public_id, u.first_name, u.last_name, u.beta_since IS NOT NULL AS beta,
              COUNT(f.id) AS total, COUNT(f.id) - COUNT(f.done_at) AS open, MAX(f.created_at) AS last_at
       FROM users u LEFT JOIN feedback f ON f.user_id = u.id
       GROUP BY u.id HAVING u.beta_since IS NOT NULL OR COUNT(f.id) > 0
       ORDER BY total DESC, last_at DESC, u.first_name`
    )
  ]);
  return json({
    feedback: list.results.map((f) => ({
      id: f.id,
      kind: f.kind,
      message: f.message,
      page: f.page,
      device: f.user_agent,
      sentAt: msToIso(f.created_at),
      doneAt: msToIso(f.done_at),
      tags: JSON.parse(f.tags),
      accountId: f.public_id,
      name: `${f.first_name} ${f.last_name}`.trim(),
      email: f.email,
      hasScreenshot: !!f.has_shot,
      reply: f.reply_note ? { note: f.reply_note, topic: f.reply_topic, at: msToIso(f.replied_at) } : null
    })),
    testers: testers.results.map((t) => ({
      accountId: t.public_id,
      name: `${t.first_name} ${t.last_name}`.trim(),
      beta: !!t.beta,
      total: t.total,
      open: t.open,
      lastAt: msToIso(t.last_at)
    }))
  });
}
export async function handleFeedbackAdmin(request, env, url, admin, id, ctx) {
  const method = request.method;
  if (!id) {
    if (method !== "GET") return json({ error: "Not found." }, 404);
    if (!url.searchParams.get("count")) return listFeedback(env);
    const { open } = await env.DB.prepare("SELECT COUNT(*) AS open FROM feedback WHERE done_at IS NULL").first();
    return json({ open });
  }
  const row = await env.DB.prepare(
    "SELECT f.id, f.kind, f.message, f.done_at, u.public_id, u.first_name, u.email FROM feedback f JOIN users u ON u.id = f.user_id WHERE f.id = ?"
  ).bind(Number(id) || 0).first();
  if (!row) return json({ error: "That feedback is gone." }, 404);
  const log = (action, details) => audit(env, request, { actor: admin, action: `admin.feedback_${action}`, target: row.public_id, details: details });
  if (method === "DELETE") {
    await env.DB.prepare("DELETE FROM feedback WHERE id = ?").bind(row.id).run();
    await log("delete", { feedback: row.id });
    return json({ ok: true });
  }
  if (method === "GET") {
    const shot = await env.DB.prepare("SELECT image FROM feedback_shots WHERE feedback_id = ?").bind(row.id).first();
    return shot ? json({ screenshot: shot.image }) : json({ error: "No screenshot." }, 404);
  }
  if (method !== "POST") return json({ error: "Not found." }, 404);
  const body = await request.json().catch(() => ({}));
  if (typeof body.done === "boolean") {
    await env.DB.prepare("UPDATE feedback SET done_at = ? WHERE id = ?").bind(body.done ? Date.now() : null, row.id).run();
    await log(body.done ? "done" : "reopen", { feedback: row.id });
    // Optional: tell the person what was done. A branded email, only when the owner wrote something.
    const note = String(body.note || "").replace(/\r\n?/g, "\n").trim().slice(0, NOTE_MAX);
    if (body.done && note) {
      const label = { bug: "your bug report", idea: "your idea" }[row.kind] || "your feedback";
      const topic = String(body.topic || "").replace(/\s+/g, " ").trim().slice(0, TOPIC_MAX) || label;
      try {
        await queueEmail(env, ctx, {
          to: row.email,
          template: "feedback_done",
          data: { firstName: row.first_name, topic, note, original: String(row.message).replace(/\s+/g, " ").trim().slice(0, 300), siteUrl: String(env.SITE_URL || "https://torchrep.com").replace(/\/+$/, "") },
        });
        await env.DB.prepare("UPDATE feedback SET reply_note = ?, reply_topic = ?, replied_at = ? WHERE id = ?").bind(note, topic, Date.now(), row.id).run();
        await log("replied", { feedback: row.id, topic });
      } catch (e) {
        console.error("feedback reply email:", e);
        return json({ ok: true, emailed: false, error: "Marked done, but the email couldn't be queued." });
      }
      return json({ ok: true, emailed: true });
    }
  }
  if (Array.isArray(body.tags)) {
    const tags = cleanTags(body.tags);
    await env.DB.prepare("UPDATE feedback SET tags = ? WHERE id = ?").bind(JSON.stringify(tags), row.id).run();
    await log("tags", { feedback: row.id, tags: tags.join(", ") });
  }
  return json({ ok: true });
}

