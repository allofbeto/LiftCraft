// The daily game in the app: the Today card on Home, the Daily Quest screen (#/quests, from the
// Today card and the streak at the top of Home), water on Meals, and the celebrations when a level or the day's
// quests are done. The numbers all come from /api/game (src/game.js), which works them out from
// what's been logged; nothing here keeps score.

let game = null; // the latest /api/game answer
let gameTimer = null;

const QUEST_FACE = { torch: "/squad/torch-excited.webp", sizzle: "/squad/sizzle-delighted.webp", ember: "/squad/ember-curious.webp", spark: "/squad/spark-excited.webp", blaze: "/squad/blaze-confident.webp" };
const QUEST_COLOR = { torch: "var(--torch)", sizzle: "var(--sizzle)", ember: "var(--ember)", spark: "var(--spark)", blaze: "var(--blaze)" };

async function loadGame() {
  try {
    const next = await api(`game?day=${localKey(new Date())}`);
    const prev = game;
    game = next;
    noteQuestOrder(next);
    $("#tabbar").classList.toggle("quests-due", next.today.done < next.today.quests.length); // puts a dot on Home's streak until they're done
    celebrateGame(prev, next);
    checkMonthMedals(); // a monthly medal this may have earned
  } catch {
    /* the game is extra: the app works without it */
  }
  return game;
}

// After anything that can earn XP is saved, refresh once things settle.
function gameChanged() {
  workoutsCache = null; // the workout history picks up the change too
  clearTimeout(gameTimer);
  gameTimer = setTimeout(async () => {
    await loadGame();
    if (current?.view === "quests") drawQuests();
    else refreshHomeGame();
  }, 500);
}
const GAME_PATHS = /^(exercises\/\d+\/sets|sets\/|meals|water|puzzles|coach\/plans|goals)/;

/* ---------- celebrations ---------- */

// A level earned mid-workout waits: it shows once the guided workout is over and its "Workout
// done!" screen is closed. Let's go just closes it, back to whatever screen they were on.
let levelUpWaiting = null; // { from, g }
const levelUpHeld = () => !!(session || sessFinishing);

function celebrateGame(prev, g) {
  if (g.level > g.levelSeen) {
    // A first visit to the game starts at level 1 with nothing to celebrate; anything above is earned.
    if (g.levelSeen > 0 && levelUpHeld()) {
      // Not marked seen yet, so a reload mid-workout doesn't lose it: the workout's end asks again.
      levelUpWaiting = { from: Math.min(levelUpWaiting?.from ?? g.levelSeen, g.levelSeen), g };
    } else {
      if (g.levelSeen > 0) celebrateLevelUp(g.levelSeen, g);
      api("game/seen", { body: { level: g.level } }).catch(() => {});
      g.levelSeen = g.level;
    }
  }
  const t = g.today;
  const before = prev?.today?.day === t.day ? prev.today.done : null;
  if (before != null && before < t.quests.length && t.done === t.quests.length) {
    squadBig({ moment: `${leadFlame(t.quests, t.day)}/quests`, title: "Daily quests done!", value: "+50 XP" });
  }
}

/* ---------- level up: the whole screen celebrates ---------- */
// Rays turning behind a giant level number that counts up and lands, "LEVEL UP!" stamping in,
// the new title (a gold banner when it's a new rank), the squad jumping along the bottom, flame
// bursts around the screen and the XP bar filling for the next level. Tap Let's go to carry on.

const SQUAD_CHEERS = ["torch", "spark", "blaze", "ember", "sizzle"];
// After a guided workout: the level-up it held back, if any.
function releaseLevelUp() {
  if (!levelUpHeld()) setTimeout(checkMonthMedals, 400); // a monthly medal the workout earned
  const w = levelUpWaiting;
  if (!w || levelUpHeld()) return;
  levelUpWaiting = null;
  const g = game && game.level >= w.g.level ? game : w.g;
  celebrateLevelUp(w.from, g);
  api("game/seen", { body: { level: g.level } }).catch(() => {});
  g.levelSeen = g.level;
}

function celebrateLevelUp(from, g) {
  const motion = motionOK();
  const newRank = Math.floor((from - 1) / 10) !== Math.floor((g.level - 1) / 10);
  let dlg = $("#levelup");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "levelup";
    dlg.className = "levelup";
    dlg.setAttribute("aria-label", "Level up");
    document.body.append(dlg);
    dlg.addEventListener("click", (e) => {
      if (e.target.closest("[data-lvl-close]")) dlg.close();
      if (e.target.closest("[data-lvl-share]")) { dlg.close(); location.hash = "#/share/level"; }
    });
  }
  dlg.innerHTML = `
    <div class="lu-rays" aria-hidden="true"></div>
    <div class="lu-glow" aria-hidden="true"></div>
    <div class="lu-body">
      <p class="lu-stamp">Level up!</p>
      <div class="lu-num" aria-live="polite"><span class="lu-lvl">Level</span><b id="lu-n">${motion ? from : g.level}</b></div>
      <p class="lu-title${newRank ? " rank" : ""}">${newRank ? "New rank: " : ""}${esc(g.title)}</p>
      <div class="lu-bar" aria-hidden="true"><i style="--w:${Math.round((g.into / g.need) * 100)}%"></i></div>
      <p class="lu-next">${g.need - g.into} XP to Level ${g.level + 1}</p>
      <div class="lu-squad" aria-hidden="true">${SQUAD_CHEERS.map((w, i) => `<span style="--i:${i}">${idleSprite(w, { small: true })}</span>`).join("")}</div>
      <p class="lu-line">${esc(squadLine("blaze/level", { title: g.title }) || "Another level. Keep climbing!")}</p>
      <div class="lu-actions">
        <button type="button" class="primary lu-go" data-lvl-close>Let's go!</button>
        <button type="button" class="lu-share" data-lvl-share>Share it</button>
      </div>
    </div>`;
  dlg.showModal();
  try { navigator.vibrate?.([60, 40, 60, 40, 160]); } catch { /* no vibration */ }
  if (!motion) return;
  // Count up to the new level, then land it.
  const n = $("#lu-n");
  const steps = g.level - from;
  let k = 0;
  const tick = setInterval(() => {
    k++;
    n.textContent = from + k;
    if (k >= steps) {
      clearInterval(tick);
      n.parentElement.classList.add("landed");
      // Bursts from around the screen.
      const spots = [[0.5, 0.36], [0.18, 0.22], [0.82, 0.24], [0.25, 0.62], [0.75, 0.6], [0.5, 0.12]];
      spots.forEach(([x, y], i) => setTimeout(() => dlg.open && flameBurst(innerWidth * x, innerHeight * y), i * 160));
    }
  }, Math.max(90, 700 / Math.max(1, steps)));
}

/* ---------- Home ---------- */

const pct = (q) => (q.done ? 1 : q.goal ? Math.min(1, q.progress / q.goal) : 0); // a finished quest always shows a full bar, even when it counts after one exercise
const questLeft = (q) => (q.done ? "Done" : `${fmtNumber(q.progress)} / ${fmtNumber(q.goal)} ${q.unit}`);

function homeTodayHtml() {
  const g = game;
  if (!g) return `<section class="today-card" id="home-today"><span class="skel today-skel"></span></section>`;
  const t = g.today;
  const p = t.quests.length ? t.done / t.quests.length : 0;
  return `<section class="today-card" id="home-today">
    <button class="today-main" data-go="#/quests">
      <span class="today-ring" style="--p:${p}"><span><b>${t.done}/${t.quests.length}</b><small>quests</small></span></span>
      <span class="today-list">
        ${t.quests.map((q) => `<span class="today-q${q.done ? " done" : ""}">
          <img src="${QUEST_FACE[q.who]}" width="22" height="22" alt="">
          <span class="today-q-name">${esc(q.title)}</span>
          <span class="q-check" aria-label="${q.done ? "Done" : "Not done"}">${q.done ? "✓" : ""}</span>
        </span>`).join("")}
        ${t.restDay ? `<span class="today-rest">Rest day: your streak is safe</span>` : ""}
      </span>
    </button>
  </section>`;
}

/* ---------- Home's journey: every stone is a day ---------- */
// A day lights up when a workout is logged on it (guided or not). Torch stands on the first day
// still to be lit, and only hops to the next stone once that day's workout is done. The trail
// burns between lit days, and the more days in a row, the hotter everything runs.

const STAR = `<svg class="pop-star" viewBox="0 0 24 24" aria-hidden="true"><polygon points="12,4.6 14.4,9.6 19.9,10.3 15.9,14.1 16.9,19.5 12,16.9 7.1,19.5 8.1,14.1 4.1,10.3 9.6,9.6" stroke-width="3.2" stroke-linejoin="round"/></svg>`; // earned or not, the same star that sits under the coin
// Firekeepers: the little shields that protect a streak and can ignite a missed coin. Dormant until used, lit once spent.
const fk = (kind, cls = "") => `<img class="fk-img ${cls}" src="/journey/firekeeper-${kind}.webp" width="320" height="320" alt="" draggable="false">`;
const LOCK_GLYPH = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;
const HEAT = [[0, "Cold start"], [1, "Sparking"], [3, "Heating up"], [7, "On fire"], [14, "Blazing"], [30, "Inferno"]];
const heatName = (streak) => [...HEAT].reverse().find(([n]) => streak >= n)[1];
const STREAK_GOALS = [3, 7, 14, 30, 50, 100, 200, 365];

