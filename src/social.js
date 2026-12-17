// The squad zone (friends by 6-character friend code, and a feed of what they're up to), profile
// pictures, trophies, and the Home challenge workout.
//
// GET  /api/squad?day=            your code, friends, and the feed (yours and theirs)
// POST /api/squad/friends         { code } adds a friend (both ways); DELETE /api/squad/friends/:id
// GET  /api/squad/friends/:id?day=  a friend's workout counts and medals
// POST /api/squad/cheer           { item, emote } reacts to your own or a friend's feed item, one every
//                                 5 seconds; the same one again takes it back
// GET  /api/squad/inbox?since=    reactions friends have sent you since then, and how many friends
//                                 have something new
// POST /api/squad/seen            you've looked at the squad: nothing's new
// POST /api/feed                  { kind: "workout", ... } a finished guided workout or challenge
// GET  /api/avatar/:id            a profile picture (yours or a friend's); PUT|DELETE /api/avatar
// GET  /api/trophies?day=         every trophy with its medal, recording any newly earned
// POST /api/challenge             { where: "home" | "gym", day } today's challenge workout

import { json } from "./util.js";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
import { tooMany, hit } from "./security.js";
import { gameStats, monthStats } from "./game.js";

// Friend codes: no vowels (A E I O U Y) and no digits that read as vowels (0 1 3 4), so they can't
// spell words, and no look-alikes (O/0, I/1/L). Anything that still reads as a swear, slur or hate
// symbol, as typed or with digits read as letters (5 S, 7 T, 9 G, 8 B, 2 Z, 6 G), is redrawn.
const CODE_CHARS = "BCDFGHJKMNPQRSTVWXZ256789";
const CODE_BLOCK = [
  "FCK", "FKK", "FKN", "FGT", "FGG", "NGR", "NGG", "NGGR", "NGRS", "KKK", "SHT", "CNT", "KNT", "DCK", "DK", "PSS", "PSSY", "TWT", "WNK", "WNKR",
  "CHNK", "SPC", "SPK", "SPCK", "KYK", "JZZ", "WTF", "STF", "GTF", "FFS", "BTCH", "BCH", "HTLR", "NZ", "SS", "HH", "KMS", "KYS", "DMN", "PNS",
  "VJJ", "CM", "SX", "XXX", "RP", "RPD", "PRN", "FML", "SLT", "WHR", "HR", "TTS", "TT", "BLLS", "BJ", "JZ", "GD", "GSS", "CRP", "PP", "PN", "DD", "FK",
];
const CODE_DIGITS = { 5: "S", 7: "T", 9: "G", 8: "B", 2: "Z", 6: "G" };
const RAW_BLOCK = ["88", "69", "666", "14", "18", "28"];
export function cleanCode(code) {
  const letters = code.replace(/[256789]/g, (d) => CODE_DIGITS[d]);
  return !RAW_BLOCK.some((b) => code.includes(b)) && !CODE_BLOCK.some((b) => code.includes(b) || letters.includes(b));
}
const MAX_FRIENDS = 100;
const EMOTES = ["fire", "muscle", "party", "trophy", "bolt", "star"]; // all cheering; public/social.js draws them
const CHEER_EVERY_MS = 5000;
const INBOX_MS = 3 * 864e5; // how far back unseen reactions are still worth showing
const FEED_DAYS = 21;
const FEED_ITEMS = 50; // the most the squad feed ever shows
const AVATAR_MAX = 200_000; // bytes, after the app shrinks it

const shortName = (u) => `${u.first_name}${u.last_name ? ` ${u.last_name[0]}.` : ""}`;
const person = (u, me) => ({ id: u.public_id, name: shortName(u), avatarAt: u.avatar_at || 0, me: u.id === me });
const marks = (n) => Array(n).fill("?").join(", ");

async function friendCode(env, user) {
  const row = await env.DB.prepare("SELECT friend_code FROM users WHERE id = ?").bind(user.id).first();
  if (row?.friend_code) return row.friend_code;
  for (let i = 0; i < 8; i++) {
    let code;
    do {
      const bytes = crypto.getRandomValues(new Uint8Array(6));
      code = [...bytes].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
    } while (!cleanCode(code));
    try {
      await env.DB.prepare("UPDATE users SET friend_code = ? WHERE id = ? AND friend_code IS NULL").bind(code, user.id).run();
      const again = await env.DB.prepare("SELECT friend_code FROM users WHERE id = ?").bind(user.id).first();
      if (again?.friend_code) return again.friend_code;
    } catch {
      /* taken: try another */
    }
  }
  throw new Error("Couldn't make a friend code. Try again.");
}

