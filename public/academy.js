// Brain Academy (#/brain): four games. Sudoku and Memory Match are the brain break's own games
// (app.js, memory.js). Heat Merge and Word Scramble live here and play in the #arcade dialog. A good
// enough round counts as a brain break for Ember's daily quest. Best scores stay on this device.

const AC_KEY = "torchrep-academy"; // { <game>: { best, plays, ... } }
const AC_MERGE_KEY = "torchrep-merge-board";
let acStats = (() => {
  try { return JSON.parse(localStorage.getItem(AC_KEY)) || {}; } catch { return {}; }
})();
const acStat = (id) => (acStats[id] ||= { best: 0, plays: 0 });
const acSave = () => { try { localStorage.setItem(AC_KEY, JSON.stringify(acStats)); } catch { /* storage blocked */ } };
const acNum = (n) => n.toLocaleString("en-US");
const acBuzz = (p) => { try { navigator.vibrate?.(p); } catch { /* no vibration */ } };
const acRand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const acPick = (list) => list[Math.floor(Math.random() * list.length)];

// Timers belong to the round on screen: a restart or a close drops them all.
let acTimers = [];
const acLater = (fn, ms) => {
  const t = setTimeout(fn, ms);
  acTimers.push(t);
  return t;
};
function acClear() {
  acTimers.forEach((t) => { clearTimeout(t); });
  acTimers = [];
}

// The quest and the trophies count these (size is the game's code: src/admin-usage.js).
function acCount(code, seconds, mistakes = 0) {
  api("puzzles", { body: { day: localKey(new Date()), size: code, seconds: Math.max(1, Math.round(seconds)), mistakes } }).catch(() => {});
  squadSmall({ moment: "ember/puzzle" });
}

const acHud = (items) => `<div class="ac-hud">${items.map(([id, n, label], i) => `<div style="--i:${i}"><b id="${id}">${n}</b><span>${label}</span></div>`).join("")}</div>`;
// A number that changes hops (clocks just tick).
function acSet(id, v) {
  const el = $(`#${id}`);
  if (!el || el.textContent === String(v)) return;
  el.textContent = v;
  if (!id.endsWith("-time")) replay(el, "bump");
}

/* ---------- the flash: pops, stamps, shakes and confetti ---------- */

const AC_COLORS = ["var(--torch)", "var(--ember)", "var(--sizzle)", "var(--blaze)", "var(--spark)", "var(--go)"];

// Everything flies inside the game's dialog, since a modal paints over the rest of the page.
function acSpawn(cls, text, style, ms) {
  if (!motionOK()) return;
  const el = document.createElement("span");
  el.className = cls;
  el.setAttribute("aria-hidden", "true");
  el.textContent = text;
  el.style.cssText = style;
  $("#arcade").append(el);
  setTimeout(() => el.remove(), ms);
}
// Words that float up from something, like "+1".
function acFloat(anchor, text, color = "var(--torch)") {
  const r = anchor?.getBoundingClientRect();
  if (r) acSpawn("ac-float", text, `left:${r.left + r.width / 2}px;top:${r.top + r.height / 3}px;color:${color}`, 900);
}
// A big word slammed across the middle for a milestone.
function acStamp(text, color = "var(--torch)") {
  $("#arcade .ac-stamp")?.remove();
  acSpawn("ac-stamp", text, `--c:${color}`, 1000);
}
const acShake = (el) => motionOK() && replay(el, "ac-shake");
const acFlash = (color) => acSpawn("ac-flash", "", `--c:${color}`, 450);
// Embers and squad colors raining down.
function acConfetti(n = 44) {
  for (let i = 0; i < n; i++) {
    acSpawn("ac-confetti", "", `left:${Math.random() * 100}%;background:${AC_COLORS[i % AC_COLORS.length]};--x:${acRand(-60, 60)}px;--spin:${acRand(-720, 720)}deg;animation-delay:${acRand(0, 450)}ms;animation-duration:${acRand(1300, 2100)}ms`, 2700);
  }
}

const AC_WINNERS = ["torch-excited", "ember-triumphant", "spark-excited", "sizzle-proud", "blaze-impressed"];
const AC_LOSERS = ["torch-confused", "blaze-embarrassed", "spark-exhausted", "sizzle-worried"];

// The end of a round: a squad member, stars, and a party when it went well.
function acResult(box, title, line, again, { win = false, best = false, stars = 0, label = "Play again", hero = acPick(win ? AC_WINNERS : AC_LOSERS) } = {}) {
  box.querySelector(".ac-result")?.remove();
  box.insertAdjacentHTML("beforeend", `<div class="ac-result${win ? " win" : ""}" role="status">
    <span class="ac-hero">${win ? `<i class="daily-rays" aria-hidden="true"></i>` : ""}<img src="/squad/${hero}.webp" width="120" height="120" alt=""></span>
    ${stars ? `<span class="ac-stars" aria-label="${stars} of 3 stars">${[1, 2, 3].map((n) => `<i class="${n <= stars ? "on" : ""}" style="--n:${n}">★</i>`).join("")}</span>` : ""}
    <b>${title}</b><span>${line.replace(" · New best!", "").replace("New best!", "")}</span>
    ${best ? `<em class="ac-best">New best!</em>` : ""}
    <button type="button" class="primary">${label}</button></div>`);
  const card = box.querySelector(".ac-result");
  card.querySelector("button").onclick = again;
  if (!win || !motionOK()) return;
  acConfetti(best ? 70 : 44);
  acBuzz([30, 50, 30, 50, 90]);
  [0, 260, 520].forEach((ms, i) => setTimeout(() => {
    const r = card.getBoundingClientRect();
    if (card.isConnected) flameBurst(r.left + r.width * [0.1, 0.9, 0.5][i], r.top + r.height * [0.2, 0.3, 0.05][i]);
  }, ms));
}

/* ---------- Ember's dress, shared by both games in the arcade ---------- */

