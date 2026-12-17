// The trophy room: the Home trophy button opens it. The room opens out from the button, the case of
// badges rises into it, and each row shows the best badge earned in that family. Badges start over
// every month: slide (swipe, drag, the arrows or the arrow keys) between months, back to the one the
// person joined in. Tap a badge to see what you did to earn it and what is left to discover.
// Data comes from GET /api/trophies?month= (src/social.js); helpers (api, esc, localKey) are from app.js.

const ROOM_ART = "/trophy-room/";
// Five rows, five families. A family shows the best badge across the trophies in it.
const ROOM_FAMILIES = [
  { id: "strength", fit: [66.0, 22.5], name: "Strength", blurb: "Showing up to train", trophies: ["strength"] },
  { id: "cardio", fit: [66.8, 21.1], card: "habits", name: "Cardio", blurb: "Getting your heart rate up", trophies: ["cardio"] },
  { id: "nutrition", fit: [66.9, 20.9], name: "Nutrition", blurb: "Fuelling and hydrating well", trophies: ["nutrition"] },
  { id: "brain", fit: [66.4, 20.0], name: "Brain", blurb: "Sharp mind, sharp lifts", trophies: ["brain"] },
  { id: "habits", fit: [66.9, 22.9], card: "cardio", name: "Habits", blurb: "Keeping the chain going", trophies: ["habits"] },
];
// fit: where the imprint for this family's badge sits in the case (centre x and width, in % of the case width),
// so a badge not earned yet is drawn small enough to sit inside it.
// The art has four looks: bronze, silver, gold and holographic. Platinum and diamond share the last.
const roomArt = (family, tier) => `${ROOM_ART}badge-${family}-${Math.max(1, Math.min(4, tier))}.webp`;

const ROOM_ROW_Y = [19.7, 33.7, 47.9, 61.9, 76.3]; // where each row sits in the case, in % of its height
let trophyRoom = null; // { el, sheet, onKey, closing, month, data, cache, busy, drag }

function familyState(f, data) {
  const list = (data?.trophies || []).filter((t) => f.trophies.includes(t.id));
  const best = list.reduce((b, t) => (!b || Math.min(t.tier, 4) > Math.min(b.tier, 4) || (Math.min(t.tier, 4) === Math.min(b.tier, 4) && t.tier / t.tiers.length > b.tier / b.tiers.length) ? t : b), null);
  return { list, best, tier: best?.tier || 0, earned: list.reduce((n, t) => n + t.tier, 0), total: list.reduce((n, t) => n + t.tiers.length, 0) };
}

function roomRowsHtml(data) {
  return ROOM_FAMILIES.map((f, i) => {
    const s = familyState(f, data);
    const have = s.tier > 0;
    const art = roomArt(f.id, have ? s.tier : 1);
    const label = !data ? f.name : have ? `${f.name}: ${MEDALS[Math.min(s.tier, 5)]} badge, ${s.earned} of ${s.total} medals. Open it` : `${f.name}: not earned yet. See how to earn it`;
    return `<img class="tr-card ${have ? "" : "dim"}" style="--i:${i}; --y:${ROOM_ROW_Y[i]}%" src="${ROOM_ART}card-${f.card || f.id}.webp" alt="" draggable="false">
      <button type="button" class="tr-badge ${have ? `on t${Math.min(s.tier, 5)}` : "off"}" style="--i:${i}; --y:${ROOM_ROW_Y[i]}%; --k:${((f.fit[1] / 26) * 100).toFixed(1)}%; --dx:${(((f.fit[0] - 69.5) / 26) * 100).toFixed(1)}%" data-family="${f.id}" aria-label="${esc(label)}">
        <img src="${art}" alt="" draggable="false" width="256" height="256">
        ${data ? `<span class="tr-count">${s.earned}/${s.total}</span>` : ""}
      </button>`;
  }).join("");
}

/* ---------- months ---------- */

