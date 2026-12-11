// How a strength exercise is logged (its "measure"):
//   weight    weight x reps
//   reps      reps, with weight only if some is added (sit-ups, push-ups, pull-ups)
//   hold      a time held, with weight only if some is added (planks, wall sits)
//   assisted  reps with the help weight; less help is better
// Each set also carries a style ("", "hold" or "assisted"), so changing an exercise's type never
// changes what an old set meant.

// What a new exercise can track, as [value, name, examples]. "time" is a hold or time-only cardio
// (the form asks which), and "distance" is cardio with time and distance.
const TRACK_CHOICES = [
  ["weight", "Weight + reps", "Bench, squat"],
  ["reps", "Just reps", "Sit-ups, push-ups"],
  ["time", "Time", "Planks, jump rope"],
  ["distance", "Time + distance", "Runs, rides, rows"],
  ["assisted", "Assisted", "Help weight + reps"],
];

const measureOf = (x) => (!x || x.kind === "cardio" ? "" : x.measure || "weight");
const styleFor = (measure) => (measure === "hold" || measure === "assisted" ? measure : "");
const setStyle = (s) => s.style || "";

// The likely type from a name. src/measure.js has the same guess.
function guessMeasure(name) {
  const n = String(name || "").toLowerCase();
  const pullOrDip = /pull[- ]?ups?\b|pullups?|chin[- ]?ups?\b|\bdips?\b/.test(n);
  if (/assisted/.test(n) && !/band/.test(n) && pullOrDip) return "assisted";
  if (/cable|machine|barbell|dumbbell|kettlebell|weighted|smith|ez[- ]?bar/.test(n)) return "weight";
  if (/push[- ]?up.*plank|plank.*push[- ]?up/.test(n)) return "reps";
  if (/plank|side bridge|wall sit|dead hang|\bl[- ]sit\b|hollow (body )?hold|isometric hold/.test(n)) return "hold";
  if (pullOrDip || /sit[- ]?ups?\b|crunch|push[- ]?ups?\b|pushups?|burpee|leg raise|superman|mountain climber|jumping jack/.test(n)) return "reps";
  return "weight";
}

/* ---------- timing a hold, with Blaze ---------- */
// "Start timer" opens Blaze's screen: a stopwatch (counts up until Stop) or a timer (counts down
// from a goal). The first time it asks which; after that it opens on their choice, with a swap. Both give a short get-ready countdown first, and the time held lands in the box.
// It counts from timestamps, so a screen that dims or an app switch doesn't lose time. Not modal,
// like the rest screen, so a squad celebration still shows above it.

const HOLD_LEAD_SEC = 3;
const HOLD_MAX_SEC = 3600; // the server's limit too
const HOLD_MODE_KEY = "torchrep-hold-mode";
let holdRun = null; // { exerciseId, mode, goal, step: "pick" | "run" | "done", startAt, held, tick, wake, going }
let holdBeeper = null;

const holdSecondsSoFar = () => Math.max(0, Math.floor((Date.now() - holdRun.startAt) / 1000));

// Sound has to be unlocked by a tap.
function unlockHoldSound() {
  try {
    holdBeeper ||= new (window.AudioContext || window.webkitAudioContext)();
    holdBeeper.resume();
  } catch { /* no sound */ }
}

// Phones lying on the floor mid-plank aren't being looked at (and iPhones don't vibrate for web
// pages), so the end of a countdown beeps.
function holdBeep(times = 1) {
  const ctx = holdBeeper;
  if (!ctx) return;
  for (let i = 0; i < times; i++) {
    const tone = ctx.createOscillator(), vol = ctx.createGain(), at = ctx.currentTime + i * 0.25;
    tone.frequency.value = 880;
    vol.gain.setValueAtTime(0.25, at);
    vol.gain.exponentialRampToValueAtTime(0.001, at + 0.18);
    tone.connect(vol).connect(ctx.destination);
    tone.start(at);
    tone.stop(at + 0.2);
  }
}

// The goal to count down from: the guided workout's target, else their last hold, else 30 seconds.
function holdGoalFor(exerciseId) {
  const item = typeof session !== "undefined" && session ? sessItem(exerciseId) : null;
  const last = detail?.exercise.id === exerciseId ? detail.sets.findLast((s) => s.style === "hold") : null;
  const sec = item && (item.holdSec || item.repsLow) ? holdTarget(item) : last?.durationSec || 30;
  return Math.max(5, sec);
}