// The solid shapes stamped on the coins (they take the coin's mark color).
const PAUSE_GLYPH = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4.2" height="14" rx="1.6"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.6"/></svg>`;

// A tapped coin presses in and offers its day's workout and food log; tap away to let it back up.
const releaseCoins = () => {
  document.querySelectorAll(".jr-node.pressed").forEach((n) => {
    n.classList.remove("pressed");
    n.querySelector(".jr-coin")?.setAttribute("aria-pressed", "false");
  });
  document.querySelectorAll(".jr-pop.open").forEach((p) => p.classList.remove("open"));
};
document.addEventListener("click", (e) => { if (!e.target.closest(".jr-node, .jr-pop")) releaseCoins(); });

for (const f of ["torch", "sizzle", "ember", "blaze", "spark", "silver"].map((w) => `${w}-pressed`)) new Image().src = `/journey/coin-${f}.webp`; // ready for the first press

// Every calendar week (Sunday to Saturday) has its own flame as leader. They set that week's
// coin, ember and trail colors (.wk-* in style.css) and do the cheering, then the next one takes over.
const WEEK_LEADERS = ["torch", "sizzle", "ember", "blaze", "spark"];
const weekOf = (day) => { const [y, m, d] = day.split("-").map(Number); return Math.floor((Date.UTC(y, m - 1, d) / 864e5 + 4) / 7); }; // Sunday-start weeks
const leaderOf = (day) => WEEK_LEADERS[weekOf(day) % WEEK_LEADERS.length];

// How much of the month the trail shows: a few days back (a button reaches further) and a couple ahead.
const JOURNEY_BACK = 7, JOURNEY_AHEAD = 2, JOURNEY_MORE = 7, JOURNEY_MAX = 120; // days: a week back to scroll through, two ahead, a week more per tap
const SHOW_STREAK_TROPHY = false;
const CHEER_LINES = ["Keep it burning!", "You're on a roll", "One more day", "Look how far you've come", "Stay hungry"];
let journeyBack = JOURNEY_BACK;
let journeyFresh = null; // how many days were showing before "earlier days" was tapped: the ones beyond it fade in

let journeyDays = null; // Set of YYYY-MM-DD with a workout logged
let journeyRest = { tokens: 0, days: new Set() }; // Firekeepers: how many are held, and the days they were spent on
let journeyHeal = []; // [{from, to}]: injuries, each day of which earns an honorary workout star
let journeyTrails = new Set(); // days with a saved GPS trail (a map icon shows on them)
let journeyFeats = {}; // YYYY-MM-DD -> letters: g guided workout, m meal logged, b brain break

async function loadJourneyDays() {
  try {
    const p = await api("progress");
    journeyDays = new Set(p.days);
    journeyFeats = p.feats || {};
    journeyTrails = new Set(p.trails || []);
    journeyHeal = p.healing || [];
    journeyRest = { tokens: p.rest?.tokens || 0, days: new Set(p.rest?.days || []) };
  } catch { /* the path just shows no lit days */ }
  await loadNews();
  refreshHomeGame();
  autoOpenNews();
  celebrateFeats();
  checkRestEarned();
}

// A star earned since the last time Home was open gets an award badge, and its star under today's coin pops.
const FEAT_AWARD = {
  g: ["Guided workout done", "You finished a guided session."],
  m: ["Meal logged", "Fuel tracked. Nice work."],
  b: ["Brain break cleared", "A sharp mind lifts heavier."],
};
const FEAT_TIER = ["", "Bronze star", "Silver star", "Gold star: full burn!"];
let featWait = null, lastTouch = 0;
const awardsBusy = new Set(); // `${day}:${letter}` for stars already queued or showing, so a second Home load can't play them again
for (const ev of ["pointerdown", "keydown", "wheel", "touchmove", "scroll"]) addEventListener(ev, () => { lastTouch = Date.now(); }, { capture: true, passive: true });

// Nothing else is competing for the eye: Home is showing, no dialog or menu is open, no award is up, and nobody has touched anything for a moment.
// Toasts, the squad's chip and Torch's peek all count as noise too: the award waits for each of them to go.
const otherNoise = () => !!document.querySelector("#toast.open, #torch-peek.open, .win-pop, .rest-pill:not([hidden])")
  || (() => { const c = document.querySelector("#squad-chip"); return !!c && getComputedStyle(c).display !== "none"; })();
const homeQuiet = () => !!document.querySelector(".home-shell") && !document.hidden && !document.querySelector("dialog[open], .jr-node.pressed, .jr-award")
  && !otherNoise() && Date.now() - lastTouch > 1800;

function celebrateFeats() {
  const day = localKey(new Date());
  const have = journeyFeats[day] || "";
  let seen = "";
  try { seen = localStorage.getItem(`tr-feats:${day}`) ?? ""; } catch { /* private mode: it just repeats */ }
  const fresh = [...have].filter((c) => !seen.includes(c) && !awardsBusy.has(`${day}:${c}`));
  clearInterval(featWait);
  if (!fresh.length) return;
  let calm = 0;
  featWait = setInterval(() => {
    if (!document.querySelector(".home-shell")) { clearInterval(featWait); return; } // left Home: try again next visit
    calm = homeQuiet() ? calm + 1 : 0;
    if (calm < 2) return; // quiet for two checks in a row (about a second more)
    clearInterval(featWait);
    for (const c of fresh) awardsBusy.add(`${day}:${c}`);
    playAwards(fresh, have.length, day, seen);
  }, 500);
}

// One badge at a time, each given its moment, and the star under the coin pops with it. Every badge waits for quiet
// first, and one already up steps aside the moment something else (a toast, a dialog) shows.
function playAwards(fresh, count, day, seen) {
  const shell = document.querySelector(".home-shell");
  if (!shell) return;
  let box = shell.querySelector(".jr-awards");
  if (!box) { box = document.createElement("div"); box.className = "jr-awards"; box.setAttribute("role", "status"); shell.append(box); }
  const queue = fresh.map((c, i) => ({ c, last: i === fresh.length - 1 }));
  let live = null, calm = 0, shownAt = 0;
  const tick = setInterval(() => {
    if (!document.querySelector(".home-shell")) { clearInterval(tick); box.remove(); for (const q of queue) awardsBusy.delete(`${day}:${q.c}`); return; }
    if (live) {
      const crowded = otherNoise() || document.querySelector("dialog[open]");
      if (crowded || Date.now() - shownAt > 3200) { live.remove(); live = null; calm = 0; }
      return;
    }
    if (!queue.length) { clearInterval(tick); return; }
    calm = homeQuiet() ? calm + 1 : 0;
    if (calm < 2) return;
    const { c, last } = queue.shift();
    seen += c; // counts as celebrated only once its badge is actually on screen
    try { localStorage.setItem(`tr-feats:${day}`, seen); } catch { /* ignore */ }
    document.querySelector(`.jr-node.now .jr-pips .p-${c}`)?.classList.add("pop");
    live = document.createElement("div");
    live.className = `jr-award t${count}`;
    live.innerHTML = `<span class="aw-medal">${STAR}</span><span class="aw-txt"><b>${FEAT_AWARD[c][0]}</b><small>${last ? FEAT_TIER[count] : FEAT_AWARD[c][1]}</small></span>`;
    // Above the trail display, not over it: sit just over the top of the coin row (or today's bigger coin, whichever is higher).
    const wrap = document.querySelector("#jr-weekwrap, .jr-weekwrap"), coin = document.querySelector(".jr-node.now .jr-coin");
    if (wrap) box.style.bottom = `${Math.round(innerHeight - Math.min(wrap.getBoundingClientRect().top, coin ? coin.getBoundingClientRect().top : Infinity) + 30)}px`;
    box.append(live);
    shownAt = Date.now();
    calm = 0;
  }, 500);
}

const addDay = (key, n) => { const d = keyToDate(key); d.setDate(d.getDate() + n); return localKey(d); };

function refreshHomeGame() {
  if (current?.view) return;
  if ($("#home-today")) $("#home-today").outerHTML = homeTodayHtml();
  const keep = $("#jr-week")?.scrollLeft ?? null; // a redraw keeps where the row was scrolled to
  const cur = $("#home-journey");
  if (cur) {
    const tpl = document.createElement("template");
    tpl.innerHTML = homeJourneyHtml();
    const next = tpl.content.firstElementChild;
    const oldStage = cur.querySelector(".jr-stage"), newStage = next?.querySelector(".jr-stage");
    if (oldStage?.querySelector(".jr-roof") && newStage?.querySelector(".jr-roof")) {
      // the rooftop stays put: only what changes (glow, embers, tiles, coin row) is swapped, so nothing under it flickers or jolts
      const arriving = cur.classList.contains("jr-pending");
      cur.className = next.className;
      cur.style.cssText = next.style.cssText;
      for (const el of [...oldStage.children]) if (!el.classList.contains("jr-roof")) el.remove();
      for (const el of [...newStage.children]) {
        if (el.classList.contains("jr-roof")) continue;
        if (arriving) el.classList.add("jr-in");
        oldStage.append(el);
      }
    } else cur.outerHTML = homeJourneyHtml();
  }
  centerWeek(keep);
}

// The row opens with today in the middle (two days ahead to its right, the past to scroll back through on its left).
function centerWeek(keep) {
  const row = $("#jr-week");
  if (!row) return;
  if (keep != null) { row.scrollLeft = keep; weekScale(); return; } // a redraw is a new row: it needs its sizes and its moving trail again
  const now = row.querySelector(".jr-node.now");
  const place = () => { if (now?.isConnected) row.scrollLeft = now.offsetLeft - (row.clientWidth - now.offsetWidth) / 2; };
  place();
  weekScale();
  // Layout can still be settling in the first moments (images, fonts, the entrance): until the person touches the row, put today back in the middle.
  if (!row._guard) {
    row._guard = true;
    const moved = () => { row._moved = true; };
    for (const ev of ["pointerdown", "wheel", "touchstart", "keydown"]) row.addEventListener(ev, moved, { once: true, passive: true });
    for (const ms of [350, 1000, 2200]) setTimeout(() => { if (!row._moved && row.isConnected && Math.abs(row.scrollLeft - (now.offsetLeft - (row.clientWidth - now.offsetWidth) / 2)) > 2) { place(); weekScale(); } }, ms);
  }
}

// Whichever coin is in the middle of the row is the big one: every coin's size follows its distance from the centre as the row scrolls.
let weekScaleQueued = false;
function weekScale() {
  const row = $("#jr-week");
  if (!row) return;
  if (!row._scaling) { row._scaling = true; row.addEventListener("scroll", () => { if (!weekScaleQueued) { weekScaleQueued = true; requestAnimationFrame(() => { weekScaleQueued = false; weekScale(); }); } }, { passive: true }); }
  const mid = row.scrollLeft + row.clientWidth / 2;
  let prev = 0.78, centre = null, best = Infinity;
  for (const n of row.querySelectorAll(".jr-node")) {
    const off = Math.abs(n.offsetLeft + n.offsetWidth / 2 - mid);
    if (off < best) { best = off; centre = n; }
    const d = Math.min(1, Math.abs(n.offsetLeft + n.offsetWidth / 2 - mid) / n.offsetWidth);
    const near = Math.abs(n.offsetLeft + n.offsetWidth / 2 - mid) < n.offsetWidth * 2.6; // only the trail in view animates
    if (n._near !== near) { n.classList.toggle("near", near); n._near = near; }
    const sc = (1.16 - 0.38 * d).toFixed(3);
    if (n._sc !== sc) { n.style.setProperty("--sc", sc); n._sc = sc; }
    const p = prev.toFixed(3);
    if (n._psc !== p) { n.style.setProperty("--psc", p); n._psc = p; }
    prev = +sc;
  }
  // The month of the coin in the middle, so scrolling back through the trail always says where you are.
  const chip = $("#jr-month");
  if (chip && centre?.dataset.day) {
    const d = keyToDate(centre.dataset.day), now = new Date();
    const text = d.toLocaleDateString("en-US", d.getFullYear() === now.getFullYear() ? { month: "long" } : { month: "long", year: "numeric" });
    if (chip.textContent !== text) {
      chip.textContent = text;
      if (chip._ready && motionOK()) chip.animate([{ opacity: 0, transform: "translateY(3px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "ease-out" });
      chip._ready = true;
    }
  }
}

// "Earlier days": a week more is added on the left. The row jumps so the arriving days sit where the button was, then glides back to reveal them.
function loadEarlierDays() {
  const row = $("#jr-week");
  if (!row) return;
  const cell = row.querySelector(".jr-node")?.offsetWidth || 0;
  const before = row.scrollLeft;
  const added = Math.min(JOURNEY_MAX, journeyBack + JOURNEY_MORE) - journeyBack;
  if (!added) return;
  releaseCoins();
  journeyFresh = journeyBack;
  journeyBack += added;
  $("#jr-weekwrap").outerHTML = homeWeekHtml();
  journeyFresh = null; // played once
  const next = $("#jr-week");
  next.scrollLeft = before + added * cell;
  weekScale(); // the new row: sizes, the trail's animation and the scroll listener (it glides back from here)
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  requestAnimationFrame(() => next.scrollTo({ left: Math.max(0, before), behavior: calm ? "auto" : "smooth" }));
}

// A day's menu opens above the row, centered over its coin but kept inside the screen.
function openDayMenu(coin) {
  const wrap = $("#jr-weekwrap");
  const pop = wrap?.querySelector(`.jr-pop[data-day="${coin.dataset.day}"]`);
  if (!pop) return;
  pop.classList.add("open");
  const w = wrap.getBoundingClientRect(), c = coin.getBoundingClientRect(), pw = pop.offsetWidth;
  const mid = c.left + c.width / 2 - w.left;
  pop.style.left = `${Math.max(pw / 2 + 4, Math.min(w.width - pw / 2 - 4, mid))}px`;
  pop.style.setProperty("--tip", `${mid - Math.max(pw / 2 + 4, Math.min(w.width - pw / 2 - 4, mid))}px`);
}

/* ---------- Home's rooftop: night sky, city, pergola, and fireworks over the skyline ---------- */
// Layers, back to front: sky, fireworks, city, pergola (its middle is see-through, so the city and sky show).
const roofSceneHtml = () => `<div class="jr-roof" aria-hidden="true"><div class="roof-art">
  <div class="roof-sky"></div>
  <div class="roof-col">
    <div class="roof-fx"></div>
    <div class="roof-city"></div>
    <div class="roof-pergola"></div>
  </div>