const monthShift = (m, n) => { const d = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const monthName = (m, long = true) => new Date(+m.slice(0, 4), +m.slice(5, 7) - 1, 1).toLocaleString(undefined, { month: long ? "long" : "short", year: long ? "numeric" : undefined });
const thisMonth = () => localKey(new Date()).slice(0, 7);

function roomMonth(room, m) {
  const hit = room.cache.get(m);
  if (hit) return Promise.resolve(hit);
  return api(`trophies?day=${localKey(new Date())}&month=${m}`).then((d) => { room.cache.set(m, d); return d; });
}

function caseHtml(data) {
  return `<img class="tr-frame" src="${ROOM_ART}case.webp" alt="" draggable="false"><div class="tr-slots">${roomRowsHtml(data)}</div>`;
}

// Left of the case: the month, with arrows. The first month is the one they joined in.
function paintMonths(room) {
  const d = room.data;
  const bar = room.el.querySelector(".tr-months");
  if (!d) { bar.hidden = true; return; }
  const live = d.month === d.current;
  const prev = d.month > d.joined, next = d.month < d.current;
  const now = new Date();
  const left = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate() + 1;
  bar.hidden = false;
  bar.querySelector("[data-month=prev]").disabled = !prev;
  bar.querySelector("[data-month=next]").disabled = !next;
  bar.querySelector(".tr-month-name").textContent = monthName(d.month);
  bar.querySelector(".tr-month-sub").textContent = live ? (left <= 1 ? "Last day: resets tomorrow" : `Resets in ${left} days`) : "Final results";
  bar.classList.toggle("single", !prev && !next);
  room.el.querySelector(".tr-hint").textContent = prev || next ? "Swipe for other months · tap a badge for details" : "Tap a badge to see how you earned it";
}

// Slide to another month: the case you see goes one way, the other month's comes in from the other side.
async function goMonth(dir) {
  const room = trophyRoom;
  if (!room || room.busy || room.closing || !room.data) return;
  const to = monthShift(room.month, dir);
  if (to < room.data.joined || to > room.data.current) return bounce(room, dir);
  room.busy = true;
  closeBadgeSheet(true);
  let data;
  try { data = await roomMonth(room, to); } catch { room.busy = false; return bounce(room, dir); }
  if (trophyRoom !== room || room.closing) return;
  const old = room.el.querySelector(".tr-case:not(.out)");
  const from = dir > 0 ? "right" : "left";
  const fresh = document.createElement("div");
  fresh.className = `tr-case swap in-${from}`;
  fresh.innerHTML = caseHtml(data);
  room.month = to;
  room.data = data;
  old.classList.add("out", `out-${dir > 0 ? "left" : "right"}`);
  old.style.removeProperty("--dx");
  old.classList.remove("drag");
  old.querySelectorAll("button").forEach((b) => (b.tabIndex = -1));
  old.after(fresh);
  paintMonths(room);
  setTimeout(() => { old.remove(); room.busy = false; fresh.classList.remove("in-left", "in-right"); }, 560);
  // Have the neighbours ready for the next slide.
  for (const n of [monthShift(to, -1), monthShift(to, 1)]) if (n >= data.joined && n <= data.current) roomMonth(room, n).catch(() => {});
}

// Nowhere to go that way: a small shake so it is clear that is the end.
function bounce(room, dir) {
  const c = room.el.querySelector(".tr-case:not(.out)");
  if (!c) return;
  c.classList.remove("drag", "nudge-l", "nudge-r");
  c.style.removeProperty("--dx");
  void c.offsetWidth;
  c.classList.add(dir > 0 ? "nudge-l" : "nudge-r");
}

/* ---------- the room ---------- */

function openTrophyRoom(from) {
  if (trophyRoom) return;
  const r = from?.getBoundingClientRect();
  const el = document.createElement("div");
  el.className = "trophy-room";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", "Trophy room");
  el.style.setProperty("--ox", `${r ? r.left + r.width / 2 : innerWidth - 40}px`);
  el.style.setProperty("--oy", `${r ? r.top + r.height / 2 : 40}px`);
  // The opening circle has to grow far enough to cover the farthest corner of the screen.
  const ox = r ? r.left + r.width / 2 : innerWidth - 40, oy = r ? r.top + r.height / 2 : 40;
  el.style.setProperty("--or", `${Math.ceil(Math.hypot(Math.max(ox, innerWidth - ox), Math.max(oy, innerHeight - oy))) + 24}px`);
  el.innerHTML = `
    <div class="tr-bg" aria-hidden="true"></div>
    <div class="tr-glow" aria-hidden="true"></div>
    <div class="tr-vignette" aria-hidden="true"></div>
    <button type="button" class="tr-close" data-room-close aria-label="Leave the trophy room">✕</button>
    <div class="tr-months" hidden>
      <button type="button" data-month="prev" aria-label="Earlier month">‹</button>
      <div class="tr-month-text" aria-live="polite"><b class="tr-month-name"></b><small class="tr-month-sub"></small></div>
      <button type="button" data-month="next" aria-label="Later month">›</button>
    </div>
    <div class="tr-stage"><div class="tr-case">${caseHtml(null)}</div></div>
    <p class="tr-hint"></p>`;
  document.body.append(el);
  document.documentElement.classList.add("tr-lock");
  const room = (trophyRoom = { el, sheet: null, closing: false, onKey: null, month: thisMonth(), data: null, cache: new Map(), busy: false, moved: false });
  room.onKey = (e) => {
    if (e.key === "Escape") { e.preventDefault(); return room.sheet ? closeBadgeSheet() : closeTrophyRoom(); }
    if (room.sheet) return;
    if (e.key === "ArrowLeft") goMonth(-1);
    if (e.key === "ArrowRight") goMonth(1);
  };
  document.addEventListener("keydown", room.onKey);
  el.addEventListener("click", (e) => {
    if (room.moved) return; // the end of a drag, not a tap
    if (e.target.closest("[data-room-close]")) return closeTrophyRoom();
    const m = e.target.closest("[data-month]");
    if (m) return goMonth(m.dataset.month === "prev" ? -1 : 1);
    const b = e.target.closest("[data-family]");
    if (b) openBadgeSheet(b.dataset.family, b);
  });
  dragMonths(room);
  void el.offsetWidth; // so the opening plays from the closed state
  el.classList.add("open");
  el.querySelector(".tr-close").focus({ preventScroll: true });
  // The case is already rising; the medals go in as soon as they are known.
  roomMonth(room, room.month).then((d) => {
    if (trophyRoom !== room || room.closing) return;
    room.data = d;
    room.month = d.month;
    const c = el.querySelector(".tr-case");
    c.innerHTML = caseHtml(d);
    paintMonths(room);
    for (const n of [monthShift(d.month, -1)]) if (n >= d.joined) roomMonth(room, n).catch(() => {});
  }).catch(() => { el.querySelector(".tr-hint").textContent = "Couldn't load your badges. Try again in a moment."; });
}

// Drag the case sideways to slide between months; let go past a third of the way (or flick) to move.
function dragMonths(room) {
  const stage = room.el.querySelector(".tr-stage");
  let st = null;
  stage.addEventListener("pointerdown", (e) => {
    if (room.sheet || room.busy || !room.data || e.button > 0) return;
    st = { x: e.clientX, y: e.clientY, t: performance.now(), dx: 0, on: false, id: e.pointerId };
  });
  stage.addEventListener("pointermove", (e) => {
    if (!st || e.pointerId !== st.id) return;
    const dx = e.clientX - st.x, dy = e.clientY - st.y;
    if (!st.on) {
      if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) { st = null; return; }
      if (Math.abs(dx) < 10) return;
      st.on = true;
      try { stage.setPointerCapture(e.pointerId); } catch { /* fine */ }
      room.el.querySelector(".tr-case:not(.out)")?.classList.add("drag");
    }
    const edge = (dx > 0 && room.data.month <= room.data.joined) || (dx < 0 && room.data.month >= room.data.current);
    st.dx = edge ? dx * 0.22 : dx;
    room.el.querySelector(".tr-case.drag")?.style.setProperty("--dx", `${st.dx}px`);
  });
  const end = (e) => {
    if (!st || e.pointerId !== st.id) return;
    const s = st;
    st = null;
    if (!s.on) return;
    room.moved = true;
    setTimeout(() => (room.moved = false), 60);
    const c = room.el.querySelector(".tr-case.drag");
    const fast = Math.abs(s.dx) > 30 && (performance.now() - s.t) < 260;
    if (Math.abs(s.dx) > innerWidth / 5 || Math.abs(s.dx) > 120 || fast) {
      const dir = s.dx < 0 ? 1 : -1; // dragging left brings the next month
      goMonth(dir);
    } else if (c) { c.classList.remove("drag"); c.style.removeProperty("--dx"); }
  };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);
}

