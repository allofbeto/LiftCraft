// The Stats views: one for meals, and one for each exercise.

const LB_PER_KG = 2.20462;

let mealStatsDays = 30;
let mealStatsData = null;
let mealStatsSeq = 0; // only the newest request may draw
let exerciseStatsPeriod = "week";

// Every day from start through today, as YYYY-MM-DD.
function daysSince(start) {
  const days = [];
  const today = localKey(new Date());
  const d = keyToDate(start);
  while (localKey(d) <= today) {
    days.push(localKey(d));
    d.setDate(d.getDate() + 1);
  }
  return days;
}

function lastDays(n) {
  const d = new Date();
  d.setDate(d.getDate() - (n - 1));
  return daysSince(localKey(d));
}

const shortDay = (day) => keyToDate(day).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const plural = (n, word) => `${fmtNumber(n)} ${word}${n === 1 ? "" : "s"}`;

// One bar per day, widening to weeks and then months as the range outgrows daily bars.
const bucketWord = (days) => (days.length <= 31 ? "day" : days.length <= 182 ? "week" : "month");

function statBuckets(days) {
  const word = bucketWord(days);
  if (word === "day") {
    return days.map((day) => ({ days: [day], label: keyToDate(day).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) }));
  }
  const groups = new Map();
  for (const day of days) {
    const key = word === "week" ? localKey(startOfWeek(keyToDate(day))) : day.slice(0, 7);
    if (!groups.has(key)) {
      const label = word === "week" ? `Week of ${shortDay(key)}` : keyToDate(day).toLocaleDateString("en-US", { month: "long", year: "numeric" });
      groups.set(key, { days: [], label });
    }
    groups.get(key).days.push(day);
  }
  return [...groups.values()];
}

const statAxis = (days) => (days.length === 1 ? [shortDay(days[0])] : [shortDay(days[0]), shortDay(days[Math.floor(days.length / 2)]), shortDay(days.at(-1))]);

const statCard = (title, note, body) => `
  <section class="panel report-card">
    <div class="chart-head"><h3>${esc(title)}</h3>${note ? `<span class="meta">${esc(note)}</span>` : ""}</div>
    ${body}
  </section>`;

const statTile = (value, label) => `<div class="stat"><div class="n">${esc(value)}</div><div class="l">${esc(label)}</div></div>`;

const rangePicker = (act, options, chosen) => `
  <div class="tabs range-picker" role="radiogroup" aria-label="Date range">
    ${options.map(([days, label]) => `<button role="radio" data-act="${act}" data-days="${days}" aria-checked="${days === chosen}" class="${days === chosen ? "active" : ""}">${label}</button>`).join("")}
  </div>`;

function markRange(days) {
  for (const b of document.querySelectorAll(".range-picker button")) {
    const on = Number(b.dataset.days) === days;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", on);
  }
}

/* ---------- daily goals, set on the Profile screen ---------- */

let userGoals = null; // loaded once, then kept current by the forms in body.js

function resetGoals() {
  userGoals = null;
}

async function loadGoals() {
  if (userGoals) return userGoals;
  try {
    ({ goals: userGoals } = await api("goals"));
  } catch {
    /* goals are extra; the numbers beneath them still work */
  }
  return userGoals;
}

/* ---------- meals ---------- */

const MEAL_RANGES = [[7, "7 days"], [30, "30 days"], [90, "90 days"]];

function dailyChartCard(title, days, byDay, key, unit, goal) {
  const logged = Object.values(byDay);
  const avg = sumOf(logged, key) / logged.length;
  const word = bucketWord(days);
  const rows = statBuckets(days).map((b) => {
    const hits = b.days.filter((d) => byDay[d]);
    const value = hits.length ? hits.reduce((t, d) => t + byDay[d][key], 0) / hits.length : 0;
    const text = !hits.length ? "Nothing logged" : word === "day" ? `${fmtNumber(value)} ${unit}` : `${fmtNumber(value)} ${unit} a day · ${plural(hits.length, "day")} logged`;
    return { label: b.label, value, text };
  });
  const table = chartTable("View as table", [word === "day" ? "Day" : "Week", title], rows.map((r) => [r.label, r.text]));
  const note = `Average ${fmtNumber(avg)} ${unit} a day${goal ? ` · line shows your ${fmtNumber(goal)} ${unit} goal` : ""}`;
  return statCard(title, note, columnChart({ label: `${title} per ${word}`, rows, xLabels: statAxis(days), line: goal || avg, table }));
}

