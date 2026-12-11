// Ember's memory game, the second brain break (next to sudoku, in the same Brain Break dialog).
//
// Cards are the squad's tiles (public/memory, built by scripts/build-memory-cards.py), dealt face
// down in pairs. Flip two: a match stays up and scores, more for a combo of matches in a row; a
// miss flips back. Clearing the board adds a time bonus, earns 1 to 3 stars, and counts as a brain
// break for Ember's daily quest. Quick is 12 cards (6 pairs, about a minute, good for a rest), Big
// is 16. Best scores and boards cleared are kept on this device.

const MEM_WHO = ["torch", "blaze", "spark", "sizzle", "ember"];
const MEM_CARDS = MEM_WHO.flatMap((w) => ["a1", "a2", "a3", "a4", "b1", "b2", "b3", "b4"].map((k) => `${w}-${k}`));
// Tiles too alike to share a board: they'd make a match that isn't one.
const MEM_TWINS = [["blaze-a1", "blaze-b1"], ["sizzle-a3", "sizzle-b3"], ["ember-a2", "ember-b2"], ["ember-a1", "ember-b1"], ["ember-a3", "ember-b3"], ["spark-a1", "spark-b1"]];
const MEM_NAMES = { torch: "Torch", blaze: "Blaze", spark: "Spark", sizzle: "Sizzle", ember: "Ember" };
const MEM_SIZES = { 12: { cols: 3, label: "Quick" }, 16: { cols: 4, label: "Big" } };
const MEM_STATS_KEY = "torchrep-memory-stats"; // { cleared, best: { 12, 16 } }
const MEM_SIZE_KEY = "torchrep-memory-size";

let mem = null; // { size, cards: [{ id, face, who, up, matched }], open: [i], moves, misses, combo, score, startedAt, timer, locked, done }
let memStats = (() => {
  try { return { cleared: 0, best: {}, ...JSON.parse(localStorage.getItem(MEM_STATS_KEY) || "{}") }; } catch { return { cleared: 0, best: {} }; }
})();
const memSaveStats = () => { try { localStorage.setItem(MEM_STATS_KEY, JSON.stringify(memStats)); } catch { /* storage blocked */ } };

function memShuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Picks the faces: spread across the squad, never two twins.
function memDeal(size) {
  const pairs = size / 2;
  const picked = [];
  for (const face of memShuffle([...MEM_CARDS])) {
    if (picked.length === pairs) break;
    const twin = MEM_TWINS.find((t) => t.includes(face));
    if (twin && twin.some((t) => picked.includes(t))) continue;
    const who = face.split("-")[0];
    if (picked.filter((p) => p.startsWith(who)).length >= Math.ceil(pairs / MEM_WHO.length) + 1) continue; // keep the squad mixed
    picked.push(face);
  }
  return memShuffle(picked.flatMap((face) => [face, face])).map((face, id) => ({ id, face, who: face.split("-")[0], up: false, matched: false }));
}

function memNew(size = mem?.size || Number(localStorage.getItem(MEM_SIZE_KEY)) || 12) {
  if (!MEM_SIZES[size]) size = 12;
  clearInterval(mem?.timer);
  mem = { size, cards: memDeal(size), open: [], moves: 0, misses: 0, combo: 0, best: 0, score: 0, startedAt: 0, timer: null, locked: false, done: false, flames: FLAMES, seen: new Set() };
  for (const c of mem.cards) new Image().src = `/memory/${c.face}.webp`; // faces ready before the first flip
  memDraw();
}

// Opened as the brain break's second game. In a short rest, the quick board.
function memOpen({ rest = false } = {}) {
  if (!mem || mem.done) memNew(rest && typeof restLeft === "function" && restLeft() <= 150 ? 12 : undefined);
  else memDraw();
}

function memClose() {
  clearInterval(mem?.timer);
  if (mem && !mem.done && mem.startedAt) mem.pausedFor = Date.now(); // the clock waits while it's closed
}

