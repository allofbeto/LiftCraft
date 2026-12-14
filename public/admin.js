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
  (u.status === "suspended" ? badge("Suspended", "bad") : "") + (u.lockedUntil ? badge("Locked", "bad") : "") + (u.role === "admin" ? badge("Admin", "info") : "") + (u.betaSince ? badge("Beta", "beta") : "");

const EVENT_LABELS = {
  "admin.view_user": "Viewed account",
  "admin.password_reset": "Sent password reset",
  "admin.sign_out": "Signed out everywhere",
  "admin.email_change": "Changed email",
  "admin.suspend": "Suspended account",
  "admin.unsuspend": "Unsuspended account",
  "admin.unlock": "Unlocked account",
  "login.locked": "Locked after failed sign-ins",
  "admin.export": "Downloaded data",
  "admin.delete": "Deleted account",
  "admin.view_as.start": "Started viewing as user",
  "admin.view_as.end": "Stopped viewing as user",
  "admin.beta_on": "Made beta tester",
  "admin.beta_off": "Removed beta tester",
  "admin.beta.approve": "Approved beta application",
  "admin.beta.decline": "Declined beta application",
  "admin.beta.resend": "Resent beta code",
  "admin.feedback_done": "Marked feedback done",
  "admin.feedback_reopen": "Reopened feedback",
  "admin.feedback_replied": "Emailed what was done about feedback",
  "admin.feedback_tags": "Tagged feedback",
  "admin.feedback_delete": "Deleted feedback",
  "admin.news_publish": "Published platform news",
  "admin.news_stop": "Stopped broadcasting news",
  "admin.news_resume": "Resumed broadcasting news",
  "admin.news_delete": "Deleted platform news",
  "admin.cost_add": "Added a running cost",
  "admin.cost_remove": "Removed a running cost",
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
  if (d.application) parts.push(`Application #${d.application}`);
  if (d.existingAccount) parts.push("Already had an account");
  return parts.join(" · ");
};
const who = (e) => e.actorName || (e.actorRole === "cli" ? "Command line" : e.actorRole === "admin" ? "Deleted admin" : e.actorRole ? "User" : "System");

/* ---------- tables ---------- */
// `rows` are ready-made <tr>s. Wide tables scroll sideways inside their box. A row with data-href
// opens that page when clicked anywhere that isn't already a link or a button.
const dataTable = (heads, rows) => `<div class="adm-tablewrap"><table class="adm-grid">
  <thead><tr>${heads.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead>
  <tbody>${rows.join("")}</tbody></table></div>`;
document.addEventListener("click", (e) => {
  const row = e.target.closest("tr[data-href]");
  if (row && !e.target.closest("a, button") && !String(getSelection())) location.hash = row.dataset.href;
});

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

/* ---------- filters ---------- */
// A row of dropdowns that stay in the page's state while you move around the admin panel.

