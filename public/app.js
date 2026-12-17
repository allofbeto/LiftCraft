const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

let user = null;
let folders = [];
let exercises = [];
let archived = []; // archived exercises: kept with their history, out of every list and picker

async function api(path, { method, body } = {}) {
  const res = await fetch(`/api/${path}`, {
    method: method || (body ? "POST" : "GET"),
    headers: { "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed.");
  if (method !== "GET" && (method || body) && GAME_PATHS.test(path)) gameChanged(); // XP may have changed
  return data;
}

/* ---------- auth ---------- */

const forms = {
  signup: $("#signup-form"),
  login: $("#login-form"),
  forgot: $("#forgot-form"),
  reset: $("#reset-form"),
};
let resetToken = null; // from a password-reset email link

function selectTab(tab) {
  for (const [name, form] of Object.entries(forms)) {
    form.hidden = name !== tab;
    form.querySelector(".error").textContent = "";
  }
  // The sign-up / log-in tabs only make sense on those two forms.
  $("#auth .tabs").hidden = tab === "forgot" || tab === "reset";
  $("#tab-signup").classList.toggle("active", tab === "signup");
  $("#tab-login").classList.toggle("active", tab === "login");
  if (tab === "forgot") {
    // Carry over an email already typed into the log-in form.
    const typed = forms.login.elements.email.value;
    if (typed && !forms.forgot.elements.email.value) forms.forgot.elements.email.value = typed;
    forms.forgot.querySelector(".auth-notice").hidden = true;
  }
}
$("#tab-signup").onclick = () => selectTab("signup");
$("#tab-login").onclick = () => selectTab("login");
for (const b of document.querySelectorAll("#auth [data-show]")) b.onclick = () => selectTab(b.dataset.show);

// Each form posts to its endpoint. Ones that sign you in return a user and go to start().
const AUTH_ENDPOINTS = { signup: "signup", login: "login", forgot: "password/forgot", reset: "password/reset" };

for (const [name, form] of Object.entries(forms)) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = form.querySelector(".error");
    const btn = form.querySelector("button.primary");
    err.textContent = "";
    btn.disabled = true;
    try {
      const body = Object.fromEntries(new FormData(form));
      if (name === "reset") body.token = resetToken;
      const data = await api(AUTH_ENDPOINTS[name], { body });
      if (data.mfa) return showMfa(data.mfa); // an admin account: on to the authenticator code
      if (data.signIn) { // an admin reset their password: sign in again, with a code
        form.reset();
        resetToken = null;
        selectTab("login");
        forms.login.querySelector(".error").textContent = "Password changed. Log in to continue.";
        return;
      }
      if (name === "forgot") {
        const notice = form.querySelector(".auth-notice");
        notice.textContent = data.message;
        notice.hidden = false;
        return;
      }
      form.reset();
      resetToken = null;
      await start(data.user);
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false;
    }
  });
}

// Admins signing in on the app get the same second step as on the admin site.
function showMfa(mfa) {
  const mount = $("#mfa-mount");
  forms.login.hidden = true;
  $("#auth .tabs").hidden = true;
  mount.hidden = false;
  mountMfa(mount, {
    mfa,
    post: (body) => api("login/mfa", { body }),
    onDone: async (u) => {
      mount.hidden = true;
      mount.replaceChildren();
      forms.login.reset();
      await start(u);
    },
    onBack: () => {
      mount.hidden = true;
      mount.replaceChildren();
      $("#auth .tabs").hidden = false;
      selectTab("login");
    },
  });
}

// Exercise thumbnails that fail to load become a placeholder. (A delegated listener, because the
// Content-Security-Policy blocks inline onerror attributes.)
document.addEventListener("error", (e) => {
  if (!e.target.matches?.("img.exl-thumb")) return;
  e.target.replaceWith(Object.assign(document.createElement("span"), { className: "exl-thumb none", innerHTML: ico("dumbbell") }));
}, true);

// Shown while an admin is viewing the app as this user (read-only).
function showViewAsBanner(u) {
  const banner = $("#viewas-banner");
  banner.hidden = !u?.viewAs;
  document.body.classList.toggle("viewing-as", !!u?.viewAs);
  if (!u?.viewAs) return;
  banner.querySelector("span").textContent = `Viewing as ${u.firstName} ${u.lastName} · read-only`;
}
$("#viewas-exit").onclick = async () => {
  const back = user?.viewAs?.returnTo;
  await api("view-as/stop", { body: {} }).catch(() => {});
  if (back) location.href = back;
  else location.reload();
};

async function start(u) {
  user = u;
  showViewAsBanner(u);
  window.showFeedbackButton?.(u);
  $("body > .card").hidden = true;
  $("#app").hidden = false;
  $("#tabbar").hidden = false;
  await Promise.all([loadLibrary(), loadCoach(), loadGame()]);
  loadSession(); // a guided workout left going today
  // No folders or exercises yet: every sign-in starts the plan chat. A link that opened the app
  // somewhere else (a friend's invite) still goes there.
  if (needsSquadPlan() && ["", "#", "#/"].includes(location.hash)) history.replaceState(history.state, "", "#/coach/welcome");
  route();
  if (!showDailyQuests(blazeWelcomeBack)) blazeWelcomeBack(); // Blaze waits until the quests are closed
}

function signedOut() {
  user = null;
  current = null;
  mealCache.clear();
  resetGoals();
  resetRecipes();
  resetBody();
  resetPlan();
  coachPlan = undefined;
  coachChat = null;
  coachProfile = {};
  cardioWeek = null;
  diy = null;
  game = null;
  journeyDays = null;
  session = null;
  squadData = trophyData = null;
  waterDay = null;
  $("body > .card").hidden = false;
  $("#app").hidden = true;
  $("#tabbar").hidden = true;
  window.showFeedbackButton?.(null);
}

// Bottom tab bar: Home / Workouts / Meals / Progress / Profile. Tapping the open tab again goes to its top.
// The flame in the middle opens the day's quests; Profile is the avatar at the top of Home.
const TAB_HASH = { home: "#/", workouts: "#/workouts", cardio: "#/cardio", studio: "#/studio", meals: "#/meals", brain: "#/brain", share: "#/share" };
$("#tabbar").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tab]");
  if (!btn) return;
  const sameHome = btn.dataset.tab === "home" && !current?.view && ["", "#", "#/"].includes(location.hash);
  if (sameHome) { window.scrollTo(0, 0); renderHome(true); } // tapping Home while on Home plays the entrance again
  else location.hash = TAB_HASH[btn.dataset.tab];
});

function setActiveTab(view) {
  const map = { workouts: "workouts", folder: "workouts", exercise: "workouts", studio: "studio", coach: "studio", cardio: "cardio", share: "share", meals: "meals", brain: "brain",
    }; // progress, plan, squad and summaries are reached from Home // today's opens from Home
  const active = map[view] || "home";
  for (const b of document.querySelectorAll("#tabbar [data-tab]")) {
    const on = b.dataset.tab === active;
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  // Slides the highlight under the open tab. Counted from the buttons on screen, so it stays
  // lined up even if a phone is holding an older copy of the page with fewer tabs.
  const tabs = [...document.querySelectorAll("#tabbar [data-tab]")];
  $("#tabbar").style.setProperty("--tabs", tabs.length);
  $("#tabbar").style.setProperty("--tab", tabs.findIndex((b) => b.dataset.tab === active));
}

async function loadLibrary() {
  let all;
  ({ folders, exercises: all } = await api("library"));
  exercises = all.filter((x) => !x.archived);
  archived = all.filter((x) => x.archived);
}

/* ---------- dialog ---------- */

function askName(title, initial = "") {
  const dlg = $("#dlg");
  $("#dlg-title").textContent = title;
  const input = $("#dlg-input");
  input.value = initial;
  return new Promise((resolve) => {
    dlg.onclose = () => resolve(dlg.returnValue === "ok" ? input.value.trim() : null);
    $("#dlg-cancel").onclick = () => dlg.close("cancel");
    dlg.showModal();
    input.focus();
    input.select();
  });
}

// Where a new item lands, based on the current screen. Exercises never contain anything,
// so from an exercise we add into its parent folder; from anywhere else, top level.
function addContext() {
  let folderId = null;
  if (current?.view === "folder") folderId = current.id;
  else if (current?.view === "exercise") folderId = detail?.exercise?.folderId ?? null;
  const f = folders.find((x) => x.id === folderId);
  return { folderId, label: f ? f.name : "TorchRep" };
}

// Color picker: resolves to a palette hex, "" (none), or null (cancelled).
function pickColor(current) {
  const dlg = $("#colors");
  const grid = $("#color-grid");
  grid.innerHTML =
    PALETTE.map((c) => `<button type="button" class="color-opt ${c === current ? "sel" : ""}" data-color="${c}" style="background:${c}" aria-label="${c}"></button>`).join("") +
    `<button type="button" class="color-opt none ${!current ? "sel" : ""}" data-color="" aria-label="No color">∅</button>`;
  return new Promise((resolve) => {
    const done = (val) => {
      grid.onclick = null;
      $("#colors-cancel").onclick = null;
      dlg.close();
      resolve(val);
    };
    grid.onclick = (e) => {
      const b = e.target.closest("[data-color]");
      if (b) done(b.dataset.color);
    };
    $("#colors-cancel").onclick = () => done(null);
    dlg.showModal();
  });
}

/* ---------- formatting ---------- */

const pad = (n) => String(n).padStart(2, "0");
const localKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; // user's local calendar day
const keyToDate = (k) => {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const fmtDay = (d) => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });

// Compact "last touched" label for a YYYY-MM-DD day.
function fmtShort(day) {
  if (!day) return "";
  const today = localKey(new Date());
  if (day === today) return "Today";
  if (day === localKey(new Date(Date.now() - 864e5))) return "Yesterday";
  const opts = day.slice(0, 4) === today.slice(0, 4) ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" };
  return keyToDate(day).toLocaleDateString("en-US", opts);
}
// For a sentence: "today", "yesterday", "on Nov 5".
const whenText = (day) => (/^(Today|Yesterday)$/.test(fmtShort(day)) ? fmtShort(day).toLowerCase() : `on ${fmtShort(day)}`);
const touched = (day) => (day ? fmtShort(day) : `<span class="muted">No activity</span>`);

// Label palette (kept in sync with COLORS in src/index.js).
const PALETTE = ["#ef4444", "#f97316", "#f59e0b", "#22c55e", "#14b8a6", "#3b82f6", "#6366f1", "#a855f7", "#ec4899", "#94a3b8"];
const FOLDER_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.5h7.5A2.5 2.5 0 0 1 21 10v7.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/></svg>`;
const DUMBBELL_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/></svg>`;
const EDIT_ICON = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>`;
const ARCHIVE_ICON = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/></svg>`;
const TROPHY_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3"/><path d="M7 5H4v2a3 3 0 0 0 3 3"/></svg>`;
const SQUAD_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18 14a6.5 6.5 0 0 1 3.5 6"/></svg>`;
const TRASH_ICON = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M6.5 7l1 12.5h9l1-12.5"/><path d="M10 11v5M14 11v5"/></svg>`;
const FOOD_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 2v20"/><path d="M4 2v6a3 3 0 0 0 6 0V2"/><path d="M18 22V2c-2.5 1-4 3.5-4 7v4h4"/></svg>`;
const LOGOUT_ICON = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l5-5-5-5"/><path d="M15 12H4"/></svg>`;
const CHEVRON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>`;
// The colored tile at the start of a row; tap it to pick a label color.
const swatch = (kind, color, icon = "") =>
  `<span class="swatch ${kind}${color ? " set" : ""}" data-swatch title="Change color"${color ? ` style="--c:${color}"` : ""}>${icon || (kind === "folder" ? FOLDER_ICON : DUMBBELL_ICON)}</span>`;

/* ---------- views ---------- */

const app = $("#app");
let current = null; // { view, id }
let detail = null; // { exercise, entries, notes } for the open exercise
let selDay = null; // selected calendar day, YYYY-MM-DD
let calMonth = null; // first day of the month shown in the calendar (local Date)
let unit = "lb";
let lastWeight = ""; // last weight entered, carried into the next set this session
let detailsOpen = false;

// `back` is where the Back button goes. With `returns`, it goes back one step to wherever the user came
// from instead (for pages opened from more than one place), and uses `back` only when there's nothing in-app to return to.
const topbar = (title, { back, returns = false, right = "" } = {}) => `
  <div class="topbar">
    ${back ? `<button class="icon-btn" data-go="${back}"${returns ? " data-return" : ""} aria-label="Back">←</button>` : ""}
    <div class="title">${title}</div>
    ${right}
  </div>`;

// ✕ for full-screen overlays (Daily quest, Squad): steps back to the page the user came from, or Home.
const closeX = `<button class="icon-btn close-x" data-go="#/" data-return aria-label="Close">✕</button>`;
const closeBar = () => topbar("", { right: closeX });

const grip = `<span class="grip" aria-label="Drag to reorder" title="Drag to reorder">⠿</span>`;

const exerciseItem = (x) => exerciseRow(x, "");
// where: the folder an exercise is filed in, for search results (which list them from every folder).
const exerciseRow = (x, where) => `
  <div class="item" data-id="${x.id}" data-kind="exercise">
    <button class="item-main" data-go="#/exercise/${x.id}">
      ${swatch("exercise", x.color, x.kind === "cardio" ? cardioArt(cardioIcon(x.name, x.icon), 40) : "")}
      <span class="item-text">
        <span class="name">${esc(x.name)}</span>
        <span class="meta">${[where ? `<span class="fs-path">${esc(where)}</span>` : "", x.bodyGroup ? esc(x.bodyGroup) : "", x.dayCount ? `${x.dayCount} day${x.dayCount === 1 ? "" : "s"}` : "", x.lastDay === localKey(new Date()) ? "" : touched(x.lastDay)].filter(Boolean).join(`<i class="sep">·</i>`)}</span>
      </span>
      ${x.lastDay === localKey(new Date()) ? `<span class="item-today" title="Trained today">Today</span>` : ""}
    </button>
    <button class="stats-link" data-go="#/exercise/${x.id}/stats" aria-label="Stats for ${esc(x.name)}" title="Stats">${CHART_ICON}</button>${grip}
    <div class="swipe-acts">
      <button type="button" class="swipe-archive" data-act="archive-exercise" data-id="${x.id}" tabindex="-1">${ARCHIVE_ICON}<span>Archive</span></button>
      <button type="button" class="swipe-delete" data-act="swipe-delete" data-id="${x.id}" tabindex="-1">${TRASH_ICON}<span>Delete</span></button>
    </div>
  </div>`;

// An archived exercise on Workouts: open it to see its history, restore it, or delete it for good.
const archivedItem = (x) => `
  <div class="item archived-item" data-id="${x.id}">
    <button class="item-main" data-go="#/exercise/${x.id}">
      <span class="swatch exercise">${x.kind === "cardio" ? cardioArt(cardioIcon(x.name, x.icon), 40) : DUMBBELL_ICON}</span>
      <span class="item-text"><span class="name">${esc(x.name)}</span>
        <span class="meta">${x.dayCount ? `${x.dayCount} day${x.dayCount === 1 ? "" : "s"} logged` : "Nothing logged"}</span></span>
    </button>
    <button type="button" class="restore-btn" data-act="restore-exercise" data-id="${x.id}">Restore</button>
    <button type="button" class="icon-btn danger" data-act="delete-archived" data-id="${x.id}" aria-label="Delete ${esc(x.name)} for good" title="Delete">${TRASH_ICON}</button>
  </div>`;

// A folder's "Repeats" days: tap to schedule it on a weekday, or tap again to take it off.
document.addEventListener("click", async (ev) => {
  const btn = ev.target.closest("[data-folder-day]");
  if (!btn || current?.view !== "folder") return;
  const f = folders.find((x) => x.id === current.id);
  if (!f) return;
  const wd = Number(btn.dataset.folderDay);
  const before = f.weekdays || [];
  f.weekdays = before.includes(wd) ? before.filter((d) => d !== wd) : [...before, wd].sort((a, b) => a - b);
  renderFolder(f.id);
  try {
    await api(`folders/${f.id}`, { method: "PUT", body: { weekdays: f.weekdays } });
  } catch (e) {
    f.weekdays = before;
    renderFolder(f.id);
    toast(e.message || "Couldn't save the schedule.");
  }
});

// The most recent activity across a folder's whole subtree (its exercises and any nested folders').
function folderLastDay(fid) {
  const ids = new Set([fid]);
  for (let added = true; added; ) {
    added = false;
    for (const f of folders) {
      if (f.parentId != null && ids.has(f.parentId) && !ids.has(f.id)) {
        ids.add(f.id);
        added = true;
      }
    }
  }
  let max = null;
  for (const x of exercises) if (ids.has(x.folderId) && x.lastDay && (!max || x.lastDay > max)) max = x.lastDay;
  return max;
}

// What a folder holds directly, e.g. "4 exercises · 1 folder".
function folderContents(fid) {
  const n = exercises.filter((x) => x.folderId === fid).length;
  const subs = folders.filter((c) => c.parentId === fid).length;
  const parts = [n || !subs ? `${n} exercise${n === 1 ? "" : "s"}` : "", subs ? `${subs} folder${subs === 1 ? "" : "s"}` : ""];
  return parts.filter(Boolean).join(" · ");
}

const folderItem = (f) => `
  <div class="item folder" data-id="${f.id}" data-kind="folder">
    <button class="item-main" data-go="#/folder/${f.id}">
      ${swatch("folder", f.color)}
      <span class="item-text">
        <span class="name">${esc(f.name)}</span>
        <span class="meta">${f.weekdays?.length ? `<span class="fd-days">${esc(daysShort(f.weekdays))}</span>` : ""}${esc(folderContents(f.id))}<i class="sep">·</i>${touched(folderLastDay(f.id))}</span>
      </span>
      <span class="item-chev">${CHEVRON}</span>
    </button>${grip}
  </div>`;

const sectionHead = (title, count) => `<h2 class="section sec-head">${title}${count ? `<span class="sec-count">${count}</span>` : ""}</h2>`;
// The + that stays above the tab bar on Workouts and in a folder: add an exercise or a folder from
// anywhere in a long list. A <details>, so it opens and closes without any code of its own.
const addButtons = () => `
  <details class="fab">
    <summary aria-label="Add an exercise or a folder"><span aria-hidden="true">+</span></summary>
    <div class="fab-menu">
      <button type="button" data-act="new-folder">${FOLDER_ICON}<span>New folder</span></button>
      <button type="button" data-act="new-exercise">${DUMBBELL_ICON}<span>Add exercise</span></button>
    </div>
  </details>`;
// Picking something, tapping elsewhere or pressing Escape puts the choices away.
const closeFab = (keep) => { for (const d of document.querySelectorAll(".fab[open]")) if (d !== keep) d.open = false; };
document.addEventListener("click", (e) => closeFab(e.target.closest(".fab summary")?.parentElement));
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeFab(); });

/* ---------- search: Workouts looks through every folder, a folder through itself and the folders in it ---------- */

let fsQuery = "", fsKey = null; // the words typed, and which screen they were typed on

const folderPath = (id) => {
  const names = [];
  for (let f = folders.find((x) => x.id === id); f && names.length < 10; f = folders.find((x) => x.id === f.parentId)) names.unshift(f.name);
  return names.length ? names.join(" › ") : "Not in a folder";
};

// Every word typed has to be in the name, the body group or the folder it's in. Names that start
// with the first word come first.
function fsFind(query, scopeId = null) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const inside = new Set(scopeId == null ? [] : [scopeId]);
  for (let added = scopeId != null; added; ) {
    added = false;
    for (const f of folders) if (f.parentId != null && inside.has(f.parentId) && !inside.has(f.id)) { inside.add(f.id); added = true; }
  }
  const rank = (name, hay) => (words.every((w) => hay.includes(w)) ? (name.toLowerCase().startsWith(words[0]) ? 0 : 1) : -1);
  const hits = (list, hay) => list.map((x) => ({ x, r: rank(x.name, hay(x)) })).filter((h) => h.r >= 0)
    .sort((a, b) => a.r - b.r || a.x.name.localeCompare(b.x.name)).map((h) => h.x);
  return {
    folders: hits(folders.filter((f) => scopeId == null || (f.id !== scopeId && inside.has(f.id))), (f) => `${f.name} ${folderPath(f.parentId)}`.toLowerCase()),
    exercises: hits(exercises.filter((x) => scopeId == null || inside.has(x.folderId)), (x) => `${x.name} ${x.bodyGroup || ""} ${folderPath(x.folderId)}`.toLowerCase()),
  };
}

// The results for what's typed, in place of the folders and exercises lists.
function fsResultsHtml(query, scopeId) {
  const found = fsFind(query, scopeId);
  if (!found) return "";
  const { folders: fs, exercises: xs } = found;
  if (!fs.length && !xs.length) return `<div class="empty">Nothing matches “${esc(query.trim())}”${scopeId != null ? " in this folder" : ""}.</div>`;
  return `${fs.length ? `${sectionHead("Folders", fs.length)}<div class="list">${fs.map(folderItem).join("")}</div>` : ""}
    ${xs.length ? `${sectionHead("Exercises", xs.length)}<div class="list">${xs.map((x) => exerciseRow(x, folderPath(x.folderId))).join("")}</div>` : ""}`;
}

// Top of Workouts: start today's scheduled workout as a guided session, resume the one going, or offer a challenge.
function workoutsStartHtml() {
  if (typeof session !== "undefined" && session) return `<section class="wo-start">${sessionHomeHtml()}</section>`;
  const plan = activePlan?.();
  let left = 0, name = "";
  if (plan) {
    const day = plan.days.find((d) => d.weekday === new Date().getDay());
    if (day) {
      const today = localKey(new Date());
      left = day.exercises.filter((e) => exercises.find((x) => x.id === e.exerciseId)?.lastDay !== today).length;
      name = day.name;
    }
  }
  if (left) return `<section class="wo-start"><button type="button" class="duo-btn duo-btn-go sess-start" data-sess="start-plan"><span class="sess-play" aria-hidden="true">${ico("play")}</span><span>Start guided workout</span><small>${esc(name)} \u00b7 ${left} exercise${left === 1 ? "" : "s"} left today</small></button></section>`;
  const why = plan ? (name ? "Today's plan is done. Want more?" : "Nothing scheduled today") : "Nothing scheduled yet";
  return `<section class="wo-start"><button type="button" class="duo-btn duo-btn-go sess-start" data-social="challenge-ask"><span class="sess-play" aria-hidden="true">${ico("bolt")}</span><span>Take a challenge</span><small>${why} \u00b7 a one-off workout to push you</small></button></section>`;
}

// The box. Typing swaps the lists for results (and back when it's cleared) without redrawing the
// box, so the keyboard stays up. screen: "workouts" or "folder-<id>".
function fsBox(screen) {
  if (fsKey !== screen) { fsKey = screen; fsQuery = ""; }
  return `<label class="hist-search fs-box"><span aria-hidden="true">${ico("search")}</span><input type="search" id="fs-q" enterkeyhint="search" autocomplete="off" maxlength="60" placeholder="${screen === "workouts" ? "Search exercises and folders" : "Search this folder"}" aria-label="Search" value="${esc(fsQuery)}"></label>`;
}
const fsScope = () => (current?.view === "folder" ? current.id : null);
document.addEventListener("input", (e) => {
  if (e.target.id !== "fs-q") return;
  fsQuery = e.target.value;
  const searching = !!fsQuery.trim();
  $("#fs-browse").hidden = searching;
  $("#fs-results").hidden = !searching;
  $("#fs-results").innerHTML = searching ? fsResultsHtml(fsQuery, fsScope()) : "";
});

let archivedOpen = false;
document.addEventListener("toggle", (e) => { if (e.target.classList?.contains("archived-box")) archivedOpen = e.target.open; }, true);

new Image().src = `/workouts/rack-${document.documentElement.dataset.theme === "light" ? "light" : "dark"}.webp`;

function renderWorkouts() {
  // The way in (from another tab): an orange glow blooms, the gym comes up through it, motes drift up, the pieces settle in.
  const intro = !!current?.intro;
  if (current) current.intro = false;
  if (intro) setTimeout(() => app.querySelectorAll(".wo-flash, .wo-motes").forEach((el) => el.remove()), 2800);
  const topFolders = folders.filter((f) => f.parentId == null);
  const unfiled = exercises.filter((x) => x.folderId == null);
  app.innerHTML = `
    <div class="wo-room" aria-hidden="true"></div>
    ${intro ? `<div class="wo-flash" aria-hidden="true"></div><div class="wo-motes" aria-hidden="true">${LAB_MOTES}</div>` : ""}
    <div class="wo-page${intro ? " wo-intro" : ""}">
    ${topBarHtml()}
    <header class="page-head">
      <h1>Workouts</h1>
      <p>${exercises.length} exercise${exercises.length === 1 ? "" : "s"}${folders.length ? ` in ${folders.length} folder${folders.length === 1 ? "" : "s"}` : ""}</p>
    </header>
    ${workoutsStartHtml()}
    ${exercises.length || folders.length ? fsBox("workouts") : ""}
    <div id="fs-results"${fsQuery.trim() ? "" : " hidden"}>${fsQuery.trim() ? fsResultsHtml(fsQuery, null) : ""}</div>
    <div id="fs-browse"${fsQuery.trim() ? " hidden" : ""}>
    ${sectionHead("Folders", topFolders.length)}
    <div class="list" data-reorder="folders">${topFolders.length ? topFolders.map(folderItem).join("") : `<div class="empty">No folders yet. Group exercises by day or split, like “Push day”.</div>`}</div>
    ${sectionHead("Exercises", unfiled.length)}
    <div class="list" data-reorder="exercises">${unfiled.length ? unfiled.map(exerciseItem).join("") : topFolders.length ? `<div class="empty">No loose exercises</div>` : emptyHero("Let's get to work. Add your first exercise to start logging.", "torch-excited")}</div>
    </div>
    ${addButtons()}
    ${exercises.length && !archived.length ? `<p class="muted swipe-tip">Tip: swipe an exercise left to archive or delete it.</p>` : ""}
    ${archived.length ? `<details class="archived-box"${archivedOpen ? " open" : ""}>
      <summary>${ARCHIVE_ICON}<span>Archived</span><span class="sec-count">${archived.length}</span></summary>
      <p class="muted">Out of your lists, with everything logged kept. Restore one any time.</p>
      <div class="list">${archived.map(archivedItem).join("")}</div>
    </details>` : ""}
    </div>
    <div class="sz-chat on-workouts${intro ? "" : " calm"}" data-who="torch" aria-live="polite">
      <p class="sz-say">Let's light it up today. What are we working on?</p>
      <button type="button" class="sz-head" data-act="squad-chat" data-who="torch" aria-label="Chat with Torch"><span class="breath-sprite" style="--idle:url(/squad/torch-breath.webp); aspect-ratio:300 / 305"><i></i><i></i><i></i></span></button>
    </div>`;
  if (intro) setTimeout(() => $(".sz-chat")?.classList.add("calm"), 7000); // his bubble tucks away after a few seconds, the head stays
  fillTopStreak();
}

/* ---------- Cardio: time and distance for everything that gets the heart going ---------- */
new Image().src = `/cardio/track-${document.documentElement.dataset.theme === "light" ? "light" : "dark"}.webp`;
const CARDIO_GROUPS = [
  ["Machines", /treadmill|elliptical|stair|spin|rower|rowing|row\b|bike|cycl|climber|assault|ski ?erg|machine|stepper/i],
  ["Outdoors", /run|jog|sprint|walk|hike|trek|swim|skat|kayak|canoe|paddl|bik|cycl/i],
];
const cardioGroupOf = (x) => (CARDIO_GROUPS.find(([, re]) => re.test(x.name))?.[0]) || "Classes and more";
let cardioMinutes = null; // { week, minutes }

let cardioToday = null; // { day, minutes }: today's cardio minutes, for the goal ring
async function renderCardio() {
  const intro = !!current?.intro;
  if (current) current.intro = false;
  if (intro) setTimeout(() => app.querySelectorAll(".cd-flash, .cd-motes").forEach((el) => el.remove()), 2800);
  const list = exercises.filter((x) => x.kind === "cardio");
  const goal = coachProfile?.cardioGoalMin || 0;
  const draw = () => {
    const m = cardioMinutes?.week === mondayKey() ? cardioMinutes.minutes : null;
    const groups = ["Machines", "Outdoors", "Classes and more"]
      .map((g) => [g, list.filter((x) => cardioGroupOf(x) === g)])
      .filter(([, xs]) => xs.length);
    const lastDay = list.map((x) => x.lastDay).filter(Boolean).sort().at(-1);
    app.innerHTML = `
      <div class="cd-room" aria-hidden="true"></div>
      ${intro ? `<div class="cd-flash" aria-hidden="true"></div><div class="cd-motes" aria-hidden="true">${LAB_MOTES}</div>` : ""}
      <div class="cd-page${intro ? " cd-intro" : ""}">
        ${topBarHtml()}
        <header class="page-head"><h1>Cardio</h1><p>${list.length ? `${list.length} activit${list.length === 1 ? "y" : "ies"}${lastDay ? ` \u00b7 last moved ${esc(whenText(lastDay))}` : ""}` : "Runs, rides, rows, swims and more"}</p></header>
        ${cardioGoalHtml()}
        <div class="cd-place" role="tablist" aria-label="Where are you moving?"><i aria-hidden="true"></i>
          <button type="button" role="tab" data-cs="place" data-place="in">Indoor</button>
          <button type="button" role="tab" data-cs="place" data-place="out">Outdoor</button></div>
        <input id="cd-q" class="cd-search" type="search" placeholder="Search activities, like boxing" autocomplete="off" enterkeyhint="search" aria-label="Search activities">
        <div class="cd-tiles" id="cd-grid"></div>
        <div class="cd-pager" id="cd-pager" hidden></div>
        <button type="button" class="cd-manual" data-act="home-cardio">Log one by hand instead</button>
        ${groups.length ? `<details class="cd-all"><summary>All my activities</summary><div id="cd-body">${groups.map(([g, xs]) => `${sectionHead(g, xs.length)}<div class="list">${xs.map(exerciseItem).join("")}</div>`).join("")}</div></details>` : ""}
      </div>
      <div class="sz-chat" data-who="spark" aria-live="polite">
        <p class="sz-say">Ready to move? Log a run, ride or row and I'll cheer you on.</p>
        <button type="button" class="sz-head" data-act="squad-chat" data-who="spark" aria-label="Chat with Spark"><span class="breath-sprite" style="--idle:url(/squad/spark-breath.webp); aspect-ratio:300 / 274"><i></i><i></i><i></i></span></button>
      </div>`;
    fillTopStreak();
    cardioMount();
  };
  draw();
  setTimeout(() => $(".sz-chat")?.classList.add("calm"), 7000); // her bubble tucks away after a few seconds, the head stays
  try {
    const week = mondayKey(), day = localKey(new Date());
    const [{ minutes }, t] = await Promise.all([api(`coach/cardio?week=${week}`), api(`coach/cardio?week=${day}`)]);
    cardioMinutes = { week, minutes };
    cardioToday = { day, minutes: t.minutes };
    if (current?.view === "cardio") cardioGoalUpdate();
    cardioTrailsCard();
  } catch {
    /* the number just waits */
  }
  if (!cardioIdeas) {
    try {
      cardioIdeas = (await api("catalog?kind=cardio")).results;
      if (current?.view === "cardio" && $("#cd-grid")) cardioRender();
    } catch { /* the ideas just wait */ }
  }
}

// Home: a greeting, a way back into the last workout, quick actions, this week at a glance and what was trained lately.
// The squad's idle animations: 24-frame strips from scripts/build-idle-sprites.py, played by CSS.
// [frame width, frame height] of each, so the box keeps the drawing's shape.
const IDLE = { torch: [209, 252], sizzle: [208, 241], ember: [193, 240], blaze: [193, 247], spark: [187, 250] };
const IDLE_NAMES = { torch: "Torch", sizzle: "Sizzle", ember: "Ember", blaze: "Blaze", spark: "Spark" };
// small: the half-size strip, for tiles. Each character starts at a different point in its loop,
// so several on one screen don't breathe in lockstep.
function idleSprite(who, { small = false, cls = "" } = {}) {
  const [w, h] = IDLE[who];
  const offset = (Object.keys(IDLE).indexOf(who) * 7) % 24;
  return `<span class="idle-sprite ${cls}" role="img" aria-label="${IDLE_NAMES[who]}"
    style="--idle:url(/squad/idle-${who}${small ? "-sm" : ""}.webp); aspect-ratio:${w} / ${h}; animation-delay:-${(offset / 24) * 2.4}s"></span>`;
}

/* ---------- Home's host: the whole squad takes turns ---------- */
// Today's member starts, then every few seconds the next one hops in with a line of their own.
// Tap to skip ahead. Only the one showing (and the next, preloaded) is downloaded.
let HOST_ORDER = ["torch", "spark", "ember", "sizzle", "blaze"]; // shuffled each time Home loads
const HOST_LINES = {
  torch: [
    "Let's lift something heavy!", "Strength is built one rep at a time.", "Beat last time by one rep.", "Chest up, brace, push!",
    "Big lifts first, while you're fresh.", "Add 5 lb or 1 rep. That's progress.", "Grip it like you mean it.", "Today we get stronger. Period.",
    "Slow on the way down, strong on the way up.", "Warm up first. Future you says thanks.", "Every PR starts with showing up.", "Flex check! Looking strong.",
  ],
  spark: [
    "Ten minutes of cardio counts!", "Let's get that heart pumping.", "A quick walk still counts!", "Race you to the treadmill!",
    "Stairs over the elevator today?", "Easy pace, long breath, big smile.", "Your heart's a muscle too!", "Bike, row, run. Pick one and go!",
    "Speed comes later. Today, just move.", "A brisk walk after dinner? I'm in!", "Zoom zoom! Cardio time!", "Every step's a little spark.",
  ],
  ember: [
    "Brain break between sets?", "A sharp mind lifts better.", "Rest, breathe, puzzle.", "Count your breaths, not just your reps.",
    "Focus on the muscle you're working.", "A 4×4 sudoku fits a rest perfectly.", "Clear head, clean reps.", "Stressed? A walk helps the mind too.",
    "Sleep is when the gains happen.", "One thing at a time. This set.", "Curious what a 9×9 feels like?", "Think it, then lift it.",
  ],
  sizzle: [
    "Hit your protein today!", "Water first, then coffee.", "Fuel up, champ!", "Protein at every meal, easy win.",
    "Colorful plate, happy body.", "Don't train on empty!", "A snack after training? Yes, chef!", "Log your breakfast and I'll cheer.",
    "Eight glasses. You've got this.", "Fruit counts as dessert. Mostly.", "Prep tomorrow's lunch tonight?", "Something's sizzling: your progress!",
  ],
  blaze: [
    "Show up. That's the secret.", "Consistency beats intensity.", "Stick to the plan today.", "Small wins every day add up.",
    "Motivation fades. Habits don't.", "Don't break the streak.", "Plan your week, then own it.", "Rest days are part of the plan.",
    "Discipline is choosing what you want most.", "Do it tired. Do it anyway.", "You said you'd train. I'm holding you to it.", "Track it, beat it, repeat.",
  ],
};
// A random line, never the one they said last.
const lastHostLine = {};
const hostLine = (who) => {
  const lines = HOST_LINES[who];
  let i = Math.floor(Math.random() * lines.length);
  if (i === lastHostLine[who]) i = (i + 1) % lines.length;
  lastHostLine[who] = i;
  return lines[i];
};
// A fresh random order each time Home loads; the first one is the host.
function shuffleHosts() {
  const a = Object.keys(HOST_LINES);
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  if (a[0] === hostAt && a.length > 1) [a[0], a[1]] = [a[1], a[0]]; // not the same face as last time
  HOST_ORDER = a;
  return a[0];
}
let hostTimer = null;
let hostAt = null;
function showHost(who) {
  const btn = $(".duo-host");
  if (!btn) return stopHostCycle();
  hostAt = who;
  btn.classList.remove("swap");
  void btn.offsetWidth; // replay the hop
  btn.classList.add("swap");
  setTimeout(() => {
    if (!btn.isConnected) return;
    const art = btn.querySelector(".duo-host-art");
    if (art && !btn.classList.contains("jr-front")) art.innerHTML = idleSprite(who, { small: true, cls: "duo-hero-art" });
    btn.querySelector(".duo-host-say").innerHTML = `<b>${IDLE_NAMES[who]}</b>${esc(hostLine(who))}`;
    btn.dataset.who = who;
  }, 180);
  const next = HOST_ORDER[(HOST_ORDER.indexOf(who) + 1) % HOST_ORDER.length];
  new Image().src = `/squad/idle-${next}.webp`; // ready for its turn
}
function startHostCycle(first) {
  stopHostCycle();
  hostAt = first;
  const btn = $(".duo-host");
  if (btn) btn.dataset.who = first;
  new Image().src = `/squad/idle-${HOST_ORDER[(HOST_ORDER.indexOf(first) + 1) % HOST_ORDER.length]}.webp`;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return; // tap to change instead
  hostTimer = setInterval(() => {
    if (document.hidden) return;
    showHost(HOST_ORDER[(HOST_ORDER.indexOf(hostAt) + 1) % HOST_ORDER.length]);
  }, 60000);
}
function stopHostCycle() {
  clearInterval(hostTimer);
  hostTimer = null;
}

// The top menu: logo, streak, squad, trophy room and profile. Home and the Brain Academy both open with it.
function topBarHtml() {
  return `<header class="duo-top">
      <span class="brand-bar"><img class="on-light" src="/brand/logo-on-light.webp" width="960" height="287" alt="TorchRep"><img class="on-dark" src="/brand/logo-on-dark.webp" width="960" height="287" alt="TorchRep"></span>
      <span class="duo-top-right">
        <button class="duo-streak" id="duo-streak" data-go="#/quests" data-drop aria-label="Day streak"><span aria-hidden="true">${ico("fire")}</span><b>\u2013</b></button>
        <button class="duo-squad" data-go="#/squad" data-drop aria-label="Your squad${squadNewsCount ? `, ${squadNewsCount} new` : ""}">${SQUAD_ICON}</button>
        <button type="button" class="duo-squad" data-trophy-room aria-label="Trophy room">${TROPHY_ICON}</button>
        <button class="duo-avatar" data-go="#/profile" aria-label="Profile">${avatarHtml({ id: user.id, firstName: user.firstName, lastName: user.lastName, avatarAt: user.avatarAt })}</button>
      </span>
    </header>`;
}
// The streak number comes in after the page is up.
let lastStreak = null;
function fillTopStreak() {
  const show = (n) => {
    if (!$("#duo-streak")) return; // left the page meanwhile
    $("#duo-streak b").textContent = n;
    $("#duo-streak").classList.toggle("lit", n > 0);
  };
  if (lastStreak != null) show(lastStreak); // a redraw shows the last number straight away
  loadProgress().then((p) => { lastStreak = p.streak; show(p.streak); });
}

// Home (styles under "Duo look" in style.css).
// The squad's five chat heads down Home's right side: tap one to talk to that coach.
const HOME_HEADS = [
  ["torch", "Torch", "300 / 305"], ["blaze", "Blaze", "300 / 305"], ["spark", "Spark", "300 / 274"], ["sizzle", "Sizzle", "300 / 340"], ["ember", "Ember", "151 / 360"],
];
const homeHeadsHtml = () => `<nav class="hm-heads" aria-label="Chat with the squad">${HOME_HEADS.map(([who, name, aspect], i) => `
  <button type="button" class="hm-head" data-act="squad-chat" data-who="${who}" style="--i:${i}" aria-label="Chat with ${name}">
    <span class="hm-avwrap"><span class="hm-av"><span class="breath-sprite" style="--idle:url(/squad/${who}-breath.webp); aspect-ratio:${aspect}"><i></i><i></i><i></i></span></span><i class="hm-dot"></i></span>
    <b>${name}</b>
  </button>`).join("")}</nav>`;

// Today's workout: a tile in Home's left rail. Tapping it opens a small card that sums up today, or offers to start the workout / take a challenge.
function homeWorkoutHtml() {
  const today = localKey(new Date());
  const done = exercises.filter((x) => x.lastDay === today && x.kind !== "cardio").length;
  const w = likelyWorkout();
  let say, kicker = "Today's workout", go = "";
  if (done) say = `${done} exercise${done === 1 ? "" : "s"} down today. Nice work! Review it, or take a challenge?`;
  else if (w) { kicker = w.title; say = `${w.why}${w.ids.length ? ` · ${w.ids.length} exercise${w.ids.length === 1 ? "" : "s"}` : ""}. Ready to go?`; go = w.folderId != null ? `#/folder/${w.folderId}` : "#/workouts"; }
  else say = "Nothing planned for today. Pick a workout, or take a challenge?";
  return `<aside class="wk-card" aria-label="Today's workout">
    <b>${esc(kicker)}</b>
    <p>${esc(say)}</p>
    <span class="wk-btns">
      ${done ? `<button type="button" class="wk-go" data-go="#/summary/${today}">Summary</button>` : `<button type="button" class="wk-go" data-go="${go || "#/workouts"}">${go ? "Start" : "Workouts"}</button>`}
      <button type="button" class="wk-alt" data-social="challenge-ask">Challenge</button>
    </span>
  </aside>`;
}

// The five heads take turns blinking: one at a time, never two together, with a few seconds of stillness between blinks.
let headBlinkTimer = 0;
function startHeadBlinks() {
  clearTimeout(headBlinkTimer);
  let last = -1;
  const go = () => {
    const heads = [...document.querySelectorAll(".hm-head")];
    if (!heads.length) return; // left Home: the loop ends, and Home starts a new one next time
    if (!document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      let i;
      do { i = Math.floor(Math.random() * heads.length); } while (i === last && heads.length > 1);
      last = i;
      const h = heads[i];
      h.classList.add("blink");
      setTimeout(() => h.classList.remove("blink"), 650);
    }
    headBlinkTimer = setTimeout(go, 2200 + Math.random() * 2600); // the blink lasts 0.6s, so the next is always well clear of it
  };
  headBlinkTimer = setTimeout(go, 2600);
}

// Home's entrance (a fade up out of black or white, motes, the rooftop building up layer by layer, the first firework) plays every
// time the person goes to Home: opening the app, arriving from another tab, or tapping the Home tab again. Quiet redraws (an
// install card appearing, tiles changing) call renderHome() with no argument and skip it.
let summaryFromHome = false;
function renderHome(full = false) {
  const recent = exercises.filter((x) => x.lastDay).sort((a, b) => b.lastDay.localeCompare(a.lastDay));
  const last = recent[0];
  const today = localKey(new Date());
  const doneToday = exercises.filter((x) => x.lastDay === today).length;
  const line = doneToday
    ? `${doneToday} exercise${doneToday === 1 ? "" : "s"} logged today. Keep it going!`
    : last ? `Last workout ${whenText(last.lastDay)}. Ready for more?` : "Let's light it up today.";
  const tile = (act, who, label) =>
    `<button class="duo-tile ${who}" data-act="${act}">${idleSprite(who, { small: true, cls: "duo-tile-art" })}<span>${label}</span></button>`;
  // A random squad member greets each time Home loads, then the rest take turns.
  journeyBack = JOURNEY_BACK; // each visit starts with the last week
  const host = leaderOf(localKey(new Date())); // this week's flame cheers all week
  HOST_ORDER = [host];
  app.innerHTML = `
    ${full ? `<div class="hm-flash" aria-hidden="true"></div><div class="hm-motes" aria-hidden="true">${LAB_MOTES}</div>` : ""}
    <div class="home-shell${full ? " hm-full" : ""}">
    ${topBarHtml()}
    ${installHomeHtml()}
    ${homeJourneyHtml()}
    </div>
    ${homeHeadsHtml()}`;
  if (full) {
    setTimeout(() => { const fx = $(".roof-fx"); if (fx && !current?.view && !matchMedia("(prefers-reduced-motion: reduce)").matches) launchFirework(fx); }, 1500); // the first firework lands as the scene settles
    setTimeout(() => { app.querySelectorAll(".hm-flash, .hm-motes").forEach((el) => el.remove()); $(".home-shell")?.classList.remove("hm-full"); }, 3600);
  }
  startHeadBlinks();
  startHostCycle(host);
  centerWeek();
  loadJourneyDays(); // which days have a workout, for the path
  loadProgress().then((p) => {
    if (current?.view || !$("#duo-streak")) return; // left Home meanwhile
    $("#duo-streak b").textContent = p.streak;
    $("#duo-streak").classList.toggle("lit", p.streak > 0);
  });
}

function renderFolder(id) {
  const f = folders.find((x) => x.id === id);
  if (!f) return (location.hash = "#/workouts");
  const subs = folders.filter((c) => c.parentId === id);
  const list = exercises.filter((x) => x.folderId === id);
  const back = f.parentId != null ? `#/folder/${f.parentId}` : "#/workouts";
  const parentName = f.parentId != null ? folders.find((p) => p.id === f.parentId)?.name || "parent" : "Home";
  const lastDay = folderLastDay(f.id);
  const planDay = folderPlanDay(f.id);
  // The plan's exercises for this day that are filed in another folder still belong here.
  const elsewhere = planDay ? planDay.exercises.map((e) => exercises.find((x) => x.id === e.exerciseId)).filter((x) => x && x.folderId !== id) : [];
  const total = list.length + elsewhere.length;
  const days = f.weekdays || [];
  const todayWd = new Date().getDay();
  app.innerHTML = `
    <div class="wo-room" aria-hidden="true"></div>
    <div class="wo-page">
    ${topbar("", {
      back,
      right: `<button class="icon-btn" data-act="rename-folder" aria-label="Rename folder" title="Rename">${EDIT_ICON}</button>
              <button class="icon-btn danger" data-act="delete-folder" aria-label="Delete folder" title="Delete">${TRASH_ICON}</button>`,
    })}
    <header class="folder-hero" style="${f.color ? `--c:${f.color}` : ""}">
      <span class="folder-hero-icon">${FOLDER_ICON}</span>
      <div class="folder-hero-text">
        <span class="home-kicker">${planDay ? "From your plan" : `In ${esc(parentName)}`}</span>
        <h1>${esc(f.name)}</h1>
        <p class="home-line">${esc(folderContents(f.id))}${lastDay ? ` · last trained ${esc(whenText(lastDay))}` : ""}</p>
      </div>
    </header>
    <section class="fd-sched" aria-label="Schedule">
      <div class="fd-sched-head"><b>Repeats</b><span>${days.length ? esc(scheduleText(days)) : "Not scheduled. Pick its days."}</span></div>
      <div class="fd-week" role="group" aria-label="Days this folder repeats on">${WEEK_ORDER.map((wd) =>
        `<button type="button" class="wk${days.includes(wd) ? " on" : ""}${wd === todayWd ? " today" : ""}" data-folder-day="${wd}" aria-pressed="${days.includes(wd)}" aria-label="${DAY_LONG[wd]}">${DAY_LONG[wd][0]}</button>`).join("")}</div>
      ${planDay ? `<p class="fd-note">Set by your plan: ${esc(DAY_LONG[planDay.weekday])} is ${esc(planDay.name)}.</p>` : ""}
    </section>
    ${total ? `<button type="button" class="duo-btn duo-btn-go sess-start" data-sess="start-folder" data-id="${f.id}">
      <span class="sess-play" aria-hidden="true">${ico("play")}</span><span>Start guided workout</span><small>${total} exercise${total === 1 ? "" : "s"} · rest timer between sets</small></button>` : ""}
    <div class="dropout" data-dropout="${f.parentId != null ? f.parentId : ""}">${ico("arrow-up")} Move out to ${esc(parentName)}</div>
    ${list.length || subs.length || elsewhere.length ? fsBox(`folder-${id}`) : ""}
    <div id="fs-results"${fsQuery.trim() ? "" : " hidden"}>${fsQuery.trim() ? fsResultsHtml(fsQuery, id) : ""}</div>
    <div id="fs-browse"${fsQuery.trim() ? " hidden" : ""}>
    ${subs.length ? `${sectionHead("Folders", subs.length)}<div class="list" data-reorder="folders">${subs.map(folderItem).join("")}</div>` : ""}
    ${sectionHead("Exercises", list.length)}
    <div class="list" data-reorder="exercises">${list.length ? list.map(exerciseItem).join("") : (subs.length || elsewhere.length ? `<div class="empty">No exercises filed in this folder</div>` : emptyHero("This folder is empty. Add an exercise to fill it."))}</div>
    ${elsewhere.length ? `${sectionHead("Also on this day", elsewhere.length)}<p class="muted fd-note">In your plan for ${esc(planDay.name)}, filed in another folder.</p>
      <div class="list">${elsewhere.map(exerciseItem).join("")}</div>` : ""}
    </div>
    ${addButtons()}
    </div>`;
}

