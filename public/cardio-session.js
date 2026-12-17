/* Cardio session: made for time and distance, not weight and reps.
   Pick an activity, press Start: a 3-2-1 countdown, then the clock runs until you press Stop. That rep is saved on the spot
   (time + distance) and the rest begins counting by itself. Press Start again and the rest it took is stored with the next
   rep. No intervals to set up: back-to-back reps ARE the intervals. The last rep has no rest after it, a long gap (or a new
   day) starts the rests fresh. Each rep is one ordinary cardio entry, so history, streaks and weekly minutes keep working. */

const CS_REST_GAP = 15 * 60; // seconds: a longer break than this isn't a rest between reps

let cs = null; // the session in progress, or null

const csClock = (sec) => fmtCardioTime(Math.max(0, Math.round(sec)));
const csTenths = (sec) => { const t = Math.max(0, Math.floor(sec * 10) / 10), m = Math.floor(t / 60); return `${m}:${pad(Math.floor(t - m * 60))}.${Math.floor((t * 10) % 10)}`; };
const csUnitNames = ["mi", "km", "m"];

function csBeep(freq = 880, ms = 140) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    cs.audio = cs.audio || new AC();
    const o = cs.audio.createOscillator(), g = cs.audio.createGain();
    o.frequency.value = freq; o.type = "sine"; g.gain.value = 0.12;
    o.connect(g); g.connect(cs.audio.destination);
    o.start(); o.stop(cs.audio.currentTime + ms / 1000);
  } catch { /* silent */ }
}

// The time format last used is remembered on this device.
const csSavedFmt = () => { try { const f = localStorage.getItem("tr-cardio-tfmt"); return CS_TBOX[f] ? f : "ms"; } catch { return "ms"; } };
function csSaveFmt(f) { try { localStorage.setItem("tr-cardio-tfmt", f); } catch { /* not remembered */ } }

// "Keep it clear": once distance is cleared for an activity, it isn't filled in again from last time.
const csNoDistKey = (id) => `tr-cardio-nodist:${id}`;
const csNoDist = (id) => { try { return localStorage.getItem(csNoDistKey(id)) === "1"; } catch { return false; } };
function csSetNoDist(id, on) { try { on ? localStorage.setItem(csNoDistKey(id), "1") : localStorage.removeItem(csNoDistKey(id)); } catch { /* not remembered */ } }
const csTrash = () => `<button type="button" class="cs-trash" data-cs="cleardist" aria-label="Clear distance" title="Clear distance">${ico("trash")}</button>`;

function openCardioSession(exId) {
  const list = exercises.filter((x) => x.kind === "cardio");
  if (!list.length) { openHomeCardio(); return; } // nothing to log against yet: add an activity first
  const last = list.find((x) => x.id === exId) || list.filter((x) => x.lastDay).sort((a, b) => b.lastDay.localeCompare(a.lastDay))[0] || list[0];
  cs = { step: "setup", manual: false, tfmt: csSavedFmt(), exId: last.id, list, hist: null, today: [], lastStop: 0, dist: null, unit: last.distUnit || "mi", reps: 0, gps: false };
  cs.gps = csGpsOk() && csGpsPref(last.id);
  csDraw();
  csLoadHist();
}

function csClose() {
  if (cs) { csGpsWipe(); clearInterval(cs.tick); clearInterval(cs.count); try { cs.wake?.release(); } catch { /* ignore */ } try { cs.audio?.close(); } catch { /* ignore */ } }
  cs = null;
  document.querySelector(".cs")?.remove();
  document.body.classList.remove("cs-open");
}

function csShell(inner, cls = "") {
  let el = document.querySelector(".cs");
  if (!el) { el = document.createElement("div"); el.className = "cs"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Cardio session"); document.body.append(el); document.body.classList.add("cs-open"); }
  el.className = `cs ${cls}`;
  el.innerHTML = inner;
  return el;
}

const csHead = (title) => `<div class="cs-top"><b>${title}</b><button type="button" class="icon-btn close-x" data-cs="close" aria-label="Close">\u2715</button></div>`;
const csEx = () => cs.list.find((x) => x.id === cs.exId);
const csTracksDist = () => csEx().tracks !== "time";

function csDraw() {
  if (!cs) return;
  ({ setup: csDrawSetup, count: csDrawCount, run: csDrawRun, rest: csDrawRest, history: csDrawHistory })[cs.step]();
}

// Everything on the get-ready screen is about the chosen activity: how it's gone before, then how to start.
const csDistField = () => !csTracksDist() || cs.gps ? "" : cs.dist == null && !cs.distOpen ? `<button type="button" class="cs-link" data-cs="adddist">+ Add a distance</button>` : `<label class="cs-dist"><span>Distance per rep <button type="button" class="unit-btn" data-cs="unit">${cs.unit}</button><em>optional</em></span>
    <span class="cs-inwrap"><input name="dist" type="number" inputmode="decimal" min="0" step="any" placeholder="e.g. 60" aria-label="Distance" value="${cs.dist ?? ""}">${csTrash()}</span></label>`;

// A time as one tidy readout, in the format you pick: HH:MM:SS, MM:SS, or SS.ms (for sprints).
const CS_TFMTS = [["hms", "HH:MM:SS"], ["ms", "MM:SS"], ["sms", "SS.00"]];
const CS_TBOX = {
  hms: [["h", "hr", "0", 99, ":"], ["m", "min", "00", 59, ":"], ["s", "sec", "00", 59, ""]],
  ms: [["m", "min", "0", 999, ":"], ["s", "sec", "00", 59, ""]],
  sms: [["s", "sec", "0", 999, "."], ["c", "hundredths", "00", 99, ""]],
};
const csPair = (name, label, small = false, fmt = "ms") => `<div class="cs-clock${small ? " sm" : ""}" data-pair="${name}" role="group" aria-label="${label}">
    ${CS_TBOX[fmt].map(([k, cap, ph, max, sep]) => `<label><input name="${name}-${k}" type="number" inputmode="numeric" min="0" max="${max}" placeholder="${ph}" aria-label="${label} ${cap}"><small>${cap}</small></label>${sep ? `<i aria-hidden="true">${sep}</i>` : ""}`).join("")}</div>`;
// Seconds (maybe fractional) from a readout, or null when it's empty.
const csPairSec = (name, fmt = "ms") => {
  const v = (k) => document.querySelector(`[name="${name}-${k}"]`)?.value.trim() || "";
  const parts = CS_TBOX[fmt].map(([k]) => v(k));
  if (parts.every((x) => !x)) return null;
  const n = (x) => Number(x || 0);
  if (fmt === "hms") return n(parts[0]) * 3600 + n(parts[1]) * 60 + n(parts[2]);
  if (fmt === "sms") return n(parts[0]) + n(parts[1]) / 100;
  return n(parts[0]) * 60 + n(parts[1]);
};
// Fill a readout from seconds, in the format it's showing.
function csFillPair(name, sec, fmt) {
  const set = (k, x) => { const el = document.querySelector(`[name="${name}-${k}"]`); if (el) el.value = x; };
  if (sec == null) return;
  if (fmt === "hms") { set("h", Math.floor(sec / 3600) || ""); set("m", Math.floor(sec / 60) % 60 || ""); set("s", Math.floor(sec % 60)); }
  else if (fmt === "sms") { set("s", Math.floor(sec)); set("c", String(Math.min(99, Math.round((sec % 1) * 100))).padStart(2, "0")); }
  else { set("m", Math.floor(sec / 60)); set("s", Math.floor(sec % 60)); }
}

const CS_TABS = [["past", "Past"], ["rec", "Record"], ["hand", "By hand"]];
const csTabsHtml = (on) => `<div class="cs-tabs" role="tablist" style="--at:${CS_TABS.findIndex(([k]) => k === on)}"><i aria-hidden="true"></i>${CS_TABS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${k === on}" data-cs="tab" data-t="${k}" class="${k === on ? "on" : ""}">${l}</button>`).join("")}</div>`;
function csDrawSetup() {
  const ex = csEx(), n = cs.today.length, man = cs.manual;
  const reps = cs.today.map((s, i) => `<li data-cs="editrep" data-i="${i}" role="button" tabindex="0" aria-label="Edit rep ${i + 1}"><span>#${i + 1}</span><b>${fmtCardioTime(s.durationSec)}</b><span>${s.distance ? `${fmtWeightNum(s.distance)} ${s.distanceUnit}` : "\u2013"}</span><span class="r">${s.restSec != null ? `rested ${csClock(s.restSec)}` : ""}</span></li>`).join("");
  csShell(`
    <div class="cs-top"><b>${esc(ex.name)}</b><button type="button" class="icon-btn close-x" data-cs="close" aria-label="${n && man ? "Finish" : "Close"}">\u2715</button></div>
    ${csTabsHtml(man ? "hand" : "rec")}
    ${man ? `
      <form class="cs-manual" novalidate>
        <div class="cs-card">
          <div class="cs-flrow"><p class="cs-fl">Time</p>
            <div class="cs-units" role="group" aria-label="Time format">${CS_TFMTS.map(([f, name]) => `<button type="button" data-cs="tfmt" data-f="${f}" class="${f === cs.tfmt ? "on" : ""}">${name}</button>`).join("")}</div></div>
          ${csPair("t", "Time", false, cs.tfmt)}
          ${csTracksDist() ? `<p class="cs-fl">Distance <em>optional</em></p>
          <div class="cs-distrow">
            <span class="cs-inwrap"><input name="dist" type="number" inputmode="decimal" min="0" step="any" placeholder="0" aria-label="Distance" value="${cs.dist ?? ""}">${csTrash()}</span>
            <div class="cs-units" role="group" aria-label="Distance unit">${csUnitNames.map((u) => `<button type="button" data-cs="unitset" data-u="${u}" class="${u === cs.unit ? "on" : ""}">${u}</button>`).join("")}</div>
          </div>` : ""}
          ${n ? (cs.restOpen
            ? `<p class="cs-fl">Rest before this rep <em>optional</em></p>${csPair("r", "Rest", true, "ms")}`
            : `<button type="button" class="cs-addrest" data-cs="addrest">+ Add the rest before this rep</button>`) : ""}
        </div>
        <p class="error cs-err" role="alert"></p>
        <button type="submit" class="cs-save"><span aria-hidden="true">\u2713</span> Save ${n ? `rep ${n + 1}` : "it"}</button>
      </form>
      ${n ? `<p class="cs-label">Today's reps <em class="cs-tapedit">tap to edit</em></p><ul class="cs-recent cs-reps">${reps}</ul><button type="button" class="cs-finish" data-cs="finish">I'm done for now</button>` : ""}
`
    : `
      <div class="cs-box">
        ${csGpsToggleHtml()}
        ${csDistField()}
        <button type="button" class="cs-start" data-cs="start"><span class="cs-play" aria-hidden="true">\u25b6</span><b>${n ? `Start rep ${n + 1}` : "Start"}</b></button>
        <p class="cs-startnote">3-2-1, then the clock runs</p>
      </div>
      ${n ? `<p class="cs-label">Today's reps <em class="cs-tapedit">tap to edit</em></p><ul class="cs-recent cs-reps">${reps}</ul>` : ""}`}`, "cs-setup");
  if (man) {
    document.querySelector(".cs-manual")?.addEventListener("submit", csManualSave);
    if (cs.keep) { csFillPair("t", cs.keep.t, cs.tfmt); csFillPair("r", cs.keep.r, "ms"); if (cs.keep.d !== "") { const d = document.querySelector('[name="dist"]'); if (d) d.value = cs.keep.d; } cs.keep = null; }
  }
}