const usd = (n) => (!n ? "$0.00" : n < 1 ? `$${n.toFixed(4)}` : `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const num = (n) => Number(n || 0).toLocaleString();
const mins = (sec) => (sec >= 60 ? `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, "0")}s` : `${sec}s`);

function selectField(label, name, options, value) {
  return `<label class="adm-filter"><span>${label}</span><select data-f="${name}">${options.map(([v, l]) =>
    `<option value="${v}"${String(v) === String(value) ? " selected" : ""}>${l}</option>`).join("")}</select></label>`;
}

// Renders `fields` ([label, name, options]) into `host`, and calls onChange(name, value) on any change.
function filterBar(host, fields, state, onChange) {
  host.innerHTML = fields.map(([label, name, options]) => selectField(label, name, options, state[name])).join("")
    + `<button type="button" class="adm-clear" data-clear hidden>Clear filters</button>`;
  const clear = host.querySelector("[data-clear]");
  const sync = () => (clear.hidden = !fields.some(([, name, options]) => String(state[name]) !== String(options[0][0])));
  sync();
  host.onchange = (e) => {
    const sel = e.target.closest("select[data-f]");
    if (!sel) return;
    state[sel.dataset.f] = sel.value;
    sync();
    onChange(sel.dataset.f);
  };
  clear.onclick = () => {
    for (const [, name, options] of fields) state[name] = options[0][0];
    filterBar(host, fields, state, onChange);
    onChange("clear");
  };
}

/* ---------- accounts ---------- */

const acct = { q: "", status: "", role: "", beta: "", active: "", idle: "", joined: "", ai: "", sort: "newest", page: 0 };
let searchTimer;
const ANY = ["", "Any"];
const ACCOUNT_FILTERS = [
  ["Status", "status", [ANY, ["active", "Active"], ["suspended", "Suspended"]]],
  ["Role", "role", [ANY, ["user", "Users"], ["admin", "Admins"]]],
  ["Beta tester", "beta", [ANY, ["yes", "Beta testers"], ["no", "Not beta"]]],
  ["Last active", "active", [ANY, ["1", "Today"], ["7", "Past 7 days"], ["30", "Past 30 days"]]],
  ["Gone quiet", "idle", [ANY, ["30", "No activity in 30 days"], ["90", "No activity in 90 days"]]],
  ["Joined", "joined", [ANY, ["7", "Past 7 days"], ["30", "Past 30 days"], ["90", "Past 90 days"]]],
  ["Used AI", "ai", [ANY, ["yes", "Has used AI"], ["no", "Never used AI"]]],
  ["Sort by", "sort", [["newest", "Newest"], ["oldest", "Oldest"], ["active", "Last active"], ["name", "Name"], ["cost", "AI cost, high to low"], ["sets", "Sets logged"], ["brain", "Brain games played"]]],
];

async function renderSearch() {
  main.innerHTML = `
    <h1 class="adm-h1">Accounts</h1>
    <form class="adm-search" role="search" id="search-form">
      <input id="q" type="search" placeholder="Search by name, email or account ID" aria-label="Search accounts" value="${esc(acct.q)}" autocomplete="off">
    </form>
    <div class="adm-filterbar" id="acct-filters"></div>
    <p class="muted adm-count" id="count"></p>
    <div class="adm-list" id="results"><p class="muted">Loading…</p></div>
    <div class="adm-more" id="pager"></div>`;
  const q = $("#q");
  q.oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => ((acct.q = q.value.trim()), (acct.page = 0), loadResults()), 250);
  };
  $("#search-form").onsubmit = (e) => (e.preventDefault(), (acct.q = q.value.trim()), (acct.page = 0), loadResults());
  filterBar($("#acct-filters"), ACCOUNT_FILTERS, acct, () => ((acct.page = 0), loadResults()));
  loadResults();
}

async function loadResults() {
  const box = $("#results");
  if (!box) return;
  try {
    const params = new URLSearchParams(Object.entries(acct).filter(([, v]) => v !== "" && v !== 0));
    const { users, total, matches, page, pageSize, aiCostUsd } = await api(`admin/users?${params}`);
    const filtered = Object.entries(acct).some(([k, v]) => v !== "" && !["sort", "page"].includes(k) && v !== 0);
    $("#count").textContent = filtered
      ? `${matches} of ${total} ${total === 1 ? "account" : "accounts"} match · ${usd(aiCostUsd)} AI cost`
      : `${total} ${total === 1 ? "account" : "accounts"} · ${usd(aiCostUsd)} AI cost`;
    box.innerHTML = users.length
      ? dataTable(["Name", "Email", "Status", "Sets", "Brain games", "AI calls", "AI cost", "Last active", "Joined"], users.map((u) => `
        <tr data-href="#/user/${esc(u.id)}">
          <td class="nowrap"><a href="#/user/${esc(u.id)}">${esc(u.firstName)} ${esc(u.lastName)}</a></td>
          <td>${esc(u.email)}</td>
          <td>${statusBadges(u) || `<span class="muted">Active</span>`}</td>
          <td class="num">${num(u.sets)}</td>
          <td class="num">${num(u.brain)}</td>
          <td class="num">${num(u.aiCalls)}</td>
          <td class="num">${usd(u.aiCostUsd)}</td>
          <td class="nowrap muted">${esc(ago(u.lastActiveAt))}</td>
          <td class="nowrap muted">${esc(ago(u.createdAt))}</td>
        </tr>`))
      : `<p class="muted">No accounts match.</p>`;
    const pages = Math.ceil(matches / pageSize);
    $("#pager").innerHTML = pages > 1
      ? `<button type="button" data-p="${page - 1}" ${page ? "" : "disabled"}>← Previous</button><span class="muted">Page ${page + 1} of ${pages}</span><button type="button" data-p="${page + 1}" ${page + 1 < pages ? "" : "disabled"}>Next →</button>`
      : "";
    $("#pager").onclick = (e) => {
      const b = e.target.closest("[data-p]");
      if (b && !b.disabled) (acct.page = Number(b.dataset.p)), loadResults(), window.scrollTo(0, 0);
    };
  } catch (ex) {
    box.innerHTML = `<p class="error">${esc(ex.message)}</p>`;
  }
}

function aiSection(ai) {
  if (!ai.calls) return `<p class="muted">No AI calls recorded for this account. Usage is recorded from the day tracking was added.</p>`;
  return `
    <div class="adm-counts">
      <div><strong>${usd(ai.costUsd)}</strong><span>Total cost</span></div>
      <div><strong>${num(ai.calls)}</strong><span>AI calls</span></div>
      <div><strong>${num(ai.inputTokens)}</strong><span>Tokens in</span></div>
      <div><strong>${num(ai.outputTokens)}</strong><span>Tokens out</span></div>
    </div>
    <table class="adm-table"><thead><tr><th>Feature</th><th>Calls</th><th>Cost</th><th>Last used</th></tr></thead><tbody>
      ${ai.byFeature.map((f) => `<tr><td>${esc(f.label)}</td><td>${num(f.calls)}</td><td>${usd(f.costUsd)}</td><td class="muted">${esc(ago(f.lastAt))}</td></tr>`).join("")}
    </tbody></table>
    <details class="adm-details"><summary>Last ${ai.recent.length} calls</summary>
      <table class="adm-table"><thead><tr><th>When</th><th>Feature</th><th>Tokens in/out</th><th>Cost</th></tr></thead><tbody>
        ${ai.recent.map((r) => `<tr><td class="muted">${esc(when(r.at))}</td><td>${esc(r.feature)}</td><td>${num(r.inputTokens)} / ${num(r.outputTokens)}</td><td>${usd(r.costUsd)}</td></tr>`).join("")}
      </tbody></table></details>`;
}

function brainSection(b) {
  if (!b.plays) return `<p class="muted">No brain games solved yet.</p>`;
  return `<p class="muted adm-note">${num(b.plays)} solved. Only finished puzzles are recorded.</p>
    <table class="adm-table"><thead><tr><th>Game</th><th>Solved</th><th>Avg time</th><th>Best</th><th>Last played</th></tr></thead><tbody>
      ${b.games.map((g) => `<tr><td>${esc(g.label)}</td><td>${num(g.plays)}</td><td>${mins(g.avgSeconds)}</td><td>${mins(g.bestSeconds)}</td><td class="muted">${esc(ago(g.lastAt))}</td></tr>`).join("")}
    </tbody></table>`;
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
        ${u.lockedUntil ? `<button data-act="unlock" ${locked ? "disabled" : ""}>Unlock account</button>` : ""}
        <button data-act="email">Change email</button>
        <a class="adm-btn" href="/api/admin/users/${esc(u.id)}/export" download data-act="export">Download data</a>
        <button data-act="viewas" ${locked ? "disabled" : ""}>View as user</button>
        ${u.betaSince ? `<button data-act="betaoff">Remove beta tester</button>` : `<button data-act="betaon">Make beta tester</button>`}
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
        ${fact("Beta tester", u.betaSince ? `Since ${esc(when(u.betaSince))}` : "No")}
        ${fact("Signed-in devices", u.activeSessions)}
      </dl>
      <div class="adm-counts">
        ${count("Exercises", d.counts.exercises)}${count("Sets logged", d.counts.sets)}${count("Foods logged", d.counts.foodsLogged)}
        ${count("Recipes", d.counts.recipes)}${count("Body logs", d.counts.bodyLogs)}${count("Folders", d.counts.folders)}${count("Feedback sent", d.counts.feedback)}
      </div>
    </section>

    <section class="adm-card">
      <h2>AI cost</h2>
      ${aiSection(d.ai)}
    </section>

    <section class="adm-card">
      <h2>Brain games</h2>
      ${brainSection(d.brain)}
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
  async unlock(u, name) {
    const r = await ask({
      title: `Unlock ${name}?`,
      message: "They'll be able to sign in again right away. Only do this once you're sure it's them.",
      confirmLabel: "Unlock",
      submit: () => post(u, "unlock", {}),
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
  async betaon(u, name) {
    const r = await ask({
      title: `Make ${name} a beta tester?`,
      message: "Their account joins the beta right away. They don't need a code, and no email is sent.",
      confirmLabel: "Make beta tester",
      submit: () => post(u, "beta", { on: true }),
    });
    if (r) notice(r.message), reload(u);
  },
  async betaoff(u, name) {
    const r = await ask({
      title: `Remove ${name} from the beta?`,
      message: "Their account and data stay as they are. Only the beta tester flag is removed.",
      confirmLabel: "Remove",
      submit: () => post(u, "beta", { on: false }),
    });
    if (r) notice(r.message), reload(u);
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

/* ---------- waitlist ---------- */
// Everyone who joined from the torchrep.com hero form, plus every beta tester applicant.

let waitTimer;
const BETA_BADGE = {
  pending: () => badge("Beta: pending", "warnb"),
  approved: () => badge("Beta: code sent", "info"),
  joined: () => badge("Beta tester", "beta"),
  declined: () => badge("Beta: declined", "bad"),
};

const wait = { q: "", beta: "", account: "", joined: "", sort: "newest" };
const WAIT_FILTERS = [
  ["Beta application", "beta", [ANY, ["none", "Never applied"], ["pending", "Pending"], ["approved", "Code sent"], ["joined", "Joined"], ["declined", "Declined"]]],
  ["Account", "account", [ANY, ["yes", "Has an account"], ["no", "No account yet"]]],
  ["Joined list", "joined", [ANY, ["7", "Past 7 days"], ["30", "Past 30 days"], ["90", "Past 90 days"]]],
  ["Sort by", "sort", [["newest", "Newest"], ["oldest", "Oldest"], ["name", "Name"]]],
];

async function renderWaitlist() {
  main.innerHTML = `
    <h1 class="adm-h1">Waitlist</h1>
    <p class="muted">Everyone who joined the waitlist on torchrep.com. Beta tester applicants are added automatically.</p>
    <form class="adm-search" role="search" id="wait-form">
      <input id="wq" type="search" placeholder="Search by name or email" aria-label="Search the waitlist" value="${esc(wait.q)}" autocomplete="off">
    </form>
    <div class="adm-filterbar" id="wait-filters"></div>
    <p class="muted adm-count" id="wait-count"></p>
    <div class="adm-list" id="wait-list"><p class="muted">Loading…</p></div>`;
  const q = $("#wq");
  q.oninput = () => {
    clearTimeout(waitTimer);
    waitTimer = setTimeout(() => ((wait.q = q.value.trim()), loadWaitlist()), 250);
  };
  $("#wait-form").onsubmit = (e) => (e.preventDefault(), (wait.q = q.value.trim()), loadWaitlist());
  filterBar($("#wait-filters"), WAIT_FILTERS, wait, loadWaitlist);
  loadWaitlist();
}

async function loadWaitlist() {
  const box = $("#wait-list");
  if (!box) return;
  try {
    const params = new URLSearchParams(Object.entries(wait).filter(([, v]) => v !== ""));
    const { people, total, matches } = await api(`admin/waitlist?${params}`);
    const filtered = ["q", "beta", "account", "joined"].some((k) => wait[k]);
    $("#wait-count").textContent = filtered
      ? `${matches} of ${total} match${matches > 200 ? ", first 200 shown" : ""}`
      : `${total} on the waitlist${total > 200 ? ", first 200 shown" : ""}`;
    box.innerHTML = people.length ? dataTable(["Name", "Email", "Beta application", "Account", "Joined"], people.map((p) => `
      <tr>
        <td class="nowrap"><strong>${esc(p.firstName)} ${esc(p.lastName)}</strong></td>
        <td>${esc(p.email)}</td>
        <td>${p.beta ? `<a href="#/beta">${BETA_BADGE[p.beta]()}</a>` : `<span class="muted">Never applied</span>`}</td>
        <td>${p.accountId ? `<a href="#/user/${esc(p.accountId)}">Open</a>` : `<span class="muted">None</span>`}</td>
        <td class="nowrap muted">${esc(ago(p.joinedAt))}</td>
      </tr>`))
      : `<p class="muted">${filtered ? "No one matches." : "No one on the waitlist yet."}</p>`;
  } catch (ex) {
    box.innerHTML = `<p class="error">${esc(ex.message)}</p>`;
  }
}

/* ---------- beta testers ---------- */
// Applications from the torchrep.com footer form. Approving one emails a one-time sign-up code.

let betaFilter = "pending";
const DEVICE = { iphone: "iPhone", android: "Android" };
const TRAINS = { new: "Just getting started", some: "Trains 1–2× a week", regular: "Trains 3–4× a week", daily: "Trains 5+× a week" };

const bsearch = { q: "", device: "", training: "", code: "", sort: "newest" };
let betaTimer;
const BETA_FILTERS = [
  ["Phone", "device", [ANY, ["iphone", "iPhone"], ["android", "Android"]]],
  ["Training", "training", [ANY, ["new", "Just getting started"], ["some", "1–2× a week"], ["regular", "3–4× a week"], ["daily", "5+× a week"]]],
  ["Code", "code", [ANY, ["unused", "Sent, not used yet"], ["used", "Used to sign up"]]],
  ["Sort by", "sort", [["newest", "Newest"], ["oldest", "Oldest"], ["name", "Name"]]],
];

async function renderBeta() {
  main.innerHTML = `
    <h1 class="adm-h1">Beta testers</h1>
    <p class="muted">Applications from the torchrep.com footer form. Approving one emails them a one-time code to enter when they sign up.
      To make an existing account a tester, open the account and use Make beta tester.</p>
    <form class="adm-search" role="search" id="beta-form">
      <input id="bq" type="search" placeholder="Search by name, email or what they wrote" aria-label="Search applications" value="${esc(bsearch.q)}" autocomplete="off">
    </form>
    <div class="adm-filterbar" id="beta-selects"></div>
    <div class="adm-filters" id="beta-filters" role="tablist"></div>
    <div class="adm-list" id="beta-list"><p class="muted">Loading…</p></div>`;
  const q = $("#bq");
  q.oninput = () => {
    clearTimeout(betaTimer);
    betaTimer = setTimeout(() => ((bsearch.q = q.value.trim()), loadBeta()), 250);
  };
  $("#beta-form").onsubmit = (e) => (e.preventDefault(), (bsearch.q = q.value.trim()), loadBeta());
  filterBar($("#beta-selects"), BETA_FILTERS, bsearch, loadBeta);
  await loadBeta();
}

async function loadBeta() {
  const list = $("#beta-list");
  if (!list) return;
  let d;
  try {
    const params = new URLSearchParams({ status: betaFilter, ...Object.fromEntries(Object.entries(bsearch).filter(([, v]) => v !== "")) });
    d = await api(`admin/beta?${params}`);
  } catch (ex) {
    list.innerHTML = `<p class="error">${esc(ex.message)}</p>`;
    return;
  }
  showWaiting("beta", d.counts.pending); // straight away after an approval or decline
  const all = d.counts.pending + d.counts.approved + d.counts.declined;
  const tabs = [["pending", "Pending", d.counts.pending], ["approved", "Approved", d.counts.approved], ["declined", "Declined", d.counts.declined], ["all", "All", all]];
  $("#beta-filters").innerHTML = tabs.map(([k, label, n]) =>
    `<button type="button" role="tab" data-f="${k}" aria-selected="${k === betaFilter}" class="${k === betaFilter ? "active" : ""}">${label} <span>${n}</span></button>`).join("");
  $("#beta-filters").onclick = (e) => {
    const b = e.target.closest("[data-f]");
    if (b) (betaFilter = b.dataset.f), loadBeta();
  };

  list.innerHTML = d.applications.length
    ? dataTable(["Name", "Email", "Status", "Phone", "Training", "What they wrote", "Code", "Applied", "Actions"], d.applications.map(betaRow))
    : `<p class="muted">${Object.entries(bsearch).some(([k, v]) => v && k !== "sort") ? "No applications match." : betaFilter === "pending" ? "No applications waiting. Nice." : "Nothing here yet."}</p>`;
  list.onclick = (e) => {
    const b = e.target.closest("[data-beta]");
    if (!b) return;
    const app = d.applications.find((a) => String(a.id) === b.dataset.id);
    if (app) betaActions[b.dataset.beta](app);
  };
}

function betaRow(a) {
  const status = a.status === "pending" ? badge("Pending", "warnb") : a.status === "declined" ? badge("Declined", "bad")
    : a.redeemedAt ? badge("Joined", "ok") : badge("Code sent", "info");
  const none = `<span class="muted">–</span>`;
  const code = a.status !== "approved" ? none
    : `${a.code ? `<code>${esc(a.code)}</code>` : ""}<span class="muted adm-under">${a.redeemedAt ? `used ${esc(ago(a.redeemedAt))}` : `sent ${esc(ago(a.decidedAt))}, not used`}</span>`;
  const btn = (act, label, cls = "") => `<button type="button" data-beta="${act}" data-id="${a.id}" class="${cls}">${label}</button>`;
  const actions = a.status === "pending" ? btn("approve", "Approve", "go") + btn("decline", "Decline", "warn")
    : a.status === "declined" ? btn("approve", "Approve")
    : !a.redeemedAt ? btn("resend", "Resend code") + btn("decline", "Revoke code", "warn") : "";
  return `
    <tr>
      <td class="nowrap"><strong>${esc(`${a.firstName} ${a.lastName}`)}</strong></td>
      <td>${esc(a.email)}${a.accountId ? `<a class="adm-under" href="#/user/${esc(a.accountId)}">${a.redeemedAt ? "Open account" : "Has an account"}</a>` : ""}</td>
      <td>${status}</td>
      <td>${esc(DEVICE[a.device] || a.device) || none}</td>
      <td>${esc(TRAINS[a.training] || "") || none}</td>
      <td class="adm-wrapcell">${a.note ? esc(a.note) : none}</td>
      <td class="nowrap">${code}</td>
      <td class="nowrap muted">${esc(ago(a.appliedAt))}</td>
      <td>${actions ? `<div class="adm-actions adm-rowactions">${actions}</div>` : none}</td>
    </tr>`;
}

const betaPost = (a, action) => api(`admin/beta/${a.id}/${action}`, { body: {} });
const betaActions = {
  async approve(a) {
    const r = await ask({
      title: `Approve ${a.firstName} ${a.lastName}?`,
      message: a.accountId
        ? `${a.email} already has an account, so it becomes a beta tester right away and they get an email saying so.`
        : `We'll email ${a.email} a one-time beta code. They enter it when they sign up on the app.`,
      confirmLabel: "Approve",
      submit: () => betaPost(a, "approve"),
    });
    if (r) notice(r.message), loadBeta();
  },
  async decline(a) {
    const r = await ask({
      title: a.status === "approved" ? `Revoke ${a.firstName}'s code?` : `Decline ${a.firstName} ${a.lastName}?`,
      message: a.status === "approved" ? `The code they were sent stops working. No email is sent.` : "No email is sent. You can approve them later.",
      confirmLabel: a.status === "approved" ? "Revoke" : "Decline",
      danger: true,
      submit: () => betaPost(a, "decline"),
    });
    if (r) notice(r.message), loadBeta();
  },
  async resend(a) {
    const r = await ask({ title: `Resend ${a.firstName}'s code?`, message: `We'll email ${a.code} to ${a.email} again.`, confirmLabel: "Resend", submit: () => betaPost(a, "resend") });
    if (r) notice(r.message), loadBeta();
  },
};

