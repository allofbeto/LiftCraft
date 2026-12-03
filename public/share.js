// Share studio (#/share, #/share/level, #/share/code): a branded image to post on TikTok,
// Instagram or Facebook, or send to a group chat. Three cards:
//   - Workout: the latest workout's exercises with each one's best set, PRs, sets and the streak.
//   - Level: the level and title, in a gold medallion with the squad.
//   - Friend code: an invite to join their squad.
// Each comes in three shapes: Story 9:16 (TikTok, Reels, Stories), Post 4:5 (Instagram feed) and
// Square 1:1 (Facebook). The picture is drawn here on a canvas and handed to the phone's share
// sheet (or saved). A photo they take or choose is only for making the post: it's never uploaded
// or kept, and it's forgotten when they leave this screen. No volume totals, by design.

const SHARE_FORMATS = {
  story: { w: 1080, h: 1920, label: "Story", hint: "TikTok · Reels · Stories" },
  post: { w: 1080, h: 1350, label: "Post", hint: "Instagram feed" },
  square: { w: 1080, h: 1080, label: "Square", hint: "Facebook · Instagram" },
};
const SHARE_KINDS = { workout: "Workout", level: "Level up", code: "Friend code" };
const SHARE_FORMAT_KEY = "torchrep-share-format";
const CARD_FONT = 'ui-rounded, "SF Pro Rounded", "Nunito", "Varela Round", system-ui, -apple-system, "Segoe UI", sans-serif';
const SQUAD_POSES = ["torch-excited", "spark-excited", "blaze-confident", "ember-curious", "sizzle-delighted"];

const PHOTO_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>`;
const CAMERA_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/></svg>`;

let shareState = null; // { kind, format, day, sets, before, streak, game, code, photo, photoUrl }

async function renderShare() {
  const [, , which, arg] = location.hash.split("/"); // #/share, #/share/level, #/share/code or #/share/workout/<day>
  const kind = { level: "level", code: "code" }[which] || "workout";
  let format = "story";
  try { format = localStorage.getItem(SHARE_FORMAT_KEY) || "story"; } catch { /* storage blocked */ }
  if (!SHARE_FORMATS[format]) format = "story";
  app.innerHTML = topbar("", { back: "#/", returns: true }) + `<span class="skel skel-panel"></span>`.repeat(2);
  const keep = shareState || {};
  // Everything the three cards need, so switching between them is instant.
  const [data, progress, g, squad] = await Promise.all([
    api(`sets?day=${kind === "workout" && /^\d{4}-\d{2}-\d{2}$/.test(arg || "") ? arg : "latest"}`).catch(() => ({ day: null, sets: [], before: {} })), // a summary shares its own day
    loadProgress().catch(() => null),
    loadGame().catch(() => null),
    api("squad").catch(() => null),
  ]);
  if (current?.view !== "share") return;
  shareState = { ...data, kind, format, streak: progress?.streak || 0, game: g, code: squad?.code || "", friends: squad?.friends?.length || 0,
    photo: keep.photo || null, photoUrl: keep.photoUrl || null, view: keep.view || freshView() };
  drawShare();
}

