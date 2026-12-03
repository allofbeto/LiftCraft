// Profile pictures, the squad zone (#/squad: friend codes, friends, and their activity), the trophy
// case on Progress, and Home's first button (today's workout, or a challenge at home or the gym).
// The server side is src/social.js.

let squadData = null; // the last /api/squad answer
let trophyData = null; // the last /api/trophies answer

/* ---------- profile pictures ---------- */

const initialsOf = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

// A round picture, or initials when there isn't one.
function avatarHtml(p, cls = "") {
  const name = p.name || `${p.firstName || ""} ${p.lastName || ""}`.trim();
  return p.avatarAt
    ? `<span class="avatar ${cls}"><img src="/api/avatar/${esc(p.id)}?v=${p.avatarAt}" alt="" loading="lazy" decoding="async"></span>`
    : `<span class="avatar ${cls} none" aria-hidden="true">${esc(initialsOf(name))}</span>`;
}

// Shrinks the picked photo to a 320px square (cropped to the middle) before it's uploaded.
async function squareImage(file) {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 320;
  canvas.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 320, 320);
  bmp.close?.();
  const webp = canvas.toDataURL("image/webp", 0.85);
  return webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.85); // Safari can't make WebP
}

document.addEventListener("change", async (ev) => {
  if (ev.target.id !== "avatar-file" || !ev.target.files?.[0]) return;
  const file = ev.target.files[0];
  ev.target.value = "";
  try {
    const data = await squareImage(file);
    const { avatarAt } = await api("avatar", { method: "PUT", body: { data } });
    user.avatarAt = avatarAt;
    toast("Looking good!");
    route();
  } catch (e) {
    toast(e.message || "That picture couldn't be used. Try another.", { error: true });
  }
});

/* ---------- the trophy case ---------- */

const MEDALS = ["", "Bronze", "Silver", "Gold", "Platinum", "Diamond"];
const TROPHY_ART = {
  workouts: "/squad/torch-excited.webp", streak: "/squad/torch-excited.webp", prs: "/squad/blaze-impressed.webp", level: "/squad/blaze-confident.webp",
  cardio: "/squad/spark-excited.webp", quests: "/squad/torch-excited.webp", guided: "/squad/blaze-confident.webp", challenge: "/squad/blaze-impressed.webp",
  brain: "/squad/ember-curious.webp", water: "/squad/sizzle-delighted.webp", squad: "/squad/spark-excited.webp",
};

async function loadTrophies({ celebrate = true } = {}) {
  try {
    trophyData = await api(`trophies?day=${localKey(new Date())}`);
    if (celebrate) for (const f of trophyData.fresh.slice(0, 2)) squadBig({ moment: "torch/trophy", title: `${MEDALS[Math.min(f.tier, 5)]} medal!`, value: f.label });
  } catch {
    /* the case just waits */
  }
  return trophyData;
}

function trophyCaseHtml() {
  if (!trophyData) return `<section class="trophy-case" id="trophy-case"><span class="skel skel-panel"></span></section>`;
  const list = trophyData.trophies;
  const earned = list.reduce((n, t) => n + t.tier, 0);
  const total = list.reduce((n, t) => n + t.tiers.length, 0);
  return `<section class="trophy-case" id="trophy-case">
    <header><h2>Trophy case</h2><span>${earned} of ${total} medals</span></header>
    <div class="trophy-grid">${list.map((t) => {
      const medal = MEDALS[Math.min(t.tier, 5)].toLowerCase() || "locked";
      const prev = t.tier ? t.tiers[t.tier - 1] : 0;
      const pct = t.next ? Math.min(100, ((t.value - prev) / (t.next - prev)) * 100) : 100;
      return `<button type="button" class="trophy ${medal}" data-medal="${esc(t.id)}" aria-label="${esc(t.tier ? t.label : t.name)}, ${t.tier ? MEDALS[Math.min(t.tier, 5)] : "locked"}. Open to spin it">
        <span class="trophy-medal"><img src="${TROPHY_ART[t.id]}" width="44" height="44" alt=""></span>
        <b>${esc(t.tier ? t.label : t.name)}</b>
        <small>${t.tier ? MEDALS[Math.min(t.tier, 5)] : "Locked"}${t.next ? ` · next ${esc(t.nextLabel)}` : " · maxed!"}</small>
        <span class="trophy-bar"><i style="width:${pct}%"></i></span>
      </button>`;
    }).join("")}</div>
  </section>`;
}