const acEmbers = () => `<span class="scr-embers" aria-hidden="true">${"<i></i>".repeat(12)}</span>`;
// Ember's own loop for the academy: three frames (eyes open, half closed, closed) laid over each other and crossfaded, so the blink is smooth.
// Open x5, half, closed, half, open (public/squad/ember-breath.webp holds the three side by side).
const emberBreath = (cls = "") => `<span class="breath-sprite ${cls}" role="img" aria-label="Ember" style="--idle:url(/squad/ember-breath.webp); aspect-ratio:151 / 360"><i></i><i></i><i></i></span>`;
const acHost = (line) => `<div class="scr-host"><img src="/squad/ember-curious.webp" width="64" height="64" alt=""><p aria-live="polite"><b>Ember</b> <span>${line}</span></p></div>`;
function acSay(box, mood, text) {
  const host = box.querySelector(".scr-host");
  host.querySelector("img").src = `/squad/ember-${mood}.webp`;
  host.querySelector("span").textContent = text;
  replay(host, "pop");
}
// The fire behind the game is Ember's blue; this flashes it another color for a moment, or with
// "done" runs through them all (the colors are in style.css).
let acCooling = 0;
function acFlare(n) {
  clearTimeout(acCooling);
  $("#arcade").dataset.heat = n;
  if (n !== "done") acCooling = acLater(() => delete $("#arcade").dataset.heat, 900);
}

/* ---------- Heat Merge: slide embers together until they burn brighter ---------- */

let mergeKey = null; // the arrow-key handler while Heat Merge is up

// Where a move in a direction leaves each tile. Returns { tiles, gained, moved, gone }.
function mergeSlide(tiles, dir) {
  const [dr, dc] = { left: [0, -1], right: [0, 1], up: [-1, 0], down: [1, 0] }[dir];
  const out = [], gone = [];
  let gained = 0, moved = false;
  for (let line = 0; line < 4; line++) {
    const row = tiles.filter((t) => (dc ? t.r : t.c) === line).sort((a, b) => (dc ? (a.c - b.c) * -dc : (a.r - b.r) * -dr));
    let spot = dr + dc > 0 ? 3 : 0, last = null;
    const step = dr + dc > 0 ? -1 : 1;
    for (const t of row) {
      if (last && !last.merged && last.v === t.v) {
        last.v *= 2;
        last.merged = true;
        gained += last.v;
        moved = true;
        gone.push({ ...t, r: last.r, c: last.c });
        continue;
      }
      const next = { ...t, r: dc ? line : spot, c: dc ? spot : line, merged: false, fresh: false };
      if (next.r !== t.r || next.c !== t.c) moved = true;
      out.push(next);
      last = next;
      spot += step;
    }
  }
  return { tiles: out, gained, moved, gone };
}

// The fire along the bottom of Heat Merge: tongues of different heights, each flickering on its own.
const mergeFire = () => `<span class="merge-fire" aria-hidden="true">${[96, 66, 50, 74, 56, 70, 48, 64, 100].map((h, i) =>
  `<svg viewBox="0 0 60 76" preserveAspectRatio="none" style="--h:${h}px;--i:${i}"><path d="${SCRAMBLE_FLAME}"/><path d="M30 30c4 11 18 17 18 30 0 9-8 14-18 14s-18-5-18-14c0-13 14-19 18-30z"/></svg>`).join("")}</span>`;

const MERGE_SECS = 180, MERGE_MORE = 15; // the clock, and what a new hottest ember (32 up) adds

