// Share studio (#/share, #/share/level, #/share/code): a branded image to post on TikTok,
// Instagram or Facebook, or send to a group chat. Three cards:
//   - Workout: the latest workout's exercises with each one's best set, PRs, sets and the streak.
//   - Level: the level and title, in a gold medallion with the squad.
//   - Friend code: an invite to join their squad.
// Each comes in three shapes: Story 9:16 (TikTok, Reels, Stories), Post 4:5 (Instagram feed) and
// Square 1:1 (Facebook). The picture is drawn here on a canvas and handed to the phone's share
// sheet (or saved), so a photo they add never leaves the device. No volume totals, by design.

const SHARE_FORMATS = {
  story: { w: 1080, h: 1920, label: "Story", hint: "TikTok · Reels · Stories" },
  post: { w: 1080, h: 1350, label: "Post", hint: "Instagram feed" },
  square: { w: 1080, h: 1080, label: "Square", hint: "Facebook · Instagram" },
};
const SHARE_KINDS = { workout: "Workout", level: "Level up", medal: "Medal", quests: "Quests", food: "Food log", goals: "Goals", code: "Friend code" };
const SHARE_FORMAT_KEY = "torchrep-share-format";
const CARD_FONT = 'ui-rounded, "SF Pro Rounded", "Nunito", "Varela Round", system-ui, -apple-system, "Segoe UI", sans-serif';
const SQUAD_POSES = ["torch-excited", "spark-excited", "blaze-confident", "ember-curious", "sizzle-delighted"];

const CAMERA_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/></svg>`;

let shareState = null; // { kind, format, day, sets, before, streak, game, code, photo, photoUrl }

async function renderShare() {
  const [, , part, arg] = location.hash.split("/");
  const kind = SHARE_KINDS[part] && part !== "workout" ? part : "workout";
  let format = "story";
  try { format = localStorage.getItem(SHARE_FORMAT_KEY) || "story"; } catch { /* storage blocked */ }
  if (!SHARE_FORMATS[format]) format = "story";
  app.innerHTML = topbar("", { back: "#/" }) + `<span class="skel skel-panel"></span>`.repeat(2);
  const keep = shareState || {};
  // Everything the three cards need, so switching between them is instant.
  const today = localKey(new Date());
  const [data, progress, g, squad, trophy, food] = await Promise.all([
    api("sets?day=latest").catch(() => ({ day: null, sets: [], before: {} })),
    loadProgress().catch(() => null),
    loadGame().catch(() => null),
    api("squad").catch(() => null),
    loadTrophies({ celebrate: false }).catch(() => null),
    api(`meals?day=${today}`).catch(() => ({ items: [] })),
    userGoals == null ? loadGoals().catch(() => null) : null,
  ]);
  if (current?.view !== "share") return;
  const earned = (trophy?.trophies || []).filter((t) => t.tier > 0).sort((a, b) => (b.earnedAt || 0) - (a.earnedAt || 0) || b.tier - a.tier);
  shareState = { ...data, kind, format, streak: progress?.streak || 0, game: g, code: squad?.code || "", friends: squad?.friends?.length || 0,
    medals: earned, medal: earned.find((t) => t.id === arg)?.id || earned[0]?.id || null, meals: food?.items || [], today,
    photo: keep.photo || null, photoUrl: keep.photoUrl || null };
  drawShare();
}

function drawShare() {
  const s = shareState;
  const f = SHARE_FORMATS[s.format];
  const empty = s.kind === "workout" && !s.sets.length ? "Log a workout first, then share it here."
    : s.kind === "level" && !s.game ? "Your level couldn't load. Try again in a moment."
    : s.kind === "code" && !s.code ? "Your friend code couldn't load. Try again in a moment."
    : s.kind === "medal" && !s.medal ? "Earn your first medal, then show it off here. Ten workouts gets you Bronze!"
    : s.kind === "quests" && !s.game?.today?.quests?.length ? "Today's quests couldn't load. Try again in a moment."
    : s.kind === "food" && !s.meals.length ? "Log something you ate today, then share your food log."
    : s.kind === "goals" && !(userGoals?.kcal || userGoals?.protein) ? "Set your calorie and macro targets with Sizzle first, then share them." : "";
  app.innerHTML = `
    ${topbar("", { back: "#/" })}
    <header class="page-head"><h1>Share</h1><p>Pick what to share and where it's going.</p></header>
    <div class="sh-kinds" role="tablist" aria-label="What to share">${Object.entries(SHARE_KINDS).map(([k, label]) =>
      `<button type="button" role="tab" data-share-kind="${k}" aria-selected="${k === s.kind}" class="${k === s.kind ? "active" : ""}">${label}</button>`).join("")}</div>
    ${s.kind === "medal" && s.medals.length > 1 ? `<div class="sh-medals" role="radiogroup" aria-label="Which medal">${s.medals.map((t) =>
      `<button type="button" role="radio" data-share-medal="${esc(t.id)}" aria-checked="${t.id === s.medal}" class="${t.id === s.medal ? "active" : ""} m${Math.min(t.tier, 5)}">
        <img src="${TROPHY_ART[t.id]}" width="28" height="28" alt="">${esc(t.label)}</button>`).join("")}</div>` : ""}
    <div class="sh-formats" role="radiogroup" aria-label="Size">${Object.entries(SHARE_FORMATS).map(([k, x]) =>
      `<button type="button" role="radio" data-share-format="${k}" aria-checked="${k === s.format}" class="${k === s.format ? "active" : ""}">
        <i class="sh-shape ${k}" aria-hidden="true"></i><b>${x.label}</b><small>${x.hint}</small></button>`).join("")}</div>
    ${empty ? emptyHero(empty, "torch-confused") : `
    <div class="share-preview ${s.format}"><canvas id="share-canvas" width="${f.w}" height="${f.h}" role="img" aria-label="Your ${SHARE_KINDS[s.kind].toLowerCase()} card, ${f.label.toLowerCase()} size"></canvas></div>
    <div class="share-actions">
      <button class="primary" data-share="share">Share</button>
      ${!SHARE_PHOTO_KINDS.includes(s.kind) ? "" : `<label class="ghost share-photo-btn">${CAMERA_ICON}<span>${s.photo ? "Change photo" : "Add a photo"}</span>
        <input type="file" accept="image/*" id="share-photo" hidden></label>`}
      <button class="ghost" data-share="save">Save image</button>
      ${s.photo && SHARE_PHOTO_KINDS.includes(s.kind) ? `<button class="share-link" data-share="no-photo">Remove photo</button>` : ""}
    </div>
    <p class="sh-caption"><b>Caption</b><span id="share-caption">${esc(shareCaption())}</span><button class="link" data-share="copy">Copy</button></p>
    <p class="error" id="share-error" role="alert"></p>
    <p class="muted share-note">Your photo stays on this device. TorchRep never uploads it.</p>`}`;
  if (!empty) paintShareCard();
}

const SHARE_PHOTO_KINDS = ["workout", "level", "medal"]; // cards that can sit on their own photo

// The words that go with the picture, with hashtags.
function shareCaption() {
  const s = shareState;
  const medal = s.medals?.find((t) => t.id === s.medal);
  if (s.kind === "medal" && medal) return `${MEDALS[Math.min(medal.tier, 5)]} medal unlocked on TorchRep: ${medal.label}! 🏅 #TorchRep #fitness`;
  if (s.kind === "quests") { const t = s.game.today; return `Daily quests on TorchRep: ${t.done} of ${t.quests.length} done${t.xp ? `, +${t.xp} XP` : ""} 🔥 #TorchRep #dailyquest`; }
  if (s.kind === "food") { const k = Math.round(s.meals.reduce((n, m) => n + (m.kcal || 0), 0)); return `Today's fuel: ${fmtNumber(k)} calories logged with Sizzle on TorchRep 🥗 #TorchRep #mealprep #macros`; }
  if (s.kind === "goals") { const g = userGoals; return `My fuel plan: ${fmtNumber(g.kcal || 0)} calories, ${g.protein || 0} g protein a day. Built with Sizzle on TorchRep 🥗 #TorchRep #macros`; }
  if (s.kind === "level") return `Just hit Level ${s.game?.level} (${s.game?.title}) on TorchRep! 🔥 #TorchRep #fitness #levelup`;
  if (s.kind === "code") return `Join my squad on TorchRep! My friend code is ${s.code} 🔥 torchrep.com #TorchRep`;
  const sum = shareSummary(s);
  return `${sum.title}: ${sum.rows.length} exercises, ${sum.sets} sets${sum.prs ? `, ${sum.prs} PR${sum.prs === 1 ? "" : "s"}` : ""}${s.streak > 1 ? `, ${s.streak}-day streak` : ""} 💪 #TorchRep #workout #gymtok`;
}