/* ---------- a medal up close: tap one, it grows, and it spins ---------- */
// A coin in CSS 3D: a front, a back and a stack of thin layers for the rim. Drag (or swipe) to spin
// it; let go and it keeps turning, then slows. It arrives with a spin of its own.

let medalSpin = null; // { ry, rx, vy, drag, raf }

function openMedal(id, from) {
  const t = trophyData?.trophies.find((x) => x.id === id);
  if (!t) return;
  const tier = Math.min(t.tier, 5);
  const medal = MEDALS[tier].toLowerCase() || "locked";
  const prev = t.tier ? t.tiers[t.tier - 1] : 0;
  const pct = t.next ? Math.min(100, ((t.value - prev) / (t.next - prev)) * 100) : 100;
  let dlg = $("#medal-dlg");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "medal-dlg";
    dlg.className = "medal-dlg";
    dlg.setAttribute("aria-label", "Medal");
    document.body.append(dlg);
    dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-medal-close]")) dlg.close(); });
    dlg.addEventListener("close", () => { cancelAnimationFrame(medalSpin?.raf); medalSpin = null; });
    // Arrow keys spin it too.
    dlg.addEventListener("keydown", (e) => {
      if (!medalSpin || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      medalSpin.intro = false;
      medalSpin.vy += e.key === "ArrowLeft" ? -12 : 12;
    });
  }
  const rim = Array.from({ length: 14 }, (_, k) => `<i style="--z:${k - 6.5}"></i>`).join("");
  dlg.innerHTML = `
    <div class="medal-view ${medal}">
      <button type="button" class="medal-x" data-medal-close aria-label="Close">✕</button>
      <div class="coin-stage" aria-hidden="true">
        <div class="coin">
          <div class="coin-rim">${rim}</div>
          <div class="coin-face coin-front">
            <span class="coin-ring"></span>
            <img src="${TROPHY_ART[t.id]}" width="150" height="150" alt="">
            <span class="coin-tier">${t.tier ? MEDALS[tier] : "Locked"}</span>
            <span class="coin-shine"></span>
          </div>
          <div class="coin-face coin-back">
            <span class="coin-ring"></span>
            <div class="coin-engrave">
              <small>TorchRep</small>
              <b>${esc(t.tier ? t.label : t.name)}</b>
              <span class="coin-dots">${[1, 2, 3, 4, 5].slice(0, t.tiers.length).map((n) => `<i class="${n <= t.tier ? `on m${n}` : ""}"></i>`).join("")}</span>
              <small>${t.tier ? `${MEDALS[tier]} medal` : "Not earned yet"}</small>
            </div>
            <span class="coin-shine"></span>
          </div>
        </div>
      </div>
      <p class="medal-hint">Drag to spin it</p>
      <h2>${esc(t.tier ? t.label : t.name)}</h2>
      <p class="medal-sub">${t.tier ? `${MEDALS[tier]} · ${esc(t.name)}` : `Locked · ${esc(t.name)}`}</p>
      <div class="medal-next">
        <span class="trophy-bar"><i style="width:${pct}%"></i></span>
        <small>${t.next ? `Next: ${esc(t.nextLabel)}${t.tier < 5 && t.tiers.length > t.tier ? ` for ${MEDALS[Math.min(t.tier + 1, 5)]}` : ""}` : "Maxed out. Legend!"}</small>
      </div>
    </div>`;
  // Grow out of the medal that was tapped.
  const view = dlg.querySelector(".medal-view");
  const r = from?.getBoundingClientRect();
  if (r) {
    view.style.setProperty("--from-x", `${r.left + r.width / 2 - innerWidth / 2}px`);
    view.style.setProperty("--from-y", `${r.top + r.height / 2 - innerHeight / 2}px`);
  }
  dlg.showModal();
  startMedalSpin(dlg.querySelector(".coin-stage"), dlg.querySelector(".coin"));
}

