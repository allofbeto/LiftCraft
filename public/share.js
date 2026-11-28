// Share card: a branded image of the latest workout, with an optional photo, for Instagram, TikTok
// or a group chat. #/share. The picture is drawn here on a canvas and handed to the phone's share
// sheet (or saved), so the photo never leaves the device and there's no feed to run.
//
// It shows the day's exercises with each one's best set, new PRs, the set count and the streak.
// No volume totals, by design.

const CARD_W = 1080;
const CARD_H = 1350; // 4:5, the tallest a feed post shows uncropped
const CARD_FONT = 'ui-rounded, "SF Pro Rounded", "Nunito", "Varela Round", system-ui, -apple-system, "Segoe UI", sans-serif';

const CAMERA_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/></svg>`;

let shareState = null; // { day, sets, before, streak, photo: Image | null, photoUrl }

async function renderShare() {
  app.innerHTML = topbar("", { back: "#/" }) + `<span class="skel skel-panel"></span>`.repeat(2);
  let data;
  let progress;
  try {
    [data, progress] = await Promise.all([api("sets?day=latest"), loadProgress()]);
  } catch {
    data = { day: null, sets: [] };
  }
  if (current?.view !== "share") return;
  const photo = shareState?.photo || null; // keep a photo picked earlier
  shareState = { ...data, streak: progress?.streak || 0, photo, photoUrl: shareState?.photoUrl || null };
  drawShare();
}

function drawShare() {
  const s = shareState;
  if (!s.sets.length) {
    app.innerHTML = `${topbar("", { back: "#/" })}
      <header class="page-head"><h1>Share your workout</h1></header>
      ${emptyHero("Log a workout first, then share it here.", "torch-confused")}`;
    return;
  }
  app.innerHTML = `
    ${topbar("", { back: "#/" })}
    <header class="page-head"><h1>Share your workout</h1><p>${esc(shareDayLabel(s.day))}. Add a photo, or share it as is.</p></header>
    <div class="share-preview"><canvas id="share-canvas" width="${CARD_W}" height="${CARD_H}" role="img" aria-label="Your workout card"></canvas></div>
    <div class="share-actions">
      <button class="primary" data-share="share">Share</button>
      <label class="ghost share-photo-btn">${CAMERA_ICON}<span>${s.photo ? "Change photo" : "Add a photo"}</span>
        <input type="file" accept="image/*" id="share-photo" hidden></label>
      <button class="ghost" data-share="save">Save image</button>
      ${s.photo ? `<button class="share-link" data-share="no-photo">Remove photo</button>` : ""}
    </div>
    <p class="error" id="share-error" role="alert"></p>
    <p class="muted share-note">Your photo stays on this device. TorchRep never uploads it.</p>`;
  paintShareCard();
}

const shareDayLabel = (day) => (day === localKey(new Date()) ? "Today's workout" : `Your workout on ${fmtShort(day)}`);

/* ---------- what goes on the card ---------- */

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
    if (!weighted.length) {
      const most = Math.max(...e.sets.map(reps));
      return { name: e.name, best: `${most} reps`, pr: false };
    }
    const top = weighted.reduce((m, x) => (lb(x) > lb(m) || (lb(x) === lb(m) && reps(x) > reps(m)) ? x : m));
    const prev = s.before[e.id];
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

async function paintShareCard() {
  const canvas = $("#share-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const s = shareState;
  const sum = shareSummary(s);
  const [logo, art] = await Promise.all([loadImage("/brand/logo-on-dark.webp"), s.photo ? null : loadImage(sum.art)]);
  if (!$("#share-canvas")) return; // left the screen meanwhile

  // Background: their photo, darkened toward the bottom so the text reads; otherwise the brand's night purple.
  if (s.photo) {
    const p = s.photo;
    const scale = Math.max(CARD_W / p.naturalWidth, CARD_H / p.naturalHeight);
    const w = p.naturalWidth * scale;
    const h = p.naturalHeight * scale;
    ctx.drawImage(p, (CARD_W - w) / 2, (CARD_H - h) / 2, w, h);
    const g = ctx.createLinearGradient(0, 0, 0, CARD_H);
    g.addColorStop(0, "rgba(23,17,29,.55)");
    g.addColorStop(0.18, "rgba(23,17,29,.05)");
    g.addColorStop(0.42, "rgba(23,17,29,.25)");
    g.addColorStop(0.62, "rgba(23,17,29,.88)");
    g.addColorStop(1, "rgba(23,17,29,.97)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CARD_W, CARD_H);
  } else {
    const g = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
    g.addColorStop(0, "#2b1838");
    g.addColorStop(1, "#140e19");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CARD_W, CARD_H);
    const glow = ctx.createRadialGradient(780, 330, 20, 780, 330, 420);
    glow.addColorStop(0, "rgba(255,150,0,.35)");
    glow.addColorStop(1, "rgba(255,150,0,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, CARD_W, CARD_H);
    if (art) ctx.drawImage(art, 560, 120, 440, 440 * (art.naturalHeight / art.naturalWidth));
  }

  // Top: logo and date.
  if (logo) ctx.drawImage(logo, 64, 60, 300, 300 * (logo.naturalHeight / logo.naturalWidth));
  ctx.fillStyle = "rgba(255,255,255,.85)";
  ctx.font = `700 34px ${CARD_FONT}`;
  ctx.textAlign = "right";
  ctx.fillText(keyToDate(s.day).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), CARD_W - 64, 112);
  ctx.textAlign = "left";

  // Headline and stat pills, then the exercises, all bottom-anchored.
  const rows = sum.rows.slice(0, sum.rows.length > 6 ? 5 : 6);
  const more = sum.rows.length - rows.length;
  const rowH = 78;
  let y = CARD_H - 90 - rows.length * rowH - (more ? 50 : 0) - 210;

  ctx.fillStyle = "#fff";
  ctx.font = `900 92px ${CARD_FONT}`;
  ctx.fillText(fitText(ctx, sum.title, CARD_W - 128), 64, y);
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
    if (x + w > CARD_W - 64) break;
    roundRect(ctx, x, y, w, 62, 31);
    ctx.fillStyle = i === 2 && sum.prs ? "#ff9600" : "rgba(255,255,255,.16)";
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.fillText(text, x + 22, y + 42);
    x += w + 14;
  }
  y += 62 + 44;

  for (const r of rows) {
    roundRect(ctx, 64, y, CARD_W - 128, rowH - 12, 20);
    ctx.fillStyle = "rgba(255,255,255,.09)";
    ctx.fill();
    ctx.font = `800 34px ${CARD_FONT}`;
    const bestW = ctx.measureText(r.best).width;
    const prW = r.pr ? 84 : 0;
    ctx.fillStyle = "#fff";
    ctx.fillText(fitText(ctx, r.name, CARD_W - 128 - 56 - bestW - prW - 30), 92, y + 45);
    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(255,255,255,.8)";
    ctx.fillText(r.best, CARD_W - 92 - prW, y + 45);
    ctx.textAlign = "left";
    if (r.pr) {
      roundRect(ctx, CARD_W - 92 - 68, y + 14, 68, 38, 12);
      ctx.fillStyle = "#ff9600";
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = `900 24px ${CARD_FONT}`;
      ctx.fillText("PR", CARD_W - 92 - 52, y + 42);
    }
    y += rowH;
  }
  if (more) {
    ctx.font = `700 30px ${CARD_FONT}`;
    ctx.fillStyle = "rgba(255,255,255,.7)";
    ctx.fillText(`+ ${more} more`, 92, y + 30);
  }

  ctx.font = `700 28px ${CARD_FONT}`;
  ctx.fillStyle = "rgba(255,255,255,.6)";
  ctx.textAlign = "center";
  ctx.fillText("Logged with TorchRep · torchrep.com", CARD_W / 2, CARD_H - 44);
  ctx.textAlign = "left";
}

/* ---------- sharing ---------- */

const shareBlob = () => new Promise((resolve) => $("#share-canvas").toBlob(resolve, "image/png"));

async function shareCard(btn) {
  const err = $("#share-error");
  err.textContent = "";
  btn.disabled = true;
  try {
    const blob = await shareBlob();
    const file = new File([blob], "torchrep-workout.png", { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: "My workout" });
    } else {
      saveCard(blob);
      err.textContent = "Sharing isn't available in this browser, so the image was saved instead.";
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
  a.download = `torchrep-workout-${shareState.day}.png`;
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
  const btn = ev.target.closest("[data-share]");
  if (!btn || !shareState) return;
  if (btn.dataset.share === "share") shareCard(btn);
  else if (btn.dataset.share === "save") saveCard(await shareBlob());
  else if (btn.dataset.share === "no-photo") {
    clearSharePhoto();
    drawShare();
  }
});
