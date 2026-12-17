// Share (#/share): TorchRep filters over a photo, to post on TikTok, Instagram or Facebook, or
// send to a group chat. It opens with the camera on. A row of round buttons along the bottom (like
// Snapchat's) slides between filters: see-through, branded displays of their workout, a PR, streak,
// level, today's food and water, or their friend code, with soft gradient shadows so the words stay
// readable on any picture. Filters never place stickers: they add the mascot stickers themselves, if
// they want them, then drag, pinch, turn or remove them. A photo they've taken or uploaded can be
// edited the way Instagram does it (a look from the Filter tab, then Edit's brightness, contrast,
// saturation and warmth); the TorchRep filter and stickers stay as they are. The middle circle takes the photo; they can also upload one, or use a
// plain color. Every filter is always in the row; one with nothing to show
// says why on screen (never in the picture) and can't be posted until there is.
// Picking TikTok, Instagram or Facebook reshapes the frame and sets the caption. The picture is
// drawn here on a canvas and handed to the phone's share sheet (or saved): a web page can't post
// into those apps by itself. A photo is only for making the post: it's never uploaded or kept, and
// it's forgotten when they leave this screen. No volume totals, by design.
// #/share/level, #/share/code and #/share/workout/<day> open on that filter.

const SHARE_FORMATS = {
  story: { w: 1080, h: 1920, ratio: "9:16" },
  post: { w: 1080, h: 1350, ratio: "4:5" },
  square: { w: 1080, h: 1080, ratio: "1:1" },
};
// Where it's going. Picking one reshapes the frame to that app's usual one (`frame`); the other
// sizes it takes are offered underneath.
const SHARE_PLATFORMS = {
  tiktok: { label: "TikTok", frame: "story", formats: { story: "Video / Story" }, tags: "#TorchRep #gymtok #fittok" },
  instagram: { label: "Instagram", frame: "post", formats: { post: "Feed", story: "Story / Reel", square: "Square" }, tags: "#TorchRep #workout #gymmotivation #fitness" },
  facebook: { label: "Facebook", frame: "square", formats: { square: "Square", post: "Feed", story: "Story / Reel" }, tags: "#TorchRep" },
};
const SHARE_FORMAT_KEY = "torchrep-share-format";
const SHARE_PLATFORM_KEY = "torchrep-share-platform";
const CARD_FONT = 'ui-rounded, "SF Pro Rounded", "Nunito", "Varela Round", system-ui, -apple-system, "Segoe UI", sans-serif';
// What's behind the filter when there's no photo.
const SH_BACKGROUNDS = {
  night: { stops: ["#2b1838", "#140e19"], glow: "255,150,0" },
  flame: { stops: ["#ffb02e", "#d94f00"], glow: "255,230,140" },
  grape: { stops: ["#7a35a8", "#240f38"], glow: "206,130,255" },
  ocean: { stops: ["#1cb0f6", "#0a3a66"], glow: "150,230,255" },
  lime: { stops: ["#6fd916", "#1f5200"], glow: "220,255,160" },
};

const CAMERA_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/></svg>`;

// Sticker categories. "Flames" is the mascots, picked one flame at a time: four poses from the
// sticker sheets (site/chars/) plus their moods (squad/). The rest reuse the app's own art, and
// "Words" are drawn here. `start` is the size one lands at: small art isn't blown up as far.
const SH_FLAMES = ["torch", "blaze", "sizzle", "ember", "spark"];
const SH_POSES = 4; // the poses that exist as sticker art: /site/chars/<flame>-0..3.webp
const SH_MOODS = {
  torch: ["excited", "confused"], blaze: ["confident", "impressed", "embarrassed"], sizzle: ["delighted", "proud", "worried"],
  ember: ["triumphant", "curious"], spark: ["excited", "competitive", "exhausted"],
};
const SH_PACKS = { flames: "Flames", cards: "Cards", cardio: "Cardio", words: "Words", gym: "Gym", food: "Food" };
const SH_CARDIO = ["run", "walk", "bike", "swim", "row", "box", "climb", "hike", "skate", "dance", "yoga"];
const SH_GYM = ["dumbbell", "muscle", "trophy", "medal", "fire", "bolt", "stopwatch", "star", "party", "check", "handshake", "grimace"];
const SH_FOOD = ["salad", "egg", "apple", "stew", "drop"];
const SH_WORDS = [["LET'S GO!", "#ff9600"], ["BEAST MODE", "#ff4b4b"], ["NEW PR!", "#ffc800"], ["I SHOWED UP", "#58cc02"], ["LEG DAY", "#ce82ff"],
  ["PUSH DAY", "#1cb0f6"], ["PULL DAY", "#ff9600"], ["CARDIO DONE", "#ff4b4b"], ["ONE MORE REP", "#ffc800"], ["TOO EASY", "#58cc02"],
  ["NO EXCUSES", "#1cb0f6"], ["REST DAY", "#ce82ff"], ["FUELED UP", "#58cc02"], ["HYDRATE", "#1cb0f6"]];
const SH_STICKER_SIZE = 420; // card px on its longer side, before they resize it

// { route, platform, format, bg, filter, caption, live, stickers: [{ id, src, x, y, s, r }], sel, pack, flame,
//   day, sets, before, streak, game, code, food, water, photo, photoUrl, view }
let shareState = null;
let shFilters = []; // the filters there is data for, in carousel order

async function renderShare() {
  const route = location.hash;
  const [, , which, arg] = route.split("/");
  let platform = "tiktok", format = "story";
  try {
    platform = localStorage.getItem(SHARE_PLATFORM_KEY) || platform;
    format = localStorage.getItem(SHARE_FORMAT_KEY) || format;
  } catch { /* storage blocked */ }
  if (!SHARE_PLATFORMS[platform]) platform = "tiktok";
  if (!SHARE_PLATFORMS[platform].formats[format]) format = SHARE_PLATFORMS[platform].frame;
  app.innerHTML = `<div class="tk"><p class="tk-loading">Loading your filters…</p></div>`;
  stopCamera();
  const keep = shareState || {};
  const today = localKey(new Date());
  const [data, progress, g, squad, nutrition, water] = await Promise.all([
    api(`sets?day=${which === "workout" && /^\d{4}-\d{2}-\d{2}$/.test(arg || "") ? arg : "latest"}`).catch(() => ({ day: null, sets: [], before: {}, failed: true })), // a summary shares its own day
    loadProgress().catch(() => null),
    loadGame().catch(() => null),
    api("squad").catch(() => null),
    api(`nutrition?from=${today}&to=${today}`).catch(() => null),
    api(`water?day=${today}`).catch(() => null),
  ]);
  if (current?.view !== "share") return;
  const food = (nutrition?.meals || []).reduce((t, m) => ({ kcal: t.kcal + (m.kcal || 0), protein: t.protein + (m.protein || 0), carbs: t.carbs + (m.carbs || 0), fat: t.fat + (m.fat || 0), meals: t.meals + 1 }),
    { kcal: 0, protein: 0, carbs: 0, fat: 0, meals: 0 });
  const same = keep.route === route;
  shareState = { ...data, route, platform, format, live: false, caption: same ? keep.caption : null, title: same ? keep.title : null, bg: same ? keep.bg : "night",
    setsFailed: !!data.failed, streakFailed: !progress, foodFailed: !nutrition, waterFailed: !water,
    streak: progress?.streak || 0, game: g, code: squad?.code || "", food: food.meals ? food : null, water: water?.glasses ? water : null,
    stickers: same ? keep.stickers : [], sel: null, pack: keep.pack || "flames", flame: keep.flame || "torch",
    photo: keep.photo || null, photoUrl: keep.photoUrl || null, view: keep.view || freshView(), edit: keep.edit || null, adjusting: false, tool: null };
  shFilters = shareFilters(shareState);
  const wanted = same ? keep.filter : which === "level" ? "level" : which === "code" ? "invite" : shareState.sets.length ? "workout" : "brand";
  shareState.filter = shFilters.some((f) => f.key === wanted) ? wanted : shFilters[0].key;
  drawShare();
  if (!shareState.photo) startCamera();
}

/* ---------- what goes on the workout filters ---------- */

function shareSummary(s) {
  const byExercise = new Map();
  for (const set of s.sets) {
    if (!byExercise.has(set.exerciseId)) byExercise.set(set.exerciseId, { name: set.name, kind: set.kind, id: set.exerciseId, sets: [] });
    byExercise.get(set.exerciseId).sets.push(set);
  }
  const lb = (x) => (x.unit === "kg" ? x.weight * LB_PER_KG : x.weight);
  const reps = (x) => x.reps ?? Math.min(x.repsLeft ?? 0, x.repsRight ?? 0);
  const rows = [...byExercise.values()].map((e) => {
    if (e.kind === "cardio") {
      const best = e.sets.reduce((m, x) => ((x.durationSec || 0) > (m.durationSec || 0) ? x : m));
      const dist = best.distance ? `${fmtOne(best.distance)} ${best.distanceUnit} · ` : "";
      return { name: e.name, best: dist + fmtCardioTime(best.durationSec), pr: false };
    }
    const plain = e.sets.filter((x) => !x.style);
    if (!plain.length) {
      const holds = e.sets.filter((x) => x.style === "hold");
      if (holds.length) return { name: e.name, best: `${fmtCardioTime(Math.max(...holds.map((x) => x.durationSec)))} hold`, pr: false };
      const least = e.sets.reduce((m, x) => (lb(x) < lb(m) || (lb(x) === lb(m) && reps(x) > reps(m)) ? x : m));
      return { name: e.name, best: `${least.weight ? `${fmtOne(least.weight)} ${least.unit} help` : "No help"} × ${reps(least)}`, pr: false };
    }
    const weighted = plain.filter((x) => x.weight != null);
    if (!weighted.length) return { name: e.name, best: `${Math.max(...plain.map(reps))} reps`, pr: false };
    const top = weighted.reduce((m, x) => (lb(x) > lb(m) || (lb(x) === lb(m) && reps(x) > reps(m)) ? x : m));
    const prev = s.before?.[e.id];
    return { name: e.name, best: `${fmtOne(top.weight)} ${top.unit} × ${reps(top)}`, pr: prev != null && lb(top) > prev + 0.01 };
  });
  const plan = activePlan();
  const weekday = keyToDate(s.day).getDay();
  const planDay = plan?.days.find((d) => d.weekday === weekday && d.exercises.some((e) => byExercise.has(e.exerciseId)));
  const allCardio = rows.length && [...byExercise.values()].every((e) => e.kind === "cardio");
  return {
    title: planDay ? (/\bday$/i.test(planDay.name.trim()) ? planDay.name.trim() : `${planDay.name.trim()} day`) : allCardio ? "Cardio day" : "Workout done",
    rows,
    sets: s.sets.length,
    prs: rows.filter((r) => r.pr).length,
    minutes: workoutSpan(s.sets)?.minutes ?? null,
  };
}

/* ---------- drawing helpers ---------- */

const shareImages = new Map(); // src -> promise, so dragging can repaint every frame without reloading
const shReady = new Map(); // src -> the loaded image, for drawing straight away
const loadImage = (src) => {
  if (!shareImages.has(src)) {
    shareImages.set(src, new Promise((resolve) => {
      const img = new Image();
      img.onload = () => { shReady.set(src, img); resolve(img); };
      img.onerror = () => resolve(null);
      img.src = src;
    }));
  }
  return shareImages.get(src);
};
// The image if it's here already; if not, fetch it and repaint when it arrives.
function shImg(src) {
  if (shReady.has(src)) return shReady.get(src);
  if (!shareImages.has(src)) loadImage(src).then((img) => img && repaintSoon());
  return null;
}

function fitText(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

function box(ctx, x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function say(ctx, text, x, y, { size = 40, color = "#fff", weight = 800, align = "left", max } = {}) {
  ctx.font = `${weight} ${size}px ${CARD_FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(max ? fitText(ctx, text, max) : text, x, y);
  ctx.textAlign = "left";
}