// The active plan's day that lives in this folder, if any.
const folderPlanDay = (fid) => activePlan()?.days.find((d) => d.folderId === fid) || null;
const daysShort = (days) => WEEK_ORDER.filter((d) => days.includes(d)).map((d) => DAY_LONG[d].slice(0, 3)).join(" · ");
function scheduleText(days) {
  const order = WEEK_ORDER.filter((d) => days.includes(d));
  if (order.length === 7) return "Every day";
  if (order.length === 5 && !days.includes(0) && !days.includes(6)) return "Every weekday";
  const names = order.map((d) => DAY_LONG[d]);
  return `Every ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}`;
}

// Training stats shown on the Profile screen.
async function loadProgress() {
  let data;
  try {
    data = await api("progress");
  } catch {
    data = { days: [], exerciseCount: 0 };
  }
  const days = data.days; // distinct YYYY-MM-DD, newest first
  const daySet = new Set(days);

  // Current streak: consecutive days ending today (today may be empty if not logged yet).
  let streak = 0;
  const cursor = new Date();
  if (!daySet.has(localKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (daySet.has(localKey(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  if (game) streak = game.streak; // the game's streak also counts planned rest days and quests
  const thisMonth = days.filter((d) => d.startsWith(localKey(new Date()).slice(0, 7))).length;
  const weekAgo = localKey(new Date(Date.now() - 6 * 864e5));
  const thisWeek = days.filter((d) => d >= weekAgo).length;
  const active = exercises.filter((x) => x.lastDay).sort((a, b) => b.lastDay.localeCompare(a.lastDay));

  const kpi = (n, l, icon = "") => `<div class="pf-kpi${icon ? " has-icon" : ""}">${icon ? `<span class="pf-kpi-icon" aria-hidden="true">${icon}</span>` : ""}<div class="n">${n}</div><div class="l">${l}</div></div>`;
  return {
    streak,
    thisWeek,
    thisMonth,
    weekKpis: [kpi(`${streak}<span class="pf-fire">${ico("fire")}</span>`, "Day streak"), kpi(thisWeek, "Days this week"), kpi(thisMonth, "This month")].join(""),
    kpis: [kpi(streak, "Streak", KPI_ICONS.flame), kpi(days.length, "Days trained", KPI_ICONS.dumbbell), kpi(thisMonth, "This month", KPI_ICONS.calendar), kpi(data.exerciseCount, "Exercises", KPI_ICONS.flex)].join(""),
    recent: `
      <h2 class="section">Recent activity</h2>
      ${active.length
        ? `<section class="pf-card pf-list">${active.slice(0, 5).map(activityRow).join("")}</section>`
        : emptyHero("Log a set to start tracking your progress.", "blaze-confident")}`,
    brain: `
      <h2 class="section">Brain games</h2>
      <section class="pf-card pf-brain">
        <span class="pf-brain-icon">${BRAIN_ICON}</span>
        <div class="pf-brain-stats">
          <div><b>${sudokuStats.completed}</b><span>solved</span></div>
          <div><b>${fmtDuration(sudokuStats.timeMs)}</b><span>played</span></div>
          <div><b>${sudokuStats.best.toLocaleString("en-US")}</b><span>top score</span></div>
        </div>
      </section>`,
  };
}

const activityRow = (x) => `
  <button class="pf-act" data-go="#/exercise/${x.id}">
    <span class="pf-act-dot" aria-hidden="true"></span>
    <span class="pf-act-main"><span class="name">${esc(x.name)}</span><span class="meta">${[x.bodyGroup, `${x.dayCount} day${x.dayCount === 1 ? "" : "s"} logged`].filter(Boolean).join(" · ")}</span></span>
    <span class="pf-act-when">${esc(daysAgo(x.lastDay))}</span>
  </button>`;

// "today", "yesterday", "5 days ago", then a short date past two weeks.
// In a sentence (mid = true): "today", "5 days ago", "on Sep 26".
function daysAgo(day, today = localKey(new Date()), mid = false) {
  const n = Math.round((keyToDate(today) - keyToDate(day)) / 86400000);
  const date = keyToDate(day).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const word = n <= 0 ? "Today" : n === 1 ? "Yesterday" : n < 14 ? `${n} days ago` : null;
  return word ? (mid ? word.toLowerCase() : word) : mid ? `on ${date}` : date;
}

/* Body focus: how the logged work splits across body groups, as ranked bars, with groups that could use attention flagged. */

let focusDays = [7, 30, 90].includes(Number(localStorage.getItem("focusDays"))) ? Number(localStorage.getItem("focusDays")) : 30;
const WARN_ICON = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5"/><path d="M12 17.5v.01"/></svg>`;

// TorchRep's marks for the Workouts tab: the stat icons and the flame on Body focus.
const KPI_ICONS = {
  flame: `<svg viewBox="0 0 24 24"><path fill="#ff9600" d="M12 22c-4.2 0-7.5-2.9-7.5-7 0-3.4 2.1-5.7 3.8-7.4.4 1.7 1.4 2.9 2.6 3.4.3-3.7 1.7-6.9 4.6-9.1-.2 3.2 1 5.1 2.6 7 1.1 1.4 1.9 3.1 1.9 5.2 0 4.7-3.3 7.9-8 7.9z"/><path fill="#ffc800" d="M12 22c-1.9 0-3.3-1.3-3.3-3.2 0-1.8 1.4-2.9 2.4-4 .3 1.1 1 1.6 1.8 1.8.4-1.1 1-1.8 1.6-2.4.7 1.3 1.9 2.3 1.9 4.3 0 2.1-1.8 3.5-4.4 3.5z"/></svg>`,
  dumbbell: `<svg viewBox="0 0 24 24" fill="none" stroke="#ff9600" stroke-width="2.6" stroke-linecap="round"><path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/></svg>`,
  calendar: `<svg viewBox="0 0 24 24" fill="none" stroke="#ff9600" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M8 14h2M12 14h2M8 17h2" stroke-width="2.6"/></svg>`,
  flex: `<svg viewBox="0 0 24 24"><path fill="#ff9600" d="M7.2 3.5c1.6-.6 3.2.1 3.7 1.5l.5 1.6c.2.7-.3 1.4-1 1.5l-1.6.2-.1 2.4c1.3-1.4 3.3-2 5.4-1.5 2.9.7 5 3.3 5 6.4v.3c0 2.6-2.1 4.6-4.7 4.6H8.7c-2.4 0-4.2-2-4-4.4l.6-8.6c.1-1.7.5-3.3 1.9-4z"/><path fill="#ffc800" d="M14.2 12.2c1.9.2 3.4 1.7 3.6 3.6-1-.9-2.2-1.4-3.6-1.4-.9 0-1.8.2-2.5.6.4-1.6 1.2-2.6 2.5-2.8z"/></svg>`,
};
const FOCUS_FLAME = `<svg class="pf-title-flame" viewBox="0 0 40 40" aria-hidden="true"><defs><linearGradient id="pf-fl" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#e8590c"/><stop offset=".6" stop-color="#ff9600"/><stop offset="1" stop-color="#ffc800"/></linearGradient></defs><path fill="url(#pf-fl)" d="M20 38c-7.5 0-13-5-13-12.2 0-6 3.7-10 6.6-13 .7 3 2.4 5 4.5 6C18.6 12.2 21 6.6 26 2.8c-.3 5.6 1.8 9 4.5 12.3 1.9 2.4 3.4 5.4 3.4 9.1C33.9 32.4 28.2 38 20 38z"/></svg>`;
// A big soft flame behind the figures.
const FOCUS_WATERMARK = `<svg class="pf-map-flame" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 38c-7.5 0-13-5-13-12.2 0-6 3.7-10 6.6-13 .7 3 2.4 5 4.5 6C18.6 12.2 21 6.6 26 2.8c-.3 5.6 1.8 9 4.5 12.3 1.9 2.4 3.4 5.4 3.4 9.1C33.9 32.4 28.2 38 20 38z"/></svg>`;

function focusShellHtml() {
  return `
    <div class="pf-focus-head">
      <h2 class="pf-title pf-title-brand">${FOCUS_FLAME}<span>Body focus</span></h2>
      <div class="pf-seg" role="radiogroup" aria-label="Time range">
        ${[7, 30, 90].map((d) => `<button role="radio" data-act="focus-days" data-days="${d}" aria-checked="${d === focusDays}" class="${d === focusDays ? "active" : ""}">${d}D</button>`).join("")}
      </div>
    </div>
    <div class="pf-focus-body"><span class="skel pf-score-skel"></span>${`<span class="skel pf-bar-skel"></span>`.repeat(5)}</div>`;
}

async function loadFocus() {
  const days = focusDays;
  try {
    const data = await api(`focus?days=${days}&today=${localKey(new Date())}`);
    const body = $("#pf-focus .pf-focus-body");
    if (!body || days !== focusDays) return; // left the page, or the range changed meanwhile
    body.innerHTML = focusBodyHtml(data);
    animateIn(body);
  } catch (ex) {
    const body = $("#pf-focus .pf-focus-body");
    if (body) body.innerHTML = `<div class="empty">${esc(ex.message)}</div>`;
  }
}

function focusBodyHtml(data) {
  const groups = data.groups;
  const total = groups.reduce((t, g) => t + g.load, 0);
  const prevTotal = groups.reduce((t, g) => t + g.prevLoad, 0);
  const range = `the last ${data.days} days`; // used by the empty state
  if (!total) {
    return `<div class="pf-focus-empty">
        <p><strong>Nothing logged in ${range}.</strong><br>Log a few sets and your focus shows up here.</p>
      </div>${unassignedHtml(data)}`;
  }
  // Full-body work counts toward every group when judging balance.
  const fullShare = (groups.find((g) => g.group === "Full body")?.load || 0) / FOCUS_MAIN.length;
  const mainShare = new Map(FOCUS_MAIN.map((name) => [name, ((groups.find((g) => g.group === name)?.load || 0) + fullShare) / total]));
  const entropy = [...mainShare.values()].reduce((h, p) => (p > 0 ? h - p * Math.log(p) : h), 0);
  const balance = Math.round((entropy / Math.log(FOCUS_MAIN.length)) * 100);
  const balanceWord = balance >= 75 ? "Well balanced" : balance >= 50 ? "Leaning one way" : "Very focused";
  const fair = 1 / FOCUS_MAIN.length;
  const flagged = new Map(
    FOCUS_MAIN.filter((name) => mainShare.get(name) < fair / 2).map((name) => {
      const g = groups.find((x) => x.group === name);
      const why = !g.sets ? (g.lastDay ? `Last trained ${daysAgo(g.lastDay, data.today, true)}` : "Not trained yet") : `Only ${Math.round((g.load / total) * 100)}% of your work`;
      return [name, why];
    }),
  );

  const ranked = [...groups].sort((a, b) => b.load - a.load || BODY_GROUPS.indexOf(a.group) - BODY_GROUPS.indexOf(b.group));
  const top = ranked.filter((g) => g.load).slice(0, 2);
  const pct = (g) => Math.round((g.load / total) * 100);
  const maxLoad = ranked[0].load;
  // Compared with the window before: a percentage while it reads naturally, then "2.4× the work", then just "far more".
  const before = `previous ${data.days} days`;
  const ratio = prevTotal ? total / prevTotal : null;
  const change = ratio == null ? 0 : Math.round((ratio - 1) * 100);
  const trend = ratio == null ? "" : ratio >= 10 ? `↑ far more than ${before}`
    : ratio >= 2 ? `↑ ${ratio.toFixed(1)}× ${before}`
    : change === 0 ? `same as ${before}`
    : `${change > 0 ? "↑" : "↓"} ${Math.abs(change)}% vs ${before}`;

  const rows = ranked.map((g) => {
    const why = flagged.get(g.group);
    const meta = g.sets ? `${g.sets} set${g.sets === 1 ? "" : "s"} · ${g.days} day${g.days === 1 ? "" : "s"}` : g.lastDay ? `Last trained ${daysAgo(g.lastDay, data.today, true)}` : "No sets yet";
    const share = g.load ? `${pct(g)}%` : "—";
    const list = g.exercises.length
      ? `<ul class="pf-bar-list">${g.exercises.map((e) => `<li><button data-go="#/exercise/${e.id}">
          <span>${esc(e.name)}${e.estimated ? ` <em class="pf-est" title="Body group estimated from the name">est.</em>` : ""}</span>
          <span class="muted">${e.sets} set${e.sets === 1 ? "" : "s"} · ${e.intensity}</span></button></li>`).join("")}</ul>`
      : `<p class="pf-bar-none">${why ? esc(why) + ". " : ""}Add a ${esc(g.group.toLowerCase())} exercise to bring it in.</p>`;
    return `<details class="pf-bar-row${g.load ? "" : " zero"}">
        <summary aria-label="${esc(`${g.group}: ${share} of your work, ${meta}${why ? `. Needs attention: ${why}` : ""}`)}">
          <span class="pf-bar-name">${esc(g.group)}${why ? `<span class="pf-flag">${WARN_ICON}<span>Needs attention</span></span>` : ""}</span>
          <span class="pf-bar-pct">${share}</span>
          <span class="pf-bar-track"><span class="pf-bar-fill" style="--w:${maxLoad ? (g.load / maxLoad) * 100 : 0}%"></span></span>
          <span class="pf-bar-meta">${esc(meta)}</span>
        </summary>
        ${list}
      </details>`;
  });

  return `
    ${bodyMapHtml(data)}
    <div class="pf-score">
      <div class="pf-ring" style="--p:${balance}" role="img" aria-label="Balance ${balance} out of 100">
        <span class="pf-ring-n">${balance}</span>
      </div>
      <div class="pf-score-text">
        <div class="pf-score-word">${balanceWord} <span class="pf-score-of">· balance score</span></div>
        <p>Mostly ${top.map((g) => `<strong>${esc(g.group.toLowerCase())}</strong> ${pct(g)}%`).join(", ")}${trend ? ` · ${trend.replace(/\.$/, "")}` : ""}</p>
      </div>
    </div>
    ${flagged.size ? `<div class="pf-attention">${WARN_ICON}<span><strong>Little direct work:</strong> ${[...flagged.keys()].map((n) => esc(n)).join(", ")}</span></div>` : ""}
    <details class="pf-breakdown">
      <summary><span>Breakdown by body group</span><span class="pf-chev" aria-hidden="true">⌄</span></summary>
      <div class="pf-bars">${rows.join("")}</div>
    </details>
    <details class="pf-breakdown">
      <summary><span>Breakdown by muscle</span><span class="pf-chev" aria-hidden="true">⌄</span></summary>
      ${musclesHtml(data)}
    </details>
    <details class="pf-breakdown pf-how">
      <summary><span>How this is counted</span><span class="pf-chev" aria-hidden="true">⌄</span></summary>
      <p class="pf-foot">Each logged set counts once, with hard exercises counting 3× light ones. An exercise works the muscles you picked for it; otherwise its name and catalog match decide (an incline press is upper chest, a seated calf raise the soleus), and muscles it only assists count at half strength. The transverse abdominis sits under the other abs, so it shows in the list, not on the map. Balance is how evenly your work spreads across the seven body groups, from 0 to 100.</p>
    </details>
    ${unassignedHtml(data)}`;
}

/* The body map: front and back figures, each muscle tinted by how much work reached it (five steps of one hue).
   Muscle shapes are masks cut from the figure art (public/body); a lookup image per side tells which muscle a tap hit. */

// Region order is the build order (scripts/body-map/build.mjs): a lookup pixel's red value n is regions[n - 1].
const BODY_MAP = {
  front: { w: 194, h: 441, regions: ["forearms", "obliques", "quads", "adductors", "hipflexors", "upperchest", "lowerchest", "midchest", "sidedelts", "frontdelts", "brachialis", "biceps", "upperabs", "lowerabs", "gastrocnemius", "soleus"] },
  back: { w: 204, h: 431, regions: ["lats", "triceps", "lowerback", "glutes", "hamstrings", "adductors", "abductors", "rotatorcuff", "rhomboids", "traps", "sidedelts", "reardelts", "gastrocnemius", "soleus"] },
};
const HEAT_WORDS = ["Not trained", "Barely", "Light", "Moderate", "Heavy", "Most trained"];
let bodyMapData = null;
let bodyMapPick = null;

const heatLevel = (load, max) => (load > 0 && max > 0 ? Math.max(1, Math.min(5, Math.ceil((load / max) * 5))) : 0);

function bodyMapHtml(data) {
  bodyMapData = data;
  const regions = data.regions;
  const max = Math.max(0, ...Object.values(regions).map((r) => r.load));
  const hottest = Object.entries(regions).filter(([, r]) => r.load > 0).sort((a, b) => b[1].load - a[1].load).slice(0, 3).map(([id]) => shortMuscle(id));
  const fig = (side) => {
    const m = BODY_MAP[side];
    const layers = m.regions.map((id) => {
      const lvl = heatLevel(regions[id]?.load || 0, max);
      return `<span class="pf-heat" data-region="${id}" data-level="${lvl}" style="--mask:url(/body/masks/${side}-${id}.png)"></span>`;
    }).join("");
    return `<figure class="pf-fig" data-side="${side}" style="--ar:${m.w}/${m.h}">
        <img src="/body/${side}.png" width="${m.w}" height="${m.h}" alt="" draggable="false">${layers}
        <span class="pf-plinth" aria-hidden="true"></span>
        <figcaption>${side === "front" ? "Front" : "Back"}</figcaption>
      </figure>`;
  };
  return `
    <div class="pf-map" role="img" aria-label="Body map. Most worked: ${esc(hottest.join(", ") || "nothing yet")}. The breakdown below lists every body group.">
      ${FOCUS_WATERMARK}${fig("front")}${fig("back")}
    </div>
    <div class="pf-legend" aria-hidden="true"><span>Less<br>attention</span>${[1, 2, 3, 4, 5].map((l) => `<i data-level="${l}"></i>`).join("")}<span>More<br>attention</span></div>
    <div class="pf-pick" id="pf-pick" aria-live="polite">${pickHtml(bodyMapPick, max) || `<span class="muted">${hottest.length ? `Hottest: <strong>${esc(hottest.join(", "))}</strong>. ` : ""}Tap a muscle for its numbers.</span>`}</div>`;
}

function pickHtml(id, max) {
  const r = id && bodyMapData?.regions[id];
  if (!r) return "";
  const lvl = heatLevel(r.load, max);
  const when = r.lastDay ? `last trained ${daysAgo(r.lastDay, bodyMapData.today, true)}` : "not trained yet";
  const side = BODY_MAP.front.regions.includes(id) ? "front" : "back";
  const m = BODY_MAP[side];
  return `
    <div class="pf-pick-row">
      <span class="pf-pick-fig" style="--ar:${m.w}/${m.h}" aria-hidden="true"><img src="/body/${side}.png" width="${m.w}" height="${m.h}" alt="">
        <span class="pf-heat sel" style="--mask:url(/body/masks/${side}-${id}.png)"></span></span>
      <div class="pf-pick-main">
        <div class="pf-pick-head"><strong>${esc(REGION_NAMES[id])}</strong><span class="pf-pick-level" data-level="${lvl}">${HEAT_WORDS[lvl]}</span></div>
        <div class="muted">${r.sets} direct set${r.sets === 1 ? "" : "s"} in ${bodyMapData.days} days · ${when}</div>
        ${r.top.length ? `<div class="pf-pick-from">From ${r.top.map((n) => `<b>${esc(n)}</b>`).join(", ")}</div>` : ""}
      </div>
    </div>`;
}

// Every tracked muscle, grouped, with its heat and direct sets. Tapping one selects it like a tap on the map.
function musclesHtml(data) {
  const max = Math.max(0, ...Object.values(data.regions).map((r) => r.load));
  return `<div class="pf-muscles">${Object.entries(MUSCLE_SETS).map(([group, ids]) => `
    <div class="pf-mg"><h4>${group}</h4>${ids.map((id) => {
      const r = data.regions[id] || { load: 0, sets: 0 };
      const lvl = heatLevel(r.load, max);
      return `<button type="button" class="pf-mrow${id === bodyMapPick ? " on" : ""}" data-muscle="${id}" aria-pressed="${id === bodyMapPick}">
          <i class="pf-mswatch" data-level="${lvl}"></i><span class="pf-mname">${esc(REGION_NAMES[id])}</span>
          <span class="pf-mmeta">${r.sets ? `${r.sets} set${r.sets === 1 ? "" : "s"} · ` : r.load ? "Assisted · " : ""}${HEAT_WORDS[lvl]}</span></button>`;
    }).join("")}</div>`).join("")}</div>`;
}

function selectBodyRegion(id) {
  bodyMapPick = id === bodyMapPick ? null : id;
  const max = Math.max(0, ...Object.values(bodyMapData.regions).map((r) => r.load));
  for (const el of document.querySelectorAll(".pf-heat")) el.classList.toggle("sel", el.dataset.region === bodyMapPick);
  for (const el of document.querySelectorAll(".pf-mrow")) {
    el.classList.toggle("on", el.dataset.muscle === bodyMapPick);
    el.setAttribute("aria-pressed", el.dataset.muscle === bodyMapPick);
  }
  const pick = $("#pf-pick");
  if (pick) pick.innerHTML = pickHtml(bodyMapPick, max) || `<span class="muted">Tap a muscle for its numbers.</span>`;
}

// Which muscle sits under a tap: read the side's lookup image (red channel = muscle number).
const bodyMapLookup = {};
function loadBodyLookup(side) {
  return (bodyMapLookup[side] ??= new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      resolve(ctx.getImageData(0, 0, c.width, c.height));
    };
    img.onerror = () => resolve(null);
    img.src = `/body/${side}-map.png`;
  }));
}

async function pickBodyRegion(fig, e) {
  const side = fig.dataset.side;
  const rect = fig.querySelector("img").getBoundingClientRect();
  const map = await loadBodyLookup(side);
  if (!map) return;
  const at = (dx, dy) => {
    const x = Math.round(((e.clientX - rect.left) / rect.width) * map.width) + dx;
    const y = Math.round(((e.clientY - rect.top) / rect.height) * map.height) + dy;
    return x >= 0 && y >= 0 && x < map.width && y < map.height ? map.data[(y * map.width + x) * 4] : 0;
  };
  // Forgive a near miss: look a few pixels around the finger.
  let n = at(0, 0);
  for (let r = 2; !n && r <= 8; r += 3) n = [at(r, 0), at(-r, 0), at(0, r), at(0, -r)].find(Boolean) || 0;
  selectBodyRegion(n ? BODY_MAP[side].regions[n - 1] : null);
}

app.addEventListener("click", (e) => {
  const fig = e.target.closest(".pf-fig");
  if (fig) return pickBodyRegion(fig, e);
  const row = e.target.closest(".pf-mrow");
  if (row) {
    selectBodyRegion(row.dataset.muscle);
    if (bodyMapPick) $("#pf-pick")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
});

function unassignedHtml(data) {
  if (!data.unassigned.length) return "";
  return `<p class="pf-foot pf-unassigned">Not counted, no body group yet: ${data.unassigned
    .map((x) => `<button class="link" data-go="#/exercise/${x.id}">${esc(x.name)}</button>`).join(", ")}. Set it with ${ico("pencil")} on the exercise.</p>`;
}

// Progress has four sections: Trophies (the medal case and the squad), Workouts (numbers, body
// focus, recent training, brain breaks), Body (weight and body fat with their goals) and Nutrition
// (the plan and daily calorie and macro targets).
const PROGRESS_SECTIONS = ["trophies", "workouts", "body", "nutrition"];

// Under the streak row on Workouts: Body focus, Workout history and Brain games, one at a time.
const WORKOUT_SUBS = [["focus", "Body focus"], ["history", "Workout history"], ["brain", "Brain games"]];
let workoutSub = (() => {
  try { const v = localStorage.getItem("progressSub"); return WORKOUT_SUBS.some(([id]) => id === v) ? v : "focus"; } catch { return "focus"; }
})();
function workoutSubTabs() {
  return `<div class="pg-tabs sub" role="tablist" aria-label="Workout progress">${WORKOUT_SUBS.map(([id, label]) =>
    `<button role="tab" data-act="pg-sub" data-sub="${id}" aria-selected="${id === workoutSub}" class="${id === workoutSub ? "active" : ""}">${label}</button>`).join("")}</div>`;
}

function progressTabs(section) {
  const tab = (id, label) => `<button role="tab" aria-selected="${id === section}" class="${id === section ? "active" : ""}" data-go="#/progress${id === "trophies" ? "" : `/${id}`}">${label}</button>`;
  return `<div class="pg-tabs four" role="tablist" aria-label="Progress sections">${tab("trophies", "Trophies")}${tab("workouts", "Workouts")}${tab("body", "Body")}${tab("nutrition", "Nutrition")}</div>`;
}

async function renderProgress() {
  const section = current.section;
  const bodyBox = (part, skel) => `<div id="profile-body" class="pf-plain" data-part="${part}">${skel}</div>`;
  app.innerHTML = `
    <header class="page-head"><h1>Progress</h1></header>
    ${progressTabs(section)}
    ${section === "nutrition" ? bodyBox("nutrition", `<span class="skel skel-panel"></span><span class="skel skel-stat"></span>`)
      : section === "body" ? bodyBox("body", `<div class="stats">${`<span class="skel skel-stat"></span>`.repeat(2)}</div><span class="skel skel-panel"></span>`)
      : section === "trophies" ? `${trophyCaseHtml()}
         <button class="sq-card" data-go="#/squad"><span class="sq-card-art">${idleSprite("spark", { small: true })}${idleSprite("torch", { small: true })}</span>
           <span><b>Your squad</b><small>Add friends with a code, see their workouts and medals</small></span><span class="item-chev">${CHEVRON}</span></button>`
      : `<div class="pf-kpis pf-kpis-card" id="pf-kpis">${`<span class="skel pf-kpi-skel"></span>`.repeat(4)}</div>
         ${workoutSubTabs()}
         <div data-sub-panel="focus"${workoutSub === "focus" ? "" : " hidden"}><section class="pf-card" id="pf-focus">${focusShellHtml()}</section></div>
         <div data-sub-panel="history"${workoutSub === "history" ? "" : " hidden"}><div id="pf-history">${historyShellHtml()}</div><div id="pf-recent"></div></div>
         <div data-sub-panel="brain"${workoutSub === "brain" ? "" : " hidden"}><div id="pf-brain"></div></div>`}`;
  if (section === "body" || section === "nutrition") return loadBody();
  if (section === "trophies") {
    return void loadTrophies().then(() => {
      if (current?.view === "progress" && $("#trophy-case")) $("#trophy-case").outerHTML = trophyCaseHtml();
    });
  }
  drawHistory(); // Workout history: search and filter past workouts
  const [progress] = await Promise.all([loadProgress(), loadFocus()]);
  if (current?.view !== "progress" || current.section !== "workouts" || !$("#pf-kpis")) return; // navigated away while loading
  $("#pf-kpis").innerHTML = progress.kpis;
  $("#pf-recent").innerHTML = progress.recent;
  $("#pf-brain").innerHTML = progress.brain;
  animateIn($(`[data-sub-panel="${workoutSub}"]`));
}

// The Torch Squad's settings: how chatty the characters are, Sizzle's meal reminder, Blaze's weekly goal.
function squadSettingsHtml() {
  const s = squadSettings();
  const seg = (act, value, label, on) =>
    `<button role="radio" data-act="${act}" data-choice="${value}" aria-checked="${on}" class="${on ? "active" : ""}">${label}</button>`;
  return `
    <section class="pf-card pf-settings">
      <div class="pf-setting">
        <span>Reactions<small class="pf-hint">How often the squad pops up</small></span>
        <div class="tabs theme-picker" role="radiogroup" aria-label="Squad reactions">
          ${[["full", "Full"], ["big", "Highlights"], ["off", "Off"]].map(([v, l]) => seg("squad-reactions", v, l, s.reactions === v)).join("")}
        </div>
      </div>
      <div class="pf-setting">
        <span>Meal reminder<small class="pf-hint">Sizzle checks in if nothing's logged by 3 PM</small></span>
        <div class="tabs theme-picker" role="radiogroup" aria-label="Meal reminder">
          ${seg("squad-meal-nudge", "off", "Off", !s.mealNudge)}${seg("squad-meal-nudge", "on", "On", s.mealNudge)}
        </div>
      </div>
      <label class="pf-setting">
        <span>Training days a week<small class="pf-hint">Blaze cheers when you hit it</small></span>
        <select data-f="training-days" aria-label="Training days a week">
          ${[1, 2, 3, 4, 5, 6, 7].map((n) => `<option value="${n}"${n === s.trainingDays ? " selected" : ""}>${n}</option>`).join("")}
        </select>
      </label>
    </section>`;
}

async function saveSquadSettings(changes) {
  const next = { ...squadSettings(), ...changes };
  const before = user.squad;
  user.squad = next; // show the change right away
  try {
    ({ squad: user.squad } = await api("account/settings", { method: "PUT", body: next }));
  } catch (ex) {
    user.squad = before;
    toast(ex.message, { error: true });
  }
  if (current?.view === "profile") renderProfile();
}

// Profile: who's signed in, appearance and logging out.
function renderProfile() {
  const initials = ((user.firstName[0] || "") + (user.lastName[0] || "")).toUpperCase();
  const seg = (choice) => `<button role="radio" data-act="set-theme" data-choice="${choice}" aria-checked="${choice === themeChoice()}" class="${choice === themeChoice() ? "active" : ""}">${choice[0].toUpperCase() + choice.slice(1)}</button>`;
  app.innerHTML = `
    ${topbar("", { back: "#/" })}
    <header class="page-head"><h1>Profile</h1></header>
    <section class="pf-hero">
      <div class="pf-id">
        <label class="pf-avatar-pick" title="Change your picture">
          ${avatarHtml({ id: user.id, firstName: user.firstName, lastName: user.lastName, avatarAt: user.avatarAt }, "pf-avatar")}
          <span class="pf-avatar-cam" aria-hidden="true">${CAMERA_ICON}</span>
          <input id="avatar-file" type="file" accept="image/*" hidden aria-label="Choose a profile picture">
        </label>
        <div class="pf-who">
          <h2 class="pf-name">${esc(user.firstName)} ${esc(user.lastName)}</h2>
          <div class="pf-email">${esc(user.email)}</div>
          ${user.avatarAt ? `<button type="button" class="link pf-avatar-remove" data-social="remove-avatar">Remove picture</button>` : ""}
        </div>
      </div>
    </section>
    <h2 class="section">Settings</h2>
    <section class="pf-card pf-settings">
      <div class="pf-setting">
        <span>Appearance</span>
        <div class="tabs theme-picker" role="radiogroup" aria-label="Appearance">${["auto", "light", "dark"].map(seg).join("")}</div>
      </div>
      <button class="pf-setting pf-link" data-go="#/coach"><span>${activePlan() ? "Training plan" : "Build a training plan"}</span><span class="item-chev">${CHEVRON}</span></button>
      <button class="pf-setting pf-link" data-go="#/progress/nutrition"><span>Nutrition plan and targets</span><span class="item-chev">${CHEVRON}</span></button>
      <button class="pf-setting pf-link" data-install="open"><span>Add TorchRep to your home screen</span><span class="item-chev">${CHEVRON}</span></button>
    </section>
    <h2 class="section">Torch Squad</h2>
    ${squadSettingsHtml()}
    <h2 class="section">Your data</h2>
    <section class="pf-card pf-settings">
      <a class="pf-setting pf-link" href="/api/account/export" download><span>Download my data</span><span class="item-chev">${CHEVRON}</span></a>
      <button class="pf-setting pf-link pf-danger" data-act="delete-account"><span>Delete my account</span><span class="item-chev">${CHEVRON}</span></button>
    </section>
    ${user.adminUrl ? `<section class="pf-card pf-settings">
      <a class="pf-setting pf-link" href="${esc(user.adminUrl)}/"><span>Admin panel</span><span class="item-chev">${CHEVRON}</span></a>
    </section>` : ""}
    <section class="pf-card pf-settings">
      <button class="pf-setting pf-logout" data-act="logout"><span>Log out</span><span aria-hidden="true">${LOGOUT_ICON}</span></button>
    </section>
    <p class="food-credit muted">Food data from <a href="https://fdc.nal.usda.gov" target="_blank" rel="noopener">USDA FoodData Central</a> and <a href="https://world.openfoodfacts.org" target="_blank" rel="noopener">Open Food Facts</a>. Exercises from <a href="https://github.com/yuhonas/free-exercise-db" target="_blank" rel="noopener">free-exercise-db</a>.</p>`;
}

async function renderExercise(id) {
  // Moving between an exercise's log and its stats keeps the day being viewed.
  if (keepExercise && detail?.exercise?.id === id) return current.stats ? drawExerciseStats() : drawExercise();
  app.innerHTML = topbar("", { back: "#/workouts" }) + `<span class="skel skel-panel"></span>`.repeat(3);
  const started = performance.now();
  try {
    detail = await api(`exercises/${id}`);
  } catch {
    return (location.hash = "#/workouts");
  }
  // The art for this exercise's moments, so it's ready before the first entry.
  if (detail.exercise.kind === "cardio") preloadSquad("spark/pace", "spark/longest", "spark/session");
  else preloadSquad("torch/pr", "torch/typo");
  if (!detail.sets.length) preloadSquad("torch/first", "spark/first", "blaze/first");
  if (current?.view !== "exercise" || current.id !== id) return; // navigated away while loading
  const now = new Date();
  selDay = localKey(now);
  calMonth = startOfMonth(now);
  detailsOpen = false;
  unit = "lb";
  lastWeight = lastLoggedWeight(detail.sets);
  editingSet = null;
  extraWeight = null;
  timeModeManual = false;
  if (current.stats) drawExerciseStats();
  else drawExercise();
  if (performance.now() - started > 200) animateIn(app); // it replaced visible placeholders
  if (!current.stats && !detail.sets.length) torchOffersHelp(detail.exercise);
}

// The weight of the most recently logged set, so the weight box always ghosts it. Sets logged in
// the other unit are converted to pounds, the unit shown first. (detail.sets is oldest first.)
function lastLoggedWeight(sets) {
  const style = styleFor(measureOf(detail?.exercise)); // help weight and lifted weight stay apart
  const last = sets.findLast((s) => s.weight !== null && setStyle(s) === style);
  if (!last) return "";
  return last.unit === "kg" ? String(Math.round(last.weight * LB_PER_KG * 2) / 2) : String(last.weight);
}

/* ---------- logged sets ---------- */
// Each set is a row from the server: { id, day, loggedAt, weight, unit, reps, repsLeft, repsRight }.
// loggedAt is the lifter's own wall-clock time, "YYYY-MM-DDTHH:MM:SS" (null for a few old sets).

let editingSet = null; // id of the set being edited in place
const REST_SHOWN_FOR = 60 * 60; // the live rest timer stops after an hour

const clockSecs = (t) => (t ? Number(t.slice(11, 13)) * 3600 + Number(t.slice(14, 16)) * 60 + Number(t.slice(17, 19)) : null);
function fmtSetTime(t) {
  const h = Number(t.slice(11, 13));
  return `${h % 12 || 12}:${t.slice(14, 16)}:${t.slice(17, 19)} ${h < 12 ? "AM" : "PM"}`;
}
const fmtGap = (s) =>
  s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
const fmtWeightNum = (w) => String(Number(w.toFixed(2)));
const setReps = (s) => (s.reps === null ? `L ${s.repsLeft} / R ${s.repsRight}` : String(s.reps));
const isCardioSet = (s) => s.durationSec != null && s.style !== "hold";
const setText = (s) => {
  if (isCardioSet(s)) return [fmtCardioTime(s.durationSec), s.distance ? `${fmtWeightNum(s.distance)} ${s.distanceUnit}` : "", cardioPace(s)].filter(Boolean).join(" \u00b7 ");
  const weight = s.weight === null ? "" : `${fmtWeightNum(s.weight)} ${s.unit}`;
  if (s.style === "hold") return `${fmtCardioTime(s.durationSec)} hold${s.weight ? ` \u00b7 ${weight}` : ""}`;
  if (s.style === "assisted") return `${s.weight ? `${weight} help` : "No help"} × ${setReps(s)}`;
  return `${weight || "Bodyweight"} × ${setReps(s)}`;
};
// What it takes to log this set again (undoing a delete).
const setBody = (s) => ({
  day: s.day, loggedAt: s.loggedAt, style: setStyle(s),
  ...(isCardioSet(s)
    ? { durationSec: s.durationSec, distance: s.distance ?? "", distanceUnit: s.distanceUnit }
    : { weight: s.weight ?? "", unit: s.unit, ...(s.style === "hold" ? { durationSec: s.durationSec } : s.reps === null ? { repsLeft: s.repsLeft, repsRight: s.repsRight } : { reps: s.reps }) }),
});

/* ---------- the strength log form: it follows the exercise's measure ---------- */

let extraWeight = null; // reps and holds: is the added-weight box open? null = as the last set had it

function showsAddedWeight() {
  if (extraWeight !== null) return extraWeight;
  const style = styleFor(measureOf(detail.exercise));
  const last = detail.sets.findLast((s) => setStyle(s) === style && !isCardioSet(s));
  return !!last && last.weight !== null;
}

function strengthFormHtml(x, unitLabel) {
  const measure = measureOf(x);
  const optional = measure === "reps" || measure === "hold";
  const open = !optional || showsAddedWeight();
  const label = measure === "assisted" ? "Help" : optional ? "Added" : "Weight";
  const weight = `<div class="fld" id="weight-fld"${open ? "" : " hidden"}><div class="lbl">${label} (<button type="button" class="unit-btn" data-act="toggle-unit">${unitLabel}</button>)</div>
      <input class="big" name="weight" data-ghost type="number" inputmode="decimal" min="0" step="any" aria-label="${measure === "assisted" ? "Help weight" : "Weight"}" placeholder="${esc(lastWeight)}"></div>`;
  const lastSet = detail.sets.findLast((s) => setStyle(s) === styleFor(measure) && !isCardioSet(s));
  const ghostReps = { reps: lastSet?.reps ?? lastSet?.repsLeft, repsL: lastSet?.repsLeft ?? lastSet?.reps, repsR: lastSet?.repsRight ?? lastSet?.reps };
  const reps = (name, text, aria) => `<div class="fld"><div class="lbl">${text}</div>
      <input class="big" name="${name}" data-ghost type="number" inputmode="numeric" min="0" step="1" aria-label="${aria}" placeholder="${ghostReps[name] ?? 0}"></div>`;
  let amount;
  if (measure === "hold") {
    const last = detail.sets.findLast((s) => s.style === "hold");
    amount = `<div class="fld"><div class="lbl">Time held</div>
      <input class="big" name="hold" data-ghost data-mode="sec" type="text" inputmode="numeric" pattern="[0-9:]*" autocomplete="off" enterkeyhint="done"
        aria-label="Time held, mm:ss" placeholder="${last ? timeValue(last.durationSec, "sec") : "mm:ss"}"></div>`;
  } else amount = x.split ? reps("repsL", "Left", "Left reps") + reps("repsR", "Right", "Right reps") : reps("reps", "Reps", "Reps");
  return `<div class="log-row">
      ${measure === "hold" ? amount + weight : weight + amount}
      <button class="save-btn" type="submit" aria-label="Save set">${SAVE_ICON}</button>
    </div>
    ${measure === "hold" ? `<button type="button" class="ghost hold-timer" data-act="hold-timer">Start timer</button>
      <p class="form-hint muted">Use a stopwatch or a countdown. Or type it: 45 is 45 seconds, 130 is 1:30.</p>` : ""}
    ${measure === "assisted" ? `<p class="form-hint muted">The help from the machine or band. Less help is better; 0 means none.</p>` : ""}
    ${optional ? `<button type="button" class="link weight-toggle" data-act="toggle-extra-weight" aria-expanded="${open}">${open ? "Remove added weight" : "+ Add weight"}</button>` : ""}`;
}

// A new best on a hold or an assisted or bodyweight move: Torch's banner and the badge on the set.
function celebrateRecord(set, exerciseId, { short, title, value }) {
  const win = { kind: "pr", big: true, short, text: `${title} ${value}` };
  setWins.set(set.id, win);
  lastWins.set(exerciseId, { win, at: Date.now() });
  if (!squadBig({ moment: "torch/pr", title, value })) burstFrom($(".save-btn"));
  drawSets();
  $(".sets-list .set-row")?.classList.add("just-logged");
}

// Saves a timed hold from the log form.
async function commitHold() {
  if (committing) return;
  const form = $("#log-form");
  const err = form.querySelector(".error");
  err.textContent = "";
  const durationSec = parseDuration(form.hold.value, "sec");
  if (!durationSec) return void (err.textContent = "Use Start timer, or type the time: 45 is 45 seconds.");
  const withWeight = !$("#weight-fld").hidden;
  const weight = withWeight ? form.weight.value.trim() || lastWeight : "";
  committing = true;
  if (withWeight) lastWeight = weight;
  const today = localKey(new Date());
  const firstToday = selDay === today && !exercises.some((x) => x.lastDay === today);
  const exerciseId = detail.exercise.id;
  const before = detail.sets.filter((s) => s.style === "hold");
  try {
    const { set } = await api(`exercises/${exerciseId}/sets`, { body: { day: selDay, loggedAt: nowStamp(selDay), style: "hold", durationSec, weight, unit, restSec: restBeforeSet(exerciseId) } });
    if (detail?.exercise.id !== exerciseId) return;
    detail.sets.push(set);
    sortSets();
    syncCounts();
    drawExercise();
    $(".sets-list .set-row")?.classList.add("just-logged");
    $(".save-btn")?.classList.add("logged");
    // Longer than any hold carrying at least this much.
    const lb = (s) => (s.weight === null ? 0 : toLb(s.weight, s.unit));
    const rivals = before.filter((s) => lb(s) >= lb(set) - 0.01);
    if (!before.length) {
      if (!celebrateFirstEntry(detail.exercise.name, false)) burstFrom($(".save-btn"));
    } else if (rivals.length && set.durationSec > Math.max(...rivals.map((s) => s.durationSec))) {
      celebrateRecord(set, exerciseId, { short: "Longest", title: "Longest hold!", value: fmtCardioTime(set.durationSec) });
    } else burstFrom($(".save-btn"));
    if (firstToday) blazeAfterFirstSetToday();
    if (selDay === today) sessionAfterSet(exerciseId);
  } catch (ex) {
    err.textContent = ex.message;
  } finally {
    committing = false;
  }
}

/* ---------- cardio: time and distance ---------- */

// 1925 -> "32:05", 4500 -> "1:15:00".
function fmtCardioTime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor(sec / 60) % 60;
  const s = Math.round(sec % 60);
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
// Pace: minutes per mile or km ("9:41 /mi"), or per 500 m for meters ("2:05 /500m", the rowing
// standard). Empty without a distance.
const cardioPace = (s) =>
  !s.distance ? "" : s.distanceUnit === "m"
    ? `${fmtCardioTime(Math.round((s.durationSec / s.distance) * 500))} /500m`
    : `${fmtCardioTime(Math.round(s.durationSec / s.distance))} /${s.distanceUnit}`;
// Distance units, in the order the switch steps through them.
const DIST_UNITS = ["mi", "m", "km"];
const nextDistUnit = (u) => DIST_UNITS[(DIST_UNITS.indexOf(u) + 1) % DIST_UNITS.length];
/* Time is typed timer-style on the number pad: digits fill from the right, so 3-2-1-5 reads
   32:15 and 1-0-0-0-0 reads 1:00:00. No colon to find (phone number pads don't have one). */
const timeDigits = (v) => String(v).replace(/\D/g, "").replace(/^0+/, "").slice(-6);
function fmtTimeDigits(d) {
  if (!d) return "";
  const p = d.padStart(3, "0");
  const ss = p.slice(-2);
  const mm = p.slice(-4, -2);
  const hh = p.slice(0, -4);
  return hh ? `${Number(hh)}:${mm.padStart(2, "0")}:${ss}` : `${mm.padStart(2, "0")}:${ss}`; // mm:ss, so the shape shows
}
/* Two ways to type time, switched on the Time label (like mi / m / km). Both read mm:ss; the
   switch picks which end the digits fill from:
   "min": minutes first, for longer sessions (3-0 is 30:00, 3-0-1-5 is 30:15),
   "sec": seconds first, timer-style, for short efforts (4-5 is 00:45, 3-2-1-5 is 32:15).
   A typed colon works in both. It follows the distance unit (m means sec; mi and km mean min)
   until switched by hand. */
let timeMode = "min";
let timeModeManual = false; // switched by hand while this exercise is open
const autoTimeMode = (last) => (last && last.durationSec % 60 ? "sec" : distUnit === "m" ? "sec" : "min");
const timeHint = (mode) => (mode === "min" ? "Minutes first: type 30 for 30:00, or 3015 for 30:15." : "Seconds first: type 45 for 00:45, or 3215 for 32:15.");
// Min mode, as typed: digits with a colon after the minutes ("30", "30:1", "30:15", "120:00").
function fmtMinutesFirst(raw) {
  const v = String(raw).replace(/[^\d:]/g, "");
  const [m = "", ...rest] = v.split(":");
  if (rest.length) return `${m.slice(0, 3)}:${rest.join("").slice(0, 2)}`; // their own colon
  return m.length > 2 ? `${m.slice(0, 2)}:${m.slice(2, 4)}` : m;
}
const timeValue = (sec, mode) => {
  const mm = `${pad(Math.floor(sec / 60))}:${pad(Math.round(sec % 60))}`;
  return mode === "min" ? mm : fmtTimeDigits(timeDigits(fmtCardioTime(sec)));
};

// Seconds from the field, or null when empty. Generous: 90:00 is 90 minutes, 0:75 is 1:15.
function parseDuration(text, mode = "sec") {
  if (mode === "min") {
    const [m = "", s = ""] = fmtMinutesFirst(text).split(":");
    return Number(m || 0) * 60 + Number(s.padEnd(2, "0")) || null; // "30:1" is 30:10
  }
  const p = timeDigits(text).padStart(6, "0");
  const sec = Number(p.slice(0, 2)) * 3600 + Number(p.slice(2, 4)) * 60 + Number(p.slice(4));
  return sec || null;
}
// Keeps the time field formatted as digits are typed or deleted, with the cursor at the end.
function formatTimeInput(el) {
  el.value = el.dataset.mode === "min" ? fmtMinutesFirst(el.value) : fmtTimeDigits(timeDigits(el.value));
  el.setSelectionRange?.(el.value.length, el.value.length);
}
let distUnit = "mi"; // the distance unit in the log form
// The newest cardio entry, to ghost its time and distance in the form.
const lastCardio = (sets) => sets.findLast(isCardioSet) || null;
const nowStamp = (day) => {
  const d = new Date();
  return `${day}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

// The selected day's sets, oldest first, with each one's number and the rest before it.
function daySets() {
  const list = detail.sets.filter((s) => s.day === selDay);
  return list.map((s, i) => {
    const prev = list[i - 1];
    const gap = prev?.loggedAt && s.loggedAt ? clockSecs(s.loggedAt) - clockSecs(prev.loggedAt) : null;
    // A guided workout saved the rest actually taken; otherwise the time since the set before.
    return { s, n: i + 1, rest: prev && s.restSec != null ? s.restSec : gap !== null && gap >= 0 ? gap : null };
  });
}

function setsHtml() {
  const rows = daySets();
  const head = `<div class="sets-head"><h3>Sets${rows.length ? ` <span class="sets-count">${rows.length}</span>` : ""}</h3><span id="rest-timer" aria-live="off"></span></div>`;
  if (!rows.length) return `${head}<p class="sets-empty muted">No sets on this day yet.</p>`;
  // Newest first, so the set just logged is right under the form.
  return `${head}<ol class="sets-list">${rows.reverse().map(({ s, n, rest }) => (s.id === editingSet ? setEditHtml(s, n) : `
    <li class="set-row">
      <button type="button" class="set-main" data-act="edit-set" data-id="${s.id}" aria-label="Set ${n}: ${esc(setText(s))}. Edit">
        <span class="set-n">${n}</span>
        <span class="set-what">${esc(setText(s))}${setWins.has(s.id) && setWins.get(s.id).kind !== "match" ? `<em class="set-win ${setWins.get(s.id).kind}">${esc(setWins.get(s.id).short)}</em>` : ""}</span>
        <span class="set-when">${s.loggedAt ? fmtSetTime(s.loggedAt) : ""}${rest !== null ? `<em>rest ${fmtGap(rest)}</em>` : ""}</span>
      </button>
    </li>`)).join("")}</ol>`;
}

function setEditHtml(s, n) {
  if (isCardioSet(s)) return cardioEditHtml(s, n);
  const hold = s.style === "hold";
  const num = (name, value, label, mode = "numeric") =>
    `<label class="set-fld"><span>${label}</span><input name="${name}" data-ghost type="number" inputmode="${mode}" min="0" step="${mode === "decimal" ? "any" : "1"}" value="${value ?? ""}"></label>`;
  return `
    <li class="set-row editing">
      <form class="set-edit" data-id="${s.id}" data-unit="${s.unit}" novalidate>
        <span class="set-n">${n}</span>
        <div class="set-fields">
          ${hold ? `<label class="set-fld"><span>Time held</span><input name="hold" data-ghost data-mode="sec" type="text" inputmode="numeric" pattern="[0-9:]*" autocomplete="off" value="${fmtCardioTime(s.durationSec)}"></label>` : ""}
          <label class="set-fld"><span>${s.style === "assisted" ? "Help" : hold ? "Added" : "Weight"} (<button type="button" class="unit-btn" data-act="set-edit-unit">${s.unit === "lb" ? "Lb" : "Kg"}</button>)</span>
            <input name="weight" data-ghost type="number" inputmode="decimal" min="0" step="any" value="${s.weight ?? ""}" placeholder="${s.style === "assisted" ? "0" : "Bodyweight"}"></label>
          ${hold ? "" : s.reps === null ? num("repsLeft", s.repsLeft, "Left") + num("repsRight", s.repsRight, "Right") : num("reps", s.reps, "Reps")}
        </div>
        <p class="error" role="alert"></p>
        <div class="set-edit-actions">
          <button type="button" class="link set-delete" data-act="delete-set" data-id="${s.id}">Delete</button>
          <button type="button" class="ghost" data-act="cancel-set-edit">Cancel</button>
          <button type="submit" class="primary">Save</button>
        </div>
      </form>
    </li>`;
}

// The target strip above the cardio log form: the target, and how the selected day stacks up
// (its time and distance added together), with a check once it's reached.
function cardioTargetHtml() {
  const x = detail.exercise;
  const wantDist = x.tracks !== "time" && x.targetDistance > 0;
  if (!x.targetSec && !wantDist) return `<span id="cardio-target" hidden></span>`;
  const day = detail.sets.filter((s) => s.day === selDay && isCardioSet(s));
  const sec = day.reduce((t, s) => t + s.durationSec, 0);
  const unit = x.targetUnit || "mi";
  const dist = day.reduce((t, s) => t + (s.distance ? (s.distance * METERS[s.distanceUnit || unit]) / METERS[unit] : 0), 0);
  const part = (label, have, want, text) => {
    const done = have >= want;
    return `<div class="ct-part${done ? " done" : ""}">
      <span class="ct-k">${label}</span>
      <span class="ct-v"><b>${text(have)}</b> / ${text(want)}${done ? ` <span class="ct-check" aria-label="Reached">✓</span>` : ""}</span>
      <span class="ct-bar"><i style="width:${Math.min(100, (have / want) * 100)}%"></i></span>
    </div>`;
  };
  const parts = [
    x.targetSec ? part("Time", sec, x.targetSec, fmtCardioTime) : "",
    wantDist ? part("Distance", dist, x.targetDistance, (v) => `${fmtWeightNum(Math.round(v * 100) / 100)} ${unit}`) : "",
  ];
  const all = (!x.targetSec || sec >= x.targetSec) && (!wantDist || dist >= x.targetDistance);
  return `<div class="cardio-target${all ? " hit" : ""}" id="cardio-target">
    <span class="ct-badge">${cardioArt(cardioIcon(x.name, x.icon), 52)}</span>
    <div class="ct-main"><span class="ct-title">${all ? "Target hit!" : "Target"}</span>${parts.join("")}</div>
  </div>`;
}
const targetText = (x) => [x.targetSec ? `${Math.round(x.targetSec / 60)} min` : "", x.tracks !== "time" && x.targetDistance ? `${fmtWeightNum(x.targetDistance)} ${x.targetUnit || "mi"}` : ""]
  .filter(Boolean).join(" · ");

function cardioFormHtml() {
  const last = lastCardio(detail.sets);
  const x = detail.exercise;
  if (!timeModeManual) distUnit = last?.distanceUnit || x.distUnit || "mi";
  const distance = x.tracks !== "time"; // "Time only" exercises skip the distance box
  if (!timeModeManual) timeMode = autoTimeMode(last);
  const ghost = last ? timeValue(last.durationSec, timeMode) : "mm:ss";
  return `${cardioTargetHtml()}<div class="log-row">
      <div class="fld"><div class="lbl">Time (<button type="button" class="unit-btn" data-act="toggle-time-mode">${timeMode}</button>)</div>
        <input class="big" name="duration" data-ghost data-mode="${timeMode}" type="text" inputmode="numeric" pattern="[0-9:]*" autocomplete="off" enterkeyhint="done"
          aria-label="Time, mm:ss, ${timeMode === "min" ? "minutes first" : "seconds first"}" placeholder="${ghost}"></div>
      ${distance ? `<div class="fld"><div class="lbl">Distance (<button type="button" class="unit-btn" data-act="toggle-dist-unit">${distUnit}</button>)</div>
        <input class="big" name="distance" type="number" inputmode="decimal" min="0" step="any" enterkeyhint="done" aria-label="Distance (optional)"
          placeholder="${last?.distance ? fmtWeightNum(last.distance) : "0.0"}"></div>` : ""}
      <button class="save-btn" type="submit" aria-label="Save">${SAVE_ICON}</button>
    </div>
    <p class="form-hint muted"><span id="time-hint">${timeHint(timeMode)}</span>${last ? ` Save with ${distance ? "both boxes" : "the box"} empty to repeat ${esc(setText(last))}.` : ""}</p>`;
}

// Switches how time is typed, converting whatever is already in the box.
function setTimeMode(mode) {
  const form = $("#log-form");
  const input = form?.elements.duration;
  if (!input || input.dataset.mode === mode) return;
  const sec = parseDuration(input.value, input.dataset.mode);
  timeMode = mode;
  input.dataset.mode = mode;
  input.value = sec ? timeValue(sec, mode) : "";
  input.setAttribute("aria-label", `Time, mm:ss, ${mode === "min" ? "minutes first" : "seconds first"}`);
  form.querySelector('[data-act="toggle-time-mode"]').textContent = mode;
  $("#time-hint").textContent = timeHint(mode);
}

function cardioEditHtml(s, n) {
  return `
    <li class="set-row editing">
      <form class="set-edit" data-id="${s.id}" data-dist-unit="${s.distanceUnit || distUnit}" novalidate>
        <span class="set-n">${n}</span>
        <div class="set-fields">
          <label class="set-fld"><span>Time</span><input name="duration" data-ghost type="text" inputmode="numeric" pattern="[0-9:]*" autocomplete="off" value="${fmtCardioTime(s.durationSec)}"></label>
          <label class="set-fld"><span>Distance (<button type="button" class="unit-btn" data-act="set-edit-dist-unit">${s.distanceUnit || distUnit}</button>)</span>
            <input name="distance" type="number" inputmode="decimal" min="0" step="any" value="${s.distance ?? ""}" placeholder="Optional"></label>
        </div>
        <p class="error" role="alert"></p>
        <div class="set-edit-actions">
          <button type="button" class="link set-delete" data-act="delete-set" data-id="${s.id}">Delete</button>
          <button type="button" class="ghost" data-act="cancel-set-edit">Cancel</button>
          <button type="submit" class="primary">Save</button>
        </div>
      </form>
    </li>`;
}

// Reads a cardio entry from a form: { durationSec, distance, distanceUnit } or { error }.
// In the log form, both boxes empty means "the same as last time".
function readCardio(form, unitOfDistance, { repeatLast = false } = {}) {
  const f = form.elements;
  const last = repeatLast ? lastCardio(detail.sets) : null;
  const d = f.distance?.value.trim() ?? ""; // "Time only" exercises have no distance box
  if (last && !f.duration.value.trim() && !d) {
    return { durationSec: last.durationSec, distance: last.distance ?? "", distanceUnit: last.distanceUnit || unitOfDistance };
  }
  const durationSec = parseDuration(f.duration.value, f.duration.dataset.mode);
  if (!durationSec) return { error: "Enter the time: type digits, like 3215 for 32:15." };
  if (d && !(Number(d) > 0)) return { error: "Enter a distance above 0, or leave it empty." };
  return { durationSec, distance: d ? Number(d) : "", distanceUnit: unitOfDistance };
}

// Saves a cardio entry from the log form.
async function commitCardio() {
  if (committing) return;
  const form = $("#log-form");
  const err = form.querySelector(".error");
  err.textContent = "";
  const c = readCardio(form, distUnit, { repeatLast: true });
  if (c.error) return void (err.textContent = c.error);
  committing = true;
  const today = localKey(new Date());
  const firstToday = selDay === today && !exercises.some((x) => x.lastDay === today);
  const exerciseId = detail.exercise.id;
  const before = detail.sets.filter(isCardioSet); // for Spark's records
  try {
    const { set } = await api(`exercises/${exerciseId}/sets`, { body: { day: selDay, loggedAt: nowStamp(selDay), ...c, restSec: restBeforeSet(exerciseId) } });
    if (detail?.exercise.id !== exerciseId) return;
    detail.sets.push(set);
    sortSets();
    syncCounts();
    drawExercise();
    $(".sets-list .set-row")?.classList.add("just-logged");
    $(".save-btn")?.classList.add("logged");
    if (!before.length && celebrateFirstEntry(detail.exercise.name, true)) { /* the squad cheers the first entry */ }
    else if (!sparkAfterCardio(before, set)) burstFrom($(".save-btn"));
    if (firstToday) blazeAfterFirstSetToday();
    if (selDay === today) sessionAfterSet(exerciseId); // a guided workout: on to what's next
  } catch (ex) {
    err.textContent = ex.message;
  } finally {
    committing = false;
  }
}

// Redraws just the sets, leaving the form and notes (and anything being typed) alone.
function drawSets() {
  const box = $("#sets-box");
  if (!box) return;
  box.innerHTML = setsHtml();
  tickRest();
  box.querySelector(".set-edit input")?.focus();
}

// The "Resting 1:23" above the sets, while looking at today. In a guided workout it shows the
// workout's own rest and nothing else; otherwise, the time since the newest set, for up to an hour.
let restTimer = null;
function tickRest() {
  const el = $("#rest-timer");
  if (!el) return void (clearInterval(restTimer), (restTimer = null));
  const today = localKey(new Date());
  let since = null;
  if (selDay === today && session) since = restingFor();
  else if (selDay === today) {
    const last = daySets().at(-1)?.s;
    let over = "";
    try { over = localStorage.getItem(REST_OVER_KEY) || ""; } catch { /* storage blocked */ }
    if (last?.loggedAt && last.loggedAt > over) since = clockSecs(nowStamp(today)) - clockSecs(last.loggedAt);
  }
  const show = since !== null && since >= 0 && since < REST_SHOWN_FOR;
  el.textContent = show ? `Resting ${fmtGap(since)}` : "";
  if (show && !restTimer) restTimer = setInterval(tickRest, 1000);
  if (!show && restTimer) clearInterval(restTimer), (restTimer = null);
}

// Days with sets or a note, for the calendar dots and the list counts.
const trainedDays = () =>
  new Set([...detail.sets.map((s) => s.day), ...Object.keys(detail.notes).filter((k) => (detail.notes[k] || "").trim())]);

function startOfWeek(d) {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  s.setDate(s.getDate() - s.getDay()); // back up to Sunday
  return s;
}

const startOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);

const DOW = ["S", "M", "T", "W", "T", "F", "S"];

function lastEntryLabel(recorded) {
  const last = [...recorded].sort().pop(); // keys are YYYY-MM-DD, so lexical sort = chronological
  return last
    ? `<button class="link last-entry" data-act="go-last" data-day="${last}"><i class="dot"></i> Last entry ${fmtShort(last)}</button>`
    : `<span><i class="dot"></i> No entries yet</span>`;
}

// A small month, for jumping to a day that was trained. Days from the months either side fill out the weeks.
function calendarHtml(recorded) {
  const today = localKey(new Date());
  const month = calMonth.getMonth();
  const first = startOfWeek(calMonth);
  const daysIn = new Date(calMonth.getFullYear(), month + 1, 0).getDate();
  const weeks = Math.ceil((calMonth.getDay() + daysIn) / 7);
  const cells = [];
  for (let i = 0; i < weeks * 7; i++) {
    const d = new Date(first);
    d.setDate(first.getDate() + i);
    const key = localKey(d);
    const cls = ["mday", d.getMonth() !== month && "out", recorded.has(key) && "on", key === selDay && "sel", key === today && "today"].filter(Boolean).join(" ");
    cells.push(`<button class="${cls}" data-act="pick-day" data-day="${key}" aria-label="${fmtDay(d)}${recorded.has(key) ? ", trained" : ""}"><span>${d.getDate()}</span></button>`);
  }
  const title = calMonth.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  return `
    <section class="panel cal">
      <div class="cal-head">
        <button class="icon-btn" data-act="week" data-d="-1" aria-label="Previous month">‹</button>
        <strong>${title}</strong>
        <button class="icon-btn" data-act="week" data-d="1" aria-label="Next month">›</button>
      </div>
      <div class="week-grid month-grid" style="--weeks:${weeks}">${DOW.map((d) => `<span class="mdow">${d}</span>`).join("")}${cells.join("")}</div>
      <div class="cal-foot">${lastEntryLabel(recorded)}<button class="link" data-act="today">Today</button></div>
    </section>`;
}

const SAVE_ICON = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>`;
// Split-pane glyph: one box divided down the middle, for logging left/right reps.
const SPLIT_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="12" y1="4" x2="12" y2="20"/></svg>`;
// Brain glyph: two hemispheres, for the Sudoku brain break.
const CHART_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M21 20H3"/></svg>`;
const BRAIN_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5a2.5 2.5 0 0 0-5 0 2.5 2.5 0 0 0-2 4 2.5 2.5 0 0 0 .5 4.5A2.5 2.5 0 0 0 7 18a2.5 2.5 0 0 0 5 0z"/><path d="M12 5a2.5 2.5 0 0 1 5 0 2.5 2.5 0 0 1 2 4 2.5 2.5 0 0 1-.5 4.5A2.5 2.5 0 0 1 17 18a2.5 2.5 0 0 1-5 0z"/></svg>`;

// Every exercise sits in one body group, so training focus can be summed up; intensity says how taxing it is.
const BODY_GROUPS = ["Chest", "Back", "Shoulders", "Arms", "Core", "Legs", "Glutes", "Full body"];
const INTENSITIES = [
  ["Light", "Stretches, warm-ups, mobility"],
  ["Moderate", "Isolation, machines, cardio"],
  ["Hard", "Heavy compound lifts, jumps"],
];
const FOCUS_MAIN = BODY_GROUPS.filter((g) => g !== "Full body"); // the groups balance is judged across
// Under an exercise's muscle picker: whose choice the chips show.
function autoMusclesText(x) {
  if (x.muscles) return `Every muscle you pick counts fully. <button type="button" class="link" data-act="reset-muscles">Reset to automatic</button>`;
  if (!(x.autoMuscles || []).length) return "Pick every muscle it works.";
  return `Picked for you from the exercise${x.autoAssists?.length ? `; <span class="exn-assist-key">dashed</span> ones it assists count half` : ""}. Tap to change.`;
}
// What the exercise's picker shows: the user's picks, else the automatic ones (with muscles it assists).
const detailPicks = (x) => (x.muscles ? { picked: x.muscles.split(","), assists: [] } : { picked: x.autoMuscles || [], assists: x.autoAssists || [] });

// The muscles tracked, grouped as lifters name them (matches MUSCLES in src/index.js).
const MUSCLE_SETS = {
  Chest: ["upperchest", "midchest", "lowerchest"],
  Back: ["lats", "traps", "rhomboids", "lowerback", "rotatorcuff"],
  Shoulders: ["frontdelts", "sidedelts", "reardelts"],
  Arms: ["biceps", "triceps", "brachialis", "forearms"],
  Legs: ["quads", "hamstrings", "glutes", "adductors", "abductors", "hipflexors"],
  Calves: ["gastrocnemius", "soleus"],
  Core: ["upperabs", "lowerabs", "obliques", "transverse"],
};
// Muscles to pick from for an exercise in each body group.
const GROUP_MUSCLES = {
  Chest: MUSCLE_SETS.Chest, Back: MUSCLE_SETS.Back, Shoulders: MUSCLE_SETS.Shoulders, Arms: MUSCLE_SETS.Arms, Core: MUSCLE_SETS.Core,
  Legs: [...MUSCLE_SETS.Legs, ...MUSCLE_SETS.Calves], Glutes: ["glutes", "abductors", "adductors", "hamstrings"],
  "Full body": Object.values(MUSCLE_SETS).flat(),
};
const REGION_NAMES = {
  upperchest: "Upper chest", midchest: "Middle chest", lowerchest: "Lower chest",
  lats: "Lats", traps: "Traps", rhomboids: "Rhomboids", lowerback: "Lower back (erectors)", rotatorcuff: "Rotator cuff",
  frontdelts: "Front delts", sidedelts: "Side delts", reardelts: "Rear delts",
  biceps: "Biceps", triceps: "Triceps", brachialis: "Brachialis", forearms: "Forearms",
  quads: "Quadriceps", hamstrings: "Hamstrings", glutes: "Glutes", adductors: "Adductors (inner thighs)", abductors: "Abductors (outer hips)", hipflexors: "Hip flexors",
  gastrocnemius: "Gastrocnemius", soleus: "Soleus",
  upperabs: "Upper abs", lowerabs: "Lower abs", obliques: "Obliques", transverse: "Transverse abdominis",
};
const shortMuscle = (id) => REGION_NAMES[id].replace(/ \(.*\)/, "");
// Checkbox chips for every muscle an exercise hits: its body group's muscles first, the rest of the body under
// "More muscles" (open when something there is picked). A squat can be quads, glutes and hamstrings.
function muscleChips(group, picked, name, assists = []) {
  const main = group === "Full body" ? [] : GROUP_MUSCLES[group] || [];
  const chip = (m) => `<label class="exn-chip${assists.includes(m) ? " assist" : ""}"><input type="checkbox" name="${name}" value="${m}"${picked.includes(m) ? " checked" : ""}><span>${esc(shortMuscle(m))}</span></label>`;
  const sets = Object.entries(MUSCLE_SETS).map(([set, ids]) => [set, ids.filter((m) => !main.includes(m))]).filter(([, ids]) => ids.length);
  const setsHtml = sets.map(([set, ids]) => `<div class="mp-set"><h5>${set}</h5><div class="exn-groups exn-muscles">${ids.map(chip).join("")}</div></div>`).join("");
  if (!main.length) return setsHtml;
  const open = sets.some(([, ids]) => ids.some((m) => picked.includes(m) || assists.includes(m)));
  return `<div class="exn-groups exn-muscles">${main.map(chip).join("")}</div>
    <details class="mp-more"${open ? " open" : ""}><summary>More muscles</summary>${setsHtml}</details>`;
}

const INFO_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><path d="M12 7.5v.01"/></svg>`;

function drawExercise() {
  const y = window.scrollY;
  const { exercise: x, notes } = detail;
  const back = x.folderId != null ? `#/folder/${x.folderId}` : "#/workouts";
  const recorded = trainedDays();
  const sub = [x.equipment, x.muscle].filter(Boolean).join(" · ");
  const unitLabel = unit === "lb" ? "Lb" : "Kg";

  app.innerHTML = `
    ${topbar("", {
      back,
      right: `<button class="icon-btn" data-act="exercise-guide" aria-label="How to do it" title="How to do it">${INFO_ICON}</button>
              <button class="icon-btn" data-go="#/exercise/${x.id}/stats" aria-label="Stats" title="Stats">${CHART_ICON}</button>
              <button class="icon-btn" data-act="open-sudoku" aria-label="Brain break" title="Brain break">${BRAIN_ICON}</button>
              ${x.kind === "cardio" || measureOf(x) === "hold" ? "" : `<button class="icon-btn${x.split ? " on" : ""}" data-act="toggle-split" aria-pressed="${x.split ? "true" : "false"}" aria-label="${x.split ? "Stop logging left and right separately" : "Split into left and right"}" title="Left / right split">${SPLIT_ICON}</button>`}
              <button class="icon-btn" data-act="toggle-details" aria-label="Edit details" title="Edit details">${EDIT_ICON}</button>
              <button class="icon-btn danger" data-act="delete-exercise" aria-label="Delete exercise" title="Delete">${TRASH_ICON}</button>`,
    })}
    ${sessionBarHtml(x)}
    <header class="hdr">
      <div class="eyebrow">Exercise Journal</div>
      <h1 id="hdr-name">${esc(x.name)}</h1>
      <div class="sub" id="hdr-sub" ${sub ? "" : "hidden"}>${esc(sub)}</div>
    </header>
    ${isArchived(x.id) ? `<div class="archived-banner">${ARCHIVE_ICON}<span>Archived. It's out of your lists, and its history is kept.</span><button type="button" class="restore-btn" data-act="restore-exercise" data-id="${x.id}">Restore</button></div>` : ""}
    ${coachTargetHtml(x, detail.sets)}

    <section class="exd-screen" ${detailsOpen ? "" : "hidden"}>
     <div class="exd-top">
      <h2>Exercise settings</h2>
      <button type="button" class="primary exd-done" data-act="toggle-details">Done</button>
     </div>
     <div class="exd-scroll"><div class="panel details">
      <label>Name <input data-f="exname" value="${esc(x.name)}" maxlength="80"></label>
      <label>What it tracks
        <select data-f="type">
          ${[["weight", "Weight + reps"], ["reps", "Just reps (weight optional)"], ["hold", "Time: a hold (weight optional)"],
            ["cardio-time", "Time: cardio"], ["cardio-distance", "Time + distance"], ["assisted", "Assisted: help weight + reps"]].map(([v, t]) =>
            `<option value="${v}"${v === (x.kind === "cardio" ? `cardio-${x.tracks === "time" ? "time" : "distance"}` : measureOf(x)) ? " selected" : ""}>${t}</option>`).join("")}
        </select>
      </label>
      ${x.kind === "cardio" ? `<fieldset class="exn-set">
        <legend>Icon</legend>
        <div class="exn-icons">${CARDIO_ICON_CHOICES.map((k) => cardioIconPick(k, k === cardioIcon(x.name, x.icon), `name="exd-icon" data-f="icon"`)).join("")}</div>
      </fieldset>
      <div class="row exd-targets">
        <label>Target time <span class="exn-tin"><input data-f="targetMin" data-ghost type="number" inputmode="numeric" min="1" max="1440" step="1" placeholder="None"
          value="${x.targetSec ? Math.round(x.targetSec / 60) : ""}"><em>min</em></span></label>
        ${x.tracks !== "time" ? `<label>Target distance <span class="exn-tin"><input data-f="targetDistance" type="number" inputmode="decimal" min="0" step="any" placeholder="None"
          value="${x.targetDistance || ""}"><select data-f="targetUnit" aria-label="Target distance unit">
          ${DIST_UNITS.map((u) => `<option${u === (x.targetUnit || x.distUnit || "mi") ? " selected" : ""}>${u}</option>`).join("")}</select></span></label>` : ""}
      </div>
      ${x.tracks !== "time" ? `<label>Distance in
        <select data-f="distUnit">
          <option value=""${!x.distUnit ? " selected" : ""}>Same as last time</option>
          ${[["mi", "Miles"], ["km", "Kilometers"], ["m", "Meters"]].map(([v, t]) => `<option value="${v}"${v === x.distUnit ? " selected" : ""}>${t}</option>`).join("")}
        </select>
      </label>` : ""}` : ""}
      <div class="row">
        <label>Equipment <input data-f="equipment" value="${esc(x.equipment)}" maxlength="80" placeholder="Barbell"></label>
        <label>Muscle <input data-f="muscle" value="${esc(x.muscle)}" maxlength="80" placeholder="Triceps"></label>
      </div>
      <div class="row">
        <label>Body group
          <select data-f="bodyGroup">
            <option value="">Not set</option>
            ${BODY_GROUPS.map((g) => `<option${g === x.bodyGroup ? " selected" : ""}>${g}</option>`).join("")}
          </select>
        </label>
        <label>Intensity
          <select data-f="intensity">
            <option value="">Not set</option>
            ${INTENSITIES.map(([v]) => `<option${v === x.intensity ? " selected" : ""}>${v}</option>`).join("")}
          </select>
        </label>
      </div>
      <fieldset class="exn-set exd-muscles">
        <legend>Muscles it hits</legend>
        <p class="exd-auto muted" id="exd-auto">${autoMusclesText(x)}</p>
        <div id="exd-muscles">${muscleChips(x.bodyGroup, detailPicks(x).picked, "exd-muscle", detailPicks(x).assists)}</div>
      </fieldset>
      <label>Folder
        <select data-f="folder">
          <option value="">None</option>
          ${folders.map((f) => `<option value="${f.id}" ${f.id === x.folderId ? "selected" : ""}>${esc(f.name)}</option>`).join("")}
        </select>
      </label>
      <div class="exd-danger">
        ${isArchived(x.id)
          ? `<button type="button" class="ghost" data-act="restore-exercise" data-id="${x.id}">Restore exercise</button>`
          : `<button type="button" class="ghost" data-act="archive-exercise" data-id="${x.id}">${ARCHIVE_ICON}<span>Archive exercise</span></button>`}
        <button type="button" class="ghost danger-text" data-act="delete-exercise">${TRASH_ICON}<span>Delete exercise</span></button>
        <p class="muted">Archiving hides it from your lists and keeps everything logged. Deleting removes it and its history for good.</p>
      </div>
     </div></div>
    </section>

    ${calendarHtml(recorded)}

    <section class="panel">
      <h2 class="day-title">${fmtDay(keyToDate(selDay))}</h2>
      <form id="log-form" novalidate>
        ${x.kind === "cardio" ? cardioFormHtml() : strengthFormHtml(x, unitLabel)}
        <p class="error" role="alert"></p>
      </form>
      <div id="sets-box" class="sets-box">${setsHtml()}</div>
    </section>

    <section class="panel">
      <div class="notes-head"><h2>Workout Notes</h2><span id="note-status" class="muted">Ready</span></div>
      <div class="notes-box">
        <div class="eyebrow">Personal notes</div>
        <textarea data-f="note" rows="4" maxlength="5000" placeholder="How did it feel? Anything to try next time?">${esc(notes[selDay] || "")}</textarea>
      </div>
    </section>`;
  window.scrollTo(0, y);
  tickRest();
  playExerciseMotion();
}

// What the next exercise redraw should animate: "day", "details", or a week step of -1 or 1.
let exerciseMotion = null;

function playExerciseMotion() {
  const motion = exerciseMotion;
  exerciseMotion = null;
  if (!motion || !motionOK()) return;
  if (typeof motion === "number") {
    $(".week-grid")?.animate([{ opacity: 0, transform: `translateX(${motion * 32}px)` }, { opacity: 1, transform: "none" }], { duration: 220, easing: EASE_OUT });
    return;
  }
  if (motion === "details") {
    $(".exd-screen")?.animate([{ opacity: 0, transform: "translateY(24px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: EASE_OUT });
    return;
  }
  $(".wday.sel")?.classList.add("pop");
  for (const el of document.querySelectorAll(".day-title, .notes-box")) el.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 200, easing: EASE_OUT });
}

// Eases in content that replaced something already on screen.
function animateIn(el) {
  el.classList.remove("content-in");
  void el.offsetWidth;
  el.classList.add("content-in");
}

/* ---------- routing ---------- */

const TAB_ORDER = { home: 0, workouts: 1, cardio: 2, studio: 3, meals: 4, brain: 5, share: 6, profile: 7 };

// The streak, squad and trophy buttons at the top of Home drop their page down from the top, and
// going Home from one lifts it back up. (Profile slides in from the right like any page.)
let dropNext = false;
document.addEventListener("click", (e) => { if (e.target.closest("[data-drop]")) dropNext = true; }, true);

// Which way a move between screens should slide: deeper or rightward goes forward.
function navDirection(from, to) {
  if (!from) return "fade";
  const inStudio = (v) => v.view === "studio" || (v.view === "coach" && ["plan", "history"].includes(v.coachSub));
  if (inStudio(from) && inStudio(to)) return "soft"; // the studio's tiles and Plan melt into each other: no slide
  if (to.dropped) return "down";
  if (from.dropped && (to.view || "") === "") return "up";
  const place = ({ view, id, stats, recipes, recipe, section, studioPlan }) => {
    if (view === "progress") return [TAB_ORDER.home, 1 + PROGRESS_SECTIONS.indexOf(section)];
    if (view === "brain") return [TAB_ORDER.brain, 0];
    if (view === "studio" || view === "coach") return [TAB_ORDER.studio, view === "coach" ? 2 : studioPlan ? 1 : 0];
    if (view === "meals" || view === "profile") return [TAB_ORDER[view], recipe ? 3 : recipes ? 2 : stats ? 1 : 0];
    if (view === "plan") return [TAB_ORDER.home, 10 + (id || 0)];
    if (view === "workouts") return [TAB_ORDER.workouts, 0];
    if (view === "cardio") return [TAB_ORDER.cardio, 0];
    if (view === "exercise") return [TAB_ORDER.workouts, stats ? 101 : 100];
    if (view === "folder") {
      let depth = 1;
      for (let f = folders.find((x) => x.id === id); f?.parentId != null; f = folders.find((x) => x.id === f.parentId)) depth++;
      return [TAB_ORDER.workouts, depth];
    }
    return [0, 0];
  };
  if (from.view === "meals" && to.view === "meals" && !from.recipe && !to.recipe && !from.recipes && !to.recipes) return "tab"; // Log <-> Stats: the lab stays put, only the content changes
  const [tabA, depthA] = place(from);
  const [tabB, depthB] = place(to);
  if (tabA !== tabB) return tabB > tabA ? "forward" : "back";
  if (depthA !== depthB) return depthB > depthA ? "forward" : "back";
  return "fade";
}

let keepExercise = false;

function renderView({ view, id }) {
  document.body.classList.toggle("sharing", view === "share"); // the share editor takes the whole screen
  if (view !== "share" && shareState?.photo) clearSharePhoto(); // a share photo is gone once they leave
  if (view !== "share") stopCamera(); // and the camera goes off
  if (view === "folder") return renderFolder(id);
  if (view === "exercise") return renderExercise(id);
  if (view === "plan") return renderPlan(id);
  if (view === "coach") return renderCoach();
  if (view === "share") return renderShare();
  if (view === "summary") return renderSummary();
  if (view === "quests") return renderQuests();
  if (view === "meals") {
    if (current.recipe) return renderRecipeEditor(current.recipe);
    if (current.recipes) return renderRecipes();
    return current.stats ? renderMealStats() : renderMeals();
  }
  if (view === "workouts") return renderWorkouts();
  if (view === "cardio") return renderCardio();
  if (view === "progress") return renderProgress();
  if (view === "brain") return renderBrain();
  if (view === "studio") return renderStudio();
  if (view === "profile") return renderProfile();
  if (view === "squad") return renderSquad();
  return renderHome(!(current.from === "quests" || current.from === "squad" || (current.from === "summary" && summaryFromHome)));
}

// How many in-app pages sit behind this one in the browser history. It rides along in history.state,
// so it's right again after Back or Forward. A Back button with data-return uses it to step back once.
let navDepth = -1;
function trackNavDepth() {
  const d = history.state?.navDepth;
  if (typeof d === "number") navDepth = d;
  else history.replaceState({ ...(history.state || {}), navDepth: (navDepth += 1) }, "");
}

function route() {
  if (!user) return;
  trackNavDepth();
  flushNote();
  flushExercise();
  const [, view, rawId, sub] = location.hash.split("/");
  const id = Number(rawId);
  const from = current;
  const recipes = view === "meals" && rawId === "recipes";
  current = { view, id, stats: rawId === "stats" || sub === "stats", recipes, recipe: recipes ? sub || null : null, section: view === "progress" && ["workouts", "body", "nutrition"].includes(rawId) ? rawId : "trophies", studioPlan: view === "studio" && rawId === "plan", coachSub: view === "coach" ? rawId : "" };
  keepExercise = from?.view === "exercise" && view === "exercise" && from.id === id;
  current.from = from?.view;
  if (view === "summary") summaryFromHome = !from?.view; // closing a summary opened from Home returns without replaying the entrance // lets Home skip its entrance when coming back from the quest/squad overlays
  current.dropped = dropNext;
  dropNext = false;
  current.intro = (view === "meals" ? !recipes && !current.stats : view === "studio" || view === "workouts" || view === "cardio") && from?.view !== view && !(view === "studio" && from?.view === "coach" && ["plan", "history"].includes(from.coachSub)); // the lab's entrance plays only on the way in
  const to = current;
  setActiveTab(view);
  $("#tabbar").hidden = view === "plan" || (view === "coach" && !["plan", "diy", "history"].includes(rawId)); // the planner and the chat have the whole screen
  const paint = () => {
    const rendered = renderView(to);
    window.scrollTo(0, 0);
    markViewIn(app);
    return rendered;
  };
  // Hold the old screen briefly so fast loads swap straight to finished content, never longer.
  viewTransition(() => (current === to ? Promise.race([paint(), sleep(220)]) : undefined), navDirection(from, to));
}
window.addEventListener("hashchange", route);

// iPhones draw the keyboard over the page instead of shrinking it, so a full-screen chat would hide its
// latest question and its answer box. Track the part of the screen that's still visible (.wiz uses
// these sizes), and when it shrinks, keep the newest message in view.
(function fitToKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement.style;
  let lastHeight = vv.height;
  const fit = () => {
    // No keyboard (use the whole screen), or pinch-zoomed: a magnified slice, not the keyboard.
    if (!typing() || vv.scale > 1.01) {
      root.removeProperty("--vv-height");
      root.removeProperty("--vv-top");
      lastHeight = innerHeight;
      return;
    }
    root.setProperty("--vv-height", `${vv.height}px`);
    root.setProperty("--vv-top", `${vv.offsetTop}px`);
    if (vv.height < lastHeight - 80) {
      const scroll = document.querySelector(".wiz .wiz-scroll");
      if (scroll) requestAnimationFrame(() => scroll.scrollTo({ top: scroll.scrollHeight, behavior: "smooth" }));
    }
    lastHeight = vv.height;
  };
  onKeyboardChange(fit);
})();

/* ---------- events ---------- */

// Debounced save of exercise details (name, equipment, muscle, body group, intensity, folder).
let exTimer = null;
let pendingEx = null;

function saveExercise() {
  pendingEx = { ...detail.exercise };
  clearTimeout(exTimer);
  exTimer = setTimeout(flushExercise, 500);
}

async function flushExercise() {
  clearTimeout(exTimer);
  const x = pendingEx;
  if (!x || !x.name.trim()) return;
  pendingEx = null;
  await api(`exercises/${x.id}`, { method: "PUT", body: x }).catch(() => {});
  const row = exercises.find((e) => e.id === x.id);
  if (row) Object.assign(row, { name: x.name, folderId: x.folderId, bodyGroup: x.bodyGroup, intensity: x.intensity });
}

// Saves the exercise now, then redraws its muscle picker with the server's automatic muscles.
async function refreshMuscles() {
  const x = detail?.exercise;
  if (!x) return;
  await flushExercise();
  const { exercise } = await api(`exercises/${x.id}`).catch(() => ({}));
  if (!exercise || detail?.exercise !== x) return;
  Object.assign(x, { autoMuscles: exercise.autoMuscles, autoAssists: exercise.autoAssists });
  const { picked, assists } = detailPicks(x);
  $("#exd-muscles").innerHTML = muscleChips(x.bodyGroup, picked, "exd-muscle", assists);
  $("#exd-auto").innerHTML = autoMusclesText(x);
}

// Debounced save of the selected day's note.
let noteTimer = null;
let pendingNote = null;

function setNoteStatus(t) {
  const el = $("#note-status");
  if (el) el.textContent = t;
}

function onNote(text) {
  if (text.trim()) detail.notes[selDay] = text;
  else delete detail.notes[selDay];
  syncCounts(); // keep the home/folder day counts current as notes change
  pendingNote = { id: detail.exercise.id, day: selDay, text };
  setNoteStatus("Saving…");
  clearTimeout(noteTimer);
  noteTimer = setTimeout(flushNote, 700);
}

async function flushNote() {
  clearTimeout(noteTimer);
  const p = pendingNote;
  if (!p) return;
  pendingNote = null;
  try {
    await api(`exercises/${p.id}/notes/${p.day}`, { method: "PUT", body: { note: p.text } });
    setNoteStatus("Saved");
  } catch {
    pendingNote = pendingNote || p;
    setNoteStatus("Offline");
  }
}

window.addEventListener("pagehide", () => {
  flushNote();
  flushExercise();
  sudokuAccrue(); // bank brain-break time if the modal is open when leaving
});

app.addEventListener("mousedown", (e) => e.target.closest(".weight-toggle") && e.preventDefault());

app.addEventListener("input", (e) => {
  if (e.target.name === "duration" || e.target.name === "hold") return formatTimeInput(e.target);
  const f = e.target.dataset.f;
  if (f === "note") return onNote(e.target.value);
  if (f === "recipe-name" || f === "recipe-servings") return onRecipeField(f, e.target.value);
  if (!["exname", "equipment", "muscle"].includes(f)) return;
  const x = detail.exercise;
  x[f === "exname" ? "name" : f] = e.target.value;
  $("#hdr-name").textContent = x.name;
  const sub = [x.equipment, x.muscle].filter(Boolean).join(" · ");
  $("#hdr-sub").textContent = sub;
  $("#hdr-sub").hidden = !sub;
  saveExercise();
});

app.addEventListener("change", (e) => {
  if (e.target.dataset.f === "training-days") return saveSquadSettings({ trainingDays: Number(e.target.value) });
  // `change` on an input only fires when its value was modified since focus,
  // so this is exactly "reps box touched, then clicked/tabbed out" → log it.
  if (e.target.name === "reps" || e.target.name === "repsR") return commitSet(false);
  if (e.target.dataset.f === "type") {
    const v = e.target.value;
    const x = detail.exercise;
    const [type, tracks] = v.split("-"); // "cardio-time", "cardio-distance" or a strength measure
    x.kind = type === "cardio" ? "cardio" : "strength";
    if (tracks) x.tracks = tracks;
    else x.measure = type;
    timeModeManual = false;
    const row = exercises.find((y) => y.id === x.id);
    if (row) Object.assign(row, { kind: x.kind, measure: x.measure, tracks: x.tracks });
    extraWeight = null;
    lastWeight = lastLoggedWeight(detail.sets);
    saveExercise();
    return drawExercise(); // the log form changes to match
  }
  if (["targetMin", "targetDistance", "targetUnit"].includes(e.target.dataset.f)) {
    const x = detail.exercise;
    const f = e.target.dataset.f;
    if (f === "targetMin") x.targetSec = Math.max(0, Math.round(Number(e.target.value) * 60) || 0);
    if (f === "targetDistance") x.targetDistance = Math.max(0, Number(e.target.value) || 0);
    if (f === "targetUnit" || !x.targetUnit) x.targetUnit = $('select[data-f="targetUnit"]')?.value || "mi";
    const row = exercises.find((y) => y.id === x.id);
    if (row) Object.assign(row, { targetSec: x.targetSec, targetDistance: x.targetDistance, targetUnit: x.targetUnit });
    saveExercise();
    const strip = $("#cardio-target");
    if (strip) strip.outerHTML = cardioTargetHtml(); // in place, so the settings keep their focus
    else $("#log-form")?.insertAdjacentHTML("afterbegin", cardioTargetHtml());
    return;
  }
  if (["icon", "distUnit"].includes(e.target.dataset.f)) {
    detail.exercise[e.target.dataset.f] = e.target.value;
    const row = exercises.find((x) => x.id === detail.exercise.id);
    if (row && e.target.dataset.f === "icon") row.icon = e.target.value;
    timeModeManual = false;
    saveExercise();
    return drawExercise(); // the log form follows (distance box, unit)
  }
  if (["bodyGroup", "intensity"].includes(e.target.dataset.f)) {
    const x = detail.exercise;
    x[e.target.dataset.f] = e.target.value;
    saveExercise();
    if (e.target.dataset.f === "bodyGroup") refreshMuscles(); // automatic muscles depend on it
    return;
  }
  if (e.target.name === "exd-muscle") {
    const x = detail.exercise;
    x.muscles = [...document.querySelectorAll('input[name="exd-muscle"]:checked')].map((el) => el.value).join(",");
    $("#exd-auto").innerHTML = autoMusclesText(x);
    for (const el of document.querySelectorAll("#exd-muscles .assist")) el.classList.remove("assist"); // the chips are the user's now
    return saveExercise();
  }
  if (e.target.dataset.f === "folder") {
    const v = e.target.value;
    detail.exercise.folderId = v === "" ? null : Number(v);
    $(".topbar [data-go]").dataset.go = v === "" ? "#/workouts" : `#/folder/${v}`;
    saveExercise();
  }
});

// Logging a set happens on Enter, on the button, or when the reps box loses focus
// after being touched. One guarded path serves all three so nothing double-logs.
let committing = false;

let typoAsking = false; // Torch's "did you mean" is waiting for an answer

async function commitSet(explicit, { skipTypo = false } = {}) {
  if (committing || typoAsking) return;
  const form = $("#log-form");
  if (!form) return;
  const err = form.querySelector(".error");
  const split = detail.exercise.split;
  const measure = measureOf(detail.exercise);
  if (measure === "hold") return; // holds save through commitHold
  const style = styleFor(measure);
  const withWeight = !$("#weight-fld").hidden;
  // Empty weight falls back to the last entered weight (shown as the ghost placeholder).
  const weight = withWeight ? form.weight.value.trim() || lastWeight : "";
  err.textContent = "";

  // Reps: one field normally, separate left/right when the exercise is split.
  const whole = (v) => /^\d+$/.test(v);
  let repsPart;
  if (split) {
    const l = form.repsL.value.trim();
    const r = form.repsR.value.trim();
    if (l === "" && r === "") {
      if (explicit) err.textContent = "Enter left and right reps.";
      return; // blur with nothing typed: stay quiet
    }
    if (!whole(l) || !whole(r)) {
      if (explicit) err.textContent = "Reps must be whole numbers.";
      return;
    }
    repsPart = { repsLeft: Number(l), repsRight: Number(r) };
  } else {
    const reps = form.reps.value.trim();
    if (reps === "") {
      if (explicit) err.textContent = "Enter the number of reps.";
      return; // blur with nothing typed: stay quiet
    }
    if (!whole(reps)) {
      if (explicit) err.textContent = "Reps must be a whole number.";
      return;
    }
    repsPart = { reps: Number(reps) };
  }
  if (measure === "assisted" && weight === "") {
    if (explicit) err.textContent = "Enter the help weight, or 0 for none.";
    return;
  }
  // Heaviest set before this one, to spot a likely typo now and a new personal best once it's saved.
  const previousBest = weight !== "" && measure !== "assisted" ? heaviestLogged(detail) : null;
  const priorSets = detail.sets.filter((s) => setStyle(s) === style && !isCardioSet(s)); // what this set gets compared with
  const fix = skipTypo ? null : likelyTypo(previousBest, weight, unit);
  if (fix !== null) {
    // Torch asks before saving, once: leaving the reps box and tapping Save both try to save.
    // The reps stay in the form either way.
    typoAsking = true;
    squadSmall({
      moment: "torch/typo",
      vars: { fix: fmtW(fix, unit) },
      essential: true,
      onClose: () => (typoAsking = false),
      actions: [
        { label: `Use ${fmtW(fix, unit)}`, primary: true, run: () => { form.weight.value = fix; commitSet(true, { skipTypo: true }); } },
        { label: `Keep ${fmtW(weight, unit)}`, run: () => { form.weight.value = weight; commitSet(true, { skipTypo: true }); } },
      ],
    });
    return;
  }

  committing = true;
  if (withWeight) lastWeight = weight; // carry the weight into the next set

  const body = { day: selDay, loggedAt: nowStamp(selDay), style, weight, unit, ...repsPart };
  const exerciseName = detail.exercise.name;
  const exerciseId = detail.exercise.id;
  // The first set anywhere today, for Blaze's streak and weekly goal.
  const today = localKey(new Date());
  const firstToday = selDay === today && !exercises.some((x) => x.lastDay === today);

  try {
    const { set } = await api(`exercises/${exerciseId}/sets`, { body: { ...body, restSec: restBeforeSet(exerciseId) } });
    if (detail?.exercise.id !== exerciseId) return; // left the exercise while saving
    detail.sets.push(set);
    sortSets();
    syncCounts();
    drawExercise();
    $(".sets-list .set-row")?.classList.add("just-logged");
    $(".save-btn")?.classList.add("logged");
    if (!priorSets.length) {
      // Their first entry ever on this exercise: a cheer from the squad.
      if (!celebrateFirstEntry(exerciseName, false)) burstFrom($(".save-btn"));
    } else if (measure === "assisted") {
      // Less help than ever, or more reps than ever with this little help.
      const reps = repsPart.reps ?? Math.min(repsPart.repsLeft, repsPart.repsRight);
      const help = toLb(weight, unit);
      const done = priorSets.filter((s) => winReps(s) > 0);
      const least = done.length ? Math.min(...done.map((s) => toLb(s.weight, s.unit))) : null;
      const rivals = done.filter((s) => toLb(s.weight, s.unit) <= help + 0.01);
      if (reps > 0 && least !== null && help < least - 0.01) {
        celebrateRecord(set, exerciseId, { short: "Less help", title: "Less help than ever!", value: Number(weight) ? fmtW(weight, unit) : "None at all" });
      } else if (rivals.length && reps > Math.max(...rivals.map(winReps))) {
        celebrateRecord(set, exerciseId, { short: "Rep PR", title: "Rep PR!", value: `${reps} reps` });
      } else burstFrom($(".save-btn"));
    } else if (weight === "") {
      // Bodyweight: more reps than ever.
      const reps = repsPart.reps ?? Math.min(repsPart.repsLeft, repsPart.repsRight);
      const done = priorSets.filter((s) => s.weight === null);
      if (done.length && reps > Math.max(...done.map(winReps))) {
        celebrateRecord(set, exerciseId, { short: "Rep PR", title: "Rep PR!", value: `${reps} reps` });
      } else burstFrom($(".save-btn"));
    } else if (isWeightPR(previousBest, weight, unit)) {
      // Kept with the set too, for the badge on the list and the workout summary.
      const prWin = { kind: "pr", big: true, short: "PR", text: `New PR: ${fmtW(weight, unit)}` };
      setWins.set(set.id, prWin);
      lastWins.set(exerciseId, { win: prWin, at: Date.now() });
      if (!celebrateWeightPR({ weight, unit, previous: previousBest, exerciseName })) burstFrom($(".save-btn"));
    } else {
      // Not heavier than ever, but better: more reps, a better est. 1RM, or beating last time.
      const reps = repsPart.reps ?? Math.min(repsPart.repsLeft, repsPart.repsRight);
      const win = setWin(priorSets, { day: selDay, weight, unit, reps });
      if (win) {
        showSetWin(win, set, exerciseId);
        drawExercise();
        $(".sets-list .set-row")?.classList.add("just-logged");
      }
      burstFrom($(".save-btn"));
    }
    if (firstToday) blazeAfterFirstSetToday();
    if (selDay === today) sessionAfterSet(exerciseId); // a guided workout: rest, then what's next
  } catch (ex) {
    err.textContent = ex.message;
  } finally {
    committing = false;
  }
}

app.addEventListener("submit", (e) => {
  if (e.target.matches(".set-edit")) {
    e.preventDefault();
    return saveSetEdit(e.target);
  }
  if (e.target.id !== "log-form") return;
  e.preventDefault();
  if (detail.exercise.kind === "cardio") commitCardio();
  else if (measureOf(detail.exercise) === "hold") commitHold();
  else commitSet(true);
});

// Keeps detail.sets oldest first: by day, then time (unknown times first), then id.
function sortSets() {
  detail.sets.sort((a, b) => a.day.localeCompare(b.day) || (a.loggedAt ?? "").localeCompare(b.loggedAt ?? "") || a.id - b.id);
}

async function saveSetEdit(form) {
  const err = form.querySelector(".error");
  const btn = form.querySelector('button[type="submit"]');
  const f = form.elements;
  if (f.duration) {
    const c = readCardio(form, form.dataset.distUnit);
    if (c.error) return void (err.textContent = c.error);
    return putSetEdit(form, c, err, btn);
  }
  if (f.hold) {
    const durationSec = parseDuration(f.hold.value, "sec");
    if (!durationSec) return void (err.textContent = "Enter the time held.");
    return putSetEdit(form, { style: "hold", durationSec, weight: f.weight.value.trim(), unit: form.dataset.unit }, err, btn);
  }
  const whole = (v) => /^\d+$/.test(v.trim());
  const reps = f.reps ? [f.reps.value] : [f.repsLeft.value, f.repsRight.value];
  if (!reps.every(whole)) return void (err.textContent = "Reps must be whole numbers.");
  const body = {
    weight: f.weight.value.trim(),
    unit: form.dataset.unit,
    ...(f.reps ? { reps: Number(f.reps.value) } : { repsLeft: Number(f.repsLeft.value), repsRight: Number(f.repsRight.value) }),
  };
  return putSetEdit(form, body, err, btn);
}

async function putSetEdit(form, body, err, btn) {
  err.textContent = "";
  btn.disabled = true;
  try {
    const { set } = await api(`sets/${form.dataset.id}`, { method: "PUT", body });
    const i = detail.sets.findIndex((s) => s.id === set.id);
    if (i >= 0) detail.sets[i] = set;
    editingSet = null;
    lastWeight = lastLoggedWeight(detail.sets);
    drawSets();
    $(`.set-main[data-id="${set.id}"]`)?.closest(".set-row")?.classList.add("just-logged");
  } catch (ex) {
    err.textContent = ex.message;
    btn.disabled = false;
  }
}

// Keep the list screens' counts in step with the open exercise.
function syncCounts() {
  const row = exercises.find((x) => x.id === detail.exercise.id);
  if (row) {
    const days = [...trainedDays()].sort();
    row.dayCount = days.length;
    row.lastDay = days.at(-1) || null;
  }
}

const actions = {
  async logout() {
    const back = user?.viewAs?.returnTo;
    await api("logout", { method: "POST", body: {} });
    if (back) return (location.href = back); // ended a view-as session: back to the admin panel
    folders = exercises = archived = [];
    location.hash = "";
    signedOut();
  },
  "edit-set"(d) {
    editingSet = Number(d.id);
    drawSets();
  },
  "cancel-set-edit"() {
    editingSet = null;
    drawSets();
  },
  "set-edit-unit"(d, btn) {
    const form = btn.closest(".set-edit");
    form.dataset.unit = form.dataset.unit === "lb" ? "kg" : "lb";
    btn.textContent = form.dataset.unit === "lb" ? "Lb" : "Kg";
  },
  async "delete-set"(d) {
    const id = Number(d.id);
    const set = detail.sets.find((s) => s.id === id);
    if (!set) return;
    const exerciseId = detail.exercise.id;
    await api(`sets/${id}`, { method: "DELETE" });
    detail.sets = detail.sets.filter((s) => s.id !== id);
    editingSet = null;
    lastWeight = lastLoggedWeight(detail.sets);
    syncCounts();
    drawExercise();
    toast(`Deleted ${setText(set)}`, {
      action: "Undo",
      onAction: async () => {
        const { set: back } = await api(`exercises/${exerciseId}/sets`, { body: setBody(set) });
        if (detail?.exercise.id !== exerciseId) return;
        detail.sets.push(back);
        sortSets();
        lastWeight = lastLoggedWeight(detail.sets);
        syncCounts();
        drawExercise();
      },
    });
  },
  "squad-reactions"(d) {
    return saveSquadSettings({ reactions: d.choice });
  },
  "squad-meal-nudge"(d) {
    return saveSquadSettings({ mealNudge: d.choice === "on" });
  },
  "delete-account"() {
    const dlg = $("#delete-account");
    const form = $("#delete-account-form");
    const err = form.querySelector(".error");
    form.reset();
    err.textContent = "";
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = form.querySelector("button.danger-btn");
      err.textContent = "";
      btn.disabled = true;
      try {
        await api("account/delete", { body: { password: form.elements.password.value } });
        dlg.close();
        folders = exercises = archived = [];
        location.hash = "";
        signedOut();
        toast("Your account and all of its data were deleted.");
      } catch (ex) {
        err.textContent = ex.message;
      } finally {
        btn.disabled = false;
      }
    };
    $("#delete-account-cancel").onclick = () => dlg.close();
    dlg.showModal();
    form.elements.password.focus();
  },
  async "new-folder"() {
    const ctx = addContext(); // nests under the current folder, else top-level (parent)
    const name = await askName("New folder");
    if (!name) return;
    const { folder } = await api("folders", { body: { name, parentId: ctx.folderId } });
    folders.push(folder);
    folders.sort((a, b) => a.name.localeCompare(b.name));
    // Step into the new folder so the next exercise or folder goes inside it.
    location.hash = `#/folder/${folder.id}`;
    toast(`Created “${folder.name}”. Add exercises or folders inside.`);
  },
  async "rename-folder"() {
    const f = folders.find((x) => x.id === current.id);
    const name = await askName("Rename folder", f.name);
    if (!name) return;
    await api(`folders/${f.id}`, { method: "PUT", body: { name } });
    f.name = name;
    renderFolder(f.id);
  },
  async "delete-folder"() {
    const f = folders.find((x) => x.id === current.id);
    if (!(await askConfirm({ title: `Delete "${f.name}"?`, message: "Its contents will be kept." }))) return;
    await api(`folders/${f.id}`, { method: "DELETE" });
    const parent = f.parentId ?? null; // contents move up to this folder's parent
    exercises.forEach((x) => x.folderId === f.id && (x.folderId = parent));
    folders.forEach((c) => c.parentId === f.id && (c.parentId = parent));
    folders = folders.filter((x) => x.id !== f.id);
    location.hash = parent != null ? `#/folder/${parent}` : "#/workouts";
  },
  "new-exercise"() {
    if (!current?.view) return openHomeAdd(); // Home: into the workout that's likely today
    openExerciseLookup(addContext().folderId); // into the current folder, else unfiled
  },
  "exercise-guide"() {
    openExerciseGuide(detail.exercise);
  },
  async "archive-exercise"(d, btn) {
    const id = Number(d.id);
    const x = exercises.find((e) => e.id === id);
    if (!x) return;
    await setArchived(x, true);
    const row = btn.closest(".item");
    if (row) await collapseOut(row);
    toast(`Archived ${x.name}`, { action: "Undo", onAction: () => setArchived(x, false).then(() => route()) });
    if (current?.view === "exercise") location.hash = x.folderId != null ? `#/folder/${x.folderId}` : "#/workouts";
    else route();
  },
  async "restore-exercise"(d) {
    const x = archived.find((e) => e.id === Number(d.id));
    if (!x) return;
    await setArchived(x, false);
    toast(`Restored ${x.name}`);
    route();
  },
  // Delete from a swiped row or the Archived list, after a confirm.
  async "swipe-delete"(d, btn) {
    await deleteExerciseRow(Number(d.id), btn);
  },
  async "delete-archived"(d, btn) {
    await deleteExerciseRow(Number(d.id), btn);
  },
  async "delete-exercise"() {
    const x = detail.exercise;
    if (!(await askConfirm({ title: `Delete "${x.name}"?`, message: "Everything logged on it will be deleted too. This can't be undone." }))) return;
    await api(`exercises/${x.id}`, { method: "DELETE" });
    exercises = exercises.filter((e) => e.id !== x.id);
    archived = archived.filter((e) => e.id !== x.id);
    sessionForget(x.id);
    location.hash = x.folderId != null ? `#/folder/${x.folderId}` : "#/workouts";
  },
  "pick-day"(d) {
    flushNote();
    selDay = d.day;
    calMonth = startOfMonth(keyToDate(d.day)); // a day from the next or last month turns to it
    exerciseMotion = "day";
    drawExercise();
  },
  "go-last"(d) {
    flushNote();
    selDay = d.day;
    calMonth = startOfMonth(keyToDate(d.day)); // jump the calendar to the month holding that entry
    exerciseMotion = "day";
    drawExercise();
  },
  week(d) {
    changeMonth(Number(d.d));
  },
  today() {
    flushNote();
    const now = new Date();
    selDay = localKey(now);
    calMonth = startOfMonth(now);
    exerciseMotion = "day";
    drawExercise();
  },
  "toggle-dist-unit"(d, btn) {
    distUnit = nextDistUnit(distUnit);
    btn.textContent = distUnit;
    if (!timeModeManual) setTimeMode(distUnit === "m" ? "sec" : "min"); // short distances need seconds
  },
  "toggle-time-mode"() {
    timeModeManual = true;
    setTimeMode(timeMode === "min" ? "sec" : "min");
  },
  "set-edit-dist-unit"(d, btn) {
    const form = btn.closest(".set-edit");
    form.dataset.distUnit = nextDistUnit(form.dataset.distUnit);
    btn.textContent = form.dataset.distUnit;
  },
  "toggle-unit"(d, btn) {
    unit = unit === "lb" ? "kg" : "lb";
    btn.textContent = unit === "lb" ? "Lb" : "Kg";
  },
  "toggle-details"() {
    detailsOpen = !detailsOpen;
    if (detailsOpen) exerciseMotion = "details";
    drawExercise();
  },
  "reset-muscles"() {
    detail.exercise.muscles = "";
    saveExercise();
    refreshMuscles();
  },
  "hold-timer"() {
    openHoldDialog();
  },
  "toggle-extra-weight"(d, btn) {
    // Shown and hidden in place, so reps already typed stay put.
    const fld = $("#weight-fld");
    extraWeight = fld.hidden;
    fld.hidden = !extraWeight;
    btn.textContent = extraWeight ? "Remove added weight" : "+ Add weight";
    btn.setAttribute("aria-expanded", extraWeight);
  },
  "toggle-split"() {
    detail.exercise.split = !detail.exercise.split;
    saveExercise(); // persist the unilateral setting on the exercise
    drawExercise();
  },
  "pg-sub"(d) {
    if (!WORKOUT_SUBS.some(([id]) => id === d.sub)) return;
    workoutSub = d.sub;
    try { localStorage.setItem("progressSub", workoutSub); } catch { /* storage blocked */ }
    for (const b of document.querySelectorAll(".pg-tabs.sub button")) {
      const on = b.dataset.sub === workoutSub;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on);
    }
    for (const p of document.querySelectorAll("[data-sub-panel]")) p.hidden = p.dataset.subPanel !== workoutSub;
    const shown = $(`[data-sub-panel="${workoutSub}"]`);
    if (shown) animateIn(shown);
  },
  "focus-days"(d) {
    focusDays = Number(d.days);
    localStorage.setItem("focusDays", focusDays);
    for (const b of document.querySelectorAll("#pf-focus .pf-seg button")) {
      const on = Number(b.dataset.days) === focusDays;
      b.classList.toggle("active", on);
      b.setAttribute("aria-checked", on);
    }
    loadFocus();
  },
  "set-theme"(d) {
    viewTransition(() => setThemeChoice(d.choice), "fade");
    for (const b of document.querySelectorAll(".theme-picker button")) {
      const on = b.dataset.choice === d.choice;
      b.classList.toggle("active", on);
      b.setAttribute("aria-checked", on);
    }
  },
  "more-days"() {
    loadEarlierDays();
  },
  "pick-coin"(d, el) {
    const node = el.closest(".jr-node");
    const was = node.classList.contains("pressed");
    releaseCoins();
    if (was) return;
    node.classList.add("pressed");
    el.setAttribute("aria-pressed", "true");
    openDayMenu(el);
  },
  "news-open"() {
    openNews();
  },
  "rest-how"() {
    releaseCoins();
    openRestHow();
  },
  "rest-apply"(d, el) {
    const coin = document.querySelector(`.jr-coin[data-day="${d.day}"]`);
    releaseCoins();
    openIgnite(d.day, coin);
  },
  "day-open"(d) {
    releaseCoins();
    openDaySheet(d.day, d.tab);
  },
  "next-host"() {
    // Tap: the next one hops in now, and the timer starts over from them.
    const next = HOST_ORDER[(HOST_ORDER.indexOf(hostAt) + 1) % HOST_ORDER.length];
    showHost(next);
    startHostCycle(next);
  },
  "open-sudoku"() {
    openSudoku();
  },
  "meal-range"(d) {
    return setMealStatsRange(Number(d.days));
  },
  "exercise-period"(d) {
    setExerciseStatsPeriod(d.period);
  },
};

