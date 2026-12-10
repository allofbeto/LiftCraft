// First-run onboarding (#/coach/welcome): full screen, one question at a time.
// Welcome → save it to the phone → goals → commitment → fitness → nutrition → cardio → brain
// breaks → the plan. The questions, their branching, the plan request and the saving are the squad
// chat's (coach.js): COACH_STEPS, coachSaveProfile, coachSaveGoals. This file only changes how
// they're asked.

// [answer key, section]. Sections are the segments of the progress bar.
const OB_ORDER = [
  ["goal", "Goals"],
  ["schedule", "Commitment"], ["weekdays", "Commitment"], ["split", "Commitment"], ["minutes", "Commitment"], ["rest", "Commitment"],
  ["experience", "Fitness"], ["equipment", "Fitness"], ["limits", "Fitness"], ["note", "Fitness"],
  ["keepGoals", "Nutrition"], ["care", "Nutrition"], ["sex", "Nutrition"], ["age", "Nutrition"], ["cm", "Nutrition"],
  ["weight", "Nutrition"], ["activity", "Nutrition"], ["pace", "Nutrition"], ["style", "Nutrition"],
  ["cardioGoalMin", "Cardio"], ["cardioKinds", "Cardio"],
  ["brainBreaks", "Brain breaks"], ["brainGame", "Brain breaks"],
];

// Screen title, then the subtitle: a string, or true for the squad's own line for that step.
const OB_TEXT = {
  goal: ["What are you working toward?", "We'll shape your journey around you. No pressure, no starting over."],
  schedule: ["How often can you train?", true],
  weekdays: ["Which days work for you?", "Pick 2 to 6."],
  split: ["How should we split your week?"],
  minutes: ["How long is each session?"],
  experience: ["How long have you been lifting?"],
  equipment: ["Where do you train?"],
  rest: ["Rest between sets", true],
  limits: ["Anything that hurts?", "We'll go easy on it."],
  note: ["Anything else we should know?", "Like “bigger arms” or “training for a 5K”."],
  keepGoals: ["Your food targets", true],
  care: ["Before we do the math", "If any of these apply we skip calorie targets. A doctor or dietitian is the right person for those."],
  sex: ["Which formula should we use?", "It only changes the math."],
  age: ["How old are you?", "Under 18? We skip calorie targets."],
  cm: ["How tall are you?"],
  weight: ["What do you weigh right now?"],
  activity: ["How active are your days?", "Outside of workouts."],
  pace: [null],
  style: ["How do you like to eat?"],
  cardioGoalMin: ["Your cardio goal", true],
  cardioKinds: ["What do you like doing?", "Pick a few. We'll keep them handy in Log cardio."],
  brainBreaks: ["Brain breaks while you rest?", "Rest between sets is perfect for a quick puzzle. Sudoku, Memory, Heat Merge and Word Scramble are all in the Brain Break."],
  brainGame: ["Which games do you like?", "Pick as many as you want. You can switch any time."],
};

// The squad answers back. Specific lines for the big choices, a pool per character for the rest.
const OB_SAY = {
  goal: { lose: "Great goal!", tone: "Lean and strong!", gain: "Let's build!", strength: "Love that fire!", maintain: "Consistency wins!" },
  experience: { new: "Welcome aboard!", some: "Solid foundation!", seasoned: "Experience shows!" },
  schedule: { suggested: "Great rhythm!", own: "Your week, your fire!", later: "Take your time." },
  equipment: { gym: "Gym power!", home: "Home gym hero!", dumbbells: "Great choice!", bodyweight: "Your body's a gym!" },
  brainBreaks: { true: "Sharp mind!", false: "Pure rest. Nice!" },
};
const OB_CHEER = {
  torch: ["Strong choice!", "You're on fire!", "Let's go!"],
  blaze: ["Great call!", "Love the focus!", "Building something!"],
  spark: ["Love that energy!", "Let's go!", "You've got this!"],
  ember: ["Great choice!", "Sharp pick!", "Love it!"],
  sizzle: ["Great, thanks!", "Perfect!", "That helps!"],
};
// Serious answers get a plain acknowledgement, never a cheer.
const OB_ANY = { limits: "Noted.", care: "Thank you for telling us." };
// Torch hosts the lifting questions (Blaze keeps goals and the schedule), and the plan reveal.
const OB_WHO = { experience: "torch", equipment: "torch", limits: "torch", note: "torch" };
const obWho = (s) => OB_WHO[s.step.ask.key] || s.step.who;
const obSay = (key, value, who) => OB_ANY[key] || OB_SAY[key]?.[String(value)] || OB_CHEER[who][Math.floor(Math.random() * OB_CHEER[who].length)];