const textWidth = (text, size, weight = 900) => {
  const ctx = (textWidth.ctx ||= document.createElement("canvas").getContext("2d"));
  ctx.font = `${weight} ${size}px ${CARD_FONT}`;
  return ctx.measureText(text).width;
};

function icon(ctx, name, x, y, size) {
  const img = shImg(`/icons/${name}.webp`);
  if (img) ctx.drawImage(img, x, y, size, size);
}

// The gold medallion with the level in it.
function medallion(ctx, cx, cy, r, level) {
  ctx.fillStyle = "#8a3a00";
  ctx.beginPath(); ctx.arc(cx, cy + r * 0.05, r, 0, Math.PI * 2); ctx.fill();
  const mg = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.45, 4, cx, cy, r);
  mg.addColorStop(0, "#fff4b8"); mg.addColorStop(0.4, "#ffc800"); mg.addColorStop(0.78, "#ff9600"); mg.addColorStop(1, "#b34a00");
  ctx.fillStyle = mg;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 12;
  ctx.beginPath(); ctx.arc(cx, cy, r + 6, 0, Math.PI * 2); ctx.stroke();
  say(ctx, "LEVEL", cx, cy - r * 0.4, { size: Math.round(r * 0.17), color: "#7a2f00", weight: 900, align: "center" });
  say(ctx, String(level), cx, cy + r * 0.46, { size: Math.round(r * 0.92), color: "#b34a00", weight: 900, align: "center" });
  say(ctx, String(level), cx, cy + r * 0.42, { size: Math.round(r * 0.92), weight: 900, align: "center" });
}

/* ---------- the filters ---------- */
// Each is drawn straight over the picture: no boxes, just words and art on gradient shadows.
// draw(ctx, a): a.W and a.H are the card; a.top and a.bottom are where words may start and must
// end (the apps cover the rest of a tall card with their own buttons); a.u scales for short cards.

