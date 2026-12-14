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
function csHistHtml() {
  const ex = cs.list.find((x) => x.id === cs.exId);
  const sets = cs.hist;
  if (!sets) return `<div class="cs-stats"><span class="skel skel-panel"></span></div>`;
  if (!sets.length) return `<p class="cs-first">First time doing ${esc(ex.name)}. Your times will show up here.</p>`;
  const withD = sets.filter((s) => s.distance);
  const longest = sets.reduce((m, s) => (s.durationSec > m.durationSec ? s : m));
  const far = withD.length ? withD.reduce((m, s) => (s.distance * METERS[s.distanceUnit] > m.distance * METERS[m.distanceUnit] ? s : m)) : null;
  const fast = withD.length ? withD.reduce((m, s) => (s.durationSec / (s.distance * METERS[s.distanceUnit]) < m.durationSec / (m.distance * METERS[m.distanceUnit]) ? s : m)) : null;
  const total = sets.reduce((t, s) => t + s.durationSec, 0);
  const stat = (k, v, sub = "") => `<div><small>${k}</small><b>${v}</b>${sub ? `<em>${sub}</em>` : ""}</div>`;
  const dist = (s) => `${fmtWeightNum(s.distance)} ${s.distanceUnit}`;
  const recent = sets.slice(0, 5).map((s) => `<li><span>${esc(keyToDate(s.day).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }))}</span>
      <b>${fmtCardioTime(s.durationSec)}</b><span>${s.distance ? dist(s) : "\u2013"}</span><span>${s.distance ? cardioPace(s) : ""}</span></li>`).join("");
  return `<div class="cs-stats">
      ${stat("Sessions", sets.length, `${fmtCardioTime(total)} total`)}
      ${fast ? stat("Fastest pace", cardioPace(fast), keyToDate(fast.day).toLocaleDateString("en-US", { month: "short", day: "numeric" })) : stat("Longest", fmtCardioTime(longest.durationSec))}
      ${far ? stat("Farthest", dist(far), fmtCardioTime(far.durationSec)) : stat("Last", fmtCardioTime(sets[0].durationSec), keyToDate(sets[0].day).toLocaleDateString("en-US", { month: "short", day: "numeric" }))}
    </div>
    <p class="cs-label">Recent sessions</p>
    <ul class="cs-recent">${recent}</ul>`;
}

const csDistField = () => !csTracksDist() || cs.gps ? "" : `<label class="cs-dist"><span>Distance per rep <button type="button" class="unit-btn" data-cs="unit">${cs.unit}</button><em>optional</em></span>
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

// The way into the full history, right under the how-to-record choice.
function csHistCardHtml() {
  const sets = cs.hist;
  if (!sets || !sets.length) return "";
  return `    <button type="button" class="cs-histcard" data-cs="history">
      <span class="cs-hc-ic">${ico("chart")}</span>
      <span class="cs-hc-txt"><b>Your history</b><small>${sets.length} rep${sets.length === 1 ? "" : "s"} \u00b7 charts and every day</small></span>
      <span class="cs-hc-bars" aria-hidden="true">${csMiniBars(sets)}</span>
      <span class="cs-hc-go" aria-hidden="true">\u203a</span>
    </button>