function startMedalSpin(stage, coin) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const st = (medalSpin = { ry: reduce ? 0 : -720, rx: 0, vy: 0, drag: false, intro: !reduce, lastX: 0, lastY: 0, lastT: 0, raf: 0 });
  const draw = () => {
    coin.style.setProperty("--ry", `${st.ry}deg`);
    coin.style.setProperty("--rx", `${st.rx}deg`);
    // The light catches the face as it turns.
    const a = (((st.ry % 360) + 360) % 360) * (Math.PI / 180);
    coin.style.setProperty("--shine", `${50 + Math.sin(a) * 60}%`);
  };
  const step = () => {
    if (!st.drag) {
      if (st.intro) {
        st.ry += (0 - st.ry) * 0.06; // the arrival spin settles face up
        if (Math.abs(st.ry) < 0.5) { st.ry = 0; st.intro = false; }
      } else {
        st.ry += st.vy;
        st.vy *= 0.96;
        if (Math.abs(st.vy) < 0.05) st.vy = 0;
        st.rx += (0 - st.rx) * 0.08;
      }
    }
    draw();
    st.raf = requestAnimationFrame(step);
  };
  stage.parentElement.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    st.drag = true;
    st.intro = false;
    st.vy = 0;
    st.lastX = e.clientX;
    st.lastY = e.clientY;
    st.lastT = performance.now();
    stage.parentElement.setPointerCapture(e.pointerId);
    stage.classList.add("grab");
  });
  stage.parentElement.addEventListener("pointermove", (e) => {
    if (!st.drag) return;
    const now = performance.now();
    const dx = e.clientX - st.lastX;
    st.ry += dx * 0.8;
    st.rx = Math.max(-30, Math.min(30, st.rx - (e.clientY - st.lastY) * 0.4));
    st.vy = (dx * 0.8) / Math.max(1, (now - st.lastT) / 16.7); // degrees per frame, for the fling
    st.lastX = e.clientX;
    st.lastY = e.clientY;
    st.lastT = now;
  });
  const up = () => {
    if (!st.drag) return;
    st.drag = false;
    st.vy = Math.max(-40, Math.min(40, st.vy));
    stage.classList.remove("grab");
    if (Math.abs(st.vy) > 8) try { navigator.vibrate?.(10); } catch { /* no vibration */ }
  };
  stage.parentElement.addEventListener("pointerup", up);
  stage.parentElement.addEventListener("pointercancel", up);
  step();
}

document.addEventListener("click", (e) => {
  const m = e.target.closest("[data-medal]");
  if (m) openMedal(m.dataset.medal, m.querySelector(".trophy-medal") || m);
});

/* ---------- the squad zone ---------- */