/* ---------- what goes on the workout card ---------- */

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
    const weighted = e.sets.filter((x) => x.weight != null);
    if (!weighted.length) return { name: e.name, best: `${Math.max(...e.sets.map(reps))} reps`, pr: false };
    const top = weighted.reduce((m, x) => (lb(x) > lb(m) || (lb(x) === lb(m) && reps(x) > reps(m)) ? x : m));
    const prev = s.before?.[e.id];
    return { name: e.name, best: `${fmtOne(top.weight)} ${top.unit} × ${reps(top)}`, pr: prev != null && lb(top) > prev + 0.01 };
  });
  const plan = activePlan();
  const weekday = keyToDate(s.day).getDay();
  const planDay = plan?.days.find((d) => d.weekday === weekday && d.exercises.some((e) => byExercise.has(e.exerciseId)));
  const allCardio = rows.length && [...byExercise.values()].every((e) => e.kind === "cardio");
  return {
    title: planDay ? `${planDay.name} day` : allCardio ? "Cardio day" : "Workout done",
    rows,
    sets: s.sets.length,
    prs: rows.filter((r) => r.pr).length,
    art: allCardio ? "/squad/spark-excited.webp" : "/squad/torch-excited.webp",
  };
}

/* ---------- drawing ---------- */

const loadImage = (src) =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

