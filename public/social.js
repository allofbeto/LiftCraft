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
  app.innerHTML = `${closeBar()}<header class="page-head"><h1>Your squad</h1></header><span class="skel skel-panel"></span>`.trim();
  try {
    squadData = await api("squad");
  } catch (e) {
    app.innerHTML = `${closeBar()}${emptyHero("The squad couldn't load. Check your connection and try again.", "torch-confused")}`;
    return;
  }
  if (current?.view !== "squad") return;
  if (location.hash.startsWith("#/squad/add/")) squadTab = "add";
  drawSquad();
  showSquadNews(0);
  if (!user.viewAs) api("squad/seen", { method: "POST", body: {} }).catch(() => {});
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

const squadAgo = (ms) => {
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 60 ? `${Math.max(1, m)}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};

/* ---------- reactions ---------- */

// Each has its own color and its own way of going off. src/social.js has the same names.
const EMOTES = {
  fire: { label: "Fire", color: "#ff7a00" },
  muscle: { label: "Strong", color: "#ffb020" },
  party: { label: "Party", color: "#ce82ff" },
  trophy: { label: "Champion", color: "#ffd000" },
  bolt: { label: "Beast", color: "#1cb0f6" },
  star: { label: "Star", color: "#ff7ac6" },
};

const emoteButtons = (i) => Object.entries(EMOTES).map(([name, e]) => {
  const n = i.reactions?.[name] || 0;
  return `<button type="button" class="sq-emote${i.mine === name ? " on" : ""}${n ? " has" : ""}" style="--em:${e.color}" data-social="react" data-emote="${name}"
    aria-pressed="${i.mine === name}" aria-label="${e.label}${n ? `, ${n}` : ""}">${ico(name)}<span>${n || ""}</span></button>`;
}).join("");

// My reaction goes on, moves or comes off, before the server answers.
function withReaction(i, name) {
  const reactions = { ...i.reactions };
  if (i.mine) reactions[i.mine] = Math.max(0, (reactions[i.mine] || 0) - 1);
  const mine = i.mine === name ? null : name;
  if (mine) reactions[mine] = (reactions[mine] || 0) + 1;
  return { reactions, mine };
}

const CHEER_EVERY_MS = 5000; // the server holds everyone to this too
let cheeredAt = 0;

async function react(btn) {
  const row = btn.closest(".sq-emotes");
  const item = squadData?.feed.find((i) => i.key === row.dataset.item);
  const name = btn.dataset.emote;
  if (!item || row.dataset.busy) return;
  if (item.mine !== name) { // taking one back is never held up
    const left = CHEER_EVERY_MS - (Date.now() - cheeredAt);
    if (left > 0) return toast(`One reaction every 5 seconds. ${Math.ceil(left / 1000)}s to go.`);
    cheeredAt = Date.now();
  }
  row.dataset.busy = "1";
  const before = { reactions: item.reactions, mine: item.mine };
  const show = (state) => {
    Object.assign(item, state);
    for (const b of row.children) {
      const n = item.reactions?.[b.dataset.emote] || 0;
      const on = item.mine === b.dataset.emote;
      b.classList.toggle("on", on);
      b.classList.toggle("has", !!n);
      b.setAttribute("aria-pressed", on);
      b.setAttribute("aria-label", `${EMOTES[b.dataset.emote].label}${n ? `, ${n}` : ""}`);
      b.querySelector("span").textContent = n || "";
    }
  };
  show(withReaction(item, name));
  if (item.mine) emoteShow(name, btn);
  try {
    const r = await api("squad/cheer", { body: { item: item.key, emote: name } });
    show({ reactions: r.reactions, mine: r.mine });
  } catch (e) {
    show(before);
    toast(e.message || "That didn't send. Try again.", { error: true });
  } finally {
    delete row.dataset.busy;
  }
}

// The fireworks: the emote slams onto the post, a ring goes out, and a swarm of little ones flies
// off in a way of its own.
function emoteShow(name, btn) {
  try { navigator.vibrate?.(name === "bolt" ? [40, 30, 60] : 25); } catch { /* no vibration */ }
  if (!motionOK()) return;
  const post = btn.closest(".sq-post");
  const from = btn.getBoundingClientRect();
  const card = post.getBoundingClientRect();
  const x = from.left + from.width / 2;
  const y = from.top + from.height / 2;
  const cx = card.left + card.width / 2;
  const cy = card.top + card.height / 2;
  const { color } = EMOTES[name];
  const layer = document.createElement("div");
  layer.className = "emote-fx";
  layer.setAttribute("aria-hidden", "true");
  layer.style.setProperty("--em", color);
  document.body.append(layer);
  const done = [];
  const fly = (html, cls, left, top, frames, opts) => {
    const el = document.createElement("i");
    el.className = cls;
    el.innerHTML = html;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    layer.append(el);
    done.push(el.animate(frames, { fill: "both", easing: EASE_OUT, ...opts }).finished);
  };
  const at = (dx, dy, scale = 1, turn = 0) => `translate(-50%,-50%) translate(${dx}px,${dy}px) scale(${scale}) rotate(${turn}deg)`;
  const rand = (a, b) => a + Math.random() * (b - a);

  btn.animate([{ transform: "scale(1)" }, { transform: "scale(1.45) rotate(-10deg)" }, { transform: "scale(.9) rotate(6deg)" }, { transform: "scale(1)" }], { duration: 520, easing: EASE_OUT });

  // The big one.
  fly(ico(name), "fx-big", cx, cy, [
    { transform: at(x - cx, y - cy, 0.2, -30), opacity: 0 },
    { transform: at(0, -10, 1.35, 8), opacity: 1, offset: 0.3 },
    { transform: at(0, 0, 0.95, -4), opacity: 1, offset: 0.45 },
    { transform: at(0, 0, 1.05), opacity: 1, offset: 0.72 },
    { transform: at(0, -60, 0.6), opacity: 0 },
  ], { duration: 1100, easing: "linear" });
  for (const delay of [250, 400]) {
    fly("", "fx-ring", cx, cy, [{ transform: at(0, 0, 0.2), opacity: 0.9 }, { transform: at(0, 0, 3.2), opacity: 0 }], { duration: 600, delay });
  }

  const swarm = {
    // Flames and cups of gold: up and away, or raining down.
    fire: () => [x + rand(-70, 70), y, [{ transform: at(0, 0, 0.4), opacity: 1 }, { transform: at(rand(-20, 20), rand(-110, -60), 1.3), opacity: 1, offset: 0.55 }, { transform: at(rand(-30, 30), rand(-240, -110), rand(0.9, 1.4), rand(-25, 25)), opacity: 0 }]],
    trophy: () => [rand(card.left + 20, card.right - 20), card.top - 30, [{ transform: at(0, -30, 0.7), opacity: 0 }, { transform: at(0, 40, 1, rand(-30, 30)), opacity: 1, offset: 0.3 }, { transform: at(rand(-20, 20), card.height + 30, 0.9, rand(-90, 90)), opacity: 0 }]],
    // Flexes: pumping outwards.
    muscle: (i) => {
      const a = (i / 14) * Math.PI * 2;
      const dx = Math.cos(a) * 120;
      const dy = Math.sin(a) * 90;
      return [x, y, [{ transform: at(0, 0, 0.2), opacity: 1 }, { transform: at(dx * 0.5, dy * 0.5, 1.4), opacity: 1, offset: 0.35 }, { transform: at(dx * 0.7, dy * 0.7, 0.8), opacity: 1, offset: 0.6 }, { transform: at(dx, dy, 1.1), opacity: 0 }]];
    },
    // Party: shot up, then drifting down.
    party: () => {
      const dx = rand(-150, 150);
      const up = rand(-220, -90);
      return [x, y, [{ transform: at(0, 0, 0.4), opacity: 1 }, { transform: at(dx * 0.7, up, 1.1, rand(-180, 180)), opacity: 1, offset: 0.45 }, { transform: at(dx, up + 160, 0.8, rand(-360, 360)), opacity: 0 }]];
    },
    // Lightning: strikes down across the post.
    bolt: () => {
      const left = rand(card.left + 20, card.right - 20);
      return [left, card.top, [{ transform: at(0, -80, 1.6), opacity: 0 }, { transform: at(0, card.height * 0.5, 1.2), opacity: 1, offset: 0.25 }, { transform: at(0, card.height * 0.5, 1.4), opacity: 0.2, offset: 0.45 }, { transform: at(0, card.height * 0.55, 1.2), opacity: 1, offset: 0.65 }, { transform: at(0, card.height, 0.6), opacity: 0 }]];
    },
    // Stars: popping up all over the post and twinkling.
    star: () => [rand(card.left + 20, card.right - 20), rand(card.top, card.bottom), [{ transform: at(0, 0, 0), opacity: 0 }, { transform: at(0, -8, 1.3, 40), opacity: 1, offset: 0.35 }, { transform: at(0, -14, 0.6, 80), opacity: 0.5, offset: 0.6 }, { transform: at(0, -20, 1.1, 120), opacity: 1, offset: 0.8 }, { transform: at(0, -26, 0, 160), opacity: 0 }]],
  }[name];
  for (let i = 0; i < 14; i++) {
    const [left, top, frames] = swarm(i);
    fly(ico(name), "fx-bit", left, top, frames, { duration: rand(1000, 1450), delay: rand(0, 220), easing: "cubic-bezier(.3,.4,.6,1)" });
  }
  // Confetti or sparks in its color.
  for (let i = 0; i < 24; i++) {
    const a = rand(0, Math.PI * 2);
    const reach = rand(60, 170);
    fly("", "fx-dot", cx, cy, [{ transform: at(0, 0, 1), opacity: 1 }, { transform: at(Math.cos(a) * reach, Math.sin(a) * reach + 40, 0.2, rand(-300, 300)), opacity: 0 }], { duration: rand(550, 950), delay: 280 });
  }

  // The post feels it: a glow, and a shake for the heavy hitters.
  const heavy = name === "bolt" || name === "muscle";
  post.animate([
    { boxShadow: `0 0 0 0 ${color}`, transform: "none" },
    { boxShadow: `0 0 0 4px ${color}, 0 0 36px ${color}`, transform: heavy ? "translateX(-7px) rotate(-1deg)" : "scale(1.025)", offset: 0.25 },
    { transform: heavy ? "translateX(6px) rotate(1deg)" : "scale(.995)", offset: 0.45 },
    { transform: heavy ? "translateX(-3px)" : "none", offset: 0.65 },
    { boxShadow: `0 0 0 0 ${color}`, transform: "none" },
  ], { duration: 700, delay: 260 });
  if (name === "bolt") fly("", "fx-flash", 0, 0, [{ opacity: 0 }, { opacity: 0.45, offset: 0.2 }, { opacity: 0, offset: 0.4 }, { opacity: 0.3, offset: 0.6 }, { opacity: 0 }], { duration: 500, delay: 250 });

  Promise.allSettled(done).then(() => layer.remove());
}

/* ---------- what's new from friends ---------- */

let squadNewsCount = 0; // friends with something you haven't seen

// A number on the squad button and on Progress's squad card. Kept as a style on the page, so it
// stays put when those are redrawn.
function showSquadNews(n) {
  squadNewsCount = n;
  document.body.classList.toggle("squad-news", n > 0);
  document.body.style.setProperty("--squad-news", `"${n > 99 ? "99+" : n}"`);
  document.querySelector(".duo-squad")?.setAttribute("aria-label", n ? `Your squad, ${n} new` : "Your squad");
}

/* ---------- support from friends ---------- */
// When a friend reacts to something of yours, their emote becomes the app's wallpaper for a few
// seconds: it plays behind the page, so nothing you're doing is covered. However many arrive at once, they're gathered
// by emote ("Sam F. and 11 others") and at most one plays every 5 seconds.

const SUPPORT_EVERY_MS = 5000;
const supportQueue = new Map(); // emote -> names waiting to be shown
let supportBusy = false;
let supportChecking = false;

async function checkSupport() {
  if (!user || user.viewAs || document.hidden || supportChecking) return;
  supportChecking = true;
  const me = user.id;
  const key = `torchrep-support-seen:${me}`;
  try {
    let since = 0;
    try { since = Number(localStorage.getItem(key)) || 0; } catch { /* storage blocked */ }
    const r = await api(`squad/inbox?since=${since || Date.now() - 864e5}`);
    if (user?.id !== me) return; // signed out meanwhile
    try { localStorage.setItem(key, String(r.now)); } catch { /* shown again next time */ }
    showSquadNews(current?.view === "squad" ? 0 : r.news || 0);
    for (const { emote, name } of r.reactions) {
      if (!EMOTES[emote]) continue;
      if (!supportQueue.has(emote)) supportQueue.set(emote, new Set());
      supportQueue.get(emote).add(name);
    }
    playSupport();
  } catch {
    /* next time */
  } finally {
    supportChecking = false;
  }
}

function playSupport() {
  if (supportBusy || !supportQueue.size || !user || document.hidden) return;
  // A full-screen pop-up would hide the wallpaper, so it waits until that's closed.
  if (document.querySelector("dialog[open], .exd-screen:not([hidden])")) {
    supportBusy = true;
    return void setTimeout(() => { supportBusy = false; playSupport(); }, 2000);
  }
  const [emote, names] = [...supportQueue].sort((a, b) => b[1].size - a[1].size)[0];
  supportQueue.delete(emote);
  supportBusy = true;
  showSupport(emote, [...names]);
  setTimeout(() => {
    supportBusy = false;
    playSupport();
  }, SUPPORT_EVERY_MS);
}

function showSupport(emote, names) {
  const who = names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} and ${names.length - 1} others`;
  const el = document.createElement("div");
  el.className = "support";
  el.setAttribute("role", "status");
  el.style.setProperty("--em", EMOTES[emote].color);
  // A scatter, not a pattern: each icon has its own size, spot, tilt, see-through-ness, speed and start, drifting up through the screen.
  const rnd = (lo, hi) => lo + Math.random() * (hi - lo);
  const tiles = Array.from({ length: 44 }, () => {
    const big = Math.random() < 0.18;
    const size = big ? rnd(54, 84) : rnd(22, 48);
    const style = `--x:${rnd(-4, 98).toFixed(1)}%;--s:${size.toFixed(0)}px;--r0:${rnd(-40, 40).toFixed(0)}deg;--r1:${rnd(-75, 75).toFixed(0)}deg;--dx:${rnd(-60, 60).toFixed(0)}px;--o:${(big ? rnd(.22, .36) : rnd(.3, .62)).toFixed(2)};--d:${rnd(3, 3.8).toFixed(2)}s;--w:${rnd(0, 0.9).toFixed(2)}s;--b:${big ? 0 : rnd(0, 1.4).toFixed(1)}px`;
    return `<i style="${style}">${ico(emote)}</i>`;
  }).join("");
  const msg = `<p><b>${esc(who)}</b> ${names.length === 1 ? "is" : "are"} cheering you on!</p>`;
  const roof = document.querySelector(".jr-roof .roof-art");
  if (roof && !current?.view) {
    // Home: the rooftop is a full picture, so the wallpaper can't sit behind it. The icons float in the sky: in front of it, behind the
    // fireworks, the city and the pergola. The message rides above the page instead.
    el.classList.add("on-roof");
    el.innerHTML = `<div class="support-tiles scatter" aria-hidden="true">${tiles}</div>`;
    roof.insertBefore(el, roof.querySelector(".roof-col"));
    const note = document.createElement("div");
    note.className = "support support-note";
    note.setAttribute("role", "status");
    note.innerHTML = msg;
    document.body.append(note);
    setTimeout(() => note.remove(), 4800);
  } else {
    el.innerHTML = `<div class="support-tiles scatter" aria-hidden="true">${tiles}</div>${msg}`;
    document.body.append(el);
  }
  try { navigator.vibrate?.([20, 60, 20]); } catch { /* no vibration */ }
  setTimeout(() => el.remove(), 4800);
}