// What finishing each section earns: a moment, and the answers so far.
const OB_DONE = {
  Goals: ["Goal locked in!", "Everything we build now points right at it."],
  Commitment: ["Your week is set!", "Showing up is the secret, and you just committed."],
  Fitness: ["Training profile done!", "Blaze knows exactly how to challenge you now."],
  Nutrition: ["Fuel plan ready!", "Great training and great fuel, working together."],
  Cardio: ["Cardio dialed in!", "Spark will keep your heart pumping."],
};
function obChips(c) {
  const chips = [];
  if (PLAN_GOALS[c.goal]) chips.push(PLAN_GOALS[c.goal].name);
  if (c.weekdays?.length) chips.push(`${c.weekdays.length} days a week`);
  if (c.minutes) chips.push(`${c.minutes} min`);
  if (c.equipment) chips.push({ gym: "Full gym", home: "Home gym", dumbbells: "Dumbbells", bodyweight: "Bodyweight" }[c.equipment]);
  if (c.cm || c.weight) chips.push("Food targets");
  if (c.cardioGoalMin > 0) chips.push(`${c.cardioGoalMin} min cardio`);
  if (c.brainBreaks) chips.push("Brain breaks");
  return chips.filter(Boolean);
}

// The squad's line pops up with the fire, then goes after 1.5 seconds.
let obSayTimer = null;
function obSayShow(text) {
  const el = $("#ob-say");
  if (!el) return;
  clearTimeout(obSayTimer);
  el.innerHTML = `${ico("fire")}<span>${esc(text)}</span>`;
  el.hidden = false;
  el.classList.remove("pop", "out");
  void el.offsetWidth; // replay the pop
  el.classList.add("pop");
  const sprite = $(".ob-sprite");
  if (sprite) {
    sprite.classList.remove("hop");
    void sprite.offsetWidth;
    sprite.classList.add("hop");
  }
  $(".ob")?.classList.add("lit");
  obSayTimer = setTimeout(() => {
    el.classList.add("out"); // fades for the last 0.2s
    setTimeout(() => { el.hidden = true; el.classList.remove("out"); $(".ob")?.classList.remove("lit"); }, 220);
  }, 1300);
}
// Embers lifting off an element: a few little flames that drift up and fade.
function obEmbers(el, n = 12) {
  if (!el || !motionOK()) return;
  const r = el.getBoundingClientRect();
  const layer = document.createElement("div");
  layer.className = "ob-embers";
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;--hot:${OB_HOT[$(".ob")?.dataset.who] || OB_HOT.torch}`;
  for (let i = 0; i < n; i++) {
    const e = document.createElement("i");
    e.style.cssText = `left:${6 + Math.random() * 88}%;--dx:${(Math.random() - 0.5) * 60}px;--rise:${50 + Math.random() * 70}px;--s:${5 + Math.random() * 8}px;animation-delay:${Math.random() * 0.25}s;animation-duration:${0.7 + Math.random() * 0.6}s`;
    layer.append(e);
  }
  document.body.append(layer);
  setTimeout(() => layer.remove(), 1500);
}

const OB_HOT = { torch: "#ff8a00", blaze: "#b45cf0", spark: "#ffc200", ember: "#1cb0f6", sizzle: "#46b300" }; // each flame's color (the page's background follows it)
let ob = null; // { at, pick, building, built, error, milestone }
const OB_TYPED = ["text", "number", "height"];

function renderOnboarding() {
  if (!coachChat || coachChat.started) {
    newCoachChat();
    ob = null; // a fresh run
  }
  coachChat.welcome = true;
  if (!ob) ob = { at: "welcome", pick: null, building: false, built: null, error: "" };
  obDraw();
}

function obScreens() {
  const c = coachChat.answers;
  const list = [{ id: "welcome", sec: "Welcome", kind: "welcome" }];
  if (installPhone && !appInstalled() && !installFlag(INSTALL_DONE)) list.push({ id: "install", sec: "Install", kind: "install" });
  for (const [key, sec] of OB_ORDER) {
    const step = COACH_STEPS.find((s) => s.ask?.key === key);
    // A later question's condition can need an answer not given yet (the split needs the weekdays): not shown yet.
    let show = !!step;
    try { show = show && (!step.when || !!step.when(c)); } catch { show = false; }
    if (show) list.push({ id: key, sec, kind: "ask", step });
  }
  list.push({ id: "build", sec: "Brain breaks", kind: "build" });
  return list;
}

function obValid(s, v) {
  const a = s.step.ask;
  if (a.type === "one") return v !== null && v !== undefined;
  if (a.type === "many") return Array.isArray(v) && v.length >= a.min && (!a.max || v.length <= a.max);
  return true; // typed answers are checked when they're sent
}

function obOptions(s, c) {
  const a = s.step.ask;
  const opts = a.options(c);
  const prev = coachChat.prev?.[a.key];
  if (a.type === "one") {
    return `<div class="ob-opts">${opts.map((o) => {
      const on = ob.pick !== null && JSON.stringify(o.id) === JSON.stringify(ob.pick);
      return `<button type="button" class="ob-opt${on ? " on" : ""}" data-ob="pick" data-v="${esc(JSON.stringify(o.id))}" aria-pressed="${on}">
        <span><b>${esc(o.label)}</b>${o.detail ? `<small>${esc(o.detail)}</small>` : ""}</span>${prev !== undefined && o.id === prev ? `<em>Last time</em>` : ""}</button>`;
    }).join("")}</div>`;
  }
  const picked = ob.pick || [];
  return `<div class="ob-opts many${a.key === "weekdays" ? " days" : ""}${a.key === "cardioKinds" ? " kinds" : ""}">${opts.map((o) => {
    const on = picked.includes(o.id);
    return `<button type="button" class="ob-opt${on ? " on" : ""}${o.art ? " art" : ""}" data-ob="toggle" data-v="${esc(JSON.stringify(o.id))}" aria-pressed="${on}">${o.art || ""}<span><b>${esc(o.label)}</b></span></button>`;
  }).join("")}</div>${a.none ? `<button type="button" class="ob-link" data-ob="none">${esc(a.none)}</button>` : ""}`;
}

function obInputs(s, c) {
  const a = s.step.ask;
  const err = `<p class="ob-error error" id="ob-error" role="alert"></p>`;
  if (a.type === "text") return `<input class="ob-text" id="ob-input" maxlength="200" placeholder="${esc(a.placeholder || "")}" autocomplete="off" value="${esc(c[a.key] || "")}">${err}<button type="button" class="ob-link" data-ob="skip">${esc(a.skip)}</button>`;
  if (a.type === "height") {
    const cm = Number(c.cm || coachChat.defaults.cm) || 0;
    const inches = Math.round(cm / 2.54);
    return bodyUnit() === "lb"
      ? `<div class="ob-num two"><span class="wiz-input"><input id="ob-input" type="number" inputmode="numeric" value="${cm ? Math.floor(inches / 12) : ""}" aria-label="Feet"><em>ft</em></span>
         <span class="wiz-input"><input id="ob-input2" type="number" inputmode="numeric" value="${cm ? inches % 12 : ""}" aria-label="Inches"><em>in</em></span></div>${err}`
      : `<div class="ob-num"><span class="wiz-input"><input id="ob-input" type="number" inputmode="numeric" value="${cm ? Math.round(cm) : ""}" aria-label="Height"><em>cm</em></span></div>${err}`;
  }
  const suffix = typeof a.suffix === "function" ? a.suffix() : a.suffix;
  const value = c[a.key] ?? coachChat.defaults[a.key] ?? "";
  return `<div class="ob-num"><span class="wiz-input"><input id="ob-input" type="number" inputmode="${a.whole ? "numeric" : "decimal"}" step="any" value="${esc(String(value))}" aria-label="${esc(OB_TEXT[a.key]?.[0] || "")}"><em>${esc(suffix)}</em></span></div>${err}`;
}

// Draws the current screen. animate: the old one slides out first; dir: "fwd" or "back" for which way the new one arrives.
function obDraw(animate = false, dir = "fwd") {
  clearTimeout(ob.paintT);
  const wrap = $(".ob");
  if (animate && wrap && motionOK()) {
    wrap.classList.add("leaving");
    ob.paintT = setTimeout(() => obPaint(dir), 160);
  } else obPaint(dir);
}

function obPaint(dir) {
  if (!ob || !coachChat || current?.view !== "coach") return;
  const list = obScreens();
  let i = list.findIndex((s) => s.id === ob.at);
  if (i < 0) i = 0;
  const s = list[i];
  ob.at = s.id;
  const c = coachChat.answers;
  const sections = [...new Set(list.map((x) => x.sec))].filter((x) => x !== "Welcome");
  const secAt = sections.indexOf(s.sec) + (ob.milestone ? 1 : 0); // a finished section fills its segment
  const back = i > 0 ? `<button type="button" class="ob-back" data-ob="back"><span aria-hidden="true">‹</span> Back</button>` : "";
  let body = "";
  let foot = "";
  let cls = s.kind;
  if (ob.review) {
    // "Change my answers": every answer so far, tap the one to change.
    const rows = list.filter((x) => x.kind === "ask" && c[x.step.ask.key] !== undefined).map((x) => {
      const a = x.step.ask;
      const title = a.key === "goal" ? "Your goal" : OB_TEXT[a.key]?.[0] || x.step.say(c);
      return `<button type="button" class="ob-row" data-ob="edit" data-id="${a.key}"><span><small>${esc(x.sec)}</small><b>${esc(title)}</b></span><em>${esc(coachAnswerText(x.step, c))}</em><i aria-hidden="true">›</i></button>`;
    }).join("");
    cls = "review";
    body = `<h1 class="ob-big">Your <em>answers</em></h1><p class="ob-lead">Tap one to change it. Nothing else is lost.</p><div class="ob-rows">${rows}</div>`;
    foot = `<button type="button" class="ob-go" data-ob="review-done">${ob.built ? "Back to my plan" : "Update my plan"}</button>`;
  } else if (ob.milestone) {
    const m = ob.milestone;
    const nextSec = list.find((x) => x.id === m.to)?.sec;
    const chips = obChips(c);
    cls = "milestone";
    body = `<span class="ob-flame" aria-hidden="true">${ico("fire")}${"<i></i>".repeat(9)}</span>
      <h1 class="ob-big">${esc(OB_DONE[m.sec]?.[0] || "Nice work!")}</h1>
      <p class="ob-lead">${esc(OB_DONE[m.sec]?.[1] || "")}</p>
      <div class="ob-art">${idleSprite(m.who, { cls: "ob-sprite" })}</div>
      ${chips.length ? `<div class="ob-sofar"><small>Your plan so far</small><div class="ob-chips">${chips.map((x) => `<span>${esc(x)}</span>`).join("")}</div></div>` : ""}`;
    foot = `<button type="button" class="ob-go" data-ob="milestone-go">${nextSec ? `Next: ${esc(nextSec)}` : "Keep going"} <span aria-hidden="true">›</span></button>`;
  } else if (s.kind === "welcome") {
    body = `<h1 class="ob-big">Your fitness journey <em>starts here</em></h1>
      <p class="ob-lead">A little progress today adds up to something bigger.</p>
      <div class="ob-art big">${idleSprite("torch", { cls: "ob-sprite" })}</div>`;
    foot = `<button type="button" class="ob-go" data-ob="next">Let's do it <span aria-hidden="true">›</span></button>
      <button type="button" class="ob-link" data-ob="explore">Look around first</button>`;
  } else if (s.kind === "install") {
    body = `<div class="ob-art ob-crew">${["blaze", "spark", "torch", "ember", "sizzle"].map((w) => idleSprite(w, { small: true, cls: "ob-sprite" })).join("")}</div>
      <h1 class="ob-big">Take TorchRep <em>with you</em></h1>
      <p class="ob-lead">Save it to your home screen for quick access, full screen and one tap away.</p>`;
    foot = installFlag(INSTALL_DONE)
      ? `<button type="button" class="ob-go" data-ob="next">Continue <span aria-hidden="true">›</span></button>`
      : `<button type="button" class="ob-go" data-install="open">Add to home screen</button><button type="button" class="ob-link" data-ob="next">Not now</button>`;
  } else if (s.kind === "ask") {
    const a = s.step.ask;
    const [titleText, subText] = OB_TEXT[a.key] || [];
    const title = a.key === "goal" ? `What are you working toward, ${user.firstName}?` : titleText || s.step.say(c);
    const sub = subText === true ? s.step.say(c) : subText || "";
    body = `<span class="ob-kicker">${esc(s.sec)}</span>
      <div class="ob-art">${idleSprite(obWho(s), { cls: "ob-sprite" })}<p class="ob-say" id="ob-say" role="status" aria-live="polite" hidden></p></div>
      <section class="ob-card" style="--who:var(--${obWho(s)})">
        <h1>${esc(title)}</h1>${sub && titleText ? `<p>${esc(sub)}</p>` : ""}
        ${OB_TYPED.includes(a.type) ? obInputs(s, c) : obOptions(s, c)}
      </section>`;
    foot = `<button type="button" class="ob-go" data-ob="next" ${OB_TYPED.includes(a.type) || obValid(s, ob.pick) ? "" : "disabled"}>Continue</button>`;
    cls = `ask sec-${s.sec.toLowerCase().replace(/\s+/g, "-")}`;
  } else if (c.schedule === "later") {
    // No schedule yet: nothing to build, so the answers are just saved.
    body = `<div class="ob-art big">${idleSprite("torch", { cls: "ob-sprite" })}</div>
      <h1 class="ob-big">You're <em>all set</em></h1>
      <p class="ob-lead">Your goals are saved. Whenever you want your training plan, Blaze builds it in a few seconds.</p>`;
    foot = `<p class="ob-error error" id="ob-error" role="alert">${esc(ob.error)}</p><button type="button" class="ob-go" data-ob="save-later">Finish</button><button type="button" class="ob-link" data-ob="review">Review my answers</button>`;
  } else if (ob.built) {
    body = `<div class="ob-art">${idleSprite("torch", { cls: "ob-sprite" })}</div><h1 class="ob-big">Your week is <em>ready!</em></h1><p class="ob-lead">Built around your answers. Take a look, then start.</p><div class="ob-plan">${coachPlanCard(ob.built, { intro: true })}</div>`;
    foot = `<p class="ob-error error" id="ob-error" role="alert">${esc(ob.error)}</p>
      <button type="button" class="ob-go" data-ob="start">Start this plan</button>
      <button type="button" class="ob-link" data-ob="review">Change my answers</button>`;
  } else if (ob.error) {
    body = `<div class="ob-art">${idleSprite("blaze", { cls: "ob-sprite" })}</div><h1 class="ob-big">That didn't work</h1><p class="ob-lead">${esc(ob.error)}</p>`;
    foot = `<button type="button" class="ob-go" data-ob="retry">Try again</button><button type="button" class="ob-link" data-ob="back">Back</button>`;
  } else {
    body = `<div class="ob-art big">${idleSprite("blaze", { cls: "ob-sprite" })}</div>
      <h1 class="ob-big">Building <em>your week</em>…</h1>
      <p class="ob-lead">Blaze is putting your plan together. A few seconds.</p>`;
    if (!ob.building) setTimeout(obBuild);
  }
  // One frame for the whole run, so the background's color and the progress bar change smoothly instead of redrawing.
  const who = ob.review ? "blaze" : ob.milestone ? ob.milestone.who : s.kind === "ask" ? obWho(s) : s.kind === "install" ? "spark" : s.kind === "build" ? (ob.built ? "torch" : "blaze") : "torch";
  let wrap = $(".ob");
  if (!wrap) {
    const motes = Array.from({ length: 18 }, () => `<i style="--x:${Math.round(Math.random() * 96)}%;--s:${6 + Math.round(Math.random() * 10)}px;--d:${9 + Math.round(Math.random() * 9)}s;--w:-${Math.round(Math.random() * 14)}s;--sway:${Math.round((Math.random() - 0.5) * 80)}px"></i>`).join("");
    app.innerHTML = `<div class="ob"><div class="ob-motes" aria-hidden="true">${motes}</div>
      <header class="ob-top"><span class="ob-backslot"></span><span class="ob-brand"><img class="on-light" src="/brand/logo-on-light.webp" width="960" height="287" alt="TorchRep"><img class="on-dark" src="/brand/logo-on-dark.webp" width="960" height="287" alt="TorchRep"></span><div class="ob-progslot"></div></header>
      <main class="ob-main"></main><footer class="ob-foot"></footer></div>`;
    wrap = $(".ob");
  }
  wrap.className = `ob ${cls}`;
  wrap.dataset.who = who;
  wrap.dataset.dir = dir;
  $(".ob-backslot").innerHTML = back;
  const slot = $(".ob-progslot");
  if (s.kind === "welcome") slot.innerHTML = "";
  else {
    let bar = slot.querySelector(".ob-progress");
    if (!bar || bar.querySelectorAll("i").length !== sections.length) {
      slot.innerHTML = `<div class="ob-progress" role="progressbar" aria-valuemin="1" aria-valuemax="${sections.length}">${sections.map(() => "<i></i>").join("")}<span></span></div>`;
      bar = slot.querySelector(".ob-progress");
    }
    bar.querySelectorAll("i").forEach((el, n) => { el.className = n < secAt ? "done" : n === secAt ? "now" : ""; });
    bar.querySelector("span").textContent = `${secAt + 1} of ${sections.length}`;
    bar.setAttribute("aria-valuenow", secAt + 1);
  }
  $(".ob-main").innerHTML = body;
  $(".ob-main").scrollTop = 0;
  $(".ob-foot").innerHTML = foot;
  if (ob.milestone) setTimeout(() => { burstFrom($(".ob-flame")); obEmbers($(".ob-flame"), 18); try { navigator.vibrate?.([15, 40, 15]); } catch { /* no vibration */ } }, 200);
  else if (ob.built && s.kind === "build" && !ob.celebrated) {
    ob.celebrated = true;
    setTimeout(() => burstFrom($(".ob-big")), 250);
  }
  if (s.kind === "ask" && OB_TYPED.includes(s.step.ask.type) && matchMedia("(pointer: fine)").matches) $("#ob-input")?.focus({ preventScroll: true });
}