function fitText(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

// Room the apps cover with their own buttons and captions; nothing important goes there.
const safeTop = (fmt) => (fmt === "story" ? 230 : 60);
const safeBottom = (fmt) => (fmt === "story" ? 330 : 50);

function nightBackground(ctx, W, H, glowAt = [0.72, 0.24], glowColor = "255,150,0") {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, "#2b1838");
  g.addColorStop(1, "#140e19");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const [gx, gy] = [W * glowAt[0], H * glowAt[1]];
  const glow = ctx.createRadialGradient(gx, gy, 20, gx, gy, Math.max(W, H) * 0.42);
  glow.addColorStop(0, `rgba(${glowColor},.38)`);
  glow.addColorStop(1, `rgba(${glowColor},0)`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
}

// Their photo, darkened toward the bottom so the words read.
function photoBackground(ctx, W, H, p) {
  const scale = Math.max(W / p.naturalWidth, H / p.naturalHeight);
  ctx.drawImage(p, (W - p.naturalWidth * scale) / 2, (H - p.naturalHeight * scale) / 2, p.naturalWidth * scale, p.naturalHeight * scale);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "rgba(23,17,29,.55)");
  g.addColorStop(0.2, "rgba(23,17,29,.05)");
  g.addColorStop(0.45, "rgba(23,17,29,.3)");
  g.addColorStop(0.65, "rgba(23,17,29,.9)");
  g.addColorStop(1, "rgba(23,17,29,.97)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

// Turning-ray burst behind something, like the level-up screen.
function rays(ctx, cx, cy, r, color, count = 18) {
  ctx.save();
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  grad.addColorStop(0, color);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, a, a + Math.PI / count * 0.8);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function footer(ctx, W, H, fmt, text = "torchrep.com") {
  ctx.font = `800 30px ${CARD_FONT}`;
  ctx.fillStyle = "rgba(255,255,255,.7)";
  ctx.textAlign = "center";
  ctx.fillText(text, W / 2, H - safeBottom(fmt) + (fmt === "story" ? -10 : 6));
  ctx.textAlign = "left";
}

async function paintShareCard() {
  const canvas = $("#share-canvas");
  if (!canvas) return;
  const s = shareState;
  const kind = s.kind;
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  const [logo, ...poses] = await Promise.all([loadImage("/brand/logo-on-dark.webp"), ...SQUAD_POSES.map((p) => loadImage(`/squad/${p}.webp`))]);
  if ($("#share-canvas") !== canvas || shareState.kind !== kind) return; // switched meanwhile
  ctx.clearRect(0, 0, W, H);
  if (kind === "level") paintLevel(ctx, W, H, s, logo, poses);
  else if (kind === "medal") await paintMedal(ctx, W, H, s, logo);
  else if (kind === "quests") await paintQuests(ctx, W, H, s, logo);
  else if (kind === "food") await paintFood(ctx, W, H, s, logo);
  else if (kind === "goals") await paintGoals(ctx, W, H, s, logo);
  else if (kind === "code") paintCode(ctx, W, H, s, logo, poses);
  else await paintWorkout(ctx, W, H, s, logo);
}

function topBar(ctx, W, fmt, logo, right) {
  const y = safeTop(fmt);
  if (logo) ctx.drawImage(logo, 64, y - 30, 280, 280 * (logo.naturalHeight / logo.naturalWidth));
  if (right) {
    ctx.fillStyle = "rgba(255,255,255,.85)";
    ctx.font = `700 34px ${CARD_FONT}`;
    ctx.textAlign = "right";
    ctx.fillText(right, W - 64, y + 22);
    ctx.textAlign = "left";
  }
}

async function paintWorkout(ctx, W, H, s, logo) {
  const fmt = s.format;
  const sum = shareSummary(s);
  const art = s.photo ? null : await loadImage(sum.art);
  if (s.photo) photoBackground(ctx, W, H, s.photo);
  else {
    nightBackground(ctx, W, H, fmt === "story" ? [0.5, 0.3] : [0.72, 0.26]);
    if (art) {
      const size = fmt === "story" ? 620 : fmt === "post" ? 440 : 330;
      const x = fmt === "story" ? (W - size) / 2 : W - size - 40;
      const y = fmt === "story" ? safeTop(fmt) + 90 : 110;
      ctx.drawImage(art, x, y, size, size * (art.naturalHeight / art.naturalWidth));
    }
  }
  topBar(ctx, W, fmt, logo, keyToDate(s.day).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }));

  const maxRows = { story: 7, post: 6, square: 4 }[fmt];
  const rows = sum.rows.slice(0, sum.rows.length > maxRows ? maxRows - 1 : maxRows);
  const more = sum.rows.length - rows.length;
  const rowH = 78;
  let y = H - safeBottom(fmt) - 50 - rows.length * rowH - (more ? 50 : 0) - 210;

  ctx.fillStyle = "#fff";
  ctx.font = `900 ${fmt === "square" ? 80 : 92}px ${CARD_FONT}`;
  ctx.fillText(fitText(ctx, sum.title, W - 128), 64, y);
  y += 40;
  const pills = [
    `${sum.rows.length} exercise${sum.rows.length === 1 ? "" : "s"}`,
    `${sum.sets} set${sum.sets === 1 ? "" : "s"}`,
    ...(sum.prs ? [`${sum.prs} PR${sum.prs === 1 ? "" : "s"}`] : []),
    ...(s.streak > 1 ? [`\u{1F525} ${s.streak}-day streak`] : []),
  ];
  ctx.font = `800 32px ${CARD_FONT}`;
  let x = 64;
  for (const [i, text] of pills.entries()) {
    const w = ctx.measureText(text).width + 44;
    if (x + w > W - 64) break;
    roundRect(ctx, x, y, w, 62, 31);
    ctx.fillStyle = i === 2 && sum.prs ? "#ff9600" : "rgba(255,255,255,.16)";
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.fillText(text, x + 22, y + 42);
    x += w + 14;
  }
  y += 62 + 44;
  for (const r of rows) {
    roundRect(ctx, 64, y, W - 128, rowH - 12, 20);
    ctx.fillStyle = "rgba(255,255,255,.09)";
    ctx.fill();
    ctx.font = `800 34px ${CARD_FONT}`;
    const bestW = ctx.measureText(r.best).width;
    const prW = r.pr ? 84 : 0;
    ctx.fillStyle = "#fff";
    ctx.fillText(fitText(ctx, r.name, W - 128 - 56 - bestW - prW - 30), 92, y + 45);
    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(255,255,255,.8)";
    ctx.fillText(r.best, W - 92 - prW, y + 45);
    ctx.textAlign = "left";
    if (r.pr) {
      roundRect(ctx, W - 92 - 68, y + 14, 68, 38, 12);
      ctx.fillStyle = "#ff9600";
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = `900 24px ${CARD_FONT}`;
      ctx.fillText("PR", W - 92 - 52, y + 42);
    }
    y += rowH;
  }
  if (more) {
    ctx.font = `700 30px ${CARD_FONT}`;
    ctx.fillStyle = "rgba(255,255,255,.7)";
    ctx.fillText(`+ ${more} more`, 92, y + 30);
  }
  footer(ctx, W, H, fmt, "Logged with TorchRep · torchrep.com");
}