</div></div>`;
for (const f of ["sky", "city", "pergola"]) new Image().src = `/journey/roof-${f}.webp`;

const FW_COLORS = ["#ffd23f", "#ff7a3d", "#ff4b6e", "#ce82ff", "#58cc02", "#1cb0f6", "#fff3c4", "#ff9fd0"];
for (const f of ["roof-sky", "roof-city", "roof-pergola"]) new Image().src = `/journey/${f}.webp`; // warm the scene before Home needs it
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

// One rocket climbs, then bursts into a ring of sparks (sometimes two rings). Everything is CSS; this only places the pieces.
function launchFirework(fx) {
  const pick = () => FW_COLORS[Math.floor(Math.random() * FW_COLORS.length)];
  const c1 = pick(), c2 = Math.random() < 0.4 ? pick() : c1;
  const x = 22 + Math.random() * 62; // % across the sky opening
  const y = 12 + Math.random() * 28; // % down from the top
  const size = 70 + Math.random() * 60; // burst radius, px
  const box = document.createElement("div");
  box.className = "fw";
  box.style.cssText = `left:${x}%;top:${y}%;--rise:${28 + Math.random() * 14}vh`;
  const rocket = document.createElement("i");
  rocket.className = "fw-rocket";
  rocket.style.setProperty("--c", c1);
  box.append(rocket);
  fx.append(box);
  rocket.addEventListener("animationend", () => {
    rocket.remove();
    const n = 18 + Math.floor(Math.random() * 8);
    const rings = [[n, size, c1]];
    if (c2 !== c1) rings.push([Math.round(n * 0.6), size * 0.55, c2]);
    for (const [count, r, c] of rings) {
      const off = Math.random() * 360;
      for (let i = 0; i < count; i++) {
        const b = document.createElement("b");
        b.style.cssText = `--a:${off + (360 / count) * i}deg;--r:${r * (0.9 + Math.random() * 0.2)}px;--c:${c}`;
        box.append(b);
      }
    }
    const flash = document.createElement("u");
    flash.style.setProperty("--c", c1);
    box.append(flash);
    setTimeout(() => box.remove(), 1900);
  }, { once: true });
}

// Home redraws itself, so look for the sky on every tick instead of holding on to it. Quiet when Home isn't showing.
function fireworkLoop() {
  const fx = document.querySelector(".roof-fx");
  if (fx && !document.hidden && !reduceMotion.matches && fx.childElementCount < 4) {
    launchFirework(fx);
    if (Math.random() < 0.25) setTimeout(() => { const f = document.querySelector(".roof-fx"); if (f) launchFirework(f); }, 350 + Math.random() * 500);
  }
  setTimeout(fireworkLoop, 1800 + Math.random() * 2600);
}
setTimeout(fireworkLoop, 1200);

// Home's tracker: a row of coins along the bottom, five in view with today in the middle, and the past to scroll back through.
// This week's flame stands front and center on the rooftop above it and the other four look out at the fireworks.
const WEEK_FLAMES = ["torch", "sizzle", "ember", "blaze", "spark"];
const flameImg = (who, pose, cls = "") => `<img class="fl-img ${cls}" src="/journey/flame-${who}-${pose}.webp" alt="" draggable="false">`;
for (const w of WEEK_FLAMES) for (const pose of ["idle", "front"]) new Image().src = `/journey/flame-${w}-${pose}.webp`;

// Front and center: the flame that leads this week, facing you, with its name on the week.
const weekFlameHtml = (who) => `<div class="jr-hero wk-${who}" role="img" aria-label="${IDLE_NAMES[who]}'s week">
  <span class="jr-hero-art">${flameImg(who, "front")}</span>
  <span class="jr-hero-tag">${IDLE_NAMES[who]}'s week</span>