async function renderSquad() {
  app.innerHTML = `${topbar("", { back: "#/progress", returns: true })}<header class="page-head"><h1>Your squad</h1></header><span class="skel skel-panel"></span>`.trim();
  try {
    squadData = await api("squad");
  } catch (e) {
    app.innerHTML = `${topbar("", { back: "#/progress", returns: true })}${emptyHero("The squad couldn't load. Check your connection and try again.", "torch-confused")}`;
    return;
  }
  if (current?.view !== "squad") return;
  drawSquad();
  // Opened from a friend's invite link (#/squad/add/K7M2XQ): offer to add them.
  const invite = location.hash.match(/^#\/squad\/add\/([A-Za-z0-9]{6})$/)?.[1]?.toUpperCase();
  if (invite) {
    history.replaceState(history.state, "", "#/squad");
    if (invite === squadData.code) return toast("That's your own invite. Send it to a friend!");
    if (await askConfirm({ title: "Add to your squad?", message: `Your friend invited you with code ${invite}. Add them so you can see each other's workouts and cheer each other on.`, confirmLabel: "Add friend" })) {
      $("#sq-code").value = invite;
      $("#sq-code").closest("form").requestSubmit();
    }
  }
}

function feedText(i) {
  const d = i.data;
  if (i.kind === "trophy") return { icon: ico("medal"), text: `earned <b>${esc(d.label)}</b>` };
  if (i.kind === "level") return { icon: ico("star"), text: `reached <b>Level ${d.level}</b>: ${esc(d.title)}` };
  if (i.kind === "workout") {
    return { icon: d.challenge ? ico("bolt") : ico("fire"), text: `${d.challenge ? "crushed the" : "finished"} <b>${esc(d.title)}</b>`,
      meta: [`${d.exercises} exercise${d.exercises === 1 ? "" : "s"}`, `${d.sets} set${d.sets === 1 ? "" : "s"}`, d.minutes ? `${d.minutes} min` : ""].filter(Boolean).join(" · ") };
  }
  return { icon: ico("muscle"), text: `trained ${esc(whenText(d.day).toLowerCase())}`,
    meta: [`${d.exercises} exercise${d.exercises === 1 ? "" : "s"}`, d.sets ? `${d.sets} entr${d.sets === 1 ? "y" : "ies"}` : "", d.minutes ? `${d.minutes} min cardio` : ""].filter(Boolean).join(" · ") };
}

function drawSquad() {
  const s = squadData;
  const ago = (ms) => {
    const m = Math.round((Date.now() - ms) / 60000);
    return m < 60 ? `${Math.max(1, m)}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
  };
  app.innerHTML = `
    ${topbar("", { back: "#/progress", returns: true })}
    <header class="page-head"><h1>Your squad</h1><p>Train together: see each other's workouts, milestones and medals, and cheer them on.</p></header>
    <section class="sq-code">
      <div><span class="duo-kicker">Your friend code</span><b class="sq-code-v" aria-label="${esc(s.code.split("").join(" "))}">${esc(s.code)}</b></div>
      <button type="button" class="sess-btn primary" data-social="share-code">Share</button>
    </section>
    <form class="sq-add" data-social-form="add">
      <input id="sq-code" maxlength="7" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Friend's code, like K7M2QX" aria-label="Friend's code">
      <button class="primary" type="submit">Add</button>
    </form>
    <p class="error" id="sq-error" role="alert"></p>
    <h2 class="duo-h2">Friends${s.friends.length ? ` <span class="sec-count">${s.friends.length}</span>` : ""}</h2>
    ${s.friends.length
      ? `<div class="sq-friends">${s.friends.map((f) => `<div class="sq-friend">
          ${avatarHtml(f)}
          <span class="sq-friend-main"><b>${esc(f.name)}</b><small>Level ${f.level}${f.lastDay ? ` · trained ${esc(whenText(f.lastDay).toLowerCase())}` : ""}</small></span>
          <button type="button" class="icon-btn" data-social="remove" data-id="${esc(f.id)}" data-name="${esc(f.name)}" aria-label="Remove ${esc(f.name)}">✕</button>
        </div>`).join("")}</div>`
      : `<div class="exl-empty">${idleSprite("spark", { small: true, cls: "exl-empty-art" })}<p><b>No friends yet.</b> Share your code, or add a friend's above.</p></div>`}
    <h2 class="duo-h2">Activity</h2>
    ${s.feed.length
      ? `<div class="sq-feed">${s.feed.map((i) => {
          const t = feedText(i);
          return `<div class="sq-item">
            ${avatarHtml(i.who)}
            <div class="sq-item-main"><p><b>${i.who.me ? "You" : esc(i.who.name)}</b> ${t.text} <span aria-hidden="true">${t.icon}</span></p>
              ${t.meta ? `<small>${esc(t.meta)}</small>` : ""}<small class="sq-ago">${ago(i.at)} ago</small></div>
            <button type="button" class="sq-cheer${i.cheered ? " on" : ""}" data-social="cheer" data-item="${esc(i.key)}" aria-pressed="${i.cheered}"
              aria-label="Cheer${i.cheers ? `, ${i.cheers} so far` : ""}">${ico("fire")}<span>${i.cheers || ""}</span></button>
          </div>`;
        }).join("")}</div>`
      : `<p class="muted">Workouts, level-ups and medals from you and your friends show up here.</p>`}`;
}

document.addEventListener("click", async (ev) => {
  const btn = ev.target.closest("[data-social]");
  if (!btn) return;
  const act = btn.dataset.social;
  if (act === "share-code") {
    location.hash = "#/share/code"; // an invite card for TikTok, Instagram, Facebook or a chat
  } else if (act === "remove") {
    if (!(await askConfirm({ title: `Remove ${btn.dataset.name}?`, message: "You'll stop seeing each other's activity. You can add each other again with your codes.", confirmLabel: "Remove" }))) return;
    await api(`squad/friends/${btn.dataset.id}`, { method: "DELETE" });
    renderSquad();
  } else if (act === "cheer") {
    btn.classList.toggle("on");
    try {
      const r = await api("squad/cheer", { body: { item: btn.dataset.item } });
      btn.classList.toggle("on", r.cheered);
      btn.setAttribute("aria-pressed", r.cheered);
      btn.querySelector("span").textContent = r.cheers || "";
      if (r.cheered) burstFrom(btn);
    } catch {
      btn.classList.toggle("on");
    }
  } else if (act === "remove-avatar") {
    await api("avatar", { method: "DELETE" });
    user.avatarAt = 0;
    route();
  }
});

document.addEventListener("submit", async (ev) => {
  if (ev.target.dataset?.socialForm !== "add") return;
  ev.preventDefault();
  const err = $("#sq-error");
  err.textContent = "";
  const code = $("#sq-code").value;
  try {
    const { friend } = await api("squad/friends", { body: { code } });
    squadBig({ moment: "spark/friend", title: `${friend.name} joined your squad!`, value: "" });
    renderSquad();
    loadTrophies(); // the Squad trophy
  } catch (e) {
    err.textContent = e.message;
  }
});

/* ---------- Home's first button, and the challenge ---------- */

// Today's planned workout, the one going, or a challenge.
function homeFirstButtonHtml(last) {
  if (session) return sessionHomeHtml();
  const plan = activePlan();
  const day = plan?.days.find((d) => d.weekday === new Date().getDay());
  const today = localKey(new Date());
  const left = day ? day.exercises.filter((e) => exercises.find((x) => x.id === e.exerciseId)?.lastDay !== today).length : 0;
  // Without a plan, a folder scheduled for today is today's workout.
  const folder = !plan ? folders.find((f) => f.weekdays?.includes(new Date().getDay()) && exercises.some((x) => x.folderId === f.id && x.lastDay !== today)) : null;
  const main = day && left
    ? `<button class="duo-btn duo-btn-go duo-continue" data-sess="start-plan"><span class="k">Start today's workout</span><span class="v">${esc(day.name)}</span></button>`
    : folder
    ? `<button class="duo-btn duo-btn-go duo-continue" data-sess="start-folder" data-id="${folder.id}"><span class="k">Start today's workout</span><span class="v">${esc(folder.name)}</span></button>`
    : `<button class="duo-btn duo-btn-go duo-continue" data-social="challenge-ask"><span class="k">${day ? "Plan done! Want more?" : "Today's challenge"}</span><span class="v">Take on a challenge</span></button>`;
  const also = last && !(day && left) && !folder ? `<button class="duo-link home-also" data-go="#/exercise/${last.id}">or continue ${esc(last.name)}</button>` : "";
  return main + also;
}

function askChallenge() {
  const dlg = restDialog();
  dlg.innerHTML = `
    <div class="rest-card challenge">
      <button type="button" class="rest-hide" data-sess="hide" aria-label="Close">Close</button>
      <div class="rest-head">${idleSprite("blaze", { cls: "finish-art" })}</div>
      <p class="rest-k">Today's challenge</p>
      <h2>Where are you training?</h2>
      <p class="rest-sub">Five exercises, 3 sets each, with a rest timer. It changes every day.</p>
      <div class="ch-where">
        <button type="button" class="ch-opt" data-social="challenge" data-where="home"><span aria-hidden="true">${ico("house")}</span><b>At home</b><small>No equipment</small></button>
        <button type="button" class="ch-opt" data-social="challenge" data-where="gym"><span aria-hidden="true">${ico("dumbbell")}</span><b>At the gym</b><small>Machines and dumbbells</small></button>
      </div>
    </div>`;
  openSessDialog(dlg);
}

document.addEventListener("click", async (ev) => {
  const btn = ev.target.closest('[data-social="challenge-ask"], [data-social="challenge"]');
  if (!btn) return;
  if (btn.dataset.social === "challenge-ask") return askChallenge();
  btn.disabled = true;
  try {
    const { challenge } = await api("challenge", { body: { where: btn.dataset.where, day: localKey(new Date()) } });
    await loadLibrary(); // the challenge's exercises, if they're new
    closeRest(false);
    startSession(challenge.title, challenge.items.map((i) => ({ ...i, kind: exercises.find((x) => x.id === i.id)?.kind || "strength" })), { challenge: true });
  } catch (e) {
    btn.disabled = false;
    toast(e.message, { error: true });
  }
});