/* ---------- feedback ---------- */
// What beta testers send from the button in the app: search, filter, tag, mark done, reply or
// delete, and a count for each tester.

const FEEDBACK_BADGE = { bug: () => badge("Bug", "bad"), idea: () => badge("Idea", "info"), other: () => badge("Other", "warnb") };
const fbState = { q: "", status: "open", kind: "", tag: "", from: "", sort: "newest" };
let fbData = { feedback: [], testers: [] };

async function renderFeedback() {
  main.innerHTML = `
    <h1 class="adm-h1">Feedback</h1>
    <p class="muted">Sent by beta testers from the app.</p>
    <form class="adm-search" role="search" id="fbk-form">
      <input id="fbk-q" type="search" placeholder="Search messages, names, emails, screens or tags" aria-label="Search feedback" value="${esc(fbState.q)}" autocomplete="off">
    </form>
    <div class="adm-filterbar" id="fbk-selects"></div>
    <details class="adm-card adm-details" id="fbk-testers"><summary>By beta tester</summary><div></div></details>
    <div class="adm-list" id="fbk-list"><p class="muted">Loading…</p></div>`;
  const q = $("#fbk-q");
  q.oninput = () => ((fbState.q = q.value.trim()), drawFeedback());
  $("#fbk-list").onclick = (e) => {
    const row = e.target.closest("tr[data-id]");
    if (row && !e.target.closest("a") && !String(getSelection())) openFeedback(Number(row.dataset.id));
  };
  $("#fbk-form").onsubmit = (e) => e.preventDefault();
  $("#fbk-testers").onclick = (e) => {
    const b = e.target.closest("[data-from]");
    if (!b) return;
    Object.assign(fbState, { from: b.dataset.from, status: "", kind: "", tag: "", q: "" });
    q.value = "";
    drawFeedbackFilters();
    drawFeedback();
  };
  await loadFeedback();
}