function mealStatsHtml({ meals, foods }, days) {
  const byDay = {};
  const byMeal = {};
  for (const row of meals) {
    const day = (byDay[row.day] ??= { day: row.day, kcal: 0, protein: 0, carbs: 0, fat: 0 });
    for (const k of ["kcal", "protein", "carbs", "fat"]) day[k] += row[k] || 0;
    byMeal[row.meal] = (byMeal[row.meal] || 0) + (row.kcal || 0);
  }
  const logged = Object.values(byDay);
  if (!logged.length) return emptyHero("Nothing logged in this range. Log a meal to see your stats.", "sizzle-worried");

  // Averages cover logged days only: a day with no entries is a gap in the log, not a fast.
  const avg = (k) => sumOf(logged, k) / logged.length;
  const top = logged.reduce((a, b) => (b.kcal > a.kcal ? b : a));

  const shares = macroShares({ protein: sumOf(logged, "protein"), carbs: sumOf(logged, "carbs"), fat: sumOf(logged, "fat") });
  const part = (k, name, color) => ({ name, color, share: shares[k], detail: `${fmtNumber(avg(k))} g${userGoals?.[k] ? ` of ${fmtNumber(userGoals[k])}` : ""}` });
  const hasMacros = shares.protein + shares.carbs + shares.fat > 0;

  const mealRows = Object.entries(MEAL_NAMES)
    .filter(([meal]) => byMeal[meal])
    .map(([meal, name]) => {
      const value = byMeal[meal] / logged.length;
      return { name, value, text: `${fmtNumber(value)} kcal` };
    });
  const goals = userGoals || {};
  // Calories count as on target within 10% either way, since the goal may be to gain or to lose.
  const kcalHits = goals.kcal ? logged.filter((d) => Math.abs(d.kcal - goals.kcal) <= goals.kcal * 0.1).length : 0;
  const proteinHits = goals.protein ? logged.filter((d) => d.protein >= goals.protein).length : 0;

  const foodRows = foods.map((f) => ({ name: f.name, value: f.kcal, text: `${fmtKcal(f.kcal)} kcal · ${f.times}×` }));

  return `
    <div class="stats">
      ${statTile(fmtNumber(avg("kcal")), "Average calories")}
      ${statTile(`${fmtNumber(avg("protein"))} g`, "Average protein")}
      ${statTile(`${logged.length} of ${days.length}`, "Days logged")}
      ${statTile(fmtNumber(top.kcal), `Highest day · ${shortDay(top.day)}`)}
      ${goals.kcal ? statTile(`${kcalHits} of ${logged.length}`, "Days within 10% of calorie goal") : ""}
      ${goals.protein ? statTile(`${proteinHits} of ${logged.length}`, "Days protein goal met") : ""}
    </div>
    ${hasMacros ? statCard("Macros", "Share of calories, with average grams a day", segmentedBar({ label: "Macros", parts: [part("protein", "Protein", "--viz-1"), part("carbs", "Carbs", "--viz-2"), part("fat", "Fat", "--viz-3")] })) : ""}
    ${dailyChartCard("Calories", days, byDay, "kcal", "kcal", goals.kcal)}
    ${dailyChartCard("Protein", days, byDay, "protein", "g", goals.protein)}
    ${statCard("Calories by meal", "Average on logged days", rankedBars(mealRows))}
    ${foodRows.length ? statCard("Top calorie sources", "Total calories, and times logged", rankedBars(foodRows)) : ""}`;
}

async function renderMealStats() {
  nlPaint(`
    <div class="nl-room" aria-hidden="true"></div>
    <div class="nl-page">
      ${topBarHtml()}
      ${mealTabs("stats")}
      ${rangePicker("meal-range", MEAL_RANGES, mealStatsDays)}
      <div id="stats-body"><div class="stats">${skeletons("skel-stat", 4)}</div>${skeletons("skel-panel", 2)}</div>
    </div>`);
  fillTopStreak();
  await loadMealStats();
}