function closeTrophyRoom() {
  const t = trophyRoom;
  if (!t || t.closing) return;
  t.closing = true;
  closeBadgeSheet(true);
  document.removeEventListener("keydown", t.onKey);
  t.el.classList.remove("open");
  t.el.classList.add("leaving");
  let done = false;
  const end = () => {
    if (done) return;
    done = true;
    t.el.remove();
    document.documentElement.classList.remove("tr-lock");
    if (trophyRoom === t) trophyRoom = null;
  };
  t.el.addEventListener("transitionend", (e) => { if (e.target === t.el) end(); });
  setTimeout(end, 900);
}

/* ---------- a badge up close: what you did, and what is left to discover ---------- */

function tierRow(t, f, k, past) {
  const done = k <= t.tier;
  const next = k === t.tier + 1 && !past;
  const medal = MEDALS[Math.min(k, 5)];
  const label = esc(t.tierLabels?.[k - 1] || "");
  const how = esc(t.tierHows?.[k - 1] || "");
  const prev = k > 1 ? t.tiers[k - 2] : 0;
  const pct = next ? Math.max(4, Math.min(100, ((t.value - prev) / (t.tiers[k - 1] - prev)) * 100)) : 0;
  return `<li class="trs-tier ${done ? "done" : next ? "next" : "lock"} m${Math.min(k, 5)}">
    <span class="trs-art"><img src="${roomArt(f.id, k)}" alt="" width="64" height="64" draggable="false"></span>
    <span class="trs-text">
      <b>${label}</b>
      <small>${done ? `<i class="trs-check">✓</i> ${how}` : how}</small>
      ${next ? `<span class="trs-bar"><i style="width:${pct}%"></i></span><small class="trs-prog">${Math.min(t.value, t.tiers[k - 1])} of ${t.tiers[k - 1]}</small>` : ""}
    </span>
    <em class="trs-medal">${done ? medal : next ? "Up next" : past ? "Not earned" : "Locked"}</em>
  </li>`;
}