app.addEventListener("click", async (e) => {
  if (suppressClick || swipeSuppress || rowSwipeSuppress || e.target.closest(".grip")) return; // a drag/swipe just happened, or the grip was tapped
  const sw = e.target.closest("[data-swatch]");
  if (sw) {
    const itemEl = sw.closest(".item");
    const type = itemEl.dataset.kind === "folder" ? "folders" : "exercises";
    const id = Number(itemEl.dataset.id);
    const arr = type === "folders" ? folders : exercises;
    const row = arr.find((r) => r.id === id);
    const color = await pickColor(row?.color || "");
    if (color === null) return;
    if (row) row.color = color;
    sw.style.setProperty("--c", color || "");
    sw.classList.toggle("set", !!color);
    api("color", { body: { type, id, color } }).catch(() => {});
    return;
  }
  const go = e.target.closest("[data-go]");
  if (go) {
    if ("return" in go.dataset && navDepth > 0) history.back();
    else location.hash = go.dataset.go;
    return;
  }
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  try {
    await actions[btn.dataset.act]?.(btn.dataset, btn);
  } catch (ex) {
    toast(ex.message, { error: true });
  }
});

/* ---------- archive and delete, and swiping a row for them ---------- */

const isArchived = (id) => archived.some((x) => x.id === id);