</div>`;

// A coin is colored when 2 of the 3 things happened that day: a workout, a brain break, a food log.
function coinEarned(day) {
  const f = journeyFeats[day] || "";
  return ((journeyDays.has(day) || f.includes("g")) + f.includes("m") + f.includes("b")) >= 2;
}

function homeWeekHtml() {
  const g = game;
  const t = g.today;
  const today = t.day || localKey(new Date());
  const plan = activePlan();
  const restWd = plan ? (wd) => !plan.days.some((d) => d.weekday === wd) : () => false;
  const healing = (day) => day <= today && journeyHeal.some((r) => r.from <= day && (!r.to || r.to > day)); // hurt that day: no one is punished
  const doneToday = journeyDays.has(today) || healing(today) || (!!plan && restWd(keyToDate(today).getDay())); // a planned rest day counts as done

  // Oldest first: the days back, today, and two ahead. The row shows five at a time.
  const nodes = [];
  for (let o = -journeyBack; o <= JOURNEY_AHEAD; o++) {
    const day = addDay(today, o);
    const wd = keyToDate(day).getDay();
    const rested = journeyRest.days.has(day);
    const heal = healing(day);
    const lit = coinEarned(day) || rested || heal;
    const type = lit ? "lit" : o > 0 ? "ahead" : restWd(wd) && plan ? "rest" : o === 0 ? "today" : "missed";
    const fresh = journeyFresh != null && -o > journeyFresh; // revealed just now
    nodes.push({ day, o, type, lit, rested, heal: heal && !coinEarned(day), feats: o > 0 ? "" : ((journeyFeats[day] || "") + (heal && !(journeyFeats[day] || "").includes("g") ? "g" : "")), rest: !lit && !!plan && restWd(wd), leader: leaderOf(day), fresh, fi: fresh ? -o - journeyFresh - 1 : 0 });
  }
  // The next coin to light (today until today's workout is done, then tomorrow) is where the line stops burning.
  const me = nodes.findIndex((n) => n.o === (doneToday ? 1 : 0));
  nodes.forEach((n, i) => (n.me = i === me));
  const warm = (n) => n.lit || n.rest;
  nodes.forEach((n, i) => (n.burn = i > 0 && warm(nodes[i - 1]) && (warm(n) || n.me)));

  const dayLabel = (n) => n.o === 0 ? "Today" : n.o === 1 ? "Tomorrow" : keyToDate(n.day).toLocaleDateString("en-US", { weekday: "short", day: "numeric" });
  const shortLabel = (n) => n.o === 0 ? "Today" : n.o === 1 ? "Tomorrow" : keyToDate(n.day).toLocaleDateString("en-US", { weekday: "short", day: "numeric" });
  const stones = nodes.map((n) => {
    const badge = n.rested ? fk("flame") : n.type === "ahead" ? LOCK_GLYPH : n.rest ? PAUSE_GLYPH : "";
    const cls = `jr-node wk-${n.leader} ${n.type}${n.me ? " me" : ""}${n.burn ? " burn" : ""}${n.fresh ? " fresh" : ""}${n.o === -journeyBack ? " first" : ""}${n.o === 0 ? " now" : ""}${n.rest ? " restday" : ""}${n.rested ? " rested" : ""}${n.feats ? ` t${n.feats.length}` : ""}`;
    const featNames = { g: "guided workout", m: "meal logged", b: "brain break" };
    const featTxt = n.feats ? `, ${[...n.feats].map((c) => featNames[c]).join(", ")}` : "";
    const state = featTxt + (n.rested ? ", ignited by a Firekeeper" : n.lit ? ", workout done" : n.rest ? ", rest day" : n.type === "missed" ? ", no workout" : "");
    return `<div class="${cls}" data-day="${n.day}" style="${n.fresh ? `--i:${n.fi}` : ""}">
      ${n.o === 0 ? `<span class="jr-motes" aria-hidden="true">${Array.from({ length: 30 }, (_, k) => `<i style="--x:${((k * 31) % 60) - 30}px;--dx:${((k * 17) % 30) - 15}px;--d:${2 + (k * 7) % 6 * 0.45}s;--w:-${(k * 5) % 13 * 0.34}s;--s:${4 + (k * 3) % 6}px;--r:${50 + (k * 13) % 40}px"></i>`).join("")}</span>` : ""}
      <button type="button" class="jr-coin" ${n.o > 0 ? `disabled aria-label="${esc(dayLabel(n))}, not yet"` : `data-act="pick-coin" data-day="${n.day}" aria-pressed="false" aria-haspopup="menu" aria-label="${esc(dayLabel(n))}${state}"`}>
        <img class="c-up" src="/journey/coin-${n.lit ? n.leader : "silver"}.webp" width="400" height="400" alt="" draggable="false">
        <img class="c-down" src="/journey/coin-${n.lit ? n.leader : "silver"}-pressed.webp" width="400" height="400" alt="" draggable="false">
        ${badge ? `<span class="c-badge">${badge}</span>` : ""}
      </button>
      ${n.o <= 0 && journeyTrails.has(n.day) ? `<button type="button" class="jr-map" data-cs="trails" data-day="${n.day}" aria-label="See your Trail Card from ${esc(dayLabel(n))}">${MAP_GLYPH}</button>` : ""}
      ${n.feats ? `<span class="jr-pips" aria-hidden="true">${["g", "m", "b"].map((c) => `<i class="${n.feats.includes(c) ? "on " : ""}p-${c}"></i>`).join("")}</span>` : ""}
      <span class="jr-label">${shortLabel(n)}</span>
    </div>`;
  }).join("");

  const pops = nodes.map((n) => n.o > 0 ? "" : `<div class="jr-pop" role="menu" data-day="${n.day}">
        <button type="button" role="menuitem" data-act="day-open" data-day="${n.day}" data-tab="workout">${ico("dumbbell")}<span>${n.heal ? "Honorary star" : "Workout"}</span><b class="pop-feat${n.feats.includes("g") ? " on" : ""}">${STAR}</b></button>
        <button type="button" role="menuitem" data-act="day-open" data-day="${n.day}" data-tab="food">${ico("salad")}<span>Food log</span><b class="pop-feat${n.feats.includes("m") ? " on" : ""}">${STAR}</b></button>
        <button type="button" role="menuitem" data-act="day-open" data-day="${n.day}" data-tab="brain">${ico("sudoku")}<span>Brain break</span><b class="pop-feat${n.feats.includes("b") ? " on" : ""}">${STAR}</b></button>
        ${n.type === "missed" && n.o >= -7 ? `<button type="button" class="pop-ignite${journeyRest.tokens ? "" : " dry"}" role="menuitem" ${journeyRest.tokens ? `data-act="rest-apply" data-day="${n.day}"` : `data-act="rest-how" aria-disabled="true" aria-haspopup="dialog"`}>${fk(journeyRest.tokens ? "flame" : "strap")}<span>Ignite this coin</span><em>${journeyRest.tokens ? `${journeyRest.tokens} Firekeeper${journeyRest.tokens === 1 ? "" : "s"}` : "earn a Firekeeper to use"}</em></button>` : ""}
      </div>`).join("");

  return `<div class="jr-weekwrap" id="jr-weekwrap">
    <span class="jr-month" id="jr-month" aria-live="polite"></span>
    <div class="jr-week" id="jr-week">
      ${journeyBack < JOURNEY_MAX ? `<button type="button" class="jr-earlier${journeyFresh != null ? " fresh" : ""}" data-act="more-days"><span>‹</span>Earlier days</button>` : ""}
      ${stones}
    </div>
    ${pops}
  </div>`;
}

function homeJourneyHtml() {
  const g = game;
  if (!g || !journeyDays) return `<section id="home-journey" class="jr-pending"><div class="jr-stage">${roofSceneHtml()}<div class="jr-weekwrap jr-weekskel" aria-hidden="true"></div></div></section>`;
  const t = g.today;
  const due = t.quests.length - t.done;
  const today = t.day || localKey(new Date());
  const streak = g.streak;
  const heat = Math.min(1, streak / 14);

  // Embers drift up from the bottom; a longer streak sends up more of them.
  const embers = Array.from({ length: 5 + Math.round(heat * 7) }, (_, i) =>
    `<i style="left:${(i * 37 + 11) % 100}%;--d:${5 + (i * 7) % 5}s;--w:-${(i * 13) % 9}s;--s:${2 + (i * 5) % 3}px;--x:${((i * 17) % 40) - 20}px"></i>`).join("");

  return `<section id="home-journey" class="wk-${leaderOf(today)}" style="--heat:${heat}">
    <div class="jr-stage">
      ${roofSceneHtml()}
      <div class="jr-glow" aria-hidden="true"></div>
      <div class="jr-embers" aria-hidden="true">${embers}</div>
      <div class="jr-rail">
        <button class="jr-tile" data-go="#/quests"><span class="jr-tile-ic">${ico("checklist")}</span><span>Daily quests</span>${due ? `<i class="jr-badge">${due}</i>` : ""}</button>
        <button class="jr-tile" data-act="home-workout"><span class="jr-tile-ic">${ico("dumbbell")}</span><span>Workout</span></button>
        <button class="jr-tile" data-go="#/progress"><span class="jr-tile-ic">${ico("chart")}</span><span>Progress</span></button>
        ${newsTileHtml()}
      </div>
      ${homeWeekHtml()}
    </div>
  </section>`;
}

/* ---------- tap a day: its workout and what was eaten ---------- */

const BRAIN_NAMES = { 4: "Sudoku 4×4", 6: "Sudoku 6×6", 9: "Sudoku 9×9", 12: "Memory match, 12 cards", 16: "Memory match, 16 cards", 101: "Spark Says", 102: "Hot Spots", 103: "Heat Merge", 104: "Mental Math", 105: "Stroop Test", 106: "Reaction Test", 107: "Word Scramble" };
const brainName = (size) => BRAIN_NAMES[size] || "Brain break";
const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;

async function openDaySheet(day, tab = "workout") {
  let dlg = $("#day-sheet");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "day-sheet";
    dlg.setAttribute("aria-label", "Day details");
    document.body.append(dlg);
    dlg.addEventListener("click", (e) => {
      const go = e.target.closest("[data-go], [data-meal-day], [data-sess], [data-social]");
      if (go?.dataset.mealDay) mealDay = go.dataset.mealDay;
      if (go?.dataset.go) location.hash = go.dataset.go;
      const t = e.target.closest("[data-ds-tab]");
      if (t) {
        for (const b of dlg.querySelectorAll("[data-ds-tab]")) b.setAttribute("aria-selected", String(b === t));
        for (const p of dlg.querySelectorAll("[data-ds-pane]")) p.hidden = p.dataset.dsPane !== t.dataset.dsTab;
        return;
      }
      if (go || e.target.closest("[data-close]") || e.target === dlg) dlg.close();
    });
  }
  const today = localKey(new Date());
  const date = keyToDate(day);
  const head = `<div class="ds-head"><div><small>${day === today ? "Today" : day === addDay(today, 1) ? "Tomorrow" : date.toLocaleDateString("en-US", { weekday: "long" })}</small>
    <h3>${date.toLocaleDateString("en-US", { month: "long", day: "numeric" })}</h3></div><button type="button" class="icon-btn" data-close aria-label="Close">✕</button></div>`;
  dlg.innerHTML = `${head}<span class="skel skel-panel"></span>`;
  dlg.showModal();

  const future = day > today;
  const [wres, mres, pres] = await Promise.all([
    future ? null : api(`workouts?day=${encodeURIComponent(day)}`).catch(() => null),
    future ? null : api(`meals?day=${encodeURIComponent(day)}`).catch(() => null),
    future ? null : api(`puzzles?day=${encodeURIComponent(day)}`).catch(() => null),
  ]);
  if (!dlg.open) return;
  const w = wres?.workout || null;
  const items = mres?.items || [];
  const plan = activePlan();
  const planDay = plan?.days.find((d) => d.weekday === date.getDay());

  // Workout
  let workout;
  if (w) {
    const prs = w.exercises.filter((e) => e.pr).length;
    workout = `<section class="ds-sec"><h4>${ico("fire")} ${esc(workoutTitle(w))}${prs ? ` <em class="set-win pr">${prs} PR${prs === 1 ? "" : "s"}</em>` : ""}</h4>
      <div class="ds-stats"><div><b>${w.exercises.length}</b><small>exercises</small></div><div><b>${w.sets}</b><small>sets</small></div><div><b>${w.minutes ?? "–"}</b><small>min</small></div></div>
      <ul class="ds-list">${w.exercises.map((e) => `<li><b>${esc(e.name)}</b><span>${e.sets} ${e.kind === "cardio" ? "entr" + (e.sets === 1 ? "y" : "ies") : "set" + (e.sets === 1 ? "" : "s")} · ${esc(setText(e.best))}</span>${e.pr ? `<em class="set-win pr">PR</em>` : ""}</li>`).join("")}</ul>
      <button type="button" class="ds-link" data-go="#/summary/${day}">Full workout summary ›</button></section>`;
  } else {
    const planned = planDay ? `Planned: <b>${esc(planDay.name)}</b> · ${planDay.exercises.length} exercise${planDay.exercises.length === 1 ? "" : "s"}` : plan ? "Rest day. Recovery counts too." : future ? "Nothing planned yet." : "No workout logged.";
    const cta = day === today && !session ? `<div class="ds-cta">${homeFirstButtonHtml(exercises.filter((x) => x.lastDay).sort((a, b) => b.lastDay.localeCompare(a.lastDay))[0])}</div>` : "";
    workout = `<section class="ds-sec"><h4>${ico("dumbbell")} Workout</h4><p class="ds-empty">${planned}</p>${cta}</section>`;
  }

  // Food
  let food;
  if (items.length) {
    const sum = (k) => items.reduce((n, it) => n + (Number(it[k]) || 0), 0);
    const kcal = sum("kcal");
    const goal = userGoals?.kcal;
    food = `<section class="ds-sec"><h4>${ico("salad")} Food</h4>
      <div class="ds-kcal"><b>${fmtNumber(kcal)}</b><span>${goal ? `of ${fmtNumber(goal)} kcal` : "kcal"}</span></div>
      ${goal ? `<span class="ds-bar"><i style="width:${Math.min(100, (kcal / goal) * 100)}%"></i></span>` : ""}
      <div class="ds-macros"><span><b>${fmtNumber(sum("protein"))}g</b> protein</span><span><b>${fmtNumber(sum("carbs"))}g</b> carbs</span><span><b>${fmtNumber(sum("fat"))}g</b> fat</span></div>
      ${Object.entries(MEAL_NAMES).map(([m, label]) => {
        const its = items.filter((it) => it.meal === m);
        return its.length ? `<div class="ds-meal"><h5>${label}<span>${fmtNumber(its.reduce((n, it) => n + (Number(it.kcal) || 0), 0))} kcal</span></h5>
          <ul class="ds-list">${its.map((it) => `<li><b>${esc(it.name)}</b><span>${fmtNumber(it.kcal || 0)} kcal</span></li>`).join("")}</ul></div>` : "";
      }).join("")}
      <button type="button" class="ds-link" data-meal-day="${day}" data-go="#/meals">Open in Meals ›</button></section>`;
  } else {
    food = `<section class="ds-sec"><h4>${ico("salad")} Food</h4><p class="ds-empty">${future ? "Nothing logged yet." : "No food logged."}</p>
      ${future ? "" : `<button type="button" class="ds-link" data-meal-day="${day}" data-go="#/meals">${day === today ? "Log food" : "Add food for this day"} ›</button>`}</section>`;
  }
  // Brain breaks
  const solves = pres?.solves || [];
  let brain;
  if (solves.length) {
    const secs = solves.reduce((n, x) => n + x.seconds, 0);
    brain = `<section class="ds-sec"><h4>${ico("sudoku")} Brain breaks</h4>
      <div class="ds-stats"><div><b>${solves.length}</b><small>break${solves.length === 1 ? "" : "s"}</small></div><div><b>${clock(secs)}</b><small>total time</small></div><div><b>${solves.reduce((n, x) => n + (x.mistakes || 0), 0)}</b><small>mistakes</small></div></div>
      <ul class="ds-list">${solves.map((x) => `<li><b>${esc(brainName(x.size))}</b><span>${clock(x.seconds)}${x.mistakes ? ` · ${x.mistakes} mistake${x.mistakes === 1 ? "" : "s"}` : " · clean"}</span></li>`).join("")}</ul>
      ${day === today ? `<button type="button" class="ds-link" data-go="#/brain">Play another ›</button>` : ""}</section>`;
  } else {
    brain = `<section class="ds-sec"><h4>${ico("sudoku")} Brain breaks</h4><p class="ds-empty">${future ? "Nothing yet." : "No brain break this day."}</p>
      ${day === today ? `<button type="button" class="ds-link" data-go="#/brain">Take a brain break ›</button>` : ""}</section>`;
  }
  const tabs = `<div class="ds-tabs" role="tablist">
    <button type="button" role="tab" data-ds-tab="workout" aria-selected="${tab === "workout"}">${ico("dumbbell")} Workout</button>
    <button type="button" role="tab" data-ds-tab="food" aria-selected="${tab === "food"}">${ico("salad")} Food log</button>
    <button type="button" role="tab" data-ds-tab="brain" aria-selected="${tab === "brain"}">${ico("sudoku")} Brain</button></div>`;
  const pane = (name, html) => html.replace("<section ", `<section data-ds-pane="${name}"${tab === name ? "" : " hidden"} `);
  dlg.innerHTML = head + tabs + pane("workout", workout) + pane("food", food) + pane("brain", brain);
}

/* ---------- the day's first open: today's quests in a modal ---------- */
// Once a day for each person on this device: when the app opens, or comes back to the front on a
// new day. It stays out of the way mid-workout, during setup and on links to somewhere specific.

let healingAsked = false; // once a visit, so closing the check-in without answering doesn't loop
const DAILY_SEEN_KEY = "torchrep-daily-quests";
// The reveal: the first quest lands after the title, then one every step. style.css reads both.
const DAILY_FIRST_MS = 650;
const DAILY_STEP_MS = 500;

// Returns true when the modal is showing or waiting its turn; onClose then runs after it closes.
function showDailyQuests(onClose) {
  const t = game?.today;
  const today = localKey(new Date());
  if (!user || user.viewAs || t?.day !== today || !t.quests.length) return false;
  // Something still healing: the flame asks how it's going first, so the quests never land on someone who's hurting.
  if (needsHealingCheck() && !healingAsked && session?.day !== today && !["coach", "share", "squad"].includes(current?.view) && !document.querySelector("dialog[open]")) {
    healingAsked = true;
    openShuffle("check", () => showDailyQuests(onClose) || onClose?.());
    return true;
  }
  const key = `${DAILY_SEEN_KEY}:${user.id}`;
  try { if (localStorage.getItem(key) === today) return false; } catch { return false; } // storage blocked: rather never than every time
  if (session?.day === today || ["coach", "share", "squad"].includes(current?.view)) return false; // next time
  const seen = () => { try { localStorage.setItem(key, today); } catch { /* storage blocked */ } };
  if (current?.view === "quests") { seen(); return false; } // they're already looking at them
  // Something else is up (a level up, say): wait for it to close.
  const other = document.querySelector("dialog[open]");
  if (other) {
    if (other.id !== "daily-quests") other.addEventListener("close", () => setTimeout(() => showDailyQuests(onClose) || onClose?.()), { once: true });
    return true;
  }
  let dlg = $("#daily-quests");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "daily-quests";
    dlg.className = "rest-dlg daily-dlg";
    dlg.setAttribute("aria-labelledby", "daily-title");
    document.body.append(dlg);
    dlg.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-daily]");
      if (!btn && e.target !== dlg) return; // a tap outside the card closes it too
      leaveDaily(dlg, () => { if (btn?.dataset.daily === "open") location.hash = "#/quests"; });
    });
  }
  const done = t.done === t.quests.length;
  dlg.innerHTML = `
    <div class="rest-card" style="--first:${DAILY_FIRST_MS}ms;--step:${DAILY_STEP_MS}ms;--n:${t.quests.length}">
      <div class="rest-head"><span class="daily-rays" aria-hidden="true"></span>${idleSprite(t.quests.find((q) => !q.done)?.who || "torch", { small: true, cls: "rest-art" })}</div>
      <p class="rest-k">${t.restDay ? "Rest day" : t.planDay ? esc(t.planDay) : "Today"}</p>
      <h2 id="daily-title">Daily quests</h2>
      <p class="rest-sub">${done ? "All done already. Nice work!" : `Finish all ${t.quests.length} for a <b>+50 XP</b> bonus`}</p>
      <div class="quest-list">${t.quests.map((q, i) => `<div class="daily-q" style="--i:${i};--qc:${QUEST_COLOR[q.who]}">${questRow(q, { go: false })}</div>`).join("")}</div>
      <button type="button" class="primary" data-daily="close">Let's go!</button>
      <button type="button" class="ghost" data-daily="open">Open quests</button>
    </div>`;
  if (onClose) dlg.addEventListener("close", onClose, { once: true });
  seen();
  dlg.showModal();
  // A burst of flame as each quest lands.
  const run = (dlg.run = (dlg.run || 0) + 1);
  dlg.querySelectorAll(".daily-q img").forEach((img, i) => setTimeout(() => {
    if (!dlg.open || dlg.run !== run) return;
    const r = img.getBoundingClientRect();
    flameBurst(r.left + r.width / 2, r.top + r.height / 2);
  }, DAILY_FIRST_MS + i * DAILY_STEP_MS + 250));
  return true;
}

// The way out: the card gives a little hop, then drops away as the screen behind fades back in.
function leaveDaily(dlg, then) {
  if (dlg.leaving) return; // a second tap while it's going
  const finish = (anims = []) => {
    dlg.leaving = false;
    dlg.close();
    anims.forEach((a) => a.cancel()); // so it opens as normal next time
    then();
  };
  if (!motionOK()) return finish();
  dlg.leaving = true;
  const anims = [
    dlg.querySelector(".rest-card").animate([
      { transform: "none", opacity: 1, easing: EASE_OUT },
      { transform: "translateY(-12px) scale(1.02)", opacity: 1, offset: 0.3, easing: "cubic-bezier(.5,0,.75,0)" },
      { transform: "translateY(70px) scale(.92)", opacity: 0 },
    ], { duration: 380, fill: "forwards" }),
    dlg.animate([{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], { duration: 420, easing: "ease-in-out", fill: "forwards" }),
  ];
  Promise.all(anims.map((a) => a.finished)).then(() => finish(anims), () => finish(anims));
}

// Left open overnight: coming back on a new day brings the new quests.
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible" || !user || !game || game.today.day === localKey(new Date())) return;
  await loadGame();
  if (current?.view === "quests") drawQuests();
  else refreshHomeGame();
  showDailyQuests();
});

/* ---------- the Daily Quest screen ---------- */

async function renderQuests() {
  if (!game) {
    app.innerHTML = `<span class="skel skel-panel"></span>`.repeat(2);
    await loadGame();
    if (current?.view !== "quests") return;
  }
  drawQuests();
}

// The order today's quests got finished in, kept on this device so the last one finished can be
// told apart later (the server only knows what's done, not when). Quests already done the first time
// today's state is seen (before this device was watching) have no known time, so they aren't ordered;
// un-doing one drops it, and finishing it again puts it last.
const QUEST_ORDER_KEY = "torchrep-quest-order";
function questRecord(day) {
  try {
    const rec = JSON.parse(localStorage.getItem(QUEST_ORDER_KEY) || "null");
    if (rec?.day === day) return rec;
  } catch { /* none */ }
  return null;
}
const questOrder = (day) => questRecord(day)?.ids || [];
function noteQuestOrder(g) {
  const t = g?.today;
  if (!t) return;
  const doneNow = t.quests.filter((q) => q.done).map((q) => q.id);
  const rec = questRecord(t.day) || { day: t.day, ids: [], base: doneNow };
  rec.base = rec.base.filter((id) => doneNow.includes(id));
  rec.ids = rec.ids.filter((id) => doneNow.includes(id));
  for (const id of doneNow) if (!rec.base.includes(id) && !rec.ids.includes(id)) rec.ids.push(id);
  try { localStorage.setItem(QUEST_ORDER_KEY, JSON.stringify(rec)); } catch { /* storage blocked */ }
}

// Who gets the spotlight when every quest is done: the flame with the most of the day's quests
// (Sizzle with 2 of the 3 means Sizzle). When each has one, the flame whose quest was finished last.
function leadFlame(quests, day) {
  const count = {};
  for (const q of quests) count[q.who] = (count[q.who] || 0) + 1;
  const most = Math.max(0, ...Object.values(count));
  const order = questOrder(day);
  const contenders = quests.filter((q) => count[q.who] === most);
  const lead = contenders.reduce((best, q) => (order.indexOf(q.id) > order.indexOf(best.id) ? q : best), contenders[0])?.who;
  return ["torch", "sizzle", "ember", "spark"].includes(lead) ? lead : "torch";
}

function drawQuests() {
  const g = game;
  if (!g) {
    app.innerHTML = `${closeBar()}<header class="page-head"><h1>Daily Quest</h1></header>${emptyHero("Quests couldn't load. Check your connection and try again.", "torch-confused")}`;
    return;
  }
  const t = g.today;
  const all = t.done === t.quests.length;
  const host = all ? leadFlame(t.quests, t.day) : t.quests.find((q) => !q.done)?.who || "torch";
  app.innerHTML = `
    ${closeBar()}
    <section class="quest-hero">
      <div class="quest-art">${idleSprite(host)}</div>
      <div class="quest-card">
        <span class="duo-kicker">${t.restDay ? "Rest day" : t.planDay ? esc(t.planDay) : "Today"}</span>
        <h1>Daily Quest</h1>
        <p>${all ? "All done. See you tomorrow!" : "Finish all 3 for a <b>+50 XP</b> bonus"}</p>
        ${g.injury ? `<p class="quest-heal">${ico("fire")}<span><b>Recovery mode</b>Your workouts avoid your ${esc(listOf(g.injury.labels))}, and you're earning an honorary star each day.</span></p>` : ""}
        <div class="quest-list">${t.quests.map(questRow).join("")}</div>
      </div>
    </section>
    <section class="quest-stats">
      <div class="qs-card">
        <span class="lvl-badge big">${g.level}</span>
        <div><b>Level ${g.level}</b><small>${esc(g.title)}</small><span class="lvl-bar"><i style="width:${(g.into / g.need) * 100}%"></i></span><small>${g.need - g.into} XP to Level ${g.level + 1}</small></div>
      </div>
      <div class="qs-card">
        <span class="qs-flame" aria-hidden="true">${ico("fire")}</span>
        <div><b>${g.streak}-day streak</b><small>${streakHint(g)}</small></div>
      </div>
    </section>
    <h2 class="duo-h2">Today's XP <span class="qs-total">+${fmtNumber(t.xp)}</span></h2>
    ${t.lines.length
      ? `<div class="xp-lines">${t.lines.map((l) => `<div><span>${esc(l.label)}</span><b>+${l.xp}</b></div>`).join("")}</div>`
      : `<p class="muted">Log a set, a meal, some water or a brain break to start earning.</p>`}
    <h2 class="duo-h2">This week</h2>
    <div class="xp-week">${xpWeekHtml(g.week)}</div>`;
}

function streakHint(g) {
  if (g.today.restDay) return "Rest day: it's safe without a workout";
  if (g.todayCounts) return "Today counts. Nice!";
  return g.today.plan ? "Train today to keep it going" : "Finish any quest today to keep it going";
}

function questRow(q, { go: withGo = true } = {}) {
  const go = {
    plan: q.next ? `<button class="quest-go" data-go="#/exercise/${q.next}">Go</button>` : "",
    workout: `<button class="quest-go" data-go="#/workouts">Go</button>`,
    protein: `<button class="quest-go" data-go="#/meals">Go</button>`,
    meals: `<button class="quest-go" data-go="#/meals">Go</button>`,
    water: `<button class="quest-go" data-game="water-add">+1 glass</button>`,
    mind: `<button class="quest-go" data-act="open-sudoku">Play</button>`,
    move: `<button class="quest-go" data-act="home-cardio">Go</button>`,
  }[q.id];
  return `<div class="quest${q.done ? " done" : ""}" style="--qc:${QUEST_COLOR[q.who]}">
    <img src="${QUEST_FACE[q.who]}" width="34" height="34" alt="">
    <div class="quest-main"><b>${esc(q.title)}</b>
      <span class="quest-bar"><i style="width:${pct(q) * 100}%"></i></span>
      <small>${esc(questLeft(q))}</small>
      ${withGo && !q.done && (q.id === "plan" || q.id === "workout") && game?.today?.canSwap ? `<button type="button" class="quest-shuffle" data-game="swap-quest"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg> Can't train? Shuffle</button>` : ""}</div>
    ${q.done ? `<span class="q-check big">✓</span>` : (withGo && go) || ""}
  </div>`;
}

function xpWeekHtml(week) {
  const top = Math.max(50, ...week.map((d) => d.xp));
  const today = localKey(new Date());
  return week.map((d) => `<div class="xw${d.day === today ? " today" : ""}">
      <span class="xw-n">${d.xp || ""}</span>
      <span class="xw-bar"><i style="height:${(d.xp / top) * 100}%"></i></span>
      <span class="xw-d">${keyToDate(d.day).toLocaleDateString("en-US", { weekday: "narrow" })}</span>
    </div>`).join("");
}

/* ---------- water (Sizzle) ---------- */

let waterDay = null;
let water = { glasses: 0, goal: 8 };

// A glass is 8 US fluid ounces.
const GLASS_FLOZ = 8, GLASS_ML = 236.588;
const glassMl = (n) => Math.round(n * GLASS_ML).toLocaleString("en-US");

async function drawWater(day) {
  const box = $("#water-row");
  if (!box) return;
  if (waterDay !== day) {
    waterDay = day;
    box.innerHTML = waterHtml({ glasses: 0, goal: water.goal }, true);
    try {
      const w = await api(`water?day=${day}`);
      if (waterDay !== day) return;
      water = w;
    } catch {
      return;
    }
  }
  box.innerHTML = waterHtml(water);
}

function waterHtml(w, loading = false) {
  const cups = Math.max(w.goal, w.glasses);
  return `<div class="water-head"><img src="/squad/sizzle-delighted.webp" width="26" height="26" alt=""><b>Water</b>
      <span>${loading ? "" : `${w.glasses} of ${w.goal} glasses<small>${w.glasses * GLASS_FLOZ} of ${w.goal * GLASS_FLOZ} fl oz · ${glassMl(w.glasses)} of ${glassMl(w.goal)} ml</small>`}</span></div>
    <div class="water-cups" role="group" aria-label="Glasses of water">
      ${Array.from({ length: cups }, (_, i) => `<button type="button" class="cup${i < w.glasses ? " full" : ""}" data-game="water-set" data-n="${i + 1}" aria-label="${i + 1} glass${i ? "es" : ""}" aria-pressed="${i < w.glasses}"><i></i></button>`).join("")}
      <button type="button" class="cup add" data-game="water-add" aria-label="Add a glass">+</button>
    </div>`;
}

// A quiet nod for a drink: the new glass pours in, the amount drifts up and the phone taps once.
function sip(added, from) {
  try { navigator.vibrate?.(12); } catch { /* no vibration */ }
  if (!motionOK()) return;
  const cups = [...document.querySelectorAll("#water-row .cup.full")].slice(-added);
  cups.forEach((c, i) => { c.style.animationDelay = `${i * 60}ms`; c.classList.add("pour"); });
  const r = cups.at(-1)?.getBoundingClientRect() || from;
  if (!r) return;
  const el = document.createElement("span");
  el.className = "sip";
  el.setAttribute("aria-hidden", "true");
  el.textContent = `+${added * GLASS_FLOZ} fl oz`;
  el.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top}px`;
  document.body.append(el);
  setTimeout(() => el.remove(), 900);
}