// Redrawing keeps what's been typed so far.
function csKeepManual() {
  const v = (n) => document.querySelector(`[name="${n}"]`)?.value ?? "";
  cs.keep = { t: csPairSec("t", cs.tfmt), r: csPairSec("r", "ms"), d: v("dist") };
}

async function csManualSave(e) {
  e.preventDefault();
  const form = e.currentTarget, err = form.querySelector(".cs-err"), btn = form.querySelector(".cs-save");
  const exact = csPairSec("t", cs.tfmt);
  if (!exact || exact <= 0) { err.textContent = "Enter your time."; return; }
  const sec = Math.max(1, Math.round(exact)); // entries are kept in whole seconds
  const dEl = form.querySelector('[name="dist"]'), dist = dEl && dEl.value.trim() !== "" ? Number(dEl.value) : "";
  if (dist !== "" && !(dist > 0)) { err.textContent = "Enter a valid distance."; return; }
  const rest = cs.today.length && csPairSec("r", "ms") != null ? Math.round(csPairSec("r", "ms")) : null;
  btn.disabled = true;
  try {
    const today = localKey(new Date());
    const { set } = await api(`exercises/${cs.exId}/sets`, { body: { day: today, loggedAt: nowStamp(today), durationSec: sec, distance: dist, distanceUnit: cs.unit, restSec: rest } });
    cs.today.push(set); cs.reps += 1; cs.dist = dist === "" ? cs.dist : dist; cs.lastStop = Date.now();
    cs.restOpen = false;
    csDrawSetup();
    toast(`Rep ${cs.today.length} saved`);
  } catch (ex) { btn.disabled = false; err.textContent = ex.message; }
}

async function csLoadHist() {
  const id = cs?.exId;
  let sets = [];
  try { ({ sets } = await api(`exercises/${id}`)); } catch { /* no history to show */ }
  if (!cs || cs.exId !== id) return;
  cs.hist = sets.filter(isCardioSet).sort((a, b) => b.day.localeCompare(a.day) || String(b.loggedAt).localeCompare(String(a.loggedAt)));
  const today = localKey(new Date());
  cs.today = cs.hist.filter((s) => s.day === today).reverse(); // oldest first
  const lastAt = cs.today.length ? Date.parse(cs.today.at(-1).loggedAt) : NaN;
  if (!cs.lastStop && Number.isFinite(lastAt)) cs.lastStop = lastAt; // reps from earlier today still count toward the next rest
  if (cs.dist == null && !csNoDist(id)) { // the distance you ran last time, else the activity's own target
    const prev = cs.hist.find((s) => s.distance);
    const ex = csEx();
    if (prev) { cs.dist = prev.distance; cs.unit = prev.distanceUnit; } else if (ex.targetDistance) { cs.dist = ex.targetDistance; cs.unit = ex.targetUnit || cs.unit; }
  }
  if (cs.step === "setup") csDrawSetup();
  else if (cs.step === "history") csDrawHistory();
}