function mergeGame(box, fresh = false) {
  acClear(); // the last game's clock
  let state = null;
  if (!fresh) try { state = JSON.parse(localStorage.getItem(AC_MERGE_KEY)); } catch { /* start over */ }
  const add = () => {
    const free = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (!state.tiles.some((t) => t.r === r && t.c === c)) free.push([r, c]);
    if (!free.length) return;
    const [r, c] = acPick(free);
    state.tiles.push({ id: state.next++, r, c, v: Math.random() < 0.9 ? 2 : 4, fresh: true });
  };
  if (!state?.tiles?.length) {
    state = { tiles: [], score: 0, next: 1, counted: false, began: Date.now() };
    add();
    add();
  }
  state.left ??= MERGE_SECS;
  let ticking = false; // the clock starts with the first move
  const keep = () => { try { localStorage.setItem(AC_MERGE_KEY, JSON.stringify(state)); } catch { /* storage blocked */ } };
  const hottest = () => Math.max(...state.tiles.map((t) => t.v));
  const goal = () => (hottest() < 128 ? 128 : hottest() * 2);
  box.innerHTML = `
    ${mergeFire()}
    ${acEmbers()}
    ${acHud([["merge-time", memClock(state.left), "Time"], ["merge-score", acNum(state.score), "Score"], ["merge-top", hottest(), "Hottest"], ["merge-best", acNum(acStat("merge").best), "Best"]])}
    ${acHost("Swipe to slide. Matching embers burn hotter.")}
    <div class="merge-wrap">
      <h4 class="scr-ribbon"><img src="/squad/ember-curious.webp" width="24" height="24" alt="">Reach <span id="merge-goal">${goal()}</span></h4>
      <div class="merge-board" aria-label="Board">${"<i></i>".repeat(16)}<div class="merge-tiles"></div></div>
    </div>
    <div class="ac-row"><button type="button" class="ghost" id="merge-new">New game</button></div>
    <p class="ac-note">New hottest ember: +${MERGE_MORE}s · 128 is a brain break</p>`;
  delete $("#arcade").dataset.heat;
  const layer = box.querySelector(".merge-tiles");
  const draw = (gone = []) => {
    const all = [...state.tiles, ...gone];
    const ids = new Set(all.map((t) => String(t.id)));
    [...layer.children].forEach((el) => !ids.has(el.dataset.id) && el.remove());
    for (const t of all) {
      let el = layer.querySelector(`[data-id="${t.id}"]`);
      if (!el) {
        el = document.createElement("span");
        el.dataset.id = t.id;
        el.innerHTML = "<b></b>";
        layer.append(el);
      }
      el.className = `merge-tile h${Math.min(Math.log2(t.v), 11)}${t.fresh ? " fresh" : ""}${t.merged ? " merged" : ""}`;
      el.style.setProperty("--r", t.r);
      el.style.setProperty("--c", t.c);
      el.firstChild.textContent = t.v;
    }
    acSet("merge-score", acNum(state.score));
    acSet("merge-best", acNum(acStat("merge").best));
    acSet("merge-top", hottest());
    acSet("merge-goal", goal());
  };
  const stuck = () => state.tiles.length === 16 && !["left", "right", "up", "down"].some((d) => mergeSlide(state.tiles.map((t) => ({ ...t })), d).moved);
  const end = (title = "Board full!") => {
    if (box.querySelector(".ac-result")) return;
    try { localStorage.removeItem(AC_MERGE_KEY); } catch { /* storage blocked */ }
    acStat("merge").plays++;
    acSave();
    const top = Math.max(...state.tiles.map((t) => t.v));
    acResult(box, title, `Score ${acNum(state.score)} · top ember ${top}`, () => mergeGame(box, true), { win: top >= 128, stars: top >= 512 ? 3 : top >= 256 ? 2 : top >= 128 ? 1 : 0, hero: top >= 128 ? "ember-triumphant" : "ember-curious" });
  };
  const tick = () => acLater(() => {
    if (box.querySelector(".ac-result")) return;
    state.left--;
    acSet("merge-time", memClock(state.left));
    if (state.left <= 0) return end("Time's up!");
    if (state.left === 30) acStamp("30 seconds!", "var(--go)");
    keep();
    tick();
  }, 1000);
  const move = (dir) => {
    if (box.querySelector(".ac-result")) return;
    const res = mergeSlide(state.tiles.map((t) => ({ ...t })), dir);
    if (!res.moved) return;
    const wasTop = Math.max(...state.tiles.map((t) => t.v));
    if (!ticking) { ticking = true; tick(); }
    state.tiles = res.tiles;
    state.score += res.gained;
    add();
    const s = acStat("merge");
    s.best = Math.max(s.best, state.score);
    s.top = Math.max(s.top || 0, ...state.tiles.map((t) => t.v));
    acSave();
    if (res.gained) acBuzz(12);
    const hotter = Math.max(...res.tiles.map((t) => t.v));
    if (hotter > wasTop && hotter >= 32) {
      state.left += MERGE_MORE;
      acSet("merge-time", memClock(state.left));
      acFloat(box.querySelector("#merge-time"), `+${MERGE_MORE}s`, "#e8590c");
    }
    draw(res.gone);
    const merged = res.tiles.filter((t) => t.merged);
    const top = Math.max(...res.tiles.map((t) => t.v));
    acLater(() => {
      for (const t of merged) {
        const el = layer.querySelector(`[data-id="${t.id}"]`);
        if (t.v >= 8) acFloat(el, `+${t.v}`, "#fff");
        if (t.v >= 32) burstFrom(el);
      }
      if (top > wasTop && top >= 16) {
        acFlare(1 + (Math.log2(top) % 5));
        acSay(box, "triumphant", top >= 128 ? `${top}! Beautifully calculated.` : `${top}! Burning hotter.`);
      }
      if (top > wasTop && top >= 32) {
        acStamp(`${top}!`, "var(--torch)");
        acShake(board);
        if (top >= 128) acConfetti();
      }
    }, 100);
    acLater(() => [...layer.children].forEach((el) => !state.tiles.some((t) => String(t.id) === el.dataset.id) && el.remove()), 130);
    if (!state.counted && state.tiles.some((t) => t.v >= 128)) {
      state.counted = true;
      acCount(103, (Date.now() - state.began) / 1000);
    }
    keep();
    if (stuck()) acLater(() => end(), 400);
  };
  const board = box.querySelector(".merge-board");
  let from = null;
  board.onpointerdown = (e) => { from = [e.clientX, e.clientY]; board.setPointerCapture?.(e.pointerId); };
  board.onpointerup = (e) => {
    if (!from) return;
    const dx = e.clientX - from[0], dy = e.clientY - from[1];
    from = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up");
  };
  mergeKey = (e) => {
    const dir = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" }[e.key];
    if (dir) { e.preventDefault(); move(dir); }
  };
  box.querySelector("#merge-new").onclick = () => mergeGame(box, true);
  draw();
}

/* ---------- Word Scramble: swipe the letter wheel to find each level's words ---------- */

// [words to find, extra words that count as a bonus]. The last word uses every letter on the wheel.
// Any other dictionary word the letters spell is a bonus too (scramble-words.js).
const SCRAMBLE_LEVELS = [
  ["fit lit lift", "flit"],
  ["bun run burn", "urn rub nub"],
  ["set tea wet seat sweat", "eat ate saw was sat sew awe east west stew swat eats teas wets waste"],
  ["owe row rope power", "pew per rep pro woe ore roe prow pore wore"],
  ["ear hat rate heat heart", "art ate eat tea her the rat are era tar hare hear tear hate earth"],
  ["eel peel sleep", "see pee seep"],
  ["war wet tear wear water", "raw tea eat ate art rat tar awe ear era are rate wart"],
  ["nap lap plan plank", "pan pal alp lank"],
  ["set the etch chest", "she tech sect"],
  ["red bad bear read bread", "bar bed ear era are dab bard bare dare dear drab beard"],
  ["tan ant rain rant train", "tin air art rat ran nit"],
  ["mat sea team meat steam", "set sat met tea eat ate seat east mast mate tame same seam teas eats mats meats mates tames teams"],
  ["one men mole lemon", "melon eon elm omen lone noel"],
  ["ape pal leap plea apple", "pea lap pap ale pep pale peal"],
  ["sum use clue mule muscle", "cue elm emu slum mules clues scum"],
  ["red ride dirt tide stride", "sit side rise site rest die tie ire its sir set rid sited tired tried tides rides diet edit tier tire rite stir dries driest"],
  ["eye gene green energy", "yen gee rye ere grey genre"],
  ["cat car cart actor carrot", "rat tar oat act cot arc orc coat taco roar rot"],
  ["bat hat bait habit", "bit hit bah tab"],
  ["hot rot torch", "cot orc"],
  ["lab ale zeal blaze", "bale able"],
  ["elf ale leaf meal flame", "elm male lame fame flea"],
  ["age ran gear range orange", "ear one nag rag oar ore nor ego era are ago near earn goer gore ogre rang anger groan organ argon"],
  ["too mat atom moat tomato", "tom oat moot toot"],
  ["try out tour your yogurt", "you rut got rot toy rug gut yurt grout gory tug gout"],
  ["man loan moan salon salmon", "son also slam mason alms loam soma"],
  ["toy ivy city ivory victory", "try cot rot coy cry orc icy riot trio"],
  ["son rot sort song strong", "got not nor ton snot rots sorn togs tongs"],
  ["pin ship chin chain spinach", "pan nap sap spa pas sin his has ash asp sic can cap hip nip pic pain pins spin snip snap naps span pans cash chap caps chips chins chains china pinch panic inch pics"],
  ["ten tone point tripe protein", "pin pie pen pet pit rip ripe note port pore rope rent riot tire tier pine open nope poet pointer pinto print inert inter noir iron tin net not ton one ore toe tie top opt pot rot nor per rep pro tip pint pert pier trip tern trio intro tenor toner prone repot inept"],
].map(([find, extra], i) => ({ find: find.split(" "), extra: [...extra.split(" "), ...SCRAMBLE_DICT[i].split(" ")] }));

