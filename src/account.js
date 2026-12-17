// A user's own data: download it all (GDPR/CCPA access and portability) or delete the
// account and everything in it (erasure; also required by Apple for in-app sign-up).
// Used by the Profile page and by admins acting on a user's request.

import { json, jsonWithCookies, msToIso, sqlTimeToIso } from "./util.js";
import { passwordMatches } from "./auth.js";
import { audit, tooMany, hit } from "./security.js";
import { queueEmail } from "./jobs.js";

const dropUserId = (rows) => rows.map(({ user_id, ...r }) => r);

export async function collectUserData(env, user) {
  const q = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  const id = user.id;
  const [account, goals, folders, exercises, sets, notes, meals, recipes, ingredients, body, coach, reviews, trophyRows, friendRows, feedRows, water, puzzles, scans, foods, reports, sessions, activity, feedback, routes] =
    (await env.DB.batch([
      q(`SELECT public_id, email, first_name, last_name, created_at, last_active_at, password_changed_at, coach_profile FROM users WHERE id = ?`, id),
      q("SELECT * FROM user_goals WHERE user_id = ?", id),
      q("SELECT id, parent_id, name, color, position, weekdays, created_at FROM folders WHERE user_id = ?", id),
      q("SELECT * FROM exercises WHERE user_id = ?", id),
      q("SELECT * FROM sets WHERE user_id = ? ORDER BY day, logged_at, id", id),
      q("SELECT * FROM day_notes WHERE user_id = ?", id),
      q("SELECT * FROM meal_items WHERE user_id = ?", id),
      q("SELECT * FROM recipes WHERE user_id = ?", id),
      q("SELECT ri.* FROM recipe_ingredients ri JOIN recipes r ON r.id = ri.recipe_id WHERE r.user_id = ?", id),
      q("SELECT * FROM body_logs WHERE user_id = ?", id),
      q("SELECT id, status, answers, plan, source, created_at, started_at, ended_at FROM coach_plans WHERE user_id = ?", id),
      q("SELECT review, created_at FROM coach_reviews WHERE user_id = ? ORDER BY created_at", id),
      q("SELECT trophy, tier, earned_at FROM trophies WHERE user_id = ? ORDER BY earned_at", id),
      q("SELECT u.first_name, u.last_name, f.created_at FROM friendships f JOIN users u ON u.id = f.friend_id WHERE f.user_id = ?", id),
      q("SELECT kind, data, created_at FROM feed WHERE user_id = ? ORDER BY created_at", id),
      q("SELECT day, glasses FROM water_logs WHERE user_id = ? ORDER BY day", id),
      q("SELECT day, size, seconds, mistakes, created_at FROM puzzle_solves WHERE user_id = ? ORDER BY created_at", id),
      q("SELECT id, reading, created_at, used_at FROM label_scans WHERE user_id = ?", id),
      q(`SELECT f.name, f.brand, f.serving_label, f.serving_grams, f.kcal, f.protein, f.carbs, f.fat, s.verified
         FROM custom_food_scans s JOIN custom_foods f ON f.id = s.food_id WHERE s.user_id = ?`, id),
      q(`SELECT f.name, f.brand FROM custom_food_reports r JOIN custom_foods f ON f.id = r.food_id WHERE r.user_id = ?`, id),
      q(`SELECT created_at, last_seen_at, expires_at, user_agent FROM sessions
         WHERE user_id = ? AND impersonator_id IS NULL AND expires_at > ?`, id, Date.now()),
      q("SELECT created_at, action, actor_role FROM audit_log WHERE target_id = ? ORDER BY created_at", user.publicId),
      q("SELECT f.kind, f.message, f.page, f.created_at, s.image FROM feedback f LEFT JOIN feedback_shots s ON s.feedback_id = f.id WHERE f.user_id = ? ORDER BY f.created_at", id),
      q("SELECT set_id, points, created_at FROM set_routes WHERE user_id = ? ORDER BY set_id", id),
    ])).map((r) => r.results);

  const a = account[0];
  const byRecipe = Map.groupBy(ingredients, (i) => i.recipe_id);
  return {
    exportedAt: new Date().toISOString(),
    format: "TorchRep data export, version 1",
    account: {
      id: a.public_id,
      email: a.email,
      firstName: a.first_name,
      lastName: a.last_name,
      createdAt: sqlTimeToIso(a.created_at),
      lastActiveAt: msToIso(a.last_active_at),
      passwordChangedAt: msToIso(a.password_changed_at),
      coachProfile: JSON.parse(a.coach_profile || "{}"), // what the squad chat learned
    },
    goalsAndProfile: dropUserId(goals)[0] ?? null,
    workouts: { folders, exercises: dropUserId(exercises), sets: dropUserId(sets), routes: routes.map((r) => ({ setId: r.set_id, points: JSON.parse(r.points), createdAt: r.created_at })), notes: dropUserId(notes) },
    meals: dropUserId(meals),
    recipes: dropUserId(recipes).map((r) => ({ ...r, ingredients: byRecipe.get(r.id) ?? [] })),
    bodyLogs: dropUserId(body),
    water,
    brainBreaks: puzzles.map((p) => ({ ...p, createdAt: msToIso(p.created_at), created_at: undefined })),
    coachPlans: coach.map((c) => ({ ...c, answers: JSON.parse(c.answers), plan: JSON.parse(c.plan), createdAt: msToIso(c.created_at), startedAt: msToIso(c.started_at), endedAt: msToIso(c.ended_at) })),
    trophies: trophyRows.map((t) => ({ trophy: t.trophy, tier: t.tier, earnedAt: msToIso(t.earned_at) })),
    friends: friendRows.map((f) => ({ name: `${f.first_name} ${f.last_name}`, since: msToIso(f.created_at) })),
    squadFeed: feedRows.map((e) => ({ kind: e.kind, ...JSON.parse(e.data), createdAt: msToIso(e.created_at) })),
    routineReviews: reviews.map((r) => ({ ...JSON.parse(r.review), createdAt: msToIso(r.created_at) })),
    nutritionLabelScans: scans,
    foodsYouScanned: foods,
    foodsYouReported: reports,
    feedbackYouSent: feedback.map((f) => ({ kind: f.kind, message: f.message, page: f.page, sentAt: msToIso(f.created_at), screenshot: f.image })),
    signedInDevices: sessions.map((s) => ({
      signedInAt: msToIso(s.created_at),
      lastSeenAt: msToIso(s.last_seen_at),
      expiresAt: msToIso(s.expires_at),
      device: s.user_agent,
    })),
    accountActivity: activity.map((e) => ({ at: msToIso(e.created_at), event: e.action, by: e.actor_role || "system" })),
  };
}