// ---- GPS tracking (any activity with a distance) ----
// Private by design: the points live in memory until the run is saved, go to our server only with the saved run, and are
// wiped on stop, cancel or close. The server trims the start and end, keeps a simplified line, and only the owner can read it.
// GPS tracking is offered on any activity that measures distance. Names can be changed, so the activity's name decides nothing:
// if GPS was on during it, they want the card.
const csGpsOk = () => !!navigator.geolocation && csTracksDist() && cardioPlace(csEx()) === "out";
const MAP_GLYPH = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4 3 6.5v13L9 17l6 3 6-2.5v-13L15 7 9 4Z"/><path d="M9 4v13M15 7v13"/></svg>';
const csGpsKey = (id) => `tr-cardio-gps:${id}`;
const csGpsPref = (id) => { try { return localStorage.getItem(csGpsKey(id)) !== "0"; } catch { return true; } }; // outdoors, GPS starts on
function csGpsSavePref(id, on) { try { localStorage.setItem(csGpsKey(id), on ? "1" : "0"); } catch { /* not remembered */ } }
function csHav(a, b) {
  const r = Math.PI / 180, dLa = (b[0] - a[0]) * r, dLn = (b[1] - a[1]) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLn / 2) ** 2;
  return 12742016 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function csGpsToggleHtml() {
  if (!csGpsOk()) return "";
  const on = !!cs.gps;
  return `<button type="button" class="cs-gps-toggle${on ? " on" : ""}" data-cs="gps" role="switch" aria-checked="${on}">
    <span class="cs-gps-ic" aria-hidden="true">◎</span>
    <span class="cs-gps-txt"><b>Track with GPS</b><small>${on ? "On. Keep the screen on. Your first and last 300 m stay hidden." : "Outside? Turn on GPS to measure your route and earn a Trail Card."}</small></span>
    <i class="cs-sw" aria-hidden="true"></i></button>`;
}
// Moving time: the time on the clock, without the pauses.
const csMovingMs = (at = Date.now()) => Math.max(0, (cs.paused ? cs.pauseAt : at) - cs.t0 - cs.pausedMs);
function csGpsWatch() {
  csGpsStop();
  cs.pts = []; cs.cum = []; cs.gpsM = 0; cs.fixOk = false; cs.lastFix = null;
  try { cs.watch = navigator.geolocation.watchPosition(csGpsFix, csGpsErr, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 }); }
  catch { cs.gps = false; }
}
function csGpsStop() { if (cs && cs.watch != null) { try { navigator.geolocation.clearWatch(cs.watch); } catch { /* ignore */ } cs.watch = null; } }
function csGpsWipe() { csGpsStop(); if (cs) { cs.pts = null; cs.cum = null; cs.gpsM = 0; cs.lastFix = null; } }
function csGpsFix(pos) {
  if (!cs || !cs.gps) return;
  const { latitude: lat, longitude: lng, accuracy, altitude, altitudeAccuracy } = pos.coords;
  cs.fixOk = accuracy <= 30; // anything vaguer than 30 m would draw a wobbly line
  if (cs.fixOk) cs.lastFix = [lat, lng];
  if (!cs.fixOk || cs.step !== "run" || !cs.pts || cs.paused) return; // while paused, nothing is recorded
  const alt = Number.isFinite(altitude) && (altitudeAccuracy == null || altitudeAccuracy <= 25) ? Math.round(altitude * 10) / 10 : null;
  const p = [lat, lng, Math.max(0, Math.round(csMovingMs(pos.timestamp) / 1000)), alt], last = cs.pts.at(-1);
  if (last) {
    const d = csHav(last, p), dt = p[2] - last[2];
    if (d < Math.max(3, accuracy * 0.4) || (dt > 0 && d / dt > 25)) return; // standing still, or a GPS jump
    cs.gpsM += d;
  }
  if (cs.pts.length < 5800) { cs.pts.push(p); cs.cum.push(cs.gpsM); }
}
function csGpsErr(err) {
  if (!cs) return;
  cs.fixOk = false;
  if (err.code === 1) { // permission denied
    csGpsWipe(); cs.gps = false; csGpsSavePref(cs.exId, false);
    toast("Location is off for TorchRep, so distance won't be tracked. You can allow it in your browser settings.", { error: true });
    if (cs.step === "run") csDrawRun();
  }
}
const csGpsDist = () => +(cs.gpsM / METERS[cs.unit]).toFixed(cs.unit === "m" ? 0 : 3);
const csPaceText = (sec, meters) => (meters >= 20 && sec > 0 ? cardioPace({ durationSec: Math.round(sec), distance: meters / METERS[cs.unit], distanceUnit: cs.unit }) : "–");
// The pace over about the last 20 seconds of moving.
function csCurrentPace() {
  const P = cs.pts, C = cs.cum, n = P?.length || 0;
  if (n < 2) return "–";
  const t1 = P[n - 1][2];
  for (let i = n - 2; i >= 0; i--) if (t1 - P[i][2] >= 20) return csPaceText(t1 - P[i][2], C[n - 1] - C[i]);
  return "–";
}
// A live map of the run so far: no map tiles, just the line you're drawing.
function csLiveMapHtml() {
  const host = document.querySelector("[data-lm]"), P = cs.pts;
  const W = Math.max(200, Math.round(host?.clientWidth || 340)), H = Math.max(200, Math.round(host?.clientHeight || 420));
  const grid = (() => { let g = ""; for (let x = 48; x < W; x += 48) g += `M${x},0V${H}`; for (let y = 48; y < H; y += 48) g += `M0,${y}H${W}`; return g; })();
  if (!P || P.length < 2) {
    const msg = cs.fixOk ? "Take a few steps and your route draws itself here" : "Looking for a GPS signal\u2026";
    return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true"><path d="${grid}" class="lm-grid"/></svg><p class="cs-lm-wait">${msg}</p>`;
  }
  const { pts } = rtFit(P, W, H, 34, 40, 40);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(""), a = pts[0], b = pts.at(-1);
  // a marker at every whole mile / km (every 100 m for meters), numbered
  const unitM = METERS[cs.unit] * (cs.unit === "m" ? 100 : 1), total = cs.cum.at(-1) || 0;
  let marks = "";
  for (let n = 1, at = unitM; at < total - unitM * 0.2 && n < 60; n++, at = n * unitM) {
    const k = cs.cum.findIndex((c) => c >= at); if (k < 1) break;
    const f = (at - cs.cum[k - 1]) / ((cs.cum[k] - cs.cum[k - 1]) || 1), x = pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * f, y = pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * f;
    marks += `<g class="lm-mk"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9"/><text x="${x.toFixed(1)}" y="${(y + 3.6).toFixed(1)}" text-anchor="middle">${cs.unit === "m" ? n * 100 : n}</text></g>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Your route so far"><path d="${grid}" class="lm-grid"/>
    <path d="${d}" class="lm-glow"/><path d="${d}" class="lm-line"/>${marks}
    <circle cx="${a[0].toFixed(1)}" cy="${a[1].toFixed(1)}" r="6" class="lm-a"/>
    <circle cx="${b[0].toFixed(1)}" cy="${b[1].toFixed(1)}" r="16" class="lm-pulse${cs.paused ? " paused" : ""}"/><circle cx="${b[0].toFixed(1)}" cy="${b[1].toFixed(1)}" r="8" class="lm-b${cs.paused ? " paused" : ""}"/></svg>`;
}
function csGpsReadout() {
  const d = document.querySelector("[data-gd]"), p = document.querySelector("[data-gp]"), n = document.querySelector("[data-gn]");
  if (!d || !cs?.gps) return;
  d.textContent = `${fmtWeightNum(+(cs.gpsM / METERS[cs.unit]).toFixed(2))} ${cs.unit}`;
  p.textContent = csPaceText(csMovingMs() / 1000, cs.gpsM);
  const c = document.querySelector("[data-gc]"); if (c) c.textContent = cs.paused ? "–" : csCurrentPace();
  n.textContent = cs.paused ? "Paused · not recording" : cs.fixOk ? "GPS on · recording" : "Finding GPS… head outside if you're indoors";
  n.classList.toggle("ok", !!cs.fixOk && !cs.paused);
  const lm = document.querySelector("[data-lm]");
  if (lm && Date.now() - (cs.mapAt || 0) > 1000) { cs.mapAt = Date.now(); lm.innerHTML = csLiveMapHtml(); }
}

// ---- the countdown, the run, the rest ----
function csPressStart() {
  const f = document.querySelector(".cs-dist input"); if (f) cs.dist = f.value.trim() === "" ? null : Number(f.value);
  const gap = cs.lastStop ? (Date.now() - cs.lastStop) / 1000 : null;
  cs.restSec = gap != null && gap <= CS_REST_GAP && cs.today.length ? Math.round(gap) : null; // rest only exists between reps
  cs.step = "count"; cs.n = 3;
  if (cs.gps) csGpsWatch(); // the permission prompt and the first fix happen during the countdown
  csDrawCount(); csBeep(520, 160); try { navigator.vibrate?.(30); } catch { /* ignore */ }
  clearInterval(cs.count);
  cs.count = setInterval(() => {
    cs.n -= 1;
    if (cs.n > 0) { csDrawCount(); csBeep(520, 160); return; }
    clearInterval(cs.count);
    csGo();
  }, 1000);
}

// Tapping the screen (or a volume-up / space / enter key, where the browser reports one) skips what's left of the countdown.
function csSkip() {
  if (!cs || cs.step !== "count") return;
  clearInterval(cs.count);
  csGo();
}

async function csGo() {
  cs.step = "run"; cs.pal = null; cs.laps = []; cs.goalHit = false; cs.t0 = Date.now(); cs.pendingSec = null; cs.paused = false; cs.pausedMs = 0; cs.pauseAt = 0; cs.mapAt = 0; cs.trail = null;
  try { cs.wake = await navigator.wakeLock?.request("screen"); } catch { /* optional */ }
  csBeep(988, 320); try { navigator.vibrate?.([70, 30, 70]); } catch { /* ignore */ }
  csDrawRun();
  clearInterval(cs.tick);
  cs.tick = setInterval(csTick, 100);
}

function csTick() {
  if (!cs) return;
  if (cs.step === "run") { const sec = csMovingMs() / 1000, t = document.querySelector(".cs-time"); if (t) t.textContent = csTenths(sec); csRunFx(sec); csGpsReadout(); }
  else if (cs.step === "rest") { const t = document.querySelector(".cs-resting b"); if (t) t.textContent = csClock((Date.now() - cs.lastStop) / 1000); }
}

function csDrawCount() {
  csShell(`<div class="cs-countwrap"><p class="cs-getready">Get ready</p><div class="cs-count" key="${cs.n}">${cs.n}</div>
    <p class="cs-skip">Tap anywhere to start now</p>
    <button type="button" class="cs-cancel" data-cs="cancel">Cancel</button></div>`, "cs-countview");
}

// The run screen is a stopwatch: the time counting up, a hand sweeping the dial once a minute, motes streaming off the dial in a new colour
// every minute, and a big Lap button (laps are for the run in front of you, they aren't saved) beside a big Stop, made for a phone strapped
// to a bouncing machine.
const CS_PALETTES = [ // [ring and motes, background centre, middle, edge]
  ["#7ff0ff", "#127585", "#08323c", "#041a20"], ["#8dffb8", "#0f7a47", "#084a2b", "#04200f"], ["#ffe14d", "#c79a00", "#6b5000", "#2a1f00"],
  ["#ffa23a", "#d2560f", "#6a2208", "#2a0c04"], ["#ffe27a", "#e03228", "#7a1410", "#2e0605"], ["#d6a8ff", "#6b2fb3", "#2f1259", "#150726"],
  ["#ff9ad5", "#b3246f", "#5a0f38", "#260718"], ["#9ec5ff", "#2457c9", "#102a66", "#07122e"],
];
const CS_YELLOW = 2; // every run starts yellow
function csPalette(keep = false) { // then a random new colour each minute, never the one it just had
  let n = cs.pal ?? CS_YELLOW;
  if (!keep && cs.pal != null) do { n = Math.floor(Math.random() * CS_PALETTES.length); } while (n === cs.pal);
  cs.pal = n;
  const el = document.querySelector(".cs"); if (!el) return;
  const [ring, h1, h2, h3] = CS_PALETTES[n];
  el.style.setProperty("--ring", ring); el.style.setProperty("--h1", h1); el.style.setProperty("--h2", h2); el.style.setProperty("--h3", h3);
}
function csMotes() {
  let h = "";
  for (let i = 0; i < 30; i++) h += `<i style="--a:${Math.round(Math.random() * 360)}deg;--r:${Math.round(70 + Math.random() * 120)}px;--d:${(2.6 + Math.random() * 3).toFixed(1)}s;--w:${(-Math.random() * 6).toFixed(1)}s;--s:${(3 + Math.random() * 6).toFixed(0)}px"></i>`;
  return h;
}
const csLapRows = () => cs.laps.slice(-3).reverse().map((l) => `<li><span>Lap ${l.n}</span><b>${csTenths(l.lap)}</b><small>${csTenths(l.split)}</small></li>`).join("");
function csDrawRun() {
  const ex = csEx(), rep = cs.today.length + 1, goal = ex.targetSec || 0;
  cs.lastMin = -1; cs.laps = cs.laps || [];
  if (cs.gps) return csDrawRunMap(ex, rep, goal);
  csShell(`
    <div class="cs-top"><b>${esc(ex.name)}</b><button type="button" class="icon-btn close-x" data-cs="close" aria-label="Close">\u2715</button></div>
    <div class="cs-live">
      <div class="cs-orb" style="--p:0">
        <span class="cs-ticks" aria-hidden="true"></span>
        <span class="cs-hand" aria-hidden="true"><i></i></span>
        <span class="cs-motes" aria-hidden="true">${csMotes()}</span>
        <span class="cs-orb-k">Rep ${rep}</span>
        <div class="cs-time">0:00.0</div>
        <span class="cs-orb-g" data-min>Minute 1</span>
      </div>
      <div class="cs-chips">${goal ? `<span class="cs-chip" data-goal>Goal ${csClock(goal)}</span>` : ""}${cs.dist && csTracksDist() && !cs.gps ? `<span class="cs-chip">${fmtWeightNum(cs.dist)} ${cs.unit}</span>` : ""}</div>
      <ul class="cs-laps" aria-label="Laps">${csLapRows()}</ul>
      ${cs.gps ? `<div class="cs-gpsread"><b data-gd>0 ${cs.unit}</b>
          <div class="cs-gpspace"><span><small>Average</small><b data-gp>\u2013</b></span><span><small>Current</small><b data-gc>\u2013</b></span></div>
          <small data-gn>Finding GPS\u2026</small></div><div class="cs-livemap" data-lm>${csLiveMapHtml()}</div>` : ""}
    </div>
    <div class="cs-startbar cs-runbtns">${cs.pendingSec ? "" : `<button type="button" class="cs-lap" data-cs="lap"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4M5 5h12l-2 4 2 4H5"/></svg><b>Lap</b></button>`}<button type="button" class="cs-stop" data-cs="stop"><span class="cs-sq" aria-hidden="true"></span><b>${cs.pendingSec ? "Retry" : "Stop"}</b></button></div>`, "cs-liveview work");
  csPalette(true); // the colour it already has (yellow at the start of a run); only a new minute changes it
}

// Tracked by GPS: the route is the screen. Time, distance and pace sit in a glass panel under it.
function csDrawRunMap(ex, rep, goal) {
  const btns = `${cs.pendingSec ? "" : `<button type="button" class="cs-lap" data-cs="lap"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4M5 5h12l-2 4 2 4H5"/></svg><b>Lap</b></button>`}<button type="button" class="cs-stop" data-cs="stop"><span class="cs-sq" aria-hidden="true"></span><b>${cs.pendingSec ? "Retry" : "Stop"}</b></button>`;
  csShell(`
    <div class="cs-top"><b>${esc(ex.name)} <em class="cs-rep">Rep ${rep}</em></b><button type="button" class="icon-btn close-x" data-cs="close" aria-label="Close">\u2715</button></div>
    <div class="cs-livemap cs-bigmap" data-lm></div>
    <div class="cs-mapstats">
      <div class="cs-ms-main"><div><small>Time</small><div class="cs-time">0:00.0</div></div>
        <div><small>Distance</small><b data-gd>0 ${cs.unit}</b></div></div>
      <div class="cs-ms-row"><span><small>Avg pace</small><b data-gp>\u2013</b></span><span><small>Current</small><b data-gc>\u2013</b></span>
        ${goal ? `<span><small>Goal</small><b class="cs-chip" data-goal>${csClock(goal)}</b></span>` : ""}</div>
      <small class="cs-ms-gps" data-gn>Finding GPS\u2026</small>
      <ul class="cs-laps" aria-label="Laps">${csLapRows()}</ul>
    </div>
    <div class="cs-startbar cs-runbtns">${btns}</div>`, "cs-liveview cs-maprun");
  const lm = document.querySelector("[data-lm]"); if (lm) lm.innerHTML = csLiveMapHtml();
}

// The stopwatch's moving parts, every tick: the hand, and once a minute a new colour and a buzz.
function csRunFx(sec) {
  const el = document.querySelector(".cs"); if (!el) return;
  const min = Math.floor(sec / 60), goal = csEx().targetSec || 0;
  el.querySelector(".cs-orb")?.style.setProperty("--p", ((sec % 60) / 60).toFixed(4));
  if (min !== cs.lastMin) {
    const first = cs.lastMin < 0; cs.lastMin = min;
    const g = el.querySelector("[data-min]"); if (g) g.textContent = `Minute ${min + 1}`;
    if (!first) {
      csPalette();
      const o = el.querySelector(".cs-orb"); if (o) { o.classList.remove("cs-minute"); void o.offsetWidth; o.classList.add("cs-minute"); }
      try { navigator.vibrate?.(30); } catch { /* ignore */ }
    }
  }
  if (goal && sec >= goal && !cs.goalHit) {
    cs.goalHit = true;
    const c = el.querySelector("[data-goal]"); if (c) { c.textContent = "Goal hit \u2713"; c.classList.add("hit"); }
    try { navigator.vibrate?.([60, 40, 120]); } catch { /* ignore */ }
  }
}
function csLap() {
  if (!cs || cs.step !== "run" || cs.pendingSec != null) return;
  const split = csMovingMs() / 1000, prev = cs.laps.at(-1)?.split || 0;
  cs.laps.push({ n: cs.laps.length + 1, split, lap: split - prev });
  const ul = document.querySelector(".cs-laps"); if (ul) { ul.innerHTML = csLapRows(); ul.firstElementChild?.classList.add("new"); }
  const o = document.querySelector(".cs-orb"); if (o) { o.classList.remove("cs-lapped"); void o.offsetWidth; o.classList.add("cs-lapped"); }
  csBeep(660, 70); try { navigator.vibrate?.(25); } catch { /* ignore */ }
}

// Editing a rep from today: time, distance, or remove it.
function csEditRep(i) {
  const set = cs?.today[i];
  if (!set) return;
  const sec = Math.round(set.durationSec), unit0 = set.distanceUnit || cs.unit;
  let unit = unit0;
  const el = document.createElement("div");
  el.className = "cs-ask cs-edit"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", `Edit rep ${i + 1}`);
  const f = (k, v, lab) => `<label class="cs-edf"><input name="${k}" type="number" inputmode="numeric" min="0" step="1" placeholder="0" value="${v}" aria-label="${lab}"><small>${lab}</small></label>`;
  el.innerHTML = `<form><h3>Edit rep ${i + 1}</h3>
    <p class="cs-edl">Time</p>
    <div class="cs-edtime">${f("h", Math.floor(sec / 3600) || "", "hr")}<b>:</b>${f("m", Math.floor(sec / 60) % 60 || "", "min")}<b>:</b>${f("s", sec % 60, "sec")}</div>
    ${csTracksDist() ? `<p class="cs-edl">Distance <em>optional</em></p>
    <label class="cs-askfield"><input name="d" type="number" inputmode="decimal" min="0" step="any" placeholder="0.00" value="${set.distance ?? ""}" aria-label="Distance"></label>
    <div class="cs-units cs-askunits" role="group" aria-label="Distance unit">${csUnitNames.map((u) => `<button type="button" data-u="${u}" class="${u === unit ? "on" : ""}">${u}</button>`).join("")}</div>` : ""}
    <p class="error cs-err" role="alert"></p>
    <button type="submit" class="cs-ask-go">Save changes</button>
    <button type="button" class="cs-ask-alt cs-ask-del" data-a="del">Delete this rep</button>
    <button type="button" class="cs-ask-alt" data-a="back">Cancel</button></form>`;
  document.body.append(el);
  const form = el.querySelector("form"), err = el.querySelector(".cs-err");
  const done = () => { el.remove(); csDraw(); };
  let armed = false;
  el.addEventListener("click", async (e) => {
    const ub = e.target.closest("[data-u]");
    if (ub) {
      const inp = form.d, v = +inp.value, to = ub.dataset.u;
      if (v > 0 && to !== unit) inp.value = +(v * METERS[unit] / METERS[to]).toFixed(to === "m" ? 0 : 2);
      unit = to; el.querySelectorAll("[data-u]").forEach((x) => x.classList.toggle("on", x.dataset.u === to));
      return;
    }
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "back") return el.remove();
    if (a === "del") {
      const btn = e.target.closest("[data-a]");
      if (!armed) { armed = true; btn.textContent = "Tap again to delete"; btn.classList.add("armed"); return; }
      btn.disabled = true;
      try {
        await api(`sets/${set.id}`, { method: "DELETE" });
        cs.today.splice(i, 1); cs.reps = Math.max(0, cs.reps - 1);
        toast("Rep deleted"); done();
      } catch (ex) { btn.disabled = false; err.textContent = ex.message; }
      return;
    }
    if (e.target === el) el.remove();
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const n = (k) => Math.max(0, Math.floor(+form[k].value || 0));
    const t = n("h") * 3600 + n("m") * 60 + n("s");
    if (t < 1) { err.textContent = "Enter a time."; return; }
    let d = "";
    if (form.d && form.d.value.trim() !== "") { d = +form.d.value; if (!(d > 0)) { err.textContent = "Enter a valid distance."; return; } }
    const btn = form.querySelector(".cs-ask-go"); btn.disabled = true;
    try {
      const { set: s2 } = await api(`sets/${set.id}`, { method: "PUT", body: { durationSec: t, distance: d, distanceUnit: unit } });
      cs.today[i] = { ...set, ...s2, restSec: set.restSec };
      toast("Rep updated"); done();
    } catch (ex) { btn.disabled = false; err.textContent = ex.message; }
  });
  form.querySelector("input").focus();
}
document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches?.('li[data-cs="editrep"]')) { e.preventDefault(); e.target.click(); } });

