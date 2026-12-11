// Workout summaries after the fact: #/summary/YYYY-MM-DD for any day trained, a card on Home for
// today's, and the searchable history on Progress › Workouts. Built from what was logged
// (/api/workouts): the exercises with each one's best set, sets, weight PRs, and how long it took.

let workoutsCache = null; // { at, list }

async function loadWorkouts({ fresh = false } = {}) {
  if (!fresh && workoutsCache && Date.now() - workoutsCache.at < 30000) return workoutsCache.list;
  const { workouts } = await api("workouts");
  workoutsCache = { at: Date.now(), list: workouts };
  return workouts;
}

// "Upper", "Push", "Cardio" or "Workout": the plan's day, else the folder most of it came from.
function workoutTitle(w) {
  const ids = new Set(w.exercises.map((e) => e.id));
  const plan = activePlan();
  const pd = plan?.days.find((d) => d.weekday === keyToDate(w.day).getDay() && d.exercises.some((e) => ids.has(e.exerciseId)));
  if (pd) return pd.name;
  const count = new Map();
  for (const e of w.exercises) {
    const f = exercises.find((x) => x.id === e.id)?.folderId;
    if (f != null) count.set(f, (count.get(f) || 0) + 1);
  }
  const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] >= Math.ceil(w.exercises.length / 2)) return folders.find((f) => f.id === top[0])?.name || "Workout";
  return w.exercises.every((e) => e.kind === "cardio") ? "Cardio" : "Workout";
}