const memSecs = () => (mem?.startedAt ? Math.floor(((mem.doneAt || Date.now()) - mem.startedAt) / 1000) : 0);
const memClock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

function memDraw() {
  const box = $("#memory-play");
  if (!box || !mem) return;
  const { cols, label } = MEM_SIZES[mem.size];
  box.innerHTML = `
    <div class="mem-hud">
      <div><b id="mem-score">${mem.score.toLocaleString("en-US")}</b><span>Score</span></div>
      <div><b id="mem-moves">${mem.moves}</b><span>Moves</span></div>
      <div><b id="mem-time">${memClock(memSecs())}</b><span>Time</span></div>
      <div><b id="mem-best">${(memStats.best[mem.size] || 0).toLocaleString("en-US")}</b><span>Best</span></div>
    </div>
    <div id="mem-flames">${flamesHtml(mem.flames)}</div>
    <div class="mem-combo${mem.combo >= 2 ? " on" : ""}" id="mem-combo" aria-live="polite">${mem.combo >= 2 ? `${ico("fire")} ×${mem.combo} combo` : "Match pairs in a row for a combo!"}</div>
    <div class="mem-grid c${cols}${mem.done && !mem.out ? " cleared" : ""}" id="mem-grid" style="--cols:${cols}">
      ${mem.cards.map((c, i) => `
        <button type="button" class="mcard ${c.who}${c.up || c.matched ? " up" : ""}${c.matched ? " matched" : ""}" data-mem="${i}" style="--i:${i}"
          aria-label="${c.up || c.matched ? `${MEM_NAMES[c.who]}${c.matched ? ", matched" : ""}` : `Card ${i + 1}, face down`}" ${c.matched || mem.done ? "disabled" : ""}>
          <span class="mc-inner">
            <span class="mc-back" aria-hidden="true"><svg viewBox="0 0 40 40"><path d="M20 37c-7.2 0-12.5-4.8-12.5-11.7 0-5.8 3.6-9.6 6.3-12.5.7 2.9 2.3 4.8 4.3 5.8C18.7 12.4 21 7 25.8 3.4c-.3 5.4 1.7 8.6 4.3 11.8 1.8 2.3 3.3 5.2 3.3 8.7C33.4 31.6 27.9 37 20 37z"/></svg></span>
            <span class="mc-face"><img src="/memory/${c.face}.webp" width="240" height="191" alt="" draggable="false"></span>
          </span>
        </button>`).join("")}
    </div>
    <p class="mem-status muted" id="mem-status">${mem.done ? "" : mem.moves ? `${mem.cards.filter((c) => c.matched).length / 2} of ${mem.size / 2} pairs` : "Miss a pair you've already seen and a flame goes out."}</p>
    <div class="mem-controls">
      <div class="tabs mem-size" role="radiogroup" aria-label="Board size">${Object.entries(MEM_SIZES).map(([n, s]) =>
        `<button type="button" role="radio" data-mem-size="${n}" aria-checked="${Number(n) === mem.size}" class="${Number(n) === mem.size ? "active" : ""}">${s.label} · ${n}</button>`).join("")}</div>
      <button type="button" class="ghost" data-mem-new>New board</button>
    </div>
    <p class="sudoku-total muted">${memStats.cleared} board${memStats.cleared === 1 ? "" : "s"} cleared</p>`;
  if (mem.done) memWinBadge();
  memTick();
}

function memTick() {
  clearInterval(mem.timer);
  if (!mem.startedAt || mem.done) return;
  if (mem.pausedFor) { mem.startedAt += Date.now() - mem.pausedFor; mem.pausedFor = 0; }
  mem.timer = setInterval(() => {
    const el = $("#mem-time");
    if (!el || !$("#sudoku")?.open) return clearInterval(mem.timer);
    el.textContent = memClock(memSecs());
  }, 500);
}