// "How far did you go?" after a short GPS read. Resolves to a number, "" (no distance) or undefined (go back).
function csAskDist() {
  return new Promise((done) => {
    const g = cs.gps ? (cs.gpsM >= 30 ? csGpsDist() : "") : cs.dist || "";
    const el = document.createElement("div");
    el.className = "cs-ask"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "How far did you go?");
    el.innerHTML = `<form><h3>How far did you go?</h3>
      <p>${cs.gps ? (g ? `GPS only measured ${fmtWeightNum(g)} ${cs.unit}. On a treadmill or indoors it can be off.` : "GPS couldn\u2019t measure this one.") : g ? `You planned ${fmtWeightNum(g)} ${cs.unit}.` : ""}</p>
      <label class="cs-askfield"><input name="d" type="number" inputmode="decimal" min="0" step="any" placeholder="0.00" value="${g}" aria-label="Distance in ${cs.unit}"></label>
      <div class="cs-units cs-askunits" role="group" aria-label="Distance unit">${csUnitNames.map((u) => `<button type="button" data-u="${u}" class="${u === cs.unit ? "on" : ""}">${u}</button>`).join("")}</div>
      <button type="submit" class="cs-ask-go">Save</button>
      <button type="button" class="cs-ask-alt" data-a="none">Save without distance</button>
      <button type="button" class="cs-ask-alt" data-a="back">Back</button></form>`;
    document.body.append(el);
    const end = (v) => { el.remove(); done(v); };
    el.addEventListener("click", (e) => {
      const ub = e.target.closest("[data-u]");
      if (ub && ub.dataset.u !== cs.unit) { // switch unit, converting what's typed
        const inp = el.querySelector("input"), v = +inp.value, from = cs.unit, to = ub.dataset.u;
        cs.unit = to;
        if (v > 0) inp.value = +(v * METERS[from] / METERS[to]).toFixed(to === "m" ? 0 : 2);
        el.querySelectorAll("[data-u]").forEach((x) => x.classList.toggle("on", x.dataset.u === to));
        inp.setAttribute("aria-label", `Distance in ${to}`); inp.focus();
        return;
      }
      const a = e.target.closest("[data-a]")?.dataset.a; if (a) end(a === "none" ? "" : undefined); });
    el.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); const v = +e.target.d.value; end(v > 0 ? v : ""); });
    el.querySelector("input").focus();
  });
}