setInterval(checkSupport, 30_000);
setTimeout(checkSupport, 3000); // once signed in
document.addEventListener("visibilitychange", () => !document.hidden && checkSupport());

// The feed, split into Today, Yesterday and Earlier.
function squadFeedHtml(s) {
  if (!s.feed.length) {
    return `<div class="exl-empty">${idleSprite("spark", { small: true, cls: "exl-empty-art" })}<p><b>Quiet in here.</b> Workouts, level-ups and medals from you and your friends show up here.</p></div>
      ${s.friends.length ? "" : `<button type="button" class="sess-btn primary sq-wide" data-sq-tab="add">Add a friend</button>`}`;
  }
  const today = localKey(new Date());
  const yesterday = localKey(new Date(Date.now() - 864e5));
  const groups = new Map();
  for (const i of s.feed) {
    const day = localKey(new Date(i.at));
    const label = day === today ? "Today" : day === yesterday ? "Yesterday" : "Earlier";
    groups.set(label, [...(groups.get(label) || []), i]);
  }
  return [...groups].map(([label, items]) => `<h2 class="duo-h2">${label}</h2><div class="sq-feed">${items.map((i) => {
    const t = feedText(i);
    const name = i.who.me ? "You" : esc(i.who.name);
    return `<article class="sq-post${i.who.me ? " me" : ""}">
      <header>${avatarHtml(i.who)}<span><b>${name}</b><small>${squadAgo(i.at)} ago</small></span></header>
      <p><span class="sq-post-icon" aria-hidden="true">${t.icon}</span><span>${name} ${t.text}</span></p>
      ${t.meta ? `<div class="sq-stats">${t.meta.split(" · ").map((m) => `<span>${esc(m)}</span>`).join("")}</div>` : ""}
      <div class="sq-emotes" role="group" aria-label="React" data-item="${esc(i.key)}">${emoteButtons(i)}</div>
    </article>`;
  }).join("")}</div>`).join("");
}

