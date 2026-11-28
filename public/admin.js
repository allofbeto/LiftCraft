// TorchRep admin panel. Everything here goes through /api/admin, which checks the admin role
// on every request and writes each action to the audit log.

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const main = $("#main");

async function api(path, { method, body } = {}) {
  const res = await fetch(`/api/${path}`, {
    method: method || (body ? "POST" : "GET"),
    headers: { "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Request failed."), { status: res.status });
  return data;
}

/* ---------- formatting ---------- */

const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Never");
function ago(iso) {
  if (!iso) return "Never";
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString();
}
const badge = (text, kind) => `<span class="adm-badge ${kind}">${esc(text)}</span>`;
const statusBadges = (u) =>
  (u.status === "suspended" ? badge("Suspended", "bad") : "") + (u.role === "admin" ? badge("Admin", "info") : "");

const EVENT_LABELS = {
  "admin.view_user": "Viewed account",
  "admin.password_reset": "Sent password reset",
  "admin.sign_out": "Signed out everywhere",
  "admin.email_change": "Changed email",
  "admin.suspend": "Suspended account",
  "admin.unsuspend": "Unsuspended account",
  "admin.export": "Downloaded data",
  "admin.delete": "Deleted account",
  "admin.view_as.start": "Started viewing as user",
  "admin.view_as.end": "Stopped viewing as user",
  "account.export": "User downloaded their data",
  "account.delete": "User deleted their account",
  "password.reset": "User reset password",
  "role.set": "Role changed (command line)",
};
const eventLabel = (a) => EVENT_LABELS[a] || a;
const detailText = (d) => {
  const parts = [];
  if (d.reason) parts.push(`Reason: ${d.reason}`);
  if (d.role) parts.push(`Role: ${d.role}`);
  if (d.sessions != null) parts.push(`${d.sessions} sessions`);
  if (d.result && d.result !== "sent") parts.push(`Result: ${d.result}`);
  if (d.minutes) parts.push(`${d.minutes} min`);
  return parts.join(" · ");
};
const who = (e) => e.actorName || (e.actorRole === "cli" ? "Command line" : e.actorRole === "admin" ? "Deleted admin" : e.actorRole ? "User" : "System");

/* ---------- notice and dialog ---------- */

let noticeTimer;
function notice(text, error = false) {
  const el = $("#adm-notice");
  el.textContent = text;
  el.className = error ? "error" : "";
  el.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (el.hidden = true), 5000);
}

// Resolves with the typed value (or true when there's no input), or null if cancelled.
// `submit` runs on confirm; if it throws, the error shows in the dialog and it stays open.
function ask({ title, message = "", label = "", type = "text", placeholder = "", confirmLabel = "OK", danger = false, submit }) {
  const dlg = $("#ask");
  const form = $("#ask-form");
  const input = $("#ask-input");
  const err = $("#ask-error");
  $("#ask-title").textContent = title;
  $("#ask-msg").textContent = message;
  $("#ask-msg").hidden = !message;
  $("#ask-field").hidden = !label;
  $("#ask-label").textContent = label;
  input.type = type;
  input.placeholder = placeholder;
  input.value = "";
  err.textContent = "";
  const ok = $("#ask-ok");
  ok.textContent = confirmLabel;
  ok.classList.toggle("danger-btn", danger);
  return new Promise((resolve) => {
    let result = null;
    $("#ask-cancel").onclick = () => dlg.close();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const value = label ? input.value.trim() : true;
      if (label && !value) return (err.textContent = "This can't be empty.");
      ok.disabled = true;
      try {
        result = submit ? await submit(value) : value;
        dlg.close();
      } catch (ex) {
        err.textContent = ex.message;
      } finally {
        ok.disabled = false;
      }
    };
    dlg.onclose = () => resolve(result);
    dlg.showModal();
    (label ? input : $("#ask-cancel")).focus();
  });
}

