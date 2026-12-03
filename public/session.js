// Guided workouts: today's plan session (or a folder) one exercise at a time. The exercise screen
// does the logging as always; a session adds a bar on top of it (which exercise, which set, the
// target), a rest countdown after each set using the plan's rest, and an "up next" prompt between
// exercises that can push one to later (equipment taken) or give more rest. Anything put off comes
// back at the end. The session is kept on this device (localStorage) for the day, so a reload or a
// trip to another screen picks it up again.

const SESSION_KEY = "torchrep-session";
let session = null; // { userId, day, title, startedAt, at, items: [{ id, name, kind, sets, repsLow, repsHigh, restSec, state }], rest }
let sessTimer = null;
let sessWake = null;
const SESS_BETWEEN = 60; // rest between exercises when nothing else says so

const sessToday = () => localKey(new Date());
const fmtRest = (sec) => (sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`);
const sessReps = (i) => (i.repsLow ? (i.repsLow === i.repsHigh ? `${i.repsLow}` : `${i.repsLow}–${i.repsHigh}`) : "");

function saveSession() {
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage blocked: the session lasts as long as the page */
  }
}

// On sign-in: pick up today's session, if this person left one going.
function loadSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    session = s && s.userId === user?.id && s.day === sessToday() ? s : null;
    if (!session) localStorage.removeItem(SESSION_KEY);
  } catch {
    session = null;
  }
  if (session?.rest) sessTick();
  if (session) holdScreenOn();
}

const sessItem = (id) => session?.items.find((i) => i.id === id);
// What's next: the first one not done yet, then anything put off for later.
const sessNext = (except = null) =>
  session.items.find((i) => i.state === "todo" && i.id !== except) || session.items.find((i) => i.state === "later" && i.id !== except) || null;
const sessCurrent = () => sessItem(session?.at) || sessNext();

/* ---------- starting ---------- */

async function startSession(title, items, { challenge = false } = {}) {
  if (!items.length) return toast("Nothing to do in this workout yet.", { error: true });
  const today = sessToday();
  const done = {};
  try {
    const { sets } = await api(`sets?day=${today}`); // anything already logged today counts
    for (const s of sets) done[s.exerciseId] = (done[s.exerciseId] || 0) + 1;
  } catch {
    /* start fresh */
  }
  session = {
    userId: user.id, day: today, title, challenge, startedAt: Date.now(), rest: null, at: null,
    items: items.map((i) => ({ ...i, state: (done[i.id] || 0) >= i.sets ? "done" : "todo" })),
  };
  const first = sessNext();
  if (!first) {
    session = null;
    return toast("Everything in this workout is already done today. Nice!");
  }
  session.at = first.id;
  saveSession();
  holdScreenOn();
  location.hash = `#/exercise/${first.id}`;
}

// Today's session from the AI Coach plan, with its sets, reps and rest.
function startPlanSession() {
  const plan = activePlan();
  const day = plan?.days.find((d) => d.weekday === new Date().getDay());
  if (!day) return;
  const items = day.exercises.map((e) => {
    const x = exercises.find((y) => y.id === e.exerciseId);
    return x && { id: x.id, name: x.name, kind: x.kind, sets: x.kind === "cardio" ? 1 : e.sets, repsLow: e.repsLow, repsHigh: e.repsHigh, restSec: e.restSec || 90 };
  }).filter(Boolean);
  startSession(day.name, items);
}

// Any folder as a workout: 3 sets for lifts with the rest they pick, one go at cardio.
function startFolderSession(folderId, restSec = 0) {
  const f = folders.find((y) => y.id === folderId);
  // A plan day's folder runs the plan's order, sets, reps and rest, plus anything else filed in it.
  const day = folderPlanDay(folderId);
  const plan = day ? day.exercises.map((e) => ({ e, x: exercises.find((y) => y.id === e.exerciseId) })).filter((p) => p.x) : [];
  const items = [
    ...plan.map(({ e, x }) => ({ id: x.id, name: x.name, kind: x.kind, sets: e.sets, repsLow: e.repsLow, repsHigh: e.repsHigh, restSec: e.restSec })),
    ...exercises.filter((x) => x.folderId === folderId && !plan.some((p) => p.x.id === x.id)).map((x) => ({
      id: x.id, name: x.name, kind: x.kind, sets: x.kind === "cardio" ? 1 : 3, repsLow: 0, repsHigh: 0, restSec: x.kind === "cardio" ? 0 : restSec,
    })),
  ];
  // Lifts with no plan behind them: ask how long to rest between sets first.
  if (!restSec && items.some((i) => i.kind !== "cardio" && !i.restSec)) return askFolderRest(folderId, f?.name || "Workout");
  closeRest(false);
  startSession(f?.name || "Workout", items);
}

