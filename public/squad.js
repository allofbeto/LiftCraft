// The Torch Squad, phase 1: characters who react to real moments in the app.
//
// Two sizes of appearance:
// - big: the celebration card that rises from the bottom (a new PR, a streak milestone),
// - small: a chip with the character's face and one line, for a few seconds.
// Plus ambient cards that sit inside a page (Sizzle on Meals, Ember on the stats).
//
// Settings (on the account): reactions "full" | "big" | "off", Sizzle's opt-in meal nudge,
// and Blaze's training days per week. Small moments have a cooldown so they stay special.
// Art is public/squad/character-emotion.webp, built by scripts/build-squad-art.py.

const SQUAD_NAMES = { torch: "Torch", spark: "Spark", sizzle: "Sizzle", ember: "Ember", blaze: "Blaze" };

// Each moment: who, which expression, and three lines that rotate so they don't repeat.
const MOMENTS = {
  "torch/pr": ["torch", "excited", ["BROOO! THAT'S A NEW RECORD!", "Absolute beast!", "We're basically demigods now."]],
  "torch/typo": ["torch", "confused", ["Wait, bro. Did you mean {fix}?", "That's a lot of plates. You sure?", "Double-check that for me, champ."]],
  "sizzle/first-meal": ["sizzle", "delighted", ["Look at you fueling up!", "Now we're cooking!", "Fuel for greatness!"]],
  "sizzle/protein": ["sizzle", "proud", ["Protein goal? Served.", "Chef's kiss!", "Those muscles are eating well today."]],
  "sizzle/no-log": ["sizzle", "worried", ["But did you eat?", "Anything delicious today?", "Need a little fuel?"]],
  "ember/puzzle": ["ember", "triumphant", ["Intellectually impressive.", "Your brain gains are showing.", "Beautifully calculated."]],
  "ember/stat": ["ember", "curious", ["Allow me to elaborate.", "Interesting. Look at this.", "There's more to these numbers."]],
  "blaze/streak": ["blaze", "confident", ["Consistency looks good on you.", "Exactly as planned.", "Now that's discipline."]],
  "blaze/weekly-goal": ["blaze", "impressed", ["Okay. I'm impressed.", "You actually pulled it off.", "That's what I'm talking about."]],
  "blaze/return": ["blaze", "embarrassed", ["I definitely wasn't waiting for you.", "Missed you. Don't make it weird.", "Welcome back. Ready when you are."]],
};

const SMALL_COOLDOWN_MS = 3 * 60 * 1000;
const SMALL_SHOWN_MS = 4500;
const BIG_AUTO_CLOSE_MS = 5000;
const STREAK_MILESTONES = [7, 14, 30, 50, 100, 150, 200, 250, 300, 365];

const squadArt = (moment) => `/squad/${MOMENTS[moment][0]}-${MOMENTS[moment][1]}.webp`;
const squadName = (moment) => SQUAD_NAMES[MOMENTS[moment][0]];
const squadSettings = () => ({ reactions: "full", mealNudge: false, trainingDays: 3, ...(user?.squad || {}) });

const lastLine = {};
function squadLine(moment, vars = {}) {
  const lines = MOMENTS[moment][2];
  let i;
  do i = Math.floor(Math.random() * lines.length);
  while (lines.length > 1 && i === lastLine[moment]);
  lastLine[moment] = i;
  return lines[i].replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
}

// Loads art ahead of time, so a moment never shows an empty space.
const squadImages = new Map();
function preloadSquad(...moments) {
  for (const m of moments) {
    const src = squadArt(m);
    if (squadImages.has(src)) continue;
    const img = new Image();
    img.decoding = "async";
    img.src = src;
    squadImages.set(src, img);
  }
}
const squadReady = (moment) => {
  preloadSquad(moment);
  const img = squadImages.get(squadArt(moment));
  const loaded = img.complete ? Promise.resolve() : img.decode().catch(() => {});
  return Promise.race([loaded, new Promise((r) => setTimeout(r, 600))]); // don't wait forever
};

/* ---------- queue: one appearance at a time ---------- */

const squadQueue = [];
let squadBusy = false;
let lastSmallAt = 0;

function squadNext() {
  if (squadBusy || !squadQueue.length) return;
  squadBusy = true;
  const item = squadQueue.shift();
  const done = () => {
    squadBusy = false;
    squadNext();
  };
  squadReady(item.moment).then(() => (item.kind === "big" ? showBig(item, done) : showSmall(item, done)));
}

// A big moment: shows with "full" or "big" reactions, never with "off".
// Returns false when it didn't show, so the caller can fall back to something quieter.
function squadBig({ moment, title, value = "", detail = "", vars = {} }) {
  if (squadSettings().reactions === "off") return false;
  squadQueue.push({ kind: "big", moment, title, value, detail, line: squadLine(moment, vars) });
  squadNext();
  return true;
}

