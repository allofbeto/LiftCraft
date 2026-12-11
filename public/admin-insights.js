// The Insights pages: Overview, Users, Activity and Costs (src/admin-insights.js has the numbers).
// Uses admin.js's helpers (esc, api, usd, num, ago, ask, notice); loaded before it.

let insightDays = 30;
let insightView = "overview";
const INSIGHT_VIEWS = { overview: "Overview", users: "Users", activity: "Activity", costs: "Costs" };

// A small column chart from [{ day | label, <key> }].
function chart(series, key, { label, format = num } = {}) {
  const max = Math.max(0, ...series.map((r) => r[key]));
  if (!max) return `<p class="muted adm-note">Nothing in this period.</p>`;
  const name = (r) => r.label || r.day;
  return `<div class="adm-chart" role="img" aria-label="${esc(label || "")}">${series.map((r) =>
    `<i class="${r[key] ? "" : "none"}" style="height:${r[key] ? Math.max(4, (r[key] / max) * 100) : 2}%" title="${esc(`${name(r)}: ${format(r[key])}`)}"></i>`).join("")}</div>
    <div class="adm-chart-axis muted"><span>${esc(name(series[0]))}</span><span>peak ${format(max)}</span><span>${esc(name(series.at(-1)))}</span></div>`;
}