const friendIds = async (env, userId) =>
  (await env.DB.prepare("SELECT friend_id FROM friendships WHERE user_id = ?").bind(userId).all()).results.map((r) => r.friend_id);

/* ---------- the feed ---------- */

// One item's reaction rows ({ emote, n, mine }) as { reactions: { fire: 2 }, mine: "fire" | null }.
const reactionSummary = (rows = []) => ({
  reactions: Object.fromEntries(rows.map((r) => [r.emote, r.n])),
  mine: rows.find((r) => r.mine)?.emote || null,
});

async function squadFeed(env, user, ids) {
  const since = Date.now() - FEED_DAYS * 864e5;
  const sinceDay = new Date(since).toISOString().slice(0, 10);
  const [people, events, days] = await env.DB.batch([
    env.DB.prepare(`SELECT id, public_id, first_name, last_name, avatar_at FROM users WHERE id IN (${marks(ids.length)})`).bind(...ids),
    env.DB.prepare(`SELECT * FROM feed WHERE user_id IN (${marks(ids.length)}) AND created_at > ? ORDER BY created_at DESC LIMIT 80`).bind(...ids, since),
    env.DB.prepare(
      `SELECT user_id, day, COUNT(*) AS sets, COUNT(DISTINCT exercise_id) AS exercises, SUM(CASE WHEN style = 'hold' THEN 0 ELSE COALESCE(duration_sec, 0) END) AS sec, MAX(created_at) AS at
       FROM sets WHERE user_id IN (${marks(ids.length)}) AND day >= ? GROUP BY user_id, day ORDER BY day DESC LIMIT 120`,
    ).bind(...ids, sinceDay),
  ]);
  const who = new Map(people.results.map((u) => [u.id, person(u, user.id)]));
  const items = [];
  const workoutDays = new Set();
  for (const e of events.results) {
    const data = JSON.parse(e.data || "{}");
    if (e.kind === "workout" && data.day) workoutDays.add(`${e.user_id}:${data.day}`);
    items.push({ key: `e:${e.id}`, who: who.get(e.user_id), kind: e.kind, data, at: e.created_at });
  }
  // Days of training without a finished guided workout show as "trained".
  for (const d of days.results) {
    if (workoutDays.has(`${d.user_id}:${d.day}`)) continue;
    items.push({ key: `d:${who.get(d.user_id)?.id}:${d.day}`, who: who.get(d.user_id), kind: "trained",
      data: { day: d.day, sets: d.sets, exercises: d.exercises, minutes: Math.round(d.sec / 60) }, at: d.at });
  }
  items.sort((a, b) => b.at - a.at);
  const top = items.filter((i) => i.who).slice(0, FEED_ITEMS);
  if (top.length) {
    const keys = top.map((i) => i.key);
    const { results } = await env.DB.prepare(
      `SELECT item, emote, COUNT(*) AS n, MAX(user_id = ?) AS mine FROM cheers WHERE item IN (${marks(keys.length)}) GROUP BY item, emote`,
    ).bind(user.id, ...keys).all();
    const byKey = new Map();
    for (const r of results) byKey.set(r.item, [...(byKey.get(r.item) || []), r]);
    for (const i of top) Object.assign(i, reactionSummary(byKey.get(i.key)));
  }
  return top;
}

// Whether a feed item ("e:<feed id>" or "d:<public id>:<day>") is yours or a friend's.
async function canSee(env, userId, item) {
  const [kind, key] = item.split(":");
  const mineOrFriends = (col) => `(${col} = ?2 OR EXISTS (SELECT 1 FROM friendships fr WHERE fr.user_id = ?2 AND fr.friend_id = ${col}))`;
  const sql = kind === "e"
    ? `SELECT 1 FROM feed f WHERE f.id = ?1 AND ${mineOrFriends("f.user_id")}`
    : `SELECT 1 FROM users u WHERE u.public_id = ?1 AND ${mineOrFriends("u.id")}`;
  return !!(await env.DB.prepare(sql).bind(kind === "e" ? Number(key) : key, userId).first());
}