// Friends, whoever trained most recently first.
function squadFriendsHtml(s) {
  if (!s.friends.length) {
    return `<div class="exl-empty">${idleSprite("spark", { small: true, cls: "exl-empty-art" })}<p><b>No friends yet.</b> Swap friend codes to train together.</p></div>
      <button type="button" class="sess-btn primary sq-wide" data-sq-tab="add">Add a friend</button>`;
  }
  const today = localKey(new Date());
  const list = [...s.friends].sort((a, b) => (b.lastDay || "").localeCompare(a.lastDay || "") || a.name.localeCompare(b.name));
  return `<div class="sq-friends">${list.map((f) => `<button type="button" class="sq-friend" data-social="friend" data-id="${esc(f.id)}">
      ${avatarHtml(f)}
      <span class="sq-friend-main"><b>${esc(f.name)}</b>
        <small${f.lastDay === today ? ` class="sq-on"` : ""}>${f.lastDay ? `Trained ${esc(whenText(f.lastDay).toLowerCase())}` : "No workouts yet"}</small></span>
      <span class="sq-level">Lv ${f.level}</span>
      <span class="item-chev" aria-hidden="true">${CHEVRON}</span>
    </button>`).join("")}</div>`;
}

function squadAddHtml(s) {
  return `
    <section class="sq-code">
      <span class="duo-kicker">Your friend code</span>
      <b class="sq-code-v" aria-label="${esc(s.code.split("").join(" "))}">${esc(s.code)}</b>
      <div class="sq-code-actions">
        <button type="button" class="sess-btn" data-social="copy-code">Copy</button>
        <button type="button" class="sess-btn primary" data-social="share-code">Share invite</button>
      </div>
    </section>
    <h2 class="duo-h2">Have a friend's code?</h2>
    <form class="sq-add" data-social-form="add">
      <input id="sq-code" maxlength="7" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Like K7M2QX" aria-label="Friend's code">
      <button class="primary" type="submit">Add</button>
    </form>
    <p class="error" id="sq-error" role="alert"></p>
    <p class="muted sq-note">Adding a code connects you both: you'll see each other's workouts and milestones.</p>`;
}