function drawShare() {
  const s = shareState;
  const f = SHARE_FORMATS[s.format];
  const empty = s.kind === "workout" && !s.sets.length ? "Log a workout first, then share it here."
    : s.kind === "level" && !s.game ? "Your level couldn't load. Try again in a moment."
    : s.kind === "code" && !s.code ? "Your friend code couldn't load. Try again in a moment." : "";
  app.innerHTML = `
    ${topbar("", { back: "#/", returns: true })}
    <header class="page-head"><h1>Share</h1><p>Pick what to share and where it's going.</p></header>
    <div class="sh-kinds" role="tablist" aria-label="What to share">${Object.entries(SHARE_KINDS).map(([k, label]) =>
      `<button type="button" role="tab" data-share-kind="${k}" aria-selected="${k === s.kind}" class="${k === s.kind ? "active" : ""}">${label}</button>`).join("")}</div>
    <div class="sh-formats" role="radiogroup" aria-label="Size">${Object.entries(SHARE_FORMATS).map(([k, x]) =>
      `<button type="button" role="radio" data-share-format="${k}" aria-checked="${k === s.format}" class="${k === s.format ? "active" : ""}">
        <i class="sh-shape ${k}" aria-hidden="true"></i><b>${x.label}</b><small>${x.hint}</small></button>`).join("")}</div>
    ${empty ? emptyHero(empty, "torch-confused") : `
    <div class="share-preview ${s.format}"><canvas id="share-canvas" width="${f.w}" height="${f.h}" role="img" aria-label="Your ${SHARE_KINDS[s.kind].toLowerCase()} card, ${f.label.toLowerCase()} size"></canvas></div>
    <div class="share-actions">
      <button class="primary" data-share="share">Share</button>
      ${phoneCamera()
        ? `<label class="ghost share-photo-btn">${CAMERA_ICON}<span>Take photo</span>
            <input type="file" accept="image/*" capture="environment" class="share-photo-input" hidden></label>`
        : `<button type="button" class="ghost share-photo-btn" data-share="camera">${CAMERA_ICON}<span>Take photo</span></button>`}
      <label class="ghost share-photo-btn">${PHOTO_ICON}<span>${s.photo ? "Change photo" : "Choose photo"}</span>
        <input type="file" accept="image/*" class="share-photo-input" hidden></label>
      <button class="ghost" data-share="save">Save image</button>
    </div>
    ${s.photo ? `<div class="sh-fit">
      <p class="sh-fit-hint">Drag the picture to move it. Pinch, scroll or slide to zoom.</p>
      <label class="sh-zoom"><span aria-hidden="true">−</span><input type="range" id="share-zoom" min="1" max="3" step="0.01" value="${s.view.zoom}" aria-label="Zoom"><span aria-hidden="true">+</span></label>
      <div class="sh-fit-row"><button class="share-link" data-share="reset-fit">Reset</button><button class="share-link" data-share="no-photo">Remove photo</button></div>
    </div>` : ""}
    <p class="sh-caption"><b>Caption</b><span id="share-caption">${esc(shareCaption())}</span><button class="link" data-share="copy">Copy</button></p>
    <p class="error" id="share-error" role="alert"></p>
    <p class="muted share-note">Your photo is only used to make this post. It never leaves your phone, and TorchRep doesn't keep it.</p>`}`;
  if (!empty) {
    paintShareCard();
    attachPhotoFit($("#share-canvas"));
  }
}

// The short invite link for a friend code: it opens the app and offers to add them.
const inviteLink = (code) => {
  const local = /(^|\.)localhost$/.test(location.hostname) || location.hostname === "127.0.0.1";
  return `${local ? location.origin : "https://torchrep.com"}/add/${code}`;
};

// The words that go with the picture, with hashtags.
// Text on the share cards with TorchRep icons in it: a list of strings and { icon } pieces, drawn
// from x (or centered on it when the context is center-aligned). `size` is the font size, which
// the icons match. (The shared caption stays plain text, with emoji.)
function richWidth(ctx, parts, size) {
  return [].concat(parts).reduce((sum, p) => sum + (typeof p === "string" ? ctx.measureText(p).width : size * 1.25), 0);
}
function fillRich(ctx, parts, x, y, size) {
  const list = [].concat(parts), align = ctx.textAlign;
  let at = align === "center" ? x - richWidth(ctx, list, size) / 2 : align === "right" ? x - richWidth(ctx, list, size) : x;
  ctx.textAlign = "left";
  for (const p of list) {
    if (typeof p === "string") { ctx.fillText(p, at, y); at += ctx.measureText(p).width; continue; }
    const img = iconImgs[p.icon];
    if (img?.complete && img.naturalWidth) ctx.drawImage(img, at, y - size * 0.82, size, size);
    at += size * 1.25;
  }
  ctx.textAlign = align;
}

function shareCaption() {
  const s = shareState;
  if (s.kind === "level") return `Just hit Level ${s.game?.level} (${s.game?.title}) on TorchRep! 🔥 #TorchRep #fitness #levelup`;
  if (s.kind === "code") return `Join my squad on TorchRep! My friend code is ${s.code} 🔥 Tap to add me: ${inviteLink(s.code)}`;
  const sum = shareSummary(s);
  return `${sum.title}: ${sum.rows.length} exercises, ${sum.sets} sets${sum.minutes ? `, ${fmtLength(sum.minutes)}` : ""}${sum.prs ? `, ${sum.prs} PR${sum.prs === 1 ? "" : "s"}` : ""}${s.streak > 1 ? `, ${s.streak}-day streak` : ""} 💪 #TorchRep #workout #gymtok`;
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
    title: planDay ? `${planDay.name} day` : allCardio ? "Cardio day" : "Workout done",
    rows,
    sets: s.sets.length,
    prs: rows.filter((r) => r.pr).length,
    minutes: workoutSpan(s.sets)?.minutes ?? null,
    art: allCardio ? "/squad/spark-excited.webp" : "/squad/torch-excited.webp",
  };
}

