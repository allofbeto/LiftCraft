// Guided workouts: today's plan session (or a folder) one exercise at a time. The exercise screen
// does the logging as always; a session adds a bar on top of it (which exercise, which set, the
// target), a rest countdown after each set using the plan's rest, and an "up next" prompt between
// exercises that can push one to later (equipment taken) or give more rest. Anything put off comes
// back at the end. The session is kept on this device (localStorage) for the day, so a reload or a
// trip to another screen picks it up again.

const SESSION_KEY = "torchrep-session";
let session = null; // { userId, day, title, startedAt, at, items: [{ id, name, kind, sets, repsLow, repsHigh, restSec, state }], rest }
let sessTimer = null;
let sessWake = null;
const SESS_BETWEEN = 60; // rest between exercises when nothing else says so

const sessToday = () => localKey(new Date());
const fmtRest = (sec) => (sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`);
const sessReps = (i) => (i.repsLow ? (i.repsLow === i.repsHigh ? `${i.repsLow}` : `${i.repsLow}–${i.repsHigh}`) : "");

function saveSession() {
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage blocked: the session lasts as long as the page */
  }
}

// On sign-in: pick up today's session, if this person left one going.
function loadSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    session = s && s.userId === user?.id && s.day === sessToday() ? s : null;
    if (!session) localStorage.removeItem(SESSION_KEY);
  } catch {
    session = null;
  }
  if (session?.rest) sessTick();
  if (session) holdScreenOn();
}

const sessItem = (id) => session?.items.find((i) => i.id === id);
// What's next: the first one not done yet, then anything put off for later.
const sessNext = (except = null) =>
  session.items.find((i) => i.state === "todo" && i.id !== except) || session.items.find((i) => i.state === "later" && i.id !== except) || null;
const sessCurrent = () => sessItem(session?.at) || sessNext();

/* ---------- starting ---------- */

async function startSession(title, items, { challenge = false } = {}) {
  if (!items.length) return toast("Nothing to do in this workout yet.", { error: true });
  const today = sessToday();
  const done = {};
  try {
    const { sets } = await api(`sets?day=${today}`); // anything already logged today counts
    for (const s of sets) done[s.exerciseId] = (done[s.exerciseId] || 0) + 1;
  } catch {
    /* start fresh */
  }
  session = {
    userId: user.id, day: today, title, challenge, startedAt: Date.now(), rest: null, at: null,
    items: items.map((i) => ({ ...i, state: (done[i.id] || 0) >= i.sets ? "done" : "todo" })),
  };
  const first = sessNext();
  if (!first) {
    session = null;
    return toast("Everything in this workout is already done today. Nice!");
  }
  session.at = first.id;
  saveSession();
  holdScreenOn();
  location.hash = `#/exercise/${first.id}`;
}

// Today's session from the AI Coach plan, with its sets, reps and rest.
function startPlanSession() {
  const plan = activePlan();
  const day = plan?.days.find((d) => d.weekday === new Date().getDay());
  if (!day) return;
  const items = day.exercises.map((e) => {
    const x = exercises.find((y) => y.id === e.exerciseId);
    return x && { id: x.id, name: x.name, kind: x.kind, sets: x.kind === "cardio" ? 1 : e.sets, repsLow: e.repsLow, repsHigh: e.repsHigh, restSec: e.restSec || 90 };
  }).filter(Boolean);
  startSession(day.name, items);
}

// Any folder as a workout: 3 sets with 90 seconds' rest for lifts, one go at cardio.
function startFolderSession(folderId) {
  const f = folders.find((y) => y.id === folderId);
  const items = exercises.filter((x) => x.folderId === folderId).map((x) => ({
    id: x.id, name: x.name, kind: x.kind, sets: x.kind === "cardio" ? 1 : 3, repsLow: 0, repsHigh: 0, restSec: x.kind === "cardio" ? 0 : 90,
  }));
  startSession(f?.name || "Workout", items);
}

/* ---------- the bar on the exercise screen ---------- */