async function loadFeedback() {
  try {
    fbData = await api("admin/feedback");
  } catch (ex) {
    const list = $("#fbk-list");
    if (list) list.innerHTML = `<p class="error">${esc(ex.message)}</p>`;
    return;
  }
  showWaiting("feedback", fbData.feedback.filter((x) => !x.doneAt).length);
  if (!$("#fbk-list")) return; // they've moved on
  drawFeedbackFilters();
  drawTesters();
  drawFeedback();
}

const allTags = () => [...new Set(fbData.feedback.flatMap((x) => x.tags))].sort();

function drawFeedbackFilters() {
  const tags = allTags();
  const senders = fbData.testers.filter((t) => t.total);
  if (!tags.includes(fbState.tag)) fbState.tag = "";
  if (!senders.some((t) => t.accountId === fbState.from)) fbState.from = "";
  filterBar($("#fbk-selects"), [
    ["Status", "status", [["open", "Open"], ["done", "Done"], ["", "All"]]],
    ["Kind", "kind", [ANY, ["bug", "Bug"], ["idea", "Idea"], ["other", "Other"]]],
    ["Tag", "tag", [ANY, ...tags.map((t) => [esc(t), esc(t)])]],
    ["From", "from", [ANY, ...senders.map((t) => [t.accountId, `${esc(t.name)} (${t.total})`])]],
    ["Sort by", "sort", [["newest", "Newest"], ["oldest", "Oldest"]]],
  ], fbState, drawFeedback);
}