const clock12 = (stamp) => {
  if (!stamp) return "";
  const [h, m] = stamp.slice(11, 16).split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const fmtLength = (min) => (min == null ? "" : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`);
// How long a workout ran, from its sets: first set to last, plus a couple of minutes for a last set
// of lifting; cardio counts from when it started (its time, before it was logged). Null when no set
// has a time. The server works it out the same way for summaries (workoutHistory in src/index.js).
function workoutSpan(sets) {
  let start = Infinity, end = -Infinity, lastCardio = false;
  for (const x of sets) {
    const t = x.loggedAt ? Date.parse(x.loggedAt) : NaN;
    if (!Number.isFinite(t)) continue;
    start = Math.min(start, t - (x.durationSec || 0) * 1000);
    if (t >= end) { end = t; lastCardio = x.durationSec != null && x.style !== "hold"; }
  }
  if (!Number.isFinite(end)) return null;
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = (ms) => { const d = new Date(ms); return `${localKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
  return { minutes: Math.max(1, Math.round((end - start) / 60000) + (lastCardio ? 0 : 2)), start: stamp(start), end: stamp(end) };
}

// "41 min · 7:40 – 8:21 AM"
function lengthLine(w) {
  if (w.minutes == null) return "";
  const a = clock12(w.start), b = clock12(w.end);
  const same = a.slice(-2) === b.slice(-2);
  return `${fmtLength(w.minutes)} · ${same ? a.slice(0, -3) : a} – ${b}`;
}

/* ---------- the summary page ---------- */

async function renderSummary() {
  const day = location.hash.split("/")[2];
  app.innerHTML = `${topbar("", { back: "#/progress/workouts", returns: true })}<span class="skel skel-panel"></span>`;
  let w = null;
  try {
    ({ workout: w } = await api(`workouts?day=${encodeURIComponent(day)}`));
  } catch { /* shown below */ }
  if (current?.view !== "summary") return;
  if (!w) {
    app.innerHTML = `${topbar("", { back: "#/progress/workouts", returns: true })}${emptyHero("No workout logged that day.", "torch-confused")}`;
    return;
  }
  const title = workoutTitle(w);
  const prs = w.exercises.filter((e) => e.pr);
  const isToday = w.day === localKey(new Date());
  app.innerHTML = `
    ${topbar("", { back: isToday ? "#/" : "#/progress/workouts", returns: true })}
    <div class="rest-card finish fin sum-page">
      <header class="fin-hero">
        <span class="fin-rays" aria-hidden="true"></span>
        <span class="fin-date">${esc(title)} · ${esc(keyToDate(w.day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }))}</span>
        <button type="button" class="fin-share-top" data-go="#/share/workout/${w.day}" aria-label="Share this workout">${SHARE_GLYPH}<span>Share</span></button>
        <div class="fin-blaze">${idleSprite("blaze", { cls: "finish-art" })}<span class="fin-check" aria-hidden="true">✓</span></div>
        <h2 class="fin-title">${isToday ? "Today's workout" : "Workout summary"}</h2>
        <p class="fin-say"><b>Blaze</b>${esc(prs.length ? `${prs.length} new PR${prs.length === 1 ? "" : "s"} that day. Strong work.` : "Showed up and put in the work. That's how it's built.")}</p>
      </header>
      <div class="finish-stats">
        <div><b>${w.exercises.length}</b><small>exercise${w.exercises.length === 1 ? "" : "s"}</small></div>
        <div><b>${w.sets}</b><small>set${w.sets === 1 ? "" : "s"}</small></div>
        <div><b>${w.minutes ?? "–"}</b><small>minutes</small></div>
      </div>
      ${w.minutes != null ? `<p class="sum-length">${ico("stopwatch")} ${esc(lengthLine(w))}</p>` : ""}
      ${prs.length ? `<section class="fin-sec"><h3><img src="/squad/torch-excited.webp" width="22" height="22" alt="">Torch's highlights</h3>
        <ul class="fin-wins">${prs.map((e) => `<li class="pr"><span aria-hidden="true">${ico("trophy")}</span><span><b>${esc(e.name)}</b>New PR: ${esc(setText(e.best))}</span></li>`).join("")}</ul></section>` : ""}
      <section class="fin-sec"><h3>Exercises</h3><ul class="fin-list">${w.exercises.map((e) => `
        <li><a class="fin-ex" href="#/exercise/${e.id}"><span class="fin-dot" aria-hidden="true">✓</span>
          <span class="fin-ex-main"><b>${esc(e.name)}</b><small>${e.sets} ${e.kind === "cardio" ? (e.sets === 1 ? "entry" : "entries") : `set${e.sets === 1 ? "" : "s"}`} · best ${esc(setText(e.best))}</small></span>
          ${e.pr ? `<em class="set-win pr">PR</em>` : ""}</a></li>`).join("")}</ul></section>
      <div class="rest-actions fin-actions">
        <button type="button" class="sess-btn primary big" data-go="#/share/workout/${w.day}">${SHARE_GLYPH} Share it</button>
        <button type="button" class="sess-btn ghost" data-go="${isToday ? "#/" : "#/progress/workouts"}">Done</button>
      </div>
    </div>`;
}

/* ---------- Home: today's summary, one tap away ---------- */

function homeSummaryHtml() {
  const today = localKey(new Date());
  const done = exercises.filter((x) => x.lastDay === today);
  if (!done.length) return "";
  return `<button type="button" class="home-summary" data-go="#/summary/${today}">
    <span class="hs-icon" aria-hidden="true">${idleSprite("blaze", { small: true })}</span>
    <span class="hs-text"><b>Today's workout summary</b><small>${done.length} exercise${done.length === 1 ? "" : "s"} logged · see your sets, PRs and time</small></span>
    <span class="item-chev" aria-hidden="true">${CHEVRON}</span></button>`;
}

/* ---------- Progress › Workouts: find a past workout ---------- */

let historyQuery = { text: "", kind: "all", range: 90 };

function historyShellHtml() {
  const chip = (k, label) => `<button type="button" class="hf-chip${historyQuery.kind === k ? " on" : ""}" data-hist-kind="${k}" aria-pressed="${historyQuery.kind === k}">${label}</button>`;
  return `
    <h2 class="section">Workout history</h2>
    <section class="pf-card hist">
      <label class="hist-search"><span aria-hidden="true">${ico("search")}</span><input type="search" id="hist-q" placeholder="Search exercises or workouts" value="${esc(historyQuery.text)}" autocomplete="off" aria-label="Search your workouts"></label>
      <div class="hist-filters">
        ${chip("all", "All")}${chip("lift", "Lifting")}${chip("cardio", "Cardio")}${chip("pr", `${ico("trophy")} PRs`)}
        <select id="hist-range" aria-label="How far back">${[[30, "30 days"], [90, "90 days"], [365, "This year"], [0, "All time"]].map(([v, l]) =>
          `<option value="${v}"${historyQuery.range === v ? " selected" : ""}>${l}</option>`).join("")}</select>
      </div>
      <div class="hist-list" id="hist-list"><span class="skel skel-panel"></span></div>
    </section>`;
}

async function drawHistory() {
  const box = $("#hist-list");
  if (!box) return;
  let list;
  try {
    list = await loadWorkouts();
  } catch {
    box.innerHTML = `<p class="muted">Your history couldn't load. Try again in a moment.</p>`;
    return;
  }
  if (!$("#hist-list")) return;
  const q = historyQuery.text.trim().toLowerCase();
  const since = historyQuery.range ? localKey(new Date(Date.now() - historyQuery.range * 864e5)) : "";
  const shown = list.filter((w) => {
    if (since && w.day < since) return false;
    const cardio = w.exercises.filter((e) => e.kind === "cardio").length;
    if (historyQuery.kind === "lift" && cardio === w.exercises.length) return false;
    if (historyQuery.kind === "cardio" && !cardio) return false;
    if (historyQuery.kind === "pr" && !w.prs) return false;
    if (q && !(workoutTitle(w).toLowerCase().includes(q) || w.exercises.some((e) => e.name.toLowerCase().includes(q)))) return false;
    return true;
  });
  box.innerHTML = shown.length
    ? `<p class="hist-count">${shown.length} workout${shown.length === 1 ? "" : "s"}</p>` + shown.slice(0, 60).map((w) => {
      const d = keyToDate(w.day);
      const match = q ? w.exercises.filter((e) => e.name.toLowerCase().includes(q)).map((e) => e.name) : [];
      return `<button type="button" class="hist-row" data-go="#/summary/${w.day}">
        <span class="hist-date"><b>${d.getDate()}</b><small>${d.toLocaleDateString(undefined, { month: "short" })}</small></span>
        <span class="hist-main"><b>${esc(workoutTitle(w))}${w.prs ? ` <em class="set-win pr">${w.prs} PR${w.prs === 1 ? "" : "s"}</em>` : ""}</b>
          <small>${esc([d.toLocaleDateString(undefined, { weekday: "short" }), `${w.exercises.length} exercise${w.exercises.length === 1 ? "" : "s"}`, `${w.sets} set${w.sets === 1 ? "" : "s"}`, fmtLength(w.minutes)].filter(Boolean).join(" · "))}</small>
          ${match.length ? `<small class="hist-match">${esc(match.join(", "))}</small>` : ""}</span>
        <span class="item-chev" aria-hidden="true">${CHEVRON}</span></button>`;
    }).join("") + (shown.length > 60 ? `<p class="hist-count">Showing the latest 60. Narrow it down to see more.</p>` : "")
    : `<p class="muted hist-empty">${list.length ? "No workouts match. Try another search or filter." : "Log a workout and it shows up here."}</p>`;
}

document.addEventListener("input", (e) => {
  if (e.target.id !== "hist-q") return;
  historyQuery.text = e.target.value;
  drawHistory();
});
document.addEventListener("change", (e) => {
  if (e.target.id !== "hist-range") return;
  historyQuery.range = Number(e.target.value);
  drawHistory();
});
document.addEventListener("click", (e) => {
  const chip = e.target.closest("[data-hist-kind]");
  if (!chip) return;
  historyQuery.kind = chip.dataset.histKind;
  for (const c of document.querySelectorAll("[data-hist-kind]")) {
    const on = c.dataset.histKind === historyQuery.kind;
    c.classList.toggle("on", on);
    c.setAttribute("aria-pressed", on);
  }
  drawHistory();
});