/* ---------- drawing ---------- */

const shareImages = new Map(); // so dragging a photo can repaint every frame without reloading
const loadImage = (src) => {
  if (!shareImages.has(src)) {
    shareImages.set(src, new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    }));
  }
  return shareImages.get(src);
};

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

// Their photo, framed the way they set it (zoomed, and dragged into place), and darkened where
// the words go: from `from` (0 to 1 down the card) to the bottom.
function photoBackground(ctx, W, H, p, from = 0.45) {
  const v = shareState.view;
  const scale = Math.max(W / p.naturalWidth, H / p.naturalHeight) * v.zoom;
  const w = p.naturalWidth * scale, h = p.naturalHeight * scale;
  const ox = (w - W) / 2, oy = (h - H) / 2; // how far it can move each way and still cover the card
  v.dx = Math.max(-ox, Math.min(ox, v.dx));
  v.dy = Math.max(-oy, Math.min(oy, v.dy));
  ctx.drawImage(p, (W - w) / 2 + v.dx, (H - h) / 2 + v.dy, w, h);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "rgba(23,17,29,.5)");
  g.addColorStop(0.14, "rgba(23,17,29,0)");
  g.addColorStop(Math.max(0.15, from - 0.12), "rgba(23,17,29,0)");
  g.addColorStop(Math.min(0.99, from + 0.14), "rgba(23,17,29,.82)");
  g.addColorStop(1, "rgba(23,17,29,.96)");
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
  if (s.photo) photoBackground(ctx, W, H, s.photo, 0.42);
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
    ...(sum.minutes ? [[{ icon: "stopwatch" }, fmtLength(sum.minutes)]] : []),
    ...(s.streak > 1 ? [[{ icon: "fire" }, `${s.streak}-day streak`]] : []),
  ];
  ctx.font = `800 32px ${CARD_FONT}`;
  let x = 64;
  for (const [i, text] of pills.entries()) {
    const w = richWidth(ctx, text, 32) + 44;
    if (x + w > W - 64) break;
    roundRect(ctx, x, y, w, 62, 31);
    ctx.fillStyle = i === 2 && sum.prs ? "#ff9600" : "rgba(255,255,255,.16)";
    ctx.fill();
    ctx.fillStyle = "#fff";
    fillRich(ctx, text, x + 22, y + 42, 32);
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
  if (s.photo) return paintLevelOnPhoto(ctx, W, H, s, logo);
  {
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
  fillRich(ctx, [`${fmtNumber(g.xp)} XP earned`, ...(g.streak > 1 ? ["   ·   ", { icon: "fire" }, `${g.streak}-day streak`] : [])], W / 2, y, 36);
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
  if (s.photo) return paintCodeOnPhoto(ctx, W, H, s, logo);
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
  footer(ctx, W, H, fmt, `torchrep.com/add/${s.code}`);
}

// The gold medallion with the level in it.
function medallion(ctx, cx, cy, r, level) {
  ctx.fillStyle = "#8a3a00";
  ctx.beginPath(); ctx.arc(cx, cy + r * 0.05, r, 0, Math.PI * 2); ctx.fill();
  const mg = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.45, 4, cx, cy, r);
  mg.addColorStop(0, "#fff4b8"); mg.addColorStop(0.4, "#ffc800"); mg.addColorStop(0.78, "#ff9600"); mg.addColorStop(1, "#b34a00");
  ctx.fillStyle = mg;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.3)";
  ctx.lineWidth = Math.max(6, r * 0.05);
  ctx.beginPath(); ctx.arc(cx, cy, r + ctx.lineWidth, 0, Math.PI * 2); ctx.stroke();
  ctx.textAlign = "center";
  ctx.fillStyle = "#7a2f00";
  ctx.font = `900 ${Math.round(r * 0.17)}px ${CARD_FONT}`;
  ctx.fillText("LEVEL", cx, cy - r * 0.4);
  ctx.font = `900 ${Math.round(r * 0.92)}px ${CARD_FONT}`;
  ctx.fillStyle = "#b34a00";
  ctx.fillText(String(level), cx, cy + r * 0.46);
  ctx.fillStyle = "#fff";
  ctx.fillText(String(level), cx, cy + r * 0.42);
  ctx.textAlign = "left";
}