// Points by word length; words in a row multiply them, up to 3 times.
const SCRAMBLE_PTS = { 3: 100, 4: 200, 5: 350, 6: 500, 7: 700 };
const SCRAMBLE_BONUS = 50, SCRAMBLE_CLEAR = 500, SCRAMBLE_CLEAN = 300; // a bonus word, a level, a level with no hints
// What Ember says to a found word.
const SCRAMBLE_CHEERS = ["Brilliant!", "Beautifully spelled.", "Your brain gains are showing.", "Intellectually impressive.", "Sharp thinking!"];

const SCRAMBLE_HEATS = 5; // flash colors
const SCRAMBLE_HINTS = 3, SCRAMBLE_PER_HINT = 3; // hints to start with, and bonus words for one more

// The hint button: a flame that fills like a thermometer as bonus words come in.
const SCRAMBLE_FLAME = "M31 2C34 14 46 19 46 31c3-2 4-6 4-10 6 8 8 17 8 26 0 17-12 27-28 27S2 64 2 47c0-10 5-18 12-25 0 7 2 11 6 13-2-12 3-24 11-33z";
// Where the surface sits for 0, 1, 2 and 3 words. A flame is widest low down, so these are set by
// eye to look like thirds, not by height.
const SCRAMBLE_FILL = [80, 55, 39, -4];
const scrambleFlame = () => `<svg viewBox="0 0 60 76" aria-hidden="true">
  <defs><clipPath id="scr-flame-clip"><path d="${SCRAMBLE_FLAME}"/></clipPath></defs>
  <path class="glass" d="${SCRAMBLE_FLAME}"/>
  <g clip-path="url(#scr-flame-clip)"><g class="level"><path class="liquid" d="M-20 4q5-3 10 0t10 0 10 0 10 0 10 0 10 0 10 0 10 0 10 0 10 0V100H-20z"/></g></g>
  <path class="core" d="M30 36c4 9 15 13 15 24 0 8-6 12-15 12s-15-4-15-12c0-11 11-15 15-24z"/>
  <path class="rim" d="${SCRAMBLE_FLAME}"/>
  <text x="30" y="63" text-anchor="middle"></text>
</svg>`;

let scrambleKey = null; // the typing handler while Word Scramble is up