function holdDialog() {
  let dlg = $("#hold-dlg");
  if (dlg) return dlg;
  dlg = document.createElement("dialog");
  dlg.id = "hold-dlg";
  dlg.className = "rest-dlg hold-dlg";
  dlg.setAttribute("aria-label", "Time your hold");
  document.body.append(dlg);
  dlg.addEventListener("keydown", (e) => e.key === "Escape" && closeHoldDialog());
  dlg.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-hold]");
    if (btn && holdRun) holdActions[btn.dataset.hold](btn);
  });
  // A typed goal. Tap to retype (app.js) empties the box and ghosts the old time; left empty, the
  // old time stays.
  const goalBox = (e) => holdRun && e.target.matches(".hold-goal input") && e.target;
  dlg.addEventListener("focusin", (e) => {
    const box = goalBox(e);
    if (box) holdRun.before = holdRun.goal;
  });
  dlg.addEventListener("input", (e) => {
    const box = goalBox(e);
    if (!box) return;
    formatTimeInput(box);
    holdRun.goal = Math.min(HOLD_MAX_SEC, parseDuration(box.value, "sec") || holdRun.before);
  });
  dlg.addEventListener("focusout", (e) => {
    const box = goalBox(e);
    if (box) box.value = timeValue(holdRun.goal, "sec");
  });
  dlg.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !goalBox(e)) return;
    e.preventDefault();
    holdActions.start();
  });
  // Back, or another page. (Not the move to its own exercise: "Start set" opens this on the way there.)
  window.addEventListener("hashchange", () => location.hash !== `#/exercise/${holdRun?.exerciseId}` && closeHoldDialog());
  return dlg;
}

// From the exercise page's "Start timer", or (go) straight from a guided workout's "Start set",
// where the countdown begins at once and the page may still be loading behind.
function openHoldDialog({ exerciseId = detail.exercise.id, name = detail.exercise.name, go = false } = {}) {
  let mode = ""; // nothing chosen yet: ask
  try { mode = localStorage.getItem(HOLD_MODE_KEY) || ""; } catch { /* private mode */ }
  if (mode !== "timer" && mode !== "stopwatch") mode = "";
  closeHoldDialog();
  holdRun = { exerciseId, name, mode, go, goal: holdGoalFor(exerciseId), goalPending: detail?.exercise.id !== exerciseId, step: "pick", held: 0 };
  const dlg = holdDialog();
  drawHoldDialog();
  dlg.show();
  dlg.querySelector(".primary")?.focus({ preventScroll: true });
  if (go && mode) holdActions.start();
}

function drawHoldDialog() {
  const r = holdRun;
  const timer = r.mode === "timer";
  const option = (id, title, hint) => `<button type="button" class="hold-mode" data-hold="mode" data-mode="${id}"><b>${title}</b><small>${hint}</small></button>`;
  const head = (art, line) => `<div class="hold-head">${art}<p class="hold-say">${line}</p></div>`;
  const blaze = idleSprite("blaze", { small: true, cls: "rest-art" });
  let body;
  if (r.step === "pick" && !r.mode) { // the first time
    body = `${head(blaze, "How do you want to time it?")}
      <h2>${esc(r.name)}</h2>
      <div class="hold-modes" role="group" aria-label="Stopwatch or timer">${option("stopwatch", "Stopwatch", "Counts up until you stop")}${option("timer", "Timer", "Counts down from a goal")}</div>
      <p class="hold-type">We'll remember your choice. You can swap any time.</p>
      <button type="button" class="link" data-hold="close">Cancel</button>`;
  } else if (r.step === "pick") {
    body = `${head(blaze, timer ? "Timer: counts down from your goal." : "Stopwatch: counts up until you stop.")}
      <h2>${esc(r.name)}</h2>
      ${timer ? `<div class="hold-goal" role="group" aria-label="Goal time">
        <button type="button" data-hold="goal" data-by="-5" aria-label="5 seconds less">−5s</button><input type="text" data-ghost inputmode="numeric" pattern="[0-9:]*" autocomplete="off" enterkeyhint="go" data-mode="sec" aria-label="Goal time, mm:ss" value="${timeValue(r.goal, "sec")}"><button type="button" data-hold="goal" data-by="5" aria-label="5 seconds more">+5s</button></div>
        <p class="hold-type">Tap the time to type it: 45 is 45 seconds, 130 is 1:30.</p>` : ""}
      <button type="button" class="sess-btn primary big" data-hold="start">Start</button>
      <button type="button" class="sess-btn" data-hold="mode" data-mode="${timer ? "stopwatch" : "timer"}">Swap to ${timer ? "stopwatch" : "timer"}</button>
      <button type="button" class="link" data-hold="close">Cancel</button>`;
  } else if (r.step === "run") {
    body = `${head(blaze, "Get into position.")}
      <div class="rest-ring hold-ring" style="--p:1"><span><b>${HOLD_LEAD_SEC}</b><small>get ready</small></span></div>
      <button type="button" class="sess-btn primary big" data-hold="stop">Cancel</button>`;
  } else {
    const hit = timer && r.held >= r.goal;
    body = `${head(`<img class="rest-art" src="/squad/blaze-impressed.webp" alt="Blaze">`, hit ? "Time! You held the whole thing." : "Nice hold.")}
      <div class="rest-ring hold-ring up" style="--p:1"><span><b>${fmtCardioTime(r.held)}</b><small>held</small></span></div>
      <button type="button" class="sess-btn primary big" data-hold="save">Save set</button>
      <button type="button" class="sess-btn big" data-hold="again">Go again</button>
      <button type="button" class="link" data-hold="close">Close without saving</button>`;
  }
  holdDialog().innerHTML = `<div class="rest-card">${body}</div>`;
}