// A soft shadow from the top or bottom edge, `reach` of the card deep.
function shade(ctx, a, from, reach, color = "12,6,18", strength = 0.88) {
  const edge = from === "top" ? 0 : a.H, end = from === "top" ? a.H * reach : a.H * (1 - reach);
  const g = ctx.createLinearGradient(0, edge, 0, end);
  g.addColorStop(0, `rgba(${color},${strength})`);
  g.addColorStop(0.45, `rgba(${color},${strength * 0.6})`);
  g.addColorStop(1, `rgba(${color},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, Math.min(edge, end), a.W, Math.abs(end - edge));
}

// Words on the picture, with their own shadow.
function words(ctx, text, x, y, opts = {}) {
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.55)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 4;
  say(ctx, text, x, y, { weight: 900, ...opts });
  ctx.restore();
}

function brandMark(ctx, a, under = "") {
  const img = shImg("/brand/logo-on-dark.webp");
  const w = 300 * a.u;
  if (img) {
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.5)";
    ctx.shadowBlur = 16;
    ctx.drawImage(img, 60, a.top, w, w * (img.naturalHeight / img.naturalWidth));
    ctx.restore();
  }
  if (under) words(ctx, under, 64, a.top + 130 * a.u, { size: 34 * a.u, weight: 800, color: "rgba(255,255,255,.85)" });
}

const shDate = (key) => keyToDate(key).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

// Shares of a whole as percentages that add up to exactly 100.
function wholePercents(shares) {
  const exact = shares.map((x) => x * 100), whole = exact.map(Math.floor);
  const order = exact.map((x, i) => i).sort((i, j) => (exact[j] - whole[j]) - (exact[i] - whole[i]));
  for (let i = 0, left = 100 - whole.reduce((t, x) => t + x, 0); i < left; i++) whole[order[i]]++;
  return whole;
}

function shareFilters(s) {
  const goals = userGoals || {};
  const list = [];
  const add = (key, label, thumb, draw) => list.push({ key, label, thumb, draw });
  const today = localKey(new Date());
  // Nothing to put on it: the picture gets only the logo, and the screen says why.
  const none = (key, label, thumb, why, go, action) => list.push({ key, label, thumb, empty: { why, go, action }, draw: (ctx, a) => {
    shade(ctx, a, "top", 0.24);
    brandMark(ctx, a, shDate(today));
  } });
  const offline = (what) => `Your ${what} couldn't load. Check your connection, then open Share again.`;

  add("brand", "TorchRep", "/brand/favicon.png", (ctx, a) => {
    shade(ctx, a, "top", 0.26);
    shade(ctx, a, "bottom", 0.34, "190,70,0", 0.8);
    brandMark(ctx, a, shDate(today));
    words(ctx, "Training with", 60, a.bottom - 110 * a.u, { size: 52 * a.u, weight: 800 });
    words(ctx, "TorchRep", 60, a.bottom - 20 * a.u, { size: 92 * a.u, color: "#ffb02e" });
  });

  if (s.sets.length) {
    const sum = shareSummary(s);
    add("workout", "Workout", "/icons/dumbbell.webp", (ctx, a) => {
      const max = s.format === "story" ? 5 : 4;
      const rows = sum.rows.slice(0, sum.rows.length > max ? max - 1 : max);
      const more = sum.rows.length - rows.length;
      const rowH = 76 * a.u;
      shade(ctx, a, "top", 0.24);
      shade(ctx, a, "bottom", s.format === "story" ? 0.68 : 0.82, "12,6,18", 0.94);
      brandMark(ctx, a, shDate(s.day));
      let y = a.bottom - rows.length * rowH - (more ? 54 * a.u : 0) - 96 * a.u;
      if (!shareState?.editingTitle) words(ctx, shareState?.title || sum.title, 60, y, { size: 94 * a.u, max: a.W - 120 });
      if (shareState) shareState.titleBox = { x: 60, y: y - 94 * a.u * 0.85, w: a.W - 120, h: 94 * a.u * 1.15, size: 94 * a.u };
      words(ctx, [`${sum.rows.length} exercise${sum.rows.length === 1 ? "" : "s"}`, `${sum.sets} set${sum.sets === 1 ? "" : "s"}`, ...(sum.minutes ? [fmtLength(sum.minutes)] : [])].join("  ·  "),
        60, y + 62 * a.u, { size: 36 * a.u, color: "#ffb02e", max: a.W - 120 });
      y += 96 * a.u;
      for (const r of rows) {
        box(ctx, 60, y, a.W - 120, 2, 1, "rgba(255,255,255,.28)");
        ctx.font = `900 ${40 * a.u}px ${CARD_FONT}`;
        const bestW = ctx.measureText(r.best).width;
        const prW = r.pr ? 90 * a.u : 0;
        words(ctx, r.name, 60, y + 52 * a.u, { size: 38 * a.u, weight: 800, max: a.W - 120 - bestW - prW - 40 });
        words(ctx, r.best, a.W - 60 - prW, y + 52 * a.u, { size: 40 * a.u, align: "right" });
        if (r.pr) {
          box(ctx, a.W - 60 - 70 * a.u, y + 18 * a.u, 70 * a.u, 42 * a.u, 12, "#ff9600");
          say(ctx, "PR", a.W - 60 - 35 * a.u, y + 49 * a.u, { size: 27 * a.u, weight: 900, align: "center" });
        }
        y += rowH;
      }
      if (more) words(ctx, `+ ${more} more`, 60, y + 40 * a.u, { size: 32 * a.u, weight: 800, color: "rgba(255,255,255,.75)" });
    });

    // The best new record: the row marked PR with the biggest gain over their old best.
    const best = sum.rows.find((r) => r.pr);
    if (best) {
      add("pr", "New PR", "/icons/trophy.webp", (ctx, a) => {
        shade(ctx, a, "top", 0.24);
        shade(ctx, a, "bottom", s.format === "story" ? 0.56 : 0.7, "200,80,0", 0.94);
        brandMark(ctx, a, shDate(s.day));
        words(ctx, "NEW PR", 60, a.bottom - 270 * a.u, { size: 56 * a.u, color: "#ffe08a" });
        words(ctx, best.best, 56, a.bottom - 110 * a.u, { size: 156 * a.u, max: a.W - 112 });
        words(ctx, best.name, 60, a.bottom - 24 * a.u, { size: 56 * a.u, weight: 800, max: a.W - 120 });
      });
    } else none("pr", "New PR", "/icons/trophy.webp", "No new record in your latest workout. Lift heavier than your best on an exercise and it shows up here.", "#/", "Go train");
  } else {
    const why = s.setsFailed ? offline("workout") : null;
    none("workout", "Workout", "/icons/dumbbell.webp", why || "No workout logged yet. Log a set and your summary shows up here.", why ? null : "#/", "Start a workout");
    none("pr", "New PR", "/icons/trophy.webp", why || "No records yet. Log your lifts, then beat your best to show it off here.", why ? null : "#/", "Start a workout");
  }

  if (s.streak >= 1) {
    add("streak", "Streak", "/icons/fire.webp", (ctx, a) => {
      shade(ctx, a, "top", 0.3, "229,72,77", 0.85);
      shade(ctx, a, "bottom", 0.52, "230,100,0", 0.94);
      brandMark(ctx, a);
      icon(ctx, "fire", a.W / 2 - 80 * a.u, a.bottom - 530 * a.u, 160 * a.u);
      words(ctx, String(s.streak), a.W / 2, a.bottom - 110 * a.u, { size: 270 * a.u, align: "center" });
      words(ctx, "DAY STREAK", a.W / 2, a.bottom - 20 * a.u, { size: 60 * a.u, align: "center", color: "#ffe08a" });
    });
  } else none("streak", "Streak", "/icons/fire.webp", s.streakFailed ? offline("streak") : "No streak going right now. Log a workout to start one.", s.streakFailed ? null : "#/", "Start a workout");

  if (s.game) {
    const g = s.game;
    add("level", "Level", "/icons/medal.webp", (ctx, a) => {
      shade(ctx, a, "top", 0.24, "60,20,90");
      shade(ctx, a, "bottom", s.format === "story" ? 0.52 : 0.62, "60,20,90", 0.95);
      brandMark(ctx, a);
      const r = 130 * a.u;
      medallion(ctx, 60 + r, a.bottom - r - 20, r, g.level);
      const x = 60 + r * 2 + 44, w = a.W - x - 60;
      words(ctx, g.title, x, a.bottom - 160 * a.u, { size: 70 * a.u, color: "#ffc800", max: w });
      words(ctx, `${fmtNumber(g.xp)} XP`, x, a.bottom - 90 * a.u, { size: 44 * a.u, weight: 800, max: w });
      if (s.streak > 1) words(ctx, `${s.streak}-day streak`, x, a.bottom - 32 * a.u, { size: 36 * a.u, weight: 800, color: "rgba(255,255,255,.8)", max: w });
    });
  } else none("level", "Level", "/icons/medal.webp", offline("level"));

  if (s.food) {
    const f = s.food;
    const macros = [["Protein", f.protein, goals.protein, "#ff6b6b"], ["Carbs", f.carbs, goals.carbs, "#ffc800"], ["Fat", f.fat, goals.fat, "#1cb0f6"]];
    add("fuel", "Nutrition", "/icons/salad.webp", (ctx, a) => {
      shade(ctx, a, "top", 0.24);
      shade(ctx, a, "bottom", s.format === "story" ? 0.64 : 0.76, "20,70,0", 0.95);
      brandMark(ctx, a, shDate(today));
      words(ctx, "Fuel today", 60, a.bottom - 460 * a.u, { size: 48 * a.u, weight: 800, color: "#b8f27a" });
      const kcal = fmtNumber(Math.round(f.kcal));
      words(ctx, kcal, 56, a.bottom - 320 * a.u, { size: 148 * a.u });
      words(ctx, goals.kcal ? `of ${fmtNumber(goals.kcal)} kcal` : "kcal", 66 + textWidth(kcal, 148 * a.u), a.bottom - 322 * a.u, { size: 40 * a.u, weight: 800 });
      let y = a.bottom - 270 * a.u;
      for (const [name, v, goal, color] of macros) {
        words(ctx, name, 60, y + 34 * a.u, { size: 36 * a.u, weight: 800 });
        words(ctx, `${fmtNumber(Math.round(v))}${goal ? ` / ${fmtNumber(goal)}` : ""} g`, a.W - 60, y + 34 * a.u, { size: 36 * a.u, align: "right" });
        box(ctx, 60, y + 54 * a.u, a.W - 120, 16 * a.u, 8, "rgba(255,255,255,.26)");
        if (v > 0) box(ctx, 60, y + 54 * a.u, Math.max(16, (a.W - 120) * (goal ? Math.min(1, v / goal) : 1)), 16 * a.u, 8, color);
        y += 94 * a.u;
      }
    });
  } else none("fuel", "Nutrition", "/icons/salad.webp", s.foodFailed ? offline("food log") : "No food logged today. Log a meal and your calories, protein, carbs and fat show up here.", s.foodFailed ? null : "#/meals", "Log food");

  // How today's calories split between the three macros (4, 4 and 9 kcal a gram).
  const parts = s.food ? [["PROTEIN", s.food.protein, 4, "#ff6b6b"], ["CARBS", s.food.carbs, 4, "#ffc800"], ["FAT", s.food.fat, 9, "#1cb0f6"]] : [];
  const macroKcal = parts.reduce((t, [, grams, each]) => t + grams * each, 0);
  if (macroKcal > 0) {
    const shares = parts.map(([, grams, each]) => (grams * each) / macroKcal);
    const percents = wholePercents(shares);
    add("macros", "Macros", "/icons/egg.webp", (ctx, a) => {
      shade(ctx, a, "top", 0.24);
      shade(ctx, a, "bottom", s.format === "story" ? 0.66 : 0.8, "12,6,18", 0.94);
      brandMark(ctx, a, shDate(today));
      const r = 180 * a.u, cx = a.W / 2, cy = a.bottom - 190 * a.u - r;
      words(ctx, "Today's macros", cx, cy - r - 70 * a.u, { size: 70 * a.u, align: "center" });
      ctx.save();
      ctx.lineWidth = 50 * a.u;
      ctx.shadowColor = "rgba(0,0,0,.45)";
      ctx.shadowBlur = 18;
      let from = -Math.PI / 2;
      parts.forEach(([, , , color], i) => {
        const to = from + shares[i] * Math.PI * 2;
        if (shares[i] > 0) {
          ctx.strokeStyle = color;
          ctx.beginPath();
          ctx.arc(cx, cy, r, from, to);
          ctx.stroke();
        }
        from = to;
      });
      ctx.restore();
      words(ctx, fmtNumber(Math.round(s.food.kcal)), cx, cy + 22 * a.u, { size: 96 * a.u, align: "center", max: r * 1.6 });
      words(ctx, "kcal", cx, cy + 74 * a.u, { size: 38 * a.u, weight: 800, align: "center", color: "rgba(255,255,255,.85)" });
      const col = (a.W - 120) / parts.length;
      parts.forEach(([name, grams, , color], i) => {
        const x = 60 + col * i + col / 2;
        words(ctx, `${fmtNumber(Math.round(grams))} g`, x, a.bottom - 80 * a.u, { size: 68 * a.u, align: "center", max: col - 20 });
        words(ctx, name, x, a.bottom - 36 * a.u, { size: 30 * a.u, align: "center", color });
        words(ctx, `${percents[i]}%`, x, a.bottom + 4 * a.u, { size: 30 * a.u, weight: 800, align: "center", color: "rgba(255,255,255,.8)" });
      });
    });
  } else {
    const why = s.foodFailed ? offline("food log")
      : s.food ? "Today's food has calories, but no protein, carbs or fat figures to split."
      : "No food logged today. Log a meal and your protein, carbs and fat split shows up here.";
    none("macros", "Macros", "/icons/egg.webp", why, s.foodFailed ? null : "#/meals", "Log food");
  }

  if (s.water) {
    add("water", "Water", "/icons/drop.webp", (ctx, a) => {
      shade(ctx, a, "top", 0.24);
      shade(ctx, a, "bottom", 0.48, "0,60,120", 0.95);
      brandMark(ctx, a, shDate(today));
      const n = s.water.glasses, goal = Math.max(n, s.water.goal || n);
      words(ctx, `${n} of ${s.water.goal}`, a.W / 2, a.bottom - 160 * a.u, { size: 150 * a.u, align: "center" });
      words(ctx, "GLASSES OF WATER", a.W / 2, a.bottom - 90 * a.u, { size: 44 * a.u, align: "center", color: "#a9e4ff" });
      const shown = Math.min(goal, 12), size = Math.min(70 * a.u, (a.W - 120) / shown);
      for (let i = 0; i < shown; i++) {
        ctx.save();
        ctx.globalAlpha = i < n ? 1 : 0.25;
        icon(ctx, "drop", a.W / 2 - (shown * size) / 2 + i * size, a.bottom - 60 * a.u, size * 0.85);
        ctx.restore();
      }
    });
  } else none("water", "Water", "/icons/drop.webp", s.waterFailed ? offline("water log") : "No water logged today. Add a glass on the Meals screen and it shows up here.", s.waterFailed ? null : "#/meals", "Log water");

  if (s.code) {
    const chars = [...s.code];
    const colors = ["#ff9600", "#ffc800", "#ce82ff", "#1cb0f6", "#58cc02", "#ff4b4b"];
    add("invite", "Invite", "/icons/handshake.webp", (ctx, a) => {
      shade(ctx, a, "top", 0.24);
      shade(ctx, a, "bottom", s.format === "story" ? 0.54 : 0.64, "30,14,60", 0.95);
      brandMark(ctx, a);
      words(ctx, "Join my squad!", a.W / 2, a.bottom - 250 * a.u, { size: 92 * a.u, align: "center" });
      const tile = Math.min(120 * a.u, (a.W - 120 - 14 * (chars.length - 1)) / chars.length);
      let x = (a.W - (tile * chars.length + 14 * (chars.length - 1))) / 2;
      const y = a.bottom - 210 * a.u;
      chars.forEach((ch, i) => {
        box(ctx, x, y, tile, tile * 1.15, 22, colors[i % colors.length]);
        say(ctx, ch, x + tile / 2, y + tile * 0.84, { size: Math.round(tile * 0.72), weight: 900, align: "center" });
        x += tile + 14;
      });
      words(ctx, `torchrep.com/add/${s.code}`, a.W / 2, a.bottom - 10 * a.u, { size: 40 * a.u, weight: 800, align: "center", max: a.W - 120 });
    });
  } else none("invite", "Invite", "/icons/handshake.webp", offline("friend code"));
  return list;
}

const filterNow = () => shFilters.find((f) => f.key === shareState.filter) || shFilters[0];

/* ---------- the screen ---------- */

const TK_ICONS = {
  b: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
  c: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
  s: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11z"/>',
  w: '<path d="M14 14V5a2 2 0 0 0-4 0v9a4 4 0 1 0 4 0z"/><path d="M12 9v8"/>',
  adjust: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.5"/><circle cx="8" cy="17" r="2.5"/>',
  stickers: '<path d="M20 12a8 8 0 1 1-8-8c0 5 3 8 8 8z"/><path d="M12 4l8 8M8.5 13.5c1 1.6 3.5 1.6 4.5 0"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  upload: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  back: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
  save: '<path d="M12 4v11M7.500 10.500 12 15l4.500-4.500M5 20h14"/>',
  flip: '<path d="M4 9a8 8 0 0 1 14-3l2 2M20 15a8 8 0 0 1-14 3l-2-2M20 4v4h-4M4 20v-4h4"/>',
};
const tkIcon = (name) => `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TK_ICONS[name]}</svg>`;
const tkRail = (act, name, label, extra = "") => `<button type="button" data-share="${act}" ${extra}>${tkIcon(name)}<span>${label}</span></button>`;

function drawShare() {
  const s = shareState;
  const f = SHARE_FORMATS[s.format], p = SHARE_PLATFORMS[s.platform];
  app.innerHTML = `
    <div class="tk">
      <header class="tk-top">
        <button type="button" class="tk-close" data-go="#/" data-return aria-label="Close">${tkIcon("close")}</button>
        <div class="tk-platforms" role="radiogroup" aria-label="Where you're posting">${Object.entries(SHARE_PLATFORMS).map(([k, x]) =>
          `<button type="button" role="radio" data-share-platform="${k}" aria-checked="${k === s.platform}" class="${k === s.platform ? "active" : ""}">${x.label}</button>`).join("")}</div>
      </header>
      <div class="tk-stage">
        <span class="tk-flash" aria-hidden="true"></span>
        <canvas id="share-canvas" width="${f.w}" height="${f.h}" tabindex="0" role="application"
          aria-label="Your ${p.label} picture. Left and right arrows change the filter. Enter picks a sticker, arrows move it, plus and minus resize it, square brackets turn it, Delete removes it."></canvas>
        <div class="tk-empty" id="tk-empty" role="status" hidden><p></p><button type="button"></button></div>
        <nav class="tk-rail" aria-label="Camera">
          ${tkRail("flip", "flip", "Flip", 'class="tk-live-only"')}
          ${tkRail("stickers", "stickers", "Stickers")}
          <label>${tkIcon("upload")}<span>Upload</span><input type="file" accept="image/*" class="share-photo-input" hidden></label>
          ${tkRail("color", "back", "Color")}
          ${tkRail("adjust", "adjust", "Edit", 'class="tk-shot-only"')}
          ${tkRail("save", "save", "Save", 'class="tk-shot-only"')}
        </nav>
      </div>
      <footer class="tk-bottom">
        ${Object.keys(p.formats).length > 1 ? `<div class="tk-formats" role="radiogroup" aria-label="Size">${Object.entries(p.formats).map(([k, label]) =>
          `<button type="button" role="radio" data-share-format="${k}" aria-checked="${k === s.format}" class="${k === s.format ? "active" : ""}">${label}<small>${SHARE_FORMATS[k].ratio}</small></button>`).join("")}</div>` : ""}
        <p class="tk-name" id="tk-name" aria-live="polite"></p>
        <div class="tk-wheel">
          <div class="tk-track" id="tk-track">${shFilters.map((x) =>
            `<button type="button" data-share-filter="${x.key}" class="${x.empty ? "empty" : ""}" aria-label="${x.label} filter${x.empty ? ", nothing to show yet" : ""}"><img src="${x.thumb}" alt=""></button>`).join("")}</div>
          <span class="tk-ring" aria-hidden="true"></span>
        </div>
        <div class="tk-adjust" id="tk-adjust" role="group" aria-label="Edit your photo"></div>
        <div class="tk-actions">
          <button type="button" class="tk-text" data-share="retake">Retake</button>
          <small id="tk-capture-word"></small>
          <button type="button" class="tk-next" data-share="next">Next</button>
        </div>
      </footer>

      <dialog class="tk-sheet" id="tk-stickers" aria-label="Stickers">
        <div class="tk-sheet-in">
          <div class="tk-sheet-head"><h2>Add a sticker</h2><button type="button" class="tk-x" data-share="shut" aria-label="Close">✕</button></div>
          <div class="tk-packs">${Object.entries(SH_PACKS).map(([k, label]) => `<button type="button" data-share-pack="${k}">${label}</button>`).join("")}</div>
          <div class="tk-flames">${SH_FLAMES.map((x) => `<button type="button" data-share-flame="${x}">${flameName(x)}</button>`).join("")}</div>
          <div class="tk-grid" id="tk-grid"></div>
        </div>
      </dialog>

      <dialog class="tk-sheet" id="tk-post" aria-label="Post">
        <div class="tk-sheet-in">
          <div class="tk-sheet-head"><h2>Post to ${p.label}</h2><button type="button" class="tk-x" data-share="shut" aria-label="Close">✕</button></div>
          <div class="tk-post-row">
            <img id="tk-preview" alt="Your finished picture">
            <textarea id="share-caption" aria-label="Caption" rows="6" maxlength="600"></textarea>
          </div>
          <div class="tk-post-actions">
            <button type="button" class="tk-share tk-copy" data-share="copy">Copy caption</button>
            <button type="button" class="tk-share" data-share="share">Share</button>
          </div>
          <p class="error" id="share-error" role="alert"></p>
          <button type="button" class="tk-text" data-share="save">Save image</button>
          <p class="tk-note">Paste the caption into your post. Your photo stays on your phone.</p>
        </div>
      </dialog>
    </div>`;
  attachStage($("#share-canvas"));
  attachWheel($("#tk-track"));
  showCamera(); // paints the card, and puts the viewfinder back if the camera is on
  // Words need the font, and art needs loading, before everything looks right.
  Promise.all(["/brand/logo-on-dark.webp", "/icons/fire.webp", "/icons/drop.webp"].map(loadImage)).then(() => current?.view === "share" && repaintSoon());
}

// The last step: the finished picture beside the caption, then out to the app they picked.
function openPost() {
  $("#share-caption").value = shareState.caption ?? shareCaption();
  $("#share-error").textContent = "";
  $(".tk-copy").textContent = COPY_LABEL;
  $('#tk-post [data-share="share"]').textContent = "Share";
  $('#tk-post [data-share="save"]').textContent = "Save image";
  paintShareCard(true);
  $("#tk-preview").src = $("#share-canvas").toDataURL("image/jpeg", 0.8);
  $("#tk-post").showModal();
}

/* ---------- the carousel ---------- */

function markFilter() {
  for (const b of document.querySelectorAll("[data-share-filter]")) {
    const on = b.dataset.shareFilter === shareState.filter;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", on);
  }
  const name = $("#tk-name"), f = filterNow();
  if (name) name.textContent = f.label;
  const note = $("#tk-empty");
  if (!note) return;
  note.hidden = !f.empty;
  $(".tk-next").disabled = !!f.empty;
  if (!f.empty) return;
  note.querySelector("p").textContent = f.empty.why;
  const go = note.querySelector("button");
  go.hidden = !f.empty.go;
  if (f.empty.go) { go.dataset.go = f.empty.go; go.textContent = f.empty.action; }
}

function setFilter(key, { scroll = true } = {}) {
  const changed = key !== shareState.filter;
  shareState.filter = key;
  if (changed) shareState.caption = null; // new words for a new picture
  markFilter();
  if (scroll) { wheelTouched = false; centerFilter(true); } // a tap or swipe chose it: just slide there
  repaintSoon();
}

function centerFilter(smooth) {
  const track = $("#tk-track"), b = track?.querySelector(`[data-share-filter="${shareState.filter}"]`);
  if (b) track.scrollTo({ left: b.offsetLeft + b.offsetWidth / 2 - track.clientWidth / 2, behavior: smooth ? "smooth" : "auto" });
}

const stepFilter = (by) => {
  const i = shFilters.findIndex((x) => x.key === shareState.filter);
  const next = shFilters[Math.max(0, Math.min(shFilters.length - 1, i + by))];
  if (next) setFilter(next.key);
};

// Sliding the row picks whichever circle lands in the middle.
let wheelTimer = 0;
let wheelTouched = false; // only their own sliding changes the filter, not our centering
function attachWheel(track) {
  markFilter();
  centerFilter(false);
  wheelTouched = false;
  for (const type of ["pointerdown", "wheel", "touchstart"]) track.addEventListener(type, () => { wheelTouched = true; }, { passive: true });
  track.addEventListener("scroll", () => {
    if (!wheelTouched) return;
    const mid = track.scrollLeft + track.clientWidth / 2;
    let best = null, gap = Infinity;
    for (const b of track.children) {
      const d = Math.abs(b.offsetLeft + b.offsetWidth / 2 - mid);
      if (d < gap) { gap = d; best = b; }
    }
    if (best && best.dataset.shareFilter !== shareState.filter) setFilter(best.dataset.shareFilter, { scroll: false });
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { wheelTouched = false; }, 250);
  }, { passive: true });
}