function scrambleGame(box) {
  const s = acStat("scramble");
  s.level ||= 1;
  const level = SCRAMBLE_LEVELS[(s.level - 1) % SCRAMBLE_LEVELS.length]; // round again after the last
  const letters = [...level.find.at(-1)];
  // Where this level stands, so closing the game keeps it: { found, bonus, shown: { word: letters hinted }, hints, secs, score, streak }
  const at = (s.now ||= { found: [], bonus: [], shown: {}, hints: 0, secs: 0 });
  at.score ||= 0;
  at.streak ||= 0;
  at.flames ??= FLAMES;
  s.score ||= 0; // points from every level
  s.hints ??= SCRAMBLE_HINTS; // hints in hand, carried between levels
  s.toward ||= 0; // bonus words toward the next hint, counted across levels
  at.earned ||= 0; // hints earned on this level
  at.toward0 ??= s.toward; // where the count stood when it began
  let order = scrambleMix(letters), picked = [], tapping = false, drag = null, over = false, began = Date.now();
  const combo = () => `×${Math.min(Math.max(at.streak, 1), 3)}`;
  box.innerHTML = `
    ${acEmbers()}
    ${acHud([["scramble-score", acNum(s.score), "Score"], ["scramble-combo", combo(), "Combo"], ["scramble-flames", flamesHtml(at.flames), "Flames"]])}
    ${acHost("Find all the words!")}
    <div class="scr-board">
      <h4 class="scr-ribbon"><img src="/squad/ember-curious.webp" width="24" height="24" alt="">Level ${s.level}<small id="scramble-found"></small></h4>
      ${level.find.map((w) => `<div class="scr-word" data-word="${w}">${"<i></i>".repeat(w.length)}</div>`).join("")}</div>
    <button type="button" class="scr-now" id="scramble-now" aria-live="polite"></button>
    <div class="scr-play">
      <button type="button" class="scr-tool" id="scramble-shuffle" aria-label="Shuffle the letters">⟳</button>
      <div class="scr-wheel"><svg viewBox="0 0 100 100" aria-hidden="true"><polyline></polyline></svg></div>
      <button type="button" class="scr-hint" id="scramble-hint"><b></b>${scrambleFlame()}</button>
    </div>
    <p class="ac-note">${SCRAMBLE_PER_HINT} bonus words unlock a free hint. A wrong word puts out a flame.</p>`;
  const wheel = box.querySelector(".scr-wheel");
  const line = wheel.querySelector("polyline");
  const now = box.querySelector("#scramble-now");
  const spot = (i) => {
    const a = (i / letters.length) * Math.PI * 2;
    return [50 + 34 * Math.sin(a), 50 - 34 * Math.cos(a)];
  };
  wheel.insertAdjacentHTML("beforeend", letters.map((l, i) => `<button type="button" class="scr-letter" data-letter="${i}">${l}</button>`).join(""));
  const keys = [...wheel.querySelectorAll(".scr-letter")];
  const place = () => keys.forEach((el, i) => {
    const [x, y] = spot(order.indexOf(i));
    el.style.left = `${x}%`;
    el.style.top = `${y}%`;
  });
  const spelled = () => picked.map((i) => letters[i]).join("");
  const draw = (point) => {
    keys.forEach((el, i) => el.classList.toggle("on", picked.includes(i)));
    const path = picked.map((i) => spot(order.indexOf(i)));
    if (point && path.length) path.push(point);
    line.setAttribute("points", path.join(" "));
    now.textContent = spelled();
    now.className = `scr-now${picked.length ? " live" : ""}`;
  };
  const board = (fresh) => {
    for (const w of level.find) {
      const row = box.querySelector(`[data-word="${w}"]`);
      const done = at.found.includes(w);
      [...row.children].forEach((el, i) => {
        el.textContent = done || i < (at.shown[w] || 0) ? w[i] : "";
        el.className = done ? "on" : el.textContent ? "hint" : "";
        el.style.setProperty("--n", i);
      });
      row.classList.toggle("fresh", w === fresh);
    }
    acSet("scramble-found", `${at.found.length}/${level.find.length}`);
    acSet("scramble-score", acNum(s.score));
    acSet("scramble-combo", combo());
  };
  const flare = () => acFlare(1 + ((at.found.length + at.bonus.length - 1) % SCRAMBLE_HEATS));
  const host = (mood, text) => acSay(box, mood, text);
  // The count of hints sits beside the flame; the flame holds the bonus words toward the next.
  const hints = box.querySelector("#scramble-hint");
  const hintLabel = () => hints.setAttribute("aria-label", `Use a hint, ${s.hints} left. ${s.toward} of ${SCRAMBLE_PER_HINT} bonus words toward the next.`);
  const hintCount = () => {
    hints.querySelector("b").textContent = s.hints;
    hints.classList.toggle("empty", !s.hints);
    hintLabel();
  };
  const meter = (n = s.toward) => {
    hints.style.setProperty("--y", `${SCRAMBLE_FILL[n]}px`);
    hints.querySelector("text").textContent = `${n}/${SCRAMBLE_PER_HINT}`;
    hints.classList.toggle("full", n >= SCRAMBLE_PER_HINT);
    hintLabel();
  };
  const score = (points, from) => {
    at.score += points;
    s.score += points;
    acFloat(from, `+${acNum(points)}`, "var(--torch)");
  };
  // The pill says what happened to the last word, then empties.
  const say = (text, kind) => {
    picked = [];
    tapping = false;
    draw();
    now.textContent = text;
    now.className = `scr-now ${kind}`;
    acLater(() => !picked.length && draw(), 900);
  };
  const finish = () => {
    over = true;
    acFlare("done");
    const secs = Math.max(1, Math.round(at.secs + (Date.now() - began) / 1000));
    const hints = at.hints, bonus = at.bonus.length, done = s.level;
    const extra = SCRAMBLE_CLEAR + (hints ? 0 : SCRAMBLE_CLEAN);
    score(extra, box.querySelector(".scr-ribbon"));
    acSet("scramble-score", acNum(s.score));
    const points = at.score;
    s.best = Math.max(s.best, done);
    s.level++;
    s.plays++;
    delete s.now;
    acSave();
    acCount(107, secs, hints);
    acLater(() => acResult(box, `Level ${done} complete!`, `+${acNum(points)} points · ${bonus} bonus word${bonus === 1 ? "" : "s"} · ${hints} hint${hints === 1 ? "" : "s"}`, () => scrambleOpen(box), { win: true, stars: !hints ? 3 : hints <= 2 ? 2 : 1, label: "Next level", hero: "ember-triumphant" }), 900);
  };
  const found = (word, spelledIt = false) => {
    at.found.push(word);
    const row = box.querySelector(`[data-word="${word}"]`);
    if (spelledIt) {
      at.streak++;
      score(SCRAMBLE_PTS[word.length] * Math.min(at.streak, 3), row);
      host("triumphant", acPick(SCRAMBLE_CHEERS));
      if (at.streak >= 2) acStamp(`Combo ${combo()}`, "var(--ember)");
    }
    board(word);
    flare();
    acBuzz(15);
    burstFrom(box.querySelector(`[data-word="${word}"]`));
    acSave();
    if (at.found.length === level.find.length) finish();
  };
  const submit = () => {
    const word = spelled();
    if (over || word.length < 2) return say("", "");
    if (word.length < 3) return say("Too short", "");
    if (at.found.includes(word) || at.bonus.includes(word)) return say("Already found", "");
    if (level.find.includes(word)) {
      say(word, "good");
      return found(word, true);
    }
    if (level.extra.includes(word)) {
      at.bonus.push(word);
      score(SCRAMBLE_BONUS, now);
      if (++s.toward >= SCRAMBLE_PER_HINT) {
        s.toward = 0;
        s.hints++;
        at.earned++;
        hintCount();
        acFloat(hints, "+1 hint", "var(--ember)");
        host("triumphant", "Free hint unlocked!");
        meter(SCRAMBLE_PER_HINT); // fills right up, then starts again
        acLater(meter, 1400);
      } else {
        const more = SCRAMBLE_PER_HINT - s.toward;
        host("triumphant", `Bonus word! ${more} more for a free hint.`);
        meter();
      }
      acSave();
      board();
      flare();
      acBuzz(15);
      return say(`Bonus: ${word}`, "good");
    }
    acBuzz([60, 40, 60]);
    say(word, "bad");
    acShake(now);
    at.streak = 0;
    at.flames--;
    box.querySelector("#scramble-flames").innerHTML = flamesHtml(at.flames);
    host("curious", at.flames === 1 ? "Careful, one flame left." : "Hmm, not that one.");
    acSave();
    board();
    if (!at.flames) fail();
  };
  // No flames left: the level starts over, without the points it had earned.
  const fail = () => {
    over = true;
    const done = at.found.length;
    s.score -= at.score;
    s.hints = Math.max(0, s.hints - at.earned); // or restarting would farm them
    s.toward = at.toward0;
    s.plays++;
    delete s.now;
    acSave();
    acLater(() => acResult(box, "Out of flames!", `You found ${done} of ${level.find.length} words.`, () => scrambleOpen(box), { label: "Try again", hero: "ember-curious" }), 700);
  };
  const add = (i) => {
    if (over || picked.includes(i)) return;
    picked.push(i);
    acBuzz(8);
    draw();
  };
  // Swiping: the pointer picks up each letter it crosses; going back over the one before drops the last.
  const point = (e) => {
    const r = wheel.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 100, ((e.clientY - r.top) / r.height) * 100];
  };
  const under = ([x, y]) => keys.findIndex((_, i) => {
    const [a, b] = spot(order.indexOf(i));
    return Math.hypot(a - x, b - y) < 13;
  });
  wheel.onpointerdown = (e) => {
    const i = under(point(e));
    if (over || i < 0) return;
    e.preventDefault();
    wheel.setPointerCapture?.(e.pointerId);
    if (!tapping) picked = [];
    drag = { first: i, moved: false };
    add(i);
  };
  wheel.onpointermove = (e) => {
    if (!drag) return;
    const p = point(e), i = under(p);
    if (i >= 0 && i !== drag.first) drag.moved = true;
    if (i >= 0 && i === picked.at(-2)) picked.pop();
    else if (i >= 0) add(i);
    draw(p);
  };
  wheel.onpointerup = () => {
    if (!drag) return;
    const swiped = drag.moved;
    drag = null;
    if (swiped) return submit();
    tapping = true; // tapped one at a time: the word above sends it
    draw();
  };
  wheel.onpointercancel = () => { drag = null; picked = []; draw(); };
  // Enter or Space on a focused letter (pointers are handled above).
  wheel.onclick = (e) => {
    const b = e.target.closest("[data-letter]");
    if (b && !e.detail) { tapping = true; add(Number(b.dataset.letter)); }
  };
  now.onclick = () => picked.length && submit();
  box.querySelector("#scramble-shuffle").onclick = () => {
    if (over) return;
    order = scrambleMix(order);
    picked = [];
    place();
    draw();
    acBuzz(8);
  };
  box.querySelector("#scramble-hint").onclick = () => {
    const word = level.find.find((w) => !at.found.includes(w));
    if (over || !word) return;
    if (!s.hints) return host("curious", `Find ${SCRAMBLE_PER_HINT - s.toward} more bonus word${SCRAMBLE_PER_HINT - s.toward === 1 ? "" : "s"} for a hint.`);
    s.hints--;
    hintCount();
    at.shown[word] = (at.shown[word] || 0) + 1;
    at.hints++;
    at.streak = 0;
    host("curious", "Here's a letter.");
    acSave();
    if (at.shown[word] >= word.length) return found(word);
    board();
  };
  scrambleKey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Enter" && picked.length) { e.preventDefault(); return submit(); }
    if (e.key === "Backspace") { e.preventDefault(); picked.pop(); return draw(); }
    const i = letters.findIndex((l, k) => l === e.key.toLowerCase() && !picked.includes(k));
    if (i >= 0) { tapping = true; add(i); }
  };
  // Time on the level adds up over visits.
  const bank = () => {
    at.secs += (Date.now() - began) / 1000;
    began = Date.now();
    if (!over) acSave();
  };
  scrambleLeave = bank;
  place();
  board();
  draw();
  hintCount();
  meter();
}
let scrambleLeave = null;
// A new order for the wheel.
function scrambleMix(list) {
  const start = list.map((_, i) => i);
  const was = typeof list[0] === "number" ? list.join() : start.join();
  let out;
  do out = memShuffle([...start]); while (out.join() === was);
  return out;
}
function scrambleOpen(box) {
  acClear();
  scrambleGame(box);
}