async function setArchived(x, on) {
  await api(`exercises/${x.id}/archive`, { method: "PUT", body: { archived: on } });
  exercises = exercises.filter((e) => e.id !== x.id);
  archived = archived.filter((e) => e.id !== x.id);
  (on ? archived : exercises).push({ ...x, archived: on ? 1 : 0 });
  if (on) sessionForget(x.id); // mid-workout: the guided workout carries on without it
  if (!on) exercises.sort((a, b) => a.name.localeCompare(b.name)); // back in a sensible spot until the next load
}

async function deleteExerciseRow(id, btn) {
  const x = exercises.find((e) => e.id === id) || archived.find((e) => e.id === id);
  if (!x) return;
  const row = btn.closest(".item");
  if (!(await askConfirm({ title: `Delete "${x.name}"?`, message: x.dayCount
    ? `${x.dayCount} day${x.dayCount === 1 ? "" : "s"} of history will be deleted too. This can't be undone. Archive it instead to keep the history.`
    : "This can't be undone." }))) {
    if (row) setRowShift(row, 0, true);
    return;
  }
  await api(`exercises/${id}`, { method: "DELETE" });
  exercises = exercises.filter((e) => e.id !== id);
  archived = archived.filter((e) => e.id !== id);
  sessionForget(id);
  if (row) await collapseOut(row);
  toast(`Deleted ${x.name}`);
  route();
}