function drawTesters() {
  const rows = fbData.testers;
  $("#fbk-testers summary").textContent = `By beta tester (${rows.filter((t) => t.total).length} of ${rows.length} have sent feedback)`;
  $("#fbk-testers div").innerHTML = rows.length ? `
    <table class="adm-table"><thead><tr><th>Tester</th><th>Sent</th><th>Open</th><th>Last sent</th></tr></thead><tbody>
      ${rows.map((t) => `<tr>
        <td><a href="#/user/${esc(t.accountId)}">${esc(t.name)}</a>${t.beta ? "" : ` <span class="muted">(no longer a tester)</span>`}</td>
        <td>${t.total ? `<button type="button" class="adm-clear" data-from="${esc(t.accountId)}" aria-label="Show ${t.total} from ${esc(t.name)}">${num(t.total)}</button>` : "0"}</td>
        <td>${num(t.open)}</td>
        <td class="muted">${esc(ago(t.lastAt))}</td></tr>`).join("")}
    </tbody></table>` : `<p class="muted">No beta testers yet.</p>`;
}

function drawFeedback() {
  const { q, status, kind, tag, from, sort } = fbState;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = fbData.feedback.filter((x) => {
    if (status && (status === "done") !== !!x.doneAt) return false;
    if ((kind && x.kind !== kind) || (tag && !x.tags.includes(tag)) || (from && x.accountId !== from)) return false;
    const text = `${x.message} ${x.name} ${x.email} ${x.page} ${x.tags.join(" ")}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  if (sort === "oldest") shown.reverse();
  const empty = !fbData.feedback.length ? "No feedback yet."
    : status === "open" && !q && !kind && !tag && !from ? "Nothing open. Nice." : "No feedback matches.";
  $("#fbk-list").innerHTML = shown.length
    ? `<p class="muted adm-count">${num(shown.length)} shown</p>${dataTable(["From", "Kind", "Message", "Screen", "Device", "Tags", "Status", "Sent"], shown.map(feedbackRow))}`
    : `<p class="muted">${empty}</p>`;
}

const kindBadge = (x) => (FEEDBACK_BADGE[x.kind] || FEEDBACK_BADGE.other)();
const statusBadge = (x) => (x.doneAt ? badge("Done", "ok") : badge("Open", "warnb")) + (x.reply ? ` ${badge("Replied", "info")}` : "");

function feedbackRow(x) {
  return `
    <tr data-id="${x.id}" class="adm-click">
      <td class="nowrap"><button type="button" class="adm-link" aria-haspopup="dialog">${esc(x.name)}</button></td>
      <td>${kindBadge(x)}</td>
      <td class="adm-wrapcell"><span class="adm-clamp">${esc(x.message)}</span>${x.hasScreenshot ? `<span class="muted adm-under">Has screenshot</span>` : ""}</td>
      <td class="muted">${esc(x.page)}</td>
      <td class="nowrap muted">${esc(deviceName(x.device))}</td>
      <td class="muted">${esc(x.tags.join(", ")) || "–"}</td>
      <td>${statusBadge(x)}</td>
      <td class="nowrap muted" title="${esc(when(x.sentAt))}">${esc(ago(x.sentAt))}</td>
    </tr>`;
}

/* One piece of feedback, in a drawer from the right. */
let drawerId = null;
let doneOpen = false; // the "let them know" panel under Mark done
const shots = new Map(); // feedback id -> screenshot, once fetched

function openFeedback(id) {
  drawerId = id;
  doneOpen = false;
  drawDrawer();
  $("#drawer").showModal();
  $("#drawer").scrollTop = 0;
}

function drawDrawer(error = "", notice = "") {
  const x = fbData.feedback.find((f) => f.id === drawerId);
  if (!x) return $("#drawer").close();
  const btn = (act, label, cls = "") => `<button type="button" data-fbk="${act}" class="${cls}">${label}</button>`;
  const fact = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  const subject = encodeURIComponent("Your TorchRep feedback");
  $("#drawer").innerHTML = `
    <div class="adm-drawer-head">
      <div><h2 id="drawer-title">${esc(x.name)}</h2>${kindBadge(x)} ${statusBadge(x)}</div>
      <button type="button" class="icon-btn" data-fbk="close" aria-label="Close">✕</button>
    </div>
    <p class="error" role="alert">${esc(error)}</p>
    ${notice ? `<p class="adm-notice" role="status">${esc(notice)}</p>` : ""}
    <blockquote class="adm-beta-note">${esc(x.message)}</blockquote>
    <div class="adm-actions">
      ${x.doneAt ? btn("reopen", "Reopen") : btn("done", "Mark done", "go")}
      ${btn("tag", "Add tag")}
      <a class="adm-btn" href="mailto:${encodeURIComponent(x.email).replace("%40", "@")}?subject=${subject}">Reply</a>
      ${btn("delete", "Delete", "danger")}
    </div>
    ${x.reply ? `<section class="adm-reply" aria-label="What you told them">
      <p class="adm-reply-h">Emailed ${esc(x.name.split(" ")[0] || "them")} ${esc(when(x.reply.at))}</p>
      <p class="adm-reply-s">You sparked a change! \u2014 ${esc(x.reply.topic)}</p>
      <blockquote>${esc(x.reply.note)}</blockquote></section>` : ""}
    ${doneOpen && !x.doneAt ? `<form class="adm-done" id="fbk-done">
      <label>Topic <input name="topic" maxlength="60" value="${esc(feedbackTopic(x))}" autocomplete="off"></label>
      <label>Tell them what was done <small class="muted">(optional)</small>
        <textarea name="note" rows="4" maxlength="1500" placeholder="Thanks for flagging this. We fixed it so that\u2026"></textarea></label>
      <p class="muted adm-done-hint">If you write something, ${esc(x.name.split(" ")[0] || "they")} gets a branded email: <b>You sparked a change! \u2014 <span id="fbk-subject-topic"></span></b>. Leave it empty to just mark it done.</p>
      <div class="adm-actions"><button type="submit" class="go" id="fbk-done-go">Mark done</button><button type="button" data-fbk="done-cancel">Cancel</button></div>
    </form>` : ""}
    ${x.tags.length ? `<div class="adm-tags">${x.tags.map((t) =>
      `<button type="button" data-fbk="untag" data-tag="${esc(t)}" aria-label="Remove tag ${esc(t)}">${esc(t)} <span aria-hidden="true">×</span></button>`).join("")}</div>` : ""}
    <dl class="adm-facts">
      ${fact("Email", esc(x.email))}
      ${fact("Account", `<a href="#/user/${esc(x.accountId)}">Open account</a>`)}
      ${fact("Sent", esc(when(x.sentAt)))}
      ${fact("Screen", esc(x.page))}
      ${fact("Device", `${esc(deviceName(x.device))}<br><span class="muted adm-ua">${esc(x.device)}</span>`)}
    </dl>
    <div class="adm-shot">${x.hasScreenshot ? `<p class="muted">Loading screenshot…</p>` : `<p class="muted">No screenshot.</p>`}</div>`;
  if (x.hasScreenshot) showShot(x.id);
  wireDoneForm();
}

// A short topic from what they wrote: its first sentence or line, trimmed to a few words.
function feedbackTopic(x) {
  const first = String(x.message).split(/[\n.!?]/)[0].replace(/\s+/g, " ").trim();
  const words = first.split(" ").slice(0, 8).join(" ");
  return (words.length > 50 ? `${words.slice(0, 49).trim()}\u2026` : words) || ({ bug: "your bug report", idea: "your idea" }[x.kind] || "your feedback");
}

function wireDoneForm() {
  const form = $("#fbk-done");
  if (!form) return;
  const topic = form.elements.topic, note = form.elements.note, go = $("#fbk-done-go"), subj = $("#fbk-subject-topic");
  const sync = () => {
    subj.textContent = topic.value.trim() || "your feedback";
    go.textContent = note.value.trim() ? "Mark done & send email" : "Mark done";
  };
  topic.oninput = note.oninput = sync;
  sync();
  note.focus();
}

async function showShot(id) {
  try {
    if (!shots.has(id)) shots.set(id, (await api(`admin/feedback/${id}`)).screenshot);
    if (drawerId !== id) return; // another one is open now
    $("#drawer .adm-shot")?.replaceChildren(Object.assign(new Image(), { src: shots.get(id), alt: "The screen they were on" }));
  } catch (ex) {
    const box = $("#drawer .adm-shot");
    if (box && drawerId === id) box.innerHTML = `<p class="error">${esc(ex.message)}</p>`;
  }
}

$("#drawer").addEventListener("submit", async (e) => {
  const form = e.target.closest("#fbk-done");
  if (!form) return;
  e.preventDefault();
  const x = fbData.feedback.find((f) => f.id === drawerId);
  if (!x) return;
  const note = form.elements.note.value.trim();
  const go = $("#fbk-done-go");
  go.disabled = true;
  let error = "", notice = "";
  try {
    const r = await api(`admin/feedback/${x.id}`, { body: { done: true, note, topic: form.elements.topic.value.trim() } });
    if (r.error) error = r.error;
    else if (r.emailed) notice = `Marked done and emailed ${x.name.split(" ")[0] || "them"}.`;
  } catch (ex) {
    error = ex.message;
    go.disabled = false;
    return drawDrawer(error);
  }
  doneOpen = false;
  await loadFeedback();
  if ($("#drawer").open) drawDrawer(error, notice);
});

$("#drawer").onclick = async (e) => {
  const dlg = $("#drawer");
  if (e.target === dlg && e.clientX < dlg.getBoundingClientRect().left) return dlg.close(); // the shaded page
  if (e.target.closest("a[href^='#']")) return dlg.close();
  const b = e.target.closest("[data-fbk]");
  if (!b) return;
  const act = b.dataset.fbk;
  if (act === "close") return dlg.close();
  if (act === "done" && !doneOpen) { doneOpen = true; return drawDrawer(); } // first, the chance to tell them what was done
  if (act === "done-cancel") { doneOpen = false; return drawDrawer(); }
  const x = fbData.feedback.find((f) => f.id === drawerId);
  if (!x) return;
  const path = `admin/feedback/${x.id}`;
  let error = "";
  try {
    if (act === "done" || act === "reopen") await api(path, { body: { done: act === "done" } });
    else if (act === "untag") await api(path, { body: { tags: x.tags.filter((t) => t !== b.dataset.tag) } });
    else if (act === "tag") {
      const used = allTags().filter((t) => !x.tags.includes(t));
      const added = await ask({
        title: "Add a tag",
        message: used.length ? `Already in use: ${used.join(", ")}` : "A short label, like workout or share. Separate several with commas.",
        label: "Tag", confirmLabel: "Add",
        submit: (v) => api(path, { body: { tags: [...x.tags, ...v.split(",")] } }),
      });
      if (!added) return;
    } else if (act === "delete") {
      const gone = await ask({
        title: "Delete this feedback?", message: `From ${x.name}. It can't be brought back.`, confirmLabel: "Delete", danger: true,
        submit: () => api(path, { method: "DELETE" }),
      });
      if (!gone) return;
    }
  } catch (ex) {
    error = ex.message;
  }
  await loadFeedback();
  if (dlg.open) drawDrawer(error); // closes itself when that one is gone
};