function sessSetsToday(id) {
  if (detail?.exercise.id !== id) return 0;
  const today = sessToday();
  return detail.sets.filter((s) => s.day === today).length;
}

function sessionBarHtml(x) {
  if (!session) return "";
  const item = sessItem(x.id);
  if (!item) {
    const cur = sessCurrent();
    return cur ? `<div class="sess-bar other"><span>Workout in progress</span><button type="button" class="sess-chip" data-sess="go" data-id="${cur.id}">Back to ${esc(cur.name)} ›</button></div>` : "";
  }
  const n = session.items.length;
  const idx = session.items.indexOf(item);
  const done = sessSetsToday(item.id);
  const allSets = done >= item.sets;
  const now = item.kind === "cardio"
    ? allSets ? "Done" : "Log it when you're finished"
    : allSets ? `All ${item.sets} sets done` : `Set ${done + 1} of ${item.sets}${sessReps(item) ? ` · ${sessReps(item)} reps` : ""}`;
  return `<section class="sess-bar" id="sess-bar">
    <div class="sess-top">
      <span class="sess-title">${esc(session.title)}</span>
      <button type="button" class="sess-chip" data-sess="list">Exercise ${idx + 1} of ${n}</button>
    </div>
    <div class="sess-dots" aria-hidden="true">${session.items.map((i) => `<i class="${i.state}${i.id === item.id ? " cur" : ""}"></i>`).join("")}</div>
    <div class="sess-now"><b>${now}</b>${item.restSec && item.kind !== "cardio" && !allSets ? `<span>${fmtRest(item.restSec)} rest</span>` : ""}<span class="sess-resting" id="sess-rest"></span></div>
    <div class="sess-actions">
      ${allSets ? "" : `<button type="button" class="sess-btn ghost" data-sess="later" data-id="${item.id}">Busy? Do it later</button>`}
      <button type="button" class="sess-btn${allSets ? " primary" : ""}" data-sess="next" data-id="${item.id}">${allSets ? "Next exercise ›" : "Skip ›"}</button>
    </div>
  </section>`;
}

/* ---------- after each set: rest, then the next set or the next exercise ---------- */

// Called once a set is saved on the exercise screen.
function sessionAfterSet(exerciseId) {
  const item = sessItem(exerciseId);
  if (!item) return;
  session.at = item.id;
  const done = sessSetsToday(item.id);
  if (done < item.sets) {
    startRest(item.restSec || 90, { kind: "set", id: item.id, setNo: done + 1 });
  } else {
    item.state = "done";
    const next = sessNext();
    if (next) startRest(item.kind === "cardio" ? SESS_BETWEEN : Math.max(item.restSec || 0, SESS_BETWEEN), { kind: "next", id: next.id, from: item.id });
    else finishSession();
  }
  saveSession();
  redrawSessBar();
}

function startRest(sec, what) {
  session.rest = { ...what, total: sec, endAt: Date.now() + sec * 1000, up: false };
  saveSession();
  showRest();
  sessTick();
}

const restLeft = () => (session?.rest ? Math.max(0, Math.ceil((session.rest.endAt - Date.now()) / 1000)) : 0);

function sessTick() {
  clearInterval(sessTimer);
  sessTimer = setInterval(() => {
    if (!session?.rest) return void clearInterval(sessTimer);
    const left = restLeft();
    if (left === 0 && !session.rest.up) {
      session.rest.up = true; // rest's up: buzz once and show the go button
      saveSession();
      try { navigator.vibrate?.([180, 90, 180]); } catch { /* no vibration */ }
      if ($("#rest-dlg")?.open) drawRest();
    }
    const ring = $("#rest-dlg .rest-ring");
    if (ring && !session.rest.up) {
      ring.style.setProperty("--p", left / session.rest.total);
      ring.querySelector("b").textContent = fmtRest(left);
    }
    const bar = $("#sess-rest");
    if (bar) bar.textContent = session.rest.up ? "Rest's up!" : `Resting ${fmtRest(left)}`;
  }, 250);
}