// Swipe an exercise row left to show Archive and Delete; swipe back or tap elsewhere to hide them.
const SWIPE_W = 176;
let rowSwipe = null;
let rowSwipeSuppress = false;
function setRowShift(item, px, animate) {
  item.classList.toggle("swipe-anim", animate);
  item.style.setProperty("--sx", `${px}px`);
  item.classList.toggle("swiped", px < 0);
  for (const b of item.querySelectorAll(".swipe-acts button")) b.tabIndex = px <= -SWIPE_W ? 0 : -1;
}
function closeSwipes(except) {
  for (const it of document.querySelectorAll(".item.swiped")) if (it !== except) setRowShift(it, 0, true);
}
app.addEventListener("pointerdown", (e) => {
  if (e.target.closest(".swipe-acts")) return;
  const item = e.target.closest('.item[data-kind="exercise"]');
  closeSwipes(item);
  if (!item || e.target.closest(".grip") || e.button > 0) return;
  rowSwipe = { item, id: e.pointerId, x: e.clientX, y: e.clientY, base: item.classList.contains("swiped") ? -SWIPE_W : 0, on: false };
});
app.addEventListener("pointermove", (e) => {
  const s = rowSwipe;
  if (!s || e.pointerId !== s.id) return;
  const dx = e.clientX - s.x;
  const dy = e.clientY - s.y;
  if (!s.on) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) return void (rowSwipe = null); // scrolling
    if (Math.abs(dx) < 10) return;
    s.on = true;
    s.item.setPointerCapture?.(e.pointerId);
  }
  setRowShift(s.item, Math.max(-SWIPE_W - 36, Math.min(0, s.base + dx)), false);
});
function endRowSwipe(e) {
  const s = rowSwipe;
  rowSwipe = null;
  if (!s?.on) return;
  setRowShift(s.item, e.type !== "pointercancel" && s.base + (e.clientX - s.x) < -SWIPE_W / 2 ? -SWIPE_W : 0, true);
  rowSwipeSuppress = true; // the click that follows the swipe
  setTimeout(() => (rowSwipeSuppress = false), 0);
}
app.addEventListener("pointerup", endRowSwipe);
app.addEventListener("pointercancel", endRowSwipe);

/* ---------- drag to reorder & move ---------- */

// Drag a list item by its grip. Within a list it reorders; dropped onto a folder it moves inside;
// dropped on the "Move out" strip it moves up a level. Works for mouse and touch via pointer events.
let drag = null;
let suppressClick = false;

app.addEventListener("pointerdown", (e) => {
  const handle = e.target.closest(".grip");
  if (!handle) return;
  const item = handle.closest(".item");
  const list = handle.closest("[data-reorder]");
  if (!item || !list) return;
  e.preventDefault();
  const rect = item.getBoundingClientRect();
  drag = {
    item,
    list,
    type: list.dataset.reorder,
    kind: item.dataset.kind,
    id: Number(item.dataset.id),
    grabDy: e.clientY - rect.top,
    moved: false,
    drop: null,
  };
  try {
    item.setPointerCapture(e.pointerId);
  } catch {
    /* pointer capture not available; dragging still works via document-level fallback */
  }
  item.classList.add("dragging");
  document.body.classList.add("dragging-active"); // reveals the "Move out" strip
  document.addEventListener("pointermove", onDragMove);
  document.addEventListener("pointerup", onDragEnd, { once: true });
  document.addEventListener("pointercancel", onDragEnd, { once: true });
});

function clearDropHighlights() {
  for (const el of document.querySelectorAll(".drop-into, .drop-active")) el.classList.remove("drop-into", "drop-active");
}

// A folder is a valid "drop into" target unless you'd be putting a folder inside itself or a descendant.
function validFolderTarget(folderEl) {
  if (drag.kind !== "folder") return true;
  const targetId = Number(folderEl.dataset.id);
  const pm = Object.fromEntries(folders.map((f) => [f.id, f.parentId]));
  for (let p = targetId; p != null; p = pm[p]) if (p === drag.id) return false;
  return true;
}

function onDragMove(e) {
  if (!drag) return;
  const { item, list } = drag;
  drag.moved = true;
  item.style.transform = "";
  const baseTop = item.getBoundingClientRect().top;
  item.style.transform = `translateY(${e.clientY - drag.grabDy - baseTop}px)`;

  // What's under the pointer? (The dragged item is pointer-events:none, so it's ignored.)
  const under = document.elementFromPoint(e.clientX, e.clientY);
  const folderEl = under?.closest('.item[data-kind="folder"]');
  const outEl = under?.closest("[data-dropout]");
  clearDropHighlights();

  if (folderEl && folderEl !== item && validFolderTarget(folderEl)) {
    drag.drop = { dest: Number(folderEl.dataset.id) };
    folderEl.classList.add("drop-into");
    return;
  }
  if (outEl) {
    drag.drop = { dest: outEl.dataset.dropout === "" ? null : Number(outEl.dataset.dropout) };
    outEl.classList.add("drop-active");
    return;
  }

  // No move target: reorder within the current list by midpoints.
  drag.drop = null;
  const mid = item.getBoundingClientRect().top + item.offsetHeight / 2;
  const prev = item.previousElementSibling;
  const next = item.nextElementSibling;
  if (prev?.classList.contains("item") && mid < prev.getBoundingClientRect().top + prev.offsetHeight / 2) {
    const top = prev.getBoundingClientRect().top;
    list.insertBefore(item, prev);
    slideFrom(prev, top);
  } else if (next?.classList.contains("item") && mid > next.getBoundingClientRect().top + next.offsetHeight / 2) {
    const top = next.getBoundingClientRect().top;
    list.insertBefore(next, item);
    slideFrom(next, top);
  }
}

async function onDragEnd() {
  if (!drag) return;
  const { item, list, moved, drop, type, id } = drag;
  document.removeEventListener("pointermove", onDragMove);
  const heldAt = item.style.transform;
  item.style.transform = "";
  if (moved && heldAt && motionOK()) item.animate([{ transform: heldAt }, { transform: "none" }], { duration: 200, easing: EASE_SPRING }); // settle into its slot
  item.classList.remove("dragging");
  document.body.classList.remove("dragging-active");
  clearDropHighlights();
  drag = null;
  if (!moved) return;
  suppressClick = true; // don't let the drag's final pointerup open the item
  setTimeout(() => (suppressClick = false), 60);

  const arr = type === "folders" ? folders : exercises;
  const row = arr.find((r) => r.id === id);

  if (drop) {
    // Move into a folder (or out to a parent / Home).
    if (row) {
      if (type === "folders") row.parentId = drop.dest;
      else row.folderId = drop.dest;
    }
    rerenderCurrent();
    try {
      await api("move", { body: { type, id, dest: drop.dest } });
    } catch {
      await reload(); // fall back to server truth if the move failed
    }
    return;
  }

  // Reorder within the list.
  const ids = [...list.querySelectorAll(".item")].map((el) => Number(el.dataset.id));
  ids.forEach((rid, i) => {
    const r = arr.find((x) => x.id === rid);
    if (r) r.position = i;
  });
  arr.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  try {
    await api("reorder", { body: { type, order: ids } });
  } catch {
    /* order is kept locally; it will reconcile on next load */
  }
}

// Redraw the page they're on (Workouts, a folder, Home…) after a drag or a reload, never another one.
function rerenderCurrent() {
  flip(app, ".item", () => renderView(current || { view: "" }));
}

async function reload() {
  await loadLibrary();
  rerenderCurrent();
}

/* ---------- calendar swipe ---------- */

function changeMonth(delta) {
  calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + delta, 1);
  exerciseMotion = delta;
  drawExercise();
}

// Swipe left/right on the calendar to move between months (touch and mouse).
let swipeStart = null;
let swipeSuppress = false;

app.addEventListener("pointerdown", (e) => {
  const grid = e.target.closest(".cal .week-grid");
  if (!grid) return;
  swipeStart = { x: e.clientX, y: e.clientY };
});

app.addEventListener("pointerup", (e) => {
  if (!swipeStart) return;
  const dx = e.clientX - swipeStart.x;
  const dy = e.clientY - swipeStart.y;
  swipeStart = null;
  if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) {
    changeMonth(dx < 0 ? 1 : -1); // swipe left → next month
    swipeSuppress = true; // don't let this gesture also select the day it started on
    setTimeout(() => (swipeSuppress = false), 60);
  }
});

/* ---------- Sudoku brain break ---------- */
// A 4×4 puzzle (boxes of 2×2, digits 1–4) or a 9×9 one (boxes of 3×3, digits 1–9), each kept in localStorage so it survives
// reloads; cleared and regenerated only when the player solves it. Pure client-side — no server involved.
// These keys keep their original name so saved puzzles and stats survive the rebrand.
const SUDOKU_KEY = "liftcraft.sudoku";
const SUDOKU_STATS_KEY = "liftcraft.sudokuStats"; // { completed, timeMs, best } — lifetime totals, and the top session score
const SUDOKU_SIZE_KEY = "liftcraft.sudokuSize"; // 4 or 9, the size last played
const S_SIZES = { 4: { box: 2, remove: 10 }, 9: { box: 3, remove: 50 } }; // remove: cells to blank out (~6 and ~31 givens left)
let S_BOX_R, S_BOX_C; // box height and width
let S_N; // grid side length, and the highest digit
let S_CELLS, S_REMOVE;
function setSudokuSize(n) {
  if (!S_SIZES[n]) n = 4;
  S_BOX_R = S_BOX_C = S_SIZES[n].box;
  S_N = n;
  S_CELLS = n * n;
  S_REMOVE = S_SIZES[n].remove;
}
setSudokuSize(Number(localStorage.getItem(SUDOKU_SIZE_KEY)));
const sudokuKey = () => (S_N === 4 ? SUDOKU_KEY : `${SUDOKU_KEY}${S_N}`); // the 4×4 keeps the original key
let sudoku = null;
let sudokuSel = null; // index of the square picked for the next number, or null
let sudokuOpenedAt = 0; // when time was last banked while open; 0 when closed
let sudokuSessionAt = 0; // when this brain break started, for the timer on screen
let sudokuTick = 0;
let sudokuSession = { solved: 0, score: 0 }; // since the brain break was opened

function sudokuLoadStats() {
  try {
    const s = JSON.parse(localStorage.getItem(SUDOKU_STATS_KEY));
    if (s && typeof s.completed === "number" && typeof s.timeMs === "number") return { best: 0, ...s };
  } catch {}
  return { completed: 0, timeMs: 0, best: 0 };
}
let sudokuStats = sudokuLoadStats();
function sudokuSaveStats() { try { localStorage.setItem(SUDOKU_STATS_KEY, JSON.stringify(sudokuStats)); } catch {} }

// Fold the time open so far into the lifetime total, without stopping the clock —
// safe to call repeatedly (on solve, on close, on page hide).
function sudokuAccrue() {
  if (!sudokuOpenedAt) return;
  const now = Date.now();
  sudokuStats.timeMs += now - sudokuOpenedAt;
  if (sudoku) sudoku.timeMs = (sudoku.timeMs || 0) + (now - sudokuOpenedAt); // time on this puzzle, kept with it
  sudokuOpenedAt = now;
  sudokuSaveStats();
  sudokuSave();
}

// 4:05, or 1:02:09 past an hour.
function fmtClock(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

// 4×4: 100 a puzzle, up to 100 more for speed (gone after 50 s). 9×9: 500, up to 500 more (gone after 15 min).
// Less 10 a mistake, and never under 10.
function sudokuPoints(timeMs, mistakes) {
  const [base, window] = S_N === 9 ? [500, 15 * 60] : [100, 50];
  const speed = Math.max(0, base - Math.round((timeMs / 1000) * (base / window)));
  return Math.max(10, base + speed - 10 * mistakes);
}

function drawSudokuScores() {
  $("#sudoku-score").textContent = sudokuSession.score.toLocaleString("en-US");
  $("#sudoku-solved").textContent = sudokuSession.solved;
  $("#sudoku-best").textContent = sudokuStats.best.toLocaleString("en-US");
}

// The session clock, plus the lifetime totals with the time not yet banked.
// The big clock: in a guided workout's rest, the countdown; otherwise, the rest so far since the
// last set (if one was logged in the last half hour); otherwise, how long this brain break has run.
function drawSudokuTimer() {
  const now = Date.now();
  const r = typeof session !== "undefined" ? session?.rest : null;
  const sinceSet = !session && lastSetAt && now - lastSetAt < 30 * 60000 ? now - lastSetAt : 0; // a guided workout has its own rest
  const [clock, label, mode] = r
    ? r.up ? ["Go!", "Rest's up", "rest up"] : [fmtClock(restLeft() * 1000), "Rest left", "rest"]
    : sinceSet ? [fmtClock(sinceSet), "Resting since your last set", "rest"]
    : [fmtClock(now - sudokuSessionAt), "This brain break", ""];
  const t = $("#sudoku-timer");
  t.textContent = clock;
  t.className = `sudoku-timer ${mode}`;
  t.setAttribute("aria-label", label);
  $("#sudoku-timer-k").textContent = label;
  const total = sudokuStats.timeMs + (sudokuOpenedAt ? now - sudokuOpenedAt : 0);
  const solved = sudokuStats.completed;
  $("#sudoku-total").textContent = `${fmtDuration(total)} solving in all · ${solved} puzzle${solved === 1 ? "" : "s"} solved`;
}

function fmtDuration(ms) {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${sec}s`;
  return `${sec}s`;
}

const sBox = (r, c) => Math.floor(r / S_BOX_R) * S_BOX_R + Math.floor(c / S_BOX_C);

// Count solutions of a grid (array of S_CELLS ints, 0 = empty), stopping at `limit`.
function sudokuSolveCount(grid, limit) {
  const g = grid.slice();
  const rows = new Array(S_N).fill(0), cols = new Array(S_N).fill(0), box = new Array(S_N).fill(0);
  for (let i = 0; i < S_CELLS; i++) {
    const v = g[i];
    if (v) { const r = (i / S_N) | 0, c = i % S_N, m = 1 << v; rows[r] |= m; cols[c] |= m; box[sBox(r, c)] |= m; }
  }
  let count = 0;
  (function rec(pos) {
    if (count >= limit) return;
    while (pos < S_CELLS && g[pos]) pos++;
    if (pos === S_CELLS) { count++; return; }
    const r = (pos / S_N) | 0, c = pos % S_N, b = sBox(r, c), used = rows[r] | cols[c] | box[b];
    for (let v = 1; v <= S_N; v++) {
      const m = 1 << v;
      if (used & m) continue;
      g[pos] = v; rows[r] |= m; cols[c] |= m; box[b] |= m;
      rec(pos + 1);
      g[pos] = 0; rows[r] &= ~m; cols[c] &= ~m; box[b] &= ~m;
      if (count >= limit) return;
    }
  })(0);
  return count;
}

// Fill an empty grid with a random complete, valid solution.
function sudokuSolution() {
  const g = new Array(S_CELLS).fill(0);
  const rows = new Array(S_N).fill(0), cols = new Array(S_N).fill(0), box = new Array(S_N).fill(0);
  (function rec(pos) {
    while (pos < S_CELLS && g[pos]) pos++;
    if (pos === S_CELLS) return true;
    const r = (pos / S_N) | 0, c = pos % S_N, b = sBox(r, c), used = rows[r] | cols[c] | box[b];
    const nums = Array.from({ length: S_N }, (_, i) => i + 1);
    for (let i = S_N - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [nums[i], nums[j]] = [nums[j], nums[i]]; }
    for (const v of nums) {
      const m = 1 << v;
      if (used & m) continue;
      g[pos] = v; rows[r] |= m; cols[c] |= m; box[b] |= m;
      if (rec(pos + 1)) return true;
      g[pos] = 0; rows[r] &= ~m; cols[c] &= ~m; box[b] &= ~m;
    }
    return false;
  })(0);
  return g;
}

// Carve a puzzle out of a full solution, keeping the solution unique.
function sudokuNew() {
  const solution = sudokuSolution();
  const puzzle = solution.slice();
  const order = [...Array(S_CELLS).keys()];
  for (let i = S_CELLS - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [order[i], order[j]] = [order[j], order[i]]; }
  let removed = 0;
  for (const idx of order) {
    if (removed >= S_REMOVE) break;
    const keep = puzzle[idx];
    puzzle[idx] = 0;
    if (sudokuSolveCount(puzzle, 2) !== 1) puzzle[idx] = keep; // not unique → put it back
    else removed++;
  }
  const p = puzzle.join("");
  return { puzzle: p, solution: solution.join(""), entries: p };
}

function sudokuSave() { try { localStorage.setItem(sudokuKey(), JSON.stringify(sudoku)); } catch {} }

function sudokuLoad() {
  try {
    const s = JSON.parse(localStorage.getItem(sudokuKey()));
    if (s && s.puzzle?.length === S_CELLS && s.solution?.length === S_CELLS && s.entries?.length === S_CELLS) return s; // older sizes fall through to a new puzzle
  } catch {}
  return sudokuNew();
}

// While a guided workout is resting, however the game was opened, the countdown runs across the
// top, with a "rest's up" call when it's time to lift. Opened from the rest screen ({ rest: true }),
// a short rest also gets the quick 4×4.
let sudokuCombo = 0; // right answers in a row, for the combo pop
function openSudoku({ rest = false, game } = {}) {
  // Their favorite from Ember can be one of the two arcade games.
  const favs = (coachProfile?.brainGame || "").split(",").filter((g) => g && g !== "either");
  if (!game && favs.length && favs.every((g) => g === "merge" || g === "scramble")) return openArcade(favs[0]);
  if (rest && session?.rest && restLeft() <= 150 && S_N !== 4) setSudokuSize(4);
  sudokuCombo = 0;
  sudoku = sudokuLoad();
  sudokuSel = null;
  sudokuSave();
  drawSudoku();
  sudokuOpenedAt = sudokuSessionAt = Date.now();
  sudokuSession = { solved: 0, score: 0 };
  drawSudokuScores();
  drawSudokuTimer();
  clearInterval(sudokuTick);
  sudokuTick = setInterval(drawSudokuTimer, 500); // half a second, so a rest countdown stays crisp
  drawSudokuRest();
  $("#sudoku").showModal();
  // Which game: what they told Ember (sudoku, memory), or the one they played last.
  const pref = coachProfile?.brainGame;
  let last = "sudoku";
  try { last = localStorage.getItem(BB_GAME_KEY) || "sudoku"; } catch { /* storage blocked */ }
  showBrainGame(game || (pref && pref !== "either" && !pref.split(",").includes(last) ? pref.split(",").find((g) => g === "sudoku" || g === "memory") || last : last), { rest: !!session?.rest });
  drawRestPill?.();
}

// Brain Break has two games, switched with the tabs at the top: sudoku and Ember's memory game.
const BB_GAME_KEY = "torchrep-brain-game";
let bbGame = "sudoku";
function showBrainGame(game, { rest = false } = {}) {
  bbGame = game === "memory" ? "memory" : "sudoku";
  try { localStorage.setItem(BB_GAME_KEY, bbGame); } catch { /* storage blocked */ }
  for (const t of document.querySelectorAll("[data-bb]")) {
    const on = t.dataset.bb === bbGame;
    t.classList.toggle("active", on);
    t.setAttribute("aria-selected", on);
  }
  $("#sudoku .sudoku-play").hidden = bbGame !== "sudoku";
  $("#memory-play").hidden = bbGame !== "memory";
  if (bbGame === "memory") {
    sudokuAccrue(); // sudoku's clock waits while memory is up
    sudokuOpenedAt = 0;
    memOpen({ rest });
  } else {
    memClose();
    if (!sudokuOpenedAt) sudokuOpenedAt = Date.now();
    fitSudokuGrid();
  }
}
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-bb]");
  if (!t) return;
  const game = t.dataset.bb;
  const inArcade = !!t.closest("#arcade");
  const crossing = inArcade ? game === "sudoku" || game === "memory" : game === "merge" || game === "scramble";
  if (crossing) { // one dialog replaces the other: no slide out and in at the same time
    document.documentElement.classList.add("bb-swap");
    setTimeout(() => document.documentElement.classList.remove("bb-swap"), 600);
  }
  if (game === "merge" || game === "scramble") {
    if (inArcade && $("#arcade").dataset.game === game) return;
    if (!inArcade) {
      bbSwap = true; // the dialogs trade places: no rest screen in between
      $("#sudoku").close();
      bbSwap = false;
    }
    openArcade(game);
  } else if (inArcade) {
    bbSwap = true;
    $("#arcade").close();
    bbSwap = false;
    openSudoku({ game });
  } else if (game !== bbGame) {
    showBrainGame(game, { rest: !!session?.rest });
    $("#sudoku").scrollTop = 0;
  }
});
let bbSwap = false;

// The rest countdown inside the puzzle (session.js ticks it).
function drawSudokuRest() {
  let bar = $("#sudoku-rest");
  if (!session?.rest) return bar && bar.remove(); // any rest, however the game was opened
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "sudoku-rest";
    bar.className = "sudoku-rest";
    $("#sudoku .bb-tabs").after(bar); // above whichever game is up
  }
  const r = session.rest;
  const item = sessItem(r.id);
  const what = r.kind === "set" ? `${item?.name ?? ""} set ${r.setNo}` : item?.name ?? "";
  bar.classList.toggle("up", !!r.up);
  bar.style.setProperty("--p", r.up ? 1 : restLeft() / r.total);
  bar.innerHTML = r.up
    ? `<span class="sr-txt"><b>Rest's up!</b> ${esc(what)} is waiting</span><span class="sr-btns"><button type="button" class="sr-more" data-act="sudoku-more">+30s</button><button type="button" class="sr-go" data-act="sudoku-back">Back to it ›</button></span>`
    : `<span class="sr-track"><i></i></span><span class="sr-txt"><b>${fmtRest(restLeft())}</b> rest left · ${esc(what)}</span>`;
}
let sudokuRestUp = false;
let sudokuLift = false; // set when "Back to it" closes the game
function sudokuRestTick() {
  if (!$("#sudoku")?.open || !session?.rest) return;
  const up = !!session.rest.up;
  if (up && !sudokuRestUp) $("#sudoku").classList.add("rest-up-flash"); // a flash when it's time
  sudokuRestUp = up;
  drawSudokuRest();
}

// Switches between the 4×4 and 9×9 grids. Each size keeps its own puzzle in progress.
function switchSudokuSize(n) {
  if (n === S_N) return;
  sudokuAccrue(); // the time so far belongs to the puzzle being left
  setSudokuSize(n);
  try { localStorage.setItem(SUDOKU_SIZE_KEY, String(n)); } catch {}
  sudoku = sudokuLoad();
  sudokuSel = null;
  sudokuSave();
  drawSudoku();
  fitSudokuGrid();
}

function drawSudoku() {
  const { puzzle, entries } = sudoku;
  if (sudokuSel != null && puzzle[sudokuSel] !== "0") sudokuSel = null;
  const grid = $("#sudoku-grid");
  grid.style.setProperty("--n", S_N);
  grid.classList.toggle("big", S_N === 9);
  $("#sudoku-pad").innerHTML = Array.from({ length: S_N }, (_, k) => `<button type="button" data-d="${k + 1}"></button>`).join("");
  $("#sudoku-pad").style.setProperty("--n", S_N);
  $("#sudoku-pad").classList.toggle("big", S_N === 9);
  for (const b of $("#sudoku-size").querySelectorAll("button")) {
    const on = Number(b.dataset.n) === S_N;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", on);
  }
  let html = "";
  for (let i = 0; i < S_CELLS; i++) {
    const r = (i / S_N) | 0, c = i % S_N;
    const cls = ["scell"];
    if (c % S_BOX_C === S_BOX_C - 1 && c !== S_N - 1) cls.push("br"); // thick lines between the boxes
    if (r % S_BOX_R === S_BOX_R - 1 && r !== S_N - 1) cls.push("bb");
    if (c === S_N - 1) cls.push("re");
    if (puzzle[i] !== "0") {
      html += `<div class="${cls.join(" ")}" data-d="${puzzle[i]}"><span class="given">${puzzle[i]}</span></div>`;
    } else {
      const v = entries[i] === "0" ? "" : entries[i];
      if (i === sudokuSel) cls.push("sel");
      html += `<div class="${cls.join(" ")}"${v ? ` data-d="${v}"` : ""}><button type="button" class="sinput" data-i="${i}" aria-pressed="${i === sudokuSel}" aria-label="Row ${r + 1} column ${c + 1}${v ? `, ${v}` : ""}">${v}</button></div>`;
    }
  }
  grid.innerHTML = html;
  markSudoku();
  sudokuStatus();
  drawSudokuFlames();
}

// A wrong number puts out a flame. With none left the puzzle is over, until a new one is dealt.
const sudokuFlamesLeft = () => Math.max(0, FLAMES - (sudoku.wrong || 0));
function drawSudokuFlames() {
  $("#sudoku-flames").innerHTML = flamesHtml(sudokuFlamesLeft());
  if (sudokuFlamesLeft()) return;
  sudokuSel = null;
  const grid = $("#sudoku-grid");
  grid.querySelectorAll("button").forEach((el) => (el.disabled = true));
  sudokuStatus("Out of flames!");
  grid.insertAdjacentHTML("beforeend", `<div class="sudoku-win out" role="status"><b>Out of flames!</b><button type="button" class="primary" data-sudoku-retry>New puzzle</button></div>`);
}

// Sizes the grid to the room left above the number pad.
function fitSudokuGrid() {
  const dlg = $("#sudoku");
  if (!dlg.open) return;
  const grid = $("#sudoku-grid");
  const pad = $("#sudoku-pad");
  const top = grid.getBoundingClientRect().top - dlg.getBoundingClientRect().top; // from the dialog, which rests at the top, so its slide-in doesn't count
  const room = Math.max(120, Math.floor(dlg.clientHeight - top - pad.offsetHeight - 40));
  grid.style.maxWidth = S_N === 9 ? `min(100%, 520px, ${room}px)` : `min(75%, 320px, 42dvh, ${room}px)`;
}
const refitSudokuGrid = () => requestAnimationFrame(fitSudokuGrid);

// Flag any digit that repeats within its row, column, or box.
function markSudoku() {
  const grid = $("#sudoku-grid");
  const cells = grid.querySelectorAll(".scell");
  cells.forEach((el) => el.classList.remove("bad"));
  const e = sudoku.entries, bad = new Set();
  const scan = (idxs) => {
    const seen = {};
    for (const idx of idxs) {
      const d = e[idx];
      if (d === "0") continue;
      if (seen[d] !== undefined) { bad.add(idx); bad.add(seen[d]); } else seen[d] = idx;
    }
  };
  for (let r = 0; r < S_N; r++) scan([...Array(S_N)].map((_, c) => r * S_N + c));
  for (let c = 0; c < S_N; c++) scan([...Array(S_N)].map((_, r) => r * S_N + c));
  for (let b = 0; b < S_N; b++) {
    const r0 = Math.floor(b / S_BOX_R) * S_BOX_R, c0 = (b % S_BOX_R) * S_BOX_C, idxs = [];
    for (let dr = 0; dr < S_BOX_R; dr++) for (let dc = 0; dc < S_BOX_C; dc++) idxs.push((r0 + dr) * S_N + (c0 + dc));
    scan(idxs);
  }
  for (let i = 0; i < S_CELLS; i++) if (e[i] !== "0" && e[i] !== sudoku.solution[i]) bad.add(i); // wrong, even with no clash yet
  bad.forEach((idx) => cells[idx]?.classList.add("bad"));
  drawSudokuPad();
}

// Each number shows how many more of it the grid needs; a used-up number dims.
function drawSudokuPad() {
  for (const key of $("#sudoku-pad").querySelectorAll("button[data-d]")) {
    const d = key.dataset.d;
    const left = Math.max(0, S_N - [...sudoku.entries].filter((x) => x === d).length);
    key.innerHTML = `${d}<small>${left}${S_N === 4 ? " left" : ""}</small>`;
    key.classList.toggle("done", left === 0);
    key.setAttribute("aria-label", `${d}, ${left} left`);
  }
}

function sudokuStatus(msg) {
  const el = $("#sudoku-status");
  if (!el) return;
  if (msg) { el.innerHTML = msg; return; } // callers pass plain text without markup
  const left = [...sudoku.entries].filter((d) => d === "0").length;
  el.textContent = left ? `${left} square${left === 1 ? "" : "s"} left` : "Checking…";
}

// Tap a square to pick it, then tap a number on the pad to fill it. Tapping the number it already holds empties it.
function onSudokuCell(e) {
  const cell = e.target.closest("button[data-i]");
  if (!cell || cell.disabled) return;
  const i = Number(cell.dataset.i);
  sudokuSel = sudokuSel === i ? null : i; // tapping the picked square again lets go of it
  for (const b of $("#sudoku-grid").querySelectorAll("button[data-i]")) {
    const on = Number(b.dataset.i) === sudokuSel;
    b.parentElement.classList.toggle("sel", on);
    b.setAttribute("aria-pressed", on);
  }
}

function onSudokuPad(e) {
  const key = e.target.closest("button[data-d]");
  if (!key) return;
  if (!sudokuFlamesLeft()) return;
  if (sudokuSel == null) return sudokuStatus("Tap a square first.");
  const i = sudokuSel;
  const entries = sudoku.entries.split("");
  const d = entries[i] === key.dataset.d ? "0" : key.dataset.d; // "0" is empty
  entries[i] = d;
  sudoku.entries = entries.join("");
  const cell = $(`#sudoku-grid button[data-i="${i}"]`);
  cell.textContent = d === "0" ? "" : d;
  const box = cell.parentElement;
  if (d === "0") delete box.dataset.d;
  else box.dataset.d = d;
  markSudoku();
  if (d !== "0" && box.classList.contains("bad")) {
    sudoku.mistakes = (sudoku.mistakes || 0) + 1; // a wrong number costs points, and a flame
    sudoku.wrong = (sudoku.wrong || 0) + 1;
    sudokuCombo = 0;
    try { navigator.vibrate?.([60, 40, 60]); } catch { /* no vibration */ }
  } else if (d !== "0") {
    replayClass(box, "placed");
    if (d === sudoku.solution[i]) {
      sudokuCombo += 1;
      const lines = sudokuLightLines(i);
      const combo = sudokuCombo;
      if (combo >= 3) setTimeout(() => sudokuPop(box, `×${combo} combo!`), lines ? 420 : 0); // after the line's pop

    } else sudokuCombo = 0;
  }
  sudokuSave();
  if (sudoku.entries === sudoku.solution) return sudokuSolved();
  sudokuStatus();
  drawSudokuFlames();
}

const replayClass = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };

// A row, column or box filled in right lights up in a rainbow sweep.
function sudokuLightLines(i) {
  const r = (i / S_N) | 0, c = i % S_N;
  const r0 = Math.floor(r / S_BOX_R) * S_BOX_R, c0 = Math.floor(c / S_BOX_C) * S_BOX_C;
  const units = [
    [...Array(S_N)].map((_, k) => r * S_N + k),
    [...Array(S_N)].map((_, k) => k * S_N + c),
    [...Array(S_N)].map((_, k) => (r0 + ((k / S_BOX_C) | 0)) * S_N + c0 + (k % S_BOX_C)),
  ];
  const cells = $("#sudoku-grid").querySelectorAll(".scell");
  let lit = 0;
  for (const u of units) {
    if (!u.every((x) => sudoku.entries[x] === sudoku.solution[x] || sudoku.puzzle[x] !== "0")) continue;
    lit++;
    u.forEach((x, k) => { cells[x].style.setProperty("--k", k); replayClass(cells[x], "lit"); });
  }
  if (lit) {
    sudokuPop(cells[i], lit > 1 ? `${lit} lines!` : "Line!");
    try { navigator.vibrate?.(lit > 1 ? [20, 40, 20] : 20); } catch { /* no vibration */ }
  }
  return lit;
}

// A word that pops up over the grid and floats away.
function sudokuPop(anchor, text) {
  const grid = $("#sudoku-grid");
  const g = grid.getBoundingClientRect(), a = anchor.getBoundingClientRect();
  const el = document.createElement("span");
  el.className = "sudoku-pop";
  el.textContent = text;
  el.style.left = `${a.left - g.left + a.width / 2}px`;
  el.style.top = `${a.top - g.top}px`;
  grid.append(el);
  setTimeout(() => el.remove(), 1000);
}

function sudokuSolved() {
  sudokuStats.completed += 1;
  sudokuSaveStats();
  sudokuAccrue(); // bank the time up to the solve
  const points = sudokuPoints(sudoku.timeMs || 0, sudoku.mistakes || 0);
  sudokuSession.solved += 1;
  api("puzzles", { body: { day: localKey(new Date()), size: S_N, seconds: Math.max(1, Math.round((sudoku.timeMs || 0) / 1000)), mistakes: sudoku.mistakes || 0 } }).catch(() => {}); // Ember's quest
  sudokuSession.score += points;
  const newBest = sudokuSession.score > sudokuStats.best;
  if (newBest) {
    sudokuStats.best = sudokuSession.score;
    sudokuSaveStats();
  }
  sudokuStatus(`Solved in ${fmtClock(sudoku.timeMs || 0)}! +${points} points${newBest ? " · New top score!" : ""} ${ico("party")}`);
  squadSmall({ moment: "ember/puzzle" });
  drawSudokuScores();
  drawSudokuTimer();
  for (const id of ["#sudoku-score", "#sudoku-solved", ...(newBest ? ["#sudoku-best"] : [])]) {
    const el = $(id);
    el.classList.remove("bump");
    void el.offsetWidth; // restart the animation
    el.classList.add("bump");
  }
  const grid = $("#sudoku-grid");
  grid.querySelectorAll("button").forEach((el) => (el.disabled = true));
  sudokuSel = null;
  // The whole grid lights up: a rainbow wave from the top-left corner, each digit hopping as it
  // passes, a glowing frame, and a "Solved!" badge with the points.
  grid.querySelectorAll(".scell").forEach((c, i) => c.style.setProperty("--i", ((i / S_N) | 0) + (i % S_N)));
  grid.style.setProperty("--wave", `${(2 * S_N - 2) * (S_N === 9 ? 45 : 90)}ms`);
  grid.classList.add("solved");
  grid.insertAdjacentHTML("beforeend", `<div class="sudoku-win" aria-hidden="true"><b>Solved!</b><span>+${points}${newBest ? " · New top score!" : ""}</span></div>`);
  try { navigator.vibrate?.([40, 60, 40, 60, 120]); } catch { /* no vibration */ }
  const r = grid.getBoundingClientRect();
  [[0, 0], [1, 0], [0.5, 0.5], [0, 1], [1, 1]].forEach(([x, y], k) => setTimeout(() => flameBurst(r.left + r.width * x, r.top + r.height * y), 120 + k * 150));
  setTimeout(() => {
    grid.querySelector(".sudoku-win")?.remove();
    grid.classList.remove("solved");
    sudoku = sudokuNew();
    sudokuSave();
    drawSudoku();
    animateIn(grid);
    sudokuStatus("New puzzle ready.");
  }, 2600);
}

$("#sudoku-grid").addEventListener("click", onSudokuCell);
$("#sudoku-grid").addEventListener("click", (e) => {
  if (!e.target.closest("[data-sudoku-retry]")) return;
  sudokuAccrue();
  sudoku = sudokuNew();
  sudokuSel = null;
  sudokuCombo = 0;
  sudokuSave();
  drawSudoku();
});
$("#sudoku-pad").addEventListener("click", onSudokuPad);
$("#sudoku-size").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-n]");
  if (b) switchSudokuSize(Number(b.dataset.n));
});
window.addEventListener("resize", refitSudokuGrid);
$("#sudoku").addEventListener("close", () => {
  sudokuAccrue();
  sudokuOpenedAt = 0;
  clearInterval(sudokuTick);
  memClose();
  if (current?.view === "brain") renderBrain(false); // fresh numbers after a game
  $("#sudoku").classList.remove("rest-up-flash");
  // Back from a brain break mid-workout: the rest screen, with the clock where it is.
  const lift = sudokuLift; // "Back to it": straight to the set, no rest screen in between
  sudokuLift = false;
  if (lift && session?.rest) goToItem(session.rest.id);
  else if (session?.rest && !bbSwap) showRest(); // a guided workout's rest still going (or just ran out): back to its countdown, however the game was opened
  sudokuRestUp = false;
  drawSudokuRest();
});
$("#sudoku").addEventListener("click", (e) => {
  if (e.target.closest('[data-act="sudoku-back"]')) {
    sudokuLift = !!session?.rest?.up;
    $("#sudoku").close();
  }
  else if (e.target.closest('[data-act="sudoku-more"]')) {
    // Not ready to lift yet: 30 more seconds, and the "rest's up" flash goes away.
    bumpRest(30);
    sudokuRestUp = false;
    $("#sudoku").classList.remove("rest-up-flash");
    drawSudokuRest();
  }
});
$("#sudoku-close").addEventListener("click", () => $("#sudoku").close());
$("#sudoku-new").addEventListener("click", async () => {
  if (!(await askConfirm({ title: "Start a new puzzle?", message: "Your current progress will be lost.", confirmLabel: "New puzzle" }))) return;
  sudokuAccrue(); // the time so far belongs to the old puzzle
  sudoku = sudokuNew();
  sudokuSave();
  drawSudoku();
});