/* ---------- the arcade dialog ---------- */

const AC_GAMES = {
  merge: ["Heat Merge", mergeGame],
  scramble: ["Word Scramble", scrambleGame],
};

// The rest countdown above an arcade game (session.js ticks it). When the rest ends the game closes.
function arcadeRestTick() {
  const dlg = $("#arcade");
  let bar = $("#arcade-rest");
  if (!dlg?.open || !session?.rest || session.rest.up) return void bar?.remove();
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "arcade-rest";
    bar.className = "sudoku-rest";
    bar.innerHTML = `<span class="sr-track"><i></i></span><span class="sr-txt"></span>`;
    dlg.querySelector(".bb-tabs").after(bar);
  }
  const item = sessItem(session.rest.id);
  bar.style.setProperty("--p", restLeft() / session.rest.total);
  bar.querySelector(".sr-txt").innerHTML = `<b>${fmtRest(restLeft())}</b> rest left · ${esc(item?.name ?? "")}`;
}

function openArcade(id) {
  const [name, start] = AC_GAMES[id];
  const open = $("#arcade").open; // switching tabs swaps the game in place: no dialog closing and reopening
  if (open) {
    scrambleLeave?.(); // bank the game being left
    scrambleLeave = null;
    $("#arcade").querySelectorAll(".ac-float, .ac-stamp, .ac-flash, .ac-confetti, .burst").forEach((el) => el.remove());
  }
  acClear();
  mergeKey = scrambleKey = null;
  $("#arcade-title").textContent = name;
  const box = $("#arcade-play");
  box.replaceChildren();
  $("#arcade").dataset.game = id; // each game has its own colors
  for (const t of $("#arcade").querySelectorAll("[data-bb]")) {
    t.classList.toggle("active", t.dataset.bb === id);
    t.setAttribute("aria-selected", t.dataset.bb === id);
  }
  if (!open) $("#arcade").showModal();
  $("#arcade").scrollTop = 0;
  start(box);
  arcadeRestTick();
}

