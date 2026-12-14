// The Torch Squad, phase 1: characters who react to real moments in the app.
//
// Every appearance is a thin banner above the tab bar: the character's face, their name and one
// line. Highlights (a new PR, a streak milestone) add a bold headline and a burst of flames.
//
// Settings (on the account): reactions "full" | "big" (highlights only) | "off", Sizzle's opt-in
// meal nudge, and Blaze's training days per week. Everyday banners have a cooldown so they stay
// special; highlights and questions don't.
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
  "ember/stat": ["ember", "curious", [
    "Allow me to elaborate: Best est. 1RM is what you could likely lift once, worked out from any set.",
    "Interesting. Est. 1RM turns any set into the weight you could likely lift once.",
    "There's more to these numbers. Est. 1RM is your likely one-rep max, from any set.",
  ]],
  "blaze/streak": ["blaze", "confident", ["Consistency looks good on you.", "Exactly as planned.", "Now that's discipline."]],
  "blaze/weekly-goal": ["blaze", "impressed", ["Okay. I'm impressed.", "You actually pulled it off.", "That's what I'm talking about."]],
  "spark/pace": ["spark", "excited", ["Did you see that?! I could barely keep up!", "Faster than me? REMATCH!", "Speed demon unlocked!"]],
  "spark/farthest": ["spark", "excited", ["We went SO far! Again! Again!", "New distance record, let's gooo!", "Farther than ever. Race you to the next one!"]],
  "spark/longest": ["spark", "exhausted", ["That was SO long... I need a nap.", "My legs are noodles. Worth it.", "Longest one yet! Drink some water, okay?"]],
  "spark/session": ["spark", "competitive", ["Race you tomorrow!", "Nice! Same time tomorrow?", "Bet I can go longer next time!"]],
  "blaze/level": ["blaze", "impressed", ["You're a {title} now. Keep climbing.", "Level up! I knew you had it.", "Another level. Don't let it go to your head."]],
  // Every quest done: the flame with the most quests that day takes the bow (see leadFlame in game.js).
  "torch/quests": ["torch", "excited", ["ALL QUESTS DONE! Legendary!", "Quest board cleared, bro!", "That's a perfect day!"]],
  "sizzle/quests": ["sizzle", "delighted", ["Every quest done. Chef's kiss!", "The whole board, cleared. Delicious!", "Perfect day, and it's all cooked up."]],
  "ember/quests": ["ember", "triumphant", ["All quests complete. Elegantly done.", "A flawless day, by my calculations.", "Quest board cleared. Statistically impressive."]],
  "spark/quests": ["spark", "excited", ["ALL DONE! Can we do it again tomorrow?!", "Quest board cleared! I'm so hyped!", "A perfect day! Race you to tomorrow!"]],
  "sizzle/water": ["sizzle", "delighted", ["Hydration goal: crushed!", "Look at you, all juicy and hydrated!", "Water goal done. Chef's kiss!"]],
  "blaze/plan": ["blaze", "confident", ["Your plan is locked in. Let's work.", "New plan. Same fire.", "I made this one just for you."]],
  "blaze/return": ["blaze", "embarrassed", ["I definitely wasn't waiting for you.", "Missed you. Don't make it weird.", "Welcome back. Ready when you are."]],
  "torch/trophy": ["torch", "excited", ["New medal for the trophy case!", "Look at that shine. Earned it!", "Trophy unlocked, bro!"]],
  "spark/friend": ["spark", "excited", ["New squad member! Let's GO!", "The squad just got bigger!", "Friends make it faster. Welcome!"]],
  // The first entry ever on an exercise: Blaze, Torch and Spark take turns.
  "blaze/first": ["blaze", "confident", ["First one's on the board. Now we build.", "Every streak starts with one. This is yours.", "Logged. Now you've got something to beat.", "Day one of {name}. I'll remember it."]],
  "torch/first": ["torch", "excited", ["First rep on the books, bro!", "{name}, unlocked! Let's get strong!", "That's set one. Hundreds more to go!", "New exercise? New gains!"]],
  "spark/first": ["spark", "excited", ["First one! Ooh, let's do it again!", "{name}? Love it! Race you to the next!", "Off the starting line! Let's GO!", "Your first entry! I'm so hyped!"]],
};