// Reactions friends have put on your posts since `since`, newest first.
async function inbox(env, user, since) {
  const now = Date.now();
  const { results } = await env.DB.prepare(
    `SELECT c.emote, c.created_at, u.first_name, u.last_name FROM cheers c
     JOIN friendships fr ON fr.user_id = ?1 AND fr.friend_id = c.user_id
     JOIN users u ON u.id = c.user_id AND u.status = 'active'
     WHERE c.created_at > ?2 AND (c.item LIKE 'd:' || ?3 || ':%' OR c.item IN (SELECT 'e:' || id FROM feed WHERE user_id = ?1))
     ORDER BY c.created_at DESC LIMIT 100`,
  ).bind(user.id, Math.max(Number(since) || 0, now - INBOX_MS), user.publicId).all();
  return { now, reactions: results.map((r) => ({ emote: r.emote, name: shortName(r) })), news: await squadNews(env, user) };
}

// How many friends have something you haven't seen: they added you, or they have a new card in the
// feed. Each friend counts once, however many cards they've piled up.
async function squadNews(env, user) {
  const from = Date.now() - FEED_DAYS * 864e5;
  const since = "MAX(u.squad_seen_at, ?2, f.created_at)"; // nothing from before you were friends
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM users u
     JOIN friendships f ON f.user_id = u.id
     JOIN users fr ON fr.id = f.friend_id AND fr.status = 'active'
     WHERE u.id = ?1 AND (
       (f.added_me = 1 AND f.created_at > MAX(u.squad_seen_at, ?2))
       OR EXISTS (SELECT 1 FROM feed e WHERE e.user_id = f.friend_id AND e.created_at > ${since})
       OR EXISTS (SELECT 1 FROM sets s WHERE s.user_id = f.friend_id AND s.day >= ?3 GROUP BY s.day HAVING MIN(s.created_at) > ${since}))`,
  ).bind(user.id, from, new Date(from).toISOString().slice(0, 10)).first();
  return row.n;
}

/* ---------- trophies ---------- */

const TROPHIES = [
  { id: "workouts", stat: "workoutDays", tiers: [1, 10, 50, 100, 250], name: "Workouts", label: (n) => (n === 1 ? "First workout" : `${n} workouts`), how: (n) => n === 1 ? "Log your first workout" : `Log workouts on ${n} different days` },
  { id: "streak", stat: "bestStreak", tiers: [3, 7, 30, 100], name: "Streaks", label: (n) => `${n}-day streak`, how: (n) => `Train ${n} days in a row` },
  { id: "prs", stat: "prs", tiers: [1, 10, 50, 100], name: "Personal records", label: (n) => (n === 1 ? "First PR" : `${n} PRs`), how: (n) => n === 1 ? "Set your first personal record" : `Set ${n} personal records` },
  { id: "level", stat: "level", tiers: [5, 10, 25, 50], name: "Levels", label: (n) => `Level ${n}`, how: (n) => `Reach level ${n}` },
  { id: "cardio", stat: "cardioMin", tiers: [60, 600, 3000, 6000], name: "Cardio", label: (n) => (n < 120 ? `${n} cardio minutes` : `${n / 60} hours of cardio`), how: (n) => n < 120 ? `Do ${n} minutes of cardio` : `Do ${n / 60} hours of cardio in total` },
  { id: "quests", stat: "questDays", tiers: [1, 7, 30, 100], name: "Daily quests", label: (n) => (n === 1 ? "Every quest in a day" : `Every quest on ${n} days`), how: (n) => n === 1 ? "Finish every daily quest in one day" : `Finish every daily quest on ${n} days` },
  { id: "guided", stat: "guided", tiers: [1, 10, 50], name: "Guided workouts", label: (n) => (n === 1 ? "First guided workout" : `${n} guided workouts`), how: (n) => n === 1 ? "Finish a guided workout" : `Finish ${n} guided workouts` },
  { id: "challenge", stat: "challenges", tiers: [1, 5, 25], name: "Challenges", label: (n) => (n === 1 ? "First challenge" : `${n} challenges`), how: (n) => n === 1 ? "Finish a home or gym challenge" : `Finish ${n} challenges` },
  { id: "brain", stat: "puzzles", tiers: [1, 10, 50], name: "Brain breaks", label: (n) => (n === 1 ? "First brain break" : `${n} brain breaks`), how: (n) => n === 1 ? "Finish a brain break" : `Finish ${n} brain breaks` },
  { id: "water", stat: "waterDays", tiers: [1, 7, 30], name: "Hydration", label: (n) => (n === 1 ? "Water goal hit" : `Water goal on ${n} days`), how: (n) => n === 1 ? "Hit your water goal for a day" : `Hit your water goal on ${n} days` },
  { id: "squad", stat: "friends", tiers: [1, 3, 10], name: "Squad", label: (n) => (n === 1 ? "First friend" : `${n} friends`), how: (n) => n === 1 ? "Add your first friend" : `Add ${n} friends` },
];

async function trophies(env, user, today) {
  const [stats, counts, earned] = await Promise.all([
    gameStats(env, user.id, today),
    env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM feed WHERE user_id = ?1 AND kind = 'workout') AS guided,
              (SELECT COUNT(*) FROM feed WHERE user_id = ?1 AND kind = 'workout' AND json_extract(data, '$.challenge') = 1) AS challenges,
              (SELECT COUNT(*) FROM friendships WHERE user_id = ?1) AS friends`,
    ).bind(user.id).first(),
    env.DB.prepare("SELECT trophy, tier, earned_at FROM trophies WHERE user_id = ?").bind(user.id).all(),
  ]);
  const all = { ...stats, ...counts };
  const have = new Map(earned.results.map((r) => [`${r.trophy}:${r.tier}`, r.earned_at]));
  const now = Date.now();
  const writes = [];
  const fresh = [];
  const list = TROPHIES.map((t) => {
    const value = all[t.stat] || 0;
    const tier = t.tiers.filter((n) => value >= n).length;
    for (let k = 1; k <= tier; k++) {
      if (have.has(`${t.id}:${k}`)) continue;
      have.set(`${t.id}:${k}`, now);
      writes.push(env.DB.prepare("INSERT OR IGNORE INTO trophies (user_id, trophy, tier, earned_at) VALUES (?, ?, ?, ?)").bind(user.id, t.id, k, now));
      if (k === tier) fresh.push({ id: t.id, tier, label: t.label(t.tiers[k - 1]) });
    }
    return {
      id: t.id, name: t.name, tier, value, tiers: t.tiers,
      tierLabels: t.tiers.map((n) => t.label(n)), tierHows: t.tiers.map((n) => t.how(n)),
      label: tier ? t.label(t.tiers[tier - 1]) : t.label(t.tiers[0]),
      next: t.tiers[tier] ?? null, nextLabel: t.tiers[tier] != null ? t.label(t.tiers[tier]) : null,
      earnedAt: tier ? have.get(`${t.id}:${tier}`) : null,
    };
  });
  // Newly earned medals show up for friends (a few at a time, so a backfill doesn't flood the feed).
  for (const f of fresh.slice(0, 3)) {
    writes.push(env.DB.prepare("INSERT INTO feed (user_id, kind, data, created_at) VALUES (?, 'trophy', ?, ?)").bind(user.id, JSON.stringify(f), now));
  }
  if (writes.length) await env.DB.batch(writes);
  return { trophies: list, fresh, stats: { streak: all.streak, level: all.level } };
}