// What a question shows when it's reached: their earlier answer, if they came back to it.
function obGo(id, dir = "fwd") {
  ob.at = id;
  const s = obScreens().find((x) => x.id === id);
  const a = s?.step?.ask;
  const had = a ? coachChat.answers[a.key] : undefined;
  ob.pick = a?.type === "many" ? (Array.isArray(had) ? [...had] : []) : a?.type === "one" && had !== undefined ? had : null;
  obDraw(true, dir);
}
function obStep(d) {
  const list = obScreens();
  const i = list.findIndex((x) => x.id === ob.at);
  return list[Math.min(list.length - 1, Math.max(0, i + d))];
}

// The screen's typed answer, or null with what's wrong shown.
function obRead(s) {
  const a = s.step.ask;
  const err = $("#ob-error");
  if (a.type === "text") return { v: $("#ob-input").value.replace(/\s+/g, " ").trim() };
  if (a.type === "height") {
    const cm = bodyUnit() === "lb"
      ? (Number($("#ob-input").value) * 12 + Number($("#ob-input2").value || 0)) * 2.54
      : Number($("#ob-input").value);
    if (!(cm >= 120 && cm <= 230)) return void (err.textContent = bodyUnit() === "lb" ? "Enter your height, like 5 ft 10 in." : "Enter your height in cm, like 178.");
    return { v: Math.round(cm * 10) / 10 };
  }
  const v = Number($("#ob-input").value);
  const min = typeof a.min === "function" ? a.min() : a.min;
  const max = typeof a.max === "function" ? a.max() : a.max;
  if (!Number.isFinite(v) || v < min || v > max || (a.whole && !Number.isInteger(v))) return void (err.textContent = `Enter a number from ${min} to ${max}.`);
  return { v };
}