const SMALL_COOLDOWN_MS = 3 * 60 * 1000;
const SMALL_SHOWN_MS = 4500;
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

let squadWaiting = false;
function squadNext() {
  if (squadBusy || squadWaiting || !squadQueue.length) return;
  // Torch's win pop sits in the same spot at the top: the banner waits its turn rather than covering him.
  if (document.querySelector(".win-pop:not(.out)")) {
    squadWaiting = true;
    setTimeout(() => { squadWaiting = false; squadNext(); }, 350);
    return;
  }
  squadBusy = true;
  const item = squadQueue.shift();
  const done = () => {
    squadBusy = false;
    squadNext();
  };
  squadReady(item.moment).then(() => showSmall(item, done));
}

// A highlight (a new PR, a streak milestone): shows with "full" or "big" reactions, never with
// "off", and skips the cooldown. Returns false when it didn't show, so the caller can fall back.
// The headline stays short ("New PR! 145 lb (+10)") so the banner stays thin.
function squadBig({ moment, title, value = "", icon = "", vars = {} }) {
  if (squadSettings().reactions === "off") return false;
  const headline = [title, value].filter(Boolean).join(" ");
  squadQueue.push({ kind: "small", moment, headline, headlineIcon: icon, line: squadLine(moment, vars), actions: [], highlight: true });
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

/* ---------- the banner ---------- */

let smallTimer = null;
let squadChipEl = null; // held here, so it survives a dialog redrawing around it

// A modal dialog makes everything outside it inert, so a banner left there couldn't be swiped
// away. Keep it inside the topmost open one (as toast() does), and above it.
function hostChip(chip) {
  const host = [...document.querySelectorAll("dialog[open]")].filter((d) => d.matches(":modal")).at(-1) || document.body;
  if (chip.parentElement !== host) host.append(chip); // moving it closes the popover
  if (chip.showPopover && !chip.matches(":popover-open")) chip.showPopover();
}

// Torch's own popup (a question about the exercise) shares the top of the screen with the squad's banners. While a banner is up it
// steps aside instead of being covered, and comes back when the banners are done.
function yieldTorchPeek(on) {
  document.querySelector("#torch-peek")?.classList.toggle("yield", on);
}

function showSmall({ moment, line, headline = "", headlineIcon = "", highlight = false, calm = false, actions, essential, onClose }, done) {
  const chip = (squadChipEl ||= document.querySelector("#squad-chip"));
  yieldTorchPeek(true);
  // Follows dialogs that open or close while the banner is up.
  const dialogs = new MutationObserver(() => hostChip(chip));
  const img = chip.querySelector("img");
  img.src = squadArt(moment);
  chip.querySelector("strong").textContent = squadName(moment);
  const head = chip.querySelector(".squad-chip-headline");
  head.textContent = headline;
  if (headlineIcon) head.insertAdjacentHTML("beforeend", ` ${ico(headlineIcon)}`);
  head.hidden = !headline && !headlineIcon;
  chip.querySelector("p").textContent = highlight ? `\u201c${line}\u201d` : line;
  chip.classList.toggle("highlight", highlight);
  chip.classList.toggle("calm", calm); // a friendly note, without the flame and fireworks
  chip.dataset.who = MOMENTS[moment][0];
  const row = chip.querySelector(".squad-chip-actions");
  row.innerHTML = "";
  row.hidden = !actions.length;
  let gone = false;
  const finish = () => {
    if (gone) return;
    gone = true;
    clearTimeout(smallTimer);
    chip.onclick = null;
    chip.onpointerdown = null;
    dialogs.disconnect();
    // Slides up and away like a phone notification, then hides.
    const away = () => {
      chip.classList.remove("open", "leaving");
      chip.style.removeProperty("--drag");
      if (chip.matches?.(":popover-open")) chip.hidePopover();
      onClose?.();
      if (!squadQueue.length) yieldTorchPeek(false); // the next banner, if any, keeps Torch waiting
      done();
    };
    if (!motionOK()) return away();
    chip.classList.add("leaving");
    setTimeout(away, 340);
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
  // Every banner can be swiped up and away. A tap dismisses one too, unless it asks a question.
  chip.onclick = actions.length ? null : finish;
  chip.onpointerdown = (e) => swipeAway(chip, e, finish);
  // Every squad banner drops in at the top, like a phone notification, so nothing underneath
  // (the rest countdown, a workout summary, the tab bar) gets covered.
  chip.classList.add("top");
  hostChip(chip); // above open dialogs, like Brain Break
  dialogs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
  chip.classList.remove("open");
  void chip.offsetWidth; // replay the entrance for back-to-back banners
  chip.classList.add("open");
  if (highlight) {
    navigator.vibrate?.([30, 50, 30]);
    if (motionOK()) {
      requestAnimationFrame(() => {
        const r = img.getBoundingClientRect();
        flameBurst(r.left + r.width / 2, r.top + r.height / 2);
      });
    }
  }
  clearTimeout(smallTimer);
  if (!actions.length) smallTimer = setTimeout(finish, highlight ? SMALL_SHOWN_MS + 1500 : SMALL_SHOWN_MS);
  else if (essential) smallTimer = setTimeout(finish, 20000); // unanswered: leave it as it was
}

// Drag a banner up and let go to send it away, like a phone notification; a short drag snaps back.
function swipeAway(el, e, finish) {
  const y0 = e.clientY;
  let dy = 0;
  const move = (ev) => {
    dy = Math.min(0, ev.clientY - y0);
    el.style.setProperty("--drag", `${dy}px`);
  };
  const up = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    removeEventListener("pointercancel", up);
    if (dy < -6) {
      // A drag isn't a tap: swallow the click that follows, on the banner or one of its buttons.
      const swallow = (ev) => ev.stopPropagation();
      el.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => el.removeEventListener("click", swallow, { capture: true }));
    }
    if (dy < -30) finish();
    else el.style.removeProperty("--drag");
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
}

/* ---------- triggers ---------- */

// Weights in pounds, for comparing across units.
const toLb = (w, u) => (u === "kg" ? Number(w) * LB_PER_KG : Number(w));

// The heaviest weighted set ever logged on an exercise, as { weight, unit, lb }, or null.
function heaviestLogged(detail) {
  let best = null;
  for (const s of detail.sets || []) {
    if (s.weight === null || s.style) continue; // not help weight, or weight carried through a hold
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

function celebrateWeightPR({ weight, unit, previous }) {
  const gain = previous.unit === unit ? Number(weight) - previous.weight : null;
  return squadBig({
    moment: "torch/pr",
    title: "New PR!",
    value: `${fmtW(weight, unit)}${gain !== null ? ` (+${Number(gain.toFixed(2))})` : ""}`,
  });
}

/* ---------- wins below a PR: more reps, a better est. 1RM, beating last time ---------- */

const winReps = (s) => s.reps ?? (s.repsLeft != null ? Math.min(s.repsLeft, s.repsRight ?? s.repsLeft) : null);
const e1rm = (lb, reps) => lb * (1 + reps / 30); // Epley

// What this set beat, before it's saved: { kind, big, short, text } or null. Compares against
// every earlier set (rep PRs, est. 1RM) and the same set number on the last day trained.
function setWin(sets, { day, weight, unit, reps }) {
  const w = Number(weight);
  if (!(w > 0) || !(reps > 0)) return null;
  const lb = toLb(w, unit);
  const prior = sets.filter((s) => s.weight != null && !s.style && winReps(s) != null && s.durationSec == null);
  if (!prior.length) return null;
  const nice = (x) => fmtW(x, unit);
  // A rep PR: more reps than ever at this weight or heavier.
  const atOrAbove = prior.filter((s) => toLb(s.weight, s.unit) >= lb - 0.01);
  const bestReps = atOrAbove.length ? Math.max(...atOrAbove.map(winReps)) : null;
  if (bestReps !== null && reps > bestReps) {
    return { kind: "rep-pr", big: true, short: `+${reps - bestReps} rep PR`, text: `Rep PR! ${reps} reps at ${nice(w)}`, sub: `Your best there was ${bestReps}` };
  }
  // A better estimated one-rep max than ever.
  const best1 = Math.max(...prior.map((s) => e1rm(toLb(s.weight, s.unit), winReps(s))));
  const now1 = e1rm(lb, reps);
  if (now1 > best1 + 0.5) {
    const shown = unit === "kg" ? now1 / LB_PER_KG : now1;
    return { kind: "e1rm", big: true, short: "Best 1RM", text: `New best est. 1RM: ${Math.round(shown)} ${unit}`, sub: `${reps} × ${nice(w)}` };
  }
  // Against the same set last time.
  const lastDay = prior.filter((s) => s.day < day).reduce((m, s) => (s.day > m ? s.day : m), "");
  const n = sets.filter((s) => s.day === day && s.durationSec == null).length; // this is set n + 1 today
  const then = lastDay ? prior.filter((s) => s.day === lastDay)[n] : null;
  const thenLb = then ? toLb(then.weight, then.unit) : 0;
  const thenReps = then ? winReps(then) : 0;
  if (!then) {
    // Nothing to compare with from last time: holding the same weight and reps as the set
    // before it today is worth a nod too.
    const prev = prior.filter((s) => s.day === day).reduce((m, s) => (!m || s.id > m.id ? s : m), null);
    if (prev && Math.abs(lb - toLb(prev.weight, prev.unit)) < 0.01 && reps === winReps(prev)) {
      return { kind: "match", short: "Steady", text: `${reps} × ${nice(w)} again on set ${n + 1}`, sub: "" };
    }
    return null;
  }
  if (lb > thenLb + 0.01) {
    const plus = then.unit === unit ? `+${Number((w - then.weight).toFixed(2))} ${unit}` : "Heavier";
    return { kind: "heavier", short: plus, text: `${plus} on set ${n + 1} vs last time`, sub: `Last time: ${thenReps} × ${fmtW(then.weight, then.unit)}` };
  }
  if (Math.abs(lb - thenLb) < 0.01 && reps > thenReps) {
    return { kind: "more", short: `+${reps - thenReps} rep${reps - thenReps === 1 ? "" : "s"}`, text: `+${reps - thenReps} rep${reps - thenReps === 1 ? "" : "s"} on set ${n + 1} vs last time`, sub: `Last time: ${thenReps} × ${nice(w)}` };
  }
  if (Math.abs(lb - thenLb) < 0.01 && reps === thenReps) {
    return { kind: "match", short: "Matched", text: `Matched last time on set ${n + 1}`, sub: "" };
  }
  return null;
}

const setWins = new Map(); // set id -> win, for the badge on the set list this visit
const lastWins = new Map(); // exercise id -> { win, at }, for the rest screen

const WIN_ICON = { pr: ico("trophy"), "rep-pr": ico("fire"), e1rm: ico("muscle"), heavier: ico("arrow-up"), more: ico("chart"), match: ico("handshake") };
// Beating your reps is Torch's department: he brings the news, in his own words.
const TORCH_WINS = {
  "rep-pr": ["Bro, that's a new best!", "More reps than ever. I'm flexing for you!", "New rep record. Let's gooo!"],
  e1rm: ["Strongest you've ever been, on paper!", "That 1RM just went up. Respect.", "Your strength's climbing. I see it!"],
  heavier: ["More weight than last time. Love it!", "Heavier! That's how we grow.", "You added weight. Torch approves."],
  more: ["Extra reps! Every one counts.", "Beat last time. That's progress!", "More reps, more gains. Keep it up!"],
  match: ["Matched it. That's consistency!", "Strong as last time. Solid work!", "Locked in. Every steady set adds up.", "Holding the line. I'm proud of you!"],
};
const TORCH_FACE = { "rep-pr": "torch-excited", e1rm: "torch-excited", heavier: "torch-excited", more: "torch-excited", match: "torch-excited" };

function showSetWin(win, set, exerciseId) {
  setWins.set(set.id, win);
  lastWins.set(exerciseId, { win, at: Date.now() });
  // A banner from the squad may be on screen (Blaze's streak, a PR): wait for it to clear instead of landing on top of it.
  let tries = 0;
  const when = () => {
    if ((squadBusy || squadQueue.length) && tries++ < 30) return void setTimeout(when, 300);
    presentWin(win);
  };
  when();
}

function presentWin(win) {
  document.querySelector(".win-pop")?.remove();
  const lines = TORCH_WINS[win.kind];
  const el = document.createElement("div");
  el.className = `win-pop torch-win ${win.kind}${win.big ? " big" : ""}`;
  el.setAttribute("role", "status");
  el.innerHTML = `<img class="wp-torch" src="/squad/${TORCH_FACE[win.kind]}.webp" width="64" height="64" alt="">
    <span class="wp-text"><em>Torch ${WIN_ICON[win.kind]}</em><b>${esc(win.text)}</b><small>${esc(lines[Math.floor(Math.random() * lines.length)])}${win.sub ? ` · ${esc(win.sub)}` : ""}</small></span>`;
  document.body.append(el);
  if (win.big) burstFrom(el.querySelector(".wp-torch"));
  try { navigator.vibrate?.(win.big ? [30, 50, 30] : 25); } catch { /* no vibration */ }
  let gone = false;
  const leave = () => {
    if (gone) return;
    gone = true;
    el.classList.add("out");
    setTimeout(() => el.remove(), motionOK() ? 360 : 0);
  };
  el.addEventListener("click", leave);
  el.addEventListener("pointerdown", (e) => swipeAway(el, e, leave));
  setTimeout(leave, win.big ? 3600 : 2800);
}

// The win on the rest screen, for a few minutes after the set.
function lastWinHtml(exerciseId) {
  const w = lastWins.get(exerciseId);
  if (!w || Date.now() - w.at > 6 * 60000) return "";
  return `<p class="rest-win ${w.win.kind}"><img src="/squad/torch-excited.webp" width="22" height="22" alt="Torch:"> ${esc(w.win.text)}</p>`;
}

// The first entry on an exercise gets a cheer, from Blaze, Torch and Spark in turn.
const FIRST_CHEERS = ["torch", "spark", "blaze"];
function celebrateFirstEntry(name, cardio) {
  let n = 0;
  try { n = Number(localStorage.getItem("torchrep-first-cheer")) || 0; localStorage.setItem("torchrep-first-cheer", String(n + 1)); } catch { /* storage blocked: start over */ }
  const who = FIRST_CHEERS[n % FIRST_CHEERS.length];
  const short = name.length > 22 ? `${name.slice(0, 21)}…` : name;
  // A friendly note, not a fanfare: PRs get the flashy banner, a first entry a calm one.
  if (squadSettings().reactions === "off") return false;
  squadQueue.push({ kind: "small", moment: `${who}/first`, headline: `${cardio ? "First entry" : "First set"}: ${short}`, line: squadLine(`${who}/first`, { name: short }), actions: [], calm: true });
  squadNext();
  return true;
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
  const streak = (await loadGame())?.streak ?? streakFrom(days); // counts planned rest days and quests too
  if (STREAK_MILESTONES.includes(streak)) {
    squadBig({ moment: "blaze/streak", title: `${streak}-day streak!`, icon: "fire" });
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

// Spark, after a cardio entry: a highlight for a new best pace, the farthest distance or the
// longest session (in that order; one per entry), otherwise a quick cheer. The first entry ever
// has nothing to beat. Distances compare in meters, so miles, meters and km mix fine.
const METERS = { mi: 1609.344, km: 1000, m: 1 };
function sparkAfterCardio(before, s) {
  const meters = (x) => (x.distance ? x.distance * METERS[x.distanceUnit] : null);
  const withDist = before.filter((x) => meters(x));
  const m = meters(s);
  if (before.length && m && withDist.length) {
    const bestPace = Math.min(...withDist.map((x) => x.durationSec / meters(x)));
    if (s.durationSec / m < bestPace - 1e-9) return squadBig({ moment: "spark/pace", title: "New best pace!", value: cardioPace(s) });
    if (m > Math.max(...withDist.map(meters))) {
      return squadBig({ moment: "spark/farthest", title: "Farthest yet!", value: `${fmtWeightNum(s.distance)} ${s.distanceUnit}` });
    }
  }
  if (before.length && s.durationSec > Math.max(...before.map((x) => x.durationSec))) {
    return squadBig({ moment: "spark/longest", title: "Longest session!", value: fmtCardioTime(s.durationSec) });
  }
  return squadSmall({ moment: "spark/session" });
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

// Sizzle, when Meals opens on today: a gentle "did you eat?" in the afternoon when nothing's
// logged yet (opt-in), at most once a day.
let sizzleNudgedOn = null;
function sizzleNudge(day, items) {
  const s = squadSettings();
  const today = localKey(new Date());
  if (!s.mealNudge || day !== today || items.length || new Date().getHours() < 15 || sizzleNudgedOn === today) return;
  if (squadSmall({ moment: "sizzle/no-log" })) sizzleNudgedOn = today;
}

// Ember, the first time someone opens an exercise's stats: what the numbers mean. Once per device.
const EMBER_STAT_KEY = "torchrep.squad.ember-stats-seen";
function emberExplainStats() {
  try {
    if (localStorage.getItem(EMBER_STAT_KEY)) return;
  } catch {}
  if (!squadSmall({ moment: "ember/stat", vars: {} })) return;
  try {
    localStorage.setItem(EMBER_STAT_KEY, "1");
  } catch {}
}

// Torch, the first time someone opens a lift they haven't logged yet: peeks in from the side and offers
// the exercise's how-to guide. Either way, Torch then points at the ⓘ button where the guide lives.
// Once per device, and only when there is a guide to show.
const TORCH_HELP_KEY = "torchrep.squad.torch-help-seen";
let torchPeekGone = null; // hides the peek that's showing, if any
let torchPeekAway = 0; // a slide-out still finishing

async function torchOffersHelp(x) {
  if (x.kind === "cardio" || squadSettings().reactions === "off") return;
  try {
    if (localStorage.getItem(TORCH_HELP_KEY)) return;
  } catch {}
  const onPage = () => current?.view === "exercise" && current.id === x.id && !current.stats;
  let guide;
  try {
    ({ guide } = await api(`exercises/${x.id}/guide`));
  } catch {
    return;
  }
  if (!guide || !onPage() || detail?.sets?.length) return;
  await squadReady("torch/pr");
  if (!onPage()) return;
  try {
    localStorage.setItem(TORCH_HELP_KEY, "1");
  } catch {}

  const where = () => torchPeek({
    face: "excited",
    line: "Anytime you want it again, tap the ⓘ at the top of an exercise.",
    actions: [{ label: "Got it", primary: true }],
    linger: 8000,
    onShow: () => document.querySelector('[data-act="exercise-guide"]')?.classList.add("tip-pulse"),
    onHide: () => document.querySelector('[data-act="exercise-guide"]')?.classList.remove("tip-pulse"),
  });
  torchPeek({
    face: "confused",
    line: `New to ${x.name}? Want a quick look at how it's done?`,
    actions: [
      { label: "Show me", primary: true, run: () => {
        openExerciseGuide(x, { guide });
        $("#exguide").addEventListener("close", () => onPage() && where(), { once: true });
      } },
      { label: "I'm good", run: where },
    ],
  });
}

// The peek: Torch slides in from the right edge with a speech bubble. Not modal, so the page stays usable.
function torchPeek({ face, line, actions, linger = 0, onShow, onHide }) {
  torchPeekGone?.();
  const peek = document.querySelector("#torch-peek");
  peek.querySelector("img").src = `/squad/torch-${face}.webp`;
  peek.querySelector("p").textContent = line;
  const row = peek.querySelector(".tp-actions");
  row.innerHTML = "";
  let timer = 0;
  const gone = () => {
    if (torchPeekGone !== gone) return;
    torchPeekGone = null;
    clearTimeout(timer);
    removeEventListener("hashchange", gone);
    onHide?.();
    const away = () => {
      peek.classList.remove("open", "leaving", "yield");
      if (peek.matches?.(":popover-open")) peek.hidePopover();
    };
    if (!motionOK()) return away();
    peek.classList.add("leaving");
    torchPeekAway = setTimeout(away, 300);
  };
  for (const a of actions) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = a.label;
    b.className = a.primary ? "primary" : "ghost";
    b.onclick = () => {
      gone();
      a.run?.();
    };
    row.append(b);
  }
  torchPeekGone = gone;
  addEventListener("hashchange", gone); // leaving the exercise takes Torch with it
  if (linger) timer = setTimeout(gone, linger);
  clearTimeout(torchPeekAway); // the next line replaces the last one's slide-out
  peek.classList.remove("open", "leaving");
  peek.classList.toggle("yield", squadBusy || squadQueue.length > 0); // a banner is up: wait behind it
  if (peek.showPopover && !peek.matches(":popover-open")) peek.showPopover();
  void peek.offsetWidth;
  peek.classList.add("open");
  onShow?.();
}