async function csStop(btn) {
  if (cs.pendingSec == null) {
    clearInterval(cs.tick);
    const now = Date.now();
    if (cs.paused) { cs.pausedMs += now - cs.pauseAt; cs.paused = false; }
    cs.pendingSec = Math.max(1, Math.round(csMovingMs(now) / 1000)); // the run's moving time
    cs.trail = { startedAt: cs.t0, endedAt: now, elapsedSec: Math.max(cs.pendingSec, Math.round((now - cs.t0) / 1000)), movingSec: cs.pendingSec };
    cs.stoppedAt = now;
    if (cs.laps.length) { // the stretch since the last lap is the final one
      const total = csMovingMs(now) / 1000, last = cs.laps.at(-1).split;
      if (total - last >= 1) cs.laps.push({ n: cs.laps.length + 1, split: total, lap: total - last });
    }
    csGpsStop(); // the points stay in memory until the rep is saved (or discarded)
    try { cs.wake?.release(); } catch { /* ignore */ }
    csBeep(784, 260); try { navigator.vibrate?.([60, 40, 160]); } catch { /* ignore */ }
    const t = document.querySelector(".cs-time"); if (t) t.textContent = csTenths(cs.pendingSec);
  }
  btn.disabled = true;
  try {
    const today = localKey(new Date());
    let gpsUsed = !!cs.gps && cs.gpsM >= 30 && csGpsDist() > 0, typed = null;
    // Ask how far they really went: the planned distance may not be what they ran, and a short GPS read is often indoors.
    if (csTracksDist() && !gpsUsed || cs.gps && cs.gpsM < 700) {
      typed = await csAskDist();
      if (typed === undefined) { btn.disabled = false; return; }
      gpsUsed = false;
    }
    const body = { day: today, loggedAt: nowStamp(today), durationSec: cs.pendingSec, distance: gpsUsed ? csGpsDist() : typed !== null ? typed : cs.gps ? "" : csTracksDist() && cs.dist ? cs.dist : "", distanceUnit: cs.unit, restSec: cs.restSec };
    if (gpsUsed) { body.route = cs.pts; body.trail = cs.trail; }
    if (cs.laps.length) { body.laps = cs.laps.map((l) => ({ sec: l.lap, distance: "" })); body.lapUnit = cs.unit; } // their distances can be added on the next screen
    const { set } = await api(`exercises/${cs.exId}/sets`, { body });
    const noFix = cs.gps && !gpsUsed && typed === null;
    if (set.hasRoute) { refreshTrailDays(); setTimeout(() => tcReveal(set.id), 900); } // the new Trail Card
    csGpsWipe();
    cs.today.push(set); cs.reps += 1; cs.lastStop = cs.stoppedAt; cs.pendingSec = null; cs.step = "rest";
    csDrawRest();
    if (noFix) toast("GPS couldn't measure that one, so only the time was saved.");
    clearInterval(cs.tick); cs.tick = setInterval(csTick, 250);
  } catch (ex) {
    btn.disabled = false;
    toast(ex.message || "Couldn't save that rep.", { error: true });
    btn.querySelector("b").textContent = "Retry";
  }
}

function csDrawRest() {
  const ex = csEx(), n = cs.today.length, set = cs.today.at(-1);
  const track = csTracksDist();
  csShell(`
    <div class="cs-top"><button type="button" class="cs-back" data-cs="hback" aria-label="Back to ${esc(ex.name)}">\u2039 ${esc(ex.name)}</button><button type="button" class="icon-btn close-x" data-cs="close" aria-label="Finish">\u2715</button></div>
    <div class="cs-result">
      <span class="cs-saved">\u2713 Rep ${n} saved</span>
      <p class="cs-big">${fmtCardioTime(set.durationSec)}</p>
      ${set.restSec != null ? `<p class="cs-rested">You rested <b>${csClock(set.restSec)}</b> before this rep</p>` : ""}
      ${track ? `<label class="cs-dist inline"><span>Distance <button type="button" class="unit-btn" data-cs="unit">${set.distanceUnit || cs.unit}</button></span>
        <input name="dist" type="number" inputmode="decimal" min="0" step="any" placeholder="Add distance" aria-label="Distance of this rep" value="${set.distance ?? ""}"></label>` : ""}
      ${set.distance ? `<p class="cs-pace">${cardioPace(set)}</p>` : ""}
      ${csInclineOk(set) ? `<label class="cs-incline"><span>Elevation <em>incline % \u00b7 optional</em></span>
        <input name="incline" type="number" inputmode="decimal" min="0" max="40" step="0.5" placeholder="0" aria-label="Incline percent" value="${set.incline ?? ""}"></label>` : ""}
      ${set.laps?.length ? `<details class="cs-splits"><summary>${set.laps.length} laps <em>add distances</em></summary>
        <ul class="cs-lapdist">${set.laps.map((l, i) => `<li><span>Lap ${i + 1}</span><b>${csTenths(l.sec)}</b>
          <label class="cs-inwrap"><input type="number" inputmode="decimal" min="0" step="any" placeholder="0.0" aria-label="Distance of lap ${i + 1}" data-i="${i}" value="${l.distance ?? ""}"><em>${set.lapUnit || cs.unit}</em></label></li>`).join("")}</ul></details>` : ""}
    </div>
    <div class="cs-startbar">
      <div class="cs-resting"><span>Resting</span><b>${csClock((Date.now() - cs.lastStop) / 1000)}</b></div>
      <button type="button" class="cs-start" data-cs="start"><span class="cs-play" aria-hidden="true">\u25b6</span><b>Start</b></button>
      <p class="cs-startnote">Rep ${n + 1} \u00b7 the rest is saved when you press it</p>
      <button type="button" class="cs-finish" data-cs="finish">I'm done for now</button>
    </div>`, "cs-restview");
}

// A treadmill-style run (not one a GPS route came with) can say how steep it was.
const csInclineOk = (set) => !set.hasRoute && /treadmill|jog|run|walk|hike|incline/i.test(csEx().name);

// Changes one finished rep. Time and distance are sent as they are; `extra` is what's changing.
async function csPutSet(extra) {
  const set = cs?.today.at(-1);
  if (!set) return null;
  try {
    const { set: s2 } = await api(`sets/${set.id}`, { method: "PUT", body: { durationSec: set.durationSec, distance: set.distance ?? "", distanceUnit: set.distanceUnit || cs.unit, ...extra } });
    cs.today[cs.today.length - 1] = s2;
    return s2;
  } catch (ex) { toast(ex.message, { error: true }); return null; }
}
async function csPutLaps() {
  const set = cs?.today.at(-1);
  if (!set?.laps) return;
  const unit = set.lapUnit || cs.unit;
  const inputs = [...document.querySelectorAll(".cs-lapdist input")];
  const laps = set.laps.map((l, i) => ({ sec: l.sec, distance: inputs[i]?.value.trim() ?? "" }));
  const sum = laps.reduce((t, l) => t + (Number(l.distance) > 0 ? Number(l.distance) : 0), 0);
  // No total yet: the laps add up to one.
  const total = !set.distance && sum > 0 ? { distance: +sum.toFixed(3), distanceUnit: unit } : {};
  const s2 = await csPutSet({ laps, lapUnit: unit, ...total });
  if (!s2 || !total.distance) return;
  cs.dist = s2.distance; cs.unit = s2.distanceUnit;
  const f = document.querySelector(".cs-dist input"); if (f) f.value = s2.distance;
  const u = document.querySelector(".cs-dist .unit-btn"); if (u) u.textContent = s2.distanceUnit;
  const res = document.querySelector(".cs-result");
  if (res && !res.querySelector(".cs-pace")) res.querySelector(".cs-dist")?.insertAdjacentHTML("afterend", `<p class="cs-pace">${cardioPace(s2)}</p>`);
  const li = document.querySelector(".cs-reps li:last-child span:nth-child(3)"); if (li) li.textContent = `${fmtWeightNum(s2.distance)} ${s2.distanceUnit}`;
}
async function csPutIncline() {
  const f = document.querySelector(".cs-incline input"); if (!f) return;
  const s2 = await csPutSet({ incline: f.value.trim() });
  if (!s2) return;
  const r = document.querySelector(".cs-reps li:last-child .r");
  if (r) r.textContent = [s2.restSec != null ? `rested ${csClock(s2.restSec)}` : cs.today.length > 1 ? "" : "first rep", s2.incline != null ? `${s2.incline}% incline` : "", s2.laps?.length ? `${s2.laps.length} laps` : ""].filter(Boolean).join(" \u00b7 ");
}