// The monthly badges: one per row of the trophy case, each with four tiers (the art has four looks), scaled to a
// month and starting from nothing on the 1st. Nothing is stored: a month is worked out from what was logged in it.
const MONTHLY_TROPHIES = [
  { id: "strength", stat: "workoutDays", tiers: [4, 8, 12, 16], name: "Workouts", label: (n) => `${n} workout days`, how: (n) => `Work out on ${n} different days this month` },
  { id: "cardio", stat: "cardioMin", tiers: [60, 150, 300, 450], name: "Cardio", label: (n) => (n < 120 ? `${n} cardio minutes` : `${n / 60} hours of cardio`), how: (n) => `Do ${n < 120 ? `${n} minutes` : `${n / 60} hours`} of cardio this month` },
  { id: "nutrition", stat: "waterDays", tiers: [4, 10, 18, 26], name: "Hydration", label: (n) => `Water goal on ${n} days`, how: (n) => `Hit your water goal on ${n} days this month` },
  { id: "brain", stat: "puzzles", tiers: [3, 8, 15, 25], name: "Brain breaks", label: (n) => `${n} brain breaks`, how: (n) => `Finish ${n} brain breaks this month` },
  { id: "habits", stat: "bestStreak", tiers: [3, 7, 14, 21], name: "Streaks", label: (n) => `${n}-day streak`, how: (n) => `Keep a ${n}-day streak going this month` },
];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