// Before a folder workout without a plan: the rest between sets, with Blaze's pick for their goal.
function askFolderRest(folderId, name) {
  const goal = coachProfile?.goal || "gain";
  const pick = (COACH_REST[goal] || COACH_REST.gain)[0];
  const dlg = restDialog();
  dlg.innerHTML = `
    <div class="rest-card picker">
      <button type="button" class="rest-hide" data-sess="hide" aria-label="Close">Close</button>
      <div class="rest-head">${idleSprite("blaze", { small: true, cls: "rest-art" })}</div>
      <p class="rest-k">Rest between sets</p>
      <h2>${esc(name)}</h2>
      <p class="rest-sub">How long do you want to rest? Blaze's pick${PLAN_GOALS[goal] ? ` for ${esc(PLAN_GOALS[goal].plan.toLowerCase())}` : ""}: <b>${fmtRest(pick)}</b>.</p>
      <div class="rest-grid">${REST_STEPS.map((v) => `<button type="button" class="rest-opt${v === pick ? " on" : ""}" data-sess="start-folder-rest" data-id="${folderId}" data-v="${v}">
        ${v === pick ? `<em>Blaze</em>` : ""}<b>${fmtRest(v)}</b></button>`).join("")}</div>
      ${restCustomHtml("start", folderId, pick)}
      <p class="rest-sub small">You can change it for any exercise during the workout.</p>
    </div>`;
  openSessDialog(dlg);
  dlg.querySelector(".rest-opt.on")?.focus({ preventScroll: true });
}

/* ---------- the bar on the exercise screen ---------- */

function sessSetsToday(id) {
  if (detail?.exercise.id !== id) return 0;
  const today = sessToday();
  return detail.sets.filter((s) => s.day === today).length;
}

function sessionBarHtml(x) {
  if (!session) return "";
  const item = sessItem(x.id);
  if (!item) {
    const cur = sessCurrent();
    return cur ? `<div class="sess-bar other"><span>Workout in progress</span><button type="button" class="sess-chip" data-sess="go" data-id="${cur.id}">Back to ${esc(cur.name)} ›</button></div>` : "";
  }
  const n = session.items.length;
  const idx = session.items.indexOf(item);
  const done = sessSetsToday(item.id);
  const allSets = done >= item.sets;
  const now = item.kind === "cardio"
    ? allSets ? "Done" : "Log it when you're finished"
    : allSets ? `All ${item.sets} sets done` : `Set ${done + 1} of ${item.sets}${sessReps(item) ? ` · ${sessReps(item)} reps` : ""}`;
  return `<section class="sess-bar" id="sess-bar">
    <div class="sess-top">
      <span class="sess-title">${esc(session.title)}</span>
      <button type="button" class="sess-chip" data-sess="list">Exercise ${idx + 1} of ${n}</button>
    </div>
    <div class="sess-dots" aria-hidden="true">${session.items.map((i) => `<i class="${i.state}${i.id === item.id ? " cur" : ""}"></i>`).join("")}</div>
    <div class="sess-now"><b>${now}</b>${item.kind !== "cardio" && !allSets ? `<button type="button" class="sess-rest-chip" data-sess="rest-pick" data-id="${item.id}" aria-label="Rest ${fmtRest(item.restSec || 90)} between sets. Change">${CLOCK_GLYPH}${fmtRest(item.restSec || 90)} rest</button>` : ""}<span class="sess-resting" id="sess-rest"></span></div>
    <div class="sess-actions">
      ${allSets ? `<button type="button" class="sess-btn ghost sess-one-more-mini ${item.kind === "cardio" ? "spark" : "torch"}" data-sess="one-more" data-id="${item.id}"><img src="/squad/${item.kind === "cardio" ? "spark" : "torch"}-excited.webp" width="22" height="22" alt="">${item.kind === "cardio" ? "One more round" : "One more set"}</button>` : `<button type="button" class="sess-btn ghost" data-sess="later" data-id="${item.id}">Busy? Do it later</button>`}
      <button type="button" class="sess-btn${allSets ? " primary" : ""}" data-sess="next" data-id="${item.id}">${allSets ? "Next exercise ›" : "Skip ›"}</button>
    </div>
  </section>`;
}

/* ---------- after each set: rest, then the next set or the next exercise ---------- */

// Called once a set is saved on the exercise screen.
function sessionAfterSet(exerciseId) {
  const item = sessItem(exerciseId);
  if (!item) return;
  session.at = item.id;
  const done = sessSetsToday(item.id);
  if (done < item.sets) {
    startRest(item.restSec || 90, { kind: "set", id: item.id, setNo: done + 1 });
  } else {
    item.state = "done";
    const next = sessNext();
    if (next) startRest(item.kind === "cardio" ? SESS_BETWEEN : Math.max(item.restSec || 0, SESS_BETWEEN), { kind: "next", id: next.id, from: item.id });
    else finishSession();
  }
  saveSession();
  redrawSessBar();
}

function startRest(sec, what) {
  session.rest = { ...what, total: sec, endAt: Date.now() + sec * 1000, up: false };
  saveSession();
  showRest();
  sessTick();
}