`;
}

// A little 7-day sparkline of average time per day, as a hint of what's inside.
function csMiniBars(sets) {
  const today = localKey(new Date()), days = Array.from({ length: 7 }, (_, i) => addDay(today, i - 6));
  const avg = days.map((d) => { const xs = sets.filter((s) => s.day === d); return xs.length ? xs.reduce((t, s) => t + s.durationSec, 0) / xs.length : 0; });
  const max = Math.max(...avg, 1);
  return avg.map((v) => `<i style="height:${v ? Math.max(18, (v / max) * 100) : 8}%"${v ? "" : ' class="e"'}></i>`).join("");
}

function csDrawSetup() {
  const ex = csEx(), n = cs.today.length, man = cs.manual;
  const reps = cs.today.map((s, i) => `<li><span>#${i + 1}</span><b>${fmtCardioTime(s.durationSec)}</b><span>${s.distance ? `${fmtWeightNum(s.distance)} ${s.distanceUnit}` : "\u2013"}</span><span class="r">${s.restSec != null ? `rested ${csClock(s.restSec)}` : ""}</span></li>`).join("");
  csShell(`
    <div class="cs-top"><b>${man ? "Add your time" : "Get ready"}</b><button type="button" class="icon-btn close-x" data-cs="close" aria-label="${n && man ? "Finish" : "Close"}">\u2715</button></div>
    <div class="cs-hero">${cardioArt(cardioIcon(ex.name, ex.icon), 64)}<div><h2>${esc(ex.name)}</h2><p>${ex.lastDay ? esc(lastDoneText(ex)) : "Not logged yet"}</p></div></div>
    <div class="cs-seg cs-how2" role="tablist" aria-label="How do you want to record this?">
      <button type="button" role="tab" class="${man ? "" : "on"}" data-cs="how" data-how="timer"><b>Time it for me</b><small>Countdown, stopwatch, rests</small></button>
      <button type="button" role="tab" class="${man ? "on" : ""}" data-cs="how" data-how="manual"><b>I'll enter it</b><small>Type in what you did</small></button>
    </div>
    ${csHistCardHtml()}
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
      ${n ? `<p class="cs-label">Today's reps</p><ul class="cs-recent cs-reps">${reps}</ul><button type="button" class="cs-finish" data-cs="finish">I'm done for now</button>` : ""}
      <div class="cs-hist cs-hist-after">${csHistHtml()}</div>`
    : `
      <div class="cs-hist">${csHistHtml()}</div>
      ${csGpsToggleHtml()}
      ${csDistField()}
      <p class="cs-how">Press Start for a 3-2-1 countdown. Stop when you're done, and the rest between reps is timed for you.</p>
      <div class="cs-startbar">
        <button type="button" class="cs-start" data-cs="start"><span class="cs-play" aria-hidden="true">\u25b6</span><b>Start</b></button>
        <p class="cs-startnote">${n ? `Rep ${n + 1} \u00b7 ${n} done today` : "3-2-1, then the clock runs"}</p>
      </div>`}`, "cs-setup");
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

// ---- GPS tracking (outdoor running and biking) ----
// Private by design: the points live in memory until the run is saved, go to our server only with the saved run, and are
// wiped on stop, cancel or close. The server trims the start and end, keeps a simplified line, and only the owner can read it.
// GPS tracking is only offered for outdoor running and biking (the server enforces the same rule).
const CS_OUT = /\b(run|running|jog|jogging|bik|bike|biking|bicycl|cycl|cycling|ride|riding)/i;
const CS_IN = /stationary|recumbent|spin|treadmill|indoor|elliptical|trainer|machine|exercise bike|air bike|assault|peloton|stair/i;
const csTrackable = (x) => !!x && CS_OUT.test(x.name) && !CS_IN.test(x.name);
const csGpsOk = () => !!navigator.geolocation && csTracksDist() && csTrackable(csEx());
const MAP_GLYPH = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4 3 6.5v13L9 17l6 3 6-2.5v-13L15 7 9 4Z"/><path d="M9 4v13M15 7v13"/></svg>';
const csGpsKey = (id) => `tr-cardio-gps:${id}`;
const csGpsPref = (id) => { try { return localStorage.getItem(csGpsKey(id)) === "1"; } catch { return false; } };
function csGpsSavePref(id, on) { try { on ? localStorage.setItem(csGpsKey(id), "1") : localStorage.removeItem(csGpsKey(id)); } catch { /* not remembered */ } }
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
    <span class="cs-gps-txt"><b>Track with GPS</b><small>${on ? "GPS is on during your run: it measures your route and gives you a Trail Card when you finish. Keep the screen on. Only you can see it, and the first and last 300 m are always hidden." : "Running or riding outside? Turn on GPS to measure your route and earn a Trail Card."}</small></span>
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
  const P = cs.pts;
  if (!P || P.length < 2) return `<p class="cs-lm-wait">${cs.fixOk ? "Run a few steps and your route appears here" : "Looking for a GPS signal…"}</p>`;
  const W = 320, H = 170, { pts } = rtFit(P, W, H, 22, 18, 18);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(""), a = pts[0], b = pts.at(-1);
  let grid = ""; for (let x = 40; x < W; x += 40) grid += `M${x},0V${H}`; for (let y = 34; y < H; y += 34) grid += `M0,${y}H${W}`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Your route so far"><path d="${grid}" class="lm-grid"/><path d="${d}" class="lm-line"/>
    <circle cx="${a[0]}" cy="${a[1]}" r="4" class="lm-a"/><circle cx="${b[0]}" cy="${b[1]}" r="6" class="lm-b${cs.paused ? " paused" : ""}"/></svg>`;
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
  cs.step = "run"; cs.t0 = Date.now(); cs.pendingSec = null; cs.paused = false; cs.pausedMs = 0; cs.pauseAt = 0; cs.mapAt = 0; cs.trail = null;
  try { cs.wake = await navigator.wakeLock?.request("screen"); } catch { /* optional */ }
  csBeep(988, 320); try { navigator.vibrate?.([70, 30, 70]); } catch { /* ignore */ }
  csDrawRun();
  clearInterval(cs.tick);
  cs.tick = setInterval(csTick, 100);
}