/* ---------- platform news ---------- */
// Posts that introduce new features and fixes. A post shows on everyone's Home only while it's live:
// until it is stopped here, or reaches the end time it was given.

async function renderNews() {
  main.innerHTML = `
    <h1 class="adm-h1">Platform news</h1>
    <p class="muted">Introduce new features and fixes. A post shows on Home for as long as it's live, and opens by itself once for each person.</p>
    <form class="adm-card" id="news-form" style="display:grid;gap:12px;max-width:640px;margin-bottom:18px">
      <label>Title <input name="title" maxlength="80" required placeholder="Firekeepers are here"></label>
      <label>Message <textarea name="body" rows="5" maxlength="1500" required placeholder="What's new, and how to use it."></textarea></label>
      <label>Stop broadcasting on <small class="muted">(optional, otherwise until you stop it)</small> <input name="endsAt" type="datetime-local"></label>
      <p class="error" role="alert"></p>
      <div class="adm-actions"><button class="go" type="submit">Publish and broadcast</button></div>
    </form>
    <div id="news-list"><p class="muted">Loading…</p></div>`;
  const form = $("#news-form");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector("button"), err = form.querySelector(".error");
    err.textContent = "";
    btn.disabled = true;
    try {
      const f = Object.fromEntries(new FormData(form));
      await api("admin/news", { body: { title: f.title, body: f.body, endsAt: f.endsAt ? new Date(f.endsAt).toISOString() : null } });
      form.reset();
      notice("Published. It's live now.");
      await loadNews();
    } catch (ex) {
      err.textContent = ex.message;
    }
    btn.disabled = false;
  };
  $("#news-list").onclick = async (e) => {
    const b = e.target.closest("[data-news]");
    if (!b) return;
    const id = Number(b.dataset.id);
    try {
      if (b.dataset.news === "delete") {
        const gone = await ask({ title: "Delete this post?", message: "It disappears for everyone and can't be brought back.", confirmLabel: "Delete", danger: true,
          submit: () => api(`admin/news/${id}`, { method: "DELETE" }) });
        if (!gone) return;
      } else {
        await api(`admin/news/${id}`, { body: { live: b.dataset.news === "resume" } });
      }
    } catch (ex) {
      notice(ex.message, true);
    }
    await loadNews();
  };
  await loadNews();
}