// The words that go with the picture, matched to the filter and where it's going.
function shareCaption() {
  const s = shareState;
  const { tags } = SHARE_PLATFORMS[s.platform];
  if (filterNow().empty) return `Training with TorchRep 🔥 ${tags}`;
  const key = s.filter;
  if (key === "invite") return `Join my squad on TorchRep! My friend code is ${s.code} 🔥 Tap to add me: ${inviteLink(s.code)}`;
  if (key === "level") return `Level ${s.game?.level} (${s.game?.title}) on TorchRep! 🔥 ${tags}`;
  if (key === "streak") return `${s.streak} day${s.streak === 1 ? "" : "s"} in a row on TorchRep 🔥 ${tags}`;
  if (key === "fuel") return `Fueled up today 🥗 ${tags}`;
  if (key === "macros") return `Today's intake: ${fmtNumber(Math.round(s.food.kcal))} kcal, ${Math.round(s.food.protein)} g protein, ${Math.round(s.food.carbs)} g carbs, ${Math.round(s.food.fat)} g fat 🥗 ${tags}`;
  if (key === "water") return `Staying hydrated 💧 ${tags}`;
  if (["workout", "pr"].includes(key)) {
    const sum = shareSummary(s);
    const best = key === "pr" && sum.rows.find((r) => r.pr);
    if (best) return `New PR: ${best.name}, ${best.best} 🏅 ${tags}`;
    return `${sum.title}: ${sum.rows.length} exercise${sum.rows.length === 1 ? "" : "s"}, ${sum.sets} set${sum.sets === 1 ? "" : "s"}${sum.minutes ? `, ${fmtLength(sum.minutes)}` : ""}${sum.prs ? `, ${sum.prs} PR${sum.prs === 1 ? "" : "s"}` : ""} 💪 ${tags}`;
  }
  return `Training with TorchRep 🔥 ${tags}`;
}