async function setWater(day, glasses, from) {
  const prev = water.glasses;
  water = { ...water, glasses: Math.max(0, Math.min(40, glasses)) };
  if ($("#water-row") && waterDay === day) $("#water-row").innerHTML = waterHtml(water);
  if (water.glasses > prev) sip(water.glasses - prev, from);
  try {
    water = await api("water", { method: "PUT", body: { day, glasses: water.glasses } });
    if (prev < water.goal && water.glasses >= water.goal && day === localKey(new Date())) squadSmall({ moment: "sizzle/water", essential: true });
  } catch (e) {
    water = { ...water, glasses: prev };
    if ($("#water-row")) $("#water-row").innerHTML = waterHtml(water);
  }
}

document.addEventListener("click", async (ev) => {
  const btn = ev.target.closest("[data-game]");
  if (!btn) return;
  const today = localKey(new Date());
  if (btn.dataset.game === "water-set") {
    const n = Number(btn.dataset.n);
    // Tapping the last full glass empties it, so a mis-tap is easy to undo.
    const day = waterDay || today;
    setWater(day, n === water.glasses ? n - 1 : n);
  } else if (btn.dataset.game === "swap-quest") {
    openShuffle();
  } else if (btn.dataset.game === "water-add") {
    if (current?.view === "quests") {
      // From the quest screen it's always today.
      if (waterDay !== today) {
        waterDay = today;
        water = game?.water || water;
      }
      btn.disabled = true;
    }
    await setWater(waterDay || today, water.glasses + 1, btn.getBoundingClientRect());
  }
});