export function exportResponse(data, publicId) {
  const day = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json",
      "content-disposition": `attachment; filename="torchrep-data-${day}-${publicId.slice(0, 8)}.json"`,
    },
  });
}

// Deletes the account and everything that belongs to it, in one transaction.
// Foods that became public through several people's scans stay public, but no longer link to this user.
export async function deleteUserData(env, userId) {
  const d = (sql) => env.DB.prepare(sql).bind(userId);
  await env.DB.batch([
    d("DELETE FROM set_routes WHERE user_id = ?"),
    d("DELETE FROM sets WHERE user_id = ?"),
    d("DELETE FROM day_notes WHERE user_id = ?"),
    d("DELETE FROM exercises WHERE user_id = ?"),
    d("DELETE FROM folders WHERE user_id = ?"),
    d("DELETE FROM meal_items WHERE user_id = ?"),
    d("DELETE FROM recipe_ingredients WHERE recipe_id IN (SELECT id FROM recipes WHERE user_id = ?)"),
    d("DELETE FROM recipes WHERE user_id = ?"),
    d("DELETE FROM body_logs WHERE user_id = ?"),
    d("DELETE FROM coach_plans WHERE user_id = ?"),
    d("DELETE FROM coach_reviews WHERE user_id = ?"),
    d("DELETE FROM trophies WHERE user_id = ?"),
    d("DELETE FROM month_medals WHERE user_id = ?"),
    d("DELETE FROM feed WHERE user_id = ?"),
    d("DELETE FROM cheers WHERE user_id = ?"),
    d("DELETE FROM friendships WHERE user_id = ? OR friend_id = ?1"),
    d("DELETE FROM avatars WHERE user_id = ?"),
    d("DELETE FROM water_logs WHERE user_id = ?"),
    d("DELETE FROM quest_swaps WHERE user_id = ?"),
    d("DELETE FROM injuries WHERE user_id = ?"),
    d("DELETE FROM puzzle_solves WHERE user_id = ?"),
    d("DELETE FROM user_goals WHERE user_id = ?"),
    d("DELETE FROM label_scans WHERE user_id = ?"),
    d("DELETE FROM feedback WHERE user_id = ?"),
    d("UPDATE ai_usage SET user_id = NULL WHERE user_id = ?"), // the cost stays in the totals, the person doesn't
    d("DELETE FROM custom_food_scans WHERE user_id = ?"),
    d("DELETE FROM custom_food_reports WHERE user_id = ?"),
    d("DELETE FROM password_resets WHERE user_id = ?"),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1 OR impersonator_id = ?1").bind(userId),
    d("DELETE FROM users WHERE id = ?"),
  ]);
}