/* ---------- accounts ---------- */

let query = "";
let searchTimer;

async function renderSearch() {
  main.innerHTML = `
    <form class="adm-search" role="search" id="search-form">
      <input id="q" type="search" placeholder="Search by name, email or account ID" aria-label="Search accounts" value="${esc(query)}" autocomplete="off">
    </form>
    <p class="muted adm-count" id="count"></p>
    <div class="adm-list" id="results"><p class="muted">Loading…</p></div>`;
  const q = $("#q");
  q.oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = q.value.trim();
      loadResults();
    }, 250);
  };
  $("#search-form").onsubmit = (e) => {
    e.preventDefault();
    query = q.value.trim();
    loadResults();
  };
  q.focus();
  loadResults();
}

async function loadResults() {
  const box = $("#results");
  if (!box) return;
  try {
    const { users, total } = await api(`admin/users?q=${encodeURIComponent(query)}`);
    $("#count").textContent = query
      ? `${users.length} ${users.length === 1 ? "match" : "matches"}${users.length === 50 ? " (showing the first 50)" : ""}`
      : `${total} ${total === 1 ? "account" : "accounts"}${total > 50 ? ", newest 50 shown" : ""}`;
    box.innerHTML = users.length
      ? users.map((u) => `
        <a class="adm-row" href="#/user/${esc(u.id)}">
          <span class="adm-row-main">
            <strong>${esc(u.firstName)} ${esc(u.lastName)}</strong> ${statusBadges(u)}
            <span class="muted">${esc(u.email)}</span>
          </span>
          <span class="adm-row-side muted">Active ${esc(ago(u.lastActiveAt))}</span>
        </a>`).join("")
      : `<p class="muted">No accounts match.</p>`;
  } catch (ex) {
    box.innerHTML = `<p class="error">${esc(ex.message)}</p>`;
  }
}