const restLeft = () => (session?.rest ? Math.max(0, Math.ceil((session.rest.endAt - Date.now()) / 1000)) : 0);

function sessTick() {
  clearInterval(sessTimer);
  sessTimer = setInterval(() => {
    if (!session?.rest) return void clearInterval(sessTimer);
    const left = restLeft();
    if (left === 0 && !session.rest.up) {
      session.rest.up = true; // rest's up: buzz once and show the go button
      saveSession();
      try { navigator.vibrate?.([180, 90, 180]); } catch { /* no vibration */ }
      if ($("#rest-dlg")?.open) drawRest();
    }
    const ring = $("#rest-dlg .rest-ring");
    if (ring && !session.rest.up) {
      ring.style.setProperty("--p", left / session.rest.total);
      ring.querySelector("b").textContent = fmtRest(left);
    }
    const bar = $("#sess-rest");
    if (bar) bar.textContent = session.rest.up ? "Rest's up!" : `Resting ${fmtRest(left)}`;
    drawRestPill();
    sudokuRestTick?.();
  }, 250);
}

function restDialog() {
  let dlg = $("#rest-dlg");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "rest-dlg";
    dlg.className = "rest-dlg";
    dlg.setAttribute("aria-label", "Rest");
    document.body.append(dlg);
    // Not modal, so a squad celebration (a PR, a level) still shows above it. Esc hides it; the
    // countdown keeps going in the bar.
    dlg.addEventListener("keydown", (e) => e.key === "Escape" && dlg.close());
  }
  return dlg;
}

function showRest() {
  const dlg = restDialog();
  drawRest();
  openSessDialog(dlg);
}

function openSessDialog(dlg) {
  if (!dlg.open) dlg.show();
  dlg.querySelector(".primary, button")?.focus({ preventScroll: true });
}

function drawRest() {
  const r = session?.rest;
  if (!r) return;
  const left = restLeft();
  const item = sessItem(r.id);
  const lastSet = r.kind === "set" && detail?.exercise.id === r.id ? detail.sets.filter((s) => s.day === sessToday()).at(-1) : null;
  const ring = `<div class="rest-ring${r.up ? " up" : ""}" style="--p:${r.up ? 0 : left / r.total}">
      <span><b>${r.up ? "Go!" : fmtRest(left)}</b><small>${r.up ? "rest's up" : "rest"}</small></span><span class="rest-bump" aria-hidden="true"></span></div>`;
  const more = r.up ? "" : `<div class="rest-adj" role="group" aria-label="Change this rest">
      <button type="button" data-sess="less" aria-label="15 seconds less">−15s</button><button type="button" data-sess="more" aria-label="30 seconds more">+30s</button></div>`;
  let body;
  if (r.kind === "set") {
    body = `
      <p class="rest-k">${r.up ? "Time for" : "Next up"}</p>
      <h2>${item.kind === "cardio" ? "Round" : "Set"} ${r.setNo} of ${item.sets}</h2>
      <p class="rest-sub">${esc(item.name)}${sessReps(item) ? ` · ${sessReps(item)} reps` : ""}${lastSet ? `<br>Last set: ${esc(setText(lastSet))}` : ""}</p>
      ${lastWinHtml(item.id)}
      <button type="button" class="rest-pick-link" data-sess="rest-pick" data-id="${item.id}">${CLOCK_GLYPH} ${fmtRest(item.restSec || 90)} between sets · Change</button>
      <div class="rest-actions">
        <button type="button" class="sess-btn primary big" data-sess="go" data-id="${item.id}">${r.up ? `Start set ${r.setNo}` : "Skip rest"}</button>
        ${more}
      </div>`;
  } else {
    const back = item.state === "later";
    const others = session.items.filter((i) => i.state === "todo" && i.id !== item.id).length;
    const from = r.from != null ? sessItem(r.from) : null;
    const oneMore = from && from.state === "done" ? oneMoreHtml(from) : "";
    body = `
      <p class="rest-k">${back ? "Come back to it?" : "Up next"}</p>
      <div class="rest-next">
        <span class="rest-next-art">${item.kind === "cardio" ? cardioArt(cardioIcon(item.name, exercises.find((x) => x.id === item.id)?.icon), 56) : DUMBBELL_ICON}</span>
        <span><b>${esc(item.name)}</b><small>${item.kind === "cardio" ? "Cardio" : `${item.sets} sets${sessReps(item) ? ` × ${sessReps(item)}` : ""}${item.restSec ? ` · ${fmtRest(item.restSec)} rest` : ""}`}</small></span>
      </div>
      ${back ? `<p class="rest-sub">You put this one off earlier.</p>` : ""}
      <div class="rest-actions">
        <button type="button" class="sess-btn primary big" data-sess="go" data-id="${item.id}">${back ? "Do it now" : `Start ${esc(item.name)}`}</button>
        ${more}
      </div>
      ${oneMore}
      <div class="rest-alt">
        ${back
          ? `<button type="button" class="link" data-sess="drop" data-id="${item.id}">Skip it today</button>`
          : others || session.items.some((i) => i.state === "later")
            ? `<button type="button" class="link" data-sess="later" data-id="${item.id}">Equipment taken? Do it later</button>`
            : ""}
        <button type="button" class="link" data-sess="list">Pick another</button>
      </div>`;
  }
  // Ember's brain break, for people who said yes in the squad chat: a puzzle while the clock runs.
  const ember = coachProfile?.brainBreaks && !r.up
    ? `<button type="button" class="rest-ember" data-sess="puzzle"><img src="/squad/ember-curious.webp" width="32" height="32" alt=""><span>Brain break while you rest<small>${restLeft() <= 150 ? "A quick 4×4 that fits your rest" : "Plenty of time for a puzzle"}</small></span><b aria-hidden="true">›</b></button>`
    : "";
  restDialog().innerHTML = `
    <div class="rest-card${r.up ? " up" : ""}">
      <button type="button" class="rest-hide" data-sess="hide" aria-label="Hide, keep the timer going">Hide</button>
      <div class="rest-head">${idleSprite("blaze", { small: true, cls: "rest-art" })}${ring}</div>
      ${body}
      ${ember}
    </div>`;
}