function restDialog() {
  let dlg = $("#rest-dlg");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "rest-dlg";
    dlg.className = "rest-dlg";
    dlg.setAttribute("aria-label", "Rest");
    document.body.append(dlg);
    // Not modal, so a squad celebration (a PR, a level) still shows above it. Esc hides it; the
    // countdown keeps going in the bar.
    dlg.addEventListener("keydown", (e) => e.key === "Escape" && dlg.close());
  }
  return dlg;
}

function showRest() {
  const dlg = restDialog();
  drawRest();
  openSessDialog(dlg);
}

function openSessDialog(dlg) {
  if (!dlg.open) dlg.show();
  dlg.querySelector(".primary, button")?.focus({ preventScroll: true });
}

function drawRest() {
  const r = session?.rest;
  if (!r) return;
  const left = restLeft();
  const item = sessItem(r.id);
  const lastSet = r.kind === "set" && detail?.exercise.id === r.id ? detail.sets.filter((s) => s.day === sessToday()).at(-1) : null;
  const ring = `<div class="rest-ring${r.up ? " up" : ""}" style="--p:${r.up ? 0 : left / r.total}">
      <span><b>${r.up ? "Go!" : fmtRest(left)}</b><small>${r.up ? "rest's up" : "rest"}</small></span></div>`;
  const more = r.up ? "" : `<button type="button" class="sess-btn ghost" data-sess="more">+30s</button>`;
  let body;
  if (r.kind === "set") {
    body = `
      <p class="rest-k">${r.up ? "Time for" : "Next up"}</p>
      <h2>Set ${r.setNo} of ${item.sets}</h2>
      <p class="rest-sub">${esc(item.name)}${sessReps(item) ? ` · ${sessReps(item)} reps` : ""}${lastSet ? `<br>Last set: ${esc(setText(lastSet))}` : ""}</p>
      <div class="rest-actions">
        <button type="button" class="sess-btn primary big" data-sess="go" data-id="${item.id}">${r.up ? `Start set ${r.setNo}` : "Skip rest"}</button>
        ${more}
      </div>`;
  } else {
    const back = item.state === "later";
    const others = session.items.filter((i) => i.state === "todo" && i.id !== item.id).length;
    body = `
      <p class="rest-k">${back ? "Come back to it?" : "Up next"}</p>
      <div class="rest-next">
        <span class="rest-next-art">${item.kind === "cardio" ? cardioArt(cardioIcon(item.name, exercises.find((x) => x.id === item.id)?.icon), 56) : DUMBBELL_ICON}</span>
        <span><b>${esc(item.name)}</b><small>${item.kind === "cardio" ? "Cardio" : `${item.sets} sets${sessReps(item) ? ` × ${sessReps(item)}` : ""}${item.restSec ? ` · ${fmtRest(item.restSec)} rest` : ""}`}</small></span>
      </div>
      ${back ? `<p class="rest-sub">You put this one off earlier.</p>` : ""}
      <div class="rest-actions">
        <button type="button" class="sess-btn primary big" data-sess="go" data-id="${item.id}">${back ? "Do it now" : `Start ${esc(item.name)}`}</button>
        ${more}
      </div>
      <div class="rest-alt">
        ${back
          ? `<button type="button" class="link" data-sess="drop" data-id="${item.id}">Skip it today</button>`
          : others || session.items.some((i) => i.state === "later")
            ? `<button type="button" class="link" data-sess="later" data-id="${item.id}">Equipment taken? Do it later</button>`
            : ""}
        <button type="button" class="link" data-sess="list">Pick another</button>
      </div>`;
  }
  // Ember's brain break, for people who said yes in the squad chat: a puzzle while the clock runs.
  const ember = coachProfile?.brainBreaks && !r.up
    ? `<button type="button" class="rest-ember" data-sess="puzzle"><img src="/squad/ember-curious.webp" width="32" height="32" alt=""><span>Brain break while you rest</span></button>`
    : "";
  restDialog().innerHTML = `
    <div class="rest-card${r.up ? " up" : ""}">
      <button type="button" class="rest-hide" data-sess="hide" aria-label="Hide, keep the timer going">Hide</button>
      <div class="rest-head">${idleSprite("blaze", { small: true, cls: "rest-art" })}${ring}</div>
      ${body}
      ${ember}
    </div>`;
}