async function renderUser(id) {
  main.innerHTML = `<p class="muted">Loading…</p>`;
  let d;
  try {
    d = await api(`admin/users/${encodeURIComponent(id)}`);
  } catch (ex) {
    main.innerHTML = `<a class="adm-crumb" href="#/">← Accounts</a><p class="error">${esc(ex.message)}</p>`;
    return;
  }
  const u = d.user;
  const name = `${u.firstName} ${u.lastName}`;
  const locked = u.role === "admin"; // the server refuses these too
  const fact = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  const count = (label, n) => `<div><strong>${n}</strong><span>${label}</span></div>`;

  main.innerHTML = `
    <a class="adm-crumb" href="#/">← Accounts</a>
    <section class="adm-card adm-head">
      <div>
        <h1>${esc(name)} ${statusBadges(u)}</h1>
        <p class="muted">${esc(u.email)}</p>
        ${u.status === "suspended" ? `<p class="adm-warn">Suspended: ${esc(u.statusReason)}</p>` : ""}
      </div>
    </section>

    <section class="adm-card">
      <h2>Actions</h2>
      <div class="adm-actions">
        <button data-act="reset">Send password reset</button>
        <button data-act="signout">Sign out everywhere</button>
        <button data-act="email">Change email</button>
        <a class="adm-btn" href="/api/admin/users/${esc(u.id)}/export" download data-act="export">Download data</a>
        <button data-act="viewas" ${locked ? "disabled" : ""}>View as user</button>
        ${u.status === "suspended"
          ? `<button data-act="unsuspend">Unsuspend</button>`
          : `<button data-act="suspend" class="warn" ${locked ? "disabled" : ""}>Suspend</button>`}
        <button data-act="delete" class="danger" ${locked ? "disabled" : ""}>Delete account</button>
      </div>
      ${locked ? `<p class="muted adm-note">This is an admin account, so it can't be suspended, deleted or viewed as from here.</p>` : ""}
    </section>

    <section class="adm-card">
      <h2>Account</h2>
      <dl class="adm-facts">
        ${fact("Account ID", `<code>${esc(u.id)}</code>`)}
        ${fact("Joined", esc(when(u.createdAt)))}
        ${fact("Last active", esc(when(u.lastActiveAt)))}
        ${fact("Password changed", esc(when(u.passwordChangedAt)))}
        ${fact("Signed-in devices", u.activeSessions)}
      </dl>
      <div class="adm-counts">
        ${count("Exercises", d.counts.exercises)}${count("Sets logged", d.counts.sets)}${count("Foods logged", d.counts.foodsLogged)}
        ${count("Recipes", d.counts.recipes)}${count("Body logs", d.counts.bodyLogs)}${count("Folders", d.counts.folders)}
      </div>
    </section>

    <section class="adm-card">
      <h2>Signed-in devices</h2>
      ${d.sessions.length ? `<ul class="adm-sessions">${d.sessions.map((s) => `
        <li><span>${esc(deviceName(s.device))}${s.viewAs ? ` ${badge("Admin view", "info")}` : ""}</span>
        <span class="muted">Signed in ${esc(when(s.signedInAt))} · last seen ${esc(ago(s.lastSeenAt))}</span></li>`).join("")}</ul>`
        : `<p class="muted">Not signed in anywhere.</p>`}
    </section>

    <section class="adm-card">
      <h2>Activity</h2>
      ${eventsTable(d.events, false)}
    </section>`;

  main.querySelector(".adm-actions").onclick = (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn || btn.disabled) return;
    if (btn.dataset.act === "export") return notice("Downloading their data. This is recorded in the audit log.");
    userActions[btn.dataset.act]?.(u, name);
  };
}

const post = (u, action, body = {}) => api(`admin/users/${encodeURIComponent(u.id)}/${action}`, { body });
const reload = (u) => renderUser(u.id);

const userActions = {
  async reset(u, name) {
    const r = await ask({
      title: `Send ${name} a password reset?`,
      message: `They'll get an email at ${u.email} with a link that works once, for 30 minutes.`,
      confirmLabel: "Send link",
      submit: () => post(u, "password-reset"),
    });
    if (r) notice(r.message), reload(u);
  },
  async signout(u, name) {
    const r = await ask({
      title: `Sign ${name} out everywhere?`,
      message: "Every device they're signed in on will need to log in again.",
      confirmLabel: "Sign out",
      submit: () => post(u, "sign-out"),
    });
    if (r) notice(r.message), reload(u);
  },
  async email(u, name) {
    const r = await ask({
      title: `Change ${name}'s email`,
      message: `Only do this when the account owner asks and you've confirmed it's them. ${u.email} will get a notice of the change.`,
      label: "New email",
      type: "email",
      confirmLabel: "Change email",
      submit: (email) => post(u, "email", { email }),
    });
    if (r) notice(r.message), reload(u);
  },
  async suspend(u, name) {
    const r = await ask({
      title: `Suspend ${name}?`,
      message: "They'll be signed out everywhere and can't log in until you unsuspend them. Their data is kept.",
      label: "Reason (saved in the audit log)",
      confirmLabel: "Suspend",
      danger: true,
      submit: (reason) => post(u, "suspend", { reason }),
    });
    if (r) notice(r.message), reload(u);
  },
  async unsuspend(u, name) {
    const r = await ask({ title: `Unsuspend ${name}?`, message: "They'll be able to log in again.", confirmLabel: "Unsuspend", submit: () => post(u, "unsuspend") });
    if (r) notice(r.message), reload(u);
  },
  async viewas(u, name) {
    const r = await ask({
      title: `View the app as ${name}?`,
      message: "You'll see exactly what they see, read-only, for 30 minutes. You can't change anything. This is recorded in the audit log. Use Exit in the orange banner to come back.",
      confirmLabel: "View as user",
      submit: () => post(u, "view-as"),
    });
    if (r) location.href = r.url; // the app, carrying a one-time code that starts the session
  },
  async delete(u, name) {
    const r = await ask({
      title: `Delete ${name}'s account?`,
      message: "This permanently deletes the account and all of its data, and emails them that it's done. It can't be undone. Download their data first if they asked for a copy.",
      label: `Type ${u.email} to confirm`,
      type: "email",
      confirmLabel: "Delete forever",
      danger: true,
      submit: (confirm) => post(u, "delete", { confirm }),
    });
    if (r) {
      notice(r.message);
      location.hash = "#/";
    }
  },
};