/* ---------- meal tracker ---------- */

const MEAL_NAMES = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snacks" };
let mealDay = null; // day shown on the Meals screen, YYYY-MM-DD
let mealItems = [];
let foodMeal = "breakfast"; // meal the open food dialog adds to
let foodResults = [];
let foodPicked = null;
let foodQty = "1"; // amount field, as typed
let foodUnit = "g"; // a measure label, or g / ml / oz
let foodTouched = false; // the user has changed the amount or unit
let foodQtyTyped = false; // the user has typed in the amount field
let foodEditing = null; // the logged item being edited, if any
let foodEditingCustom = null; // the scanned food being edited, if any
let foodRecents = []; // foods logged lately and recipes, listed before anything is typed
let foodSearchTimer = 0;
let foodSearchSeq = 0; // bumped on every keystroke, so a slow search can't overwrite a newer one

const fmtKcal = (n) => Math.round(n || 0).toLocaleString("en-US");
const oneDp = (n) => Math.round((n || 0) * 10) / 10;
const fmtGrams = (n) => `${Math.round((n || 0) * 10) / 10}g`;
const sumOf = (items, k) => items.reduce((t, it) => t + (it[k] || 0), 0);

// The meal most people are logging at this hour, used as the dialog's default.
function mealForNow() {
  const h = new Date().getHours();
  return h < 11 ? "breakfast" : h < 15 ? "lunch" : h < 21 ? "dinner" : "snack";
}

// "2 × large (100 g)" for household units, "5 oz" for weights and volumes.
function mealAmountText(it) {
  const grams = it.grams != null ? `${it.grams} g` : "";
  if (it.qty == null || !it.unit) return grams;
  if (["g", "ml", "oz"].includes(it.unit)) return `${it.qty} ${it.unit}`;
  return `${it.qty} × ${it.unit}${grams ? ` (${grams})` : ""}`;
}

const mealCache = new Map(); // day, to the items last seen: lets visited days appear instantly
let mealVersion = 0; // bumped on local changes, so a slower fetch can't overwrite them
let mealTotalsShown = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
let nlSwapping = false; // content is mid-fade from a Log/Stats swap: pieces inside shouldn't fade a second time

function setMealItems(items, day = mealDay) {
  mealVersion++;
  mealCache.set(day, items);
  if (day === mealDay) mealItems = items;
}

const dayBefore = (day) => {
  const d = keyToDate(day);
  d.setDate(d.getDate() - 1);
  return localKey(d);
};

// The day before is fetched alongside, so an empty meal can offer to repeat what was eaten then.
async function loadDayBefore(day) {
  const prev = dayBefore(day);
  if (mealCache.has(prev)) return;
  try {
    const { items } = await api(`meals?day=${prev}`);
    if (!mealCache.has(prev)) mealCache.set(prev, items);
    if (mealLogShown() && mealDay === day && mealCache.get(day) === mealItems) drawMeals(); // only once this day's own list is in
  } catch {
    /* copying is a shortcut; adding food still works */
  }
}

const skeletons = (cls, n) => `<span class="skel ${cls}"></span>`.repeat(n);
// An empty screen, with the squad member who looks after that part of the app.
const emptyHero = (text, art = "torch-confused") => `<div class="empty-hero"><img src="/squad/${art}.webp" width="140" height="140" alt=""><p>${esc(text)}</p></div>`;

const mealLogShown = () => current?.view === "meals" && !current.stats && !current.recipes;

const mealTabs = (on) => `
  <header class="page-head"><h1>Meals</h1></header>
  <div class="pg-tabs pg-slide" role="tablist" aria-label="Meals sections" style="--at:${["log", "stats", "recipes"].indexOf(on)}">
    <button role="tab" data-go="#/meals" aria-selected="${on === "log"}" class="${on === "log" ? "active" : ""}">Log</button>
    <button role="tab" data-go="#/meals/stats" aria-selected="${on === "stats"}" class="${on === "stats" ? "active" : ""}">Stats</button>
    <button role="tab" data-go="#/meals/recipes" aria-selected="${on === "recipes"}" class="${on === "recipes" ? "active" : ""}">Recipes</button>
  </div>`;

// Each macro's share of the calories it supplies, at 4 kcal per gram of protein or carbs and 9 of fat.
function macroShares({ protein, carbs, fat }) {
  const kcal = { protein: protein * 4, carbs: carbs * 4, fat: fat * 9 };
  const total = kcal.protein + kcal.carbs + kcal.fat;
  return Object.fromEntries(Object.entries(kcal).map(([k, v]) => [k, total ? (v / total) * 100 : 0]));
}

// The header and totals stay on screen while only the list below them changes.
// The nutrition lab: a green glow blooms, the lab (night or day to match the theme) comes up through it, motes of light drift
// up, and the page's pieces settle in one after another. Only when arriving from another tab, never on day changes.
const LAB_MOTES = Array.from({ length: 22 }, (_, i) =>
  `<i style="--x:${((i * 53) % 80) - 40}vw;--y:${-(14 + ((i * 37) % 50))}vh;--s:${2 + (i * 5) % 4}px;--d:${1.3 + ((i * 7) % 10) / 9}s;--w:${((i * 11) % 9) / 22}s;--l:${60 + ((i * 29) % 18)}%"></i>`).join("");
new Image().src = "/squad/sizzle-breath.webp";
const acBuzzSafe = (p) => { try { navigator.vibrate?.(p); } catch { /* no vibration */ } };
new Image().src = `/meals/lab-${document.documentElement.dataset.theme === "light" ? "light" : "dark"}.webp`;

/* Log <-> Stats: the wallpaper, top bar, title and tabs stay where they are. The active tab's pill slides over, the old
   content fades out where it stands while the new content fades in. Anything else (arriving from another screen) is a plain paint. */
function nlPaint(html) {
  const page = app.querySelector(":scope > .nl-page"), room = app.querySelector(":scope > .nl-room");
  const t = document.createElement("template"); t.innerHTML = html;
  const np = t.content.querySelector(".nl-page"), ot = page?.querySelector(":scope > .pg-tabs"), nt = np?.querySelector(":scope > .pg-tabs");
  if (!page || !room || !np || !ot || !nt || !motionOK()) { app.innerHTML = html; return; }
  nlSwapping = true; setTimeout(() => (nlSwapping = false), 360);
  page.classList.remove("nl-intro"); // the page element lives on between sections, so its first-load entrance must not replay
  page.querySelectorAll(":scope > *").forEach((el) => (el.style.animation = ""));
  // the pill slides: same element, new position
  ot.style.setProperty("--at", nt.style.getPropertyValue("--at"));
  [...ot.children].forEach((b, i) => { const on = nt.children[i]?.classList.contains("active"); b.classList.toggle("active", !!on); b.setAttribute("aria-selected", !!on); });
  // old content steps back (fades out in place), new content comes in
  const ghost = document.createElement("div"); ghost.className = "nl-ghost";
  ghost.style.top = `${(ot.nextElementSibling?.offsetTop ?? ot.offsetTop + ot.offsetHeight)}px`;
  while (ot.nextSibling) ghost.append(ot.nextSibling);
  let after = ot;
  for (const n of [...nt.nextSibling ? (() => { const out = []; for (let x = nt.nextSibling; x; x = x.nextSibling) out.push(x); return out; })() : []]) {
    if (n.nodeType === 1) n.classList.add("nl-swap");
    after.after(n); after = n;
  }
  ghost.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id")); // so lookups only ever find the live content
  page.append(ghost);
  setTimeout(() => ghost.remove(), 220);
  // pieces outside the page (the squad chat bubble) simply swap
  for (const el of [...app.children]) if (el !== room && el !== page && !el.classList.contains("nl-flash") && !el.classList.contains("nl-motes")) el.remove();
  for (const el of [...t.content.children]) if (!el.classList.contains("nl-room") && !el.classList.contains("nl-page") && !el.classList.contains("nl-flash") && !el.classList.contains("nl-motes")) app.append(el);
}

function ensureMealShell() {
  if ($("#meal-sections")) return;
  const intro = !!current?.intro;
  if (current) current.intro = false;
  // Coming from Stats the page swaps in place: start from today's known totals so nothing counts up from zero.
  const known = !intro && app.querySelector(":scope > .nl-page > .pg-tabs") ? mealCache.get(mealDay || localKey(new Date())) : null;
  mealTotalsShown = known ? { kcal: sumOf(known, "kcal"), protein: sumOf(known, "protein"), carbs: sumOf(known, "carbs"), fat: sumOf(known, "fat") } : { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  const macro = (k, label) => `<div class="mh-macro" data-k="${k}">
      <div class="mh-macro-head"><span class="mh-macro-name"><i class="key"></i>${label}</span><span class="mh-macro-val"><b id="total-${k}">0g</b><small id="goal-${k}"></small></span></div>
      <div class="mh-track"><i id="fill-${k}"></i></div>
    </div>`;
  const arrow = (d, path, label) => `<button class="icon-btn" data-act="meal-day" data-d="${d}" aria-label="${label}"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg></button>`;
  nlPaint(`
    <div class="nl-room" aria-hidden="true"></div>
    ${intro ? `<div class="nl-flash" aria-hidden="true"></div><div class="nl-motes" aria-hidden="true">${LAB_MOTES}</div>` : ""}
    <div class="nl-page${intro ? " nl-intro" : ""}">
    ${topBarHtml()}
    ${mealTabs("log")}
    <div class="meal-day">
      ${arrow(-1, "m15 6-6 6 6 6", "Previous day")}
      <strong id="meal-day-label"></strong>
      ${arrow(1, "m9 6 6 6-6 6", "Next day")}
    </div>
    <section class="meal-hero">
      <div class="kcal-ring" id="kcal-ring" style="--p:0">
        <div class="kcal-center"><div class="n" id="total-kcal">0</div><div class="l" id="kcal-sub">kcal eaten</div></div>
      </div>
      <div class="mh-macros">${macro("protein", "Protein")}${macro("carbs", "Carbs")}${macro("fat", "Fat")}</div>
      <div class="mh-status" id="meal-goals"></div>
    </section>
    <section class="water-row" id="water-row"></section>
    <div id="meal-sections"></div>
    </div>
    <div class="sz-chat" data-who="sizzle" aria-live="polite">
      <p class="sz-say">Hungry? Tell me what you're cooking up today.</p>
      <button type="button" class="sz-head" data-act="squad-chat" data-who="sizzle" aria-label="Chat with Sizzle"><span class="breath-sprite" style="--idle:url(/squad/sizzle-breath.webp); aspect-ratio:300 / 340"><i></i><i></i><i></i></span></button>
    </div>`);
  setTimeout(() => $(".sz-chat")?.classList.add("calm"), 7000); // her bubble tucks away after a few seconds, the head stays
  fillTopStreak();
  if (intro) setTimeout(() => app.querySelectorAll(".nl-flash, .nl-motes").forEach((el) => el.remove()), 2800);
}

const showMealDay = () => ($("#meal-day-label").textContent = mealDayLabel(mealDay, localKey(new Date())));

// dir is -1 or 1 when stepping between days, which slides the list that way.
async function renderMeals(dir = 0) {
  mealDay = mealDay || localKey(new Date());
  const day = mealDay;
  const version = mealVersion;
  ensureMealShell();
  showMealDay();
  loadGoals().then(() => mealLogShown() && drawGoals());
  loadDayBefore(day);
  const cached = mealCache.get(day);
  const motion = dir ? "slide" : "fade";
  if (cached) {
    mealItems = cached;
    drawMeals(motion, dir);
  } else {
    $("#meal-sections").innerHTML = skeletons("skel-row", 4);
  }
  let data;
  try {
    data = await api(`meals?day=${day}`);
  } catch (ex) {
    if (mealLogShown() && mealDay === day && !cached) $("#meal-sections").innerHTML = `<div class="empty">${esc(ex.message)}</div>`;
    return;
  }
  if (!mealLogShown() || mealDay !== day || version !== mealVersion) return; // moved on, or changed locally meanwhile
  if (JSON.stringify(data.items) === JSON.stringify(cached)) return;
  mealCache.set(day, data.items);
  mealItems = data.items;
  drawMeals(cached ? "flip" : motion, dir);
}

function mealSectionsHtml() {
  if (!mealItems.length) {
    const blank = Object.entries(MEAL_NAMES).map(([meal, label]) => mealSectionHtml(meal, label, [])).join("");
    return blank;
  }
  return Object.entries(MEAL_NAMES).map(([meal, label]) => mealSectionHtml(meal, label, mealItems.filter((it) => it.meal === meal))).join("");
}

// Undo lives in the meal it affects, not in a toast at the bottom of the screen.
let mealUndo = null; // { day, meal, text, run }
let mealUndoTimer = 0;
function setMealUndo(meal, text, run) {
  clearTimeout(mealUndoTimer);
  const day = mealDay;
  mealUndo = { day, meal, text, run };
  mealUndoTimer = setTimeout(() => clearMealUndo(day), 7000);
  if (mealLogShown() && mealDay === day) drawMeals();
}
function clearMealUndo(day = mealDay) {
  clearTimeout(mealUndoTimer);
  if (!mealUndo || mealUndo.day !== day) return;
  mealUndo = null;
  if (mealLogShown() && mealDay === day) drawMeals();
}

const MEAL_ICONS = { breakfast: ico("egg"), lunch: ico("salad"), dinner: ico("stew"), snack: ico("apple") };

function mealSectionHtml(meal, label, items) {
  const rows = items
    .map((it) => {
      const detail = [it.brand, mealAmountText(it)].filter(Boolean).join(" · ");
      return `<div class="food-row${String(it.id).startsWith("tmp") ? " pending" : ""}" data-flip="row:${it.id}">
        <button class="food-main food-edit" data-act="edit-food" data-id="${it.id}" aria-label="Edit ${esc(it.name)}"><span class="name">${esc(it.name)}</span>${detail ? `<span class="meta">${esc(detail)}</span>` : ""}</button>
        <div class="food-kcal">${fmtKcal(it.kcal)}<small> kcal</small></div>
        <button class="x" data-act="delete-food" data-id="${it.id}" aria-label="Remove ${esc(it.name)}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
      </div>`;
    })
    .join("");
  const prev = dayBefore(mealDay);
  const before = items.length ? [] : (mealCache.get(prev) || []).filter((it) => it.meal === meal);
  const when = fmtShort(prev) === "Yesterday" ? "yesterday" : fmtShort(prev);
  const copy = before.length
    ? `<button class="ghost add-food copy-meal" data-act="copy-meal" data-meal="${meal}" aria-label="Copy ${esc(label.toLowerCase())} from ${esc(when)}: ${before.length} ${before.length === 1 ? "food" : "foods"}">
        Copy ${esc(when)}<small>${before.length} ${before.length === 1 ? "food" : "foods"} · ${fmtKcal(sumOf(before, "kcal"))} kcal</small></button>`
    : "";
  const kcal = sumOf(items, "kcal");
  const undo = mealUndo && mealUndo.day === mealDay && mealUndo.meal === meal
    ? `<div class="meal-undo" data-flip="undo:${meal}" role="status"><span>${esc(mealUndo.text)}</span><button type="button" data-act="meal-undo">Undo</button></div>` : "";
  return `<section class="meal-card${items.length ? "" : " empty-meal"}">
    <h2 class="meal-head" data-flip="head:${meal}">
      <span class="meal-icon" aria-hidden="true">${MEAL_ICONS[meal]}</span>
      <span class="meal-title">${label}${items.length ? `<small>${items.length} item${items.length === 1 ? "" : "s"}</small>` : ""}</span>
      ${items.length ? `<span class="meal-kcal">${fmtKcal(kcal)}<small> kcal</small></span>` : ""}
    </h2>
    ${rows ? `<div class="meal-rows">${rows}</div>` : ""}
    ${undo}
    <div class="meal-actions${copy ? " two" : ""}" data-flip="add:${meal}"><button class="ghost add-food" data-act="add-food" data-meal="${meal}"><span class="plus" aria-hidden="true">+</span> Add food</button>${copy}</div>
  </section>`;
}

function drawMeals(motion = "flip", dir = 0, opts = {}) {
  ensureMealShell();
  showMealDay();
  const sections = $("#meal-sections");
  const update = () => (sections.innerHTML = mealSectionsHtml());
  sizzleNudge(mealDay, mealItems);
  if (motion === "flip") flip(sections, "[data-flip]", update, opts);
  else {
    update();
    if (motionOK() && !nlSwapping) {
      const from = motion === "slide" ? `translateX(${dir * 26}px)` : "translateY(6px)";
      sections.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: "none" }], { duration: 220, easing: EASE_OUT });
    }
  }
  const totals = { kcal: sumOf(mealItems, "kcal"), protein: sumOf(mealItems, "protein"), carbs: sumOf(mealItems, "carbs"), fat: sumOf(mealItems, "fat") };
  countTo($("#total-kcal"), mealTotalsShown.kcal, totals.kcal, fmtKcal);
  for (const k of ["protein", "carbs", "fat"]) countTo($(`#total-${k}`), mealTotalsShown[k], totals[k], fmtGrams);
  mealTotalsShown = totals;
  drawGoals();
  drawWater(mealDay);
}

// The day against the daily targets: the calorie ring fills toward the goal, each macro bar toward its target
// (or, with no targets set, shows its share of the calories). Protein is a minimum; the rest are limits.
function drawGoals() {
  const ring = $("#kcal-ring");
  if (!ring) return;
  const t = mealTotalsShown;
  const g = userGoals || {};
  ring.style.setProperty("--p", g.kcal ? Math.min(100, (t.kcal / g.kcal) * 100) : 0);
  ring.classList.toggle("over", !!g.kcal && t.kcal > g.kcal);
  $("#kcal-sub").textContent = g.kcal ? `of ${fmtNumber(g.kcal)} kcal` : "kcal eaten";
  const shares = macroShares(t);
  for (const k of ["protein", "carbs", "fat"]) {
    const fill = $(`#fill-${k}`);
    fill.style.width = `${g[k] ? Math.min(100, (t[k] / g[k]) * 100) : shares[k]}%`;
    fill.parentElement.parentElement.classList.toggle("over", !!g[k] && k !== "protein" && t[k] > g[k]);
    fill.parentElement.parentElement.classList.toggle("met", !!g[k] && k === "protein" && t[k] >= g[k]);
    $(`#goal-${k}`).textContent = g[k] ? ` / ${fmtNumber(g[k])}g` : "";
  }
  const parts = [];
  if (g.kcal) {
    const left = Math.round(g.kcal - t.kcal);
    parts.push(left >= 0 ? `<b>${fmtNumber(left)}</b> kcal left` : `<b class="bad">${fmtNumber(-left)}</b> kcal over`);
  }
  if (g.protein) {
    const toGo = Math.round(g.protein - t.protein);
    parts.push(toGo > 0 ? `<b>${fmtNumber(toGo)} g</b> protein to go` : `✓ protein goal met`);
  }
  $("#meal-goals").innerHTML = parts.length
    ? `<span>${parts.join(`<i class="sep">·</i>`)}</span><button class="link" data-go="#/progress/nutrition">Targets</button>`
    : `<span class="muted">No daily targets yet.</span><button class="link" data-go="#/progress/nutrition">Set targets</button>`;
}

const mealDayLabel = (day, today) => (day === today || day === localKey(new Date(Date.now() - 864e5)) ? fmtShort(day) : fmtDay(keyToDate(day)));

// Removes a logged food right away and offers Undo. If the server refuses, the food comes back.
async function removeLoggedFood(id) {
  const day = mealDay;
  const item = mealItems.find((it) => it.id === id);
  if (!item) return;
  const restore = (saved) => {
    const items = [...(mealCache.get(day) || []), saved];
    setMealItems(items, day);
    if (mealLogShown() && mealDay === day) drawMeals();
  };
  setMealItems(mealItems.filter((it) => it.id !== id), day);
  drawMeals();
  try {
    await api(`meals/${id}`, { method: "DELETE" });
  } catch (ex) {
    restore(item);
    toast(ex.message, { error: true });
    return;
  }
  setMealUndo(item.meal, `Removed ${item.name}`, async () => {
    try {
      const { id: _old, ...fields } = item;
      const { item: saved } = await api("meals", { body: { ...fields, day } });
      restore(saved);
    } catch (ex) {
      toast(ex.message, { error: true });
    }
  });
}

// Logs the day before's foods for this meal again, in the same order, with Undo.
async function copyMealFromDayBefore(meal, btn) {
  const day = mealDay;
  const source = (mealCache.get(dayBefore(day)) || []).filter((it) => it.meal === meal);
  if (!source.length) return;
  btn.disabled = true;
  // The foods appear at once, one after another, and are saved behind the scenes; each swaps to its real id when it lands.
  const stamp = Date.now();
  const temps = source.map(({ id: _old, ...fields }, i) => ({ ...fields, id: `tmp${stamp}_${i}`, day, meal }));
  setMealItems([...(mealCache.get(day) || []), ...temps], day);
  if (mealLogShown() && mealDay === day) drawMeals("flip", 0, { stagger: 45 });
  const saved = [];
  let failed = null;
  for (let i = 0; i < source.length; i++) {
    const { id: _old, ...fields } = source[i];
    try {
      const { item } = await api("meals", { body: { ...fields, day, meal } });
      saved.push(item);
      setMealItems((mealCache.get(day) || []).map((it) => (it.id === temps[i].id ? item : it)), day);
      const row = mealLogShown() && mealDay === day ? $(`.food-row[data-flip="row:${temps[i].id}"]`) : null;
      if (row) { // in place: no redraw, so nothing flickers
        row.dataset.flip = `row:${item.id}`;
        row.classList.remove("pending");
        row.querySelectorAll("[data-id]").forEach((el) => { el.dataset.id = item.id; });
      }
    } catch (ex) {
      failed = ex;
      break;
    }
  }
  if (failed) { // what didn't save goes back out
    const gone = new Set(temps.slice(saved.length).map((t) => t.id));
    setMealItems((mealCache.get(day) || []).filter((it) => !gone.has(it.id)), day);
    if (mealLogShown() && mealDay === day) drawMeals();
    if (!saved.length) btn.disabled = false;
    return toast(failed.message, { error: true });
  }
  const ids = new Set(saved.map((it) => it.id));
  setMealUndo(meal, `Copied ${saved.length} ${saved.length === 1 ? "food" : "foods"}`, async () => {
    try {
      await Promise.all([...ids].map((id) => api(`meals/${id}`, { method: "DELETE" })));
    } catch (ex) {
      toast(ex.message, { error: true });
    }
    setMealItems((mealCache.get(day) || []).filter((it) => !ids.has(it.id)), day);
    if (mealLogShown() && mealDay === day) drawMeals();
  });
}

Object.assign(actions, {
  "meal-undo"() {
    const u = mealUndo;
    if (!u) return;
    clearTimeout(mealUndoTimer);
    mealUndo = null;
    u.run();
    if (mealLogShown() && mealDay === u.day) drawMeals(); // the undo bar leaves, then the restored or removed foods move
  },
  "meal-day"(d) {
    const next = keyToDate(mealDay);
    next.setDate(next.getDate() + Number(d.d));
    mealDay = localKey(next);
    renderMeals(Number(d.d));
  },
  "home-food"() {
    openFood(); // logs to today, into the meal that fits the time
  },
  // Blaze's tile: the squad chat, which offers the plan, a routine review, or building one.
  "open-coach"() {
    location.hash = "#/coach";
  },
  // Spark: back to the latest cardio exercise, or find one to add.
  "squad-chat"(d, btn) {
    btn.classList.remove("poke"); void btn.offsetWidth; btn.classList.add("poke");
    acBuzzSafe(12);
    setTimeout(() => openCoaching(d.who), 260);
  },
  "home-workout"(d, btn) {
    const open = $(".wk-card");
    if (open) return open.remove();
    const tile = btn.closest(".jr-tile");
    const r = tile.getBoundingClientRect();
    const host = document.createElement("div");
    host.innerHTML = homeWorkoutHtml();
    const card = host.firstElementChild;
    card.style.top = `${r.top}px`;
    card.style.left = `${r.right + 10}px`;
    app.append(card); // inside #app so its data-go handler sees the buttons
    const off = (e) => {
      if (e.target.closest("[data-act=home-workout]") || (e.target.closest(".wk-card") && !e.target.closest(".wk-btns button"))) return;
      document.removeEventListener("click", off, true);
      setTimeout(() => card.remove(), 0); // after the tapped button has done its job
    };
    setTimeout(() => document.addEventListener("click", off, true), 0);
  },
  "home-cardio"() {
    openHomeCardio();
  },
  "add-food"(d) {
    openFood(d.meal);
  },
  "copy-meal"(d, btn) {
    copyMealFromDayBefore(d.meal, btn);
  },
  "edit-food"(d) {
    const item = mealItems.find((it) => it.id === Number(d.id));
    if (item) openLoggedFood(item);
  },
  async "delete-food"(d, btn) {
    const row = btn.closest(".food-row");
    await collapseOut(row);
    await removeLoggedFood(Number(d.id));
  },
  "body-log"(d) {
    openBodyLog(d.day);
  },
  "body-range"(d) {
    setBodyRange(Number(d.days));
  },
  "open-plan"() {
    startPlan();
  },
  "edit-body-goals"() {
    drawBodyGoalsForm();
  },
  "edit-macro-goals"() {
    drawMacroGoalsForm();
  },
  "log-recipe"(d) {
    logRecipe(Number(d.id));
  },
  "recipe-add-ingredient"() {
    openFood();
  },
  "recipe-edit-ingredient"(d) {
    openLoggedFood(recipeDraft.ingredients[Number(d.i)]);
  },
  "recipe-remove-ingredient"(d) {
    removeIngredient(recipeDraft.ingredients[Number(d.i)]);
  },
  "recipe-save"(d, btn) {
    return saveRecipe(btn);
  },
  "recipe-back"() {
    return leaveRecipe();
  },
  "recipe-delete"() {
    return deleteRecipe();
  },
});

/* food dialog: search, then choose an amount (or enter a food by hand) */

// With a recipe open in the editor, this dialog picks ingredients rather than logging a meal.
const mealSelect = () =>
  recipeEditorOpen() ? "" : `<label>Meal <select id="food-meal">${Object.entries(MEAL_NAMES)
    .map(([k, v]) => `<option value="${k}"${k === foodMeal ? " selected" : ""}>${v}</option>`)
    .join("")}</select></label>`;

function openFood(meal) {
  foodEditing = null;
  foodMeal = meal || mealForNow();
  foodResults = foodRecents = withRecipes([]);
  foodPicked = null;
  drawFoodSearch();
  $("#food").classList.add("food-page");
  $("#food").showModal();
  loadFoodRecents();
  if (!recipeEditorOpen()) loadRecipes().catch(() => {}); // so recipes can be found and logged from here
}

const SCAN_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 8v8"/><path d="M11 8v8"/><path d="M14 8v8"/><path d="M17 8v8"/></svg>`;

// Typing filters the list at once, then the food databases are searched once typing pauses. Enter searches right away.
function drawFoodSearch(q = "", message = "") {
  $("#food-title").textContent = recipeEditorOpen() ? "Add ingredient" : "Add food";
  $("#food-body").innerHTML = `
    <form id="food-search" class="food-form">
      ${mealSelect()}
      <div class="food-searchbar">
        <input id="food-q" type="search" enterkeyhint="search" autocomplete="off" maxlength="100" placeholder="Search foods or type a barcode" aria-label="Search foods or type a barcode" value="${esc(q)}">
        <button type="button" class="icon-btn food-scan-btn" data-food="camera" aria-label="Scan a product">${SCAN_ICON}</button>
      </div>
    </form>
    <div id="food-results" class="food-results">${foodResultsHtml(message)}</div>
    <button type="button" class="link food-manual" data-food="manual">Enter manually (only you will see it)</button>`;
}

const foodSourceLabel = (f) =>
  f.source === "recipe" && !f.recent ? "Your recipe" : f.recent ? "Added before" : f.source === "usda" ? "USDA" : f.source === "off" ? "Open Food Facts" : f.isPublic ? "Community" : "Only you";

// What a quick add logs: the amount from last time, or one serving of a recipe.
function quickFoodItem(f) {
  if (f.recipe) return recipeLogItem(f.recipe, 1);
  if (f.source === "manual") return { name: f.name, brand: f.brand, qty: f.qty, unit: f.unit, grams: f.grams, kcal: f.kcal, protein: f.protein, carbs: f.carbs, fat: f.fat };
  if (!f.last) return null;
  const { qty, unit } = f.last;
  const grams = foodGrams(f, qty, unit);
  return grams > 0 ? { name: f.name, brand: f.brand, source: f.source, code: f.source === "off" ? f.code : f.id, qty, unit, grams, ...foodTotals(f, grams) } : null;
}

// message is shown after the list; "searching" shows placeholders while the databases answer.
function foodResultsHtml(message = "") {
  const typed = !!$("#food-q")?.value.trim();
  const rows = foodResults.map((f, i) => {
    const quick = quickFoodItem(f);
    const amount = quick && quick.qty != null && quick.unit ? `${fmtAmount(quick.qty)} ${quick.unit} · ` : "";
    const kcal = quick ? `${amount}${fmtKcal(quick.kcal)} kcal` : f.per100 ? `${fmtKcal(f.per100.kcal)} kcal/100g` : `${fmtKcal(f.kcal)} kcal`;
    return `<div class="food-result">
        <button type="button" class="food-pick" data-food="pick" data-i="${i}">
          <span class="food-main"><span class="name">${esc(f.name)}</span><span class="meta">${esc([f.brand, foodSourceLabel(f)].filter(Boolean).join(" · "))}</span></span>
          <span class="meta food-amt">${esc(kcal)}</span>
        </button>
        ${quick ? `<button type="button" class="icon-btn food-quick" data-food="quick" data-i="${i}" aria-label="Add ${esc(amount + f.name)}">+</button>` : ""}
      </div>`;
  });
  const tail =
    message === "searching" ? `<span class="skel skel-result"></span>`.repeat(rows.length ? 2 : 4)
    : message ? `<p class="muted food-msg">${esc(message)}</p>`
    : !rows.length && !typed ? `<p class="muted food-msg">Foods you log show up here, ready to add again.</p>`
    : "";
  return rows.join("") + tail;
}

function drawFoodResults(message) {
  const box = $("#food-results");
  if (box) box.innerHTML = foodResultsHtml(message);
}

const fmtAmount = (n) => String(Math.round(n * 100) / 100);

// How well a food matches what's typed: 0 when any word is missing.
function foodScore(f, q) {
  const name = f.name.toLowerCase();
  const text = `${name} ${(f.brand || "").toLowerCase()}`;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.every((w) => text.includes(w))) return 0;
  const phrase = words.join(" ");
  if (name === phrase) return 5;
  if (name.startsWith(phrase)) return 4;
  const wordStart = (w) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(text);
  if (words.every(wordStart)) return 3;
  return words.every((w) => name.includes(w)) ? 2 : 1;
}

// Foods logged lately first, then the rest, each by how well they match. Ties keep their order.
function rankFoods(foods, q) {
  return foods
    .map((f, i) => ({ f, i, lately: f.lately ? 0 : 1, score: foodScore(f, q) }))
    .sort((a, b) => a.lately - b.lately || b.score - a.score || a.i - b.i)
    .map((x) => x.f);
}

function onFoodQuery() {
  const q = $("#food-q").value.trim();
  clearTimeout(foodSearchTimer);
  const seq = ++foodSearchSeq;
  $("#food-results").classList.add("live"); // no entrance animation on every keystroke
  foodResults = q ? rankFoods(foodRecents.filter((f) => foodScore(f, q) > 0), q) : foodRecents;
  const remote = q.length >= 2 && !/^\d+$/.test(q); // barcodes wait for Enter
  drawFoodResults(remote ? "searching" : "");
  if (remote) foodSearchTimer = setTimeout(() => searchFoods(q, seq), 350);
}

async function searchFoods(q, seq) {
  try {
    const { foods } = await api(`food/search?q=${encodeURIComponent(q)}`);
    if (seq !== foodSearchSeq || !$("#food-q")) return;
    foodResults = rankFoods(withRecipes(foods, q), q);
    drawFoodResults(foodResults.length ? "" : "No foods found. Try other words, or enter it manually.");
  } catch (ex) {
    if (seq === foodSearchSeq && $("#food-q")) drawFoodResults(ex.message); // what already matched stays listed
  }
}

async function runFoodSearch() {
  const q = $("#food-q").value.trim();
  if (!q) return;
  clearTimeout(foodSearchTimer);
  const seq = ++foodSearchSeq;
  $("#food-q").blur(); // put the keyboard away to show the results
  if (!/^\d{8,14}$/.test(q)) {
    drawFoodResults("searching");
    return searchFoods(q, seq);
  }
  drawFoodResults("searching");
  try {
    const { food } = await api(`food/barcode/${q}`);
    if (seq !== foodSearchSeq) return;
    foodResults = [food];
    foodTouched = foodQtyTyped = false;
    return drawFoodAmount(food);
  } catch (ex) {
    if (seq === foodSearchSeq) drawFoodResults(ex.message);
  }
}

// Logs a food at its last amount without leaving the list, so several can be added in a row.
async function quickAddFood(f, btn) {
  const item = quickFoodItem(f);
  if (!item) return;
  if (recipeEditorOpen()) return saveIngredient(item, null);
  btn.disabled = true;
  try {
    const saved = await storeMealItem(item, null);
    if (btn.querySelector(".plus")) btn.querySelector(".plus").textContent = "✓"; // a cardio idea chip
    else btn.textContent = "✓";
    btn.classList.add("done");
    btn.closest(".food-result")?.classList.add("added");
    toast(`Added ${f.name} to ${MEAL_NAMES[saved.meal].toLowerCase()}`);
  } catch (ex) {
    toast(ex.message, { error: true });
  } finally {
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = "+";
      btn.classList.remove("done");
      btn.closest(".food-result")?.classList.remove("added");
    }, 1200);
  }
}

// Foods logged lately come first, then recipes, then everything else.
// A recipe's past logs would only repeat it, so they stand in for the recipe at their place in the list.
function withRecipes(foods, q = "") {
  if (recipeEditorOpen()) return foods;
  const left = new Map(recipeFoods(q).map((r) => [r.name.toLowerCase(), r]));
  const known = new Set((recipes || []).map((r) => r.name.toLowerCase()));
  const asRecipe = (f) => {
    const key = f.name.toLowerCase();
    if (!f.recent || !known.has(key)) return f;
    const r = left.get(key);
    left.delete(key);
    return r && { ...r, lately: f.lately }; // nothing when the recipe doesn't match the search, or is already listed
  };
  const lately = foods.filter((f) => f.lately).map(asRecipe).filter(Boolean);
  const rest = foods.filter((f) => !f.lately).map(asRecipe).filter(Boolean);
  return [...lately, ...left.values(), ...rest];
}

async function pickFood(food) {
  foodTouched = foodQtyTyped = false;
  drawFoodAmount(food);
  enrichFood(food);
}

// Search results and past logs can omit a food's household units, so fetch its full record when we can.
async function enrichFood(food) {
  const path =
    food.source === "usda" ? `food/usda/${food.id}`
    : food.source === "custom" ? `food/custom/${food.id}`
    : /^\d{8,14}$/.test(food.code) ? `food/barcode/${food.code}`
    : null;
  if (!path) return;
  try {
    const { food: full } = await api(path);
    if (foodPicked !== food || !$("#food").open) return;
    const known = new Set(full.measures.map((m) => m.label));
    food.measures = [...full.measures, ...food.measures.filter((m) => !known.has(m.label))]; // keep the unit last used
    if (full.densityKnown || !food.densityKnown) {
      food.gPerMl = full.gPerMl;
      food.densityKnown = full.densityKnown;
    }
    if (food.source === "custom") Object.assign(food, { isPublic: full.isPublic, mine: full.mine, verifiedScans: full.verifiedScans, scansToPublish: full.scansToPublish, serving: full.serving });
    if ($("#food-qty")) syncFoodAmount();
  } catch {
    /* extra units are optional; the ones already shown still work */
  }
}

const OZ_GRAMS = 28.3495;
const MANUAL_UNITS = ["g", "ml", "oz", "piece", "slice", "serving"];

// Convert an amount in any unit to grams. ml uses the food's density, or water's when it's unknown.
function foodGrams(food, qty, unit) {
  if (unit === "g") return qty;
  if (unit === "oz") return qty * OZ_GRAMS;
  if (unit === "ml") return qty * food.gPerMl;
  return qty * (food.measures.find((m) => m.label === unit)?.grams || 0);
}

// Totals for an amount of the picked food, rounded to what gets stored.
function foodTotals(food, grams) {
  const scale = (v) => (v == null ? null : Math.round((v * grams) / 10) / 10);
  return { kcal: scale(food.per100.kcal), protein: scale(food.per100.protein), carbs: scale(food.per100.carbs), fat: scale(food.per100.fat) };
}

// The sensible starting amount: what was logged last time, else one of the food's own units, else 100 g.
function defaultFoodAmount(food) {
  if (food.last) {
    foodUnit = food.last.unit;
    foodQty = String(food.last.qty);
    return;
  }
  const first = food.measures[0];
  foodUnit = first ? first.label : "g";
  foodQty = first ? "1" : "100";
}

const foodUnitOptions = (food) =>
  [...food.measures.map((m) => [m.label, m.label]), ["g", "g"], ["ml", "ml"], ["oz", "oz"]]
    .map(([v, t]) => `<option value="${esc(v)}"${v === foodUnit ? " selected" : ""}>${esc(t)}</option>`)
    .join("");

