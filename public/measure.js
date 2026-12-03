// How a strength exercise is logged (its "measure"):
//   weight    weight x reps
//   reps      reps, with weight only if some is added (sit-ups, push-ups, pull-ups)
//   hold      a time held, with weight only if some is added (planks, wall sits)
//   assisted  reps with the help weight; less help is better
// Each set also carries a style ("", "hold" or "assisted"), so changing an exercise's type never
// changes what an old set meant.

const MEASURE_CHOICES = [
  ["weight", "Weight + reps", "Bench, squat"],
  ["reps", "Reps", "Sit-ups, push-ups"],
  ["hold", "Hold", "Planks, wall sits"],
  ["assisted", "Assisted", "Help weight"],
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

/* ---------- the hold timer ---------- */
// Start, get into position during a short countdown, hold, Stop: the time lands in the box, ready
// to save. It counts from timestamps, so a screen that dims or an app switch doesn't lose time.

const HOLD_LEAD_SEC = 3;
let holdTimer = null; // { exerciseId, startAt, tick, wake }

const holdSecondsSoFar = () => (holdTimer ? Math.max(0, Math.floor((Date.now() - holdTimer.startAt) / 1000)) : 0);

function paintHoldTimer() {
  const btn = document.querySelector("[data-hold-timer]");
  const input = document.querySelector('#log-form input[name="hold"]');
  // Left the exercise (or it stopped being a hold): the timer goes with it.
  if (!btn || !input || detail?.exercise.id !== holdTimer?.exerciseId) return void endHoldTimer();
  if (!holdTimer) return;
  const wait = Math.ceil((holdTimer.startAt - Date.now()) / 1000);
  btn.classList.add("on");
  if (wait > 0) {
    btn.textContent = `Get ready… ${wait}`;
    return;
  }
  if (!holdTimer.going) {
    holdTimer.going = true;
    try { navigator.vibrate?.(150); } catch { /* no vibration */ }
  }
  const sec = holdSecondsSoFar();
  btn.textContent = `Stop · ${fmtCardioTime(sec)}`;
  input.value = sec ? timeValue(sec, "sec") : "";
}

function startHoldTimer() {
  endHoldTimer();
  holdTimer = { exerciseId: detail.exercise.id, startAt: Date.now() + HOLD_LEAD_SEC * 1000, going: false, wake: null };
  holdTimer.tick = setInterval(paintHoldTimer, 200);
  const mine = holdTimer;
  navigator.wakeLock?.request("screen").then((w) => (holdTimer === mine ? (mine.wake = w) : w.release())).catch(() => {});
  paintHoldTimer();
}

// Stops the clock, leaving the time in the box.
function endHoldTimer() {
  if (!holdTimer) return;
  clearInterval(holdTimer.tick);
  holdTimer.wake?.release().catch(() => {});
  holdTimer = null;
  const btn = document.querySelector("[data-hold-timer]");
  if (btn) {
    btn.classList.remove("on");
    btn.textContent = "Start timer";
  }
}

function toggleHoldTimer() {
  if (!holdTimer) return startHoldTimer();
  const sec = holdSecondsSoFar();
  const input = document.querySelector('#log-form input[name="hold"]');
  endHoldTimer();
  if (input) input.value = sec ? timeValue(sec, "sec") : "";
}