const stat = (value, label, sub = "") => `<div><strong>${value}</strong><span>${label}</span>${sub ? `<small>${sub}</small>` : ""}</div>`;
const userLink = (u) => (u.id ? `<a href="#/user/${esc(u.id)}">${esc(u.name)}</a>` : esc(u.name));
// Bills and run rates in whole cents (usd() keeps four places for the tiny per-call amounts).
const money = (n) => `$${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const card = (title, body) => `<section class="adm-card"><h2>${title}</h2>${body}</section>`;
const table = (heads, rows) => `<div class="adm-scroll"><table class="adm-table"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>
  ${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const percent = (n, of) => (of ? `${Math.round((n / of) * 100)}%` : "–");
const bytes = (n) => (n == null ? "Unknown" : n < 1e6 ? `${Math.round(n / 1000)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);

// "▲ 20% on the 30 days before"
function change(now, before, format = num) {
  const span = `the ${insightDays} days before`;
  if (!before) return now ? `nothing in ${span}` : `none in ${span} either`;
  const diff = Math.round(((now - before) / before) * 100);
  return `${diff > 0 ? "▲" : diff < 0 ? "▼" : "="} ${Math.abs(diff)}% on ${span} (${format(before)})`;
}

// What's worth acting on, in plain words.
function attention(d) {
  const p = d.people, h = d.health, c = d.costs, out = [];
  if (h.emailsFailed30) out.push(`<strong>${num(h.emailsFailed30)}</strong> ${h.emailsFailed30 === 1 ? "email" : "emails"} failed to send in the last 30 days.`);
  if (h.fallbackPlans) out.push(`<strong>${num(h.fallbackPlans)}</strong> of ${num(h.plans)} training plans were built without the AI. Check the Anthropic API key and credit.`);
  if (c.unpricedModels.length) out.push(`No price on file for ${esc(c.unpricedModels.join(", "))}. Add it to src/usage.js.`);
  if (p.pendingApplications) out.push(`<a href="#/beta"><strong>${num(p.pendingApplications)}</strong> beta ${p.pendingApplications === 1 ? "application" : "applications"}</a> waiting for an answer.`);
  if (d.neverLogged.total) out.push(`<strong>${num(d.neverLogged.total)}</strong> ${d.neverLogged.total === 1 ? "account has" : "accounts have"} never logged anything.`);
  if (d.quiet.total) out.push(`<strong>${num(d.quiet.total)}</strong> ${d.quiet.total === 1 ? "person who used to log has" : "people who used to log have"} been away 2 weeks or more.`);
  if (!c.fixed.length) out.push(`<a href="#/usage/costs">Add your hosting, email and domain bills</a>, so the cost to run is complete.`);
  return out.length ? `<ul class="adm-todo">${out.map((t) => `<li>${t}</li>`).join("")}</ul>` : `<p class="muted">Nothing needs you right now.</p>`;
}

const VIEWS = {
  overview(d) {
    const p = d.people, a = d.activity, c = d.costs;
    return card(`Last ${d.days} days`, `
      <div class="adm-counts adm-counts-big">
        ${stat(num(p.active), "People active", change(p.active, p.prevActive))}
        ${stat(num(p.new), "New accounts", change(p.new, p.prevNew))}
        ${stat(num(a.sets), "Sets logged", change(a.sets, a.prevSets))}
        ${stat(num(a.foods), "Foods logged", change(a.foods, a.prevFoods))}
        ${stat(money(c.monthlyUsd), "Cost to run, per month", `${money(c.fixedMonthlyUsd)} bills + ${money(c.ai30Usd)} AI`)}
        ${stat(c.perActiveUsd == null ? "–" : usd(c.perActiveUsd), "Per active person, per month", `${num(c.active30)} active in 30 days`)}
      </div>`)
      + card("Needs attention", attention(d))
      + card("People active each day", chart(d.activeDaily, "n", { label: "People active each day" }));
  },

  users(d) {
    const p = d.people;
    const people = (list, empty) => (list.total
      ? table(["Person", "Joined", "Last opened"], list.people.map((u) => [`${userLink(u)}<br><span class="muted">${esc(u.email)}</span>`, esc(ago(u.joinedAt)), esc(ago(u.lastActiveAt))]))
        + (list.total > list.people.length ? `<p class="muted adm-note">Showing ${list.people.length} of ${num(list.total)}.</p>` : "")
      : `<p class="muted">${empty}</p>`);
    return card("Accounts", `
      <div class="adm-counts adm-counts-big">
        ${stat(num(p.total), "Accounts", `${num(p.beta)} beta · ${num(p.suspended)} suspended`)}
        ${stat(num(p.opened1), "Opened the app today", percent(p.opened1, p.total))}
        ${stat(num(p.opened7), "This week", percent(p.opened7, p.total))}
        ${stat(num(p.opened30), "This month", percent(p.opened30, p.total))}
        ${stat(`${p.stickiness}%`, "Come back daily", "average day's active ÷ month's active")}
        ${stat(num(p.waitlist), "On the waitlist", `${num(p.pendingApplications)} applications waiting`)}
      </div>
      <h3 class="adm-sub">New accounts per day</h3>
      ${chart(d.signupsDaily, "n", { label: "New accounts per day" })}`)
      + card(`How far new people get · joined in the last ${d.days} days`, d.funnel[0].n
        ? `<ul class="adm-funnel">${d.funnel.map((s) => `<li><span>${s.label}</span><b>${num(s.n)} · ${percent(s.n, d.funnel[0].n)}</b><i style="width:${(s.n / d.funnel[0].n) * 100}%"></i></li>`).join("")}</ul>`
        : `<p class="muted">Nobody joined in this period.</p>`)
      + card("Do they come back?", d.retention.length
        ? `${table(["Joined in the week from", "People", "Week 1", "Week 2", "Week 3", "Week 4", "Week 5"], d.retention.map((r) => [esc(r.from), num(r.people),
            ...r.weeks.map((v) => (v == null ? `<span class="muted">–</span>` : `<span class="adm-heat" style="--heat:${v}%">${v}%</span>`))]))}
           <p class="muted adm-note">The share still logging something in each week after they joined (week 1 is their first 7 days). A week shows once it's over. Dates are UTC.</p>`
        : `<p class="muted">Nobody has joined in the last 8 weeks.</p>`)
      + card(`Most active · last ${d.days} days`, d.mostActive.length
        ? table(["Person", "Days logged", "Sets"], d.mostActive.map((u) => [userLink(u), num(u.activeDays), num(u.sets)]))
        : `<p class="muted">Nobody has logged anything in this period.</p>`)
      + card("Signed up, never logged anything", people(d.neverLogged, "Everyone has logged something."))
      + card("Used to log, away 2 weeks or more", people(d.quiet, "Nobody has drifted away."));
  },

  activity(d) {
    const p = d.people, a = d.activity;
    return card(`Logging · last ${d.days} days`, `
      <div class="adm-counts adm-counts-big">
        ${stat(num(p.active), "People active", change(p.active, p.prevActive))}
        ${stat(p.daysPerActive, "Days logged per active person")}
        ${stat(num(a.sets), "Sets", change(a.sets, a.prevSets))}
        ${stat(num(a.foods), "Foods", change(a.foods, a.prevFoods))}
      </div>
      <h3 class="adm-sub">Sets per day</h3>
      ${chart(a.setsDaily, "n", { label: "Sets per day" })}`)
      + card("What people use", table(["Feature", "People", "Total"], a.features.map((f) => [f.label, f.people == null ? "" : `${num(f.people)} <span class="muted">${percent(f.people, p.active)}</span>`, esc(f.total)]))
        + `<p class="muted adm-note">Percentages are of the people active in this period.</p>`)
      + card("When people train", `
        <h3 class="adm-sub">Sets by weekday</h3>${chart(a.weekdays, "n", { label: "Sets by weekday" })}
        <h3 class="adm-sub">Sets by hour of their day</h3>${chart(a.hours, "n", { label: "Sets by hour" })}`)
      + card("Brain games", a.games.length
        ? table(["Game", "Solved", "Players", "Avg time", "Avg mistakes"], a.games.map((g) => [esc(g.label), num(g.plays), num(g.players), mins(g.avgSeconds), g.avgMistakes]))
          + `<p class="muted adm-note">Only finished puzzles are recorded.</p>`
        : `<p class="muted">Nobody has solved a brain game in this period.</p>`);
  },

  costs(d) {
    const c = d.costs, h = d.health;
    return card("Cost to run", `
      <div class="adm-counts adm-counts-big">
        ${stat(money(c.monthlyUsd), "Per month", `${money(c.fixedMonthlyUsd)} bills + ${money(c.ai30Usd)} AI (last 30 days)`)}
        ${stat(money(c.monthlyUsd * 12), "Per year, at this rate")}
        ${stat(c.perActiveUsd == null ? "–" : usd(c.perActiveUsd), "Per active person", `${num(c.active30)} active in 30 days`)}
        ${stat(c.perAccountUsd == null ? "–" : usd(c.perAccountUsd), "Per account")}
      </div>`)
      + card("Your bills", `
        ${c.fixed.length ? table(["What", "Price", "Per month", ""], c.fixed.map((x) => [esc(x.name), `${money(x.amountUsd)} / ${x.period}`, money(x.monthlyUsd),
          `<button type="button" class="adm-link danger-text" data-cost-remove="${x.id}" data-name="${esc(x.name)}">Remove</button>`])) : `<p class="muted">Nothing added yet.</p>`}
        <form class="adm-cost-form" id="cost-form">
          <label class="adm-filter"><span>What it's for</span><input name="name" maxlength="60" placeholder="Hosting, email, domain…" required></label>
          <label class="adm-filter"><span>US dollars</span><input name="amount" type="number" inputmode="decimal" min="0.01" step="0.01" required></label>
          <label class="adm-filter"><span>Billed</span><select name="period"><option value="month">Monthly</option><option value="year">Yearly</option></select></label>
          <button type="submit" class="adm-btn">Add</button>
        </form>
        <p class="error" id="cost-error" role="alert"></p>
        <p class="muted adm-note">Type in what you're billed. AI calls are counted for you, so don't add them here.</p>`)
      + card(`AI · last ${d.days} days`, c.trackingSince ? `
        <div class="adm-counts adm-counts-big">
          ${stat(usd(c.aiPeriodUsd), "This period", change(c.aiPeriodUsd, c.aiPrevUsd, usd))}
          ${stat(usd(c.aiMonthToDateUsd), "This calendar month")}
          ${stat(usd(c.aiAllTimeUsd), "All time", `since ${esc(new Date(c.trackingSince).toLocaleDateString())}`)}
          ${stat(num(c.aiCalls), "Calls")}
        </div>
        <h3 class="adm-sub">Cost per day</h3>
        ${chart(c.daily, "n", { label: "AI cost per day", format: usd })}
        ${c.byFeature.length ? table(["Feature", "Calls", "Cost", "Per call"], c.byFeature.map((r) => [esc(r.label), num(r.calls), usd(r.costUsd), usd(r.costUsd / r.calls)])) : ""}
        ${c.topUsers.length ? `<h3 class="adm-sub">Who costs the most</h3>${table(["Person", "Calls", "Cost"], c.topUsers.map((u) => [userLink(u), num(u.calls), usd(u.costUsd)]))}` : ""}
        <p class="muted adm-note">Worked out from the tokens each call used, at the prices in src/usage.js. Failed calls and calls before tracking began aren't counted.</p>`
        : `<p class="muted">No AI calls have been recorded yet.</p>`)
      + card("Storage and email", `
        <div class="adm-counts adm-counts-big">
          ${stat(bytes(h.databaseBytes), "Database size", `${bytes(h.avatarBytes)} is profile pictures`)}
          ${stat(num(h.emailsSent30), "Emails sent", "last 30 days")}
          ${stat(num(h.emailsFailed30), "Emails failed", "last 30 days")}
        </div>`);
  },
};