function csTick() {
  if (!cs) return;
  if (cs.step === "run") { const t = document.querySelector(".cs-time"); if (t) t.textContent = csTenths(csMovingMs() / 1000); csGpsReadout(); }
  else if (cs.step === "rest") { const t = document.querySelector(".cs-resting b"); if (t) t.textContent = csClock((Date.now() - cs.lastStop) / 1000); }
}

function csDrawCount() {
  csShell(`<div class="cs-countwrap"><p class="cs-getready">Get ready</p><div class="cs-count" key="${cs.n}">${cs.n}</div>
    <p class="cs-skip">Tap anywhere to start now</p>
    <button type="button" class="cs-cancel" data-cs="cancel">Cancel</button></div>`, "cs-countview");
}

function csDrawRun() {
  const ex = csEx(), rep = cs.today.length + 1;
  csShell(`
    <div class="cs-top"><b>${esc(ex.name)}</b><button type="button" class="icon-btn close-x" data-cs="close" aria-label="Close">\u2715</button></div>
    <div class="cs-live">
      <p class="cs-phase work">Rep ${rep}</p>
      ${cs.restSec != null ? `<p class="cs-round">Rested ${csClock(cs.restSec)}</p>` : ""}
      <div class="cs-time">0:00.0</div>
      ${cs.gps ? `<div class="cs-gpsread"><b data-gd>0 ${cs.unit}</b>
          <div class="cs-gpspace"><span><small>Average</small><b data-gp>\u2013</b></span><span><small>Current</small><b data-gc>\u2013</b></span></div>
          <small data-gn>Finding GPS\u2026</small></div><div class="cs-livemap" data-lm>${csLiveMapHtml()}</div>`
        : cs.dist && csTracksDist() ? `<p class="cs-sub">${fmtWeightNum(cs.dist)} ${cs.unit}</p>` : ""}
    </div>
    <div class="cs-startbar cs-runbtns">${cs.pendingSec ? "" : `<button type="button" class="cs-pause" data-cs="pause" aria-pressed="false"><b>Pause</b></button>`}<button type="button" class="cs-stop" data-cs="stop"><span class="cs-sq" aria-hidden="true"></span><b>${cs.pendingSec ? "Retry" : "Stop"}</b></button></div>`, "cs-liveview work");
}