// A dropdown whose list opens below it. Native <select> popups on desktop open over the box instead,
// lined up with the current choice. The real <select> stays (hidden) as the source of truth: picking
// sets its value and fires "change", and its options can be swapped out at any time.
function dropdown(sel) {
  const wrap = document.createElement("div");
  wrap.className = "dd";
  sel.before(wrap);
  wrap.append(sel);
  sel.hidden = true;
  sel.tabIndex = -1;
  const label = sel.getAttribute("aria-label") || sel.closest("label")?.firstChild?.textContent.trim() || "";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "dd-btn";
  btn.setAttribute("aria-haspopup", "listbox");
  btn.setAttribute("aria-expanded", "false");
  const list = document.createElement("ul");
  list.className = "dd-list";
  list.setAttribute("role", "listbox");
  if (label) list.setAttribute("aria-label", label);
  list.hidden = true;
  wrap.append(btn, list);

  const opts = () => [...list.children];
  const render = () => {
    const cur = sel.options[sel.selectedIndex];
    btn.innerHTML = `<span>${esc(cur?.text ?? "")}</span><svg class="dd-chev" viewBox="0 0 12 8" width="12" height="8" aria-hidden="true"><path d="M1.5 1.5 6 6l4.5-4.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    btn.setAttribute("aria-label", `${label}: ${cur?.text ?? ""}`);
    list.innerHTML = [...sel.options].map((o, i) =>
      `<li role="option" data-i="${i}" aria-selected="${i === sel.selectedIndex}">${esc(o.text)}</li>`).join("");
  };
  const close = (focus) => {
    list.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    if (focus) btn.focus();
  };
  const outside = (e) => { if (!wrap.contains(e.target)) close(false); };
  const highlight = (li) => {
    opts().forEach((o) => o.classList.toggle("hi", o === li));
    li?.scrollIntoView({ block: "nearest" });
  };
  const open = () => {
    render();
    list.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    highlight(opts()[sel.selectedIndex]);
    list.scrollIntoView({ block: "nearest", behavior: "smooth" }); // near the bottom of the dialog, bring the whole list into view
    document.addEventListener("pointerdown", outside, true);
  };
  const choose = (i) => {
    if (sel.selectedIndex !== i) {
      sel.selectedIndex = i;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
    render();
    close(true);
  };

  btn.addEventListener("click", () => (list.hidden ? open() : close(true)));
  list.addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (li) choose(Number(li.dataset.i));
  });
  list.addEventListener("pointermove", (e) => { const li = e.target.closest("li"); if (li) highlight(li); });
  wrap.addEventListener("keydown", (e) => {
    const all = opts();
    const at = all.findIndex((o) => o.classList.contains("hi"));
    if (e.key === "Escape" && !list.hidden) { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (list.hidden) return open();
      highlight(all[Math.max(0, Math.min(all.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))]);
    } else if ((e.key === "Enter" || e.key === " ") && !list.hidden && at >= 0) { e.preventDefault(); choose(at); }
    else if (e.key === "Tab") close(false);
  });
  new MutationObserver(render).observe(sel, { childList: true });
  sel.addEventListener("change", render);
  render();
}

function drawFoodAmount(food) {
  foodPicked = food;
  if (!foodTouched) defaultFoodAmount(food);
  $("#food-title").textContent = foodEditing ? (recipeEditorOpen() ? "Edit ingredient" : "Edit food") : "How much did you eat?";
  // The food's label, with its serving size set to what's being eaten right now. Calories and macros follow it.
  $("#food-body").innerHTML = `
    <form id="food-amount" class="food-form">
      <div class="sz-facts food-label" aria-live="polite">
        <div class="szf-top"><b>${esc(food.name)}</b>${food.brand ? `<small>${esc(food.brand)}</small>` : ""}</div>
        <div class="szf-serving fl-serving">
          <label for="food-qty">Serving size</label>
          <div class="fl-amount">
            <input id="food-qty" type="number" inputmode="decimal" min="0.01" max="10000" step="any" aria-label="Amount" value="${esc(foodQty)}" required>
            <select id="food-unit" aria-label="Unit">${foodUnitOptions(food)}</select>
          </div>
          <small id="fl-grams" class="szf-grams"></small>
        </div>
        <div class="szf-kcal"><span>Calories</span><b id="fl-kcal"></b></div>
        <div class="szf-macros">
          <span data-k="protein"><b id="fl-protein"></b>Protein</span>
          <span data-k="carbs"><b id="fl-carbs"></b>Carbs</span>
          <span data-k="fat"><b id="fl-fat"></b>Fat</span>
        </div>
      </div>
      <p id="food-note" class="food-note muted" hidden></p>
      ${mealSelect()}
      <p class="error" role="alert"></p>
      ${foodFormButtons()}
      <div id="food-custom-note">${customFoodNote(food)}</div>
    </form>`;
  $("#food-amount").querySelectorAll("select").forEach(dropdown);
  drawFoodPreview();
}

// "Add to Lunch" names where the food goes; a recipe ingredient or an edit just says Add or Save.
const foodSubmitLabel = () => (foodEditing ? "Save" : recipeEditorOpen() ? "Add" : `Add to ${MEAL_NAMES[foodMeal]}`);

// Back and Add when adding. Cancel, Save and Delete when editing something already logged.
const foodFormButtons = () => `
  <div class="dlg-actions">
    <button type="button" data-food="back">${foodEditing ? "Cancel" : "Back"}</button>
    <button class="primary" type="submit" id="food-submit">${foodSubmitLabel()}</button>
  </div>
  ${foodEditing ? `<button type="button" class="link food-delete" data-food="delete-logged">${recipeEditorOpen() ? "Remove from this recipe" : "Delete from this meal"}</button>` : ""}`;

// Update the amount form in place after more units arrive, without disturbing what's being typed.
function syncFoodAmount() {
  if (!foodTouched) defaultFoodAmount(foodPicked);
  $("#food-unit").innerHTML = foodUnitOptions(foodPicked);
  if (!foodQtyTyped) $("#food-qty").value = foodQty;
  $("#food-custom-note").innerHTML = customFoodNote(foodPicked);
  drawFoodPreview();
}

// Fills the label's numbers for the amount chosen.
function drawFoodPreview() {
  const f = foodPicked;
  const qty = Number(foodQty);
  const grams = qty > 0 ? foodGrams(f, qty, foodUnit) : 0;
  const t = foodTotals(f, grams);
  const show = (v, unit = "") => (qty > 0 && v != null ? `${unit ? fmtGrams(v) : fmtKcal(v)}` : "–");
  $("#fl-kcal").textContent = show(t.kcal);
  $("#fl-protein").textContent = show(t.protein, "g");
  $("#fl-carbs").textContent = show(t.carbs, "g");
  $("#fl-fat").textContent = show(t.fat, "g");
  // Any unit but grams spells out its weight under the boxes, so the dropdown can stay short.
  $("#fl-grams").textContent = qty > 0 && foodUnit !== "g" && grams ? `= ${oneDp(grams)} g` : "";
  const note = $("#food-note");
  note.hidden = foodUnit !== "ml";
  note.textContent = f.densityKnown ? `Converted at ${f.gPerMl} g per ml.` : "Counted as 1 g per ml, so this is approximate for anything not water-like.";
}

/* product scanning: the front of the package for its name, then the nutrition label, then review, save and log */

const SCAN_MAX_EDGE = 1568; // larger photos only add cost, not legibility

// Shrink and re-encode on this device. Larger photos only add cost, not legibility.
function encodeLabelPhoto(source, width, height) {
  const scale = Math.min(1, SCAN_MAX_EDGE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
}

let foodStream = null;
let foodCameraToken = 0; // bumped whenever the camera or a pending scan stops being wanted
let foodScanStep = "front"; // which side of the package the camera is for: "front" or "label"
let foodScanProduct = null; // the name and brand from step one, read or typed

// keep: the two scan steps (front, then label) share one camera, so the browser only asks for permission once.
function stopFoodCamera(keep = false) {
  foodCameraToken++;
  if (!keep) releaseFoodStream();
}
function releaseFoodStream() {
  foodStream?.getTracks().forEach((t) => t.stop());
  foodStream = null;
}
const foodStreamLive = () => !!foodStream && foodStream.getVideoTracks().some((t) => t.readyState === "live");

// Scanning is Sizzle's department: she reads the package and the label, and talks you through it.
const SCAN_STEPS = {
  front: { title: "Scan with Sizzle", hint: "Fill the frame with the front of the package.", say: "Show me the front of the package, so I can read the name!",
    reading: ["Ooh, what've we got here?", "Reading the name…", "Squinting at the brand…"] },
  label: { title: "Scan with Sizzle", hint: "Fill the frame with the Nutrition Facts panel.", say: "Now the Nutrition Facts panel, chef. Get it nice and flat!",
    reading: ["Reading the tiny print…", "Counting the calories…", "Checking the protein…", "Adding up carbs and fat…", "Almost done, chef!"] },
};
const sizzleSays = (text, mood = "delighted") => `<div class="sz-say"><img src="/squad/sizzle-${mood}.webp" width="64" height="64" alt=""><p><b>Sizzle</b>${esc(text)}</p></div>`;
const scanSteps = (step) => `<ol class="sz-steps" aria-label="Step ${step === "front" ? 1 : 2} of 2">
    <li class="${step === "front" ? "on" : "done"}"><i>${step === "front" ? "1" : "✓"}</i>Front</li><li class="${step === "label" ? "on" : ""}"><i>2</i>Label</li></ol>`;

// A new scan starts at the front of the package, with nothing carried over from the last one.
function startProductScan() {
  foodScanProduct = null;
  openFoodCamera("", "front");
}

// Live camera view. Without camera access, this falls back to the device's photo picker.
async function openFoodCamera(message = "", step = foodScanStep) {
  stopFoodCamera(true); // a live camera from the step before is reused below
  foodScanStep = step;
  const token = foodCameraToken;
  const hint = SCAN_STEPS[step].hint;
  const got = foodScanProduct && step === "label"
    ? `<p class="food-scan-got"><span>${esc([foodScanProduct.name, foodScanProduct.brand].filter(Boolean).join(" · "))}</span> <button type="button" class="link" data-food="scan-name">Change</button></p>`
    : "";
  $("#food-title").textContent = SCAN_STEPS[step].title;
  $("#food-body").innerHTML = `
    ${scanSteps(step)}
    ${message ? sizzleSays(message, "worried") : sizzleSays(SCAN_STEPS[step].say)}
    ${got}
    <div class="sz-view" id="sz-view" hidden><video id="food-video" class="food-video" autoplay playsinline muted></video><span class="sz-frame" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="sz-sweep" aria-hidden="true"></span></div>
    <p id="food-camera-msg" class="muted food-msg">${esc(message ? "" : "Opening camera…")}</p>
    <button type="button" id="food-shutter" class="food-shutter sz-shutter" data-food="shutter" aria-label="Take photo" hidden><span></span></button>
    <label id="food-pick" class="ghost food-scan" hidden>Choose a photo<input id="food-photo" type="file" accept="image/*" capture="environment" hidden></label>
    ${step === "front" ? `<button type="button" class="ghost food-scan" data-food="scan-name">Type the name instead</button>` : ""}
    <p class="food-note muted food-center">The photo goes to Anthropic to be read, and TorchRep doesn't keep it.</p>
    <div class="dlg-actions food-camera-back"><button type="button" data-food="${step === "front" ? "back" : "scan-front"}">Back</button></div>`;
  const fallback = (text) => {
    $("#food-camera-msg").textContent = message ? "" : text;
    $("#food-pick").hidden = false;
  };
  if (!navigator.mediaDevices?.getUserMedia) return fallback("The camera isn't available here. Choose a photo instead.");
  let stream;
  try {
    stream = foodStreamLive() ? foodStream : await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
  } catch (ex) {
    if (token !== foodCameraToken) return;
    return fallback(
      ex.name === "NotAllowedError"
        ? "Camera access is blocked. Allow it in your browser settings, or choose a photo."
        : "No camera was found. Choose a photo instead.",
    );
  }
  if (token !== foodCameraToken) return stream.getTracks().forEach((t) => t.stop()); // closed while waiting for permission
  foodStream = stream;
  const video = $("#food-video");
  video.srcObject = stream;
  $("#sz-view").hidden = false;
  await video.play().catch(() => {});
  if (token !== foodCameraToken) return;
  $("#food-camera-msg").textContent = hint;
  $("#food-shutter").hidden = false;
  $("#food-photo").removeAttribute("capture"); // the live camera is up, so this button means the photo library
  $("#food-pick").hidden = false;
}

function takeLabelPhoto() {
  const video = $("#food-video");
  if (!video.videoWidth) return; // the first frame hasn't arrived yet
  sendLabelPhoto(encodeLabelPhoto(video, video.videoWidth, video.videoHeight));
}

async function pickLabelPhoto(file) {
  let image;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    image = encodeLabelPhoto(bitmap, bitmap.width, bitmap.height);
    bitmap.close();
  } catch {
    return openFoodCamera("That photo couldn't be opened. Try a JPEG or PNG.");
  }
  sendLabelPhoto(image);
}

async function sendLabelPhoto(image) {
  stopFoodCamera(true); // kept for the next step; released once the label is read
  const token = foodCameraToken;
  const step = foodScanStep;
  const lines = SCAN_STEPS[step].reading;
  $("#food-body").innerHTML = `
    ${scanSteps(step)}
    <div class="sz-reading" role="status" aria-live="polite">
      <div class="sz-reading-art"><img src="/squad/sizzle-delighted.webp" width="140" height="140" alt=""><span class="sz-glass" aria-hidden="true"></span></div>
      <div class="sz-paper" aria-hidden="true">${step === "label"
        ? `<b>Nutrition Facts</b><i class="thick"></i><span><em>Calories</em><em>???</em></span><i></i><span><em>Total Fat</em><em>?g</em></span><span><em>Total Carbs</em><em>?g</em></span><span><em>Protein</em><em>?g</em></span>`
        : `<b>Brand</b><span><em>Product name</em></span><span><em>&nbsp;</em></span>`}<span class="sz-paper-sweep"></span></div>
      <p class="sz-line" id="sz-line">${esc(lines[0])}</p>
      <span class="sz-dots" aria-hidden="true"><i></i><i></i><i></i></span>
    </div>`;
  let n = 0;
  const ticker = setInterval(() => {
    const el = $("#sz-line");
    if (!el) return clearInterval(ticker);
    n = (n + 1) % lines.length;
    el.classList.remove("in");
    void el.offsetWidth;
    el.textContent = lines[n];
    el.classList.add("in");
  }, 1300);
  try {
    if (step === "front") {
      const { name, brand } = await api("food/scan/front", { body: { image, mediaType: "image/jpeg" } });
      if (token !== foodCameraToken) return;
      foodScanProduct = { name, brand };
      return openFoodCamera("", "label");
    }
    const { scanId, reading } = await api("food/scan", { body: { image, mediaType: "image/jpeg" } });
    if (token === foodCameraToken) { releaseFoodStream(); drawFoodScanReview(scanId, reading); }
  } catch (ex) {
    if (token === foodCameraToken) openFoodCamera(ex.message, step);
  } finally {
    clearInterval(ticker);
  }
}

// Step one without a photo, or a chance to correct what was read.
function drawFoodScanName() {
  stopFoodCamera();
  const p = foodScanProduct || {};
  $("#food-title").textContent = "Scan with Sizzle";
  $("#food-body").innerHTML = `
    ${scanSteps("front")}
    ${sizzleSays("What's it called? Type it just like the package says.")}
    <form id="food-scan-name" class="food-form">
      <label>Item name <input id="scan-front-name" maxlength="80" autocomplete="off" required placeholder="Exactly as on the package" value="${esc(p.name ?? "")}"></label>
      <label>Brand (optional) <input id="scan-front-brand" maxlength="80" autocomplete="off" value="${esc(p.brand ?? "")}"></label>
      <p class="error" role="alert"></p>
      <div class="dlg-actions">
        <button type="button" data-food="scan-front">Back</button>
        <button class="primary" type="submit">Next: scan label</button>
      </div>
    </form>`;
  $("#scan-front-name").focus();
}

// Serving size units for scanned foods. The server stores grams (or ml for liquids), so oz and fl oz are converted on save.
const SERVING_UNITS = { g: 1, ml: 1, oz: 28.3495, "fl oz": 29.5735 };

// A scanned (or edited) food as a Nutrition Facts label you type straight into. Every value is a box
// on the label; the required ones glow while empty (CSS: .szf-in:required:placeholder-shown).
const customFoodFields = (v, note) => {
  const num = (id, value, label, cls = "") =>
    `<input id="${id}" class="szf-in szf-num ${cls}" type="number" inputmode="decimal" min="0" max="5000" step="any" placeholder="?" aria-label="${label}" value="${value ?? ""}" required>`;
  const macro = (id, k, label, value) =>
    `<label data-k="${k}"><span class="szf-g">${num(id, value, `${label} (g)`)}g</span>${label}</label>`;
  return `
      <div class="sz-facts">
        <div class="szf-top">
          <input id="scan-name" class="szf-in szf-name" maxlength="80" autocomplete="off" placeholder="Item name" aria-label="Item name, exactly as on the package" value="${esc(v.name ?? "")}" required>
          <input id="scan-brand" class="szf-in szf-brand" maxlength="80" autocomplete="off" placeholder="Brand (optional)" aria-label="Brand" value="${esc(v.brand ?? "")}">
        </div>
        <div class="szf-serving">
          <span>Serving size</span>
          <input id="scan-serving" class="szf-in szf-printed" maxlength="80" autocomplete="off" placeholder="like 1 cup (optional)" aria-label="Serving as printed" value="${esc(v.label ?? "")}">
          <span class="szf-amt">${num("scan-grams", v.grams, "Serving size amount")}<select id="scan-unit" class="szf-in" aria-label="Serving size unit">${Object.keys(SERVING_UNITS).map((u) => `<option>${u}</option>`).join("")}</select></span>
        </div>
        <label class="szf-kcal"><span>Calories</span>${num("scan-kcal", v.kcal, "Calories")}</label>
        <div class="szf-macros">
          ${macro("scan-protein", "protein", "Protein", v.protein)}
          ${macro("scan-carbs", "carbs", "Carbs", v.carbs)}
          ${macro("scan-fat", "fat", "Fat", v.fat)}
        </div>
      </div>
      <p class="food-note muted">${note}</p>
      <p class="error" role="alert"></p>
      <div class="dlg-actions">
        <button type="button" data-food="${v.back}">Back</button>
        <button class="primary" type="submit">Save</button>
      </div>`;
};

function drawFoodScanReview(scanId, r) {
  foodPicked = null;
  $("#food-title").textContent = "Here's what I read";
  const v = { back: "scan-label", name: foodScanProduct?.name, brand: foodScanProduct?.brand, label: r.serving_label, grams: r.serving_grams, kcal: r.calories, protein: r.protein_g, carbs: r.carbs_g, fat: r.fat_g };
  const missed = [v.name, v.grams, v.kcal, v.protein, v.carbs, v.fat].some((x) => x == null || x === "");
  $("#food-body").innerHTML = `
    ${sizzleSays(missed ? "I couldn't read the glowing spots. Tap them and type what's on the package." : "Got it! Check my numbers against the package, then save.", missed ? "worried" : "proud")}
    <form id="food-scan-review" class="food-form" data-scan="${esc(scanId)}">
      ${customFoodFields(v, "This food becomes public once 3 people scan the same label and enter the same name. If you change a number, it stays private to you.")}
    </form>`;
  $("#food-scan-review .szf-in:required:placeholder-shown")?.focus();
}

function drawCustomFoodEdit(food) {
  foodEditingCustom = food;
  $("#food-title").textContent = "Edit my food";
  $("#food-body").innerHTML = `
    <form id="food-custom-edit" class="food-form">
      ${customFoodFields(
        { back: "custom-cancel", name: food.name, brand: food.brand, ...food.serving },
        "Your edits are private to you, and they don't change what other people see or what you've already logged.",
      )}
    </form>`;
}

// The serving size in grams (or ml): g and ml pass through unchanged, oz and fl oz are converted.
function servingInGrams() {
  const raw = $("#scan-grams").value.trim();
  const factor = SERVING_UNITS[$("#scan-unit")?.value] ?? 1;
  if (raw === "" || factor === 1) return raw;
  return String(Math.round(Number(raw) * factor * 10) / 10);
}

const customFoodBody = () => ({
  name: $("#scan-name").value,
  brand: $("#scan-brand").value,
  servingLabel: $("#scan-serving").value,
  servingGrams: servingInGrams(),
  kcal: $("#scan-kcal").value,
  protein: $("#scan-protein").value,
  carbs: $("#scan-carbs").value,
  fat: $("#scan-fat").value,
});

// Shared by scanned foods and edits: on success, carry on to the amount screen with the saved food.
async function submitCustomFood(form, request) {
  const err = form.querySelector(".error");
  const btn = form.querySelector("button.primary");
  err.textContent = "";
  btn.disabled = true;
  try {
    const { food } = await request();
    foodEditingCustom = null;
    foodTouched = foodQtyTyped = false;
    drawFoodAmount(food);
  } catch (ex) {
    err.textContent = ex.message;
    btn.disabled = false;
  }
}

// Status line for a scanned food on the amount screen, with edit and remove for its owner.
function customFoodNote(food) {
  if (food.source !== "custom" || food.isPublic === undefined) return "";
  const status = food.isPublic
    ? `Community food from scanned labels.${foodEditing ? "" : ` <button type="button" class="link food-report" data-food="report">Report a problem</button>`}`
    : `Only you can see this. ${food.verifiedScans} of ${food.scansToPublish} matching scans so far.`;
  const manage = food.mine && !foodEditing
    ? ` <button type="button" class="link food-report" data-food="custom-edit">Edit</button> <button type="button" class="link food-report" data-food="custom-remove">Remove from my foods</button>`
    : "";
  return `<p class="food-note muted">${status}${manage}</p>`;
}

function drawFoodManual(v = {}) {
  foodPicked = null;
  $("#food-title").textContent = foodEditing ? "Edit food" : "Enter manually";
  const field = (id, label, value, required) =>
    `<label>${label} <input id="${id}" type="number" inputmode="decimal" min="0" max="100000" step="any" value="${value ?? ""}"${required ? " required" : ""}></label>`;
  const qty = v.qty ?? v.grams;
  const unit = v.qty != null && v.unit ? v.unit : "g";
  const units = MANUAL_UNITS.includes(unit) ? MANUAL_UNITS : [unit, ...MANUAL_UNITS];
  $("#food-body").innerHTML = `
    <form id="food-manual" class="food-form" data-brand="${esc(v.brand ?? "")}">
      <label>Name <input id="food-name" maxlength="80" autocomplete="off" required value="${esc(v.name ?? "")}"></label>
      ${mealSelect()}
      <div class="food-qty">
        ${field("food-manual-qty", recipeEditorOpen() ? "Amount used" : "Amount eaten", qty)}
        <label>Unit <select id="food-manual-unit">${units.map((u) => `<option${u === unit ? " selected" : ""}>${esc(u)}</option>`).join("")}</select></label>
      </div>
      ${field("food-kcal", "Total calories", v.kcal, true)}
      <div class="row">${field("food-protein", "Protein (g)", v.protein)}${field("food-carbs", "Carbs (g)", v.carbs)}</div>
      ${field("food-fat", "Fat (g)", v.fat)}
      <p class="error" role="alert"></p>
      ${foodFormButtons()}
    </form>`;
  $("#food-name").focus();
}

// Rebuilds a pickable food from a logged item, using what was saved with it.
function itemToFood(it) {
  const source = it.source || (it.code ? "off" : "");
  if (!source || !(it.grams > 0)) return null;
  const scale = (v) => (v == null ? null : (v / it.grams) * 100);
  const qty = it.qty > 0 && it.unit ? it.qty : null;
  const isHousehold = qty && !["g", "ml", "oz"].includes(it.unit);
  return {
    source,
    id: it.code,
    code: source === "off" ? it.code : "",
    name: it.name,
    brand: it.brand,
    per100: { kcal: scale(it.kcal), protein: scale(it.protein), carbs: scale(it.carbs), fat: scale(it.fat) },
    measures: isHousehold ? [{ label: it.unit, grams: Math.round((it.grams / qty) * 10) / 10 }] : [],
    gPerMl: qty && it.unit === "ml" ? it.grams / qty : 1,
    densityKnown: !!(qty && it.unit === "ml"),
    last: qty ? { qty, unit: it.unit } : { qty: it.grams, unit: "g" },
  };
}

function openLoggedFood(item) {
  foodEditing = item;
  foodMeal = item.meal;
  foodResults = [];
  foodTouched = foodQtyTyped = false;
  const food = itemToFood(item);
  if (food) drawFoodAmount(food);
  else drawFoodManual(item);
  $("#food").classList.add("food-page");
  $("#food").showModal();
  if (food) enrichFood(food);
}

async function loadFoodRecents() {
  try {
    const { foods } = await api("food/recent");
    if (!$("#food").open) return;
    foodRecents = withRecipes(foods);
    if ($("#food-q")) onFoodQuery(); // also filters by anything typed meanwhile
  } catch {
    /* the list is a convenience; searching still works */
  }
}

async function saveFood(form, item) {
  if (recipeEditorOpen()) return saveIngredient(item, foodEditing);
  const err = form.querySelector(".error");
  const btn = form.querySelector("button.primary");
  err.textContent = "";
  btn.disabled = true;
  const editing = foodEditing;
  try {
    const saved = await storeMealItem(item, editing);
    toast(editing ? "Saved" : `Added to ${MEAL_NAMES[saved.meal].toLowerCase()}`);
    $("#food").close();
  } catch (ex) {
    err.textContent = ex.message;
    btn.disabled = false;
  }
}

// Saves a new or edited item to the day shown, or today, and refreshes whatever shows it.
async function storeMealItem(item, editing) {
  const onStats = current?.view === "meals" && current.stats;
  const day = mealLogShown() ? mealDay : localKey(new Date()); // Stats and Recipes have no day of their own, so food added there is today's
  const body = { ...item, day, meal: foodMeal };
  const shownBefore = mealLogShown() && mealDay === day ? [...mealItems] : null;
  const { item: saved } = await (editing ? api(`meals/${editing.id}`, { method: "PUT", body }) : api("meals", { body }));
  if (!editing && shownBefore) sizzleAfterFood(shownBefore, { ...saved, day });
  else if (!editing && day === localKey(new Date())) sizzleAfterFoodElsewhere({ ...saved, day }); // from Home, Stats or Recipes
  if (mealLogShown() && mealDay === day) {
    setMealItems(editing ? mealItems.map((it) => (it.id === editing.id ? saved : it)) : [...mealItems, saved], day);
    drawMeals();
  } else {
    mealCache.delete(day);
    if (onStats) loadMealStats();
  }
  return saved;
}

// Food logged with today's list off screen: fetch today to see what came before it, so Sizzle
// cheers the same way she does on Meals (first meal of the day, protein goal reached).
async function sizzleAfterFoodElsewhere(saved) {
  try {
    const [{ items }] = await Promise.all([api(`meals?day=${saved.day}`), loadGoals()]);
    mealCache.set(saved.day, items);
    sizzleAfterFood(items.filter((it) => it.id !== saved.id), saved);
  } catch {
    /* Sizzle's cheer is extra; the food is saved */
  }
}

/* Adding an exercise: look it up in the exercise catalog, or create one by name. */

let exlFolderId = null;
let exlCatalog = [];
let exlTimer = null;
let exlSeq = 0;
let exlAddedHere = false; // quick adds stay on this page, so the screen behind needs a redraw on close
let exlHash = "";
let exlMode = "lift"; // or "cardio": only cardio, and every cardio exercise you do is shown up front
let exlHome = false; // opened from Home: the Mon–Sun strip shows, to pick the day's workout
let exlDays = []; // the weekdays picked in that strip (0 = Sunday), Monday first; empty when a folder was picked instead
let exlWhy = ""; // why the starting pick was made ("Your usual Saturday workout")
let cardioIdeas = null; // the catalog's cardio, fetched once
let liftIdeas = null; // the catalog's staple lifts, fetched once
let exlJustAdded = new Map(); // catalog slug -> exercise id, for quick adds in this sheet (tap again to undo)

function openExerciseLookup(folderId, { mode = "lift", home = false, day = null, why = "" } = {}) {
  exlFolderId = folderId;
  exlMode = mode;
  exlHome = home;
  exlDays = day == null ? [] : [day];
  exlWhy = why;
  exlJustAdded = new Map();
  exlAddedHere = false;
  exlHash = location.hash;
  showExerciseForm(false);
  exlCatalog = (mode === "cardio" ? cardioIdeas : liftIdeas) || [];
  $("#exl-q").value = "";
  $("#exl-title").textContent = mode === "cardio" ? "Log cardio" : "Add exercise";
  $("#exl-q").placeholder = mode === "cardio" ? "Search cardio, like rowing" : "Search exercises, like bench press";
  drawExerciseLookup();
  $("#exlookup").showModal();
  $("#exl-pick .exl-badge.on")?.scrollIntoView({ block: "nearest", inline: "center" });
  // From Home there's something to pick, so keep the keyboard down; elsewhere it's straight to typing.
  if (!home && mode !== "cardio") $("#exl-q").focus();
  if (mode === "cardio" ? !cardioIdeas : !liftIdeas) {
    const showing = () => $("#exlookup").open && exlMode === mode && !$("#exl-q").value.trim();
    api(`catalog?kind=${mode === "cardio" ? "cardio" : "popular"}`).then(({ results }) => {
      if (mode === "cardio") cardioIdeas = results;
      else liftIdeas = results;
      if (showing()) {
        exlCatalog = results;
        drawExerciseLookup();
      }
    }).catch(() => {
      if (showing()) drawExerciseLookup("Exercise lookup isn't answering right now.");
    });
  }
}

// Folder names with their parents, A to Z by path: "Gym / Push".
function folderPaths() {
  const path = (f) => {
    const names = [];
    for (let at = f, hops = 0; at && hops < 10; at = folders.find((x) => x.id === at.parentId), hops++) names.unshift(at.name);
    return names.join(" / ");
  };
  return folders.map((f) => ({ ...f, path: path(f) })).sort((a, b) => a.path.localeCompare(b.path));
}

const DAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// "Today", "Monday", or "Mon · Wed · Fri" for several.
const daysLabel = (days) =>
  days.length === 1 ? (days[0] === new Date().getDay() ? "Today" : DAY_LONG[days[0]]) : days.map((d) => DAY_LONG[d].slice(0, 3)).join(" · ");
const forMode = (x) => (exlMode === "cardio") === (x.kind === "cardio");

// What someone does on a weekday: that day of their AI Coach plan first, then what they've logged on
// that weekday in the last 9 weeks (most often first). Works for any routine, planned or not.
function dayExercises(wd) {
  const today = localKey(new Date());
  const plan = activePlan()?.days.find((d) => d.weekday === wd) || null;
  const planIds = plan ? plan.exercises.map((e) => e.exerciseId).filter((id) => exercises.some((x) => x.id === id)) : [];
  const times = [];
  for (const x of exercises.filter(forMode)) {
    const days = new Set((x.recentDays || "").split(",").filter(Boolean));
    if (x.lastDay === today) days.add(today);
    const n = [...days].filter((d) => keyToDate(d).getDay() === wd).length;
    if (n && !planIds.includes(x.id)) times.push([x.id, n]);
  }
  const sched = folders.filter((f) => f.weekdays?.includes(wd)).map((f) => f.id);
  const scheduled = exercises.filter((x) => forMode(x) && sched.includes(x.folderId) && !planIds.includes(x.id)).map((x) => x.id);
  const habit = times.sort((a, b) => b[1] - a[1]).map(([id]) => id).filter((id) => !scheduled.includes(id));
  return { plan, ids: [...planIds, ...scheduled, ...habit] };
}

// The day strip and the folder badges above the list. The badge that's lit is where new exercises go.
function pickerHtml(q) {
  const list = folderPaths();
  const todayWd = new Date().getDay();
  const week = exlHome && !q
    ? `<div class="exl-week" role="group" aria-label="Pick days, as many as you like">${WEEK_ORDER.map((wd) => {
        const has = dayExercises(wd).ids.length > 0;
        const on = exlDays.includes(wd);
        return `<button type="button" class="wk${on ? " on" : ""}${wd === todayWd ? " today" : ""}${has ? " has" : ""}" data-pick-day="${wd}"
          aria-pressed="${on}" aria-label="${DAY_LONG[wd]}${wd === todayWd ? ", today" : ""}"><b>${DAY_LONG[wd][0]}</b><i aria-hidden="true"></i></button>`;
      }).join("")}</div>`
    : "";
  const count = (id) => exercises.filter((x) => x.folderId === id).length;
  const badge = (id, name, color, title = name) => `<button type="button" class="exl-badge${id === exlFolderId ? " on" : ""}" data-pick-folder="${id ?? ""}"
      style="--fc:${color || "var(--torch)"}" aria-pressed="${id === exlFolderId}" title="${esc(title)}"><span class="dot" aria-hidden="true"></span>${esc(name)}${id != null ? `<small>${count(id)}</small>` : ""}</button>`;
  const badges = list.length
    ? `<div class="exl-badges-head"><span>Add to</span>${exlWhy && !q ? `<em>${esc(exlWhy)}</em>` : ""}</div>
      <div class="exl-badges" role="group" aria-label="Folder to add to">${list.map((f) => badge(f.id, f.name, f.color, f.path)).join("")}${badge(null, "No folder", "var(--muted)")}</div>`
    : exlWhy && !q ? `<div class="exl-badges-head"><em>${esc(exlWhy)}</em></div>` : "";
  return week + badges;
}

$("#exl-pick").addEventListener("click", (e) => {
  const day = e.target.closest("[data-pick-day]");
  const folder = e.target.closest("[data-pick-folder]");
  if (day) {
    // Days toggle, so any mix can be picked: one day, a split's days, or the whole week.
    const wd = Number(day.dataset.pickDay);
    exlDays = exlDays.includes(wd) ? exlDays.filter((d) => d !== wd) : WEEK_ORDER.filter((d) => d === wd || exlDays.includes(d));
    const ids = exlDays.flatMap((d) => dayExercises(d).ids);
    const home = mostCommon(ids.map((id) => exercises.find((x) => x.id === id)).filter(filedIn).map((x) => x.folderId));
    if (home != null) exlFolderId = home;
    const plan = exlDays.length === 1 ? dayExercises(exlDays[0]).plan : null;
    exlWhy = plan ? `${plan.name} from your plan` : exlDays.length === 1 && ids.length ? `Your usual ${DAY_LONG[exlDays[0]]}` : "";
  } else if (folder) {
    exlFolderId = folder.dataset.pickFolder ? Number(folder.dataset.pickFolder) : null;
    if (exlFolderId != null && exlHome) exlDays = []; // show that folder's exercises
    exlWhy = "";
  } else return;
  drawExerciseLookup();
  $("#exl-pick .exl-badge.on")?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
});

/* Smart picks for Home. */

const mostCommon = (list) => {
  const n = new Map();
  for (const v of list) n.set(v, (n.get(v) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
};
const filedIn = (x) => x.folderId != null && folders.some((f) => f.id === x.folderId);

// The workout someone is likely doing today, so a new exercise lands where it belongs:
// 1. today's session in their AI Coach plan; 2. the folder they've already trained today;
// 3. the folder they usually train on this weekday (2+ of the last 9); 4. the next one in a
// rotation of folders (the one trained longest ago, of those trained twice in the last 4 weeks).
function likelyWorkout() {
  const now = new Date();
  const today = localKey(now);
  const wd = now.getDay();
  const hurtIds = new Set(game?.injury?.avoid || []); // what an injury rules out
  const lifts = exercises.filter((x) => x.kind !== "cardio" && !hurtIds.has(x.id));
  const inFolder = (id) => lifts.filter((x) => x.folderId === id).map((x) => x.id);

  const planDay = activePlan()?.days.find((d) => d.weekday === wd);
  if (planDay) {
    const mine = planDay.exercises.map((e) => exercises.find((x) => x.id === e.exerciseId)).filter((x) => x && !hurtIds.has(x.id));
    if (mine.length) return { folderId: mostCommon(mine.filter(filedIn).map((x) => x.folderId)) ?? null, why: `Today's plan: ${planDay.name}`,
      title: planDay.name, ids: mine.map((x) => x.id), plan: planDay };
  }

  const todays = lifts.filter((x) => x.lastDay === today && filedIn(x));
  if (todays.length) {
    const id = mostCommon(todays.map((x) => x.folderId));
    return { folderId: id, why: "You're training this today", title: folders.find((f) => f.id === id).name, ids: inFolder(id) };
  }

  // Which days each folder was trained, from the last 9 weeks.
  const trained = new Map();
  for (const x of lifts.filter(filedIn)) {
    for (const day of (x.recentDays || "").split(",").filter(Boolean)) {
      if (!trained.has(x.folderId)) trained.set(x.folderId, new Set());
      trained.get(x.folderId).add(day);
    }
  }
  const sameWeekday = [...trained].map(([id, days]) => [id, [...days].filter((d) => d < today && keyToDate(d).getDay() === wd).length])
    .filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]);
  if (sameWeekday.length) {
    const id = sameWeekday[0][0];
    return { folderId: id, why: `Your usual ${now.toLocaleDateString("en-US", { weekday: "long" })} workout`,
      title: folders.find((f) => f.id === id).name, ids: inFolder(id) };
  }

  const monthAgo = new Date(now);
  monthAgo.setDate(monthAgo.getDate() - 28);
  const cut = localKey(monthAgo);
  const rotation = [...trained].map(([id, days]) => [id, [...days].filter((d) => d >= cut && d < today).sort()])
    .filter(([, days]) => days.length >= 2);
  if (rotation.length >= 2) {
    const [id] = rotation.sort((a, b) => a[1].at(-1).localeCompare(b[1].at(-1)))[0];
    return { folderId: id, why: "Next up in your rotation", title: folders.find((f) => f.id === id).name, ids: inFolder(id) };
  }
  return null;
}

// Home's Add exercise: today picked in the day strip (or the folder that's next in a rotation),
// with the likely folder lit so new exercises land where they belong.
function openHomeAdd() {
  const w = likelyWorkout();
  const wd = new Date().getDay();
  const rotation = w && !dayExercises(wd).ids.length;
  openExerciseLookup(w?.folderId ?? null, { home: true, day: rotation ? null : wd, why: w?.why || "" });
}

// Home's Log cardio: every cardio exercise you do as tiles, the catalog's as ideas, and search or create.
function openHomeCardio() {
  const cardio = exercises.filter((x) => x.kind === "cardio");
  const folderId = mostCommon(cardio.filter(filedIn).map((x) => x.folderId)) ?? null;
  exlMode = "cardio"; // dayExercises counts cardio only
  const wd = new Date().getDay();
  const usual = dayExercises(wd).ids.length > 0;
  openExerciseLookup(folderId, { mode: "cardio", home: true, day: usual ? wd : null, why: usual ? `Your usual ${DAY_LONG[wd]}` : "" });
}

// Cardio icons: the squad's cardio art in public/cardio (scripts/build-cardio-icons.py builds it).
// src/index.js keeps the same keys. Without a pick, the icon comes from the name.
const CARDIO_ICON_NAMES = { run: "Run", walk: "Walk", bike: "Bike", row: "Row", swim: "Swim", yoga: "Yoga", climb: "Climb",
  skate: "Skate", box: "Boxing", dance: "Dance", hike: "Hike", flame: "Anything else" };
const CARDIO_ICON_CHOICES = Object.keys(CARDIO_ICON_NAMES);
const CARDIO_BY_NAME = [[/swim/i, "swim"], [/\brow|kayak|canoe|paddl/i, "row"], [/bik|cycl|spin/i, "bike"], [/yoga|stretch|pilates|mobility/i, "yoga"],
  [/climb|boulder|stair|step/i, "climb"], [/skat/i, "skate"], [/box|punch|kick/i, "box"], [/danc|zumba/i, "dance"],
  [/run|jog|sprint/i, "run"], [/hik|trek/i, "hike"], [/walk/i, "walk"]];
const cardioIcon = (name, icon = "") => (CARDIO_ICON_NAMES[icon] ? icon : CARDIO_BY_NAME.find(([re]) => re.test(name))?.[1] || "flame");
const cardioArt = (key, size = 24) =>
  `<img class="cardio-art" src="/cardio/${CARDIO_ICON_NAMES[key] ? key : "flame"}.webp" width="${size}" height="${size}" alt="" loading="lazy" decoding="async">`;
// A key's tile for a picker (the custom form, exercise settings).
const cardioIconPick = (key, checked, attrs) =>
  `<label class="exn-icon" title="${CARDIO_ICON_NAMES[key]}"><input type="radio" value="${key}"${checked ? " checked" : ""} ${attrs} aria-label="${CARDIO_ICON_NAMES[key]}"><span>${cardioArt(key, 48)}</span></label>`;

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

const lastDoneText = (x, today = localKey(new Date())) =>
  x.lastDay === today ? "Done today" : x.lastDay ? `Last done ${daysAgo(x.lastDay, today, true)}` : "Not logged yet";

// An exercise as a card: tap it to open and log.
function exerciseCard(x, extra = "") {
  const today = localKey(new Date());
  const done = x.lastDay === today;
  const color = folders.find((f) => f.id === x.folderId)?.color;
  return `<button type="button" class="exl-card${done ? " done" : ""}" data-exl="open" data-id="${x.id}"${color ? ` style="--fc:${color}"` : ""}>
    <span class="exl-card-icon" aria-hidden="true">${done ? "✓" : DUMBBELL_ICON}</span>
    <span class="food-main"><span class="name">${esc(x.name)}</span><span class="meta">${esc([extra, lastDoneText(x, today)].filter(Boolean).join(" · "))}</span></span>
    <span class="exl-card-go">Log<span aria-hidden="true"> ›</span></span>
  </button>`;
}