/* ---------- Firekeepers (rest days) ---------- */
// Two days in a row with a brain break, a meal or a guided workout earns a Firekeeper. A full-screen moment hands it
// over, and it can light a coin that missed (keeping the streak) right there or later from that coin's menu.

let restChecked = null;
async function checkRestEarned() {
  const today = localKey(new Date());
  const yesterday = addDay(today, -1);
  const pending = (() => { try { return localStorage.getItem("tr-rest-pending") === today; } catch { return false; } })();
  if (!pending && restChecked !== today + (journeyFeats[today] || "") && journeyFeats[today] && journeyFeats[yesterday]) {
    restChecked = today + journeyFeats[today];
    try {
      const r = await api("game/rest", { body: { action: "earn", today } });
      journeyRest.tokens = r.tokens;
      if (r.earned) { try { localStorage.setItem("tr-rest-pending", today); } catch { /* shows this visit only */ } waitToCelebrateRest(today); }
    } catch { /* it is extra: it tries again next time */ }
  } else if (pending) waitToCelebrateRest(today);
}

let restWait = null;
function waitToCelebrateRest(today) {
  clearInterval(restWait);
  let calm = 0;
  restWait = setInterval(() => {
    if (!document.querySelector(".home-shell")) { clearInterval(restWait); return; } // gone from Home: it waits for the next visit
    calm = homeQuiet() ? calm + 1 : 0;
    if (calm < 2) return;
    clearInterval(restWait);
    try { localStorage.removeItem("tr-rest-pending"); } catch { /* ignore */ }
    celebrateRest(today);
  }, 500);
}

// Past days (last week) that missed and could take a Firekeeper.
function restCandidates(today) {
  const plan = activePlan();
  const out = [];
  for (let o = -1; o >= -7; o--) {
    const day = addDay(today, o);
    const planned = plan && !plan.days.some((d) => d.weekday === keyToDate(day).getDay());
    if (coinEarned(day) || journeyRest.days.has(day) || planned) continue;
    out.push(day);
  }
  return out;
}

function celebrateRest(today) {
  const motion = motionOK();
  let dlg = $("#rest-cele");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "rest-cele";
    dlg.className = "levelup rest-cele";
    dlg.setAttribute("aria-label", "Firekeeper earned");
    document.body.append(dlg);
    dlg.addEventListener("click", (e) => { if (e.target.closest("[data-rest-close]")) dlg.close(); });
  }
  const missed = restCandidates(today).length;
  dlg.innerHTML = `
    <div class="lu-rays" aria-hidden="true"></div>
    <div class="lu-glow" aria-hidden="true"></div>
    <div class="lu-body">
      <p class="lu-stamp">Firekeeper earned!</p>
      <div class="rest-orb" aria-hidden="true">${fk("flame")}</div>
      <p class="lu-title">Two days in a row</p>
      <p class="lu-line">A Firekeeper guards your streak. Keep it for if you ever need it: miss a day and it can light that coin back up.</p>
      <p class="rest-ask">${missed ? "Tap a missed coin on the trail any time you want to use it." : "It's saved. Use it from a missed coin's menu whenever you need to."}</p>
      <div class="lu-actions"><button type="button" class="primary lu-go" data-rest-close>Got it</button></div>
    </div>`;
  dlg.showModal();
  try { navigator.vibrate?.([60, 40, 120]); } catch { /* no vibration */ }
  if (motion) [[0.5, 0.3], [0.2, 0.2], [0.8, 0.22]].forEach(([x, y], i) => setTimeout(() => dlg.open && flameBurst(innerWidth * x, innerHeight * y), 300 + i * 200));
}

/* ---------- igniting a missed coin ---------- */
// Tap a missed coin, choose "Ignite this coin": the view zooms in on that coin and asks. On yes, the Firekeeper comes up and
// has to be held down: flames and motes go off in the week's colors, the screen flashes, and the ignited coin is revealed.

const IGNITE_HOLD_MS = 2600;