// A small moment. `essential` ones (a question that needs an answer) show whatever the
// settings and cooldown say; the rest only with "full" reactions, at most every few minutes.
function squadSmall({ moment, vars = {}, actions = [], essential = false, onClose = null }) {
  if (!essential) {
    if (squadSettings().reactions !== "full") return false;
    if (Date.now() - lastSmallAt < SMALL_COOLDOWN_MS) return false;
    lastSmallAt = Date.now();
  }
  squadQueue.push({ kind: "small", moment, line: squadLine(moment, vars), actions, essential, onClose });
  squadNext();
  return true;
}

/* ---------- the big card ---------- */

let bigTimer = null;
function showBig({ moment, title, value, detail, line }, done) {
  const dlg = document.querySelector("#cheer");
  const art = dlg.querySelector(".cheer-art");
  art.src = squadArt(moment);
  art.alt = squadName(moment);
  dlg.querySelector("#cheer-title").textContent = title;
  dlg.querySelector(".cheer-weight").textContent = value;
  dlg.querySelector(".cheer-weight").hidden = !value;
  dlg.querySelector(".cheer-sub").textContent = detail;
  dlg.querySelector(".cheer-sub").hidden = !detail;
  dlg.querySelector(".cheer-line").textContent = `“${line}” — ${squadName(moment)}`;
  // Restart the entrance so a second moment bounces in too.
  for (const el of [art, dlg.querySelector(".cheer-stage")]) {
    el.classList.remove("in");
    void el.offsetWidth;
    el.classList.add("in");
  }
  dlg.onclose = () => {
    clearTimeout(bigTimer);
    done();
  };
  dlg.showModal();
  dlg.querySelector(".cheer-btn").focus();
  navigator.vibrate?.([30, 50, 30]);
  if (motionOK()) {
    requestAnimationFrame(() => {
      const r = art.getBoundingClientRect();
      flameBurst(r.left + r.width / 2, r.top + r.height * 0.45);
    });
  }
  clearTimeout(bigTimer);
  bigTimer = setTimeout(closeBig, BIG_AUTO_CLOSE_MS);
}

function closeBig() {
  const dlg = document.querySelector("#cheer");
  if (dlg?.open) dlg.close();
}

(function wireBig() {
  const dlg = document.querySelector("#cheer");
  if (!dlg) return;
  dlg.querySelector(".cheer-btn").onclick = closeBig;
  dlg.addEventListener("click", closeBig); // a tap anywhere, including the backdrop
})();

/* ---------- the small chip ---------- */

let smallTimer = null;
function showSmall({ moment, line, actions, essential, onClose }, done) {
  const chip = document.querySelector("#squad-chip");
  chip.querySelector("img").src = squadArt(moment);
  chip.querySelector("strong").textContent = squadName(moment);
  chip.querySelector("p").textContent = line;
  const row = chip.querySelector(".squad-chip-actions");
  row.innerHTML = "";
  row.hidden = !actions.length;
  const finish = () => {
    clearTimeout(smallTimer);
    chip.classList.remove("open");
    if (chip.matches?.(":popover-open")) chip.hidePopover();
    chip.onclick = null;
    onClose?.();
    done();
  };
  for (const a of actions) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = a.label;
    b.className = a.primary ? "primary" : "ghost";
    b.onclick = (e) => {
      e.stopPropagation();
      finish();
      a.run();
    };
    row.append(b);
  }
  // A question waits for an answer; anything else goes away on a tap, or by itself.
  chip.onclick = actions.length ? null : finish;
  if (chip.showPopover) chip.showPopover(); // above open dialogs, like Brain Break
  chip.classList.add("open");
  clearTimeout(smallTimer);
  if (!actions.length) smallTimer = setTimeout(finish, SMALL_SHOWN_MS);
  else if (essential) smallTimer = setTimeout(finish, 20000); // unanswered: leave it as it was
}

/* ---------- triggers ---------- */

// Weights in pounds, for comparing across units.
const toLb = (w, u) => (u === "kg" ? Number(w) * LB_PER_KG : Number(w));

// The heaviest weighted set ever logged on an exercise, as { weight, unit, lb }, or null.
function heaviestLogged(detail) {
  let best = null;
  for (const s of detail.sets || []) {
    if (s.weight === null) continue;
    const lb = toLb(s.weight, s.unit);
    if (!best || lb > best.lb) best = { weight: s.weight, unit: s.unit, lb };
  }
  return best;
}

// True when `weight unit` beats the previous best. The first weighted set ever doesn't count.
function isWeightPR(previous, weight, unit) {
  const w = Number(weight);
  if (!previous || !Number.isFinite(w) || w <= 0) return false;
  return toLb(w, unit) > previous.lb + 0.01;
}