function paintHoldTimer() {
  const r = holdRun;
  if (r?.step !== "run") return;
  // Opened before the exercise had loaded: its last hold can set the goal while they get ready.
  if (r.goalPending && !r.going && detail?.exercise.id === r.exerciseId) {
    r.goalPending = false;
    r.goal = holdGoalFor(r.exerciseId);
  }
  const ring = $("#hold-dlg .hold-ring");
  const num = ring.querySelector("b"), label = ring.querySelector("small");
  const wait = Math.ceil((r.startAt - Date.now()) / 1000);
  if (wait > 0) return void (num.textContent = wait);
  const sec = holdSecondsSoFar();
  const limit = r.mode === "timer" ? r.goal : HOLD_MAX_SEC;
  if (!r.going) {
    r.going = true;
    try { navigator.vibrate?.(150); } catch { /* no vibration */ }
    holdBeep();
    $("#hold-dlg .hold-say").textContent = "Hold it!";
    $('#hold-dlg [data-hold="stop"]').textContent = "Stop";
  }
  if (sec >= limit) {
    try { navigator.vibrate?.([180, 90, 180]); } catch { /* no vibration */ }
    holdBeep(3);
    return finishHold(limit);
  }
  num.textContent = fmtCardioTime(r.mode === "timer" ? limit - sec : sec);
  label.textContent = r.mode === "timer" ? "to go" : "held";
  ring.style.setProperty("--p", r.mode === "timer" ? 1 - sec / limit : 1);
}

function stopHoldClock() {
  if (!holdRun) return;
  clearInterval(holdRun.tick);
  holdRun.wake?.release().catch(() => {});
  holdRun.wake = null;
}

// The time goes in the box straight away, so closing the screen keeps it.
function finishHold(sec) {
  stopHoldClock();
  holdRun.held = sec;
  holdRun.step = "done";
  const input = document.querySelector('#log-form input[name="hold"]');
  if (input) input.value = timeValue(sec, "sec");
  drawHoldDialog();
}

function closeHoldDialog() {
  stopHoldClock();
  holdRun = null;
  const dlg = $("#hold-dlg");
  if (dlg?.open) dlg.close();
}

const holdActions = {
  mode(btn) {
    holdRun.mode = btn.dataset.mode;
    try { localStorage.setItem(HOLD_MODE_KEY, holdRun.mode); } catch { /* private mode */ }
    if (holdRun.go) return holdActions.start(); // they'd already tapped "Start set"
    drawHoldDialog();
    $("#hold-dlg .primary")?.focus({ preventScroll: true });
  },
  goal(btn) {
    holdRun.goal = Math.min(HOLD_MAX_SEC, Math.max(5, holdRun.goal + Number(btn.dataset.by)));
    $("#hold-dlg .hold-goal input").value = timeValue(holdRun.goal, "sec");
  },
  start() {
    unlockHoldSound();
    const mine = holdRun;
    mine.go = false;
    Object.assign(mine, { step: "run", going: false, startAt: Date.now() + HOLD_LEAD_SEC * 1000 });
    mine.tick = setInterval(paintHoldTimer, 200);
    navigator.wakeLock?.request("screen").then((w) => (holdRun === mine && mine.step === "run" ? (mine.wake = w) : w.release())).catch(() => {});
    drawHoldDialog();
    paintHoldTimer();
  },
  stop() {
    const sec = holdRun.going ? holdSecondsSoFar() : 0;
    if (sec) return finishHold(sec);
    stopHoldClock(); // stopped during "get ready": back to the choice
    holdRun.step = "pick";
    drawHoldDialog();
  },
  again() {
    holdRun.step = "pick";
    drawHoldDialog();
  },
  save() {
    const input = document.querySelector('#log-form input[name="hold"]');
    if (!input || detail?.exercise.id !== holdRun.exerciseId) return; // still loading: tap again
    input.value = timeValue(holdRun.held, "sec");
    closeHoldDialog();
    $("#log-form").requestSubmit();
  },
  close: closeHoldDialog,
};