// On their photo the photo is the star: the medallion sits small and low, beside the words.
function paintLevelOnPhoto(ctx, W, H, s, logo) {
  const fmt = s.format;
  const g = s.game;
  photoBackground(ctx, W, H, s.photo, fmt === "story" ? 0.58 : 0.5);
  topBar(ctx, W, fmt, logo, "");
  const bottom = H - safeBottom(fmt);
  const r = { story: 150, post: 125, square: 110 }[fmt];
  const cx = 64 + r + 10, cy = bottom - 40 - r;
  rays(ctx, cx, cy, r * 2.4, "rgba(255,170,0,.35)", 16);
  medallion(ctx, cx, cy, r, g.level);
  const tx = cx + r + 40, tw = W - 64 - tx;
  ctx.textAlign = "left";
  ctx.font = `italic 900 ${fmt === "square" ? 64 : 76}px ${CARD_FONT}`;
  const ty = cy - r * 0.35;
  const tg = ctx.createLinearGradient(0, ty - 70, 0, ty);
  tg.addColorStop(0, "#fff6c2"); tg.addColorStop(0.5, "#ffc800"); tg.addColorStop(1, "#ff9600");
  ctx.fillStyle = "#8a3a00";
  ctx.fillText(fitText(ctx, "LEVEL UP!", tw), tx, ty + 6);
  ctx.fillStyle = tg;
  ctx.fillText(fitText(ctx, "LEVEL UP!", tw), tx, ty);
  ctx.font = `900 ${fmt === "square" ? 38 : 44}px ${CARD_FONT}`;
  const title = fitText(ctx, g.title, tw - 40);
  const bw = ctx.measureText(title).width + 40;
  roundRect(ctx, tx, ty + 26, bw, 64, 32);
  ctx.fillStyle = "#ffc800"; ctx.fill();
  ctx.fillStyle = "#3b1600";
  ctx.fillText(title, tx + 20, ty + 72);
  ctx.font = `800 30px ${CARD_FONT}`;
  ctx.fillStyle = "rgba(255,255,255,.9)";
  const xpLine = [`${fmtNumber(g.xp)} XP`, ...(g.streak > 1 ? ["  ·  ", { icon: "fire" }, `${g.streak}-day streak`] : [])];
  fillRich(ctx, richWidth(ctx, xpLine, 30) <= tw ? xpLine : [`${fmtNumber(g.xp)} XP`], tx, ty + 130, 30);
  footer(ctx, W, H, fmt, "Leveling up on TorchRep · torchrep.com");
}

// The invite on their photo: everything gathered at the bottom.
function paintCodeOnPhoto(ctx, W, H, s, logo) {
  const fmt = s.format;
  photoBackground(ctx, W, H, s.photo, fmt === "story" ? 0.55 : 0.45);
  topBar(ctx, W, fmt, logo, "");
  const bottom = H - safeBottom(fmt);
  const chars = [...s.code];
  const tile = Math.min(120, (W - 128 - 12 * (chars.length - 1)) / chars.length);
  let y = bottom - 60 - 56 - tile * 1.2 - 60;
  ctx.textAlign = "center";
  ctx.fillStyle = "#fff";
  ctx.font = `900 ${fmt === "square" ? 76 : 88}px ${CARD_FONT}`;
  ctx.fillText("Join my squad!", W / 2, y - 10);
  y += 30;
  let x = (W - (tile * chars.length + 12 * (chars.length - 1))) / 2;
  const colors = ["#ff9600", "#ffc800", "#ce82ff", "#1cb0f6", "#58cc02", "#ff4b4b"];
  for (const [i, ch] of chars.entries()) {
    roundRect(ctx, x, y + 8, tile, tile * 1.2, 22); ctx.fillStyle = "rgba(0,0,0,.4)"; ctx.fill();
    roundRect(ctx, x, y, tile, tile * 1.2, 22); ctx.fillStyle = colors[i % colors.length]; ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = `900 ${Math.round(tile * 0.72)}px ${CARD_FONT}`;
    ctx.fillText(ch, x + tile / 2, y + tile * 0.86);
    x += tile + 12;
  }
  ctx.font = `800 34px ${CARD_FONT}`;
  ctx.fillStyle = "rgba(255,255,255,.92)";
  ctx.fillText("Add me in TorchRep: Squad › Add a friend", W / 2, y + tile * 1.2 + 64);
  ctx.textAlign = "left";
  footer(ctx, W, H, fmt, `torchrep.com/add/${s.code}`);
}