// A range change keeps the old charts on screen, dimmed, until the new numbers arrive.
async function loadMealStats() {
  const seq = ++mealStatsSeq;
  const el = $("#stats-body");
  if (!el) return;
  const first = !!el.querySelector(".skel");
  el.classList.add("refreshing");
  try {
    const days = lastDays(mealStatsDays);
    const [data] = await Promise.all([api(`nutrition?from=${days[0]}&to=${days.at(-1)}`), loadGoals()]);
    if (seq !== mealStatsSeq || !$("#stats-body")) return;
    mealStatsData = data;
    clearChartTip();
    $("#stats-body").innerHTML = mealStatsHtml(mealStatsData, days);
    if (first) animateIn($("#stats-body"));
  } catch (ex) {
    if (seq !== mealStatsSeq || !$("#stats-body")) return;
    if (first) $("#stats-body").innerHTML = `<div class="empty">${esc(ex.message)}</div>`;
    else toast(ex.message, { error: true });
  } finally {
    if (seq === mealStatsSeq) $("#stats-body")?.classList.remove("refreshing");
  }
}

function setMealStatsRange(days) {
  mealStatsDays = days;
  markRange(days);
  return loadMealStats();
}

/* ---------- one exercise ---------- */

// Every logged set, with its weight in whichever unit the user mostly lifts in.
// `best` is what one side managed on a left/right set, for strength.
function exerciseSummary(logged) {
  const sets = logged.filter((s) => s.durationSec == null && !s.style).map((s) => ({
    day: s.day,
    weight: s.weight,
    unit: s.weight === null ? null : s.unit,
    best: s.reps === null ? Math.max(s.repsLeft, s.repsRight) : s.reps,
    repsText: s.reps === null ? `L ${s.repsLeft} / R ${s.repsRight}` : String(s.reps),
  }));
  const kg = sets.filter((s) => s.unit === "kg").length;
  const lb = sets.filter((s) => s.unit === "lb").length;
  const unit = kg > lb ? "kg" : "lb";
  for (const s of sets) {
    s.load = s.weight === null ? null : s.unit === unit ? s.weight : unit === "lb" ? s.weight * LB_PER_KG : s.weight / LB_PER_KG;
    // Epley: puts a heavy triple and a lighter set of ten on the same scale.
    s.e1rm = s.load === null || s.best < 1 ? null : s.best === 1 ? s.load : s.load * (1 + s.best / 30);
    s.text = s.weight === null ? `Bodyweight × ${s.repsText}` : `${s.weight} ${s.unit} × ${s.repsText}`;
  }
  return { sets, unit, weighted: sets.some((s) => s.e1rm !== null) };
}