async function loadNews() {
  const box = $("#news-list");
  if (!box) return;
  try {
    const { news } = await api("admin/news");
    box.innerHTML = news.length ? dataTable(["Post", "Status", "Opened by", "Published", ""], news.map((n) => `
      <tr>
        <td><b>${esc(n.title)}</b><br><span class="muted">${esc(n.body.length > 140 ? n.body.slice(0, 140) + "…" : n.body)}</span></td>
        <td>${n.live ? badge("Live", "ok") : badge(n.stoppedAt ? "Stopped" : "Ended", "warnb")}${n.live && n.endsAt ? `<br><span class="muted">until ${esc(when(n.endsAt))}</span>` : ""}</td>
        <td>${n.seen}</td>
        <td>${esc(when(n.createdAt))}</td>
        <td><div class="adm-actions">
          ${n.live ? `<button data-news="stop" data-id="${n.id}">Stop</button>` : `<button data-news="resume" data-id="${n.id}">Broadcast again</button>`}
          <button class="danger" data-news="delete" data-id="${n.id}">Delete</button>
        </div></td>
      </tr>`)) : `<p class="muted">No posts yet. Nothing shows on Home until you publish one.</p>`;
  } catch (ex) {
    box.innerHTML = `<p class="error">${esc(ex.message)}</p>`;
  }
}

/* ---------- audit log ---------- */