/* A friend up close, in a sheet: how much they've trained, their medals and their latest. */
async function openFriend(id) {
  const f = squadData?.friends.find((x) => x.id === id);
  if (!f) return;
  let dlg = $("#friend-dlg");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "friend-dlg";
    dlg.setAttribute("aria-labelledby", "friend-name");
    document.body.append(dlg);
    dlg.addEventListener("click", (e) => {
      const r = dlg.getBoundingClientRect();
      const outside = e.target === dlg && (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right);
      if (outside || e.target.closest("[data-friend-close]")) dlg.close();
    });
    window.addEventListener("hashchange", () => dlg.close());
  }
  dlg.dataset.id = id;
  const recent = squadData.feed.filter((i) => i.who.id === id).slice(0, 4);
  dlg.innerHTML = `
    <header class="fr-head">
      ${avatarHtml(f)}
      <span><h3 id="friend-name">${esc(f.name)}</h3><small>Level ${f.level}${f.lastDay ? ` · trained ${esc(whenText(f.lastDay).toLowerCase())}` : ""}</small></span>
      <button type="button" class="icon-btn" data-friend-close aria-label="Close">✕</button>
    </header>
    <div class="fr-body"><span class="skel skel-panel"></span></div>
    ${recent.length ? `<h4 class="fr-h">Lately</h4><ul class="fr-recent">${recent.map((i) => {
      const t = feedText(i);
      return `<li><span aria-hidden="true">${t.icon}</span><span>${t.text.replace(/^./, (c) => c.toUpperCase())}${t.meta ? `<small>${esc(t.meta)}</small>` : ""}</span><small>${squadAgo(i.at)}</small></li>`;
    }).join("")}</ul>` : ""}
    <button type="button" class="link fr-remove" data-social="remove" data-id="${esc(f.id)}" data-name="${esc(f.name)}">Remove friend</button>`;
  dlg.showModal();
  dlg.scrollTop = 0;
  let p;
  try {
    p = await api(`squad/friends/${id}?day=${localKey(new Date())}`);
  } catch (e) {
    if (dlg.dataset.id === id) dlg.querySelector(".fr-body").innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  if (dlg.dataset.id !== id) return; // another friend is open now
  const stat = (n, label) => `<div><strong>${n}</strong><span>${label}</span></div>`;
  dlg.querySelector(".fr-body").innerHTML = `
    <div class="fr-stats">${stat(p.workouts, p.workouts === 1 ? "Workout" : "Workouts")}${stat(p.week, "Past 7 days")}${stat(p.medalCount, p.medalCount === 1 ? "Medal" : "Medals")}</div>
    <h4 class="fr-h">Medals</h4>
    ${p.medals.length ? `<div class="trophy-grid">${p.medals.map((m) => `<div class="trophy ${MEDALS[Math.min(m.tier, 5)].toLowerCase()}">
        <span class="trophy-medal"><img src="${TROPHY_ART[m.id]}" width="44" height="44" alt=""></span>
        <b>${esc(m.label)}</b><small>${MEDALS[Math.min(m.tier, 5)]}</small></div>`).join("")}</div>`
      : `<p class="muted">No medals yet. Cheer them on!</p>`}`;
}