function obAnswer(s, value) {
  const c = coachChat.answers;
  const key = s.step.ask.key;
  c[key] = value;
  if (key === "weekdays") delete c.split; // a different number of days needs a fresh split
  if (key === "schedule") {
    delete c.weekdays;
    delete c.split;
    if (value === "suggested") Object.assign(c, { weekdays: coachSuggest(c).weekdays, split: coachSuggest(c).split });
  }
  ob.built = null; // any plan built was for the old answers
  ob.celebrated = false;
  ob.error = "";
  if (ob.editing) {
    // Changing one answer: on to anything newly needed (more days to pick, say), then back to the list.
    const open = obScreens().find((x) => x.kind === "ask" && coachChat.answers[x.step.ask.key] === undefined);
    if (open) return obGo(open.id);
    ob.editing = false;
    ob.review = true;
    return obDraw(true);
  }
  const next = obStep(1);
  if (next.kind === "ask" && next.sec !== s.sec) {
    ob.milestone = { sec: s.sec, who: obWho(s), to: next.id }; // a section done: a moment before the next
    obDraw(true);
  } else obGo(next.id);
}

async function obBuild() {
  const c = coachChat?.answers;
  if (!ob || ob.building || !c) return;
  ob.building = true;
  ob.error = "";
  try {
    const { plan } = await api("coach/plans", {
      body: {
        answers: {
          goal: c.goal, experience: c.experience, weekdays: c.weekdays, split: c.split, minutes: c.minutes,
          equipment: c.equipment, limits: c.limits, care: c.care || [], note: c.note || "", restSec: c.rest === "auto" ? null : c.rest,
          age: c.age || (userGoals?.birthYear ? new Date().getFullYear() - userGoals.birthYear : null),
        },
      },
    });
    if (!ob) return;
    ob.built = plan;
    coachPlan = coachPlan?.status === "active" ? coachPlan : plan;
  } catch (e) {
    if (ob) ob.error = e.message || "Blaze couldn't build your plan just now.";
  }
  if (!ob) return;
  ob.building = false;
  if (ob.at === "build" && current?.view === "coach") obDraw();
}