function memFlip(i) {
  const c = mem.cards[i];
  if (mem.locked || mem.done || c.up || c.matched) return;
  if (!mem.startedAt) { mem.startedAt = Date.now(); memTick(); }
  c.up = true;
  mem.open.push(i);
  const el = $(`.mcard[data-mem="${i}"]`);
  el.classList.add("up");
  el.setAttribute("aria-label", MEM_NAMES[c.who]);
  try { navigator.vibrate?.(8); } catch { /* no vibration */ }
  if (mem.open.length < 2) return;
  mem.moves++;
  $("#mem-moves").textContent = mem.moves;
  const [a, b] = mem.open.map((k) => mem.cards[k]);
  // Forgot: the first card's partner had been shown before, and they turned over something else.
  const forgot = a.face !== b.face && mem.cards.some((x, k) => x !== a && x.face === a.face && mem.seen.has(k));
  mem.open.forEach((k) => mem.seen.add(k));
  const els = mem.open.map((k) => $(`.mcard[data-mem="${k}"]`));
  mem.open = [];
  if (a.face === b.face) {
    a.matched = b.matched = true;
    mem.combo++;
    mem.best = Math.max(mem.best, mem.combo);
    const points = 100 * Math.min(mem.combo, 5);
    mem.score += points;
    setTimeout(() => {
      els.forEach((e) => { e.classList.add("matched"); e.disabled = true; });
      const r1 = els[0].getBoundingClientRect(), r2 = els[1].getBoundingClientRect();
      memPop(els[1], `${MEM_NAMES[a.who]}! +${points}`, a.who);
      if (mem.combo >= 2) memPop(els[0], `×${mem.combo} combo!`, "combo", 260);
      if (motionOK()) flameBurst((r1.left + r2.right) / 2, (r1.top + r2.bottom) / 2);
      try { navigator.vibrate?.(mem.combo >= 3 ? [20, 30, 20, 30, 40] : [20, 30, 20]); } catch { /* no vibration */ }
      memHud();
      if (mem.combo >= 3) replay($("#mem-grid"), "combo-flash");
      if (mem.cards.every((x) => x.matched)) memWin();
      else $("#mem-status").textContent = `${mem.cards.filter((x) => x.matched).length / 2} of ${mem.size / 2} pairs`;
    }, 380);
  } else {
    mem.misses++;
    mem.combo = 0;
    mem.locked = true;
    if (forgot) {
      mem.flames--;
      $("#mem-flames").innerHTML = flamesHtml(mem.flames);
      try { navigator.vibrate?.([60, 40, 60]); } catch { /* no vibration */ }
    }
    const board = mem;
    setTimeout(() => els.forEach((e) => replay(e, "miss")), 420);
    setTimeout(() => {
      a.up = b.up = false;
      els.forEach((e) => { e.classList.remove("up", "miss"); e.setAttribute("aria-label", "Face down"); });
      if (mem !== board) return; // a new board since
      mem.locked = false;
      memHud();
      if (!mem.flames) memOut();
    }, 1050);
  }
}

const replay = (el, cls) => { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };

function memHud() {
  $("#mem-score").textContent = mem.score.toLocaleString("en-US");
  const combo = $("#mem-combo");
  combo.classList.toggle("on", mem.combo >= 2);
  combo.innerHTML = mem.combo >= 2 ? `${ico("fire")} ×${mem.combo} combo` : "Match pairs in a row for a combo!";
  if (mem.combo >= 2) replay(combo, "bump");
}

function memPop(anchor, text, kind, delay = 0) {
  setTimeout(() => {
    const grid = $("#mem-grid");
    if (!grid) return;
    const g = grid.getBoundingClientRect(), a = anchor.getBoundingClientRect();
    const el = document.createElement("span");
    el.className = `mem-pop ${kind}`;
    el.textContent = text;
    el.style.left = `${a.left - g.left + a.width / 2}px`;
    el.style.top = `${a.top - g.top + a.height / 3}px`;
    grid.append(el);
    setTimeout(() => el.remove(), 1100);
  }, delay);
}