async function csPutDist() {
  const set = cs?.today.at(-1), f = document.querySelector(".cs-dist input");
  if (!set || !f) return;
  const v = f.value.trim() === "" ? "" : Number(f.value);
  cs.dist = v === "" ? null : v;
  try {
    const { set: s2 } = await api(`sets/${set.id}`, { method: "PUT", body: { durationSec: set.durationSec, distance: v, distanceUnit: cs.unit } });
    cs.today[cs.today.length - 1] = s2;
    const pace = document.querySelector(".cs-result .cs-pace");
    if (s2.distance) { if (pace) pace.textContent = cardioPace(s2); else document.querySelector(".cs-result")?.insertAdjacentHTML("beforeend", `<p class="cs-pace">${cardioPace(s2)}</p>`); } else pace?.remove();
    const li = document.querySelector(".cs-reps li:last-child span:nth-child(3)"); if (li) li.textContent = s2.distance ? `${fmtWeightNum(s2.distance)} ${s2.distanceUnit}` : "\u2013";
  } catch (ex) { toast(ex.message, { error: true }); }
}

async function csFinish() {
  const reps = cs?.reps || 0;
  csClose();
  if (!reps) return;
  await loadLibrary();
  toast(`${reps} rep${reps === 1 ? "" : "s"} saved`);
  if (current?.view === "cardio") renderCardio();
  else if (!current?.view) refreshHomeGame?.();
}


/* ---------- history: every session of one activity, looked at over time ---------- */
const CS_RANGES = [["7", "7 days"], ["30", "30 days"], ["all", "All time"]];
const csAvgText = (sec) => (sec < 60 ? `${(Math.round(sec * 10) / 10).toFixed(1)}s` : fmtCardioTime(Math.round(sec)));
const csDayLong = (day) => keyToDate(day).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

function csGroup(sets) { // [{day, sets, n, avg, best, rest}] oldest first
  const by = new Map();
  for (const s of [...sets].reverse()) (by.get(s.day) || by.set(s.day, []).get(s.day)).push(s);
  return [...by].map(([day, xs]) => {
    const t = xs.map((s) => s.durationSec), rests = xs.filter((s) => s.restSec != null).map((s) => s.restSec);
    return { day, sets: xs, n: xs.length, avg: t.reduce((a, b) => a + b, 0) / xs.length, best: Math.min(...t), rest: rests.length ? rests.reduce((a, b) => a + b, 0) / rests.length : null };
  });
}

function csDrawHistory() {
  const ex = csEx(), all = cs.hist || [];
  const today = localKey(new Date());
  const range = cs.hrange || "30";
  const spanDays = range === "all" ? Math.min(90, Math.max(7, Math.round((keyToDate(today) - keyToDate(all.at(-1)?.day || today)) / 864e5) + 1)) : Number(range);
  const from = addDay(today, -(spanDays - 1));
  const inRange = all.filter((s) => s.day >= from);
  const days = csGroup(inRange);
  const reps = inRange.length, totalSec = inRange.reduce((t, s) => t + s.durationSec, 0);
  const withD = inRange.filter((s) => s.distance);
  const fast = withD.length ? withD.reduce((m, s) => (s.durationSec / (s.distance * METERS[s.distanceUnit]) < m.durationSec / (m.distance * METERS[m.distanceUnit]) ? s : m)) : null;
  const longest = inRange.length ? inRange.reduce((m, s) => (s.durationSec > m.durationSec ? s : m)) : null;
  const restN = inRange.filter((s) => s.restSec != null);
  const stat = (k, v, sub = "") => `<div><small>${k}</small><b>${v}</b>${sub ? `<em>${sub}</em>` : ""}</div>`;
  csShell(`
    <div class="cs-top"><b>${esc(ex.name)}</b><button type="button" class="icon-btn close-x" data-cs="close" aria-label="Close">\u2715</button></div>
    ${csTabsHtml("past")}
    <div class="cs-units cs-ranges" role="group" aria-label="Time range">${CS_RANGES.map(([r, l]) => `<button type="button" data-cs="hrange" data-r="${r}" class="${r === range ? "on" : ""}">${l}</button>`).join("")}</div>
    ${!reps ? `<p class="cs-first">No sessions in this range yet.</p>` : `
    <div class="cs-stats cs-stats4">
      ${stat("Reps", reps, `${days.length} day${days.length === 1 ? "" : "s"}`)}
      ${stat("Time", fmtCardioTime(totalSec))}
      ${fast ? stat("Best pace", cardioPace(fast), keyToDate(fast.day).toLocaleDateString("en-US", { month: "short", day: "numeric" })) : stat("Longest", fmtCardioTime(longest.durationSec))}
      ${restN.length ? stat("Avg rest", csClock(restN.reduce((t, s) => t + s.restSec, 0) / restN.length)) : stat("Per day", csAvgText(totalSec / days.length))}
    </div>
    <p class="cs-label">Average time per day <em class="cs-hint2">lower is faster</em></p>
    ${csChartHtml(days, from, spanDays)}
    <p class="cs-label">Day by day</p>
    <div class="cs-days">${[...days].reverse().map((d) => `
      <details class="cs-day"><summary><span class="cs-dd">${esc(csDayLong(d.day))}${d.sets.some((x) => x.hasRoute) ? ` <i class="cs-mapi" title="Trail Card earned" aria-label="Trail Card earned">${MAP_GLYPH}</i>` : ""}</span><span>${d.n} rep${d.n === 1 ? "" : "s"}</span><b>avg ${csAvgText(d.avg)}</b><span class="cs-chev" aria-hidden="true">\u2304</span></summary>
        <ul class="cs-recent cs-reps">${d.sets.map((s, i) => `<li><span>#${i + 1}</span><b>${fmtCardioTime(s.durationSec)}</b><span>${s.distance ? `${fmtWeightNum(s.distance)} ${s.distanceUnit}` : "\u2013"}</span><span class="r">${s.hasRoute ? `<button type="button" class="cs-routebtn" data-cs="route" data-id="${s.id}" aria-label="See Trail Card">\u25ce Card</button>` : s.restSec != null ? `rested ${csClock(s.restSec)}` : ""}</span></li>`).join("")}</ul>
        <p class="cs-daynote">Best ${fmtCardioTime(d.best)}${d.rest != null ? ` \u00b7 avg rest ${csClock(d.rest)}` : ""}</p>
      </details>`).join("")}</div>`}`, "cs-historyview");
}

// Bars from a zero baseline, one per calendar day (empty days stay empty), a few quiet gridlines, the fastest day named.
function csChartHtml(days, from, span) {
  const W = 340, H = 168, L = 36, R = 6, T = 22, B = 24;
  const byDay = new Map(days.map((d) => [d.day, d]));
  const keys = Array.from({ length: span }, (_, i) => addDay(from, i));
  const max = Math.max(...days.map((d) => d.avg));
  const step = max <= 12 ? 2 : max <= 30 ? 5 : max <= 90 ? 15 : max <= 600 ? 60 : 300;
  const top = Math.ceil((max * 1.05) / step) * step || step;
  const iw = W - L - R, ih = H - T - B, slot = iw / keys.length, bw = Math.max(3, Math.min(30, slot * 0.62));
  const y = (v) => T + ih - (v / top) * ih;
  const grid = [0, top / 2, top].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="cs-grid${v === 0 ? " base" : ""}"/><text x="${L - 6}" y="${y(v) + 3.5}" text-anchor="end" class="cs-ax">${v < 60 ? `${Math.round(v * 10) / 10}s` : fmtCardioTime(Math.round(v))}</text>`).join("");
  const fastest = days.length > 1 ? days.reduce((m, d) => (d.avg < m.avg ? d : m)) : null;
  const bars = keys.map((k, i) => {
    const d = byDay.get(k), cx = L + slot * i + slot / 2;
    if (!d) return `<line x1="${cx}" x2="${cx}" y1="${y(0)}" y2="${y(0) - 3}" class="cs-miss"/>`;
    const h = Math.max(2, (d.avg / top) * ih), x = cx - bw / 2, r = Math.min(4, bw / 2, h);
    const path = `M${x},${y(0)} V${y(0) - h + r} Q${x},${y(0) - h} ${x + r},${y(0) - h} H${x + bw - r} Q${x + bw},${y(0) - h} ${x + bw},${y(0) - h + r} V${y(0)} Z`;
    const label = `${csDayLong(k)}: ${d.n} rep${d.n === 1 ? "" : "s"}, average ${csAvgText(d.avg)}, best ${fmtCardioTime(d.best)}`;
    return `<path d="${path}" class="cs-bar${fastest && d === fastest ? " best" : ""}" data-cx="${(cx / W) * 100}" data-tip="${esc(label)}" tabindex="0" role="img" aria-label="${esc(label)}"/>`;
  }).join("");
  const tickEvery = span <= 7 ? 1 : span <= 31 ? 5 : 15;
  const xl = keys.map((k, i) => (i % tickEvery === 0 || i === keys.length - 1) && (tickEvery === 1 || keys.length - 1 - i >= tickEvery / 2 || i === keys.length - 1)
    ? `<text x="${L + slot * i + slot / 2}" y="${H - 6}" text-anchor="middle" class="cs-ax">${span <= 7 ? keyToDate(k).toLocaleDateString("en-US", { weekday: "short" }) : keyToDate(k).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</text>` : "").join("");
  const fl = fastest ? (() => { const i = keys.indexOf(fastest.day), cx = L + slot * i + slot / 2; return `<text x="${Math.min(W - 24, Math.max(L + 18, cx))}" y="${y(fastest.avg) - 6}" text-anchor="middle" class="cs-best">Best ${csAvgText(fastest.avg)}</text>`; })() : "";
  return `<div class="cs-chart"><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Average time per day, ${days.length} days with reps">${grid}${bars}${fl}${xl}</svg><div class="cs-tip" hidden></div></div>`;
}

function csShowTip(bar) {
  const wrap = bar.closest(".cs-chart"), tip = wrap?.querySelector(".cs-tip");
  if (!tip) return;
  tip.textContent = bar.dataset.tip; tip.hidden = false;
  // Centered over the bar, but never past either edge of the chart (it wraps rather than running off the screen).
  const full = wrap.clientWidth, half = tip.offsetWidth / 2;
  tip.style.left = `${Math.min(full - half, Math.max(half, (Number(bar.dataset.cx) / 100) * full))}px`;
  wrap.querySelectorAll(".cs-bar.hot").forEach((x) => x.classList.remove("hot")); bar.classList.add("hot");
}
document.addEventListener("pointerover", (e) => { const b = e.target.closest?.(".cs-bar"); if (b) csShowTip(b); });
document.addEventListener("focusin", (e) => { const b = e.target.closest?.(".cs-bar"); if (b) csShowTip(b); });
document.addEventListener("click", (e) => { const b = e.target.closest?.(".cs-bar"); if (b) csShowTip(b); else if (!e.target.closest?.(".cs-chart")) document.querySelectorAll(".cs-tip").forEach((t) => { t.hidden = true; }); });

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-cs]");
  if (!b) { if (cs?.step === "count" && e.target.closest(".cs-countview")) csSkip(); return; }
  const k = b.dataset.cs;
  if (k === "open") return openCardioSession();
  if (k === "go") return openCardioSession(Number(b.dataset.id));
  if (k === "idea") return csAddIdea([...cd.found, ...(cardioIdeas || [])].find((c) => c.slug === b.dataset.slug), b);
  if (k === "custom") return csCustom(b.dataset.name || "");
  if (k === "place") return cardioSetTab(b.dataset.place);
  if (k === "page") { cd.page += Number(b.dataset.d); return cardioRender(); }
  if (k === "close") {
    if (!cs) return csClose(); // the custom-activity form has no session yet
    if (cs.step === "rest" || (cs.step === "setup" && cs.reps)) return csFinish();
    if ((cs.step === "run" || cs.step === "count") && !confirm("Throw away this rep? It hasn't been saved.")) return;
    return csClose();
  }
  if (k === "route") return tcOpen(Number(b.dataset.id));
  if (k === "trails") return b.dataset.day ? tcDay(b.dataset.day) : openAtlas();
  if (!cs) return;
  if (k === "gps") { cs.gps = !cs.gps; csGpsSavePref(cs.exId, cs.gps); return csDrawSetup(); }
  if (k === "pause") { // the clock and the recording both stop until you resume
    if (cs.step !== "run") return;
    if (!cs.paused) { cs.paused = true; cs.pauseAt = Date.now(); } else { cs.pausedMs += Date.now() - cs.pauseAt; cs.paused = false; }
    b.querySelector("b").textContent = cs.paused ? "Resume" : "Pause"; b.setAttribute("aria-pressed", String(cs.paused));
    document.querySelector(".cs")?.classList.toggle("paused", cs.paused); csBeep(cs.paused ? 520 : 760, 120);
    return;
  }
  if (k === "start") return csPressStart();
  if (k === "cleardist") { const f = b.closest(".cs-dist, .cs-distrow")?.querySelector("input"); if (f) { f.value = ""; f.focus(); } cs.dist = null; csSetNoDist(cs.exId, true); return; }
  if (k === "unitset") { cs.unit = b.dataset.u; b.parentElement.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); return; }
  if (k === "tfmt") { csKeepManual(); cs.tfmt = b.dataset.f; csSaveFmt(cs.tfmt); return csDrawSetup(); }
  if (k === "adddist") { cs.distOpen = true; return csDrawSetup(); }
  if (k === "addrest") { csKeepManual(); cs.restOpen = true; return csDrawSetup(); }
  if (k === "history") { cs.step = "history"; return csDrawHistory(); }
  if (k === "editrep") return csEditRep(+b.dataset.i);
  if (k === "hback") { cs.step = "setup"; return csDrawSetup(); }
  if (k === "tab") {
    const t = b.dataset.t;
    if (t === "past") { cs.step = "history"; return csDrawHistory(); }
    cs.step = "setup"; cs.manual = t === "hand"; return csDrawSetup();
  }
  if (k === "hrange") { cs.hrange = b.dataset.r; return csDrawHistory(); }
  if (k === "how") { cs.manual = b.dataset.how === "manual"; return csDrawSetup(); }
  if (k === "cancel") { clearInterval(cs.count); csGpsWipe(); cs.step = cs.today.length ? "rest" : "setup"; return csDraw(); }
  if (k === "lap") return csLap();
  if (k === "stop") return csStop(b);
  if (k === "finish") return csFinish();
  if (k === "unit") {
    cs.unit = csUnitNames[(csUnitNames.indexOf(cs.unit) + 1) % 3]; b.textContent = cs.unit;
    if (cs.step === "rest") csPutDist();
  }
});
document.addEventListener("input", (e) => {
  if (!cs || e.target.name !== "dist" || !e.target.closest(".cs-dist, .cs-distrow")) return;
  const v = e.target.value.trim();
  cs.dist = v === "" ? null : Number(v);
  csSetNoDist(cs.exId, v === ""); // emptied by hand stays empty, typing a number brings it back
});
document.addEventListener("change", (e) => {
  if (cs?.step !== "rest") return;
  if (e.target.closest(".cs-dist")) csPutDist();
  else if (e.target.closest(".cs-lapdist")) csPutLaps();
  else if (e.target.closest(".cs-incline")) csPutIncline();
});
document.addEventListener("keydown", (e) => {
  if (cs?.step === "count" && ["AudioVolumeUp", "VolumeUp", " ", "Enter"].includes(e.key)) { e.preventDefault(); csSkip(); return; } if (e.key === "Escape" && document.querySelector(".cs") && (!cs || cs.step === "setup" || cs.step === "history")) csClose(); });