function obLeave() {
  ob = null;
  coachChat = null;
  location.hash = "#/";
}

async function obStart(btn) {
  const c = coachChat.answers;
  btn.disabled = true;
  try {
    const { plan } = await api(`coach/plans/${ob.built.id}/start`, { body: {} });
    if (coachNeedsFood(c)) await coachSaveGoals(c);
    await coachSaveProfile(c, false);
    coachPlan = plan;
    if (user.squad) user.squad.trainingDays = plan.days.length;
    await loadLibrary(); // the plan's new exercises
    obLeave();
    squadBig({ moment: "blaze/plan", title: "Plan started!", icon: "fire" });
  } catch (e) {
    $("#ob-error").textContent = e.message;
    btn.disabled = false;
  }
}

async function obSaveLater(btn) {
  const c = coachChat.answers;
  btn.disabled = true;
  try {
    await coachSaveProfile(c, true);
    if (coachNeedsFood(c)) await coachSaveGoals(c);
    toast("Saved! Blaze will build your plan whenever you're ready.");
    obLeave();
  } catch (e) {
    $("#ob-error").textContent = e.message;
    btn.disabled = false;
  }
}

document.addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-ob]");
  if (!btn || !ob || !coachChat) return;
  const act = btn.dataset.ob;
  const s = obScreens().find((x) => x.id === ob.at);
  if (!s) return;
  if (act === "explore") return obLeave();
  if (act === "review") {
    ob.review = true;
    return obDraw(true);
  }
  if (act === "edit") {
    ob.review = false;
    ob.editing = true;
    return obGo(btn.dataset.id);
  }
  if (act === "review-done") {
    ob.review = false;
    ob.editing = false;
    return obGo("build"); // the plan if nothing changed, else Blaze rebuilds it
  }
  if (act === "milestone-go") {
    const to = ob.milestone?.to;
    ob.milestone = null;
    return to ? obGo(to) : obDraw(true);
  }
  if (act === "back") {
    ob.error = "";
    if (ob.review) { // back from the list to the plan
      ob.review = false;
      return obGo("build", "back");
    }
    if (ob.editing) { // back from changing one answer to the list
      ob.editing = false;
      ob.review = true;
      return obDraw(true, "back");
    }
    if (ob.milestone) { // back from the celebration to the answer that earned it
      ob.milestone = null;
      return obGo(ob.at, "back");
    }
    return obGo(obStep(-1).id, "back");
  }
  if (act === "retry") {
    ob.error = "";
    return obDraw();
  }
  if (act === "start") return obStart(btn);
  if (act === "save-later") return obSaveLater(btn);
  if (s.kind !== "ask") return act === "next" ? obGo(obStep(1).id) : undefined;
  const a = s.step.ask;
  const sync = () => {
    for (const b of document.querySelectorAll(".ob-opt")) {
      const v = JSON.parse(b.dataset.v);
      const on = a.type === "many" ? ob.pick.includes(v) : JSON.stringify(v) === JSON.stringify(ob.pick);
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on);
    }
    $(".ob-go").disabled = !obValid(s, ob.pick);
  };
  const say = (v, el) => {
    obSayShow(obSay(a.key, v, obWho(s)));
    obEmbers(el);
    burstFrom(el);
    try { navigator.vibrate?.(8); } catch { /* no vibration */ }
  };
  if (act === "pick") {
    ob.pick = JSON.parse(btn.dataset.v);
    sync();
    say(ob.pick, btn);
  } else if (act === "toggle") {
    const v = JSON.parse(btn.dataset.v);
    const picked = ob.pick || [];
    ob.pick = picked.includes(v) ? picked.filter((p) => p !== v) : a.max && picked.length >= a.max ? picked : [...picked, v];
    sync();
    if (a.key === "weekdays" && ob.pick.includes(v) && ob.pick.length >= 2) {
      const n = ob.pick.length;
      obSayShow(`${n} days. ${n >= 5 ? "Fired up!" : n >= 3 ? "Great rhythm!" : "Strong start!"}`);
      obEmbers(btn, 6);
    } else if (ob.pick.includes(v)) say(v, btn);
  } else if (act === "none") obAnswer(s, []);
  else if (act === "skip") obAnswer(s, "");
  else if (act === "next") {
    if (obValid(s, ob.pick) || OB_TYPED.includes(a.type)) burstFrom(btn); // a pop on the way out
    if (OB_TYPED.includes(a.type)) {
      const r = obRead(s);
      if (r) obAnswer(s, r.v);
    } else if (obValid(s, ob.pick)) {
      const order = a.type === "many" ? a.options(coachChat.answers).map((o) => o.id) : null;
      obAnswer(s, order ? [...ob.pick].sort((x, y) => order.indexOf(x) - order.indexOf(y)) : ob.pick);
    }
  }
});

// Enter sends a typed answer.
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter" || !ob || !ev.target.closest?.(".ob-card input")) return;
  ev.preventDefault();
  $(".ob-go")?.click();
});

// The home-screen dialog closed: if they saved it, the button turns into Continue.
document.addEventListener("close", (ev) => {
  if (ev.target.id === "install-dlg" && ob?.at === "install") obDraw();
}, true);