function closeRest(clear = true) {
  if (clear && session) {
    session.rest = null;
    saveSession();
  }
  const dlg = $("#rest-dlg");
  if (dlg?.open) dlg.close();
  redrawSessBar();
  drawRestPill();
}

function redrawSessBar() {
  const bar = $("#sess-bar") || $(".sess-bar");
  if (bar && current?.view === "exercise" && detail) bar.outerHTML = sessionBarHtml(detail.exercise);
}

function goToItem(id) {
  session.at = id;
  saveSession();
  // Starting the set or exercise the rest was for ends the rest; picking another one keeps the
  // countdown going in the pill at the bottom.
  closeRest(!session.rest || session.rest.id === id);
  if (location.hash !== `#/exercise/${id}`) location.hash = `#/exercise/${id}`;
  else redrawSessBar();
}

/* ---------- the list, and finishing ---------- */

function showSessList() {
  const dlg = restDialog();
  const mark = { done: "✓", later: ico("pause"), skipped: "–", todo: "" };
  dlg.innerHTML = `
    <div class="rest-card list">
      <button type="button" class="rest-hide" data-sess="${session.rest ? "back-rest" : "hide"}" aria-label="Close">${session.rest ? "Back" : "Close"}</button>
      <p class="rest-k">${esc(session.title)}</p>
      <h2>Your workout</h2>
      <div class="sess-list">${session.items.map((i, n) => `
        <button type="button" class="sess-row ${i.state}${i.id === session.at ? " cur" : ""}" data-sess="go" data-id="${i.id}">
          <span class="sess-n">${mark[i.state] || n + 1}</span>
          <span class="sess-row-main"><b>${esc(i.name)}</b><small>${i.state === "later" ? "Later" : i.state === "skipped" ? "Skipped" : i.kind === "cardio" ? "Cardio" : `${i.sets} sets${sessReps(i) ? ` × ${sessReps(i)}` : ""}`}</small></span>
        </button>`).join("")}</div>
      <button type="button" class="sess-btn ghost danger-text" data-sess="end">End workout</button>
    </div>`;
  openSessDialog(dlg);
}

async function finishSession() {
  const s = session;
  if (!s) return;
  const ids = new Set(s.items.map((i) => i.id));
  let sets = [];
  try {
    sets = (await api(`sets?day=${s.day}`)).sets.filter((x) => ids.has(x.exerciseId));
  } catch {
    /* show what we know */
  }
  session = null;
  saveSession();
  clearInterval(sessTimer);
  letScreenSleep();
  // How long the workout took: first set to last, plus a couple of minutes for that last set,
  // so a session left open for hours doesn't count the hours. Without set times, the time since
  // starting, at most two hours.
  const times = sets.map((x) => x.loggedAt && new Date(x.loggedAt).getTime()).filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  const mins = times.length >= 2
    ? Math.max(1, Math.round((times.at(-1) - times[0]) / 60000) + 2)
    : Math.max(1, Math.min(120, Math.round((Date.now() - s.startedAt) / 60000)));
  const did = new Set(sets.map((x) => x.exerciseId)).size;
  if (sets.length) {
    // Friends see it in the squad zone; then any trophy it earned gets its moment.
    api("feed", { body: { kind: "workout", day: s.day, title: s.title, sets: sets.length, exercises: did, minutes: mins, challenge: !!s.challenge } })
      .then(() => loadTrophies()).catch(() => {});
  }
  await loadGame().catch(() => null); // today's XP and the level, with this workout in them
  const dlg = restDialog();
  dlg.innerHTML = finishHtml(s, sets, mins, did);
  openSessDialog(dlg);
  burstFrom(dlg.querySelector(".finish-stats"));
  redrawSessBar();
}