function eventsTable(events, withTarget) {
  if (!events.length) return `<p class="muted">Nothing recorded yet.</p>`;
  return dataTable(["When", "Action", ...(withTarget ? ["Account"] : []), "Details", "By"], events.map((e) => `
    <tr>
      <td class="nowrap muted">${esc(when(e.at))}</td>
      <td><strong>${esc(eventLabel(e.action))}</strong></td>
      ${withTarget ? `<td class="nowrap">${e.targetId ? `<a href="#/user/${esc(e.targetId)}">${esc(e.targetId.slice(0, 8))}</a>` : `<span class="muted">–</span>`}</td>` : ""}
      <td class="adm-wrapcell muted">${esc(detailText(e.details)) || "–"}</td>
      <td class="nowrap muted">${esc(who(e))}</td>
    </tr>`));
}

async function renderAudit() {
  main.innerHTML = `<h1 class="adm-h1">Audit log</h1><p class="muted">Every admin action and security event, newest first. Kept for one year.</p><div id="events"><p class="muted">Loading…</p></div>`;
  try {
    const { events } = await api("admin/audit?limit=200");
    $("#events").innerHTML = eventsTable(events, true);
  } catch (ex) {
    $("#events").innerHTML = `<p class="error">${esc(ex.message)}</p>`;
  }
}

/* ---------- routing ---------- */

function route() {
  $("#drawer").close();
  const [, view, id] = location.hash.split("/");
  const section = view === "usage" ? (INSIGHT_VIEWS[id] ? id : "overview") : ["audit", "beta", "feedback", "waitlist", "news"].includes(view) ? view : "accounts";
  for (const a of document.querySelectorAll(".adm-nav a")) {
    const on = a.dataset.nav === section;
    a.classList.toggle("active", on);
    on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  }
  openNav(false);
  window.scrollTo(0, 0);
  checkWaiting(["beta", "feedback"].includes(view) ? view : null); // those pages count their own
  if (view === "usage") return renderUsage(section);
  if (view === "waitlist") return renderWaitlist();
  if (view === "beta") return renderBeta();
  if (view === "feedback") return renderFeedback();
  if (view === "news") return renderNews();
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
      const data = await api("login", { body: Object.fromEntries(new FormData(form)) });
      if (data.mfa) return showMfa(data.mfa);
      boot();
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  };
}

// Admins also enter a code from their authenticator app (set up on first sign-in).
function showMfa(mfa) {
  main.innerHTML = '<section class="adm-card adm-login"><div id="mfa-mount"></div></section>';
  mountMfa($("#mfa-mount"), {
    mfa,
    post: (body) => api("login/mfa", { body }),
    onDone: () => boot(),
    onBack: renderLogin,
  });
}

// The side menu slides in on narrow screens; on wide ones it's always there (admin.css).
function openNav(open) {
  document.body.classList.toggle("nav-open", open);
  $("#adm-menu").setAttribute("aria-expanded", String(open));
}
$("#adm-menu").onclick = () => openNav(!document.body.classList.contains("nav-open"));
$("#adm-scrim").onclick = () => openNav(false);
$("#adm-side").onclick = (e) => e.target.closest("a") && openNav(false); // the page they're already on, too
document.addEventListener("keydown", (e) => e.key === "Escape" && openNav(false));

$("#adm-logout").onclick = async () => {
  await api("logout", { body: {} }).catch(() => {});
  location.hash = "";
  boot();
};

/* ---------- notifications ---------- */
// What's waiting: beta applications to answer and feedback still open. Each has a number on its menu
// item; their total is on the phone's menu button and the tab title. Checked on every page change and
// once a minute while the panel is in view, with a notice when something new arrives.
const WAITING = {
  beta: { pill: "#beta-pill", one: "New beta application", many: "new beta applications", label: "waiting for an answer" },
  feedback: { pill: "#feedback-pill", one: "New feedback", many: "new pieces of feedback", label: "open" },
};
const waiting = {}; // empty until first checked
function showWaiting(kind, n) {
  const { pill, one, many, label } = WAITING[kind];
  const arrived = waiting[kind] !== undefined && n > waiting[kind] ? n - waiting[kind] : 0;
  waiting[kind] = n;
  const short = (v) => (v > 99 ? "99+" : v);
  const total = Object.values(waiting).reduce((a, b) => a + b, 0);
  for (const [el, v] of [[$(pill), n], [$("#menu-pill"), total]]) {
    el.textContent = short(v);
    el.hidden = !v;
  }
  $(pill).setAttribute("aria-label", `${n} ${label}`);
  $("#adm-menu").setAttribute("aria-label", total ? `Menu, ${total} waiting` : "Menu");
  document.title = total ? `(${total}) TorchRep Admin` : "TorchRep Admin";
  if (arrived) notice(arrived === 1 ? one : `${arrived} ${many}`);
  return arrived;
}
async function checkWaiting(skip) {
  if (!document.body.classList.contains("signed-in") || document.hidden) return;
  const checks = {
    beta: async () => (await api("admin/beta?status=pending")).counts.pending,
    feedback: async () => (await api("admin/feedback?count=1")).open,
  };
  for (const [kind, count] of Object.entries(checks)) {
    if (kind === skip) continue;
    try {
      // On the Feedback page, new ones show up in the list too.
      if (showWaiting(kind, await count()) && kind === "feedback" && $("#fbk-list")) loadFeedback();
    } catch {
      /* try again next time */
    }
  }
}
setInterval(checkWaiting, 60000);
document.addEventListener("visibilitychange", () => checkWaiting());

async function boot() {
  let me = null;
  try {
    ({ user: me } = await api("me"));
  } catch {}
  const signedIn = me?.role === "admin";
  document.body.classList.toggle("signed-in", signedIn);
  $("#adm-side").hidden = !signedIn;
  $("#adm-menu").hidden = !signedIn;
  if (!signedIn) openNav(false);
  $("#adm-who").textContent = signedIn ? [me.firstName, me.lastName].filter(Boolean).join(" ") || me.email || "" : "";
  if (!signedIn) return renderLogin();
  if (me.appUrl) $("#adm-app").href = me.appUrl;
  window.removeEventListener("hashchange", route);
  window.addEventListener("hashchange", route);
  route();
}
boot();