// Monthly medals earned since the last look, for the full-screen celebration. Each is reported once, then
// remembered in month_medals. The first look at an account records what it already has without reporting it,
// so nobody is greeted by a pile of old medals.
async function freshMonthMedals(env, user, today) {
  const month = today.slice(0, 7);
  const r = await monthlyTrophies(env, user, today, month);
  if (!r) return [];
  const [rows, start] = await env.DB.batch([
    env.DB.prepare("SELECT trophy, tier FROM month_medals WHERE user_id = ? AND month = ?").bind(user.id, month),
    env.DB.prepare("SELECT 1 AS x FROM month_medals WHERE user_id = ? AND trophy = '_start'").bind(user.id),
  ]);
  const have = new Set(rows.results.map((x) => `${x.trophy}:${x.tier}`));
  const seeded = start.results.length > 0;
  const now = Date.now();
  const writes = [];
  const fresh = [];
  for (const t of r.trophies) {
    const def = MONTHLY_TROPHIES.find((m) => m.id === t.id);
    for (let k = 1; k <= t.tier; k++) {
      if (have.has(`${t.id}:${k}`)) continue;
      writes.push(env.DB.prepare("INSERT OR IGNORE INTO month_medals (user_id, month, trophy, tier, earned_at) VALUES (?, ?, ?, ?, ?)").bind(user.id, month, t.id, k, now));
      if (k === t.tier && seeded) fresh.push({ id: t.id, name: t.name, tier: k, month, label: def.label(def.tiers[k - 1]) });
    }
  }
  if (!seeded) writes.push(env.DB.prepare("INSERT OR IGNORE INTO month_medals (user_id, month, trophy, tier, earned_at) VALUES (?, '0000-00', '_start', 0, ?)").bind(user.id, now));
  if (writes.length) await env.DB.batch(writes);
  return fresh;
}

async function monthlyTrophies(env, user, today, month) {
  const joinedRow = await env.DB.prepare("SELECT created_at, game_start FROM users WHERE id = ?").bind(user.id).first();
  const current = today.slice(0, 7);
  const joined = String(joinedRow?.created_at || joinedRow?.game_start || today).slice(0, 7);
  const from = joined > current ? current : joined;
  if (month < from || month > current) return null; // before they joined, or a month that has not happened
  const stats = await monthStats(env, user.id, today, month);
  const all = stats;
  const list = MONTHLY_TROPHIES.map((t) => {
    const value = all[t.stat] || 0;
    const tier = t.tiers.filter((n) => value >= n).length;
    return {
      id: t.id, name: t.name, tier, value, tiers: t.tiers,
      tierLabels: t.tiers.map((n) => t.label(n)), tierHows: t.tiers.map((n) => t.how(n)),
      label: tier ? t.label(t.tiers[tier - 1]) : t.label(t.tiers[0]),
      next: t.tiers[tier] ?? null, nextLabel: t.tiers[tier] != null ? t.label(t.tiers[tier]) : null,
    };
  });
  return { month, joined: from, current, trophies: list };
}