// The summary: the numbers, what was beaten, each exercise with its best set, the level and
// today's XP, and what's next on the plan.
function finishHtml(s, sets, mins, did) {
  const byEx = new Map();
  for (const x of sets) (byEx.get(x.exerciseId) || byEx.set(x.exerciseId, []).get(x.exerciseId)).push(x);
  const lb = (x) => (x.unit === "kg" ? x.weight * LB_PER_KG : x.weight || 0);
  const bestOf = (list) => list.reduce((b, x) => {
    if (x.durationSec != null) return !b || x.durationSec > b.durationSec ? x : b; // cardio: the longest
    const r = x.reps ?? Math.min(x.repsLeft ?? 0, x.repsRight ?? 0);
    const br = b ? b.reps ?? Math.min(b.repsLeft ?? 0, b.repsRight ?? 0) : -1;
    return !b || lb(x) > lb(b) || (lb(x) === lb(b) && r > br) ? x : b;
  }, null);
  const wins = sets.filter((x) => setWins.has(x.id) && setWins.get(x.id).kind !== "match").map((x) => ({ set: x, win: setWins.get(x.id) }));
  const rows = s.items.map((i) => {
    const list = byEx.get(i.id) || [];
    const best = bestOf(list);
    const win = list.map((x) => setWins.get(x.id)).filter((w) => w && w.kind !== "match")[0];
    if (!list.length) {
      return `<li class="fin-ex skipped"><span class="fin-dot" aria-hidden="true">–</span><span class="fin-ex-main"><b>${esc(i.name)}</b><small>${i.state === "later" ? "Saved for later" : "Skipped"}</small></span></li>`;
    }
    return `<li class="fin-ex"><span class="fin-dot" aria-hidden="true">✓</span>
      <span class="fin-ex-main"><b>${esc(i.name)}</b><small>${list.length} ${i.kind === "cardio" ? (list.length === 1 ? "entry" : "entries") : `set${list.length === 1 ? "" : "s"}`} · best ${esc(setText(best))}</small></span>
      ${win ? `<em class="set-win ${win.kind}">${esc(win.short)}</em>` : ""}</li>`;
  }).join("");
  const g = typeof game !== "undefined" ? game : null;
  const plan = activePlan();
  let next = null;
  if (plan) {
    const wd = new Date().getDay();
    for (let k = 1; k <= 7 && !next; k++) next = plan.days.find((d) => d.weekday === (wd + k) % 7) ? { d: plan.days.find((d) => d.weekday === (wd + k) % 7), k } : null;
  }
  const when = (k) => (k === 1 ? "tomorrow" : WEEKDAYS[(new Date().getDay() + k) % 7]);
  const cheer = wins.length
    ? wins.length === 1 ? "One new best today. That's how it's done!" : `${wins.length} new bests today. You were on fire!`
    : did >= s.items.length ? "Every exercise done. That's discipline." : "You showed up and put in the work. That counts.";
  return `
    <div class="rest-card finish fin">
      <header class="fin-hero">
        <span class="fin-rays" aria-hidden="true"></span>
        <span class="fin-sparks" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>
        <span class="fin-date">${esc(s.title)} · ${esc(new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }))}</span>
        <button type="button" class="fin-share-top" data-sess="share" aria-label="Share your workout">${SHARE_GLYPH}<span>Share</span></button>
        <div class="fin-blaze">${idleSprite("blaze", { cls: "finish-art" })}<span class="fin-check" aria-hidden="true">✓</span></div>
        <h2 class="fin-title">Workout done!</h2>
        <p class="fin-say"><b>Blaze</b>${esc(cheer)}</p>
      </header>
      <div class="finish-stats">
        <div><b>${did}</b><small>exercise${did === 1 ? "" : "s"}</small></div>
        <div><b>${sets.length}</b><small>set${sets.length === 1 ? "" : "s"}</small></div>
        <div><b>${mins}</b><small>minute${mins === 1 ? "" : "s"}</small></div>
      </div>
      ${(() => { const t = sets.map((x) => x.loggedAt).filter(Boolean).sort(); return t.length >= 2 ? `<p class="sum-length">${ico("stopwatch")} ${esc(lengthLine({ minutes: mins, start: t[0], end: t.at(-1) }))}</p>` : ""; })()}
      ${g ? `<div class="fin-chips">${g.streak ? `<span class="fin-chip streak">${ico("fire")} ${g.streak}-day streak</span>` : ""}${g.today?.xp ? `<span class="fin-chip xp">+${fmtNumber(g.today.xp)} XP today</span>` : ""}</div>` : ""}
      ${wins.length ? `<section class="fin-sec"><h3><img src="/squad/torch-excited.webp" width="22" height="22" alt="">Torch's highlights</h3>
        <ul class="fin-wins">${wins.map(({ set, win }) => `<li class="${win.kind}"><span aria-hidden="true">${WIN_ICON[win.kind]}</span><span><b>${esc(set.name || "")}</b>${esc(win.text)}</span></li>`).join("")}</ul></section>` : ""}
      <section class="fin-sec"><h3>Your workout</h3><ul class="fin-list">${rows}</ul></section>
      ${g ? `<section class="fin-sec fin-level"><div><b>Level ${g.level}</b><small>${esc(g.title)}</small></div>
        <span class="lvl-bar"><i style="width:${Math.round((g.into / g.need) * 100)}%"></i></span><small>${g.need - g.into} XP to Level ${g.level + 1}</small></section>` : ""}
      ${next ? `<p class="fin-next">Next up: <b>${esc(next.d.name)}</b>, ${esc(when(next.k))}</p>` : ""}
      <div class="rest-actions fin-actions">
        <button type="button" class="sess-btn primary big" data-sess="share">${SHARE_GLYPH} Share it</button>
        <button type="button" class="sess-btn ghost" data-sess="home">Done</button>
      </div>
    </div>`;
}
const SHARE_GLYPH = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m0 0-4 4m4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>`;

/* ---------- keep the screen on during a workout ---------- */

async function holdScreenOn() {
  try {
    if (!sessWake && navigator.wakeLock && document.visibilityState === "visible") {
      sessWake = await navigator.wakeLock.request("screen");
      sessWake.addEventListener("release", () => (sessWake = null));
    }
  } catch {
    /* not supported or not allowed */
  }
}
function letScreenSleep() {
  sessWake?.release().catch(() => {});
  sessWake = null;
}
document.addEventListener("visibilitychange", () => {
  if (session && document.visibilityState === "visible") {
    holdScreenOn();
    if (session.rest && !$("#rest-dlg")?.open && current?.view === "exercise") showRest(); // back from another app mid-rest
  }
});

/* ---------- one more: Torch for a set, Spark for a cardio round ---------- */

const ONE_MORE = {
  torch: ["Got one more in you? I know you do.", "One more set. Make it count!", "Feeling strong? Don't stop now!", "Extra set, extra gains."],
  spark: ["One more round? Let's keep that heart pumping!", "Still got gas? Go again!", "Another lap, another spark!", "Feeling quick? One more!"],
};
function oneMoreHtml(item) {
  const who = item.kind === "cardio" ? "spark" : "torch";
  const lines = ONE_MORE[who];
  return `<button type="button" class="sess-one-more ${who}" data-sess="one-more" data-id="${item.id}">
    <img src="/squad/${who}-excited.webp" width="48" height="48" alt="">
    <span class="som-text"><em>${who === "spark" ? "Spark" : "Torch"}</em><b>One more ${who === "spark" ? "round" : "set"} of ${esc(item.name)}</b><small>${esc(lines[Math.floor(Math.random() * lines.length)])}</small></span>
    <span class="som-plus" aria-hidden="true">+1</span></button>`;
}

/* ---------- changing the rest ---------- */

const CLOCK_GLYPH = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/></svg>`;