/* ---------- the user's own routes: /api/account/* ---------- */

export async function handleAccount(request, env, url, ctx, user) {
  const route = `${request.method} ${url.pathname}`;

  if (route === "GET /api/account/export") {
    const data = await collectUserData(env, user);
    await audit(env, request, { actor: user, action: "account.export", target: user.publicId });
    return exportResponse(data, user.publicId);
  }

  if (route === "POST /api/account/delete") {
    const body = await request.json().catch(() => ({}));
    const key = `delete:${user.id}`;
    if (await tooMany(env, key, 5, 15 * 60e3)) return json({ error: "Too many attempts. Wait 15 minutes and try again." }, 429);
    const row = await env.DB.prepare("SELECT password_hash, password_salt FROM users WHERE id = ?").bind(user.id).first();
    if (!(await passwordMatches(String(body.password || ""), row))) {
      await hit(env, key);
      return json({ error: "That password isn't right." }, 401);
    }
    await audit(env, request, { actor: user, action: "account.delete", target: user.publicId });
    await queueEmail(env, ctx, { to: user.email, template: "account_deleted", data: { firstName: user.firstName } })
      .catch((e) => console.error("account deleted email:", e));
    await deleteUserData(env, user.id);
    return jsonWithCookies({ ok: true }, ["session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"]);
  }

  // Torch Squad settings: how chatty the characters are, Sizzle's meal reminder, Blaze's weekly goal.
  if (route === "PUT /api/account/settings") {
    const body = await request.json().catch(() => ({}));
    const reactions = ["full", "big", "off"].includes(body.reactions) ? body.reactions : null;
    const days = Number(body.trainingDays);
    if (!reactions || typeof body.mealNudge !== "boolean" || !Number.isInteger(days) || days < 1 || days > 7) {
      return json({ error: "Those settings aren't valid." }, 400);
    }
    await env.DB.prepare("UPDATE users SET squad_reactions = ?, squad_meal_nudge = ?, training_days = ? WHERE id = ?")
      .bind(reactions, body.mealNudge ? 1 : 0, days, user.id)
      .run();
    return json({ squad: { reactions, mealNudge: body.mealNudge, trainingDays: days } });
  }

  return json({ error: "Not found." }, 404);
}
