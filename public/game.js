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

const pct = (q) => (q.goal ? Math.min(1, q.progress / q.goal) : 0);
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

const LOCK_GLYPH = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;
const HEAT = [[0, "Cold start"], [1, "Sparking"], [3, "Heating up"], [7, "On fire"], [14, "Blazing"], [30, "Inferno"]];
const heatName = (streak) => [...HEAT].reverse().find(([n]) => streak >= n)[1];
const STREAK_GOALS = [3, 7, 14, 30, 50, 100, 200, 365];

// The solid shapes stamped on the coins (they take the coin's mark color).
const PAUSE_GLYPH = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4.2" height="14" rx="1.6"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.6"/></svg>`;

// A tapped coin presses in and offers its day's workout and food log; tap away to let it back up.
const releaseCoins = () => document.querySelectorAll(".jr-node.pressed").forEach((n) => {
  n.classList.remove("pressed");
  n.querySelector(".jr-coin")?.setAttribute("aria-pressed", "false");
});
document.addEventListener("click", (e) => { if (!e.target.closest(".jr-node")) releaseCoins(); });

new Image().src = "/journey/coin-pressed.webp"; // ready for the first press

// Every calendar week (Sunday to Saturday) has its own flame as leader. They set that week's
// coin, ember and trail colors (.wk-* in style.css) and do the cheering, then the next one takes over.
const WEEK_LEADERS = ["torch", "sizzle", "ember", "blaze", "spark"];
const weekOf = (day) => { const [y, m, d] = day.split("-").map(Number); return Math.floor((Date.UTC(y, m - 1, d) / 864e5 + 4) / 7); }; // Sunday-start weeks
const leaderOf = (day) => WEEK_LEADERS[weekOf(day) % WEEK_LEADERS.length];

let journeyDays = null; // Set of YYYY-MM-DD with a workout logged

async function loadJourneyDays() {
  try {
    journeyDays = new Set((await api("progress")).days);
  } catch { /* the path just shows no lit days */ }
  refreshHomeGame();
}

const addDay = (key, n) => { const d = keyToDate(key); d.setDate(d.getDate() + n); return localKey(d); };

function refreshHomeGame() {
  if (current?.view) return;
  if ($("#home-today")) $("#home-today").outerHTML = homeTodayHtml();
  const old = $("#jr-map");
  const keep = old ? old.scrollTop : null;
  if ($("#home-journey")) $("#home-journey").outerHTML = homeJourneyHtml();
  centerJourney(keep);
}

// The path scrolls on its own. Open with Torch's stone in the middle; a redraw keeps where you were.
function centerJourney(keep) {
  const map = $("#jr-map");
  if (!map) return;
  if (keep != null) return void (map.scrollTop = keep);
  const me = map.querySelector(".jr-node.me");
  if (me) map.scrollTop = me.offsetTop - map.clientHeight / 2;
}

function homeJourneyHtml() {
  const g = game;
  if (!g || !journeyDays) return `<section id="home-journey"><span class="skel jr-skel"></span></section>`;
  const t = g.today;
  const due = t.quests.length - t.done;
  const today = t.day || localKey(new Date());
  const streak = g.streak;
  const heat = Math.min(1, streak / 14);
  const plan = activePlan();
  const restWd = plan ? (wd) => !plan.days.some((d) => d.weekday === wd) : () => false;
  const doneToday = journeyDays.has(today) || (!!plan && restWd(keyToDate(today).getDay())); // a planned rest day counts as done

  // Bottom to top: the last 30 days (scroll down for the older ones), today, three days ahead, then the next streak reward.
  const nodes = [];
  for (let o = -29; o <= 3; o++) {
    const day = addDay(today, o);
    const wd = keyToDate(day).getDay();
    const lit = journeyDays.has(day);
    const type = lit ? "lit" : o > 0 ? "ahead" : restWd(wd) && plan ? "rest" : o === 0 ? "today" : "missed";
    nodes.push({ day, o, type, lit, rest: !lit && !!plan && restWd(wd), leader: leaderOf(day), wkStart: wd === 0 });
  }
  const goal = STREAK_GOALS.find((m) => m > streak) ?? Math.ceil((streak + 1) / 100) * 100;
  nodes.push({ type: "chest", goal });
  // Torch waits on today until today's workout is done, then moves on to tomorrow.
  const me = nodes.findIndex((n) => n.o === (doneToday ? 1 : 0));
  nodes.forEach((n, i) => (n.me = i === me));

  const W = 360, GAP = 98, PAD = 60;
  const H = PAD * 2 + GAP * (nodes.length - 1);
  const XS = [66, 50, 70, 58, 36, 62, 30, 56]; // from the top down, % of width (the left rail sits above)
  const pts = nodes.map((_, i) => ({ x: Math.round((XS[(nodes.length - 1 - i) % XS.length] / 100) * W), y: H - PAD - i * GAP }));
  const seg = (a, b) => { const m = (a.y + b.y) / 2; return `M${a.x} ${a.y} C${a.x} ${m} ${b.x} ${m} ${b.x} ${b.y}`; };
  const all = pts.slice(1).map((p, i) => seg(pts[i], p)).join(" ");
  // A segment burns when the stone it leaves is lit (or rest) and the one it reaches is lit or where Torch stands.
  const warm = (n) => n.lit || n.rest;
  const hot = pts.slice(1).map((p, i) => (warm(nodes[i]) && (warm(nodes[i + 1]) || nodes[i + 1].me) ? { d: seg(pts[i], p), t: nodes[i].leader } : null)).filter(Boolean);

  const dayLabel = (n) => n.o === 0 ? "Today" : n.o === 1 ? "Tomorrow" : keyToDate(n.day).toLocaleDateString("en-US", { weekday: "short", day: "numeric" });
  const who = hostAt || HOST_ORDER[0];
  const say = HOST_LINES[who][lastHostLine[who]] ?? hostLine(who); // the line they're on, so a redraw doesn't change it
  const stones = nodes.map((n, i) => {
    const pos = `left:${(pts[i].x / W) * 100}%;top:${(pts[i].y / H) * 100}%`;
    if (n.type === "chest") {
      return `<div class="jr-node chest" style="${pos}"><span class="jr-disc">${ico("trophy", "Streak reward")}</span><span class="jr-label">${n.goal}-day streak</span></div>`;
    }
    const badge = n.type === "ahead" && !n.rest ? LOCK_GLYPH : n.rest ? PAUSE_GLYPH : "";
    const cls = `jr-node wk-${n.leader} ${n.type}${n.me ? " me" : ""}${n.o === 0 ? " now" : ""}${n.rest ? " restday" : ""}`;
    const side = pts[i].x > W / 2 ? "l" : "r";
    const state = n.lit ? ", workout done" : n.rest ? ", rest day" : n.type === "missed" ? ", no workout" : "";
    return `<div class="${cls}" style="${pos}">
      ${n.o === 0 ? `<span class="jr-motes" aria-hidden="true">${Array.from({ length: 40 }, (_, k) => `<i style="--x:${((k * 31) % 100) - 50}px;--dx:${((k * 17) % 64) - 32}px;--d:${2 + (k * 7) % 6 * 0.45}s;--w:-${(k * 5) % 13 * 0.34}s;--s:${4 + (k * 3) % 6}px;--r:${95 + (k * 13) % 70}px"></i>`).join("")}</span>` : ""}
      <button type="button" class="jr-coin" data-act="pick-coin" data-day="${n.day}" aria-pressed="false" aria-haspopup="menu" aria-label="${esc(dayLabel(n))}${state}">
        <img class="c-up" src="/journey/coin-rest.webp" width="500" height="500" alt="" draggable="false">
        <img class="c-down" src="/journey/coin-pressed.webp" width="500" height="500" alt="" draggable="false">
        ${badge ? `<span class="c-badge">${badge}</span>` : ""}
      </button>
      <span class="jr-label">${dayLabel(n)}${n.wkStart ? `<small class="jr-wk">${IDLE_NAMES[n.leader]}'s week</small>` : ""}</span>
      <div class="jr-pop ${side === "l" ? "left" : "right"}" role="menu">
        <button type="button" role="menuitem" data-act="day-open" data-day="${n.day}" data-tab="workout">${ico("dumbbell")}<span>Workout</span></button>
        <button type="button" role="menuitem" data-act="day-open" data-day="${n.day}" data-tab="food">${ico("salad")}<span>Food log</span></button>
      </div>
      ${n.me ? `<span class="jr-me duo-host ${side}" data-act="next-host" data-who="${who}"><span class="duo-host-say" aria-live="polite"><b>${IDLE_NAMES[who]}</b>${esc(say)}</span><span class="duo-host-art">${idleSprite(who, { small: true, cls: "duo-hero-art" })}</span></span>` : ""}
    </div>`;
  }).join("");

  // Embers drift up from the path; a longer streak sends up more of them.
  const embers = Array.from({ length: 5 + Math.round(heat * 7) }, (_, i) =>
    `<i style="left:${(i * 37 + 11) % 100}%;--d:${5 + (i * 7) % 5}s;--w:-${(i * 13) % 9}s;--s:${2 + (i * 5) % 3}px;--x:${((i * 17) % 40) - 20}px"></i>`).join("");

  return `<section id="home-journey" class="wk-${leaderOf(today)}" style="--heat:${heat}">
    <button class="jr-banner" data-go="#/quests" aria-label="${esc(heatName(streak))}, ${streak} day streak. Level ${g.level}, ${esc(g.title)}">
      <span class="jr-banner-top">
        <span class="jr-banner-ic">${ico("fire")}</span>
        <span class="jr-banner-text"><small>Your fitness journey</small><b>${esc(g.title)}</b></span>
        <span class="jr-streak"><b>${streak}</b><small>day${streak === 1 ? "" : "s"}</small></span>
      </span>
      <span class="jr-heat"><span class="jr-heat-bar"><i style="width:${Math.max(6, heat * 100)}%"></i></span><span class="jr-heat-name">${heatName(streak)}</span><span class="jr-lvl">Lv ${g.level} · ${g.need - g.into} XP to go</span></span>
    </button>
    <div class="jr-stage">
      <div class="jr-glow" aria-hidden="true"></div>
      <div class="jr-embers" aria-hidden="true">${embers}</div>
      <div class="jr-rail">
        <button class="jr-tile" data-go="#/quests"><span class="jr-tile-ic">${ico("checklist")}</span><span>Daily quests</span>${due ? `<i class="jr-badge">${due}</i>` : ""}</button>
        <button class="jr-tile" data-go="#/progress"><span class="jr-tile-ic">${ico("chart")}</span><span>Progress</span></button>
      </div>
      <div class="jr-map" id="jr-map">
        <div class="jr-path" style="aspect-ratio:${W} / ${H}">
          <svg viewBox="0 0 ${W} ${H}" aria-hidden="true">
            <path class="jr-trail" d="${all}"/>
            ${hot.map((s) => `<path class="jr-trail fire wk-${s.t}" d="${s.d}"/><path class="jr-trail core wk-${s.t}" d="${s.d}"/>`).join("")}
          </svg>
          ${stones}
        </div>
      </div>
    </div>
  </section>`;
}

/* ---------- tap a day: its workout and what was eaten ---------- */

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
  const [wres, mres] = await Promise.all([
    future ? null : api(`workouts?day=${encodeURIComponent(day)}`).catch(() => null),
    future ? null : api(`meals?day=${encodeURIComponent(day)}`).catch(() => null),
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
  const tabs = `<div class="ds-tabs" role="tablist">
    <button type="button" role="tab" data-ds-tab="workout" aria-selected="${tab === "workout"}">${ico("dumbbell")} Workout</button>
    <button type="button" role="tab" data-ds-tab="food" aria-selected="${tab === "food"}">${ico("salad")} Food log</button></div>`;
  const pane = (name, html) => html.replace("<section ", `<section data-ds-pane="${name}"${tab === name ? "" : " hidden"} `);
  dlg.innerHTML = head + tabs + pane("workout", workout) + pane("food", food);
}

/* ---------- the day's first open: today's quests in a modal ---------- */
// Once a day for each person on this device: when the app opens, or comes back to the front on a
// new day. It stays out of the way mid-workout, during setup and on links to somewhere specific.

const DAILY_SEEN_KEY = "torchrep-daily-quests";
// The reveal: the first quest lands after the title, then one every step. style.css reads both.
const DAILY_FIRST_MS = 650;
const DAILY_STEP_MS = 500;

// Returns true when the modal is showing or waiting its turn; onClose then runs after it closes.
function showDailyQuests(onClose) {
  const t = game?.today;
  const today = localKey(new Date());
  if (!user || user.viewAs || t?.day !== today || !t.quests.length) return false;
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
    app.innerHTML = `<header class="page-head"><h1>Daily Quest</h1></header>${emptyHero("Quests couldn't load. Check your connection and try again.", "torch-confused")}`;
    return;
  }
  const t = g.today;
  const all = t.done === t.quests.length;
  const host = all ? leadFlame(t.quests, t.day) : t.quests.find((q) => !q.done)?.who || "torch";
  app.innerHTML = `
    <section class="quest-hero">
      <div class="quest-art">${idleSprite(host)}</div>
      <div class="quest-card">
        <span class="duo-kicker">${t.restDay ? "Rest day" : t.planDay ? esc(t.planDay) : "Today"}</span>
        <h1>Daily Quest</h1>
        <p>${all ? "All done. See you tomorrow!" : "Finish all 3 for a <b>+50 XP</b> bonus"}</p>
        <div class="quest-list">${t.quests.map(questRow).join("")}</div>
        ${t.canSwap ? `<button type="button" class="quest-swap" data-game="swap-quest">Injured or can't train? Swap the workout</button>` : ""}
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
      <small>${esc(questLeft(q))}</small></div>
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
    if (!(await askConfirm({ title: "Swap today's workout?", message: "Another quest takes its place today. Your streak still counts if you finish a quest.", confirmLabel: "Swap" }))) return;
    btn.disabled = true;
    try {
      await api("game/swap", { body: { day: today } });
      await loadGame();
      if (current?.view === "quests") drawQuests();
    } catch (e) {
      btn.disabled = false;
      toast(e.message || "Couldn't swap it.", { error: true });
    }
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