function deviceName(ua) {
  if (!ua) return "Unknown device";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const browser = /Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "";
  return [browser, os].filter(Boolean).join(" on ") || ua.slice(0, 60);
}

/* ---------- audit log ---------- */

function eventsTable(events, withTarget) {
  if (!events.length) return `<p class="muted">Nothing recorded yet.</p>`;
  return `<ul class="adm-events">${events.map((e) => `
    <li>
      <span class="adm-ev-what"><strong>${esc(eventLabel(e.action))}</strong>
        ${withTarget && e.targetId ? `<a href="#/user/${esc(e.targetId)}">account ${esc(e.targetId.slice(0, 8))}</a>` : ""}
        ${detailText(e.details) ? `<span class="muted">${esc(detailText(e.details))}</span>` : ""}</span>
      <span class="adm-ev-meta muted">${esc(who(e))} · ${esc(when(e.at))}</span>
    </li>`).join("")}</ul>`;
}

async function renderAudit() {
  main.innerHTML = `<h1 class="adm-h1">Audit log</h1><p class="muted">Every admin action and security event, newest first. Kept for one year.</p><div id="events"><p class="muted">Loading…</p></div>`;
  try {
    const { events } = await api("admin/audit?limit=200");
    $("#events").innerHTML = `<section class="adm-card">${eventsTable(events, true)}</section>`;
  } catch (ex) {
    $("#events").innerHTML = `<p class="error">${esc(ex.message)}</p>`;
  }
}

/* ---------- routing ---------- */

function route() {
  const [, view, id] = location.hash.split("/");
  for (const a of document.querySelectorAll(".adm-tabs a")) {
    a.classList.toggle("active", a.dataset.tab === (view === "audit" ? "audit" : "users"));
  }
  if (view === "user" && id) return renderUser(id);
  if (view === "audit") return renderAudit();
  return renderSearch();
}

/* ---------- sign in ---------- */
// The admin site has its own sign-in. Only admin accounts get past it, and sessions last 12 hours.

function renderLogin() {
  main.innerHTML = `
    <section class="adm-card adm-login">
      <h1>Admin sign-in</h1>
      <p class="muted">Use your TorchRep account. Only admin accounts can sign in here.</p>
      <form id="login-form" novalidate>
        <label>Email <input name="email" type="email" autocomplete="username" required></label>
        <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
        <p class="error" role="alert"></p>
        <button class="primary" type="submit">Sign in</button>
      </form>
    </section>`;
  const form = $("#login-form");
  form.elements.email.focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector("button");
    const err = form.querySelector(".error");
    err.textContent = "";
    btn.disabled = true;
    try {
      await api("login", { body: Object.fromEntries(new FormData(form)) });
      boot();
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  };
}

$("#adm-logout").onclick = async () => {
  await api("logout", { body: {} }).catch(() => {});
  location.hash = "";
  boot();
};

async function boot() {
  let me = null;
  try {
    ({ user: me } = await api("me"));
  } catch {}
  const signedIn = me?.role === "admin";
  $(".adm-tabs").hidden = !signedIn;
  $("#adm-me").hidden = !signedIn;
  if (!signedIn) return renderLogin();
  if (me.appUrl) $("#adm-app").href = me.appUrl;
  window.removeEventListener("hashchange", route);
  window.addEventListener("hashchange", route);
  route();
}
boot();