function openBadgeSheet(familyId, from) {
  const room = trophyRoom;
  const f = ROOM_FAMILIES.find((x) => x.id === familyId);
  if (!room || !f || !room.data || room.busy) return;
  closeBadgeSheet(true);
  const data = room.data;
  const past = data.month < data.current;
  const s = familyState(f, data);
  const sheet = document.createElement("div");
  sheet.className = "tr-sheet-wrap";
  const sections = s.list.map((t) => `<section class="trs-trophy">
      <header><b>${esc(t.name)}</b><span>${t.tier} of ${t.tiers.length}</span></header>
      <ul>${t.tiers.map((_, i) => tierRow(t, f, i + 1, past)).join("")}</ul>
    </section>`).join("");
  sheet.innerHTML = `
    <div class="tr-scrim" data-sheet-close></div>
    <div class="tr-sheet ${s.tier ? `has t${Math.min(s.tier, 5)}` : ""}" role="document">
      <button type="button" class="tr-sheet-x" data-sheet-close aria-label="Close">✕</button>
      <div class="tr-sheet-head">
        <span class="tr-sheet-badge ${s.tier ? "" : "off"}"><img src="${roomArt(f.id, s.tier || 1)}" alt="" width="256" height="256" draggable="false"></span>
        <div><h2>${esc(f.name)}</h2><p>${s.tier ? `${s.earned} of ${s.total} medals earned in ${esc(monthName(data.month))}` : `Nothing earned in ${esc(monthName(data.month))}${past ? "" : " yet"}`}. ${esc(f.blurb)}.</p></div>
      </div>
      <div class="tr-sheet-body">${sections}</div>
    </div>`;
  room.el.append(sheet);
  room.sheet = sheet;
  sheet.addEventListener("click", (e) => { if (e.target.closest("[data-sheet-close]")) closeBadgeSheet(); });
  const r = from?.getBoundingClientRect();
  const panel = sheet.querySelector(".tr-sheet");
  if (r) {
    panel.style.setProperty("--fx", `${r.left + r.width / 2 - innerWidth / 2}px`);
    panel.style.setProperty("--fy", `${r.top + r.height / 2 - innerHeight / 2}px`);
  }
  void sheet.offsetWidth;
  sheet.classList.add("show");
  from?.classList.add("lifted");
  sheet.querySelector(".tr-sheet-x").focus({ preventScroll: true });
}