// The short invite link for a friend code: it opens the app and offers to add them.
const inviteLink = (code) => {
  const local = /(^|\.)localhost$/.test(location.hostname) || location.hostname === "127.0.0.1";
  return `${local ? location.origin : "https://torchrep.com"}/add/${code}`;
};

/* ---------- painting the card ---------- */

function paintBackground(ctx, W, H) {
  const s = shareState;
  if (s.live) return; // the viewfinder is behind the canvas
  if (s.photo) {
    const v = s.view, p = editedPhoto();
    const pw = p.naturalWidth || p.width, ph = p.naturalHeight || p.height;
    const scale = Math.max(W / pw, H / ph) * v.zoom;
    const w = pw * scale, h = ph * scale;
    const ox = (w - W) / 2, oy = (h - H) / 2; // how far it can move each way and still cover the card
    v.dx = Math.max(-ox, Math.min(ox, v.dx));
    v.dy = Math.max(-oy, Math.min(oy, v.dy));
    ctx.drawImage(p, (W - w) / 2 + v.dx, (H - h) / 2 + v.dy, w, h);
    return;
  }
  const b = SH_BACKGROUNDS[s.bg] || SH_BACKGROUNDS.night;
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, b.stops[0]);
  g.addColorStop(1, b.stops[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, H * 0.34, 20, W / 2, H * 0.34, Math.max(W, H) * 0.45);
  glow.addColorStop(0, `rgba(${b.glow},.35)`);
  glow.addColorStop(1, `rgba(${b.glow},0)`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
}

function paintShareCard(forExport = false) {
  const canvas = $("#share-canvas");
  if (!canvas || !shareState || !shFilters.length) return;
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height, format = shareState.format;
  ctx.clearRect(0, 0, W, H);
  paintBackground(ctx, W, H);
  const story = format === "story";
  ctx.save();
  filterNow().draw(ctx, { W, H, top: story ? 150 : 56, bottom: story ? H - 340 : H - 56, u: story ? 1 : format === "post" ? 0.9 : 0.82 });
  ctx.restore();
  paintStickers(ctx, canvas, forExport);
}

/* ---------- their stickers ---------- */
// x and y are a sticker's middle as a share of the card, so a change of size keeps the layout.

const flameName = (f) => f[0].toUpperCase() + f.slice(1);
const SH_MIN = 0.3, SH_MAX = 2.6;
const clampSize = (v) => Math.max(SH_MIN, Math.min(SH_MAX, v));
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const picked = () => shareState?.stickers.find((x) => x.id === shareState.sel);
let shNextId = 1;

// Its size on the card, or null until the picture has loaded.
function stickerBox(st) {
  const img = shImg(st.src);
  if (!img) return null;
  const k = (SH_STICKER_SIZE / Math.max(img.naturalWidth, img.naturalHeight)) * st.s;
  return { img, w: img.naturalWidth * k, h: img.naturalHeight * k };
}

function addSticker(src, start = 1) {
  const s = shareState;
  const n = s.stickers.length % 5;
  const st = { id: shNextId++, src, x: 0.5 + (n - 2) * 0.04, y: 0.4 + (n - 2) * 0.035, s: start, r: 0 };
  s.stickers.push(st);
  s.sel = st.id;
  repaintSoon();
}

function removeSticker(st) {
  shareState.stickers = shareState.stickers.filter((x) => x !== st);
  shareState.sel = null;
  repaintSoon();
}

// Where the picked sticker's two handles are, in card pixels (kept on the card).
function handles(st, b, canvas) {
  const r = 15 * (canvas.width / (canvas.getBoundingClientRect().width || 360));
  const cos = Math.cos(st.r), sin = Math.sin(st.r);
  const at = (sx, sy) => {
    const x = (sx * b.w) / 2, y = (sy * b.h) / 2;
    return { x: Math.max(r, Math.min(canvas.width - r, st.x * canvas.width + x * cos - y * sin)), y: Math.max(r, Math.min(canvas.height - r, st.y * canvas.height + x * sin + y * cos)) };
  };
  return { r, remove: at(-1, -1), size: at(1, 1) };
}

function paintStickers(ctx, canvas, forExport) {
  const W = canvas.width, H = canvas.height;
  for (const st of shareState.stickers) {
    const b = stickerBox(st);
    if (!b) continue;
    ctx.save();
    ctx.translate(st.x * W, st.y * H);
    ctx.rotate(st.r);
    ctx.drawImage(b.img, -b.w / 2, -b.h / 2, b.w, b.h);
    ctx.restore();
  }
  const st = picked(), b = st && stickerBox(st);
  if (!b || forExport) return; // the outline and handles are never part of the picture
  const h = handles(st, b, canvas), px = h.r / 15;
  ctx.save();
  ctx.translate(st.x * W, st.y * H);
  ctx.rotate(st.r);
  ctx.lineWidth = 4 * px;
  ctx.strokeStyle = "rgba(0,0,0,.45)";
  ctx.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
  ctx.lineWidth = 2 * px;
  ctx.strokeStyle = "#fff";
  ctx.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
  ctx.restore();
  for (const [point, mark, fill] of [[h.remove, "✕", "#e5484d"], [h.size, "⤡", "#ff9600"]]) {
    ctx.beginPath(); ctx.arc(point.x, point.y, h.r, 0, Math.PI * 2);
    ctx.fillStyle = fill; ctx.fill();
    ctx.lineWidth = 2.5 * px; ctx.strokeStyle = "#fff"; ctx.stroke();
    ctx.textBaseline = "middle";
    say(ctx, mark, point.x, point.y + px, { size: Math.round(17 * px), weight: 900, align: "center" });
    ctx.textBaseline = "alphabetic";
  }
}

// The topmost sticker under a point on the card.
function stickerAt(p, canvas) {
  for (let i = shareState.stickers.length - 1; i >= 0; i--) {
    const st = shareState.stickers[i], b = stickerBox(st);
    if (!b) continue;
    const dx = p.x - st.x * canvas.width, dy = p.y - st.y * canvas.height;
    const cos = Math.cos(-st.r), sin = Math.sin(-st.r);
    if (Math.abs(dx * cos - dy * sin) <= b.w / 2 && Math.abs(dx * sin + dy * cos) <= b.h / 2) return st;
  }
  return null;
}

// A word sticker: chunky tilted letters with a white rim, as a picture like the others.
const wordImages = new Map();
function wordSticker(text, color) {
  if (!wordImages.has(text)) {
    const c = document.createElement("canvas"), ctx = c.getContext("2d");
    const font = `italic 900 150px ${CARD_FONT}`;
    ctx.font = font;
    c.width = Math.ceil(ctx.measureText(text).width) + 100;
    c.height = 230;
    ctx.font = font; // resizing a canvas forgets it
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    const x = c.width / 2, y = c.height / 2 + 6;
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 40; ctx.strokeText(text, x, y);
    ctx.strokeStyle = "#3b1600"; ctx.lineWidth = 16; ctx.strokeText(text, x, y);
    ctx.fillStyle = color; ctx.fillText(text, x, y);
    wordImages.set(text, c.toDataURL("image/png"));
  }
  return wordImages.get(text);
}

// The stickers in a category, as { src, name, start }.
function packStickers(pack, flame) {
  const name = flameName(flame);
  if (pack === "flames") {
    return [
      ...Array.from({ length: SH_POSES }, (_, i) => ({ src: `/site/chars/${flame}-${i}.webp`, name: `${name} sticker ${i + 1}`, start: 1 })),
      ...SH_MOODS[flame].map((m) => ({ src: `/squad/${flame}-${m}.webp`, name: `${name}, ${m}`, start: 1 })),
    ];
  }
  if (pack === "cards") {
    return SH_FLAMES.flatMap((f) => ["a1", "a2", "a3", "a4", "b1", "b2", "b3", "b4"].map((n) => ({ src: `/memory/${f}-${n}.webp`, name: `${flameName(f)} card ${n}`, start: 0.8 })));
  }
  if (pack === "words") return SH_WORDS.map(([text, color]) => ({ src: wordSticker(text, color), name: text, start: 1.4 }));
  if (pack === "cardio") return SH_CARDIO.map((n) => ({ src: `/cardio/${n}.webp`, name: n, start: 0.7 }));
  return (pack === "gym" ? SH_GYM : SH_FOOD).map((n) => ({ src: `/icons/${n}.webp`, name: n, start: 0.55 }));
}

// The sticker tray: a category, then tap one. Flames are picked one flame at a time.
function drawTray() {
  const s = shareState;
  for (const [attr, now] of [["pack", s.pack], ["flame", s.flame]]) {
    for (const b of document.querySelectorAll(`[data-share-${attr}]`)) {
      const on = b.dataset[attr === "pack" ? "sharePack" : "shareFlame"] === now;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on);
    }
  }
  $(".tk-flames").hidden = s.pack !== "flames";
  const grid = $("#tk-grid");
  grid.className = `tk-grid pk-${s.pack}`; // not just the pack name: ".flames" is already the streak row
  grid.innerHTML = packStickers(s.pack, s.flame).map((x) =>
    `<button type="button" data-share-add="${x.src}" data-start="${x.start}" aria-label="Add ${esc(x.name)} sticker"><img src="${x.src}" alt="" loading="lazy" decoding="async"></button>`).join("");
  grid.scrollTop = 0;
}