// A weight far above anything logged before is probably a typo, like 1350 for 135.
// Returns the likely intended weight, or null when it looks fine.
function likelyTypo(previous, weight, unit) {
  const w = Number(weight);
  if (!previous || !Number.isFinite(w) || toLb(w, unit) < Math.max(previous.lb * 2.5, 50)) return null;
  const fix = Math.round((w / 10) * 2) / 2; // one zero too many, to the nearest half
  return fix > 0 && Math.abs(toLb(fix, unit) - previous.lb) <= previous.lb * 0.6 ? fix : null;
}

const fmtW = (w, u) => `${Number(Number(w).toFixed(2))} ${u}`;

function celebrateWeightPR({ weight, unit, previous, exerciseName }) {
  const gain = previous.unit === unit ? Number(weight) - previous.weight : null;
  return squadBig({
    moment: "torch/pr",
    title: "New personal best!",
    value: fmtW(weight, unit),
    detail: `${exerciseName} · ${gain !== null ? `up ${fmtW(gain, unit)} from ${fmtW(previous.weight, previous.unit)}` : `up from ${fmtW(previous.weight, previous.unit)}`}`,
  });
}

// Consecutive trained days ending today (or yesterday, if today isn't trained yet).
function streakFrom(days) {
  const set = new Set(days);
  let n = 0;
  const d = new Date();
  if (!set.has(localKey(d))) d.setDate(d.getDate() - 1);
  while (set.has(localKey(d))) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

// Blaze, after the first set of a new day: streak milestones and the weekly training goal.
async function blazeAfterFirstSetToday() {
  let days;
  try {
    ({ days } = await api("progress"));
  } catch {
    return;
  }
  const streak = streakFrom(days);
  if (STREAK_MILESTONES.includes(streak)) {
    squadBig({ moment: "blaze/streak", title: `${streak}-day streak!`, value: `${streak} \u{1F525}`, detail: "Every day in a row, logged." });
  }
  const weekStart = localKey(startOfWeek(new Date())); // Sunday, like the calendar
  const thisWeek = days.filter((d) => d >= weekStart).length;
  if (thisWeek === squadSettings().trainingDays) squadSmall({ moment: "blaze/weekly-goal" });
}

// Blaze, when the app opens after a week or more without training.
function blazeWelcomeBack() {
  const last = exercises.map((x) => x.lastDay).filter(Boolean).sort().at(-1);
  if (!last) return;
  const away = Math.round((keyToDate(localKey(new Date())) - keyToDate(last)) / 864e5);
  if (away >= 7) squadSmall({ moment: "blaze/return" });
}

// Sizzle, after a food is added to today: the first meal of the day, and reaching the protein target.
function sizzleAfterFood(itemsBefore, saved) {
  if (saved.day !== localKey(new Date())) return;
  if (!itemsBefore.length) return squadSmall({ moment: "sizzle/first-meal" });
  const goal = userGoals?.protein;
  if (!goal) return;
  const before = itemsBefore.reduce((t, it) => t + (Number(it.protein) || 0), 0);
  if (before < goal && before + (Number(saved.protein) || 0) >= goal) squadSmall({ moment: "sizzle/protein" });
}

// Sizzle on the Meals page: a gentle "did you eat?" in the afternoon when nothing's logged today (opt-in).
function sizzleNudgeHtml(day, items) {
  const s = squadSettings();
  if (!s.mealNudge || s.reactions === "off" || day !== localKey(new Date()) || items.length || new Date().getHours() < 15) return "";
  return `
    <div class="squad-ambient sizzle">
      <img src="${squadArt("sizzle/no-log")}" width="64" height="64" alt="Sizzle">
      <div><strong>Sizzle</strong><p>${esc(squadLine("sizzle/no-log"))}</p></div>
    </div>`;
}

// Ember on an exercise's stats: what the numbers mean, until it's dismissed.
const EMBER_STAT_KEY = "torchrep.squad.ember-stats-seen";
function emberStatHtml() {
  if (squadSettings().reactions === "off") return "";
  try {
    if (localStorage.getItem(EMBER_STAT_KEY)) return "";
  } catch {}
  return `
    <div class="squad-ambient ember">
      <img src="${squadArt("ember/stat")}" width="64" height="64" alt="Ember">
      <div>
        <strong>Ember</strong>
        <p>${esc(squadLine("ember/stat"))} <b>Best est. 1RM</b> is the most you could likely lift once, worked out from any set.
          <b>Heaviest set</b> is the most weight you've actually logged.</p>
        <button type="button" class="link" data-act="ember-stats-seen">Got it</button>
      </div>
    </div>`;
}
function emberStatsSeen(btn) {
  try {
    localStorage.setItem(EMBER_STAT_KEY, "1");
  } catch {}
  btn.closest(".squad-ambient")?.remove();
}
