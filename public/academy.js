// Brain Academy (#/brain): four rooms of two games each. Sudoku and Memory Match are the brain
// break's own games (app.js, memory.js). The other six live here and play in the #arcade dialog:
// Spark Says, Hot Spots, Heat Merge, Mental Math, the Stroop Test and the Reaction Test. A good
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
const acLater = (fn, ms) => acTimers.push(setTimeout(fn, ms));
const acEvery = (fn, ms) => acTimers.push(setInterval(fn, ms));
function acClear() {
  acTimers.forEach((t) => { clearTimeout(t); clearInterval(t); });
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
function acResult(box, title, line, again, { win = false, best = false, stars = 0 } = {}) {
  box.querySelector(".ac-result")?.remove();
  box.insertAdjacentHTML("beforeend", `<div class="ac-result${win ? " win" : ""}" role="status">
    <span class="ac-hero">${win ? `<i class="daily-rays" aria-hidden="true"></i>` : ""}<img src="/squad/${acPick(win ? AC_WINNERS : AC_LOSERS)}.webp" width="120" height="120" alt=""></span>
    ${stars ? `<span class="ac-stars" aria-label="${stars} of 3 stars">${[1, 2, 3].map((n) => `<i class="${n <= stars ? "on" : ""}" style="--n:${n}">★</i>`).join("")}</span>` : ""}
    <b>${title}</b><span>${line.replace(" · New best!", "").replace("New best!", "")}</span>
    ${best ? `<em class="ac-best">New best!</em>` : ""}
    <button type="button" class="primary">Play again</button></div>`);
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

/* ---------- Spark Says: watch the squad light up, then repeat it ---------- */

const SAYS_PADS = [
  ["torch", "Torch", "/squad/torch-excited.webp", 330],
  ["ember", "Ember", "/squad/ember-curious.webp", 392],
  ["sizzle", "Sizzle", "/squad/sizzle-delighted.webp", 494],
  ["blaze", "Blaze", "/squad/blaze-confident.webp", 587],
  ["spark", "Spark", "/squad/spark-excited.webp", 659],
];
// The wheel: each flame's wedge, clockwise from the top, in the order of SAYS_PADS.
const SAYS_ANGLE = { spark: 0, ember: 72, blaze: 144, sizzle: 216, torch: 288 };
const saysAt = (deg, r) => [200 + r * Math.sin((deg * Math.PI) / 180), 200 - r * Math.cos((deg * Math.PI) / 180)].map((n) => Math.round(n * 10) / 10);

// One rounded window in the frame, between two spokes of even width.
function saysWindow(mid) {
  const outer = 160, inner = 66, half = 10, round = 22;
  const edge = (r, side) => mid + side * (36 - (Math.asin(half / r) * 180) / Math.PI);
  const turn = (r) => ((round / r) * 180) / Math.PI;
  const P = (deg, r) => saysAt(deg, r).join(" ");
  return `M${P(edge(outer, -1) + turn(outer), outer)} A${outer} ${outer} 0 0 1 ${P(edge(outer, 1) - turn(outer), outer)}
    Q${P(edge(outer, 1), outer)} ${P(edge(outer - round, 1), outer - round)} L${P(edge(inner + 14, 1), inner + 14)}
    Q${P(edge(inner, 1), inner)} ${P(edge(inner, 1) - turn(inner) / 2, inner)} A${inner} ${inner} 0 0 0 ${P(edge(inner, -1) + turn(inner) / 2, inner)}
    Q${P(edge(inner, -1), inner)} ${P(edge(inner + 14, -1), inner + 14)} L${P(edge(outer - round, -1), outer - round)}
    Q${P(edge(outer, -1), outer)} ${P(edge(outer, -1) + turn(outer), outer)} Z`;
}

// TorchRep's frame: ember-dark metal with gold trim, a flame for a crown, flame laurels, Torch in
// the middle and the name on a ribbon.
function saysFrame() {
  const windows = Object.values(SAYS_ANGLE).map(saysWindow);
  const ring = (r) => `M200 ${200 - r}a${r} ${r} 0 1 1 -.1 0Z`;
  const flame = "M0 24C-13 24-22 16-22 3c0-11 8-17 12-25 2 6 4 9 8 11C-5-24 1-34 12-40c-1 12 4 18 10 26 4 6 6 11 6 18C28 16 16 24 0 24Z";
  const wisp = (x, y, turn, size) => `<path d="${flame}" transform="translate(${x} ${y}) rotate(${turn}) scale(${size})" fill="url(#says-fire)" stroke="#4a1606" stroke-width="${3 / size}"/>`;
  // Five flames climbing each side, biggest in the middle, like a laurel.
  const laurel = [[232, 0.46], [248, 0.62], [266, 0.7], [284, 0.62], [300, 0.46]]
    .map(([deg, size]) => { const [x, y] = saysAt(deg, 180); return wisp(x, y, deg - 270 - 14, size); }).join("");
  return `<svg class="says-frame" viewBox="0 0 400 400" aria-hidden="true">
    <defs>
      <linearGradient id="says-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe36b"/><stop offset="1" stop-color="#ff9600"/></linearGradient>
      <linearGradient id="says-fire" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd52e"/><stop offset=".55" stop-color="#ff8a00"/><stop offset="1" stop-color="#ff4b2b"/></linearGradient>
      <linearGradient id="says-metal" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8a2e0c"/><stop offset=".5" stop-color="#4a1606"/><stop offset="1" stop-color="#7a2408"/></linearGradient>
      <clipPath id="says-hub"><circle cx="200" cy="200" r="46"/></clipPath>
    </defs>
    <path d="${ring(180)} ${windows.join(" ")}" fill="url(#says-metal)" fill-rule="evenodd"/>
    <path d="${windows.join(" ")}" fill="none" stroke="url(#says-gold)" stroke-width="4"/>
    <circle cx="200" cy="200" r="180" fill="none" stroke="#ff8a00" stroke-width="9"/>
    <circle cx="200" cy="200" r="173" fill="none" stroke="url(#says-gold)" stroke-width="4"/>
    ${laurel}<g transform="translate(400 0) scale(-1 1)">${laurel}</g>
    <circle cx="200" cy="200" r="52" fill="url(#says-gold)" stroke="#4a1606" stroke-width="3"/>
    <image href="/brand/icon-192.png" x="151" y="151" width="98" height="98" clip-path="url(#says-hub)"/>
    ${wisp(176, 34, -26, 0.62)}${wisp(224, 34, 26, 0.62)}${wisp(200, 28, 0, 1.05)}
    <path d="M88 350l34 4v34l-34 4 11-21zM312 350l-34 4v34l34 4-11-21z" fill="#d9480f" stroke="#4a1606" stroke-width="3" stroke-linejoin="round"/>
    <path d="M110 352q90 22 180 0v34q-90 22-180 0z" fill="url(#says-fire)" stroke="#4a1606" stroke-width="3" stroke-linejoin="round"/>
    <text x="200" y="388" text-anchor="middle" font-size="22" font-weight="900" letter-spacing="2" fill="#fff" stroke="#4a1606" stroke-width="4" paint-order="stroke">TORCHREP</text>
    <path d="M200 318l7 14 15 2-11 11 3 16-14-8-14 8 3-16-11-11 15-2z" fill="url(#says-gold)" stroke="#4a1606" stroke-width="3" stroke-linejoin="round"/>
  </svg>`;
}

// A wedge button, clipped to its slice of the wheel, with its flame in the window.
function saysPad([who, name, art], i) {
  const mid = SAYS_ANGLE[who];
  const pct = ([x, y]) => `${x / 4}% ${y / 4}%`;
  const slice = [[200, 200], ...[-36, -24, -12, 0, 12, 24, 36].map((d) => saysAt(mid + d, 178))].map(pct).join(", ");
  const [x, y] = saysAt(mid, 113);
  return `<button type="button" class="says-pad ${who}" data-pad="${i}" aria-label="${name}" style="clip-path:polygon(${slice});--x:${x / 4}%;--y:${y / 4}%"><img src="${art}" width="96" height="96" alt=""></button>`;
}

let saysAudio = null;
function saysTone(freq, ms = 260) {
  try {
    saysAudio ||= new (window.AudioContext || window.webkitAudioContext)();
    saysAudio.resume?.();
    const osc = saysAudio.createOscillator(), gain = saysAudio.createGain();
    const t = saysAudio.currentTime;
    osc.type = "triangle";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.18, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + ms / 1000);
    osc.connect(gain).connect(saysAudio.destination);
    osc.start(t);
    osc.stop(t + ms / 1000);
  } catch { /* no sound */ }
}

function saysGame(box) {
  let seq = [], at = 0, mine = false, began = 0;
  box.innerHTML = `
    ${acHud([["says-round", 0, "Round"], ["says-best", acStat("says").best, "Best"]])}
    <p class="ac-status" id="says-status" aria-live="polite">Watch the squad, then tap them in the same order.</p>
    <div class="says-wheel">${SAYS_PADS.map(saysPad).join("")}${saysFrame()}</div>
    <button type="button" class="primary ac-start">Start</button>`;
  const pads = [...box.querySelectorAll(".says-pad")];
  const light = (i) => {
    replay(pads[i], "on");
    saysTone(SAYS_PADS[i][3]);
    acLater(() => pads[i].classList.remove("on"), 280);
  };
  const next = () => {
    seq.push(acRand(0, SAYS_PADS.length - 1));
    mine = false;
    at = 0;
    acSet("says-round", seq.length);
    acSet("says-status", "Watch…");
    const step = Math.max(340, 640 - seq.length * 25); // quicker as it grows
    seq.forEach((p, i) => acLater(() => light(p), 600 + i * step));
    acLater(() => { mine = true; acSet("says-status", "Your turn!"); }, 600 + seq.length * step);
  };
  box.querySelector(".ac-start").onclick = (e) => {
    e.currentTarget.hidden = true;
    saysTone(SAYS_PADS[0][3], 1); // wakes the sound on a tap, as iPhones require
    seq = [];
    began = Date.now();
    next();
  };
  pads.forEach((pad, i) => (pad.onclick = () => {
    if (!mine) return;
    light(i);
    acBuzz(10);
    if (i === seq[at]) burstFrom(pad);
    if (i !== seq[at]) {
      mine = false;
      const done = seq.length - 1;
      acStat("says").plays++;
      acSave();
      acBuzz([80, 60, 80]);
      saysTone(140, 500);
      acShake(box.querySelector(".says-wheel"));
      acFlash("var(--go)");
      acSet("says-status", "");
      return acResult(box, done >= 5 ? "Great run!" : "Not quite!", `You repeated ${done} in a row.`, () => saysGame(box), { win: done >= 5, stars: done >= 10 ? 3 : done >= 7 ? 2 : done >= 5 ? 1 : 0 });
    }
    if (++at < seq.length) return;
    mine = false;
    if (seq.length > acStat("says").best) {
      acStat("says").best = seq.length;
      acSave();
      acSet("says-best", seq.length);
    }
    if (seq.length === 5) acCount(101, (Date.now() - began) / 1000);
    acSet("says-status", "Nice!");
    const hot = seq.length % 5 === 0;
    acStamp(hot ? `${seq.length} in a row!` : acPick(["Nice!", "Yes!", "Sharp!", "Got it!"]), hot ? "var(--torch)" : AC_COLORS[seq.length % 4]);
    if (hot) acConfetti(30);
    acLater(next, 500);
  }));
}

/* ---------- Hot Spots: clear the field without stepping on a flame ---------- */

const HOT_N = 8, HOT_COUNT = 10;
const hotAround = (i) => {
  const r = Math.floor(i / HOT_N), c = i % HOT_N, out = [];
  for (let y = r - 1; y <= r + 1; y++) for (let x = c - 1; x <= c + 1; x++) if (y >= 0 && y < HOT_N && x >= 0 && x < HOT_N && (y !== r || x !== c)) out.push(y * HOT_N + x);
  return out;
};

function hotGame(box) {
  const cells = Array.from({ length: HOT_N * HOT_N }, () => ({ hot: false, open: false, flag: false }));
  let laid = false, over = false, began = 0, flagging = false, held = false, hold = 0;
  box.innerHTML = `
    ${acHud([["hot-left", HOT_COUNT, "Hot spots"], ["hot-time", 0, "Seconds"], ["hot-best", acStat("mines").best || "–", "Best time"]])}
    <p class="ac-status">A number counts the hot spots touching that tile.</p>
    <div class="hot-grid" style="--n:${HOT_N}">${cells.map((_, i) => `<button type="button" data-cell="${i}"></button>`).join("")}</div>
    <div class="ac-row"><button type="button" class="ghost" id="hot-flag" aria-pressed="false">⚑ Flag mode: off</button><button type="button" class="ghost" id="hot-new">New field</button></div>
    <p class="ac-note">Or press and hold a tile to flag it.</p>`;
  const grid = box.querySelector(".hot-grid");
  const draw = () => {
    cells.forEach((c, i) => {
      const el = grid.children[i];
      const n = c.open && !c.hot ? hotAround(i).filter((k) => cells[k].hot).length : 0;
      el.className = c.open ? (c.hot ? "open hot" : `open n${n}`) : c.flag ? "flag" : "";
      el.innerHTML = c.open ? (c.hot ? ico("fire") : n || "") : c.flag ? "⚑" : "";
      el.setAttribute("aria-label", `Row ${Math.floor(i / HOT_N) + 1}, column ${(i % HOT_N) + 1}: ${c.open ? (c.hot ? "hot spot" : n ? `${n} nearby` : "clear") : c.flag ? "flagged" : "hidden"}`);
    });
    acSet("hot-left", HOT_COUNT - cells.filter((c) => c.flag).length);
  };
  const secs = () => (began ? Math.floor((Date.now() - began) / 1000) : 0);
  // The first tap is always safe, with clear ground around it.
  const lay = (first) => {
    const safe = new Set([first, ...hotAround(first)]);
    const spots = cells.map((_, i) => i).filter((i) => !safe.has(i));
    for (let k = 0; k < HOT_COUNT; k++) cells[spots.splice(acRand(0, spots.length - 1), 1)[0]].hot = true;
    laid = true;
    began = Date.now();
    acEvery(() => !over && acSet("hot-time", secs()), 500);
  };
  const flag = (i) => {
    if (over || cells[i].open) return;
    cells[i].flag = !cells[i].flag;
    acBuzz(15);
    draw();
  };
  // Newly opened tiles flip in as a ripple out from the tap.
  const ripple = (opened, from) => opened.forEach((k) => {
    const el = grid.children[k];
    el.style.setProperty("--d", `${Math.hypot((k % HOT_N) - (from % HOT_N), Math.floor(k / HOT_N) - Math.floor(from / HOT_N)) * 45}ms`);
    el.classList.add("reveal");
  });
  const dig = (i) => {
    if (over || cells[i].open || cells[i].flag) return;
    const shut = cells.map((c, k) => (c.open ? -1 : k)).filter((k) => k >= 0);
    if (!laid) lay(i);
    const queue = [i];
    while (queue.length) {
      const k = queue.pop();
      if (cells[k].open || cells[k].flag) continue;
      cells[k].open = true;
      if (!cells[k].hot && !hotAround(k).some((a) => cells[a].hot)) queue.push(...hotAround(k));
    }
    if (cells[i].hot) {
      over = true;
      cells.forEach((c) => c.hot && (c.open = true));
      acStat("mines").plays++;
      acSave();
      acBuzz([100, 60, 160]);
      draw();
      ripple(shut.filter((k) => cells[k].open), i);
      acShake(box);
      acFlash("var(--go)");
      cells.map((c, k) => (c.hot ? k : -1)).filter((k) => k >= 0).slice(0, 6).forEach((k, n) => acLater(() => burstFrom(grid.children[k]), n * 90));
      return acLater(() => acResult(box, "Too hot!", "You stepped on a flame.", () => hotOpen(box)), 900);
    }
    if (cells.every((c) => c.hot || c.open)) {
      over = true;
      const t = Math.max(1, secs()), s = acStat("mines");
      const best = !s.best || t < s.best;
      if (best) s.best = t;
      s.plays++;
      s.wins = (s.wins || 0) + 1;
      acSave();
      acCount(102, t);
      acBuzz([40, 60, 40, 60, 120]);
      acSet("hot-best", s.best);
      grid.classList.add("won");
      acStamp("Cleared!", "var(--sizzle)");
      acLater(() => acResult(box, "Field cleared!", `${t}s${best ? " · New best!" : ""}`, () => hotOpen(box), { win: true, best, stars: t <= 45 ? 3 : t <= 90 ? 2 : 1 }), 900);
    }
    draw();
    const opened = shut.filter((k) => cells[k].open);
    ripple(opened, i);
    if (!over) {
      acBuzz(8);
      if (opened.length >= 10) acStamp("Whoosh!", "var(--ember)");
      if (opened.length >= 3) burstFrom(grid.children[i]);
    }
  };
  grid.onclick = (e) => {
    const b = e.target.closest("[data-cell]");
    if (!b) return;
    if (held) { held = false; return; }
    (flagging ? flag : dig)(Number(b.dataset.cell));
  };
  grid.onpointerdown = (e) => {
    const b = e.target.closest("[data-cell]");
    held = false;
    if (b) hold = setTimeout(() => { held = true; flag(Number(b.dataset.cell)); }, 380);
  };
  grid.onpointerup = grid.onpointercancel = grid.onpointerleave = () => clearTimeout(hold);
  grid.oncontextmenu = (e) => {
    e.preventDefault();
    const b = e.target.closest("[data-cell]");
    if (b && !held) { clearTimeout(hold); held = e.button !== 2; flag(Number(b.dataset.cell)); }
  };
  box.querySelector("#hot-flag").onclick = (e) => {
    flagging = !flagging;
    e.currentTarget.setAttribute("aria-pressed", flagging);
    e.currentTarget.textContent = `⚑ Flag mode: ${flagging ? "on" : "off"}`;
  };
  box.querySelector("#hot-new").onclick = () => hotOpen(box);
  draw();
}
function hotOpen(box) {
  acClear();
  hotGame(box);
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

function mergeGame(box, fresh = false) {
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
  const keep = () => { try { localStorage.setItem(AC_MERGE_KEY, JSON.stringify(state)); } catch { /* storage blocked */ } };
  box.innerHTML = `
    ${acHud([["merge-score", acNum(state.score), "Score"], ["merge-best", acNum(acStat("merge").best), "Best"]])}
    <p class="ac-status">Swipe to slide. Matching embers merge and burn hotter.</p>
    <div class="merge-board" aria-label="Board">${"<i></i>".repeat(16)}<div class="merge-tiles"></div></div>
    <div class="ac-row"><button type="button" class="ghost" id="merge-new">New game</button></div>
    <p class="ac-note">Reach 128 to count it as a brain break.</p>`;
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
  };
  const stuck = () => state.tiles.length === 16 && !["left", "right", "up", "down"].some((d) => mergeSlide(state.tiles.map((t) => ({ ...t })), d).moved);
  const end = () => {
    try { localStorage.removeItem(AC_MERGE_KEY); } catch { /* storage blocked */ }
    acStat("merge").plays++;
    acSave();
    const top = Math.max(...state.tiles.map((t) => t.v));
    acResult(box, "Board full!", `Score ${acNum(state.score)} · top ember ${top}`, () => mergeGame(box, true), { win: top >= 128, stars: top >= 512 ? 3 : top >= 256 ? 2 : top >= 128 ? 1 : 0 });
  };
  const move = (dir) => {
    if (box.querySelector(".ac-result")) return;
    const res = mergeSlide(state.tiles.map((t) => ({ ...t })), dir);
    if (!res.moved) return;
    const wasTop = Math.max(...state.tiles.map((t) => t.v));
    state.tiles = res.tiles;
    state.score += res.gained;
    add();
    const s = acStat("merge");
    s.best = Math.max(s.best, state.score);
    s.top = Math.max(s.top || 0, ...state.tiles.map((t) => t.v));
    acSave();
    if (res.gained) acBuzz(12);
    draw(res.gone);
    const merged = res.tiles.filter((t) => t.merged);
    const top = Math.max(...res.tiles.map((t) => t.v));
    acLater(() => {
      for (const t of merged) {
        const el = layer.querySelector(`[data-id="${t.id}"]`);
        if (t.v >= 8) acFloat(el, `+${t.v}`, "#fff");
        if (t.v >= 32) burstFrom(el);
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
    if (stuck()) acLater(end, 400);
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

/* ---------- Mental Math: as many as you can in 60 seconds ---------- */

// Gets harder every five right answers.
function mathQuestion(score) {
  const level = Math.min(3, Math.floor(score / 5));
  const op = acPick(level === 0 ? ["+", "−"] : ["+", "−", "×"]);
  let a, b;
  if (op === "×") { a = acRand(2, 6 + level * 2); b = acRand(2, 9); }
  else { const top = [12, 30, 70, 150][level]; a = acRand(3, top); b = acRand(2, top); if (op === "−" && b > a) [a, b] = [b, a]; }
  const answer = op === "+" ? a + b : op === "−" ? a - b : a * b;
  const choices = new Set([answer]);
  while (choices.size < 4) {
    const near = answer + acPick([-10, -3, -2, -1, 1, 2, 3, 10, op === "×" ? a : 5, op === "×" ? -a : -5]);
    if (near >= 0) choices.add(near);
  }
  return { text: `${a} ${op} ${b}`, answer, choices: [...choices].sort(() => Math.random() - 0.5) };
}

function mathGame(box) {
  let score = 0, misses = 0, streak = 0, left = 60, q = null;
  box.innerHTML = `
    ${acHud([["math-time", 60, "Seconds"], ["math-score", 0, "Right"], ["math-best", acStat("math").best, "Best"]])}
    <div class="ac-meter" id="math-meter"><i></i></div>
    <p class="ac-status" id="math-status" aria-live="polite">60 seconds. Get 10 to count it.</p>
    <div class="ac-big" id="math-q">?</div>
    <div class="ac-choices" id="math-choices"></div>
    <button type="button" class="primary ac-start">Start</button>`;
  const choices = box.querySelector("#math-choices");
  const ask = () => {
    q = mathQuestion(score);
    acSet("math-q", q.text);
    choices.innerHTML = q.choices.map((n) => `<button type="button" class="ghost" data-n="${n}">${n}</button>`).join("");
  };
  box.querySelector(".ac-start").onclick = (e) => {
    e.currentTarget.hidden = true;
    ask();
    acEvery(() => {
      acSet("math-time", --left);
      const meter = box.querySelector("#math-meter");
      meter.style.setProperty("--p", left / 60);
      meter.classList.toggle("low", left <= 10);
      if (left === 10) acStamp("10 seconds!", "var(--go)");
      if (left > 0) return;
      acClear();
      choices.innerHTML = "";
      const s = acStat("math"), best = score > s.best;
      if (best) s.best = score;
      s.plays++;
      acSave();
      if (score >= 10) acCount(104, 60, misses);
      acSet("math-best", s.best);
      acResult(box, "Time!", `${score} right, ${misses} wrong${best ? " · New best!" : ""}`, () => mathGame(box), { win: score >= 10, best: best && score > 0, stars: score >= 25 ? 3 : score >= 18 ? 2 : score >= 10 ? 1 : 0 });
    }, 1000);
  };
  choices.onclick = (e) => {
    const b = e.target.closest("[data-n]");
    if (!b || left <= 0) return;
    if (Number(b.dataset.n) === q.answer) {
      score++;
      streak++;
      acBuzz(10);
      acSet("math-score", score);
      acSet("math-status", streak >= 3 ? `${streak} in a row!` : "Correct");
      acFloat(b, "+1", "var(--sizzle)");
      burstFrom(b);
      if (streak % 5 === 0) { acStamp(`×${streak} on fire!`); acConfetti(24); }
    } else {
      misses++;
      streak = 0;
      acBuzz([60, 40, 60]);
      acSet("math-status", `${q.text} = ${q.answer}`);
      acShake(box.querySelector("#math-q"));
      acFlash("var(--go)");
    }
    ask();
  };
}

/* ---------- Stroop Test: name the ink, not the word ---------- */

const STROOP = [["Red", "var(--go)"], ["Blue", "var(--ember)"], ["Green", "var(--sizzle)"], ["Yellow", "var(--spark)"]];
const STROOP_WORDS = 20;

function stroopGame(box) {
  let done = 0, right = 0, ink = 0, word = 0, began = 0, run = 0;
  box.innerHTML = `
    ${acHud([["stroop-n", `0/${STROOP_WORDS}`, "Word"], ["stroop-right", 0, "Right"], ["stroop-best", acStat("stroop").best ? `${acStat("stroop").best}s` : "–", "Best time"]])}
    <div class="ac-meter up" id="stroop-meter" style="--p:0"><i></i></div>
    <p class="ac-status">Tap the color of the ink, not what the word says.</p>
    <div class="ac-big" id="stroop-word">Ready?</div>
    <div class="ac-choices" id="stroop-choices" hidden>${STROOP.map(([name], i) => `<button type="button" class="ghost" data-ink="${i}">${name}</button>`).join("")}</div>
    <button type="button" class="primary ac-start">Start</button>`;
  const show = box.querySelector("#stroop-word");
  const choices = box.querySelector("#stroop-choices");
  const ask = () => {
    const was = `${word}:${ink}`;
    do {
      word = acRand(0, 3);
      ink = Math.random() < 0.25 ? word : (word + acRand(1, 3)) % 4;
    } while (`${word}:${ink}` === was);
    show.textContent = STROOP[word][0].toUpperCase();
    show.style.color = STROOP[ink][1];
    replay(show, "slam");
  };
  box.querySelector(".ac-start").onclick = (e) => {
    e.currentTarget.hidden = true;
    choices.hidden = false;
    began = Date.now();
    ask();
  };
  choices.onclick = (e) => {
    const b = e.target.closest("[data-ink]");
    if (!b || done >= STROOP_WORDS) return;
    done++;
    if (Number(b.dataset.ink) === ink) {
      right++;
      acBuzz(10);
      acFloat(b, "✓", STROOP[ink][1]);
      burstFrom(b);
      if (++run % 5 === 0) acStamp(`${run} straight!`, STROOP[ink][1]);
    } else {
      run = 0;
      acBuzz([60, 40, 60]);
      acShake(show);
      acFlash("var(--go)");
    }
    box.querySelector("#stroop-meter").style.setProperty("--p", done / STROOP_WORDS);
    acSet("stroop-n", `${done}/${STROOP_WORDS}`);
    acSet("stroop-right", right);
    if (done < STROOP_WORDS) return ask();
    choices.hidden = true;
    const wrong = STROOP_WORDS - right;
    const secs = (Date.now() - began) / 1000;
    const total = Math.round((secs + wrong) * 10) / 10; // a second more for each mistake
    const s = acStat("stroop");
    const counts = right >= 15; // tapping at random doesn't set a time
    const best = counts && (!s.best || total < s.best);
    if (best) s.best = total;
    s.plays++;
    acSave();
    if (counts) acCount(105, secs, wrong);
    if (best) acSet("stroop-best", `${total}s`);
    acResult(box, `${right} of ${STROOP_WORDS}`, counts ? `${total}s with penalties${best ? " · New best!" : ""}` : "Get 15 right to set a time.", () => stroopGame(box), { win: counts, best, stars: !counts ? 0 : total <= 20 ? 3 : total <= 30 ? 2 : 1 });
  };
}

/* ---------- Reaction Test: five taps, averaged ---------- */

const REACT_TRIES = 5;

function reactGame(box) {
  let times = [], phase = "idle", shownAt = 0, began = 0;
  box.innerHTML = `
    ${acHud([["react-n", `0/${REACT_TRIES}`, "Try"], ["react-last", "–", "Last"], ["react-best", acStat("reaction").best ? `${acStat("reaction").best} ms` : "–", "Best average"]])}
    <p class="ac-status">When the pad turns green, tap as fast as you can.</p>
    <button type="button" class="react-pad idle">Tap to start</button>`;
  const pad = box.querySelector(".react-pad");
  const set = (p, text) => {
    phase = p;
    pad.className = `react-pad ${p}`;
    pad.textContent = text;
  };
  const arm = () => {
    set("wait", "Wait…");
    acLater(() => {
      set("go", "Tap!");
      shownAt = performance.now();
    }, acRand(1200, 3500));
  };
  const tap = () => {
    if (phase === "idle") { began = Date.now(); return arm(); }
    if (phase === "wait") { acClear(); acBuzz([60, 40, 60]); acShake(pad); return set("soon", "Too soon! Tap to try again."); }
    if (phase === "soon" || phase === "between") return arm();
    if (phase !== "go") return;
    const ms = Math.round(performance.now() - shownAt);
    times.push(ms);
    acBuzz(15);
    acSet("react-n", `${times.length}/${REACT_TRIES}`);
    acSet("react-last", `${ms} ms`);
    const [rating, color] = ms < 230 ? ["Blazing!", "var(--torch)"] : ms < 300 ? ["Hot!", "var(--spark)"] : ms < 400 ? ["Warm", "var(--sizzle)"] : ["Wake up!", "var(--ember)"];
    acStamp(rating, color);
    if (ms < 300) burstFrom(pad);
    if (times.length < REACT_TRIES) return set("between", `${ms} ms. Tap for the next one.`);
    const avg = Math.round(times.reduce((a, b) => a + b, 0) / REACT_TRIES);
    const s = acStat("reaction"), best = !s.best || avg < s.best;
    if (best) s.best = avg;
    s.plays++;
    acSave();
    acCount(106, (Date.now() - began) / 1000);
    acSet("react-best", `${s.best} ms`);
    set("done", `${avg} ms`);
    acResult(box, `${avg} ms average`, best ? "New best!" : `Your best is ${s.best} ms.`, () => reactGame(box), { win: true, best, stars: avg < 250 ? 3 : avg < 330 ? 2 : 1 });
  };
  pad.onpointerdown = tap;
  pad.onkeydown = (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); tap(); } };
}

/* ---------- the arcade dialog ---------- */

const AC_GAMES = {
  says: ["Spark Says", saysGame],
  mines: ["Hot Spots", hotGame],
  merge: ["Heat Merge", mergeGame],
  math: ["Mental Math", mathGame],
  stroop: ["Stroop Test", stroopGame],
  reaction: ["Reaction Test", reactGame],
};

function openArcade(id) {
  const [name, start] = AC_GAMES[id];
  acClear();
  mergeKey = null;
  $("#arcade-title").textContent = name;
  const box = $("#arcade-play");
  box.replaceChildren();
  $("#arcade").showModal();
  start(box);
}

$("#arcade-close").addEventListener("click", () => $("#arcade").close());
$("#arcade").addEventListener("keydown", (e) => mergeKey?.(e));
$("#arcade").addEventListener("close", () => {
  if ($("#arcade").open) return; // already on to another game (the event arrives late)
  acClear();
  mergeKey = null;
  $("#arcade-play").replaceChildren();
  $("#arcade").querySelectorAll(".ac-float, .ac-stamp, .ac-flash, .ac-confetti, .burst").forEach((el) => el.remove());
  if (current?.view === "brain") renderBrain(); // fresh numbers after a game
});

/* ---------- the page ---------- */

function renderBrain() {
  const plural = (n, one, many = `${one}s`) => `${acNum(n)} ${n === 1 ? one : many}`;
  const s = acStats;
  const rooms = [
    ["Memory Lab", "var(--ember)", [
      ["memory", "cards", "Memory Match", memStats.cleared ? plural(memStats.cleared, "board") + " cleared" : "Match the squad cards"],
      ["says", "party", "Spark Says", s.says?.best ? `Best: ${s.says.best} in a row` : "Repeat the pattern"],
    ]],
    ["Logic Chamber", "var(--blaze)", [
      ["sudoku", "sudoku", "Sudoku", sudokuStats.completed ? `${acNum(sudokuStats.completed)} solved` : "4×4 or 9×9"],
      ["mines", "fire", "Hot Spots", s.mines?.best ? `Best: ${s.mines.best}s` : "Dodge the hidden flames"],
    ]],
    ["Number Crunch", "var(--sizzle)", [
      ["merge", "bolt", "Heat Merge", s.merge?.best ? `Best: ${acNum(s.merge.best)}` : "Merge your way up"],
      ["math", "checklist", "Mental Math", s.math?.best ? `Best: ${s.math.best} in 60s` : "60 seconds of sums"],
    ]],
    ["Focus Zone", "var(--torch)", [
      ["stroop", "search", "Stroop Test", s.stroop?.best ? `Best: ${s.stroop.best}s` : "Ink beats the word"],
      ["reaction", "stopwatch", "Reaction Test", s.reaction?.best ? `Best: ${s.reaction.best} ms` : "How fast are you?"],
    ]],
  ];
  app.innerHTML = `
    <header class="page-head"><h1>Brain Academy</h1></header>
    <section class="ba-hero"><span class="ba-embers" aria-hidden="true">${"<i></i>".repeat(10)}</span>${idleSprite("ember", { cls: "ba-art" })}<p><b>Ember</b>Class is in session. Train your head too.</p></section>
    ${rooms.map(([room, color, games], r) => `
      <h2 class="ba-room" style="--room:${color};--i:${r * 2}">${room}</h2>
      <div class="ba-pair" style="--room:${color}">${games.map(([id, icon, name, line], g) => `
        <button type="button" class="ba-tile" data-act="brain-play" data-game="${id}" style="--i:${r * 2 + g}">
          <img src="/icons/${icon}.webp" width="52" height="52" alt=""><b>${name}</b><small>${esc(line)}</small>
        </button>`).join("")}</div>`).join("")}`;
}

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