/* ---------- Indoor / Outdoor ----------
   Where an activity happens decides what the app offers: outdoors has GPS and Trail Cards, indoors has neither.
   Guessed from the name, and the person's own choice (picking the tab when they add one) always wins. */
const CD_IN_RE = /treadmill|elliptical|stair|spin|rower|rowing|row\b|stationary|indoor|climber|assault|ski ?erg|machine|stepper|zumba|box|danc|yoga|pilates|rope|jump|aerobic|hiit|class|kick|swim/i;
const CD_OUT_RE = /run|jog|sprint|walk|hike|trek|skat|kayak|canoe|paddl|bik|cycl|ride|trail|ski\b|surf/i;
const cdPlaceKey = (id) => `tr-cardio-place:${id}`;
function cardioPlace(x) {
  if (!x) return "in";
  try { const v = x.id != null ? localStorage.getItem(cdPlaceKey(x.id)) : null; if (v === "in" || v === "out") return v; } catch { /* guess */ }
  return CD_IN_RE.test(x.name) ? "in" : CD_OUT_RE.test(x.name) ? "out" : "in";
}
function cardioSetPlace(id, p) { try { localStorage.setItem(cdPlaceKey(id), p); } catch { /* guess */ } }
const cdPlaceNow = () => { try { const v = localStorage.getItem("tr-cardio-tab"); if (v === "in" || v === "out") return v; } catch { /* default */ } return null; };

/* ---------- the Cardio page: today's goal and the activities to start ---------- */

// A daily goal from the weekly one the coach set (a seventh, to the nearest 5 minutes); 20 when none is set.
function cardioDailyGoal() {
  const week = coachProfile?.cardioGoalMin || 0;
  return week > 0 ? { min: Math.max(5, Math.round(week / 7 / 5) * 5), week, set: true } : { min: 20, week: 0, set: false };
}

function cardioGoalHtml() {
  const g = cardioDailyGoal();
  const today = cardioToday?.day === localKey(new Date()) ? cardioToday.minutes : null;
  const wk = cardioMinutes?.week === mondayKey() ? cardioMinutes.minutes : null;
  const done = today != null && today >= g.min;
  const p = today == null ? 0 : Math.min(1, today / g.min);
  return `<section class="cd-goal${done ? " met" : ""}" aria-label="Today's cardio goal">
    <div class="cd-ring" style="--p:${p}"><span><b>${today == null ? "\u2013" : today}</b><small>of ${g.min} min</small></span></div>
    <div class="cd-goal-txt">
      <span class="cd-k">Today's cardio goal</span>
      <b>${done ? "Goal reached!" : today == null ? `${g.min} minutes` : `${g.min - today} min to go`}</b>
      <small>${g.set ? `${g.week} min a week` : "A starter goal. Spark can set yours."}${g.week && wk != null ? ` \u00b7 ${wk} so far this week` : ""}</small>
    </div>
    <img src="${SQUAD_FACE.spark}" width="44" height="44" alt="">
  </section>`;
}

/* The activity grid: 3 x 3, so at most 9 boxes. Eight activities a page, with "Create" always the last box. Tiles are kept
   between renders: the ones that stay glide to their new spot, the ones that go fade out, the ones that arrive fade in. */
const CD_PER = 8;
const cd = { page: 0, q: "", els: new Map(), found: [], place: "out" };

function cardioItems() {
  const ql = cd.q.toLowerCase();
  const list = exercises.filter((x) => x.kind === "cardio");
  const owned = new Set(list.map((x) => x.name.toLowerCase()));
  const here = (x) => ql || cardioPlace(x) === cd.place; // searching looks everywhere
  const mine = list.filter((x) => here(x) && (!ql || x.name.toLowerCase().includes(ql)))
    .sort((a, b) => (b.lastDay || "").localeCompare(a.lastDay || "") || a.name.localeCompare(b.name))
    .map((x) => ({ key: `m${x.id}`, ex: x }));
  const seen = new Set();
  const ideas = [...(cardioIdeas || []), ...cd.found]
    .filter((c) => !/prowler|sled/i.test(c.name) && here(c) && (!ql || c.name.toLowerCase().includes(ql)) && !owned.has(c.name.toLowerCase()) && !seen.has(c.slug) && seen.add(c.slug))
    .map((c) => ({ key: `i${c.slug}`, idea: c }));
  return [...mine, ...ideas];
}