function closeBadgeSheet(now = false) {
  const room = trophyRoom;
  const sheet = room?.sheet;
  if (!sheet) return;
  room.sheet = null;
  room.el.querySelectorAll(".tr-badge.lifted").forEach((b) => b.classList.remove("lifted"));
  if (now) return sheet.remove();
  sheet.classList.remove("show");
  sheet.classList.add("hide");
  setTimeout(() => sheet.remove(), 360);
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-trophy-room]");
  if (b) openTrophyRoom(b);
});

/* ---------- a monthly medal earned: the whole screen celebrates ---------- */
// The badge spins in over turning rays and lands, flames burst around the screen. Several earned at once come one
// after another. The server reports each medal once (GET /api/trophies?fresh=month, src/social.js); this asks after
// anything that can earn one (see loadGame in game.js) and after a guided workout ends.

let monthMedalBusy = false;
async function checkMonthMedals() {
  if (!user || monthMedalBusy || levelUpHeld()) return; // a medal earned mid-workout waits for its end
  monthMedalBusy = true;
  try {
    const { fresh } = await api(`trophies?day=${localKey(new Date())}&fresh=month`);
    if (fresh?.length) celebrateMonthMedals(fresh);
  } catch {
    /* the celebration is extra */
  } finally {
    monthMedalBusy = false;
  }
}

function celebrateMonthMedals(list) {
  const motion = motionOK();
  let i = 0;
  let dlg = $("#month-medal");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "month-medal";
    dlg.className = "levelup month-medal";
    dlg.setAttribute("aria-label", "Monthly medal earned");
    document.body.append(dlg);
    dlg.addEventListener("click", (e) => {
      if (e.target.closest("[data-mm-next]")) { i++; paint(); }
      else if (e.target.closest("[data-mm-room]")) { dlg.close(); openTrophyRoom(); }
      else if (e.target.closest("[data-mm-close]")) dlg.close();
    });
  }
  const paint = () => {
    const m = list[i];
    const last = i === list.length - 1;
    dlg.dataset.tier = Math.min(m.tier, 5);
    dlg.innerHTML = `
      <div class="lu-rays" aria-hidden="true"></div>
      <div class="lu-glow" aria-hidden="true"></div>
      <div class="lu-body">
        <p class="lu-stamp">${list.length > 1 ? "Medals earned!" : "Medal earned!"}</p>
        <p class="mm-month">${esc(monthName(m.month))}</p>
        <div class="mm-badge" aria-hidden="true"><img src="${roomArt(m.id, m.tier)}" width="256" height="256" alt=""></div>
        <p class="lu-title">${MEDALS[Math.min(m.tier, 5)]} \u00b7 ${esc(m.name)}</p>
        <p class="lu-line">${esc(m.label)}</p>
        ${list.length > 1 ? `<p class="lu-next">${i + 1} of ${list.length}</p>` : ""}
        <div class="lu-actions">
          ${last
            ? `<button type="button" class="primary lu-go" data-mm-close>Let's go!</button><button type="button" class="lu-share" data-mm-room>See my trophy room</button>`
            : `<button type="button" class="primary lu-go" data-mm-next>Next medal</button>`}
        </div>
      </div>`;
    try { navigator.vibrate?.([60, 40, 60, 40, 160]); } catch { /* no vibration */ }
    if (motion) [[0.5, 0.22], [0.15, 0.4], [0.85, 0.4]].forEach(([x, y], k) => setTimeout(() => dlg.open && flameBurst(innerWidth * x, innerHeight * y), 500 + k * 220));
  };
  const show = () => { paint(); if (!dlg.open) dlg.showModal(); };
  const level = document.querySelector("dialog.levelup[open]:not(#month-medal)");
  if (level) level.addEventListener("close", show, { once: true }); // after the level-up, not on top of it
  else show();
}
