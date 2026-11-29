// The daily game in the app: the Today card on Home, the Daily Quest screen (#/quests, the flame
// in the middle of the tab bar), water on Meals, and the celebrations when a level or the day's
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
    $("#tabbar").classList.toggle("quests-due", next.today.done < next.today.quests.length); // the flame glows until they're done
    celebrateGame(prev, next);
  } catch {
    /* the game is extra: the app works without it */
  }
  return game;
}

// After anything that can earn XP is saved, refresh once things settle.
function gameChanged() {
  clearTimeout(gameTimer);
  gameTimer = setTimeout(async () => {
    await loadGame();
    if (current?.view === "quests") drawQuests();
    else if (!current?.view && $("#home-today")) $("#home-today").outerHTML = homeTodayHtml();
  }, 500);
}
const GAME_PATHS = /^(exercises\/\d+\/sets|sets\/|meals|water|puzzles|coach\/plans|goals)/;

/* ---------- celebrations ---------- */

function celebrateGame(prev, g) {
  if (g.level > g.levelSeen) {
    // A first visit to the game starts at level 1 with nothing to celebrate; anything above is earned.
    if (g.levelSeen > 0) celebrateLevelUp(g.levelSeen, g);
    api("game/seen", { body: { level: g.level } }).catch(() => {});
    g.levelSeen = g.level;
  }
  const t = g.today;
  const before = prev?.today?.day === t.day ? prev.today.done : null;
  if (before != null && before < t.quests.length && t.done === t.quests.length) {
    squadBig({ moment: "torch/quests", title: "Daily quests done!", value: "+50 XP" });
  }
}

/* ---------- level up: the whole screen celebrates ---------- */
// Rays turning behind a giant level number that counts up and lands, "LEVEL UP!" stamping in,
// the new title (a gold banner when it's a new rank), the squad jumping along the bottom, flame
// bursts around the screen and the XP bar filling for the next level. Tap Let's go to carry on.

const SQUAD_CHEERS = ["torch", "spark", "blaze", "ember", "sizzle"];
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
    <button class="today-level" data-go="#/quests" aria-label="Level ${g.level}, ${esc(g.title)}. ${g.need - g.into} XP to the next level">
      <span class="lvl-badge">${g.level}</span>
      <span class="lvl-text"><b>${esc(g.title)}</b><span class="lvl-bar"><i style="width:${(g.into / g.need) * 100}%"></i></span></span>
      <span class="lvl-xp">${g.need - g.into} XP to go</span>
    </button>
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

/* ---------- the Daily Quest screen ---------- */

async function renderQuests() {
  if (!game) {
    app.innerHTML = `<span class="skel skel-panel"></span>`.repeat(2);
    await loadGame();
    if (current?.view !== "quests") return;
  }
  drawQuests();
}

function drawQuests() {
  const g = game;
  if (!g) {
    app.innerHTML = `<header class="page-head"><h1>Daily Quest</h1></header>${emptyHero("Quests couldn't load. Check your connection and try again.", "torch-confused")}`;
    return;
  }
  const t = g.today;
  const all = t.done === t.quests.length;
  const host = all ? "torch" : t.quests.find((q) => !q.done)?.who || "torch";
  app.innerHTML = `
    <section class="quest-hero">
      <div class="quest-art">${idleSprite(host)}</div>
      <div class="quest-card">
        <span class="duo-kicker">${t.restDay ? "Rest day" : t.planDay ? esc(t.planDay) : "Today"}</span>
        <h1>Daily Quest</h1>
        <button type="button" class="quest-share" data-go="#/share/quests" aria-label="Share today's quests"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m0 0-4 4m4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg><span>Share</span></button>
        <p>${all ? "All done. See you tomorrow!" : "Finish all 3 for a <b>+50 XP</b> bonus"}</p>
        <div class="quest-list">${t.quests.map(questRow).join("")}</div>
      </div>
    </section>
    <section class="quest-stats">
      <div class="qs-card">
        <span class="lvl-badge big">${g.level}</span>
        <div><b>Level ${g.level}</b><small>${esc(g.title)}</small><span class="lvl-bar"><i style="width:${(g.into / g.need) * 100}%"></i></span><small>${g.need - g.into} XP to Level ${g.level + 1}</small></div>
      </div>
      <div class="qs-card">
        <span class="qs-flame" aria-hidden="true">\u{1F525}</span>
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

function questRow(q) {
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
    ${q.done ? `<span class="q-check big">✓</span>` : go || ""}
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
      <span>${loading ? "" : `${w.glasses} of ${w.goal} glasses`}</span></div>
    <div class="water-cups" role="group" aria-label="Glasses of water">
      ${Array.from({ length: cups }, (_, i) => `<button type="button" class="cup${i < w.glasses ? " full" : ""}" data-game="water-set" data-n="${i + 1}" aria-label="${i + 1} glass${i ? "es" : ""}" aria-pressed="${i < w.glasses}"><i></i></button>`).join("")}
      <button type="button" class="cup add" data-game="water-add" aria-label="Add a glass">+</button>
    </div>`;
}

async function setWater(day, glasses) {
  const prev = water.glasses;
  water = { ...water, glasses: Math.max(0, Math.min(40, glasses)) };
  if ($("#water-row") && waterDay === day) $("#water-row").innerHTML = waterHtml(water);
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
  } else if (btn.dataset.game === "water-add") {
    if (current?.view === "quests") {
      // From the quest screen it's always today.
      if (waterDay !== today) {
        waterDay = today;
        water = game?.water || water;
      }
      btn.disabled = true;
    }
    await setWater(waterDay || today, water.glasses + 1);
  }
});