$("#arcade-close").addEventListener("click", () => $("#arcade").close());
$("#arcade").addEventListener("keydown", (e) => (mergeKey || scrambleKey)?.(e));
$("#arcade").addEventListener("close", () => {
  if ($("#arcade").open) return; // already on to another game (the event arrives late)
  scrambleLeave?.();
  $("#arcade-rest")?.remove();
  acClear();
  mergeKey = scrambleKey = scrambleLeave = null;
  $("#arcade-play").replaceChildren();
  $("#arcade").querySelectorAll(".ac-float, .ac-stamp, .ac-flash, .ac-confetti, .burst").forEach((el) => el.remove());
  if (current?.view === "brain") renderBrain(false); // fresh numbers after a game: no second entrance
});

/* ---------- the page ---------- */

// The way in: a blue flash with motes of light, the classroom (night or day, to match the theme) coming up behind it, then the
// page's pieces arriving one after another. A redraw after a game skips all of that.
const BRAIN_MOTES = Array.from({ length: 22 }, (_, i) =>
  `<i style="--x:${((i * 53) % 80) - 40}vw;--y:${-(14 + ((i * 37) % 50))}vh;--s:${2 + (i * 5) % 4}px;--d:${1.3 + ((i * 7) % 10) / 9}s;--w:${((i * 11) % 9) / 22}s;--l:${62 + ((i * 29) % 16)}%"></i>`).join("");
new Image().src = `/brain/academy-${document.documentElement.dataset.theme === "light" ? "light" : "dark"}.webp`;

function renderBrain(intro = true) {
  const s = acStats;
  const games = [
    ["sudoku", "sudoku", "Sudoku", "var(--blaze)", sudokuStats.completed ? `${acNum(sudokuStats.completed)} solved` : "4×4 or 9×9"],
    ["memory", "cards", "Memory Match", "var(--ember)", memStats.cleared ? `${acNum(memStats.cleared)} ${memStats.cleared === 1 ? "board" : "boards"} cleared` : "Match the squad cards"],
    ["merge", "bolt", "Heat Merge", "var(--torch)", s.merge?.best ? `Best: ${acNum(s.merge.best)}` : "Merge your way up"],
    ["scramble", "pencil", "Word Scramble", "var(--sizzle)", s.scramble?.score ? `Level ${s.scramble.level} · ${acNum(s.scramble.score)} pts` : "Swipe to find words"],
  ];
  app.innerHTML = `
    <div class="ba-room" aria-hidden="true"></div>
    ${intro ? `<div class="ba-flash" aria-hidden="true"></div><div class="ba-motes" aria-hidden="true">${BRAIN_MOTES}</div>` : ""}
    <div class="ba-page${intro ? " ba-intro" : ""}">
    ${topBarHtml()}
    <header class="page-head"><h1>Brain Academy</h1></header>
    <div class="ba-pair">${games.map(([id, icon, name, color, line], i) => `
      <button type="button" class="ba-tile" data-act="brain-play" data-game="${id}" style="--room:${color};--i:${i}">
        <img src="/icons/${icon}.webp" width="52" height="52" alt=""><b>${name}</b><small>${esc(line)}</small>
      </button>`).join("")}</div>
    <section class="ba-hero"><span class="ba-embers" aria-hidden="true">${"<i></i>".repeat(10)}</span><span class="ba-bust" data-act="ember-poke" role="button" aria-label="Chat with Ember">${emberBreath("ba-art")}</span><p><b>Ember</b><span class="ba-say">Class is in session. Train your head too.</span></p></section>
    </div>`;
  fillTopStreak();
  if (intro) setTimeout(() => app.querySelectorAll(".ba-flash, .ba-motes").forEach((el) => el.remove()), 2800);
}

const EMBER_GREETING = "Class is in session. Train your head too.";

/* ---------- the chat with Ember: tap his bubble ---------- */
const CHATTERS = {
  ember: { name: "Ember", strip: "/squad/ember-breath.webp", aspect: "151 / 360", greeting: EMBER_GREETING },
  torch: { name: "Torch", strip: "/squad/torch-breath.webp", aspect: "300 / 305", greeting: "Let's light it up today. What are we working on?" },
  spark: { name: "Spark", strip: "/squad/spark-breath.webp", aspect: "300 / 274", greeting: "Ready to move? Log a run, ride or row and I'll cheer you on." },
  blaze: { name: "Blaze", strip: "/squad/blaze-breath.webp", aspect: "300 / 305", greeting: "This is where we build. What are we training?" },
  sizzle: { name: "Sizzle", strip: "/squad/sizzle-breath.webp", aspect: "300 / 340", greeting: "Hungry? Tell me what you're cooking up today." },
};
const chatLogs = { ember: [], sizzle: [], blaze: [], spark: [], torch: [] }; // { role: "user" | "assistant", text } kept while the app is open
let emberBusy = false, emberLeftToday = null;
const emberAvatar = (who = "ember") => `<span class="ec-av" data-who="${who}"><span class="breath-sprite" style="--idle:url(${CHATTERS[who].strip}); aspect-ratio:${CHATTERS[who].aspect}"><i></i><i></i><i></i></span></span>`;
const emberMsgHtml = (m, who = "ember") => m.role === "user"
  ? `<div class="ec-row me"><div class="ec-msg">${esc(m.text)}</div></div>`
  : `<div class="ec-row">${emberAvatar(who)}<div class="ec-msg">${esc(m.text)}</div></div>`;