// +30s or −15s: the ring glides to its new spot and the change floats up, no redraw.
function bumpRest(delta) {
  const r = session?.rest;
  if (!r) return;
  const left = restLeft();
  const change = delta < 0 ? -Math.min(-delta, Math.max(0, left - 5)) : delta; // never below 5 seconds
  if (!change) return;
  r.endAt += change * 1000;
  r.total = Math.max(r.total + change, restLeft());
  r.up = false;
  saveSession();
  const ring = $("#rest-dlg .rest-ring");
  if (!ring || ring.classList.contains("up")) return drawRest();
  ring.classList.remove("bumped");
  void ring.offsetWidth; // restart the animation
  ring.classList.add("bumped");
  ring.style.setProperty("--p", restLeft() / r.total);
  ring.querySelector("b").textContent = fmtRest(restLeft());
  const pop = $("#rest-dlg .rest-bump");
  if (pop) {
    pop.textContent = change > 0 ? `+${change}s` : `${change}s`;
    pop.className = `rest-bump ${change > 0 ? "add" : "cut"}`;
    void pop.offsetWidth;
    pop.classList.add("show");
  }
  try { navigator.vibrate?.(12); } catch { /* no vibration */ }
}

// Blaze's rest for this exercise, from the goal: longer for heavy, low-rep work.
function blazeRestFor(item) {
  const goal = activePlan()?.answers?.goal || coachProfile?.goal || "gain";
  const [big, small] = COACH_REST[goal] || COACH_REST.gain;
  return item.repsHigh && item.repsHigh <= 10 ? big : item.repsHigh ? small : big;
}