function closeRest(clear = true) {
  if (clear && session) {
    session.rest = null;
    saveSession();
  }
  const dlg = $("#rest-dlg");
  if (dlg?.open) dlg.close();
  redrawSessBar();
}

function redrawSessBar() {
  const bar = $("#sess-bar") || $(".sess-bar");
  if (bar && current?.view === "exercise" && detail) bar.outerHTML = sessionBarHtml(detail.exercise);
}

function goToItem(id) {
  session.at = id;
  saveSession();
  closeRest();
  if (location.hash !== `#/exercise/${id}`) location.hash = `#/exercise/${id}`;
  else redrawSessBar();
}

/* ---------- the list, and finishing ---------- */

function showSessList() {
  const dlg = restDialog();
  const mark = { done: "✓", later: "⏸", skipped: "–", todo: "" };
  dlg.innerHTML = `
    <div class="rest-card list">
      <button type="button" class="rest-hide" data-sess="${session.rest ? "back-rest" : "hide"}" aria-label="Close">${session.rest ? "Back" : "Close"}</button>
      <p class="rest-k">${esc(session.title)}</p>
      <h2>Your workout</h2>
      <div class="sess-list">${session.items.map((i, n) => `
        <button type="button" class="sess-row ${i.state}${i.id === session.at ? " cur" : ""}" data-sess="go" data-id="${i.id}">
          <span class="sess-n">${mark[i.state] || n + 1}</span>
          <span class="sess-row-main"><b>${esc(i.name)}</b><small>${i.state === "later" ? "Later" : i.state === "skipped" ? "Skipped" : i.kind === "cardio" ? "Cardio" : `${i.sets} sets${sessReps(i) ? ` × ${sessReps(i)}` : ""}`}</small></span>
        </button>`).join("")}</div>
      <button type="button" class="sess-btn ghost danger-text" data-sess="end">End workout</button>
    </div>`;
  openSessDialog(dlg);
}

async function finishSession() {
  const s = session;
  if (!s) return;
  const ids = new Set(s.items.map((i) => i.id));
  let sets = [];
  try {
    sets = (await api(`sets?day=${s.day}`)).sets.filter((x) => ids.has(x.exerciseId));
  } catch {
    /* show what we know */
  }
  session = null;
  saveSession();
  clearInterval(sessTimer);
  letScreenSleep();
  const mins = Math.max(1, Math.round((Date.now() - s.startedAt) / 60000));
  const did = new Set(sets.map((x) => x.exerciseId)).size;
  if (sets.length) {
    // Friends see it in the squad zone; then any trophy it earned gets its moment.
    api("feed", { body: { kind: "workout", day: s.day, title: s.title, sets: sets.length, exercises: did, minutes: mins, challenge: !!s.challenge } })
      .then(() => loadTrophies()).catch(() => {});
  }
  const dlg = restDialog();
  dlg.innerHTML = `
    <div class="rest-card finish">
      <div class="rest-head">${idleSprite("blaze", { cls: "finish-art" })}</div>
      <p class="rest-k">${esc(s.title)}</p>
      <h2>Workout done!</h2>
      <div class="finish-stats">
        <div><b>${did}</b><small>exercise${did === 1 ? "" : "s"}</small></div>
        <div><b>${sets.length}</b><small>set${sets.length === 1 ? "" : "s"}</small></div>
        <div><b>${mins}</b><small>minute${mins === 1 ? "" : "s"}</small></div>
      </div>
      <div class="rest-actions col">
        <button type="button" class="sess-btn primary big" data-sess="share">Share it</button>
        <button type="button" class="sess-btn ghost" data-sess="home">Done</button>
      </div>
    </div>`;
  openSessDialog(dlg);
  burstFrom(dlg.querySelector(".finish-stats"));
  redrawSessBar();
}