// "How far did you go?" after a short GPS read. Resolves to a number, "" (no distance) or undefined (go back).
function csAskDist() {
  return new Promise((done) => {
    const g = cs.gps ? (cs.gpsM >= 30 ? csGpsDist() : "") : cs.dist || "";
    const el = document.createElement("div");
    el.className = "cs-ask"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "How far did you go?");
    el.innerHTML = `<form><h3>How far did you go?</h3>
      <p>${cs.gps ? (g ? `GPS only measured ${fmtWeightNum(g)} ${cs.unit}. On a treadmill or indoors it can be off.` : "GPS couldn\u2019t measure this one.") : g ? `You planned ${fmtWeightNum(g)} ${cs.unit}.` : ""} Enter the distance you actually went.</p>
      <label class="cs-inwrap"><input name="d" type="number" inputmode="decimal" min="0" step="any" placeholder="0" value="${g}" aria-label="Distance in ${cs.unit}"><span>${cs.unit}</span></label>
      <button type="submit" class="cs-ask-go">Save</button>
      <button type="button" class="cs-ask-alt" data-a="none">Save without distance</button>
      <button type="button" class="cs-ask-alt" data-a="back">Back</button></form>`;
    document.body.append(el);
    const end = (v) => { el.remove(); done(v); };
    el.addEventListener("click", (e) => { const a = e.target.closest("[data-a]")?.dataset.a; if (a) end(a === "none" ? "" : undefined); });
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
  const rows = cs.today.map((s, i) => `<li><span>#${i + 1}</span><b>${fmtCardioTime(s.durationSec)}</b><span>${s.distance ? `${fmtWeightNum(s.distance)} ${s.distanceUnit}` : "\u2013"}</span><span class="r">${s.restSec != null ? `rested ${csClock(s.restSec)}` : i ? "" : "first rep"}</span></li>`).join("");
  csShell(`
    <div class="cs-top"><b>${esc(ex.name)}</b><button type="button" class="icon-btn close-x" data-cs="close" aria-label="Finish">\u2715</button></div>
    <div class="cs-result">
      <span class="cs-saved">\u2713 Rep ${n} saved</span>
      <p class="cs-big">${fmtCardioTime(set.durationSec)}</p>
      ${set.restSec != null ? `<p class="cs-rested">You rested <b>${csClock(set.restSec)}</b> before this rep</p>` : `<p class="cs-rested muted">${n > 1 ? "Fresh start: rest begins counting from here" : "First rep. Rest starts counting now"}</p>`}
      ${track ? `<label class="cs-dist inline"><span>Distance <button type="button" class="unit-btn" data-cs="unit">${set.distanceUnit || cs.unit}</button></span>
        <input name="dist" type="number" inputmode="decimal" min="0" step="any" placeholder="Add distance" aria-label="Distance of this rep" value="${set.distance ?? ""}"></label>` : ""}
      ${set.distance ? `<p class="cs-pace">${cardioPace(set)}</p>` : ""}
    </div>
    <div class="cs-resting"><span>Resting</span><b>${csClock((Date.now() - cs.lastStop) / 1000)}</b></div>
    <p class="cs-label">Today's reps</p>
    <ul class="cs-recent cs-reps">${rows}</ul>
    <div class="cs-startbar">
      <button type="button" class="cs-start" data-cs="start"><span class="cs-play" aria-hidden="true">\u25b6</span><b>Start</b></button>
      <p class="cs-startnote">Rep ${n + 1} \u00b7 the rest is saved when you press it</p>
      <button type="button" class="cs-finish" data-cs="finish">I'm done for now</button>
    </div>`, "cs-restview");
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
    <div class="cs-top"><button type="button" class="cs-back" data-cs="hback" aria-label="Back">\u2039 Back</button><button type="button" class="icon-btn close-x" data-cs="close" aria-label="Close">\u2715</button></div>
    <div class="cs-hero">${cardioArt(cardioIcon(ex.name, ex.icon), 52)}<div><h2>${esc(ex.name)}</h2><p>History</p></div></div>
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
  if (k === "addrest") { csKeepManual(); cs.restOpen = true; return csDrawSetup(); }
  if (k === "history") { cs.step = "history"; return csDrawHistory(); }
  if (k === "hback") { cs.step = "setup"; return csDrawSetup(); }
  if (k === "hrange") { cs.hrange = b.dataset.r; return csDrawHistory(); }
  if (k === "how") { cs.manual = b.dataset.how === "manual"; return csDrawSetup(); }
  if (k === "cancel") { clearInterval(cs.count); csGpsWipe(); cs.step = cs.today.length ? "rest" : "setup"; return csDraw(); }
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
document.addEventListener("change", (e) => { if (cs?.step === "rest" && e.target.closest(".cs-dist")) csPutDist(); });
document.addEventListener("keydown", (e) => {
  if (cs?.step === "count" && ["AudioVolumeUp", "VolumeUp", " ", "Enter"].includes(e.key)) { e.preventDefault(); csSkip(); return; } if (e.key === "Escape" && document.querySelector(".cs") && (!cs || cs.step === "setup" || cs.step === "history")) csClose(); });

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
const cd = { page: 0, q: "", els: new Map(), found: [] };

function cardioItems() {
  const ql = cd.q.toLowerCase();
  const list = exercises.filter((x) => x.kind === "cardio");
  const owned = new Set(list.map((x) => x.name.toLowerCase()));
  const mine = list.filter((x) => !ql || x.name.toLowerCase().includes(ql))
    .sort((a, b) => (b.lastDay || "").localeCompare(a.lastDay || "") || a.name.localeCompare(b.name))
    .map((x) => ({ key: `m${x.id}`, ex: x }));
  const seen = new Set();
  const ideas = [...(cardioIdeas || []), ...cd.found]
    .filter((c) => !/prowler|sled/i.test(c.name) && (!ql || c.name.toLowerCase().includes(ql)) && !owned.has(c.name.toLowerCase()) && !seen.has(c.slug) && seen.add(c.slug))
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
  cd.els = new Map(); cd.page = 0; cd.q = ""; cardioRender(false);
  const grid = document.querySelector("#cd-grid");
  if (grid) { [...grid.children].forEach((t, i) => t.style.setProperty("--i", i)); grid.classList.add("first"); setTimeout(() => grid.classList.remove("first"), 3200); } // tiles arrive one by one the first time only
}
// Refresh the goal card's contents without replacing it (a new element would replay its entrance and flicker).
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
      csClose();
      openCardioSession(exercise.id);
    } catch (ex) { btn.disabled = false; err.textContent = ex.message; }
  });
  form.name.value = name;
  if (!name) form.name.focus();
}