function openIgnite(day, from) {
  if (!from || $("#ignite")) return;
  const motion = motionOK();
  const rect = from.getBoundingClientRect();
  const label = keyToDate(day).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
  const dlg = document.createElement("dialog");
  dlg.id = "ignite";
  dlg.className = `ignite-dlg wk-${leaderOf(day)}`;
  dlg.setAttribute("aria-label", `Ignite ${label}`);
  const tongues = Array.from({ length: 11 }, (_, k) => `<i style="--k:${k};--x:${(k - 5) * 17}px;--d:${0.7 + (k * 7 % 5) * 0.13}s;--s:${0.7 + (k * 3 % 4) * 0.18}"></i>`).join("");
  const motes = Array.from({ length: 56 }, (_, k) => `<b style="--x:${(k * 37) % 100}%;--y:${10 + (k * 23) % 55}%;--th:${((k * 11) % 40) / 50};"><i style="--s:${9 + (k * 3) % 12}px;--dx:${((k * 19) % 70) - 35}px;--r:${110 + (k * 29) % 160}px;--d:${2.2 + (k * 7) % 6 * 0.4}s;--w:-${(k * 5) % 11 * 0.3}s"></i></b>`).join("");
  dlg.innerHTML = `
    <div class="ig-stage">
      <div class="ig-coin" aria-hidden="true">
        <img class="ig-gray" src="/journey/coin-silver.webp" width="400" height="400" alt="" draggable="false">
        <img class="ig-lit" src="/journey/coin-${leaderOf(day)}.webp" width="400" height="400" alt="" draggable="false">
        <svg class="ig-ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46" pathLength="100"/></svg>
      </div>
      <button type="button" class="ig-fk" aria-label="Hold the Firekeeper to ignite ${esc(label)}" disabled>${fk("flame")}</button>
      <div class="ig-fire" aria-hidden="true">${tongues}</div>
      <div class="ig-motes" aria-hidden="true">${motes}</div>
    </div>
    <div class="ig-card" role="group">
      <p class="ig-kicker">${esc(label)}</p>
      <h3 class="ig-title">Ignite this coin?</h3>
      <p class="ig-sub">Use a Firekeeper to light it up and keep your streak going. You have ${journeyRest.tokens}.</p>
      <div class="ig-actions"><button type="button" class="primary" data-ig="yes">Yes, ignite it</button><button type="button" class="ghost" data-ig="no">Not now</button></div>
    </div>`;
  document.body.append(dlg);
  const stage = dlg.querySelector(".ig-stage");
  const coin = dlg.querySelector(".ig-coin");
  const keeper = dlg.querySelector(".ig-fk");
  const card = dlg.querySelector(".ig-card");
  const node = from.closest(".jr-node");
  const coinPx = 78;
  const zoom = Math.min(3.2, (innerWidth * 0.6) / coinPx);
  stage.style.setProperty("--z", zoom);
  dlg.showModal();
  node?.classList.add("ig-hide"); // the real coin is the one on screen now

  // Zoom: the coin starts where it sits on the trail and grows to the middle of the screen.
  const to = stage.getBoundingClientRect();
  const dx = rect.left + rect.width / 2 - (to.left + to.width / 2);
  const dy = rect.top + rect.height / 2 - (to.top + to.height / 2);
  const from0 = (coinPx * 1) / (coinPx * zoom);
  if (motion) {
    stage.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${from0})` }, { transform: "none" }], { duration: 520, easing: "cubic-bezier(.2,.9,.25,1.05)" });
    card.animate([{ opacity: 0, transform: "translateY(18px)" }, { opacity: 1, transform: "none" }], { duration: 380, delay: 380, easing: "ease-out", fill: "backwards" });
  }

  let closed = false;
  const end = (ignited) => {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf);
    node?.classList.remove("ig-hide");
    dlg.close();
    dlg.remove();
    if (ignited) { refreshHomeGame(); loadGame(); igniteCoin(day); }
  };
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); if (!busy) end(false); });

  // Stage two: hold the coin.
  let p = 0, last = 0, holding = false, raf = 0, busy = false, done = false, buzz = 0, buzzed = 0;
  const paint = () => {
    stage.style.setProperty("--p", p.toFixed(3));
  };
  const frame = (t) => {
    const dt = Math.min(100, t - (last || t));
    last = t;
    p = holding ? Math.min(1, p + dt / IGNITE_HOLD_MS) : Math.max(0, p - dt / (IGNITE_HOLD_MS * 0.45)); // lets go: the fire dies down faster than it grew
    paint();
    if (holding && (buzz = Math.floor(p * 8)) !== buzzed) { buzzed = buzz; try { navigator.vibrate?.(8); } catch { /* none */ } }
    if (p >= 1 && !done) { finish(); return; }
    raf = holding || p > 0 ? requestAnimationFrame(frame) : 0;
  };
  const press = (e) => {
    if (done || busy) return;
    e.preventDefault();
    try { keeper.setPointerCapture(e.pointerId); } catch { /* keys have no pointer */ } // a finger that drifts a little keeps holding
    holding = true;
    stage.classList.add("holding");
    if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
  };
  const release = () => { holding = false; stage.classList.remove("holding"); };
  const finish = async () => {
    done = true;
    busy = true;
    holding = false;
    stage.classList.remove("holding");
    stage.classList.add("peak"); // the flames flare as the Firekeeper goes off
    try {
      const r = await api("game/rest", { body: { action: "apply", today: localKey(new Date()), day } });
      journeyRest.tokens = r.tokens;
      journeyRest.days.add(day);
    } catch (err) {
      done = false; busy = false; p = 0; paint(); stage.classList.remove("peak");
      toast(err?.message && err.message !== "Request failed." ? err.message : "Couldn't use the Firekeeper. Try again.");
      return;
    }
    keeper.disabled = true;
    try { navigator.vibrate?.([40, 30, 40, 30, 200]); } catch { /* none */ }
    if (motion) [[0.5, 0.35], [0.25, 0.3], [0.75, 0.3], [0.5, 0.2], [0.35, 0.5], [0.65, 0.5]].forEach(([x, y], i) => setTimeout(() => dlg.isConnected && flameBurst(innerWidth * x, innerHeight * y), i * 90));
    const reveal = () => {
      stage.classList.remove("peak");
      stage.classList.add("lit"); // the ignited coin, where the Firekeeper was
      card.innerHTML = `<p class="ig-kicker">${esc(label)}</p><h3 class="ig-title">Coin ignited!</h3><p class="ig-sub">Your streak is safe. That's what Firekeepers are for.</p>
        <div class="ig-actions"><button type="button" class="primary" data-ig="done">Back to the trail</button></div>`;
      card.animate?.([{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "none" }], { duration: 300, easing: "ease-out" });
      busy = false;
    };
    if (!motion) { reveal(); return; }
    // The screen goes white-hot, and the ignited coin is there when it clears.
    await new Promise((r) => setTimeout(r, 380));
    const flash = document.createElement("div");
    flash.className = "ig-flash";
    dlg.append(flash);
    const fa = flash.animate([{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.34 }, { opacity: 0 }], { duration: 1100, easing: "ease-out" });
    setTimeout(reveal, 330);
    fa.onfinish = () => flash.remove();
  };
  keeper.addEventListener("pointerdown", press);
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) keeper.addEventListener(ev, release);
  keeper.addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) press(e); });
  keeper.addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") release(); });
  keeper.addEventListener("contextmenu", (e) => e.preventDefault());

  dlg.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ig]")?.dataset.ig;
    if (b === "no" || b === "done") end(b === "done");
    if (b === "yes") {
      stage.classList.add("hold");
      keeper.disabled = false;
      card.innerHTML = `<p class="ig-kicker">${esc(label)}</p><h3 class="ig-title">Press and hold the Firekeeper</h3><p class="ig-sub">Keep your finger on it until it bursts into flame.</p>
        <div class="ig-actions"><button type="button" class="ghost" data-ig="no">Cancel</button></div>`;
      keeper.focus({ preventScroll: true });
    }
  });
}

// A short flare on the coin that just lit.
function igniteCoin(day) {
  setTimeout(() => document.querySelector(`.jr-coin[data-day="${day}"]`)?.closest(".jr-node")?.classList.add("ignite"), 120);
}


// "Earn a Firekeeper": what it takes, and where the person stands today.
function openRestHow() {
  let dlg = $("#rest-how");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "rest-how";
    dlg.className = "how-dlg";
    dlg.setAttribute("aria-label", "How to earn a Firekeeper");
    document.body.append(dlg);
    dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });
  }
  const today = localKey(new Date());
  const yesterday = addDay(today, -1);
  const done = (d) => !!journeyFeats[d];
  const row = (label, d) => `<li class="${done(d) ? "yes" : ""}"><span class="how-dot">${done(d) ? "✓" : ""}</span><b>${label}</b><small>${done(d) ? "done" : "not yet"}</small></li>`;
  dlg.innerHTML = `
    <div class="how-body">
      <span class="how-orb" aria-hidden="true">${fk("flame")}</span>
      <h3>Earn a Firekeeper</h3>
      <p>Do <b>any one</b> of these on <b>two days in a row</b>:</p>
      <ul class="how-acts"><li>${ico("dumbbell")}<span>Finish a guided workout</span></li><li>${ico("salad")}<span>Log a meal</span></li><li>${ico("sudoku")}<span>Complete a brain break</span></li></ul>
      <ul class="how-prog">${row("Yesterday", yesterday)}${row("Today", today)}</ul>
      ${done(today) && done(yesterday) ? `<p class="how-fine">Those two days already counted. A new pair of days earns the next one.</p>` : ""}
      <p class="how-fine">A Firekeeper lights up a coin you missed in the last 7 days and keeps your streak alive. You can hold up to ${REST_HOLD}.</p>
      <button type="button" class="primary" data-close>Got it</button>
    </div>`;
  dlg.showModal();
}
const REST_HOLD = 3;


/* ---------- platform news ---------- */
// Posts an admin broadcasts to introduce new features and fixes. The tile on Home's left appears only while
// one is live. An unseen post opens by itself once (when Home is quiet); after that it waits to be tapped.
let journeyNews = [];

async function loadNews() {
  try { journeyNews = (await api("news")).news || []; } catch { /* no news is fine */ }
}

function newsTileHtml() {
  if (!journeyNews.length) return "";
  const fresh = journeyNews.filter((n) => !n.seen).length;
  return `<button class="jr-tile jr-news" data-act="news-open" aria-label="What's new${fresh ? `, ${fresh} unread` : ""}"><span class="jr-tile-ic">${ico("party")}</span><span>What's new</span>${fresh ? `<i class="jr-badge jr-dot" aria-hidden="true"></i>` : ""}</button>`;
}

let newsWait = null;
function autoOpenNews() {
  clearInterval(newsWait);
  if (!journeyNews.some((n) => !n.seen)) return;
  let calm = 0;
  newsWait = setInterval(() => {
    if (!document.querySelector(".home-shell")) { clearInterval(newsWait); return; } // left Home: try again next visit
    calm = homeQuiet() ? calm + 1 : 0;
    if (calm < 4) return; // quiet for about two seconds
    clearInterval(newsWait);
    openNews();
  }, 500);
}

// Opening it, by itself or by hand, counts it as seen: it won't open on its own again.
function openNews() {
  if (!journeyNews.length) return;
  let dlg = $("#news-dlg");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "news-dlg";
    dlg.className = "how-dlg news-dlg";
    dlg.setAttribute("aria-label", "What's new in TorchRep");
    document.body.append(dlg);
    dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });
  }
  const unseen = journeyNews.filter((n) => !n.seen).map((n) => n.id);
  dlg.innerHTML = `
    <div class="how-body">
      <span class="how-orb" aria-hidden="true">${ico("party")}</span>
      <h3>What's new</h3>
      <div class="news-list">${journeyNews.map((n) => `
        <article class="news-post${n.seen ? "" : " fresh"}">
          <h4>${esc(n.title)}</h4>
          <p>${esc(n.body).replace(/\n/g, "<br>")}</p>
          <small>${new Date(n.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</small>
        </article>`).join("")}</div>
      <button type="button" class="primary" data-close>Got it</button>
    </div>`;
  dlg.showModal();
  if (unseen.length) {
    for (const n of journeyNews) n.seen = true;
    api("news/seen", { body: { ids: unseen } }).catch(() => {});
    const tile = $(".jr-news");
    if (tile) tile.outerHTML = newsTileHtml();
  }
}


/* ---------- the flames check in: shuffling a workout, and asking after an injury ---------- */

// Where it can hurt (the keys match AREAS in src/game.js).
const HURT_AREAS = [["neck", "Neck", "neck"], ["shoulder", "Shoulder", "shoulder"], ["elbow", "Elbow", "elbow"], ["wrist", "Wrist or hand", "wrist"], ["chest", "Chest", "chest"], ["upperback", "Upper back", "upper back"],
  ["lowerback", "Lower back", "lower back"], ["core", "Core", "core"], ["hip", "Hip", "hip"], ["thigh", "Quad or groin", "thigh"], ["hamstring", "Hamstring", "hamstring"], ["knee", "Knee", "knee"], ["calf", "Calf, ankle or foot", "calf"], ["other", "Somewhere else", "body"]];
const listOf = (words) => words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0] || "";