function cardioMake(it) {
  const el = document.createElement("button");
  el.type = "button";
  if (it.ex) {
    el.className = "cd-tile"; el.dataset.cs = "go"; el.dataset.id = it.ex.id;
    el.innerHTML = `${cardioArt(cardioIcon(it.ex.name, it.ex.icon), 44)}<b>${esc(it.ex.name)}</b><small>${it.ex.lastDay ? esc(lastDoneText(it.ex)) : "Start"}</small>`;
  } else {
    el.className = "cd-tile idea"; el.dataset.cs = "idea"; el.dataset.slug = it.idea.slug;
    el.innerHTML = `${cardioArt(cardioIcon(it.idea.name), 44)}<b>${esc(it.idea.name)}</b><small>Add + start</small>`;
  }
  return el;
}

function cardioMount() {
  cd.els = new Map(); cd.page = 0; cd.q = "";
  cd.place = cdPlaceNow() || (() => { const l = exercises.filter((x) => x.kind === "cardio" && x.lastDay).sort((a, b) => b.lastDay.localeCompare(a.lastDay))[0]; return l ? cardioPlace(l) : "out"; })();
  cardioTabsSync(); cardioRender(false);
  const grid = document.querySelector("#cd-grid");
  if (grid) { [...grid.children].forEach((t, i) => t.style.setProperty("--i", i)); grid.classList.add("first"); setTimeout(() => grid.classList.remove("first"), 3200); } // tiles arrive one by one the first time only
}
// Refresh the goal card's contents without replacing it (a new element would replay its entrance and flicker).
function cardioTabsSync() {
  document.querySelectorAll(".cd-place button").forEach((b) => { const on = b.dataset.place === cd.place; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
  document.querySelector(".cd-place")?.style.setProperty("--at", cd.place === "in" ? 0 : 1);
  const q = document.querySelector("#cd-q"); if (q) q.placeholder = cd.place === "in" ? "Search indoor, like rowing" : "Search outdoor, like hiking";
}
function cardioSetTab(p) {
  if (p === cd.place) return;
  cd.place = p; cd.page = 0; try { localStorage.setItem("tr-cardio-tab", p); } catch { /* not remembered */ }
  cardioTabsSync(); cardioRender();
}
function cardioGoalUpdate() {
  const old = document.querySelector(".cd-goal");
  if (!old) return;
  const t = document.createElement("template"); t.innerHTML = cardioGoalHtml();
  const next = t.content.firstElementChild;
  old.className = next.className; old.innerHTML = next.innerHTML;
}

function cardioRender(animate = true) {
  const grid = document.querySelector("#cd-grid");
  if (!grid) return;
  const items = cardioItems();
  const pages = Math.max(1, Math.ceil(items.length / CD_PER));
  cd.page = Math.min(cd.page, pages - 1);
  const slice = items.slice(cd.page * CD_PER, (cd.page + 1) * CD_PER);
  const want = [...slice.map((i) => i.key), "create"];
  const gr = grid.getBoundingClientRect();
  const first = new Map();
  for (const [k, el] of cd.els) first.set(k, el.getBoundingClientRect());
  // leaving: pinned where they stand, then faded out
  for (const [k, el] of [...cd.els]) {
    if (want.includes(k)) continue;
    const r = first.get(k);
    cd.els.delete(k);
    if (!animate) { el.remove(); continue; }
    el.style.cssText = `position:absolute;left:${r.left - gr.left}px;top:${r.top - gr.top}px;width:${r.width}px;height:${r.height}px;margin:0;`;
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 240);
  }
  // the box that's always last
  let create = cd.els.get("create");
  if (!create) {
    create = document.createElement("button"); create.type = "button"; create.className = "cd-tile custom"; create.dataset.cs = "custom";
    create.innerHTML = `<span class="cd-plus" aria-hidden="true">+</span><b></b><small></small>`;
    cd.els.set("create", create);
  }
  create.dataset.name = cd.q;
  create.querySelector("b").textContent = cd.q ? `Create \u201c${cd.q}\u201d` : "Custom";
  create.querySelector("small").textContent = cd.q ? "Your own activity" : "Make your own";
  const byKey = new Map(slice.map((i) => [i.key, i]));
  for (const k of want) {
    let el = cd.els.get(k);
    if (!el) { el = cardioMake(byKey.get(k)); cd.els.set(k, el); if (animate) el.classList.add("arriving"); }
    grid.append(el);
  }
  // glide the ones that stayed from their old spot to the new one
  const moved = [];
  for (const k of want) {
    const f = first.get(k), el = cd.els.get(k);
    if (!f || !animate || el.classList.contains("arriving")) continue;
    const l = el.getBoundingClientRect(), dx = f.left - l.left, dy = f.top - l.top;
    if (!dx && !dy) continue;
    el.style.transition = "none"; el.style.transform = `translate(${dx}px, ${dy}px)`;
    moved.push(el);
  }
  void grid.offsetWidth;
  for (const el of moved) { el.style.transition = "transform .32s cubic-bezier(.2,.7,.2,1)"; el.style.transform = ""; setTimeout(() => { el.style.transition = ""; }, 340); }
  for (const el of grid.querySelectorAll(".arriving")) setTimeout(() => el.classList.remove("arriving"), 400);
  // the pager
  const pg = document.querySelector("#cd-pager");
  if (pg) {
    pg.hidden = pages < 2;
    pg.innerHTML = pages < 2 ? "" : `<button type="button" data-cs="page" data-d="-1" aria-label="Previous page"${cd.page ? "" : " disabled"}>\u2039</button>
      <span class="cd-dots" role="tablist">${Array.from({ length: pages }, (_, i) => `<i class="${i === cd.page ? "on" : ""}"></i>`).join("")}</span>
      <button type="button" data-cs="page" data-d="1" aria-label="Next page"${cd.page < pages - 1 ? "" : " disabled"}>\u203a</button>`;
  }
}

function cardioSearch() {
  cd.q = document.querySelector("#cd-q")?.value.trim() || ""; cd.page = 0;
  cardioRender();
  clearTimeout(cardioSearch.t);
  const q = cd.q;
  if (q.length < 2) return;
  cardioSearch.t = setTimeout(async () => {
    try {
      const { results } = await api(`catalog?q=${encodeURIComponent(q)}&kind=cardio`);
      if (cd.q !== q) return; // typed on meanwhile
      cd.found = [...cd.found, ...results.filter((c) => !cd.found.some((f) => f.slug === c.slug))];
      cardioRender();
    } catch { /* what matched already stays */ }
  }, 250);
}
document.addEventListener("input", (e) => { if (e.target.id === "cd-q") cardioSearch(); });

async function csAddIdea(c, btn) {
  btn.disabled = true;
  try {
    const { exercise } = await api("exercises", { body: { ...catalogFields(c), folderId: null } });
    exercises.push(exercise);
    cardioSetPlace(exercise.id, cd.place);
    if (/zumba|box|danc|yoga|pilates|rope|jump|aerobic|hiit|spin|class|kick/i.test(c.name)) { // no distance to speak of
      exercise.tracks = "time";
      api(`exercises/${exercise.id}`, { method: "PUT", body: { ...exercise, tracks: "time" } }).catch(() => {});
    }
    openCardioSession(exercise.id);
  } catch (e) { btn.disabled = false; toast(e.message, { error: true }); }
}

const CS_UNITS = [["mi", "Miles"], ["km", "Kilometers"], ["m", "Meters"]];
function csCustom(name = "") {
  csShell(`
    ${csHead("Custom activity")}
    <form class="cs-form" novalidate>
      <label class="cs-field"><span>Name</span><input name="name" maxlength="60" placeholder="Hill sprints, jump rope\u2026" autocomplete="off" required></label>
      <p class="cs-label">Look</p>
      <div class="cs-icons">${CARDIO_ICON_CHOICES.map((k, i) => `<label title="${CARDIO_ICON_NAMES[k]}"><input type="radio" name="icon" value="${k}"${i === 0 ? " checked" : ""}><span>${cardioArt(k, 36)}</span></label>`).join("")}</div>
      <p class="cs-label">What do you track?</p>
      <div class="cs-seg">
        <label><input type="radio" name="tracks" value="distance" checked><span><b>Time + distance</b><small>Runs, rides, rows</small></span></label>
        <label><input type="radio" name="tracks" value="time"><span><b>Time only</b><small>Jump rope, classes</small></span></label>
      </div>
      <div class="cs-units"><p class="cs-label">Distance in</p>
        <div class="cs-seg three">${CS_UNITS.map(([u, n], i) => `<label><input type="radio" name="unit" value="${u}"${i === 0 ? " checked" : ""}><span><b>${n}</b></span></label>`).join("")}</div></div>
      <p class="error cs-err" role="alert"></p>
      <button type="submit" class="duo-btn duo-btn-go cs-go"><span>Create and start</span></button>
    </form>`, "cs-custom");
  const form = document.querySelector(".cs-form");
  const sync = () => { document.querySelector(".cs-units").hidden = form.tracks.value !== "distance"; };
  form.addEventListener("change", (e) => { if (e.target.name === "tracks") sync(); if (e.target.name === "icon") return; });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = form.name.value.trim(), err = form.querySelector(".cs-err");
    if (!name) { err.textContent = "Give it a name."; form.name.focus(); return; }
    const btn = form.querySelector("button[type=submit]"); btn.disabled = true;
    try {
      const { exercise } = await api("exercises", { body: { name, kind: "cardio", tracks: form.tracks.value, icon: form.icon.value, distUnit: form.unit.value, bodyGroup: "Full body", intensity: "Moderate", folderId: null } });
      exercises.push(exercise);
      cardioSetPlace(exercise.id, cd.place);
      csClose();
      openCardioSession(exercise.id);
    } catch (ex) { btn.disabled = false; err.textContent = ex.message; }
  });
  form.name.value = name;
  if (!name) form.name.focus();
}