/* ---------- adjusting the photo ---------- */
// Worked out pixel by pixel: canvas's own filters aren't there in every browser (iPhone Safari).
// Only the photo changes, never the filter or the stickers on top.

const SH_TOOLS = { b: "Brightness", c: "Contrast", s: "Saturation", w: "Warmth" }; // each -100 to 100
const SH_LOOKS = {
  original: { label: "Normal", b: 0, c: 0, s: 0, w: 0 },
  vivid: { label: "Vivid", b: 4, c: 25, s: 40, w: 0 },
  warm: { label: "Warm", b: 5, c: 8, s: 10, w: 45 },
  cool: { label: "Cool", b: 0, c: 8, s: 0, w: -45 },
  bw: { label: "B&W", b: 0, c: 30, s: -100, w: 0 },
  fade: { label: "Fade", b: 18, c: -35, s: -25, w: 10 },
};
const SH_EDIT_MAX = 1920; // px on the longer side of the adjusted copy, so sliding stays quick
// What's chosen: one look at a strength of 0-100, and their own tool settings. The two are kept apart,
// so picking another look never touches what they set in Edit.
const freshEdit = () => ({ look: "original", amount: 100, b: 0, c: 0, s: 0, w: 0 });

// What the photo gets: the look at its strength plus their settings, kept to -100..100.
function effectiveEdit(e) {
  const look = SH_LOOKS[e.look], k = e.amount / 100, t = {};
  for (const key in SH_TOOLS) t[key] = Math.max(-100, Math.min(100, look[key] * k + e[key]));
  if (e.look === "bw") t.s = e.s + (-100 - e.s) * k; // at full strength it's black and white, whatever they set
  return t;
}
let editCache = null; // { photo, base: ImageData, canvas, done: the settings it shows }

// Changes `px` (RGBA bytes, clamped on write) in place from `from`.
function adjustPixels(from, px, { b, c, s, w }) {
  const contrast = 1 + c / 200, lift = b * 0.8, color = 1 + s / 100, warm = w * 0.3;
  const tone = new Float32Array(256);
  for (let i = 0; i < 256; i++) tone[i] = Math.max(0, Math.min(255, (i - 128) * contrast + 128 + lift));
  for (let i = 0; i < from.length; i += 4) {
    const r = tone[from[i]], g = tone[from[i + 1]], bl = tone[from[i + 2]];
    const grey = 0.299 * r + 0.587 * g + 0.114 * bl;
    px[i] = grey + (r - grey) * color + warm;
    px[i + 1] = grey + (g - grey) * color;
    px[i + 2] = grey + (bl - grey) * color - warm;
    px[i + 3] = from[i + 3];
  }
}

// The photo as it should be drawn: itself, or the adjusted copy.
function editedPhoto() {
  const s = shareState, photo = s.photo;
  if (s.comparing) return photo; // holding the picture shows it untouched
  const e = s.edit && effectiveEdit(s.edit);
  if (!e || (!e.b && !e.c && !e.s && !e.w)) return photo;
  if (editCache?.photo !== photo) {
    const k = Math.min(1, SH_EDIT_MAX / Math.max(photo.naturalWidth, photo.naturalHeight));
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(photo.naturalWidth * k), height: Math.round(photo.naturalHeight * k) });
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
    editCache = { photo, canvas, base: ctx.getImageData(0, 0, canvas.width, canvas.height), done: "" };
  }
  const settings = `${e.b},${e.c},${e.s},${e.w}`;
  if (editCache.done !== settings) {
    const ctx = editCache.canvas.getContext("2d");
    const out = ctx.createImageData(editCache.base.width, editCache.base.height);
    adjustPixels(editCache.base.data, out.data, e);
    ctx.putImageData(out, 0, 0);
    editCache.done = settings;
  }
  return editCache.canvas;
}

// The editor under the photo, laid out like Instagram's: Filter and Edit tabs; picking an Edit tool
// (or the look that's already on) opens one big slider with Cancel and Done.
function drawAdjust() {
  const s = shareState, panel = $("#tk-adjust");
  if (!panel) return;
  if (!s.adjusting || !s.photo) return void (panel.innerHTML = "");
  const e = s.edit || freshEdit();
  if (s.tool) {
    const strength = s.tool === "look";
    const name = strength ? SH_LOOKS[e.look].label : SH_TOOLS[s.tool];
    const value = Math.round(strength ? e.amount : e[s.tool]);
    panel.innerHTML = `
      <div class="ig-one">
        <p>${name}</p>
        <output id="ig-value">${value}</output>
        <input type="range" min="${strength ? 0 : -100}" max="100" step="1" value="${value}" data-adjust="${strength ? "amount" : s.tool}" aria-label="${name}">
      </div>
      <div class="ig-bar"><button type="button" data-share="tool-cancel">Cancel</button><button type="button" data-share="tool-done">Done</button></div>`;
    return;
  }
  const tab = s.editTab || "filter";
  const body = tab === "filter"
    ? `<div class="ig-looks">${Object.entries(SH_LOOKS).map(([k, x]) =>
        `<button type="button" data-share-look="${k}" class="${k === e.look ? "active" : ""}" aria-pressed="${k === e.look}"><span>${x.label}</span><canvas width="144" height="144" data-look-thumb="${k}"></canvas></button>`).join("")}</div>`
    : `<div class="ig-tools">${Object.entries(SH_TOOLS).map(([k, label]) =>
        `<button type="button" data-share-tool="${k}" class="${e[k] ? "changed" : ""}" aria-label="${label}${e[k] ? `, set to ${e[k]}` : ""}"><span>${label}</span><i>${tkIcon(k)}</i></button>`).join("")}</div>`;
  panel.innerHTML = `
    ${body}
    <div class="ig-bar">
      <div role="tablist">${[["filter", "Filter"], ["edit", "Edit"]].map(([k, label]) =>
        `<button type="button" role="tab" data-share-tab="${k}" aria-selected="${k === tab}" class="${k === tab ? "active" : ""}">${label}</button>`).join("")}</div>
      <button type="button" class="ig-done" data-share="adjusted">Done</button>
    </div>`;
  if (tab === "filter") drawLookThumbs();
}

// Each look, tried on the middle of their own photo.
function drawLookThumbs() {
  const photo = shareState.photo;
  const side = Math.min(photo.naturalWidth, photo.naturalHeight);
  let base = null;
  for (const c of document.querySelectorAll("canvas[data-look-thumb]")) {
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!base) {
      ctx.drawImage(photo, (photo.naturalWidth - side) / 2, (photo.naturalHeight - side) / 2, side, side, 0, 0, c.width, c.height);
      base = ctx.getImageData(0, 0, c.width, c.height);
    }
    const out = ctx.createImageData(c.width, c.height);
    adjustPixels(base.data, out.data, effectiveEdit({ ...freshEdit(), look: c.dataset.lookThumb }));
    ctx.putImageData(out, 0, 0);
  }
}

// A tap picks a look; a tap on the one that's on opens its strength.
function pickLook(key) {
  const s = shareState, e = s.edit || freshEdit();
  if (key === e.look) {
    if (key === "original") return;
    return openTool("look");
  }
  s.edit = { ...e, look: key, amount: 100 };
  for (const b of document.querySelectorAll("[data-share-look]")) { // in place, so the row stays where they scrolled it
    const on = b.dataset.shareLook === key;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", on);
  }
  repaintSoon();
}

function openTool(tool) {
  shareState.toolBefore = { ...(shareState.edit || freshEdit()) };
  shareState.tool = tool;
  drawAdjust();
}

function closeTool(keep) {
  if (!keep) shareState.edit = shareState.toolBefore;
  shareState.tool = null;
  drawAdjust();
  repaintSoon();
}

function setAdjusting(on) {
  Object.assign(shareState, { adjusting: on, tool: null, editTab: "filter", sel: null, comparing: false });
  showCamera();
}