function paintLevel(ctx, W, H, s, logo, poses) {
  const fmt = s.format;
  const g = s.game;
  if (s.photo) photoBackground(ctx, W, H, s.photo);
  else {
    const bg = ctx.createRadialGradient(W / 2, H * 0.4, 50, W / 2, H * 0.4, Math.max(W, H) * 0.8);
    bg.addColorStop(0, "#5a2580");
    bg.addColorStop(0.5, "#2a1238");
    bg.addColorStop(1, "#0b0510");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
  }
  const top = safeTop(fmt), bottom = H - safeBottom(fmt);
  // Top down: the logo, LEVEL UP! under it, then the medallion, so nothing overlaps.
  const medal = { story: 300, post: 230, square: 175 }[fmt];
  const stampY = top + (fmt === "square" ? 170 : 200);
  const cy = stampY + (fmt === "square" ? 36 : 56) + medal;
  rays(ctx, W / 2, cy, Math.max(W, H) * 0.75, "rgba(255,150,0,.35)", 20);
  topBar(ctx, W, fmt, logo, "");
  // LEVEL UP!
  ctx.textAlign = "center";
  ctx.font = `italic 900 ${fmt === "square" ? 96 : 116}px ${CARD_FONT}`;
  const tg = ctx.createLinearGradient(0, stampY - 110, 0, stampY);
  tg.addColorStop(0, "#fff6c2");
  tg.addColorStop(0.5, "#ffc800");
  tg.addColorStop(1, "#ff9600");
  ctx.fillStyle = "#8a3a00";
  ctx.fillText("LEVEL UP!", W / 2, stampY + 8);
  ctx.fillStyle = tg;
  ctx.fillText("LEVEL UP!", W / 2, stampY);
  // The medallion.
  ctx.fillStyle = "#8a3a00";
  ctx.beginPath(); ctx.arc(W / 2, cy + 14, medal, 0, Math.PI * 2); ctx.fill();
  const mg = ctx.createRadialGradient(W / 2 - medal * 0.35, cy - medal * 0.45, 10, W / 2, cy, medal);
  mg.addColorStop(0, "#fff4b8");
  mg.addColorStop(0.4, "#ffc800");
  mg.addColorStop(0.78, "#ff9600");
  mg.addColorStop(1, "#b34a00");
  ctx.fillStyle = mg;
  ctx.beginPath(); ctx.arc(W / 2, cy, medal, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.25)";
  ctx.lineWidth = 16;
  ctx.beginPath(); ctx.arc(W / 2, cy, medal + 14, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = "#7a2f00";
  ctx.font = `900 ${Math.round(medal * 0.16)}px ${CARD_FONT}`;
  ctx.fillText("LEVEL", W / 2, cy - medal * 0.42);
  ctx.font = `900 ${Math.round(medal * 0.95)}px ${CARD_FONT}`;
  ctx.fillStyle = "#b34a00";
  ctx.fillText(String(g.level), W / 2, cy + medal * 0.42 + 8);
  ctx.fillStyle = "#fff";
  ctx.fillText(String(g.level), W / 2, cy + medal * 0.42);
  // Title banner.
  let y = cy + medal + (fmt === "square" ? 72 : 96);
  ctx.font = `900 ${fmt === "square" ? 46 : 56}px ${CARD_FONT}`;
  const tw = ctx.measureText(g.title).width + 80;
  roundRect(ctx, (W - tw) / 2, y - 58, tw, 84, 42);
  ctx.fillStyle = "#ffc800";
  ctx.fill();
  ctx.fillStyle = "#3b1600";
  ctx.fillText(g.title, W / 2, y);
  y += 70;
  ctx.font = `800 36px ${CARD_FONT}`;
  ctx.fillStyle = "rgba(255,255,255,.85)";
  ctx.fillText([`${fmtNumber(g.xp)} XP earned`, g.streak > 1 ? `🔥 ${g.streak}-day streak` : ""].filter(Boolean).join("   ·   "), W / 2, y);
  ctx.textAlign = "left";
  // The squad cheering along the bottom.
  const room = bottom - y - 70;
  if (room > 110) {
    const size = Math.min(190, room, (W - 128) / 5);
    poses.forEach((p, i) => p && ctx.drawImage(p, 64 + i * ((W - 128) / 5) + ((W - 128) / 5 - size) / 2, bottom - 60 - size, size, size));
  }
  footer(ctx, W, H, fmt, "Leveling up on TorchRep · torchrep.com");
}

function paintCode(ctx, W, H, s, logo, poses) {
  const fmt = s.format;
  nightBackground(ctx, W, H, [0.5, 0.45], "120,80,255");
  const top = safeTop(fmt), bottom = H - safeBottom(fmt);
  topBar(ctx, W, fmt, logo, "");
  ctx.textAlign = "center";
  let y = top + (fmt === "story" ? 260 : fmt === "post" ? 170 : 150);
  ctx.fillStyle = "#fff";
  ctx.font = `900 ${fmt === "square" ? 88 : 100}px ${CARD_FONT}`;
  ctx.fillText("Join my squad!", W / 2, y);
  y += 64;
  ctx.font = `700 38px ${CARD_FONT}`;
  ctx.fillStyle = "rgba(255,255,255,.8)";
  ctx.fillText("Train together, cheer each other on.", W / 2, y);
  // The code, one tile per character.
  y += fmt === "square" ? 70 : 110;
  const chars = [...s.code];
  const tile = Math.min(140, (W - 128 - 12 * (chars.length - 1)) / chars.length);
  let x = (W - (tile * chars.length + 12 * (chars.length - 1))) / 2;
  const colors = ["#ff9600", "#ffc800", "#ce82ff", "#1cb0f6", "#58cc02", "#ff4b4b"];
  for (const [i, ch] of chars.entries()) {
    roundRect(ctx, x, y + 10, tile, tile * 1.2, 24);
    ctx.fillStyle = "rgba(0,0,0,.35)";
    ctx.fill();
    roundRect(ctx, x, y, tile, tile * 1.2, 24);
    ctx.fillStyle = colors[i % colors.length];
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = `900 ${Math.round(tile * 0.72)}px ${CARD_FONT}`;
    ctx.fillText(ch, x + tile / 2, y + tile * 0.86);
    x += tile + 12;
  }
  y += tile * 1.2 + 80;
  ctx.font = `800 36px ${CARD_FONT}`;
  ctx.fillStyle = "rgba(255,255,255,.9)";
  ctx.fillText("Add me in TorchRep: Squad › Add a friend", W / 2, y);
  ctx.textAlign = "left";
  const room = bottom - y - 60;
  if (room > 160) {
    const size = Math.min(230, room, (W - 128) / 5);
    poses.forEach((p, i) => p && ctx.drawImage(p, 64 + i * ((W - 128) / 5) + ((W - 128) / 5 - size) / 2, bottom - 50 - size, size, size));
  }
  footer(ctx, W, H, fmt, "torchrep.com");
}

/* ---------- medal, quests, food log, goals ---------- */

const MEDAL_METAL = { 1: ["#ffd0a8", "#e0955c", "#9c5a2b"], 2: ["#ffffff", "#c9d1d9", "#7d8893"], 3: ["#fff4b8", "#ffcf2e", "#c48e00"], 4: ["#e8fdff", "#8fe3f2", "#3e9cb0"], 5: ["#f6e8ff", "#d49bff", "#8f4fd1"] };

// A heading in the middle, a little label above it.
function centerTitle(ctx, W, y, kicker, title, size = 92) {
  ctx.textAlign = "center";
  ctx.font = `900 30px ${CARD_FONT}`;
  ctx.fillStyle = "rgba(255,255,255,.7)";
  ctx.fillText(kicker.toUpperCase(), W / 2, y);
  ctx.font = `900 ${size}px ${CARD_FONT}`;
  ctx.fillStyle = "#fff";
  ctx.fillText(fitText(ctx, title, W - 128), W / 2, y + size * 0.95);
  ctx.textAlign = "left";
  return y + size * 0.95;
}

async function paintMedal(ctx, W, H, s, logo) {
  const fmt = s.format;
  const t = s.medals.find((x) => x.id === s.medal);
  const tier = Math.min(t.tier, 5);
  const [hi, mid, lo] = MEDAL_METAL[tier];
  const art = await loadImage(TROPHY_ART[t.id]);
  if (s.photo) photoBackground(ctx, W, H, s.photo);
  else nightBackground(ctx, W, H, [0.5, 0.42], tier === 5 ? "206,130,255" : tier === 4 ? "120,220,240" : "255,190,40");
  const top = safeTop(fmt);
  const r = { story: 300, post: 250, square: 200 }[fmt];
  const cy = top + (fmt === "square" ? 150 : 210) + r;
  rays(ctx, W / 2, cy, Math.max(W, H) * 0.7, "rgba(255,255,255,.14)", 22);
  topBar(ctx, W, fmt, logo, "");
  // The coin: a rim, the face, the character, a ribbon with the metal.
  ctx.fillStyle = lo;
  ctx.beginPath(); ctx.arc(W / 2, cy + 14, r, 0, Math.PI * 2); ctx.fill();
  const face = ctx.createRadialGradient(W / 2 - r * 0.35, cy - r * 0.45, 10, W / 2, cy, r);
  face.addColorStop(0, hi); face.addColorStop(0.45, mid); face.addColorStop(1, lo);
  ctx.fillStyle = face;
  ctx.beginPath(); ctx.arc(W / 2, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.setLineDash([14, 12]);
  ctx.strokeStyle = lo;
  ctx.lineWidth = 6;
  ctx.beginPath(); ctx.arc(W / 2, cy, r * 0.86, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  if (art) ctx.drawImage(art, W / 2 - r * 0.62, cy - r * 0.7, r * 1.24, r * 1.24);
  ctx.font = `900 ${Math.round(r * 0.16)}px ${CARD_FONT}`;
  const label = MEDALS[tier].toUpperCase();
  const lw = ctx.measureText(label).width + 50;
  roundRect(ctx, W / 2 - lw / 2, cy + r * 0.52, lw, r * 0.26, r * 0.13);
  ctx.fillStyle = lo; ctx.fill();
  ctx.fillStyle = "#fff"; ctx.textAlign = "center";
  ctx.fillText(label, W / 2, cy + r * 0.71);
  let y = centerTitle(ctx, W, cy + r + 90, `${MEDALS[tier]} medal · ${t.name}`, t.label, fmt === "square" ? 76 : 88);
  ctx.textAlign = "center";
  ctx.font = `800 34px ${CARD_FONT}`;
  ctx.fillStyle = "rgba(255,255,255,.8)";
  ctx.fillText(t.next ? `Next up: ${t.nextLabel}` : "Maxed out. Legend!", W / 2, y + 64);
  ctx.textAlign = "left";
  footer(ctx, W, H, fmt, "Earned on TorchRep · torchrep.com");
}

async function paintQuests(ctx, W, H, s, logo) {
  const fmt = s.format;
  const t = s.game.today;
  const faces = await Promise.all(t.quests.map((q) => loadImage(QUEST_FACE[q.who] || QUEST_FACE.torch)));
  const torch = await loadImage("/squad/torch-excited.webp");
  nightBackground(ctx, W, H, [0.5, 0.22]);
  const top = safeTop(fmt), bottom = H - safeBottom(fmt);
  topBar(ctx, W, fmt, logo, keyToDate(s.today).toLocaleDateString("en-US", { month: "short", day: "numeric" }));
  let y = top + (fmt === "square" ? 110 : 160);
  if (torch && fmt !== "square") { const sz = fmt === "story" ? 360 : 240; ctx.drawImage(torch, (W - sz) / 2, y, sz, sz); y += sz + 20; }
  const all = t.done === t.quests.length;
  y = centerTitle(ctx, W, y + 30, all ? "All done!" : `${t.done} of ${t.quests.length} done`, "Daily quests", fmt === "square" ? 80 : 96) + 50;
  const rowH = fmt === "square" ? 128 : 150;
  for (const [i, q] of t.quests.entries()) {
    const ry = y + i * (rowH + 18);
    roundRect(ctx, 64, ry, W - 128, rowH, 28);
    ctx.fillStyle = q.done ? "rgba(88,204,2,.22)" : "rgba(255,255,255,.09)";
    ctx.fill();
    if (faces[i]) ctx.drawImage(faces[i], 86, ry + (rowH - 96) / 2, 96, 96);
    ctx.fillStyle = "#fff";
    ctx.font = `900 40px ${CARD_FONT}`;
    ctx.fillText(fitText(ctx, q.title, W - 128 - 260), 204, ry + rowH * 0.42);
    // progress bar
    const bx = 204, bw = W - 128 - 260, by = ry + rowH * 0.6;
    roundRect(ctx, bx, by, bw, 18, 9); ctx.fillStyle = "rgba(255,255,255,.15)"; ctx.fill();
    roundRect(ctx, bx, by, Math.max(18, bw * (q.goal ? Math.min(1, q.progress / q.goal) : 0)), 18, 9);
    ctx.fillStyle = q.done ? "#58cc02" : "#ff9600"; ctx.fill();
    // check
    ctx.beginPath(); ctx.arc(W - 120, ry + rowH / 2, 34, 0, Math.PI * 2);
    ctx.fillStyle = q.done ? "#58cc02" : "rgba(255,255,255,.12)"; ctx.fill();
    if (q.done) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 9; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(W - 136, ry + rowH / 2); ctx.lineTo(W - 124, ry + rowH / 2 + 13); ctx.lineTo(W - 102, ry + rowH / 2 - 13); ctx.stroke(); }
  }
  y += t.quests.length * (rowH + 18) + 40;
  const chips = [t.xp ? `+${fmtNumber(t.xp)} XP today` : "", s.game.streak > 1 ? `🔥 ${s.game.streak}-day streak` : "", `Level ${s.game.level}`].filter(Boolean);
  ctx.font = `800 32px ${CARD_FONT}`;
  const widths = chips.map((c) => ctx.measureText(c).width + 44);
  let x = (W - widths.reduce((a, b) => a + b + 14, -14)) / 2;
  if (y + 62 < bottom - 40) chips.forEach((c, i) => { roundRect(ctx, x, y, widths[i], 62, 31); ctx.fillStyle = i === 0 ? "#ffc800" : "rgba(255,255,255,.16)"; ctx.fill(); ctx.fillStyle = i === 0 ? "#3b1600" : "#fff"; ctx.fillText(c, x + 22, y + 42); x += widths[i] + 14; });
  footer(ctx, W, H, fmt, "Daily quests on TorchRep · torchrep.com");
}

// Today's calories as a ring, with the macros under it.
function calorieRing(ctx, cx, cy, r, value, goal) {
  ctx.lineWidth = r * 0.2;
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(255,255,255,.14)";
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  const p = goal ? Math.min(1, value / goal) : 0;
  ctx.strokeStyle = goal && value > goal * 1.1 ? "#ff4b4b" : "#58cc02";
  ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(p, 0.01)); ctx.stroke();
  ctx.textAlign = "center";
  ctx.fillStyle = "#fff";
  ctx.font = `900 ${Math.round(r * 0.5)}px ${CARD_FONT}`;
  ctx.fillText(fmtNumber(Math.round(value)), cx, cy + r * 0.12);
  ctx.font = `800 ${Math.round(r * 0.17)}px ${CARD_FONT}`;
  ctx.fillStyle = "rgba(255,255,255,.7)";
  ctx.fillText(goal ? `of ${fmtNumber(goal)} kcal` : "kcal", cx, cy + r * 0.38);
  ctx.textAlign = "left";
}

const MACRO_COLORS = { protein: "#ff9600", carbs: "#2bd9c5", fat: "#ce82ff" };

async function paintFood(ctx, W, H, s, logo) {
  const fmt = s.format;
  const g = userGoals || {};
  const sizzle = await loadImage("/squad/sizzle-delighted.webp");
  nightBackground(ctx, W, H, [0.5, 0.3], "88,204,2");
  const top = safeTop(fmt), bottom = H - safeBottom(fmt);
  topBar(ctx, W, fmt, logo, keyToDate(s.today).toLocaleDateString("en-US", { month: "short", day: "numeric" }));
  const tot = s.meals.reduce((t, m) => ({ kcal: t.kcal + (m.kcal || 0), protein: t.protein + (m.protein || 0), carbs: t.carbs + (m.carbs || 0), fat: t.fat + (m.fat || 0) }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });
  let y = top + (fmt === "square" ? 100 : 150);
  const r = { story: 190, post: 150, square: 120 }[fmt];
  const art = Math.min(r * 1.4, 210); // beside the heading, clear of the macros below
  if (sizzle) ctx.drawImage(sizzle, W - 64 - art, y - 50, art, art);
  ctx.font = `900 30px ${CARD_FONT}`; ctx.fillStyle = "#58cc02"; ctx.fillText("SIZZLE'S FOOD LOG", 64, y + 10);
  ctx.font = `900 ${fmt === "square" ? 72 : 88}px ${CARD_FONT}`; ctx.fillStyle = "#fff"; ctx.fillText("Today's fuel", 64, y + 92);
  y += fmt === "square" ? 150 : 200;
  calorieRing(ctx, 64 + r, y + r, r, tot.kcal, g.kcal);
  // Macro bars beside the ring.
  const mx = 64 + r * 2 + 50, mw = W - 64 - mx;
  ["protein", "carbs", "fat"].forEach((k, i) => {
    const my = y + r * 0.25 + i * r * 0.6;
    ctx.font = `800 32px ${CARD_FONT}`; ctx.fillStyle = "rgba(255,255,255,.8)";
    ctx.fillText(k[0].toUpperCase() + k.slice(1), mx, my);
    ctx.textAlign = "right"; ctx.fillStyle = "#fff";
    ctx.fillText(`${Math.round(tot[k])}${g[k] ? ` / ${g[k]}` : ""} g`, W - 64, my); ctx.textAlign = "left";
    roundRect(ctx, mx, my + 14, mw, 16, 8); ctx.fillStyle = "rgba(255,255,255,.14)"; ctx.fill();
    roundRect(ctx, mx, my + 14, Math.max(16, mw * (g[k] ? Math.min(1, tot[k] / g[k]) : 0.5)), 16, 8); ctx.fillStyle = MACRO_COLORS[k]; ctx.fill();
  });
  y += r * 2 + 60;
  // The meals, grouped.
  const order = ["breakfast", "lunch", "dinner", "snack"];
  const groups = order.map((m) => ({ m, items: s.meals.filter((x) => x.meal === m) })).filter((x) => x.items.length);
  const rowH = 76;
  for (const { m, items } of groups) {
    if (y + rowH > bottom - 50) break;
    roundRect(ctx, 64, y, W - 128, rowH - 12, 20); ctx.fillStyle = "rgba(255,255,255,.09)"; ctx.fill();
    ctx.font = `900 34px ${CARD_FONT}`; ctx.fillStyle = "#fff";
    const kcal = Math.round(items.reduce((n, x) => n + (x.kcal || 0), 0));
    const names = items.map((x) => x.name).join(", ");
    ctx.fillText(m[0].toUpperCase() + m.slice(1), 92, y + 44);
    ctx.font = `700 30px ${CARD_FONT}`; ctx.fillStyle = "rgba(255,255,255,.7)";
    ctx.fillText(fitText(ctx, names, W - 128 - 320 - 180), 300, y + 44);
    ctx.textAlign = "right"; ctx.font = `900 32px ${CARD_FONT}`; ctx.fillStyle = "#fff";
    ctx.fillText(`${fmtNumber(kcal)} kcal`, W - 92, y + 44); ctx.textAlign = "left";
    y += rowH;
  }
  footer(ctx, W, H, fmt, "Logged with Sizzle on TorchRep · torchrep.com");
}

async function paintGoals(ctx, W, H, s, logo) {
  const fmt = s.format;
  const g = userGoals || {};
  const plan = PLAN_GOALS[g.plan];
  const sizzle = await loadImage("/squad/sizzle-proud.webp");
  nightBackground(ctx, W, H, [0.5, 0.3], "88,204,2");
  const top = safeTop(fmt);
  topBar(ctx, W, fmt, logo, "");
  let y = top + (fmt === "square" ? 90 : 140);
  const art = { story: 420, post: 300, square: 220 }[fmt];
  if (sizzle) ctx.drawImage(sizzle, (W - art) / 2, y, art, art);
  y += art + 10;
  y = centerTitle(ctx, W, y + 20, "My fuel plan with Sizzle", plan ? plan.plan : "Daily targets", fmt === "square" ? 72 : 88);
  ctx.textAlign = "center";
  ctx.font = `900 ${fmt === "square" ? 110 : 140}px ${CARD_FONT}`;
  ctx.fillStyle = "#58cc02";
  ctx.fillText(fmtNumber(g.kcal || 0), W / 2, y + (fmt === "square" ? 120 : 160));
  ctx.font = `800 36px ${CARD_FONT}`; ctx.fillStyle = "rgba(255,255,255,.8)";
  ctx.fillText("calories a day", W / 2, y + (fmt === "square" ? 168 : 214));
  ctx.textAlign = "left";
  y += fmt === "square" ? 210 : 270;
  // Three macro tiles.
  const kcalOf = { protein: (g.protein || 0) * 4, carbs: (g.carbs || 0) * 4, fat: (g.fat || 0) * 9 };
  const total = kcalOf.protein + kcalOf.carbs + kcalOf.fat || 1;
  const tw = (W - 128 - 2 * 20) / 3, th = fmt === "square" ? 150 : 190;
  ["protein", "carbs", "fat"].forEach((k, i) => {
    const x = 64 + i * (tw + 20);
    roundRect(ctx, x, y, tw, th, 28); ctx.fillStyle = MACRO_COLORS[k]; ctx.fill();
    ctx.textAlign = "center"; ctx.fillStyle = k === "carbs" ? "#06302b" : "#fff";
    ctx.font = `900 ${fmt === "square" ? 58 : 70}px ${CARD_FONT}`;
    ctx.fillText(`${g[k] || 0}g`, x + tw / 2, y + th * 0.48);
    ctx.font = `800 30px ${CARD_FONT}`;
    ctx.fillText(`${k[0].toUpperCase() + k.slice(1)} · ${Math.round((kcalOf[k] / total) * 100)}%`, x + tw / 2, y + th * 0.78);
    ctx.textAlign = "left";
  });
  footer(ctx, W, H, fmt, "Built with Sizzle on TorchRep · torchrep.com");
}

/* ---------- sharing ---------- */

const shareBlob = () => new Promise((resolve) => $("#share-canvas").toBlob(resolve, "image/png"));
const shareFileName = () => `torchrep-${shareState.kind}-${shareState.format}.png`;

async function shareCard(btn) {
  const err = $("#share-error");
  err.textContent = "";
  btn.disabled = true;
  try {
    const blob = await shareBlob();
    const file = new File([blob], shareFileName(), { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], text: shareCaption() });
    } else {
      saveCard(blob);
      err.textContent = "Sharing isn't available in this browser, so the image was saved instead. Post it from your photos.";
    }
  } catch (e) {
    if (e.name !== "AbortError") err.textContent = "Couldn't share the image. Try Save image instead.";
  }
  btn.disabled = false;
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