const REST_STEPS = [30, 60, 90, 120]; // anything else is typed in
function showRestPicker(id) {
  const item = sessItem(id);
  if (!item) return;
  const pick = blazeRestFor(item);
  const goal = activePlan()?.answers?.goal || coachProfile?.goal || "gain";
  const inPlan = activePlan()?.days.some((d) => d.exercises.some((e) => e.exerciseId === id));
  const dlg = restDialog();
  dlg.innerHTML = `
    <div class="rest-card picker">
      <button type="button" class="rest-hide" data-sess="${session.rest ? "back-rest" : "hide"}">${session.rest ? "Back" : "Close"}</button>
      <div class="rest-head">${idleSprite("blaze", { small: true, cls: "rest-art" })}</div>
      <p class="rest-k">Rest between sets</p>
      <h2>${esc(item.name)}</h2>
      <p class="rest-sub">Blaze's pick for ${esc((PLAN_GOALS[goal]?.plan || "your goal").toLowerCase())}: <b>${fmtRest(pick)}</b>. ${esc(COACH_REST_WHY[goal] ? COACH_REST_WHY[goal][0].toUpperCase() + COACH_REST_WHY[goal].slice(1) : "")}</p>
      <div class="rest-grid">${REST_STEPS.map((v) => `<button type="button" class="rest-opt${v === (item.restSec || 90) ? " on" : ""}" data-sess="rest-set" data-item="${id}" data-v="${v}">
        ${v === pick ? `<em>Blaze</em>` : ""}<b>${fmtRest(v)}</b></button>`).join("")}</div>
      ${restCustomHtml("item", id, item.restSec || 90)}
      <p class="rest-sub small">${inPlan ? "Saved to your plan for every day with this exercise." : "Used for the rest of this workout."}</p>
    </div>`;
  openSessDialog(dlg);
}

// Not one of the presets: type minutes and seconds (10 seconds to 10 minutes).
const REST_MIN = 10, REST_MAX = 600;
function restCustomHtml(kind, id, cur) {
  return `<form class="rest-custom" data-rest-custom="${kind}" data-id="${id}" novalidate>
      <span class="rest-custom-k">Or type your own</span>
      <label><input type="number" name="min" inputmode="numeric" min="0" max="10" value="${Math.floor(cur / 60)}" aria-label="Minutes"><small>min</small></label>
      <label><input type="number" name="sec" inputmode="numeric" min="0" max="59" step="5" value="${cur % 60}" aria-label="Seconds"><small>sec</small></label>
      <button type="submit" class="rest-custom-go">Use</button>
      <p class="rest-custom-err" role="alert"></p>
    </form>`;
}

document.addEventListener("submit", (ev) => {
  const form = ev.target.closest?.("[data-rest-custom]");
  if (!form) return;
  ev.preventDefault();
  const min = Number(form.elements.min.value || 0);
  const sec = Number(form.elements.sec.value || 0);
  const total = Math.round(min * 60 + sec);
  const err = form.querySelector(".rest-custom-err");
  if (!Number.isFinite(total) || min < 0 || sec < 0 || sec > 59 || total < REST_MIN || total > REST_MAX) {
    err.textContent = "Pick between 10 seconds and 10 minutes.";
    return;
  }
  err.textContent = "";
  const id = Number(form.dataset.id);
  if (form.dataset.restCustom === "start") startFolderSession(id, total);
  else setItemRest(id, total);
});

async function setItemRest(id, sec) {
  const item = sessItem(id);
  if (!item) return;
  const before = item.restSec;
  item.restSec = sec;
  // A rest that's running for this exercise starts over at the new length.
  if (session.rest?.kind === "set" && session.rest.id === id && !session.rest.up) {
    const started = session.rest.endAt - session.rest.total * 1000;
    session.rest.total = sec;
    session.rest.endAt = Math.max(Date.now() + 5000, started + sec * 1000);
  }
  saveSession();
  session.rest ? drawRest() : closeRest(false);
  redrawSessBar();
  const plan = activePlan();
  if (plan?.days.some((d) => d.exercises.some((e) => e.exerciseId === id))) {
    try {
      ({ plan: coachPlan } = await api(`coach/plans/${plan.id}/rest`, { method: "PUT", body: { exerciseId: id, restSec: sec } }));
      toast(`${fmtRest(sec)} rest saved to your plan`);
    } catch (e) {
      item.restSec = before;
      saveSession();
      toast(e.message || "Couldn't save that rest.", { error: true });
    }
  }
}

/* ---------- the rest pill: the countdown, wherever they go ---------- */