function openEmberChat(who = "ember") {
  if ($(".ec-sheet")) return;
  const emberLog = chatLogs[who], c = CHATTERS[who];
  if (!emberLog.length) emberLog.push({ role: "assistant", text: (who === "ember" && $(".ba-say")?.textContent) || c.greeting });
  const el = document.createElement("div");
  el.className = "ec-sheet";
  el.dataset.who = who;
  el.innerHTML = `<div class="ec-backdrop" data-ec="close"></div>
    <section class="ec-panel" role="dialog" aria-label="Chat with ${c.name}">
      <header class="ec-head">${emberAvatar(who)}<span class="ec-who"><b>${c.name}</b><small><i></i>Online</small></span>
        <button type="button" class="icon-btn" data-ec="close" aria-label="Close chat">\u2715</button></header>
      <p class="ec-left" hidden></p>
      <div class="ec-log" aria-live="polite">${emberLog.map((m) => emberMsgHtml(m, who)).join("")}</div>
      <form class="ec-form" autocomplete="off"><input class="ec-in" type="text" maxlength="280" placeholder="Message ${c.name}\u2026" enterkeyhint="send" aria-label="Message ${c.name}"><button type="submit" class="ec-send" aria-label="Send">\u27A4</button></form>
      <p class="ec-rules">${c.name} keeps chats friendly and on topic.</p>
    </section>`;
  document.body.appendChild(el);
  const log = el.querySelector(".ec-log"), input = el.querySelector(".ec-in");
  const toEnd = () => { log.scrollTop = log.scrollHeight; };
  const note = el.querySelector(".ec-left"), send = el.querySelector(".ec-send");
  // Messages left today: shown when running low, and the box closes at zero.
  const showLeft = (left) => {
    if (left == null) return;
    emberLeftToday = left;
    note.hidden = left > 5;
    note.textContent = left > 0 ? `${left} message${left === 1 ? "" : "s"} left today` : `${c.name} is out of juice for today. See you tomorrow!`;
    input.disabled = send.disabled = left <= 0;
    if (left <= 0) input.placeholder = "Back tomorrow";
  };
  if (emberLeftToday != null) showLeft(emberLeftToday);
  api("coach/chat").then((r) => showLeft(r.left)).catch(() => {});
  toEnd();
  const fit = () => el.style.setProperty("--vvh", `${window.visualViewport?.height || window.innerHeight}px`);
  fit();
  window.visualViewport?.addEventListener("resize", fit);
  const close = () => { window.visualViewport?.removeEventListener("resize", fit); el.classList.add("out"); setTimeout(() => el.remove(), 220); };
  el.addEventListener("click", (e) => { if (e.target.closest('[data-ec="close"]')) close(); });
  el.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  el.querySelector("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || emberBusy) return;
    input.value = "";
    emberBusy = true;
    emberLog.push({ role: "user", text });
    log.insertAdjacentHTML("beforeend", emberMsgHtml({ role: "user", text }, who));
    log.insertAdjacentHTML("beforeend", `<div class="ec-row ec-wait">${emberAvatar(who)}<div class="ec-msg"><span class="ba-typing"><i></i><i></i><i></i></span></div></div>`);
    toEnd();
    let reply;
    try {
      const r = await api("coach/chat", { body: { who, messages: emberLog.slice(-6) } });
      reply = r.reply;
      showLeft(r.left);
    } catch (ex) {
      reply = ex?.message || "My signal dropped. Try again?";
      if (/out of juice|taking a break/i.test(reply)) showLeft(0);
    }
    log.querySelector(".ec-wait")?.remove();
    const m = { role: "assistant", text: reply };
    emberLog.push(m);
    log.insertAdjacentHTML("beforeend", emberMsgHtml(m, who));
    toEnd();
    emberBusy = false;
    input.focus();
  });
  setTimeout(() => input.focus({ preventScroll: true }), 350);
}


app.addEventListener("click", (e) => {
  const bust = e.target.closest('[data-act="ember-poke"]');
  if (!bust) return;
  const hero = bust.closest(".ba-hero");
  bust.classList.remove("poke"); void bust.offsetWidth; bust.classList.add("poke");
  const box = hero.querySelector(".ba-embers");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduce) {
    const br = bust.getBoundingClientRect(), bx = box.getBoundingClientRect();
    const cx = br.left + br.width / 2 - bx.left, cy = br.top + br.height * .4 - bx.top;
    const sparks = [...box.children];
    for (let k = 0; k < 10; k++) { const i = document.createElement("i"); i.className = "x"; box.appendChild(i); sparks.push(i); }
    sparks.forEach((el, k) => {
      const a = (k / sparks.length) * Math.PI * 2 + Math.random() * .5, d = 70 + Math.random() * 70;
      const x0 = el.classList.contains("x") ? cx : el.offsetLeft, y0 = el.classList.contains("x") ? cy : el.offsetTop;
      const dx = Math.cos(a) * d, dy = Math.sin(a) * d;
      const anim = el.animate([
        { opacity: 1, transform: `translate(${cx - x0}px, ${cy - y0}px) scale(.4)`, offset: 0 },
        { opacity: 1, transform: `translate(${cx - x0 + dx}px, ${cy - y0 + dy}px) scale(1.5)`, offset: .45 },
        { opacity: 0, transform: `translate(${cx - x0 + dx * 1.3}px, ${cy - y0 + dy * 1.3 + 24}px) scale(.2)` },
      ], { duration: 750 + Math.random() * 250, easing: "cubic-bezier(.15,.7,.3,1)" });
      if (el.classList.contains("x")) anim.onfinish = () => el.remove();
    });
  }
  acBuzz(12);
  setTimeout(openEmberChat, reduce ? 0 : 320); // the motes burst, then the chat opens
});

app.addEventListener("click", (e) => {
  const b = e.target.closest('[data-act="brain-play"]');
  if (!b) return;
  const id = b.dataset.game;
  const r = b.getBoundingClientRect();
  if (id === "sudoku" || id === "memory") openSudoku({ game: id });
  else openArcade(id);
  flameBurst(r.left + r.width / 2, r.top + r.height / 2); // after opening, so it flies over the game
  acBuzz(15);
});