function clearSharePhoto() {
  if (shareState?.photoUrl) URL.revokeObjectURL(shareState.photoUrl);
  if (shareState) Object.assign(shareState, { photo: null, photoUrl: null });
}

document.addEventListener("change", async (ev) => {
  if (ev.target.id !== "share-photo") return;
  const file = ev.target.files?.[0];
  if (!file) return;
  clearSharePhoto();
  const url = URL.createObjectURL(file);
  const img = await loadImage(url);
  if (!img) {
    URL.revokeObjectURL(url);
    $("#share-error").textContent = "That photo couldn't be opened. Try another one.";
    return;
  }
  Object.assign(shareState, { photo: img, photoUrl: url });
  drawShare();
});

document.addEventListener("click", async (ev) => {
  const kind = ev.target.closest("[data-share-kind]");
  if (kind && shareState) {
    shareState.kind = kind.dataset.shareKind;
    history.replaceState(null, "", `#/share${shareState.kind === "workout" ? "" : `/${shareState.kind}`}`);
    return drawShare();
  }
  const md = ev.target.closest("[data-share-medal]");
  if (md && shareState) {
    shareState.medal = md.dataset.shareMedal;
    history.replaceState(null, "", `#/share/medal/${shareState.medal}`);
    return drawShare();
  }
  const fmt = ev.target.closest("[data-share-format]");
  if (fmt && shareState) {
    shareState.format = fmt.dataset.shareFormat;
    try { localStorage.setItem(SHARE_FORMAT_KEY, shareState.format); } catch { /* storage blocked */ }
    return drawShare();
  }
  const btn = ev.target.closest("[data-share]");
  if (!btn || !shareState) return;
  if (btn.dataset.share === "share") shareCard(btn);
  else if (btn.dataset.share === "save") saveCard(await shareBlob());
  else if (btn.dataset.share === "copy") {
    try { await navigator.clipboard.writeText(shareCaption()); toast("Caption copied"); } catch { toast("Couldn't copy. Select the text instead.", { error: true }); }
  } else if (btn.dataset.share === "no-photo") {
    clearSharePhoto();
    drawShare();
  }
});