document.addEventListener("input", (ev) => {
  const key = ev.target.dataset?.adjust;
  if (!key || !shareState?.photo) return;
  shareState.edit = { ...(shareState.edit || freshEdit()), [key]: Number(ev.target.value) };
  $("#ig-value").textContent = ev.target.value;
  repaintSoon();
});

/* ---------- on the picture: stickers first, then swipe for the next filter or pinch the photo ---------- */

const freshView = () => ({ zoom: 1, dx: 0, dy: 0 });
let fitFrame = 0;
const repaintSoon = () => { cancelAnimationFrame(fitFrame); fitFrame = requestAnimationFrame(() => paintShareCard()); };

// Tap the workout title on the card and type over it, right where it sits.
function editTitle(canvas) {
  const s = shareState, tb = s.titleBox, stage = canvas.parentElement;
  if (!tb || stage.querySelector(".tk-title-edit")) return;
  const r = canvas.getBoundingClientRect(), sr = stage.getBoundingClientRect(), k = r.width / canvas.width;
  const input = document.createElement("input");
  input.className = "tk-title-edit";
  input.type = "text";
  input.maxLength = 40;
  input.autocomplete = "off";
  input.setAttribute("aria-label", "Workout title");
  input.value = s.title || shareSummary(s).title;
  Object.assign(input.style, { left: `${r.left - sr.left + tb.x * k}px`, top: `${r.top - sr.top + tb.y * k}px`, width: `${tb.w * k}px`, height: `${tb.h * k}px`, fontSize: `${tb.size * k}px`, fontFamily: CARD_FONT });
  s.editingTitle = true;
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    if (keep) s.title = input.value.trim().slice(0, 40) || null;
    s.editingTitle = false;
    input.remove();
    repaintSoon();
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") finish(true); if (e.key === "Escape") finish(false); });
  input.addEventListener("blur", () => finish(true));
  stage.append(input);
  repaintSoon();
  input.focus();
  input.select();
}

function attachStage(canvas) {
  const pts = new Map();
  let mode = null; // "sticker", "handle", "swipe" or "pinch"
  let start = null, last = null;
  const scaleOf = () => canvas.width / canvas.getBoundingClientRect().width; // card px per screen px
  const spot = (e) => {
    const r = canvas.getBoundingClientRect(), k = scaleOf();
    return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
  };
  // The fingers' middle, spread and angle.
  const state = () => {
    const [a, b] = [...pts.values()];
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y), angle: Math.atan2(b.y - a.y, b.x - a.x) } : { x: a.x, y: a.y, dist: 0, angle: 0 };
  };
  const around = (st, p) => ({ dist: Math.hypot(p.x - st.x * canvas.width, p.y - st.y * canvas.height), angle: Math.atan2(p.y - st.y * canvas.height, p.x - st.x * canvas.width) });
  const zoomBy = (grow) => { const v = shareState.view; v.zoom = Math.max(1, Math.min(3, v.zoom * grow)); };

  const compare = (on) => {
    if (!!shareState.comparing === on) return;
    shareState.comparing = on;
    repaintSoon();
  };
  for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, () => compare(false));

  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    if (shareState.adjusting) { // while editing, a hold shows the original; two fingers still fit the photo
      pts.set(e.pointerId, spot(e));
      mode = "pinch";
      last = state();
      start = spot(e);
      return compare(pts.size === 1);
    }
    const p = spot(e);
    pts.set(e.pointerId, p);
    if (pts.size > 1) { mode = "pinch"; last = state(); return; }
    start = p;
    last = state();
    let st = picked(), b = st && stickerBox(st);
    if (b) {
      const h = handles(st, b, canvas), near = (q) => Math.hypot(p.x - q.x, p.y - q.y) <= h.r * 1.5;
      if (near(h.remove)) { mode = null; return removeSticker(st); }
      if (near(h.size)) { mode = "handle"; last = around(st, p); return; }
    }
    st = stickerAt(p, canvas);
    shareState.sel = st?.id ?? null;
    if (st) shareState.stickers = [...shareState.stickers.filter((x) => x !== st), st]; // to the front
    mode = st ? "sticker" : "swipe";
    repaintSoon();
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId) || !mode || mode === "swipe") return;
    const p = spot(e);
    pts.set(e.pointerId, p);
    const st = picked();
    if (mode === "handle" && st) {
      const now = around(st, p);
      if (last.dist) st.s = clampSize(st.s * (now.dist / last.dist));
      st.r += now.angle - last.angle;
      last = now;
      return repaintSoon();
    }
    const now = state();
    const dx = now.x - last.x, dy = now.y - last.y;
    const grow = now.dist && last.dist ? now.dist / last.dist : 1;
    if (st) { // a picked sticker takes the drag or the pinch
      st.x = clamp01(st.x + dx / canvas.width);
      st.y = clamp01(st.y + dy / canvas.height);
      st.s = clampSize(st.s * grow);
      if (now.dist && last.dist) st.r += now.angle - last.angle;
      repaintSoon();
    } else if (mode === "pinch" && shareState.photo) {
      const v = shareState.view;
      v.dx += dx;
      v.dy += dy;
      zoomBy(grow);
      repaintSoon();
    }
    last = now;
  });

  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    const p = spot(e);
    pts.delete(e.pointerId);
    if (pts.size) { last = state(); return; }
    const dx = (p.x - start.x) / scaleOf(), dy = (p.y - start.y) / scaleOf();
    if (e.type === "pointerup" && mode === "swipe" && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.4) stepFilter(dx < 0 ? 1 : -1);
    const tb = shareState.titleBox;
    if (e.type === "pointerup" && mode === "swipe" && Math.hypot(dx, dy) < 8 && tb && !shareState.adjusting && p.x >= tb.x && p.x <= tb.x + tb.w && p.y >= tb.y && p.y <= tb.y + tb.h) editTitle(canvas);
    mode = null;
  };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);

  canvas.addEventListener("wheel", (e) => {
    const st = picked();
    if (!st && !shareState.photo) return;
    e.preventDefault();
    const grow = e.deltaY < 0 ? 1.06 : 1 / 1.06;
    if (st) st.s = clampSize(st.s * grow);
    else zoomBy(grow);
    repaintSoon();
  }, { passive: false });

  // Keyboard: Enter picks a sticker, arrows move it, + and - resize, [ and ] turn, Delete removes.
  // With none picked, left and right change the filter.
  canvas.addEventListener("keydown", (e) => {
    const list = shareState.stickers, st = picked();
    if (e.key === "Enter" && list.length) {
      shareState.sel = list[(list.indexOf(st) + 1) % list.length].id;
    } else if (st) {
      const step = e.shiftKey ? 0.05 : 0.01;
      if (e.key === "Delete" || e.key === "Backspace") removeSticker(st);
      else if (e.key === "Escape") shareState.sel = null;
      else if (e.key === "ArrowLeft") st.x = clamp01(st.x - step);
      else if (e.key === "ArrowRight") st.x = clamp01(st.x + step);
      else if (e.key === "ArrowUp") st.y = clamp01(st.y - step);
      else if (e.key === "ArrowDown") st.y = clamp01(st.y + step);
      else if (e.key === "+" || e.key === "=") st.s = clampSize(st.s * 1.08);
      else if (e.key === "-") st.s = clampSize(st.s / 1.08);
      else if (e.key === "[") st.r -= 0.1;
      else if (e.key === "]") st.r += 0.1;
      else return;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") stepFilter(e.key === "ArrowRight" ? 1 : -1);
    else return;
    e.preventDefault();
    repaintSoon();
  });
}

document.addEventListener("input", (e) => {
  if (e.target.id === "share-caption" && shareState) {
    shareState.caption = e.target.value;
    $(".tk-copy").textContent = COPY_LABEL; // what's on the clipboard is now out of date
  }
});

/* ---------- the camera, live behind the filter ---------- */
// The card is a viewfinder with the filter on top, so they can frame around it; the middle circle
// takes the picture. Nothing is recorded, uploaded or stored.

let camStream = null;
let camFacing = "user";
let camVideo = null; // kept between redraws, and slid under the canvas
let camStarting = false;
let camWanted = false; // on, or to be turned back on when the app returns to the screen
let camAsk = 0; // so a slow answer to an old request never leaves a second camera running

function stopCamera() {
  camAsk++;
  camStream?.getTracks().forEach((t) => t.stop());
  camStream = null;
  camStarting = false;
  camVideo?.remove();
  if (camVideo) camVideo.srcObject = null;
  if (shareState) shareState.live = false;
}