// What a friend can see of you: how much you've trained and the medals you've earned. Nothing about
// weights, food or your body. Null unless they're your friend.
async function friendProfile(env, user, publicId, today) {
  const friend = await env.DB.prepare(
    `SELECT u.id, f.created_at AS since FROM users u JOIN friendships f ON f.friend_id = u.id AND f.user_id = ?
     WHERE u.public_id = ? AND u.status = 'active'`,
  ).bind(user.id, publicId).first();
  if (!friend) return null;
  const weekAgo = new Date(new Date(`${today}T00:00:00Z`) - 6 * 864e5).toISOString().slice(0, 10);
  const [counts, medals] = await env.DB.batch([
    env.DB.prepare("SELECT COUNT(DISTINCT day) AS workouts, COUNT(DISTINCT CASE WHEN day >= ?2 THEN day END) AS week FROM sets WHERE user_id = ?1").bind(friend.id, weekAgo),
    env.DB.prepare("SELECT trophy, MAX(tier) AS tier, COUNT(*) AS n FROM trophies WHERE user_id = ? GROUP BY trophy").bind(friend.id),
  ]);
  const have = new Map(medals.results.map((r) => [r.trophy, r]));
  return {
    since: friend.since,
    workouts: counts.results[0].workouts,
    week: counts.results[0].week,
    medalCount: medals.results.reduce((n, r) => n + r.n, 0),
    medals: TROPHIES.filter((t) => have.has(t.id)).map((t) => {
      const tier = Math.min(have.get(t.id).tier, t.tiers.length);
      return { id: t.id, tier, label: t.label(t.tiers[tier - 1]) };
    }),
  };
}

/* ---------- the challenge ---------- */

// Five slots each, one exercise per slot, rotating by day: legs, push, pull, core, a finisher.
const CHALLENGES = {
  home: {
    title: "Home challenge", sets: 3, low: 12, high: 15, rest: 45,
    slots: [["Bodyweight_Squat", "Bodyweight_Walking_Lunge", "Step-up_with_Knee_Raise", "Single_Leg_Glute_Bridge"], ["Pushups", "Bench_Dips"],
      ["Superman", "Inverted_Row"], ["Crunches", "Russian_Twist", "Dead_Bug", "Flutter_Kicks"], ["Mountain_Climbers", "Air_Bike"]],
  },
  gym: {
    title: "Gym challenge", sets: 3, low: 10, high: 12, rest: 60,
    slots: [["Goblet_Squat", "Leg_Press", "Dumbbell_Lunges", "Romanian_Deadlift"], ["Dumbbell_Bench_Press", "Dumbbell_Shoulder_Press", "Cable_Crossover"],
      ["Wide-Grip_Lat_Pulldown", "Seated_Cable_Rows", "Face_Pull", "Chin-Up"], ["Lying_Leg_Curls", "Leg_Extensions"], ["Hanging_Leg_Raise", "Crunches", "Russian_Twist"]],
  },
};

async function challenge(env, user, body, { catalog, createFromCatalog }) {
  const c = CHALLENGES[body.where];
  if (!c || !DAY_RE.test(body.day || "")) return { error: "Pick home or the gym." };
  const n = Math.floor(new Date(`${body.day}T00:00:00Z`) / 864e5);
  const byId = new Map(catalog.map((x) => [x.id, x]));
  const picks = c.slots.map((slot, i) => byId.get(slot[(n + i) % slot.length])).filter(Boolean);
  const { results: mine } = await env.DB.prepare("SELECT id, catalog_id AS catalogId, kind FROM exercises WHERE user_id = ? AND archived = 0").bind(user.id).all();
  const owned = new Map(mine.filter((x) => x.catalogId).map((x) => [x.catalogId, x]));
  let folderId = null;
  const items = [];
  for (const entry of picks) {
    let id = owned.get(entry.id)?.id;
    if (!id) {
      if (folderId == null) {
        const f = await env.DB.prepare("SELECT id FROM folders WHERE user_id = ? AND name = 'Challenges' AND parent_id IS NULL").bind(user.id).first();
        folderId = f?.id ?? (await env.DB.prepare(
          "INSERT INTO folders (user_id, name, position) SELECT ?, 'Challenges', COALESCE(MAX(position), 0) + 1 FROM folders WHERE user_id = ? RETURNING id",
        ).bind(user.id, user.id).first()).id;
      }
      id = await createFromCatalog(env, user.id, folderId, entry);
    }
    items.push({ id, name: entry.name, kind: "strength", sets: c.sets, repsLow: c.low, repsHigh: c.high, restSec: c.rest });
  }
  return { challenge: { title: c.title, where: body.where, items } };
}

/* ---------- routes ---------- */