// A full-screen chat with one of the flames: they talk in bubbles, and what the person can say back
// is a row of quick replies. start "ask": they tapped Shuffle on a workout quest. start "check": a new day
// with something still healing. onDone runs when it closes, answered or not.
function openShuffle(start = "ask", onDone) {
  $("#shuffle-dlg")?.remove();
  const who = start === "check" ? "sizzle" : "torch";
  const dlg = document.createElement("dialog");
  dlg.id = "shuffle-dlg";
  dlg.className = "rest-dlg chat-dlg";
  dlg.setAttribute("aria-label", `Chat with ${IDLE_NAMES[who]}`);
  dlg.innerHTML = `
    <header class="chat-head"><span class="chat-face">${idleSprite(who, { small: true, cls: "chat-art" })}</span>
      <b>${IDLE_NAMES[who]}</b><button type="button" class="chat-x" data-chat="x" aria-label="Close">✕</button></header>
    <div class="chat-thread" aria-live="polite"></div>
    <div class="chat-replies"></div>`;
  document.body.append(dlg);
  const thread = dlg.querySelector(".chat-thread"), replies = dlg.querySelector(".chat-replies");
  const today = localKey(new Date());
  const wd = new Date().getDay();
  let open = true;
  dlg.addEventListener("close", () => { open = false; dlg.remove(); onDone?.(); }, { once: true });

  const wait = (ms) => new Promise((r) => setTimeout(r, motionOK() ? ms : 0));
  const scroll = () => thread.scrollTo({ top: thread.scrollHeight, behavior: motionOK() ? "smooth" : "auto" });
  const bubble = (cls, text) => {
    const row = document.createElement("div");
    const theirs = cls.startsWith("them");
    row.className = `chat-row ${theirs ? "them" : "me"}`;
    row.innerHTML = theirs ? `<img class="chat-av" src="${QUEST_FACE[who]}" width="32" height="32" alt="">` : "";
    const el = document.createElement("p");
    el.className = `chat-b ${cls}`;
    el.textContent = text;
    row.append(el);
    thread.append(row);
    scroll();
    return el;
  };
  // The flame talks: three dots, then each line.
  const say = async (...lines) => {
    for (const line of lines) {
      if (!open) return;
      const dots = bubble("them typing", "");
      dots.innerHTML = "<i></i><i></i><i></i>";
      await wait(Math.min(1100, 380 + line.length * 14));
      dots.className = "chat-b them";
      dots.textContent = line;
      scroll();
      await wait(180);
    }
  };
  const you = (text) => bubble("me", text);
  // Quick replies; resolves with the one tapped (and it lands in the thread as theirs).
  const ask = (options) => new Promise((resolve) => {
    replies.innerHTML = options.map(([id, label, kind]) => `<button type="button" class="chat-reply ${kind || ""}" data-reply="${id}">${esc(label)}</button>`).join("");
    replies.className = "chat-replies in";
    replies.onclick = (e) => {
      const b = e.target.closest("[data-reply]");
      if (!b) return;
      replies.onclick = null;
      replies.className = "chat-replies";
      replies.innerHTML = "";
      you(b.textContent);
      resolve(b.dataset.reply);
    };
  });
  // Where it hurts: tap as many as needed, then say so.
  const pickAreas = (from = HURT_AREAS, sendLabel = "That's it", phrase = (n) => `My ${listOf(n)}`) => new Promise((resolve) => {
    const picked = new Set();
    replies.innerHTML = `<div class="hurt-chips">${from.map(([k, label]) => `<button type="button" class="hurt-chip" data-area="${k}" aria-pressed="false">${label}</button>`).join("")}</div>
      <button type="button" class="chat-reply go" data-send disabled>${sendLabel}</button>`;
    replies.className = "chat-replies in tall";
    replies.onclick = (e) => {
      const chip = e.target.closest("[data-area]");
      if (chip) {
        const k = chip.dataset.area;
        picked.has(k) ? picked.delete(k) : picked.add(k);
        chip.classList.toggle("on", picked.has(k));
        chip.setAttribute("aria-pressed", picked.has(k));
        replies.querySelector("[data-send]").disabled = !picked.size;
        return;
      }
      if (!e.target.closest("[data-send]")) return;
      replies.onclick = null;
      replies.className = "chat-replies";
      replies.innerHTML = "";
      const names = from.filter(([k]) => picked.has(k)).map((a) => a[2]);
      you(phrase(names));
      resolve([...picked]);
    };
  });
  const bye = async () => { await ask([["x", "Thanks!", "go"]]); dlg.close(); };
  const refresh = async () => {
    await loadGame();
    if (current?.view === "quests") drawQuests();
    if (current?.view === "home") refreshHomeGame?.();
  };
  // Talks to the server; if it fails, the flame says so and the chat ends.
  const call = async (path, body) => {
    try { await api(path, { body: { day: today, ...body } }); await refresh(); return true; }
    catch (err) { await say(err.message || "Hmm, that didn't work. Try again in a bit."); await bye(); return false; }
  };
  const days = () => (activePlan()?.days || []).filter((d) => d.weekday !== wd && d.exercises?.length);

  const tellWhatHurts = async () => {
    const areas = await pickAreas();
    return (await call("game/injury", { areas })) ? areas : null;
  };
  // After an injury is on record: what's still possible today.
  const whatNow = async () => {
    const h = game?.injury, t = game?.today, mine = t?.quests.find((q) => q.id === "plan");
    const words = listOf(h?.labels || []);
    const avoid = new Set(h?.avoid || []);
    const safe = days().map((d) => ({ d, n: d.exercises.filter((e) => !avoid.has(e.exerciseId)).length })).filter((x) => x.n)
      .sort((x, y) => y.n / y.d.exercises.length - x.n / x.d.exercises.length).slice(0, 3);
    await say(`Got it. I'll keep anything that works your ${words} out of your workouts.`,
      "You're not in trouble. Your streak is safe, and you'll earn an honorary star every day while you heal.");
    const options = [];
    if (mine && !t.swapped) {
      await say(`Today's ${t.planDay} is already adjusted for it. Want to do that, switch days, or rest?`);
      options.push(["around", "I'll train around it", "go"]);
    } else {
      await say(safe.length ? "Nothing in today's plan is easy on that. Want to try a different day, or rest?" : "Nothing in your plan is easy on that right now. Want to just rest today?");
    }
    for (const { d, n } of safe) options.push([`day-${d.weekday}`, `${d.name}${n < d.exercises.length ? ` (${n} of ${d.exercises.length} exercises)` : ""}`, ""]);
    options.push(["off", "I'll rest today", options.length ? "" : "go"]);
    const a = await ask(options);
    if (a === "around") await say("Good plan. Go easy out there.");
    else if (a === "off") { if (!(await call("game/swap", { reason: "injury" }))) return; await say("Rest up. I'll be right here tomorrow."); }
    else {
      const wdN = Number(a.slice(4));
      if (!(await call("game/swap", { reason: "switch", mode: "day", weekday: wdN }))) return;
      await say("Done. I took out anything that could make it worse.");
    }
    await bye();
  };

  const run = async () => {
    if (start === "check") {
      const words = listOf(game?.injury?.labels || ["body"]);
      await say("Hey, it's me again.", `How's your ${words} today?`);
      const a = await ask([["still", "Still healing", "go"], ...(game?.injury?.areas.length > 1 ? [["better", "Some parts are better", ""]] : []), ["healed", "All of it's up to speed!", ""], ["more", "Something else hurts too", ""]]);
      if (a === "better") {
        await say("That's great! Tap whatever feels up to speed.");
        const now = HURT_AREAS.filter(([k]) => game.injury.areas.includes(k));
        const gone = await pickAreas(now, "Update", (n) => `My ${listOf(n)} ${n.length > 1 ? "are" : "is"} up to speed`);
        if (!(await call("game/injury-check", { status: "better", areas: gone }))) return;
        const left = game?.injury?.labels;
        await say(left?.length ? `Nice progress! I'll keep your ${listOf(left)} out of your workouts a little longer.` : "You're all the way back! Ease in, okay? Your body will thank you.");
      } else if (a === "healed") {
        if (!(await call("game/injury-check", { status: "healed" }))) return;
        toast("Welcome back!");
        await say("That's great news! Ease back in, okay? Your body will thank you.");
      } else if (a === "more") {
        await say("Oh no. What else is bothering you?");
        if (!(await tellWhatHurts())) return;
        await say("Thanks for telling me. I'll leave that out too. Hang in there.");
      } else {
        if (!(await call("game/injury-check", { status: "healing" }))) return;
        await say("Thanks for telling me. Take it easy. Your honorary star is on.");
      }
      return bye();
    }
    await say("Hey, I noticed you're skipping today's workout.", "Is everything okay?");
    const a = await ask([["hurt", "I'm hurt", "go"], ["switch", "All good, just mixing it up", ""], ["x", "Never mind", ""]]);
    if (a === "x") return dlg.close();
    if (a === "hurt") {
      await say("Oh no, I'm sorry. Thank you for telling me.", "Where does it hurt?");
      if (!(await tellWhatHurts())) return;
      return whatNow();
    }
    const dd = days();
    await say(dd.length ? "Love it. Want to swap in another workout day, or should I surprise you?" : "Love it. Want me to surprise you with something different?");
    let b = await ask([...(dd.length ? [["pick", "Pick another day", "go"]] : []), ["random", "Surprise me", dd.length ? "" : "go"]]);
    let body = { reason: "switch", mode: "random" };
    if (b === "pick") {
      await say("Which workout?");
      const c = await ask([...dd.map((d) => [`day-${d.weekday}`, `${DAY_LONG[d.weekday]}: ${d.name}`, ""]), ["random", "Surprise me instead", ""]]);
      if (c !== "random") body = { reason: "switch", mode: "day", weekday: Number(c.slice(4)) };
    }
    if (!(await call("game/swap", body))) return;
    await say(body.mode === "day" ? "Done. Have a great workout!" : "Done. I picked something different for you.");
    return bye();
  };

  dlg.addEventListener("click", (e) => { if (e.target.closest("[data-chat='x']")) dlg.close(); });
  dlg.showModal();
  run().catch(() => dlg.open && dlg.close());
}

// Before the day's quests: if something is still healing, the flame asks how it's going.
const needsHealingCheck = () => !!game?.injury && !game.injury.checked;