function groupByDay(sets) {
  const groups = new Map();
  for (const s of sets) {
    if (!groups.has(s.day)) groups.set(s.day, []);
    groups.get(s.day).push(s);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

const bestBy = (sets, key) => sets.reduce((a, b) => (b[key] > (a?.[key] ?? -Infinity) ? b : a), null);

// All-time bests, so they stay put whichever range is chosen.
function exerciseRecordsHtml({ sets, unit, weighted }) {
  const sessions = groupByDay(sets);
  if (weighted) {
    const withLoad = sets.filter((s) => s.e1rm !== null);
    const strongest = bestBy(withLoad, "e1rm");
    const heaviest = bestBy(withLoad, "load");
    const mostReps = bestBy(withLoad, "best");
    return `
      ${statTile(`${fmtNumber(strongest.e1rm)} ${unit}`, `Best est. 1RM · ${strongest.text}`)}
      ${statTile(`${fmtNumber(heaviest.load)} ${unit}`, `Heaviest set · × ${heaviest.repsText}, ${shortDay(heaviest.day)}`)}
      ${statTile(mostReps.best, `Most reps in a set · ${mostReps.weight} ${mostReps.unit}, ${shortDay(mostReps.day)}`)}
      ${statTile(sessions.length, "Days trained")}`;
  }
  const most = bestBy(sets, "best");
  const busiest = sessions.reduce((a, b) => (b[1].length > a[1].length ? b : a));
  return `
    ${statTile(most.best, `Most reps in a set · ${shortDay(most.day)}`)}
    ${statTile(busiest[1].length, `Most sets in a day · ${shortDay(busiest[0])}`)}
    ${statTile(fmtNumber(sets.length), "Sets logged")}
    ${statTile(sessions.length, "Days trained")}`;
}

// A calendar week (Sunday first, as in the exercise journal), month or year, counted back from the current one.
const STAT_PERIODS = {
  week: { tab: "Weekly", word: "week", now: "this week", prev: "last week", across: "these 12 weeks" },
  month: { tab: "Monthly", word: "month", now: "this month", prev: "last month", across: "these 12 months" },
  year: { tab: "Annually", word: "year", now: "this year", prev: "last year", across: "these years" },
};

function periodAt(kind, back) {
  const now = new Date();
  if (kind === "week") {
    const from = startOfWeek(now);
    from.setDate(from.getDate() - back * 7);
    const to = new Date(from);
    to.setDate(to.getDate() + 6);
    return { start: localKey(from), end: localKey(to), label: `Week of ${shortDay(localKey(from))}`, short: shortDay(localKey(from)) };
  }
  if (kind === "month") {
    const from = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const prefix = localKey(from).slice(0, 7);
    return {
      start: `${prefix}-01`,
      end: `${prefix}-31`,
      label: from.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
      short: from.toLocaleDateString("en-US", { month: "short", year: "numeric" }),
    };
  }
  const year = now.getFullYear() - back;
  return { start: `${year}-01-01`, end: `${year}-12-31`, label: String(year), short: String(year) };
}

// Oldest first, ending with the current period. Years go back as far as the training does.
function statPeriods(kind, sets) {
  const firstYear = sets.reduce((y, s) => Math.min(y, Number(s.day.slice(0, 4))), new Date().getFullYear());
  const count = kind === "year" ? new Date().getFullYear() - firstYear + 1 : 12;
  return Array.from({ length: count }, (_, i) => periodAt(kind, count - 1 - i));
}

const periodHeading = (kind) => STAT_PERIODS[kind].word[0].toUpperCase() + STAT_PERIODS[kind].word.slice(1);

const setsIn = (sets, period) => sets.filter((s) => s.day >= period.start && s.day <= period.end);

const periodAxis = (periods) => (periods.length < 3 ? periods.map((x) => x.short) : [periods[0].short, periods[Math.floor(periods.length / 2)].short, periods.at(-1).short]);

function strengthCardHtml(periods, sets, kind, { unit, weighted }) {
  const key = weighted ? "e1rm" : "best";
  const measure = weighted ? `${unit} est. 1RM` : "reps";
  const points = periods
    .map((period, i) => ({ period, i, set: bestBy(setsIn(sets, period).filter((s) => s[key] > 0), key) }))
    .filter((x) => x.set);
  if (!points.length) return "";
  const rows = points.map(({ period, i, set }) => ({
    x: i / Math.max(periods.length - 1, 1),
    value: set[key],
    label: `${period.label} · ${set.text}`,
    text: `${fmtNumber(set[key])} ${measure}`,
  }));
  const change = Math.round(points.at(-1).set[key]) - Math.round(points[0].set[key]);
  const note = `Latest ${fmtNumber(points.at(-1).set[key])} ${measure}${points.length > 1 ? ` · ${change > 0 ? "+" : ""}${fmtNumber(change)} ${weighted ? unit : "reps"} over ${STAT_PERIODS[kind].across}` : ""}`;
  const table = chartTable("View as table", [periodHeading(kind), "Best set", weighted ? "Est. 1RM" : "Reps"], [...points].reverse().map(({ period, set }) => [period.label, set.text, fmtNumber(set[key])]));
  return statCard(weighted ? "Strength" : "Best set", note, lineChart({ label: `${weighted ? "Estimated one-rep max" : "Most reps in a set"} by ${STAT_PERIODS[kind].word}`, rows, xLabels: periodAxis(periods), table }));
}

function setsCardHtml(periods, sets, kind) {
  const word = STAT_PERIODS[kind].word;
  const rows = periods.map((period) => {
    const count = setsIn(sets, period).length;
    return { label: period.label, value: count, text: count ? plural(count, "set") : "No sets" };
  });
  const table = chartTable("View as table", [periodHeading(kind), "Sets"], [...rows].reverse().map((r) => [r.label, r.text]));
  return statCard("Sets", `Per ${word}`, columnChart({ label: `Sets per ${word}`, rows, xLabels: periodAxis(periods), table }));
}

// This period's tile, with the one before it for comparison.
function periodTile(value, label, previous, names) {
  return statTile(value, `${label} ${names.now} · ${previous} ${names.prev}`);
}

function exerciseRangeHtml(summary) {
  const { sets, unit, weighted } = summary;
  const kind = exerciseStatsPeriod;
  const names = STAT_PERIODS[kind];
  const periods = statPeriods(kind, sets);
  const shown = sets.filter((s) => s.day >= periods[0].start);
  const nowSets = setsIn(sets, periodAt(kind, 0));
  const prevSets = setsIn(sets, periodAt(kind, 1));
  const sessionCount = (list) => new Set(list.map((s) => s.day)).size;
  const heaviest = (list) => {
    const top = bestBy(list.filter((s) => s.load !== null), "load");
    return top ? `${fmtNumber(top.load)} ${unit}` : "–";
  };
  const strongest = (list) => {
    const top = bestBy(list.filter((s) => s.e1rm !== null), "e1rm");
    return top ? `${fmtNumber(top.e1rm)} ${unit}` : "–";
  };
  const mostReps = (list) => (list.length ? bestBy(list, "best").best : "–");
  const tiles = `
    ${periodTile(sessionCount(nowSets), "Sessions", sessionCount(prevSets), names)}
    ${periodTile(nowSets.length, "Sets", prevSets.length, names)}
    ${
      weighted
        ? `${periodTile(heaviest(nowSets), "Heaviest", heaviest(prevSets), names)}
           ${periodTile(strongest(nowSets), "Est. 1RM", strongest(prevSets), names)}`
        : periodTile(mostReps(nowSets), "Most reps", mostReps(prevSets), names)
    }`;

  if (!shown.length) return `<div class="stats">${tiles}</div><div class="empty">No sets in these ${names.word}s.</div>`;
  const sessions = groupByDay(shown);
  const recent = sessions.slice(-10).reverse();
  const sessionRows = recent.map(([day, list]) => {
    const key = weighted ? "e1rm" : "best";
    const top = bestBy(list.filter((s) => s[key] !== null), key) || list[0];
    return [shortDay(day), top.text, list.length];
  });
  return `
    <div class="stats">${tiles}</div>
    ${strengthCardHtml(periods, shown, kind, summary)}
    ${setsCardHtml(periods, shown, kind)}
    ${statCard("Recent sessions", sessions.length > 10 ? "Latest 10, with each day's best set" : "With each day's best set", `<div class="chart-table"><table>
        <thead><tr><th scope="col">Day</th><th scope="col">Best set</th><th scope="col">Sets</th></tr></thead>
        <tbody>${sessionRows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody>
      </table></div>`)}`;
}

/* ---------- holds and assisted moves ---------- */

// Weights in whichever unit the person mostly adds (or is helped) in.
function commonUnit(sets) {
  const weighted = sets.filter((s) => s.weight !== null);
  return weighted.filter((s) => s.unit === "kg").length > weighted.length / 2 ? "kg" : "lb";
}
const inUnit = (s, unit) => (s.weight === null ? null : s.unit === unit ? s.weight : unit === "lb" ? s.weight * LB_PER_KG : s.weight / LB_PER_KG);

function holdSummary(logged) {
  const held = logged.filter((s) => s.style === "hold");
  const unit = commonUnit(held);
  return { unit, sets: held.map((s) => ({ day: s.day, sec: s.durationSec, load: inUnit(s, unit), text: setText(s) })) };
}

function assistedSummary(logged) {
  const done = logged.filter((s) => s.style === "assisted");
  const unit = commonUnit(done);
  return { unit, sets: done.map((s) => ({ day: s.day, help: inUnit(s, unit) ?? 0, reps: s.reps ?? Math.min(s.repsLeft, s.repsRight), text: setText(s) })) };
}

// The least help that got at least one rep; at the same help, the most reps.
const leastHelp = (sets) => sets.filter((s) => s.reps > 0)
  .reduce((b, s) => (!b || s.help < b.help || (s.help === b.help && s.reps > b.reps) ? s : b), null);
const timeHeld = (sets) => sets.reduce((t, s) => t + s.sec, 0);

function holdRecordsHtml({ sets, unit }) {
  const longest = bestBy(sets, "sec");
  const loaded = bestBy(sets.filter((s) => s.load > 0), "load");
  return `
    ${statTile(fmtCardioTime(longest.sec), `Longest hold · ${shortDay(longest.day)}`)}
    ${statTile(fmtCardioTime(timeHeld(sets)), "Time held in all")}
    ${loaded ? statTile(`${fmtNumber(loaded.load)} ${unit}`, `Most added weight · ${fmtCardioTime(loaded.sec)}`) : statTile(fmtNumber(sets.length), "Holds logged")}
    ${statTile(groupByDay(sets).length, "Days trained")}`;
}

function assistedRecordsHtml({ sets, unit }) {
  const least = leastHelp(sets);
  const most = bestBy(sets, "reps");
  return `
    ${statTile(least ? `${fmtNumber(least.help)} ${unit}` : "–", least ? `Least help · × ${least.reps}, ${shortDay(least.day)}` : "Least help")}
    ${statTile(most.reps, `Most reps in a set · ${shortDay(most.day)}`)}
    ${statTile(fmtNumber(sets.length), "Sets logged")}
    ${statTile(groupByDay(sets).length, "Days trained")}`;
}

// The shared "over time" view: tiles, a line of each period's best, sets per period, recent days.
function bestOverTimeHtml(sets, { tiles, best, value, text, title, note }) {
  const kind = exerciseStatsPeriod;
  const names = STAT_PERIODS[kind];
  const periods = statPeriods(kind, sets);
  const shown = sets.filter((s) => s.day >= periods[0].start);
  const now = setsIn(sets, periodAt(kind, 0));
  const prev = setsIn(sets, periodAt(kind, 1));
  const head = `<div class="stats">
    ${periodTile(new Set(now.map((s) => s.day)).size, "Sessions", new Set(prev.map((s) => s.day)).size, names)}
    ${periodTile(now.length, "Sets", prev.length, names)}
    ${tiles.map(([label, of]) => periodTile(of(now), label, of(prev), names)).join("")}</div>`;
  if (!shown.length) return `${head}<div class="empty">No sets in these ${names.word}s.</div>`;
  const points = periods.map((period, i) => ({ period, i, set: best(setsIn(sets, period)) })).filter((x) => x.set);
  const table = chartTable("View as table", [periodHeading(kind), "Best set"], [...points].reverse().map(({ period, set }) => [period.label, set.text]));
  const chart = points.length ? statCard(title, note, lineChart({
    label: `${title} by ${names.word}`,
    rows: points.map(({ period, i, set }) => ({ x: i / Math.max(periods.length - 1, 1), value: value(set), label: `${period.label} · ${set.text}`, text: text(set) })),
    xLabels: periodAxis(periods), table,
  })) : "";
  const days = groupByDay(shown).slice(-10).reverse();
  return `${head}${chart}${setsCardHtml(periods, shown, kind)}
    ${statCard("Recent sessions", "With each day's best set", `<div class="chart-table"><table>
      <thead><tr><th scope="col">Day</th><th scope="col">Best set</th><th scope="col">Sets</th></tr></thead>
      <tbody>${days.map(([day, list]) => `<tr><td>${esc(shortDay(day))}</td><td>${esc((best(list) || list[0]).text)}</td><td>${list.length}</td></tr>`).join("")}</tbody>
    </table></div>`)}`;
}

const holdRangeHtml = ({ sets }) => bestOverTimeHtml(sets, {
  tiles: [["Longest", (l) => (l.length ? fmtCardioTime(bestBy(l, "sec").sec) : "–")], ["Time held", (l) => (l.length ? fmtCardioTime(timeHeld(l)) : "–")]],
  best: (l) => bestBy(l, "sec"), value: (s) => s.sec, text: (s) => fmtCardioTime(s.sec), title: "Longest hold", note: "In seconds",
});

const assistedRangeHtml = ({ sets, unit }) => bestOverTimeHtml(sets, {
  tiles: [["Least help", (l) => { const b = leastHelp(l); return b ? `${fmtNumber(b.help)} ${unit}` : "–"; }], ["Most reps", (l) => (l.length ? bestBy(l, "reps").reps : "–")]],
  best: leastHelp, value: (s) => s.help, text: (s) => `${fmtNumber(s.help)} ${unit} help`, title: "Least help", note: `In ${unit}. Lower is better.`,
});

/* ---------- bodyweight reps ---------- */

function repsRecordsHtml({ sets, unit }) {
  const most = bestBy(sets, "best");
  const loaded = bestBy(sets.filter((s) => s.load > 0), "load");
  return `
    ${statTile(most.best, `Most reps in a set · ${shortDay(most.day)}`)}
    ${statTile(fmtNumber(sets.reduce((t, s) => t + s.best, 0)), "Reps in all")}
    ${loaded ? statTile(`${fmtNumber(loaded.load)} ${unit}`, `Most added weight · × ${loaded.repsText}`) : statTile(fmtNumber(sets.length), "Sets logged")}
    ${statTile(groupByDay(sets).length, "Days trained")}`;
}

/* ---------- one cardio exercise ---------- */

// Every cardio entry, with distances in whichever unit (mi, m or km) the person mostly uses.
function cardioSummary(logged) {
  const entries = logged.filter((s) => s.durationSec != null && s.style !== "hold");
  const counts = { mi: 0, m: 0, km: 0 };
  for (const s of entries) if (s.distanceUnit) counts[s.distanceUnit]++;
  const unit = Object.keys(counts).reduce((a, b) => (counts[b] > counts[a] ? b : a), "mi");
  const sets = entries.map((s) => {
    const dist = s.distance == null ? null : (s.distance * METERS[s.distanceUnit]) / METERS[unit];
    return { day: s.day, sec: s.durationSec, dist, pace: dist ? s.durationSec / dist : null, text: setText(s) };
  });
  return { sets, unit, distanced: sets.some((s) => s.dist) };
}

const fmtDist = (d, unit) => (unit === "m" ? `${fmtNumber(d)} m` : `${Number(d.toFixed(d < 10 ? 2 : 1))} ${unit}`);
// Pace per mile or km; per 500 m for meters (the rowing standard).
const paceSpan = (unit) => (unit === "m" ? 500 : 1);
const paceLabel = (unit) => (unit === "m" ? "500m" : unit);
const fmtPace = (secPer, unit) => `${fmtCardioTime(Math.round(secPer * paceSpan(unit)))} /${paceLabel(unit)}`;
const lowestBy = (sets, key) => sets.reduce((a, b) => (b[key] != null && b[key] < (a?.[key] ?? Infinity) ? b : a), null);

function cardioRecordsHtml({ sets, unit, distanced }) {
  const longest = bestBy(sets, "sec");
  const farthest = bestBy(sets.filter((s) => s.dist), "dist");
  const fastest = lowestBy(sets, "pace");
  const days = new Set(sets.map((s) => s.day)).size;
  return `
    ${statTile(fmtCardioTime(longest.sec), `Longest session \u00b7 ${shortDay(longest.day)}`)}
    ${distanced ? statTile(fmtDist(farthest.dist, unit), `Farthest \u00b7 ${shortDay(farthest.day)}`) : statTile(plural(sets.length, "session"), "Logged")}
    ${distanced ? statTile(fmtPace(fastest.pace, unit), `Best pace \u00b7 ${shortDay(fastest.day)}`) : ""}
    ${statTile(days, "Days trained")}`;
}

function cardioRangeHtml(summary) {
  const { sets, unit, distanced } = summary;
  const kind = exerciseStatsPeriod;
  const names = STAT_PERIODS[kind];
  const periods = statPeriods(kind, sets);
  const shown = sets.filter((s) => s.day >= periods[0].start);
  const nowSets = setsIn(sets, periodAt(kind, 0));
  const prevSets = setsIn(sets, periodAt(kind, 1));
  const sessions = (list) => new Set(list.map((s) => s.day)).size;
  const time = (list) => (list.length ? fmtCardioTime(list.reduce((t, s) => t + s.sec, 0)) : "0:00");
  const dist = (list) => fmtDist(list.reduce((t, s) => t + (s.dist || 0), 0), unit);
  const tiles = `
    ${periodTile(sessions(nowSets), "Sessions", sessions(prevSets), names)}
    ${periodTile(time(nowSets), "Time", time(prevSets), names)}
    ${distanced ? periodTile(dist(nowSets), "Distance", dist(prevSets), names) : ""}`;
  if (!shown.length) return `<div class="stats">${tiles}</div><div class="empty">Nothing logged in these ${names.word}s.</div>`;

  const word = names.word;
  const timeRows = periods.map((period) => {
    const sec = setsIn(shown, period).reduce((t, s) => t + s.sec, 0);
    return { label: period.label, value: Math.round(sec / 60), text: sec ? fmtCardioTime(sec) : "Nothing logged" };
  });
  const timeCard = statCard("Time", `Minutes per ${word}`, columnChart({
    label: `Minutes per ${word}`, rows: timeRows, xLabels: periodAxis(periods),
    table: chartTable("View as table", [periodHeading(kind), "Time"], [...timeRows].reverse().map((r) => [r.label, r.text])),
  }));

  let paceCard = "";
  const pacePoints = periods
    .map((period, i) => ({ period, i, s: lowestBy(setsIn(shown, period), "pace") }))
    .filter((p) => p.s);
  if (pacePoints.length) {
    const rows = pacePoints.map(({ period, i, s }) => ({
      x: i / Math.max(periods.length - 1, 1), value: Number(((s.pace * paceSpan(unit)) / 60).toFixed(2)),
      label: `${period.label} \u00b7 ${s.text}`, text: fmtPace(s.pace, unit),
    }));
    paceCard = statCard("Pace", `Best each ${word}, in minutes per ${unit === "m" ? "500 m" : unit}. Lower is faster.`, lineChart({
      label: `Best pace by ${word}`, rows, xLabels: periodAxis(periods),
      table: chartTable("View as table", [periodHeading(kind), "Best pace"], [...pacePoints].reverse().map(({ period, s }) => [period.label, fmtPace(s.pace, unit)])),
    }));
  }

  const recent = [...shown].reverse().slice(0, 10);
  return `
    <div class="stats">${tiles}</div>
    ${timeCard}
    ${paceCard}
    ${statCard("Recent sessions", shown.length > 10 ? "Latest 10" : "", `<div class="chart-table"><table>
        <thead><tr><th scope="col">Day</th><th scope="col">Time</th><th scope="col">Distance</th><th scope="col">Pace</th></tr></thead>
        <tbody>${recent.map((s) => `<tr><td>${esc(shortDay(s.day))}</td><td>${esc(fmtCardioTime(s.sec))}</td><td>${s.dist ? esc(fmtDist(s.dist, unit)) : "\u2013"}</td><td>${s.pace ? esc(fmtPace(s.pace, unit)) : "\u2013"}</td></tr>`).join("")}</tbody>
      </table></div>`)}`;
}

// The summary and the two views for this exercise, by how it's logged.
function statsKit(x) {
  if (x.kind === "cardio") return { summary: cardioSummary(detail.sets), records: cardioRecordsHtml, range: cardioRangeHtml };
  const measure = measureOf(x);
  if (measure === "hold") return { summary: holdSummary(detail.sets), records: holdRecordsHtml, range: holdRangeHtml };
  if (measure === "assisted") return { summary: assistedSummary(detail.sets), records: assistedRecordsHtml, range: assistedRangeHtml };
  const summary = exerciseSummary(detail.sets);
  // Bodyweight reps are about reps, even with some weight added now and then: no 1RM.
  if (measure === "reps") return { summary: { ...summary, weighted: false }, records: repsRecordsHtml, range: exerciseRangeHtml };
  return { summary, records: exerciseRecordsHtml, range: exerciseRangeHtml };
}

function drawExerciseStats() {
  const { exercise: x } = detail;
  const { summary, records, range } = statsKit(x);
  const sub = [x.equipment, x.muscle].filter(Boolean).join(" · ");
  app.innerHTML = `
    ${topbar("", { back: `#/exercise/${x.id}` })}
    <header class="hdr">
      <div class="eyebrow">Exercise Stats</div>
      <h1>${esc(x.name)}</h1>
      ${sub ? `<div class="sub">${esc(sub)}</div>` : ""}
    </header>
    ${
      summary.sets.length
        ? `<h2 class="section">All time</h2>
           <div class="stats">${records(summary)}</div>
           <h2 class="section">Over time</h2>
           <div class="tabs range-picker" role="radiogroup" aria-label="Group by">
             ${Object.entries(STAT_PERIODS).map(([id, x]) => `<button role="radio" data-act="exercise-period" data-period="${id}" aria-checked="${id === exerciseStatsPeriod}" class="${id === exerciseStatsPeriod ? "active" : ""}">${x.tab}</button>`).join("")}
           </div>
           <div id="stats-body">${range(summary)}</div>`
        : emptyHero(x.kind === "cardio" ? "Log a session to see stats for this exercise." : "Log a set to see stats for this exercise.", "ember-curious")
    }`;
  if (summary.sets.length && measureOf(x) === "weight") emberExplainStats(); // Ember's note is about 1RM
}

function setExerciseStatsPeriod(kind) {
  exerciseStatsPeriod = kind;
  for (const b of document.querySelectorAll(".range-picker button")) {
    const on = b.dataset.period === kind;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", on);
  }
  clearChartTip();
  const { summary, range } = statsKit(detail.exercise);
  $("#stats-body").innerHTML = range(summary);
  animateIn($("#stats-body"));
}