/* ---------- keep the screen on during a workout ---------- */

async function holdScreenOn() {
  try {
    if (!sessWake && navigator.wakeLock && document.visibilityState === "visible") {
      sessWake = await navigator.wakeLock.request("screen");
      sessWake.addEventListener("release", () => (sessWake = null));
    }
  } catch {
    /* not supported or not allowed */
  }
}
function letScreenSleep() {
  sessWake?.release().catch(() => {});
  sessWake = null;
}
document.addEventListener("visibilitychange", () => {
  if (session && document.visibilityState === "visible") {
    holdScreenOn();
    if (session.rest && !$("#rest-dlg")?.open && current?.view === "exercise") showRest(); // back from another app mid-rest
  }
});

/* ---------- wiring ---------- */

document.addEventListener("click", async (ev) => {
  const btn = ev.target.closest("[data-sess]");
  if (!btn) return;
  const act = btn.dataset.sess;
  const id = Number(btn.dataset.id);
  if (act === "start-plan") return startPlanSession();
  if (act === "start-folder") return startFolderSession(id);
  if (act === "share") return closeRest(false), (location.hash = "#/share");
  if (act === "home") return closeRest(false), (location.hash = "#/");
  if (!session) return closeRest(false);
  if (act === "go") {
    const item = sessItem(id);
    if (item && item.state !== "done") item.state = "todo"; // brought back from later or skipped
    goToItem(id);
  } else if (act === "puzzle") {
    openSudoku(); // opens above the rest screen; the countdown keeps going
  } else if (act === "hide") {
    closeRest(false); // the countdown keeps going in the bar
  } else if (act === "back-rest") {
    drawRest();
  } else if (act === "more") {
    session.rest.endAt += 30000;
    session.rest.total += 30;
    session.rest.up = false;
    saveSession();
    drawRest();
  } else if (act === "later") {
    // Equipment taken, or not ready: to the back of the line, and on to the next one.
    const item = sessItem(id);
    item.state = "later";
    session.items = [...session.items.filter((i) => i !== item), item];
    const next = sessNext(item.id);
    toast(`${item.name} moved to later`);
    if (session.rest?.kind === "next" && next) {
      session.rest.id = next.id;
      saveSession();
      drawRest();
      redrawSessBar();
    } else if (next) goToItem(next.id);
    else saveSession(), redrawSessBar();
  } else if (act === "drop") {
    sessItem(id).state = "skipped";
    const next = sessNext();
    if (next) {
      session.rest = session.rest ? { ...session.rest, id: next.id } : null;
      saveSession();
      session.rest ? drawRest() : goToItem(next.id);
    } else finishSession();
  } else if (act === "next") {
    // Done with this one (or skipping the rest of its sets): on to whatever's next.
    const item = sessItem(id);
    item.state = sessSetsToday(id) ? "done" : "skipped";
    const next = sessNext();
    if (next) {
      saveSession();
      startRest(SESS_BETWEEN, { kind: "next", id: next.id, from: id });
      redrawSessBar();
    } else finishSession();
  } else if (act === "list") {
    showSessList();
  } else if (act === "end") {
    if (await askConfirm({ title: "End this workout?", message: "Everything you logged is saved.", confirmLabel: "End workout" })) finishSession();
  }
});

// Home: start today's plan as a guided workout, or pick up the one going.
function sessionHomeHtml() {
  if (!session) return "";
  const cur = sessCurrent();
  const left = session.items.filter((i) => i.state !== "done" && i.state !== "skipped").length;
  return `<button class="duo-btn duo-btn-go duo-continue sess-resume" data-sess="go" data-id="${cur?.id ?? ""}">
    <span class="k">Resume workout · ${left} left</span><span class="v">${esc(cur?.name || session.title)}</span></button>`;
}