/* ---------- fitting their photo: drag, pinch, scroll, slide ---------- */

const freshView = () => ({ zoom: 1, dx: 0, dy: 0 });
let fitFrame = 0;
const repaintSoon = () => { cancelAnimationFrame(fitFrame); fitFrame = requestAnimationFrame(() => paintShareCard()); };

function attachPhotoFit(canvas) {
  if (!canvas || !shareState?.photo || canvas.dataset.fit) return;
  canvas.dataset.fit = "1";
  canvas.classList.add("fitting");
  const pts = new Map();
  let last = null; // the fingers' middle and spread, last move
  const scaleOf = () => canvas.width / canvas.getBoundingClientRect().width; // card px per screen px
  const state = () => {
    const p = [...pts.values()];
    const x = p.reduce((a, q) => a + q.x, 0) / p.length, y = p.reduce((a, q) => a + q.y, 0) / p.length;
    const dist = p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0;
    return { x, y, dist };
  };
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    last = state();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = state(), v = shareState.view, k = scaleOf();
    v.dx += (now.x - last.x) * k;
    v.dy += (now.y - last.y) * k;
    if (now.dist && last.dist) v.zoom = Math.max(1, Math.min(3, v.zoom * (now.dist / last.dist)));
    last = now;
    const z = $("#share-zoom");
    if (z) z.value = v.zoom;
    repaintSoon();
  });
  const up = (e) => { pts.delete(e.pointerId); last = pts.size ? state() : null; };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const v = shareState.view;
    v.zoom = Math.max(1, Math.min(3, v.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06)));
    const z = $("#share-zoom");
    if (z) z.value = v.zoom;
    repaintSoon();
  }, { passive: false });
}

document.addEventListener("input", (e) => {
  if (e.target.id !== "share-zoom" || !shareState) return;
  shareState.view.zoom = Number(e.target.value);
  repaintSoon();
});

/* ---------- taking a photo ---------- */
// Phones open their own camera from the file picker. Computers ignore that, so there the app
// opens the webcam itself: a live view, a shutter, and a flip when there's more than one camera.
// The shot goes straight onto the card, like a chosen photo; nothing is stored.

const phoneCamera = () => matchMedia("(pointer: coarse)").matches;
let camStream = null;
let camFacing = "user";

function stopCamera() {
  camStream?.getTracks().forEach((t) => t.stop());
  camStream = null;
}

async function openShareCamera() {
  let dlg = $("#share-cam");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "share-cam";
    dlg.className = "share-cam";
    dlg.setAttribute("aria-label", "Take a photo");
    document.body.append(dlg);
    dlg.addEventListener("close", stopCamera);
    dlg.addEventListener("click", async (e) => {
      const act = e.target.closest("[data-cam]")?.dataset.cam;
      if (act === "close") dlg.close();
      else if (act === "front" || act === "back") {
        const want = act === "front" ? "user" : "environment";
        if (want !== camFacing) { camFacing = want; await startCamera(); }
      }
      else if (act === "snap") snapPhoto();
    });
  }
  dlg.innerHTML = `
    <div class="sc-head"><h3>Take a photo</h3><button type="button" class="icon-btn" data-cam="close" aria-label="Close">✕</button></div>
    <div class="sc-view"><video id="sc-video" autoplay playsinline muted></video><span class="sc-flash" aria-hidden="true"></span>
      <p class="sc-msg" id="sc-msg">Starting the camera…</p></div>
    <div class="sc-actions">
      <div class="sc-facing" role="radiogroup" aria-label="Camera">
        <button type="button" role="radio" data-cam="front">Front</button><button type="button" role="radio" data-cam="back">Back</button>
      </div>
      <button type="button" class="sc-shutter" data-cam="snap" id="sc-snap" disabled aria-label="Take photo"><span></span></button>
      <span class="sc-spacer"></span>
    </div>
    <p class="muted sc-note">The photo is only used for this post. It isn't uploaded or kept.</p>`;
  dlg.showModal();
  await startCamera();
}