// With nothing typed: the picked day's or folder's exercises (Home), or all your cardio as tiles (Log cardio).
function suggestedRows(catalogRows) {
  if (exlMode === "cardio") {
    const today = localKey(new Date());
    const justAdded = new Set(exlJustAdded.values()); // these stay as ✓ chips, so they can be undone
    const all = exercises.filter((x) => x.kind === "cardio" && !justAdded.has(x.id))
      .sort((a, b) => (b.lastDay || "").localeCompare(a.lastDay || "") || a.name.localeCompare(b.name));
    const onDay = exlDays.length ? new Set(exlDays.flatMap((d) => dayExercises(d).ids)) : null;
    const mine = onDay ? all.filter((x) => onDay.has(x.id)) : all;
    const ideas = exlCatalog.filter((c) => exlJustAdded.has(c.slug) || !all.some((x) => sameName(x.name, c.name)));
    const dayName = daysLabel(exlDays);
    const head = onDay
      ? `<div class="exl-sec"><b>${dayName}</b>${all.length > mine.length ? `<button type="button" class="duo-link" data-exl="all">See all ${all.length}</button>` : ""}</div>`
      : all.length ? `<div class="exl-sec"><b>Your cardio</b><span>${all.length}</span></div>` : "";
    const tiles = mine.length
      ? `<div class="cardio-grid">${mine.map((x) => `<button type="button" class="cardio-tile${x.lastDay === today ? " done" : ""}" data-exl="open" data-id="${x.id}">
          <span class="ct-icon">${cardioArt(cardioIcon(x.name, x.icon), 64)}</span><b>${esc(x.name)}</b>${targetText(x) ? `<span class="ct-goal">Target ${esc(targetText(x))}</span>` : ""}<small>${esc(lastDoneText(x, today))}</small></button>`).join("")}</div>`
      : onDay && all.length
        ? `<p class="muted food-msg">No cardio on ${exlDays.length === 1 ? `${DAY_LONG[exlDays[0]]}s` : "those days"} yet. <button type="button" class="link" data-exl="all">See all of yours</button></p>`
        : `<div class="exl-empty">${idleSprite("spark", { small: true, cls: "exl-empty-art" })}<p><b>No cardio yet.</b> Tap one below to add it, or search for anything.</p></div>`;
    return [
      head, tiles,
      ideas.length
        ? `<div class="exl-sec"><b>${all.length ? "Try something new" : "Pick one to start"}</b></div>
          <div class="cardio-ideas">${ideas.map((c) => {
            const on = exlJustAdded.has(c.slug);
            return `<button type="button" class="cardio-chip${on ? " done" : ""}" data-exl="quick" data-i="${exlCatalog.indexOf(c)}" aria-pressed="${on}" aria-label="${on ? "Remove" : "Add"} ${esc(c.name)}">
            <span class="cc-icon">${cardioArt(cardioIcon(c.name), 28)}</span>${esc(c.name)}<span class="plus" aria-hidden="true">${on ? "✓" : "+"}</span></button>`;
          }).join("")}</div>`
        : "",
    ];
  }
  if (!exlHome) return [];
  if (exlDays.length) {
    // One section per picked day, Monday first.
    const sections = exlDays.map((wd) => {
      const { plan, ids } = dayExercises(wd);
      const head = `<div class="exl-sec"><b>${daysLabel([wd])}</b><span>${plan ? `Plan · ${esc(plan.name)}` : ids.length ? "What you usually do" : ""}</span></div>`;
      if (!ids.length) {
        return exlDays.length === 1
          ? [head, `<div class="exl-empty">${idleSprite("torch", { small: true, cls: "exl-empty-art" })}<p><b>Nothing on ${DAY_LONG[wd]}s yet.</b> Pick a folder above, or search for an exercise.</p></div>`]
          : [head, `<p class="muted exl-none">Nothing logged on ${DAY_LONG[wd]}s yet.</p>`];
      }
      return [head, ...ids.map((id) => {
        const p = plan?.exercises.find((e) => e.exerciseId === id);
        return exerciseCard(exercises.find((y) => y.id === id), p ? `${p.sets} × ${fmtReps(p)}` : "");
      })];
    });
    return sections.flat();
  }
  if (exlFolderId != null) {
    const f = folders.find((y) => y.id === exlFolderId);
    const inside = exercises.filter((x) => x.folderId === exlFolderId && forMode(x));
    return [`<div class="exl-sec"><b>${esc(f?.name || "")}</b><span>${inside.length} exercise${inside.length === 1 ? "" : "s"}</span></div>`,
      ...(inside.length ? inside.map((x) => exerciseCard(x)) : [`<p class="muted food-msg">Nothing in here yet. Search above to add the first one.</p>`])];
  }
  return [];
}

// Your own matching exercises come first, so you don't make the same one twice; then the catalog.
function drawExerciseLookup(message = "") {
  const q = $("#exl-q").value.trim();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const pool = exlMode === "cardio" ? exercises.filter((x) => x.kind === "cardio") : exercises;
  const justAdded = new Set(exlJustAdded.values());
  const mine = words.length ? pool.filter((x) => !justAdded.has(x.id) && words.every((w) => x.name.toLowerCase().includes(w))).slice(0, 5) : [];
  // Anything you already have is left out, except what was just added here (it stays, to undo).
  const shown = exlCatalog.filter((c) => exlJustAdded.has(c.slug) || !(q ? mine : pool).some((x) => sameName(x.name, c.name)));
  const row = (attrs, thumb, name, meta, quick = "") => `<div class="food-result">
      <button type="button" class="food-pick" ${attrs}>${thumb}
        <span class="food-main"><span class="name">${esc(name)}</span><span class="meta">${esc(meta)}</span></span>
      </button>${quick}
    </div>`;
  const catalogRows = shown.map((c) => {
      const i = exlCatalog.indexOf(c);
      return row(`data-exl="preview" data-i="${i}" aria-label="About ${esc(c.name)}"`,
        c.image ? `<img class="exl-thumb" src="${esc(c.image)}" alt="" loading="lazy">` : `<span class="exl-thumb none">${ico("dumbbell")}</span>`,
        c.name, [exlMode === "cardio" ? "" : c.muscle, c.equipment, c.level].filter(Boolean).join(" · "),
        exlJustAdded.has(c.slug)
          ? `<button type="button" class="icon-btn food-quick done" data-exl="quick" data-i="${i}" aria-pressed="true" aria-label="Remove ${esc(c.name)}">✓</button>`
          : `<button type="button" class="icon-btn food-quick" data-exl="quick" data-i="${i}" aria-pressed="false" aria-label="Add ${esc(c.name)}">+</button>`);
  });
  const suggested = q ? [] : suggestedRows(catalogRows);
  // With nothing typed, lifts you don't have yet follow your own, so the page is never blank.
  if (!q && exlMode === "lift" && catalogRows.length) {
    suggested.push(`<div class="exl-sec"><b>Popular exercises</b><span>Not in your list yet</span></div>`, ...catalogRows);
  }
  const rows = q
    ? [...mine.map((x) => row(`data-exl="open" data-id="${x.id}"`, `<span class="exl-thumb none${x.kind === "cardio" ? " cardio" : ""}">${x.kind === "cardio" ? cardioArt(cardioIcon(x.name, x.icon), 40) : ico("dumbbell")}</span>`, x.name, "Already in your list")), ...catalogRows]
    : suggested;
  const tail =
    message === "searching" ? `<span class="skel skel-result"></span>`.repeat(rows.length ? 2 : 4)
    : message ? `<p class="muted food-msg">${esc(message)}</p>`
    : !q && exlMode === "lift" && !liftIdeas ? `<span class="skel skel-result"></span>`.repeat(4)
    : !q ? (suggested.length ? "" : `<p class="muted food-msg">Search the exercise catalog, or create your own below.</p>`)
    : q.length < 2 ? `<p class="muted food-msg">Keep typing to search the catalog.</p>`
    : !rows.length ? `<p class="muted food-msg">No matches. Create it below.</p>`
    : "";
  const credit = shown.length ? `<p class="muted exl-credit">Exercises from <a href="https://github.com/yuhonas/free-exercise-db" target="_blank" rel="noopener">free-exercise-db</a></p>` : "";
  $("#exl-pick").innerHTML = pickerHtml(q);
  $("#exl-results").innerHTML = rows.join("") + tail + (q || exlMode === "lift" ? credit : "");
  const into = folders.find((f) => f.id === exlFolderId);
  $("#exl-create").innerHTML = q ? `Create “${esc(q)}”`
    : `<span class="plus" aria-hidden="true">+</span> Custom ${exlMode === "cardio" ? "cardio" : "exercise"}${into ? ` in ${esc(into.name)}` : ""}`;
}

function onExerciseQuery() {
  const q = $("#exl-q").value.trim();
  const seq = ++exlSeq;
  clearTimeout(exlTimer);
  const cardio = exlMode === "cardio";
  if (!q) exlCatalog = (cardio ? cardioIdeas : liftIdeas) || [];
  else exlCatalog = exlCatalog.filter((c) => q && c.name.toLowerCase().includes(q.toLowerCase())); // narrow at once while the catalog answers
  if (q.length < 2) return drawExerciseLookup();
  drawExerciseLookup(exlCatalog.length ? "" : "searching");
  exlTimer = setTimeout(async () => {
    try {
      const { results } = await api(`catalog?q=${encodeURIComponent(q)}${cardio ? "&kind=cardio" : ""}`);
      if (seq !== exlSeq) return; // a newer search is on its way
      exlCatalog = results;
      drawExerciseLookup();
    } catch {
      if (seq === exlSeq) drawExerciseLookup("Exercise lookup isn't answering right now.");
    }
  }, 150);
}

async function postExercise(fields) {
  const { exercise } = await api("exercises", { body: { ...fields, folderId: exlFolderId } });
  exercises.push(exercise);
  sessionNewExercise?.(exercise); // added from a guided workout's list: it joins the workout
  return exercise;
}

// Add it and open it.
async function addExercise(fields) {
  try {
    const exercise = await postExercise(fields);
    sessionNewExerciseOpened?.(exercise.id);
    $("#exguide").close();
    $("#exlookup").close();
    location.hash = `#/exercise/${exercise.id}`;
  } catch (e) {
    toast(e.message, { error: true });
  }
}

const catalogFields = (c) => ({ name: c.name, equipment: c.equipment, muscle: c.muscle, catalogId: c.slug });

// The plus on a result: add it and stay, so several can be added in a row. Tap the ✓ to take it back.
async function quickAddExercise(c, btn) {
  const mark = (on) => {
    if (btn.querySelector(".plus")) btn.querySelector(".plus").textContent = on ? "✓" : "+"; // a cardio idea chip
    else btn.textContent = on ? "✓" : "+";
    btn.classList.toggle("done", on);
    btn.closest(".food-result")?.classList.toggle("added", on);
    btn.setAttribute("aria-pressed", on);
    btn.setAttribute("aria-label", `${on ? "Remove" : "Add"} ${c.name}`);
  };
  const added = exlJustAdded.get(c.slug);
  btn.disabled = true;
  try {
    if (added) {
      await api(`exercises/${added}`, { method: "DELETE" }); // made a moment ago in this sheet, so nothing's logged on it
      exercises = exercises.filter((x) => x.id !== added);
      sessionNewExerciseUndone?.(added);
      exlJustAdded.delete(c.slug);
      mark(false);
      toast(`Removed ${c.name}`);
    } else {
      const exercise = await postExercise(catalogFields(c));
      exlJustAdded.set(c.slug, exercise.id);
      exlAddedHere = true;
      mark(true);
      toast(`Added ${c.name}`, { action: "Open", onAction: () => {
        $("#exlookup").close();
        location.hash = `#/exercise/${exercise.id}`;
      } });
    }
  } catch (e) {
    toast(e.message, { error: true });
  } finally {
    btn.disabled = false;
  }
}

/* Creating a custom exercise: its name, body group and intensity, on the same full-screen page. */

const levelBars = (i) => `<span class="exn-bars" aria-hidden="true">${[0, 1, 2].map((k) => `<i${k <= i ? ` class="on"` : ""}></i>`).join("")}</span>`;

// "What it tracks" as the exercise is saved: its kind, then a measure (strength) or tracks (cardio).
function newExerciseType() {
  const form = $("#exl-new");
  const track = form.track.value;
  if (track === "distance") return { kind: "cardio", tracks: "distance" };
  if (track === "time" && form.timeAs.value === "cardio") return { kind: "cardio", tracks: "time" };
  return { kind: "strength", measure: track === "time" ? "hold" : track };
}

// The parts of the custom form that follow what it tracks: the kind of time, and the cardio fields.
function showCardioFields() {
  const form = $("#exl-new");
  const { kind, tracks } = newExerciseType();
  const cardio = kind === "cardio";
  $("#exn-time-set").hidden = form.track.value !== "time";
  $("#exn-cardio").hidden = !cardio;
  $("#exn-unit-set").hidden = tracks !== "distance";
  $("#exn-target-dist-wrap").hidden = tracks !== "distance";
  $("#exn-target-unit").textContent = form.distUnit.value;
  $("#exn-muscle-set").hidden = cardio || !GROUP_MUSCLES[form.bodyGroup.value];
  if (!form.hidden) $("#exl-title").textContent = cardio ? "Custom cardio" : "Custom exercise";
  $("#exn-save").textContent = cardio ? "Add cardio" : "Add exercise";
}

let exnTrackPicked = false; // until they pick one, a strength exercise's choice follows the name

function drawNewTrack(picked) {
  $("#exn-track").innerHTML = TRACK_CHOICES.map(([v, name, about]) =>
    `<label><input type="radio" name="track" value="${v}"${v === picked ? " checked" : ""}><span>${name}</span><small>${about}</small></label>`).join("");
}
const trackForName = (name) => (guessMeasure(name) === "hold" ? "time" : guessMeasure(name));

function showExerciseForm(on) {
  $("#exl-title").textContent = on ? "Custom exercise" : exlMode === "cardio" ? "Log cardio" : "Add exercise";
  for (const id of ["#exl-form", "#exl-results", "#exl-create"]) $(id).hidden = on;
  $("#exl-new").hidden = !on;
}

// Opens the form with what was typed; a close catalog match suggests the body group and intensity.
function createTypedExercise() {
  const name = $("#exl-q").value.trim();
  const like = name && exlCatalog[0];
  const cardio = exlMode === "cardio";
  // From Log cardio it's cardio (full body, moderate) unless a close match says otherwise.
  const group = like?.bodyGroup || (cardio ? "Full body" : "");
  const intensity = like?.intensity || (cardio ? "Moderate" : "");
  $("#exn-name").value = name;
  $("#exn-groups").innerHTML = BODY_GROUPS.map((g) =>
    `<label class="exn-chip"><input type="radio" name="bodyGroup" value="${g}"${group === g ? " checked" : ""}><span>${g}</span></label>`).join("");
  $("#exn-levels").innerHTML = INTENSITIES.map(([v, about], i) =>
    `<label class="exn-level"><input type="radio" name="intensity" value="${v}"${intensity === v ? " checked" : ""}>
      <span class="exn-level-name">${v}</span><span class="exn-level-about">${about}</span>${levelBars(i)}</label>`).join("");
  exnTrackPicked = false;
  const asCardio = cardio || like?.kind === "cardio";
  const timeOnly = /rope|jump|class|zumba|danc|box|hiit|spin/i.test(name);
  drawNewTrack(asCardio ? (timeOnly ? "time" : "distance") : trackForName(name));
  $("#exl-new").timeAs.value = asCardio ? "cardio" : "hold";
  $("#exn-muscles").innerHTML = ""; // a fresh form starts from the close match's muscles, or none
  drawNewMuscles(group, like?.targets || []);
  $("#exn-icons").innerHTML = CARDIO_ICON_CHOICES.map((k) => cardioIconPick(k, k === cardioIcon(name || ""), `name="icon"`)).join("");
  $("#exl-new").distUnit.value = /swim/i.test(name) ? "m" : "mi";
  $("#exn-target-min").value = "";
  $("#exn-target-dist").value = "";
  $("#exn-hint").textContent = like?.bodyGroup ? `Suggested from ${like.name}. Change them if they don't fit.` : "";
  $("#exn-hint").classList.remove("bad");
  showExerciseForm(true);
  showCardioFields();
  if (!name) $("#exn-name").focus(); // with a name already, leave the keyboard down so the choices show
}

document.addEventListener("input", (e) => {
  if (e.target.id !== "exn-name" || exnTrackPicked || newExerciseType().kind === "cardio") return;
  drawNewTrack(trackForName(e.target.value));
  showCardioFields();
});
document.addEventListener("change", (e) => {
  if (["track", "timeAs"].includes(e.target.name) && e.target.closest("#exl-new")) exnTrackPicked = true;
});

// Picking Cardio fills in what most cardio is (full body, moderate), if nothing's picked yet.
document.addEventListener("change", (e) => {
  if (!["track", "timeAs"].includes(e.target.name) || !e.target.closest("#exl-new") || newExerciseType().kind !== "cardio") return;
  const form = $("#exl-new");
  if (!form.bodyGroup.value) form.querySelector('input[name="bodyGroup"][value="Full body"]')?.click();
  if (!form.intensity.value) form.querySelector('input[name="intensity"][value="Moderate"]')?.click();
});

// The new exercise's muscle chips follow the body group picked above them.
function drawNewMuscles(group, start) {
  const picked = start || [...document.querySelectorAll('input[name="exn-muscle"]:checked')].map((el) => el.value);
  $("#exn-muscles").innerHTML = muscleChips(group, picked, "exn-muscle");
  $("#exn-muscle-set").hidden = !GROUP_MUSCLES[group];
}

async function saveNewExercise(e) {
  e.preventDefault();
  const form = $("#exl-new");
  const name = $("#exn-name").value.trim();
  const bodyGroup = form.bodyGroup.value;
  const intensity = form.intensity.value;
  const missing = !name ? "#exn-name" : !bodyGroup ? "#exn-groups" : !intensity ? "#exn-levels" : null;
  if (missing) {
    const hint = $("#exn-hint");
    hint.textContent = !name ? "Give it a name." : !bodyGroup ? "Pick the body group it works." : "Pick how hard it is.";
    hint.classList.add("bad");
    const el = $(missing);
    el.classList.remove("nudge");
    void el.offsetWidth;
    el.classList.add("nudge");
    if (!name) el.focus();
    return;
  }
  $("#exn-save").disabled = true;
  const muscles = [...form.querySelectorAll('input[name="exn-muscle"]:checked')].map((el) => el.value).join(",");
  const type = newExerciseType();
  const cardio = type.kind === "cardio";
  const distance = type.tracks === "distance";
  await addExercise({ name, bodyGroup, intensity, muscles: cardio ? "" : muscles, ...type,
    ...(cardio ? { icon: form.icon.value, distUnit: form.distUnit.value,
      targetSec: Math.round(Number($("#exn-target-min").value) * 60) || 0,
      targetDistance: distance ? Number($("#exn-target-dist").value) || 0 : 0, targetUnit: form.distUnit.value } : {}) });
  $("#exn-save").disabled = false;
}

/* The exercise guide: start and finish photos played as a loop, form cues, and videos to watch. */

let guideTimer = null;
const GUIDE_FRAME_MS = 1400;
const LEVELS = ["Beginner", "Intermediate", "Expert"];
const YT_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="4" fill="currentColor"/><path d="M10 9.2v5.6l4.8-2.8z" fill="#fff"/></svg>`;
const CLOSE_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`;

const guideClose = `<button type="button" class="exg-close" data-exg="close" aria-label="Close">${CLOSE_ICON}</button>`;

let guideAdd = null; // set while previewing a catalog exercise that isn't added yet

// `guide` skips the fetch when the guide is already in hand (Torch's offer fetched it to know there is one).
async function openExerciseGuide(x, { path = `exercises/${x.id}/guide`, onAdd = null, guide: ready } = {}) {
  guideAdd = onAdd;
  const dlg = $("#exguide");
  if (ready !== undefined) {
    dlg.showModal();
    $("#exg-body").scrollTop = 0;
    return drawExerciseGuide(x, ready);
  }
  $("#exg-body").innerHTML = `
    <div class="exg-hero exg-hero-skel">${guideClose}<span class="skel"></span></div>
    <div class="exg-content">
      <div class="exg-tiles">${`<span class="skel exg-tile-skel"></span>`.repeat(3)}</div>
      <span class="skel skel-result"></span><span class="skel skel-result"></span>
    </div>`;
  $("#exg-foot").innerHTML = "";
  dlg.showModal();
  $("#exg-body").scrollTop = 0;
  try {
    const { guide } = await api(path);
    if (dlg.open) drawExerciseGuide(x, guide);
  } catch (e) {
    $("#exg-body .exg-content").innerHTML = `<p class="muted food-msg">${esc(e.message)}</p>`;
  }
}

// Bold the first sentence of a cue, so the list can be skimmed.
function cueHtml(text) {
  const m = text.match(/^(.+?[.!?])(\s+[\s\S]*)?$/);
  return m && m[2] ? `<strong>${esc(m[1])}</strong>${esc(m[2])}` : esc(text);
}

function drawExerciseGuide(x, g) {
  const videos = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${g?.name || x.name} exercise form`)}`;
  $("#exg-foot").innerHTML = guideAdd
    ? `<div class="exg-actions">
        <a class="exg-watch alt" href="${videos}" target="_blank" rel="noopener" aria-label="Watch form videos">${YT_ICON}<span>Videos</span></a>
        <button type="button" class="exg-watch" data-exg="add"><span class="exg-plus">+</span><span>Add exercise</span></button>
      </div>`
    : `<a class="exg-watch" href="${videos}" target="_blank" rel="noopener">${YT_ICON}<span>Watch form videos</span></a>`;
  if (!g) {
    $("#exg-body").innerHTML = `
      <div class="exg-hero exg-hero-empty">${guideClose}
        <div class="exg-hero-text"><div class="exg-kicker">How to do it</div><h2>${esc(x.name)}</h2></div>
      </div>
      <div class="exg-content">
        <div class="exg-empty">
          <span class="exg-empty-icon">${INFO_ICON}</span>
          <p><strong>No guide for this one yet.</strong><br>Exercises picked from the catalog when you add them come with photos and form cues.</p>
        </div>
      </div>`;
    return;
  }
  const level = Math.max(0, LEVELS.indexOf(g.level)) + 1;
  const tile = (label, value, extra = "") => `<div class="exg-tile"><span class="exg-tile-label">${label}</span><span class="exg-tile-value">${esc(value || "—")}</span>${extra}</div>`;
  const meter = `<span class="exg-meter" aria-hidden="true">${[1, 2, 3].map((n) => `<i${n <= level ? ` class="on"` : ""}></i>`).join("")}</span>`;
  const sameName = x.name.trim().toLowerCase() === g.name.toLowerCase();
  $("#exg-body").innerHTML = `
    <div class="exg-hero">
      ${g.images.map((src, i) => `<img src="${esc(src)}" alt="${esc(g.name)}, ${i ? "finish" : "start"} position"${i ? "" : ` class="on"`}>`).join("")}
      ${guideClose}
      ${g.images.length > 1 ? `<div class="exg-progress" aria-hidden="true">${g.images.map((_, i) => `<span class="exg-seg"><i></i><b>${i ? "Finish" : "Start"}</b></span>`).join("")}</div>` : ""}
      <div class="exg-hero-text">
        <div class="exg-kicker">${esc([g.category, g.matched === "name" ? "Closest match" : ""].filter(Boolean).join(" · "))}</div>
        <h2>${esc(x.name)}</h2>
        ${sameName ? "" : `<div class="exg-alias">Guide for ${esc(g.name)}</div>`}
      </div>
      <span class="exg-paused" aria-hidden="true">Paused</span>
    </div>
    <div class="exg-content">
      <div class="exg-tiles">
        ${tile("Target", g.targets?.length ? g.targets.map(shortMuscle).join(", ") : g.muscle)}
        ${tile("Equipment", g.equipment || "None")}
        ${tile("Level", g.level, meter)}
      </div>
      ${g.also.length ? `<section class="exg-section"><h3>Also works</h3><div class="exg-pills">${g.also.map((m) => `<span>${esc(m)}</span>`).join("")}</div></section>` : ""}
      <section class="exg-section">
        <h3>Form cues <span class="exg-count">${g.steps.length} steps</span></h3>
        <ol class="exg-steps">${g.steps.map((t) => `<li><p>${cueHtml(t)}</p></li>`).join("")}</ol>
      </section>
      <p class="muted exg-credit">Photos and cues from <a href="https://github.com/yuhonas/free-exercise-db" target="_blank" rel="noopener">free-exercise-db</a></p>
    </div>`;
  playGuideDemo();
}

// Switch between the start and finish photos like a short clip, with story-style progress. Tap to pause and step.
function playGuideDemo() {
  clearInterval(guideTimer);
  guideTimer = null;
  const hero = $("#exg-body .exg-hero");
  const frames = [...hero.querySelectorAll("img")];
  if (frames.length < 2) return;
  const segs = [...hero.querySelectorAll(".exg-seg")];
  let i = 0;
  const show = (n, running) => {
    i = n;
    frames.forEach((f, k) => f.classList.toggle("on", k === i));
    segs.forEach((s, k) => {
      s.classList.remove("run");
      s.classList.toggle("done", k < i || (!running && k === i));
      s.classList.toggle("cur", k === i);
    });
    if (running) {
      void segs[i].offsetWidth; // restart the fill
      segs[i].classList.add("run");
    }
  };
  const play = () => {
    show(i, true);
    guideTimer = setInterval(() => show((i + 1) % frames.length, true), GUIDE_FRAME_MS);
  };
  hero.style.setProperty("--frame", `${GUIDE_FRAME_MS}ms`);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    hero.classList.add("paused");
    show(0, false);
  } else play();
  const pause = (n) => {
    clearInterval(guideTimer);
    guideTimer = null;
    hero.classList.add("paused");
    show(n, false);
  };
  // Tap the photo to pause or play; tap Start or Finish to hold that position.
  hero.onclick = (e) => {
    if (e.target.closest('[data-exg="close"]')) return;
    const seg = e.target.closest(".exg-seg");
    if (seg) return pause(segs.indexOf(seg));
    if (guideTimer) return pause(i);
    hero.classList.remove("paused");
    play();
  };
}

$("#exguide").addEventListener("click", (e) => {
  if (e.target.closest('[data-exg="close"]')) $("#exguide").close();
  const add = e.target.closest('[data-exg="add"]');
  if (add && guideAdd) {
    add.disabled = true;
    guideAdd().finally(() => (add.disabled = false));
  }
});
$("#exguide").addEventListener("close", () => {
  clearInterval(guideTimer);
  guideTimer = null;
});

$("#exl-close").addEventListener("click", () => $("#exlookup").close());
$("#exlookup").addEventListener("close", () => {
  clearTimeout(exlTimer);
  exlSeq++;
  if (exlAddedHere && location.hash === exlHash) route(); // show what was quick-added
  sessionAddClosed?.(); // opened from a guided workout's list: back to it
});
$("#exl-q").addEventListener("input", onExerciseQuery);
$("#exl-create").addEventListener("click", createTypedExercise);
$("#exl-new").addEventListener("submit", saveNewExercise);
$("#exl-new").addEventListener("change", (e) => {
  if (e.target.name === "bodyGroup") drawNewMuscles(e.target.value);
  if (["track", "timeAs", "bodyGroup", "distUnit"].includes(e.target.name)) showCardioFields();
  const hint = $("#exn-hint");
  if (hint.classList.contains("bad")) {
    hint.textContent = "";
    hint.classList.remove("bad");
  }
});
$("#exn-back").addEventListener("click", () => {
  showExerciseForm(false);
  $("#exl-q").focus();
});
// Enter takes an exact match when there is one, else creates what was typed.
$("#exl-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $("#exl-q").value.trim();
  if (!q) return;
  const own = exercises.find((x) => sameName(x.name, q));
  const match = exlCatalog.find((c) => sameName(c.name, q));
  if (own) {
    sessionPickExisting?.(own);
    $("#exlookup").close();
    location.hash = `#/exercise/${own.id}`;
  } else if (match) addExercise(catalogFields(match));
  else createTypedExercise();
});
$("#exl-results").addEventListener("click", (e) => {
  const b = e.target.closest("[data-exl]");
  if (!b) return;
  if (b.dataset.exl === "all") {
    exlDays = [];
    exlWhy = "";
    drawExerciseLookup();
  } else if (b.dataset.exl === "open") {
    sessionPickExisting?.(exercises.find((x) => x.id === Number(b.dataset.id)));
    $("#exlookup").close();
    location.hash = `#/exercise/${b.dataset.id}`;
  } else {
    const c = exlCatalog[b.dataset.i];
    if (!c) return;
    if (b.dataset.exl === "quick") quickAddExercise(c, b);
    else openExerciseGuide({ name: c.name }, { path: `catalog?id=${encodeURIComponent(c.slug)}`, onAdd: () => addExercise(catalogFields(c)) });
  }
});

$("#food-close").addEventListener("click", () => $("#food").close());
watchDialogHeight($("#food"), $("#food-body"));
$("#food").addEventListener("close", () => {
  stopFoodCamera(); // also covers the Esc key
  clearTimeout(foodSearchTimer);
  foodSearchSeq++;
  foodEditing = null;
  $("#food").classList.remove("food-page");
});
$("#food-body").addEventListener("change", (e) => {
  if (e.target.id === "food-meal") {
    foodMeal = e.target.value;
    if ($("#food-submit")) $("#food-submit").textContent = foodSubmitLabel();
  }
  if (e.target.id === "body-day" && e.target.value) changeBodyDay(e.target.value);
  if (e.target.id === "goal-unit") bodyGoalHint();
  if (e.target.id === "goal-kcal") {
    settleMacroInputs(macroGoalInputs());
    drawMacroSum();
  }
  if (e.target.id === "food-photo" && e.target.files[0]) pickLabelPhoto(e.target.files[0]);
  if (e.target.id === "food-unit") {
    foodUnit = e.target.value;
    foodTouched = true;
    if (!foodQtyTyped) {
      foodQty = foodUnit === "g" || foodUnit === "ml" ? "100" : "1"; // a sensible amount for the new unit
      $("#food-qty").value = foodQty;
    }
    drawFoodPreview();
  }
});
$("#food-body").addEventListener("input", (e) => {
  if (e.target.id === "recipe-log-qty") drawRecipePreview();
  if ("macro" in e.target.dataset) {
    syncMacroInputs(macroGoalInputs(), e.target);
    drawMacroSum();
  }
  if (e.target.id === "goal-weight") bodyGoalHint();
  if (e.target.id === "food-q") onFoodQuery();
  if (e.target.id === "food-qty") {
    foodQty = e.target.value;
    foodTouched = foodQtyTyped = true;
    drawFoodPreview();
  }
});
$("#food-body").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-food]");
  if (!btn) return;
  const act = btn.dataset.food;
  if (act === "pick") {
    const food = foodResults[Number(btn.dataset.i)];
    if (food.source === "manual") drawFoodManual(food);
    else if (food.recipe) drawRecipeLog(food.recipe);
    else pickFood(food);
  }
  else if (act === "quick") quickAddFood(foodResults[Number(btn.dataset.i)], btn);
  else if (act === "close") $("#food").close();
  else if (act === "plan-open") {
    $("#food").close();
    startPlan();
  }
  else if (act === "body-delete") deleteBodyLog().catch((ex) => toast(ex.message, { error: true }));
  else if (act === "manual") drawFoodManual();
  else if (act === "camera") startProductScan();
  else if (act === "scan-name") drawFoodScanName();
  else if (act === "scan-front") openFoodCamera("", "front");
  else if (act === "scan-label") openFoodCamera("", "label");
  else if (act === "shutter") takeLabelPhoto();
  else if (act === "report") {
    btn.disabled = true;
    api(`food/custom/${foodPicked.id}/report`, { method: "POST" })
      .then(() => (btn.textContent = "Reported. Thanks."))
      .catch((ex) => {
        btn.disabled = false;
        btn.textContent = ex.message;
      });
  }
  else if (act === "delete-logged") {
    const item = foodEditing;
    $("#food").close();
    if (recipeEditorOpen()) removeIngredient(item);
    else removeLoggedFood(item.id);
  } else if (act === "custom-edit") drawCustomFoodEdit(foodPicked);
  else if (act === "custom-cancel") {
    const food = foodEditingCustom;
    foodEditingCustom = null;
    drawFoodAmount(food);
  } else if (act === "custom-remove") {
    const food = foodPicked;
    askConfirm({ title: `Remove "${food.name}"?`, message: "Anything you've already logged stays.", confirmLabel: "Remove" })
      .then((yes) => yes && api(`food/custom/${food.id}`, { method: "DELETE" }).then(() => {
        foodPicked = null;
        foodResults = foodRecents = foodRecents.filter((f) => !(f.source === "custom" && f.id === food.id));
        drawFoodSearch();
        loadFoodRecents();
        toast(`Removed ${food.name}`);
      }))
      .catch((ex) => toast(ex.message, { error: true }));
  } else if (act === "back") {
    if (foodEditing) return $("#food").close();
    stopFoodCamera();
    foodPicked = null;
    foodResults = foodRecents;
    drawFoodSearch();
  }
});
$("#food-body").addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.target;
  if (form.id === "food-search") return runFoodSearch();
  if (!form.reportValidity()) return;
  if (form.id === "food-scan-name") {
    foodScanProduct = { name: $("#scan-front-name").value.trim(), brand: $("#scan-front-brand").value.trim() };
    return foodScanProduct.name ? openFoodCamera("", "label") : (form.querySelector(".error").textContent = "Enter the item's name.");
  }
  if (form.id === "food-body-log") return saveBodyLog(form);
  if (form.id === "food-body-goals") return saveGoals(form, { weight: $("#goal-weight").value, weightUnit: $("#goal-unit").value, bodyFat: $("#goal-fat").value });
  if (form.id === "food-macro-goals") return saveGoals(form, { kcal: $("#goal-kcal").value, protein: $("#goal-protein").value, carbs: $("#goal-carbs").value, fat: $("#goal-macro-fat").value });
  if (form.id === "food-recipe-log") return saveFood(form, recipeLogItem(recipeLogging, Number($("#recipe-log-qty").value)));
  if (form.id === "food-scan-review") {
    return submitCustomFood(form, () => api("food/custom", { body: { ...customFoodBody(), scanId: form.dataset.scan } }));
  }
  if (form.id === "food-custom-edit") {
    return submitCustomFood(form, () => api(`food/custom/${foodEditingCustom.id}`, { method: "PUT", body: customFoodBody() }));
  }
  if (form.id === "food-amount") {
    const f = foodPicked;
    const qty = Number(foodQty);
    const grams = foodGrams(f, qty, foodUnit);
    return saveFood(form, { name: f.name, brand: f.brand, source: f.source, code: f.source === "off" ? f.code : f.id, qty, unit: foodUnit, grams, ...foodTotals(f, grams) });
  }
  if (form.id === "food-manual") {
    const qty = $("#food-manual-qty").value;
    const unit = $("#food-manual-unit").value;
    return saveFood(form, {
      name: $("#food-name").value,
      brand: form.dataset.brand,
      kcal: $("#food-kcal").value,
      protein: $("#food-protein").value,
      carbs: $("#food-carbs").value,
      fat: $("#food-fat").value,
      qty,
      unit,
      grams: qty === "" ? null : unit === "g" ? qty : unit === "ml" ? qty : unit === "oz" ? Number(qty) * OZ_GRAMS : null,
    });
  }
});

/* ---------- tap to retype ---------- */

// Tapping into a filled box empties it, so a new value goes in without deleting the old one first.
// Number boxes also empty when tapped again while already focused (or focused by the app). Leaving
// the box, or pressing Enter, without typing puts the old value back. Weight, time and rep boxes
// (data-ghost) show the old value as a ghost meanwhile. Only taps count, so boxes the app focuses
// itself keep what they show until then.
const CLEAR_ON_TAP = 'input:not([type]), input[type="text"], input[type="number"], input[type="tel"], input[type="url"]';
const NUMBER_BOX = 'input[type="number"], input[inputmode="numeric"], input[inputmode="decimal"]';
let tapTarget = null;
let tapValue = ""; // what the tapped box held as the finger went down
let tapCleared = null; // { el, value } while a tapped box sits emptied and untouched

function clearTapped(el) {
  if (!el.matches?.(CLEAR_ON_TAP) || el.readOnly || el.disabled || !el.value) return;
  tapCleared = { el, value: el.value };
  if ("ghost" in el.dataset) {
    el.dataset.placeholder ??= el.placeholder;
    el.placeholder = el.value;
  }
  el.value = "";
}
const unghost = (el) => {
  if (el.dataset?.placeholder === undefined) return;
  el.placeholder = el.dataset.placeholder;
  delete el.dataset.placeholder;
};
const restoreTapped = (el) => {
  if (tapCleared?.el === el) {
    if (!el.value) el.value = tapCleared.value;
    tapCleared = null;
  }
  unghost(el);
};

document.addEventListener("pointerdown", (e) => ((tapTarget = e.target), (tapValue = e.target.value)), true);
document.addEventListener("focusin", (e) => e.target === tapTarget && clearTapped(e.target), true);
document.addEventListener("click", (e) => {
  const el = e.target;
  // A value that changed during the tap came from the box's own step arrows: leave it.
  if (el.matches?.(NUMBER_BOX) && !(el === tapTarget && el.value !== tapValue)) clearTapped(el);
}, true);
// Capture runs first, so anything that saves on blur or submit sees the restored value.
document.addEventListener("input", (e) => {
  if (tapCleared?.el === e.target) tapCleared = null;
  unghost(e.target);
}, true);
document.addEventListener("focusout", (e) => restoreTapped(e.target), true);
document.addEventListener("keydown", (e) => e.key === "Enter" && restoreTapped(e.target), true);

/* ---------- boot ---------- */

// A password-reset email links to /#reset=<token>. Take the token and drop it from the address bar and history.
const resetLink = location.hash.match(/^#reset=([0-9a-f]{64})$/);
// The admin panel opens the app at /#view-as=<one-time code> to start a read-only view as a user.
const viewAsLink = location.hash.match(/^#view-as=([0-9a-f]{64})$/);
// A beta invite email links to /#beta-code=<code>: open sign-up with the code filled in.
const betaCodeLink = location.hash.match(/^#beta-code=([A-Za-z0-9-]{8,12})$/);
if (viewAsLink) {
  history.replaceState(history.state, "", location.pathname + location.search);
  api("view-as/begin", { body: { token: viewAsLink[1] } })
    .then(() => api("me"))
    .then(({ user: u }) => start(u))
    .catch((ex) => {
      signedOut();
      toast(ex.message, { error: true });
    });
} else if (betaCodeLink) {
  history.replaceState(history.state, "", location.pathname + location.search);
  // Already signed in on this device: just open the app.
  api("me")
    .then(({ user: u }) => start(u))
    .catch(() => {
      signedOut();
      selectTab("signup");
      forms.signup.elements.code.value = betaCodeLink[1].toUpperCase();
      forms.signup.elements.firstName.focus();
    });
} else if (resetLink) {
  resetToken = resetLink[1];
  history.replaceState(history.state, "", location.pathname + location.search);
  signedOut();
  selectTab("reset");
} else {
  api("me")
    .then(({ user: u }) => start(u))
    .catch(signedOut);
}