export async function handleSocial(request, env, user, url, { resource, id, sub, method, body, catalog, createFromCatalog }) {
  if (resource === "squad" && !id && method === "GET") {
    const code = await friendCode(env, user);
    const ids = await friendIds(env, user.id);
    const friends = ids.length
      ? (await env.DB.prepare(
        `SELECT u.id, u.public_id, u.first_name, u.last_name, u.avatar_at, u.level_seen, f.created_at AS since,
                (SELECT MAX(day) FROM sets s WHERE s.user_id = u.id) AS lastDay
         FROM users u JOIN friendships f ON f.friend_id = u.id AND f.user_id = ? WHERE u.status = 'active' ORDER BY u.first_name`,
      ).bind(user.id).all()).results.map((u) => ({ ...person(u, user.id), level: u.level_seen || 1, lastDay: u.lastDay, since: u.since }))
      : [];
    const feed = await squadFeed(env, user, [user.id, ...ids]);
    return json({ code, friends, feed });
  }

  if (resource === "squad" && id === "friends" && method === "POST") {
    const code = String(body.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length !== 6) return json({ error: "Friend codes are 6 letters and numbers." }, 400);
    const key = `friend:${user.id}`;
    if (await tooMany(env, key, 15, 3600_000)) return json({ error: "Too many tries. Wait a bit, then try again." }, 429);
    const friend = await env.DB.prepare("SELECT id, public_id, first_name, last_name, avatar_at, status FROM users WHERE friend_code = ?").bind(code).first();
    if (!friend || friend.status !== "active") {
      await hit(env, key);
      return json({ error: "No one has that friend code. Check it and try again." }, 404);
    }
    if (friend.id === user.id) return json({ error: "That's your own code. Share it with a friend!" }, 400);
    const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM friendships WHERE user_id = ?").bind(user.id).first();
    if (n >= MAX_FRIENDS) return json({ error: `Your squad is full (${MAX_FRIENDS} friends).` }, 400);
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO friendships (user_id, friend_id, created_at) VALUES (?, ?, ?)").bind(user.id, friend.id, now),
      env.DB.prepare("INSERT OR IGNORE INTO friendships (user_id, friend_id, created_at, added_me) VALUES (?, ?, ?, 1)").bind(friend.id, user.id, now),
    ]);
    return json({ friend: person(friend, user.id) }, 201);
  }

  if (resource === "squad" && id === "friends" && method === "GET" && sub) {
    const day = url.searchParams.get("day");
    if (!DAY_RE.test(day || "")) return json({ error: "Enter a valid day." }, 400);
    const profile = await friendProfile(env, user, sub, day);
    return profile ? json(profile) : json({ error: "They're not in your squad." }, 404);
  }

  if (resource === "squad" && id === "friends" && method === "DELETE" && sub) {
    const friend = await env.DB.prepare("SELECT id FROM users WHERE public_id = ?").bind(sub).first();
    if (friend) {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM friendships WHERE user_id = ? AND friend_id = ?").bind(user.id, friend.id),
        env.DB.prepare("DELETE FROM friendships WHERE user_id = ? AND friend_id = ?").bind(friend.id, user.id),
      ]);
    }
    return json({ ok: true });
  }

  if (resource === "squad" && id === "inbox" && method === "GET") {
    return json(await inbox(env, user, url.searchParams.get("since")));
  }

  if (resource === "squad" && id === "seen" && method === "POST") {
    await env.DB.prepare("UPDATE users SET squad_seen_at = ? WHERE id = ?").bind(Date.now(), user.id).run();
    return json({ ok: true });
  }

  if (resource === "squad" && id === "cheer" && method === "POST") {
    const item = String(body.item || "");
    if (!/^(e:\d+|d:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2})$/.test(item)) return json({ error: "Bad item." }, 400);
    const emote = EMOTES.includes(body.emote) ? body.emote : "fire";
    const had = await env.DB.prepare("SELECT emote FROM cheers WHERE item = ? AND user_id = ?").bind(item, user.id).first();
    if (had?.emote === emote) await env.DB.prepare("DELETE FROM cheers WHERE item = ? AND user_id = ?").bind(item, user.id).run();
    else {
      if (!(await canSee(env, user.id, item))) return json({ error: "That post isn't there any more." }, 404);
      // Claimed in one step, so requests sent all at once can't slip through together.
      const now = Date.now();
      const turn = await env.DB.prepare("UPDATE users SET cheered_at = ?1 WHERE id = ?2 AND cheered_at <= ?3").bind(now, user.id, now - CHEER_EVERY_MS).run();
      if (!turn.meta.changes) return json({ error: "One reaction every 5 seconds." }, 429);
      // A switch counts as new, so their phone plays the emote you picked now.
      await env.DB.prepare(
        "INSERT INTO cheers (item, user_id, created_at, emote) VALUES (?, ?, ?, ?) ON CONFLICT(item, user_id) DO UPDATE SET emote = excluded.emote, created_at = excluded.created_at",
      ).bind(item, user.id, Date.now(), emote).run();
    }
    const { results } = await env.DB.prepare("SELECT emote, COUNT(*) AS n, MAX(user_id = ?) AS mine FROM cheers WHERE item = ? GROUP BY emote").bind(user.id, item).all();
    const now = reactionSummary(results);
    // cheers and cheered are for an app that hasn't reloaded yet.
    return json({ ...now, cheers: results.reduce((n, r) => n + r.n, 0), cheered: !!now.mine });
  }

  if (resource === "feed" && method === "POST") {
    if (body.kind !== "workout" || !DAY_RE.test(body.day || "")) return json({ error: "Bad event." }, 400);
    const int = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
    const data = {
      day: body.day, title: String(body.title || "Workout").replace(/\s+/g, " ").trim().slice(0, 60),
      sets: int(body.sets, 500), exercises: int(body.exercises, 50), minutes: int(body.minutes, 600), challenge: body.challenge ? 1 : 0,
    };
    await env.DB.prepare("INSERT INTO feed (user_id, kind, data, created_at) VALUES (?, 'workout', ?, ?)").bind(user.id, JSON.stringify(data), Date.now()).run();
    return json({ ok: true }, 201);
  }

  if (resource === "avatar" && method === "PUT") {
    const m = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.data || ""));
    if (!m) return json({ error: "That picture couldn't be read. Try another." }, 400);
    const bytes = Uint8Array.from(atob(m[2]), (ch) => ch.charCodeAt(0));
    if (bytes.length > AVATAR_MAX) return json({ error: "That picture is too big." }, 400);
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO avatars (user_id, mime, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at",
      ).bind(user.id, m[1], bytes, now),
      env.DB.prepare("UPDATE users SET avatar_at = ? WHERE id = ?").bind(now, user.id),
    ]);
    return json({ avatarAt: now });
  }
  if (resource === "avatar" && method === "DELETE") {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM avatars WHERE user_id = ?").bind(user.id),
      env.DB.prepare("UPDATE users SET avatar_at = 0 WHERE id = ?").bind(user.id),
    ]);
    return json({ avatarAt: 0 });
  }
  if (resource === "avatar" && method === "GET" && id) {
    // Your own picture, or a friend's.
    const r = await env.DB.prepare(
      `SELECT a.mime, a.data FROM avatars a JOIN users u ON u.id = a.user_id
       WHERE u.public_id = ? AND (u.id = ? OR EXISTS (SELECT 1 FROM friendships f WHERE f.user_id = ? AND f.friend_id = u.id))`,
    ).bind(id, user.id, user.id).first();
    if (!r) return new Response("Not found", { status: 404 });
    return new Response(new Uint8Array(r.data), { headers: { "content-type": r.mime, "cache-control": "private, max-age=31536000, immutable" } });
  }

  if (resource === "trophies" && method === "GET") {
    const day = url.searchParams.get("day");
    if (!DAY_RE.test(day || "")) return json({ error: "Enter a valid day." }, 400);
    if (url.searchParams.get("fresh") === "month") return json({ fresh: await freshMonthMedals(env, user, day) });
    const month = url.searchParams.get("month");
    if (month) {
      if (!MONTH_RE.test(month)) return json({ error: "Enter a valid month." }, 400);
      const r = await monthlyTrophies(env, user, day, month);
      return r ? json(r) : json({ error: "No badges for that month." }, 404);
    }
    return json(await trophies(env, user, day));
  }

  if (resource === "challenge" && method === "POST") {
    const r = await challenge(env, user, body, { catalog, createFromCatalog });
    return r.error ? json(r, 400) : json(r);
  }
  return json({ error: "Not found." }, 404);
}