// Front (selfie) or back. Asks for exactly that camera; if the device hasn't got one (most
// laptops have no back camera), it uses the one it has and says so.
async function startCamera() {
  stopCamera();
  const msg = $("#sc-msg"), video = $("#sc-video"), snap = $("#sc-snap");
  snap.disabled = true;
  for (const b of document.querySelectorAll("#share-cam [data-cam=front], #share-cam [data-cam=back]")) {
    const on = (b.dataset.cam === "front") === (camFacing === "user");
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", on);
  }
  msg.textContent = "Starting the camera…";
  if (!navigator.mediaDevices?.getUserMedia) {
    msg.textContent = "This browser can't use the camera. Choose a photo instead.";
    return;
  }
  const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
  let fallback = false;
  try {
    try {
      // A laptop's webcam faces the user but rarely says so, so "front" only prefers it; "back" insists.
      const facingMode = camFacing === "user" ? { ideal: "user" } : { exact: "environment" };
      camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode, ...size }, audio: false });
    } catch (e) {
      if (e.name !== "OverconstrainedError" && e.name !== "NotFoundError") throw e;
      camStream = await navigator.mediaDevices.getUserMedia({ video: size, audio: false }); // the camera it has
      fallback = true;
    }
  } catch (e) {
    msg.textContent = e.name === "NotAllowedError"
      ? "Camera access is blocked. Allow it in your browser's site settings, or choose a photo instead."
      : "No camera was found. Choose a photo instead.";
    return;
  }
  if (!$("#share-cam")?.open) return stopCamera(); // closed while asking
  video.srcObject = camStream;
  // Which way it really faces: what the device reports, else what we asked for (a laptop's
  // only camera faces the user).
  const facing = camStream.getVideoTracks()[0]?.getSettings().facingMode || (fallback ? "user" : camFacing);
  video.classList.toggle("mirror", facing === "user"); // like a mirror, the way selfies look
  await video.play().catch(() => {});
  msg.textContent = fallback ? "This device has no back camera, so this is its front one." : "";
  snap.disabled = false;
}

function snapPhoto() {
  const video = $("#sc-video");
  if (!video?.videoWidth) return;
  const c = document.createElement("canvas");
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  const ctx = c.getContext("2d");
  if (video.classList.contains("mirror")) { ctx.translate(c.width, 0); ctx.scale(-1, 1); } // the photo matches the preview
  ctx.drawImage(video, 0, 0);
  const flash = $("#share-cam .sc-flash");
  flash.classList.remove("go"); void flash.offsetWidth; flash.classList.add("go");
  c.toBlob(async (blob) => {
    if (!blob) return;
    clearSharePhoto();
    const url = URL.createObjectURL(blob);
    const img = await loadImage(url);
    $("#share-cam")?.close();
    if (!img || !shareState) return URL.revokeObjectURL(url);
    Object.assign(shareState, { photo: img, photoUrl: url, view: freshView() });
    drawShare();
  }, "image/jpeg", 0.92);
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

// Photos are only for making the post: they live in this page's memory while the share screen
// is open, are never uploaded or stored, and are let go when they leave it (or remove the photo).
function clearSharePhoto() {
  if (shareState?.photoUrl) {
    shareImages.delete(shareState.photoUrl);
    URL.revokeObjectURL(shareState.photoUrl);
  }
  if (shareState) Object.assign(shareState, { photo: null, photoUrl: null, view: freshView() });
}

document.addEventListener("change", async (ev) => {
  if (!ev.target.classList?.contains("share-photo-input")) return;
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
  Object.assign(shareState, { photo: img, photoUrl: url, view: freshView() });
  drawShare();
});

document.addEventListener("click", async (ev) => {
  const kind = ev.target.closest("[data-share-kind]");
  if (kind && shareState) {
    shareState.kind = kind.dataset.shareKind;
    history.replaceState(history.state, "", `#/share${shareState.kind === "workout" ? "" : `/${shareState.kind}`}`);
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
  if (btn.dataset.share === "camera") return openShareCamera();
  if (btn.dataset.share === "share") shareCard(btn);
  else if (btn.dataset.share === "save") saveCard(await shareBlob());
  else if (btn.dataset.share === "copy") {
    try { await navigator.clipboard.writeText(shareCaption()); toast("Caption copied"); } catch { toast("Couldn't copy. Select the text instead.", { error: true }); }
  } else if (btn.dataset.share === "reset-fit") {
    shareState.view = freshView();
    drawShare();
  } else if (btn.dataset.share === "no-photo") {
    clearSharePhoto();
    drawShare();
  }
});