async function renderUsage(view) {
  insightView = view;
  main.innerHTML = `<h1 class="adm-h1">${INSIGHT_VIEWS[view]}</h1><div id="usage" class="adm-stack"><p class="muted">Loading…</p></div>`;
  await loadUsage();
}

async function loadUsage() {
  const host = $("#usage");
  if (!host) return;
  let d;
  try {
    d = await api(`admin/usage?days=${insightDays}`);
  } catch (ex) {
    host.innerHTML = `<p class="error">${esc(ex.message)}</p>`;
    return;
  }
  const pills = (items, attr, on) => items.map(([v, label]) =>
    `<button type="button" role="tab" ${attr}="${v}" aria-selected="${v === on}" class="${v === on ? "active" : ""}">${label}</button>`).join("");
  const draw = () => {
    host.innerHTML = `
      <div class="adm-filters" role="tablist">${pills([7, 30, 90].map((n) => [n, `Last ${n} days`]), "data-d", insightDays)}</div>
      ${VIEWS[insightView](d)}`;
    const form = $("#cost-form");
    if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api("admin/costs", { body: Object.fromEntries(new FormData(form)) });
        await loadUsage();
      } catch (ex) {
        $("#cost-error").textContent = ex.message;
      }
    };
  };
  host.onclick = async (e) => {
    const span = e.target.closest("[data-d]"), remove = e.target.closest("[data-cost-remove]");
    if (span) (insightDays = Number(span.dataset.d)), loadUsage();
    else if (remove) {
      const done = await ask({ title: `Remove ${remove.dataset.name}?`, confirmLabel: "Remove", danger: true,
        submit: () => api(`admin/costs/${remove.dataset.costRemove}`, { method: "DELETE" }) });
      if (done) loadUsage();
    }
  };
  draw();
}