// The viewfinder sits exactly where the card is.
function placeCamera() {
  const canvas = $("#share-canvas");
  if (!canvas || !camVideo?.isConnected) return;
  Object.assign(camVideo.style, { left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`, width: `${canvas.offsetWidth}px`, height: `${canvas.offsetHeight}px` });
}
addEventListener("resize", placeCamera);

// After a redraw, and whenever the camera starts or stops.
function showCamera() {
  const s = shareState, tk = $(".tk");
  if (!tk) return;
  const live = !!s.live;
  tk.classList.toggle("live", live);
  if (live) {
    $(".tk-stage").prepend(camVideo);
    camVideo.play().catch(() => {});
    placeCamera();
  }
  tk.classList.toggle("shot", !!s.photo);
  tk.classList.toggle("adjusting", !!s.photo && !!s.adjusting);
  drawAdjust();
  $("#tk-capture-word").textContent = camStarting ? "Starting the camera…" : live ? "Tap the circle to capture" : s.photo ? "" : "Tap the circle for the camera";
  paintShareCard();
}

// Front (selfie) or back. Asks for exactly that camera; if the device hasn't got one (most
// laptops have no back camera), it uses the one it has and says so.
async function startCamera() {
  stopCamera();
  const ask = camAsk;
  camWanted = true;
  if (!navigator.mediaDevices?.getUserMedia) return toast("This browser can't use the camera. Upload a photo instead.", { error: true });
  camStarting = true;
  showCamera();
  const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
  let stream, fallback = false;
  try {
    try {
      // A laptop's webcam faces the user but rarely says so, so "front" only prefers it; "back" insists.
      const facingMode = camFacing === "user" ? { ideal: "user" } : { exact: "environment" };
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode, ...size }, audio: false });
    } catch (e) {
      if (e.name !== "OverconstrainedError" && e.name !== "NotFoundError") throw e;
      stream = await navigator.mediaDevices.getUserMedia({ video: size, audio: false }); // the camera it has
      fallback = true;
    }
  } catch (e) {
    if (ask !== camAsk) return;
    camStarting = false;
    camWanted = false;
    showCamera();
    return toast(e.name === "NotAllowedError"
      ? "Camera access is blocked. Allow it in your browser's site settings, or upload a photo."
      : "No camera was found. Upload a photo instead.", { error: true });
  }
  if (current?.view !== "share" || ask !== camAsk) return stream.getTracks().forEach((t) => t.stop()); // left while asking
  camStarting = false;
  camStream = stream;
  camVideo ||= Object.assign(document.createElement("video"), { className: "tk-video", muted: true, playsInline: true, autoplay: true });
  camVideo.setAttribute("playsinline", "");
  camVideo.srcObject = stream;
  // Which way it really faces: what the device reports, else what we asked for.
  const facing = stream.getVideoTracks()[0]?.getSettings().facingMode || (fallback ? "user" : camFacing);
  camVideo.classList.toggle("mirror", facing === "user"); // like a mirror, the way selfies look
  shareState.live = true;
  showCamera();
  if (fallback) toast("This device has no back camera, so this is its front one.");
}

function snapPhoto() {
  const video = camVideo;
  if (!video?.videoWidth) return;
  const c = document.createElement("canvas");
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  const ctx = c.getContext("2d");
  if (video.classList.contains("mirror")) { ctx.translate(c.width, 0); ctx.scale(-1, 1); } // the photo matches the preview
  ctx.drawImage(video, 0, 0);
  const flash = $(".tk-flash");
  flash.classList.remove("go"); void flash.offsetWidth; flash.classList.add("go");
  c.toBlob(async (blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const img = await loadImage(url);
    if (!img || current?.view !== "share") return URL.revokeObjectURL(url);
    cameraOff();
    clearSharePhoto();
    Object.assign(shareState, { photo: img, photoUrl: url, view: freshView() });
    drawShare();
  }, "image/jpeg", 0.92);
}

// Turning it off to use a color or a picture instead.
function cameraOff() {
  camWanted = false;
  stopCamera();
}

// The camera doesn't stay on while the app is in the background.
document.addEventListener("visibilitychange", () => {
  if (current?.view !== "share" || !shareState) return;
  if (!document.hidden) { if (camWanted && !camStream && !camStarting && !shareState.photo) startCamera(); }
  else if (camStream || camStarting) { stopCamera(); showCamera(); }
});

/* ---------- sharing ---------- */

const shareBlob = () => new Promise((resolve) => {
  shareState.sel = null;
  paintShareCard(true);
  $("#share-canvas").toBlob(resolve, "image/jpeg", 0.95);
});
const shareFileName = () => `torchrep-${shareState.platform}-${shareState.format}.jpg`;
const COPY_LABEL = "Copy caption";
const SAVED_LABEL = "Saved to downloads ✓";
// Every caption carries #TorchRep, even if they took it out while editing.
function captionNow() {
  const text = $("#share-caption")?.value ?? shareCaption();
  return /#torchrep(?!\w)/i.test(text) ? text : `${text.trimEnd()} #TorchRep`.trimStart();
}

async function shareCard(btn) {
  const err = $("#share-error");
  err.textContent = "";
  btn.disabled = true;
  try {
    // Only the picture is shared: Instagram and TikTok can fail when words come with it, and
    // Facebook drops them. They copy the caption themselves and paste it into their post.
    const blob = await shareBlob();
    const file = new File([blob], shareFileName(), { type: "image/jpeg" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] }); // throws if they close the menu
      btn.textContent = "Shared ✓";
    } else {
      saveCard(blob);
      $('#tk-post [data-share="save"]').textContent = SAVED_LABEL;
      err.textContent = "Sharing isn't available in this browser, so the image was saved instead. Post it from your photos.";
    }
  } catch (e) {
    if (e.name !== "AbortError") err.textContent = "Couldn't share the image. Try Save image instead.";
  }
  btn.disabled = false;
}

// One tap. On a phone this opens the share sheet already holding the picture, where "Save Image"
// puts it in the camera roll (browsers can't write there directly); on a computer it downloads.
async function saveToPhotos(btn) {
  const label = btn.querySelector("span") || btn;
  const was = label.textContent;
  try {
    const blob = await shareBlob();
    const file = new File([blob], shareFileName(), { type: "image/jpeg" });
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
    else saveCard(blob);
    label.textContent = "Saved ✓";
    setTimeout(() => { label.textContent = was; }, 2200);
  } catch (e) {
    if (e.name !== "AbortError") { label.textContent = "Try again"; setTimeout(() => { label.textContent = was; }, 2200); }
  }
}

function saveCard(blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = shareFileName();
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Photos are only for making the post: they live in this page's memory while the share screen
// is open, are never uploaded or stored, and are let go when they leave it (or remove the photo).
function clearSharePhoto() {
  if (shareState?.photoUrl) {
    shareImages.delete(shareState.photoUrl);
    URL.revokeObjectURL(shareState.photoUrl);
  }
  editCache = null;
  if (shareState) Object.assign(shareState, { photo: null, photoUrl: null, view: freshView(), edit: null, adjusting: false, tool: null, comparing: false });
}

document.addEventListener("change", async (ev) => {
  if (!ev.target.classList?.contains("share-photo-input")) return;
  const file = ev.target.files?.[0];
  if (!file) return;
  cameraOff();
  clearSharePhoto();
  const url = URL.createObjectURL(file);
  const img = await loadImage(url);
  if (!img) {
    URL.revokeObjectURL(url);
    toast("That photo couldn't be opened. Try another one.", { error: true });
    return;
  }
  Object.assign(shareState, { photo: img, photoUrl: url, view: freshView() });
  drawShare();
});

function setFormat(format) {
  shareState.format = format;
}

function remember() {
  try {
    localStorage.setItem(SHARE_PLATFORM_KEY, shareState.platform);
    localStorage.setItem(SHARE_FORMAT_KEY, shareState.format);
  } catch { /* storage blocked */ }
}

document.addEventListener("click", async (ev) => {
  if (!shareState || current?.view !== "share") return;
  const s = shareState;
  if (ev.target.matches(".tk-sheet")) return ev.target.close(); // a tap outside the sheet
  const hit = (name) => ev.target.closest(`[data-share-${name}]`);
  const platform = hit("platform"), fmt = hit("format"), filter = hit("filter"), pack = hit("pack"), flame = hit("flame"), add = hit("add");
  if (pack) {
    s.pack = pack.dataset.sharePack;
    return drawTray();
  }
  const tab = hit("tab"), tool = hit("tool"), look = hit("look");
  if (tab) {
    s.editTab = tab.dataset.shareTab;
    return drawAdjust();
  }
  if (tool) return openTool(tool.dataset.shareTool);
  if (look) return pickLook(look.dataset.shareLook);
  if (flame) {
    s.flame = flame.dataset.shareFlame;
    return drawTray();
  }
  if (add) {
    add.closest("dialog").close();
    return addSticker(add.dataset.shareAdd, Number(add.dataset.start) || 1);
  }
  if (platform) {
    s.platform = platform.dataset.sharePlatform;
    s.caption = null; // each app gets its own words
    setFormat(SHARE_PLATFORMS[s.platform].frame);
    remember();
    return drawShare();
  }
  if (fmt) {
    setFormat(fmt.dataset.shareFormat);
    remember();
    return drawShare();
  }
  if (filter) {
    // The middle circle is the shutter; any other slides to the middle.
    if (filter.dataset.shareFilter !== s.filter) return setFilter(filter.dataset.shareFilter);
    if (s.live) return snapPhoto();
    if (!s.photo && !camStarting) return startCamera();
    return;
  }
  const btn = ev.target.closest("[data-share]");
  if (!btn) return;
  const act = btn.dataset.share;
  if (act === "next") return openPost();
  if (act === "adjust") return setAdjusting(!s.adjusting);
  if (act === "adjusted") return setAdjusting(false);
  if (act === "tool-done") return closeTool(true);
  if (act === "tool-cancel") return closeTool(false);
  if (act === "stickers") {
    s.sel = null;
    repaintSoon();
    drawTray();
    return $("#tk-stickers").showModal();
  }
  if (act === "shut") return btn.closest("dialog").close();
  if (act === "flip") { camFacing = camFacing === "user" ? "environment" : "user"; return startCamera(); }
  if (act === "retake") { clearSharePhoto(); return startCamera(); }
  if (act === "color") {
    const keys = Object.keys(SH_BACKGROUNDS);
    // From the camera or a photo, back to the color they had; from a color, on to the next.
    if (!s.live && !camStarting && !s.photo) s.bg = keys[(keys.indexOf(s.bg) + 1) % keys.length];
    cameraOff();
    clearSharePhoto();
    return showCamera();
  }
  if (act === "share") shareCard(btn);
  else if (act === "save") saveToPhotos(btn);
  else if (act === "copy") {
    // Said on the button, like Share and Save image.
    const text = captionNow();
    $("#share-caption").value = shareState.caption = text;
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = "Copied ✓";
      $("#share-error").textContent = "";
    } catch { $("#share-error").textContent = "Couldn't copy. Select the text instead."; }
  }
});