function drawRestPill() {
  let pill = $("#rest-pill");
  const r = session?.rest;
  const show = r && !$("#rest-dlg")?.open && !$("#sudoku")?.open;
  if (!show) return pill && (pill.hidden = true);
  if (!pill) {
    pill = document.createElement("button");
    pill.type = "button";
    pill.id = "rest-pill";
    pill.className = "rest-pill";
    pill.dataset.sess = "pill";
    document.body.append(pill);
  }
  const left = restLeft();
  const item = sessItem(r.id);
  const what = r.kind === "set" ? `${item?.name ?? ""} · set ${r.setNo}` : `Next: ${item?.name ?? ""}`;
  pill.hidden = false;
  pill.classList.toggle("up", !!r.up);
  pill.style.setProperty("--p", r.up ? 1 : left / r.total);
  pill.setAttribute("aria-label", r.up ? `Rest's up. ${what}` : `Resting, ${fmtRest(left)} left. ${what}`);
  pill.innerHTML = `<span class="rp-ring" aria-hidden="true"></span><b>${r.up ? "Go!" : fmtRest(left)}</b><span class="rp-what">${esc(what)}</span><span class="rp-open" aria-hidden="true">›</span>`;
}

/* ---------- wiring ---------- */

document.addEventListener("click", async (ev) => {
  const btn = ev.target.closest("[data-sess]");
  if (!btn) return;
  const act = btn.dataset.sess;
  const id = Number(btn.dataset.id);
  if (act === "start-plan") return startPlanSession();
  if (act === "start-folder") return startFolderSession(id);
  if (act === "start-folder-rest") return startFolderSession(id, Number(btn.dataset.v));
  if (act === "share") return closeRest(false), (location.hash = "#/share");
  if (act === "home") return closeRest(false), (location.hash = "#/");
  if (!session) return closeRest(false);
  if (act === "go") {
    const item = sessItem(id);
    if (item && item.state !== "done") item.state = "todo"; // brought back from later or skipped
    goToItem(id);
  } else if (act === "puzzle") {
    openSudoku({ rest: true }); // opens above the rest screen, sized to fit; the countdown keeps going
  } else if (act === "hide") {
    closeRest(false); // the countdown keeps going in the bar
  } else if (act === "back-rest") {
    drawRest();
  } else if (act === "one-more") {
    // An extra set before moving on: the exercise gets one more set, and the rest that's running
    // becomes the rest before it.
    const item = sessItem(id);
    if (!item) return;
    item.sets += 1;
    item.state = "todo";
    session.at = id;
    const setNo = item.sets; // every planned set is done, so this is the last one
    if (session.rest && !session.rest.up) {
      session.rest = { ...session.rest, kind: "set", id, setNo };
      delete session.rest.from;
      saveSession();
      drawRest();
      redrawSessBar();
      if (location.hash !== `#/exercise/${id}`) location.hash = `#/exercise/${id}`;
    } else {
      saveSession();
      goToItem(id);
    }
    toast(item.kind === "cardio" ? `One more round of ${item.name}. Spark's in!` : `One more set of ${item.name}. Torch is fired up!`);
  } else if (act === "more" || act === "less") {
    bumpRest(act === "more" ? 30 : -15);
  } else if (act === "pill") {
    showRest();
  } else if (act === "rest-pick") {
    showRestPicker(id);
  } else if (act === "rest-set") {
    setItemRest(Number(btn.dataset.item), Number(btn.dataset.v));
  } else if (act === "later") {
    // Equipment taken, or not ready: to the back of the line, and on to the next one.
    const item = sessItem(id);
    item.state = "later";
    session.items = [...session.items.filter((i) => i !== item), item];
    const next = sessNext(item.id);
    toast(`${item.name} moved to later`);
    if (session.rest?.kind === "next" && next) {
      session.rest.id = next.id;
      saveSession();
      drawRest();
      redrawSessBar();
    } else if (next) goToItem(next.id);
    else saveSession(), redrawSessBar();
  } else if (act === "drop") {
    sessItem(id).state = "skipped";
    const next = sessNext();
    if (next) {
      session.rest = session.rest ? { ...session.rest, id: next.id } : null;
      saveSession();
      session.rest ? drawRest() : goToItem(next.id);
    } else finishSession();
  } else if (act === "next") {
    // Done with this one (or skipping the rest of its sets): on to whatever's next.
    const item = sessItem(id);
    item.state = sessSetsToday(id) ? "done" : "skipped";
    const next = sessNext();
    if (next) {
      saveSession();
      startRest(SESS_BETWEEN, { kind: "next", id: next.id, from: id });
      redrawSessBar();
    } else finishSession();
  } else if (act === "list") {
    showSessList();
  } else if (act === "end") {
    if (await askConfirm({ title: "End this workout?", message: "Everything you logged is saved.", confirmLabel: "End workout" })) finishSession();
  }
});

// Home: start today's plan as a guided workout, or pick up the one going.
function sessionHomeHtml() {
  if (!session) return "";
  const cur = sessCurrent();
  const left = session.items.filter((i) => i.state !== "done" && i.state !== "skipped").length;
  return `<button class="duo-btn duo-btn-go duo-continue sess-resume" data-sess="go" data-id="${cur?.id ?? ""}">
    <span class="k">Resume workout · ${left} left</span><span class="v">${esc(cur?.name || session.title)}</span></button>`;
}