// Cleared: a time bonus, stars for how few misses, a rainbow wave and bursts, and Ember's quest.
function memWin() {
  mem.done = true;
  mem.doneAt = Date.now();
  clearInterval(mem.timer);
  const pairs = mem.size / 2;
  const secs = memSecs();
  const timeBonus = Math.max(0, pairs * 10 - secs) * 10;
  const flawless = mem.misses === 0 ? 500 : 0;
  mem.bonus = { timeBonus, flawless };
  mem.score += timeBonus + flawless;
  mem.stars = mem.misses <= pairs * 0.5 ? 3 : mem.misses <= pairs * 1.2 ? 2 : 1;
  mem.newBest = mem.score > (memStats.best[mem.size] || 0);
  if (mem.newBest) memStats.best[mem.size] = mem.score;
  memStats.cleared++;
  memSaveStats();
  $("#mem-best").textContent = (memStats.best[mem.size] || 0).toLocaleString("en-US");
  api("puzzles", { body: { day: localKey(new Date()), size: mem.size, seconds: Math.max(1, secs), mistakes: mem.misses } }).catch(() => {}); // Ember's quest
  squadSmall({ moment: "ember/puzzle" });
  const grid = $("#mem-grid");
  grid.classList.add("cleared");
  memHud();
  $("#mem-status").textContent = "";
  memWinBadge();
  try { navigator.vibrate?.([40, 60, 40, 60, 120]); } catch { /* no vibration */ }
  if (motionOK()) {
    const r = grid.getBoundingClientRect();
    [[0, 0], [1, 0], [0.5, 0.5], [0, 1], [1, 1]].forEach(([x, y], k) => setTimeout(() => flameBurst(r.left + r.width * x, r.top + r.height * y), 150 + k * 150));
  }
}

// No flames left: the board is over and doesn't count.
function memOut() {
  mem.done = mem.out = true;
  mem.doneAt = Date.now();
  clearInterval(mem.timer);
  memDraw();
}

function memWinBadge() {
  const grid = $("#mem-grid");
  if (!grid || grid.querySelector(".mem-win")) return;
  if (mem.out) {
    return grid.insertAdjacentHTML("beforeend", `
      <div class="mem-win" role="status">
        <b>Out of flames!</b>
        <small>${mem.cards.filter((c) => c.matched).length / 2} of ${mem.size / 2} pairs found</small>
        <button type="button" class="primary" data-mem-new>Try again</button>
      </div>`);
  }
  const s = memSecs();
  grid.insertAdjacentHTML("beforeend", `
    <div class="mem-win" role="status">
      <span class="mem-stars" aria-label="${mem.stars} of 3 stars">${[1, 2, 3].map((n) => `<i class="${n <= mem.stars ? "on" : ""}" style="--n:${n}">★</i>`).join("")}</span>
      <b>Cleared!</b>
      <span class="mem-win-score">${mem.score.toLocaleString("en-US")}${mem.newBest ? " · New best!" : ""}</span>
      <small>${mem.moves} moves · ${memClock(s)}${mem.bonus?.timeBonus ? ` · +${mem.bonus.timeBonus} speed` : ""}${mem.bonus?.flawless ? " · +500 flawless" : ""}</small>
      <button type="button" class="primary" data-mem-new>Play again</button>
    </div>`);
}

document.addEventListener("click", (e) => {
  const card = e.target.closest("[data-mem]");
  if (card) return memFlip(Number(card.dataset.mem));
  if (e.target.closest("[data-mem-new]")) return memNew();
  const size = e.target.closest("[data-mem-size]");
  if (size) {
    const n = Number(size.dataset.memSize);
    try { localStorage.setItem(MEM_SIZE_KEY, String(n)); } catch { /* storage blocked */ }
    if (n !== mem?.size) memNew(n);
  }
});