const SQUAD_TABS = { feed: ["Feed", squadFeedHtml], friends: ["Friends", squadFriendsHtml], add: ["Add", squadAddHtml] };
let squadTab = "feed";

function drawSquad() {
  const s = squadData;
  app.innerHTML = `
    ${closeBar()}
    <header class="page-head"><h1>Your squad</h1></header>
    <div class="tabs sq-tabs" role="tablist">${Object.entries(SQUAD_TABS).map(([key, [label]]) =>
      `<button type="button" role="tab" data-sq-tab="${key}" aria-selected="${key === squadTab}" class="${key === squadTab ? "active" : ""}">${label}${key === "friends" && s.friends.length ? ` <span>${s.friends.length}</span>` : ""}</button>`).join("")}</div>
    <div role="tabpanel">${SQUAD_TABS[squadTab][1](s)}</div>`;
}

document.addEventListener("click", async (ev) => {
  const tab = ev.target.closest("[data-sq-tab]");
  if (!tab || !squadData) return;
  squadTab = tab.dataset.sqTab;
  drawSquad();
});

document.addEventListener("click", async (ev) => {
  const btn = ev.target.closest("[data-social]");
  if (!btn) return;
  const act = btn.dataset.social;
  if (act === "share-code") {
    location.hash = "#/share/code"; // an invite card for TikTok, Instagram, Facebook or a chat
  } else if (act === "copy-code") {
    try {
      await navigator.clipboard.writeText(squadData.code);
      btn.textContent = "Copied ✓";
    } catch {
      toast("Couldn't copy. Your code is on screen.", { error: true });
    }
  } else if (act === "friend") {
    openFriend(btn.dataset.id);
  } else if (act === "remove") {
    if (!(await askConfirm({ title: `Remove ${btn.dataset.name}?`, message: "You'll stop seeing each other's activity. You can add each other again with your codes.", confirmLabel: "Remove" }))) return;
    await api(`squad/friends/${btn.dataset.id}`, { method: "DELETE" });
    $("#friend-dlg")?.close();
    renderSquad();
  } else if (act === "react") {
    react(btn);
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
    squadTab = "friends"; // there they are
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
