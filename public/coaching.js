/* ---------- the flames coach you ----------
   Tap a flame's head and it leads the conversation: it opens with something true about how you're doing, then offers a few
   things to look into. You answer by tapping. There's no typing and no AI call: every line is worked out here from your own logs,
   so it costs nothing and never says anything it can't back up. */

const CO = {
  today: () => localKey(new Date()),
  back: (n) => addDay(localKey(new Date()), -n),
  last: (n) => Array.from({ length: n }, (_, i) => addDay(localKey(new Date()), -i)), // today first
  plural: (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`,
  pick: (list) => list[Math.floor(Math.random() * list.length)],
  ago: (day) => {
    const n = Math.round((keyToDate(CO.today()) - keyToDate(day)) / 864e5);
    return n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`;
  },
  cap: (s) => s.charAt(0).toUpperCase() + s.slice(1),
  async library() { if (!exercises?.length) { try { await loadLibrary(); } catch { /* offline */ } } return exercises || []; },
  // The three things a day is judged on (a coin lights with two of them).
  things(day, p) {
    const f = p.feats[day] || "";
    return { workout: p.days.has(day) || f.includes("g"), food: f.includes("m"), brain: f.includes("b") };
  },
  async progress() {
    const r = await api("progress");
    return { days: new Set(r.days), feats: r.feats || {}, rest: new Set(r.rest?.days || []) };
  },
};
const coThingCount = (t) => (t.workout ? 1 : 0) + (t.food ? 1 : 0) + (t.brain ? 1 : 0);

// A coach: who they are, how they open, and the topics they can lead. A topic's run(ctx, h) says things and may show a card.
const COACHES = {
  /* Torch: the whole picture. */
  torch: {
    role: "Squad captain",
    async load() {
      const p = await CO.progress();
      await CO.library();
      return { p, streak: game?.streak ?? 0, quests: game?.today?.quests || [] };
    },
    topics: [
      { id: "week", label: "How's my week?", run({ p }, h) {
        const days = CO.last(7);
        const n = (k) => days.filter((d) => CO.things(d, p)[k]).length;
        const coins = days.filter((d) => coThingCount(CO.things(d, p)) >= 2).length;
        h.card("Last 7 days", [["Coins lit", `${coins} / 7`, coins / 7], ["Workouts", `${n("workout")} days`, n("workout") / 7], ["Food logs", `${n("food")} days`, n("food") / 7], ["Brain breaks", `${n("brain")} days`, n("brain") / 7]]);
        return coins >= 5 ? ["Look at that. You're showing up almost every day.", "Keep this rhythm and the streak takes care of itself."]
          : coins >= 3 ? ["Good week so far. A coin needs just two of the three, so you're closer than it feels."]
          : ["A quiet one, and that's okay. Two of the three lights a coin: a workout, a food log or a brain break.", "Pick the easiest two today and the week turns around."];
      } },
      { id: "streak", label: "My streak", run({ streak }, h) {
        const next = [3, 7, 14, 21, 30, 50, 75, 100, 150, 200, 365].find((m) => m > streak);
        if (!streak) return ["No streak running yet. Today is the perfect day to start one.", "Two of the three things lights today's coin, and that starts it."];
        h.card("Streak", [["Current", CO.plural(streak, "day")], ...(next ? [[`Next stop: ${next}`, `${next - streak} to go`, streak / next]] : [])]);
        return [next ? `${CO.plural(next - streak, "more day")} to ${next}. I'll be right here for every one.` : "You're past every milestone I keep. Legend."];
      } },
      { id: "today", label: "What should I do today?", run({ p, quests }, h) {
        const t = CO.things(CO.today(), p);
        const need = Math.max(0, 2 - coThingCount(t));
        const todo = [!t.workout && "a workout", !t.food && "a food log", !t.brain && "a brain break"].filter(Boolean);
        if (!need) return ["Today's coin is already lit. Nice work!", todo.length ? `Want extra credit? ${CO.cap(todo[0])} would make it a perfect day.` : "And you did all three. Perfect day."];
        const open = quests.filter((q) => !q.done).slice(0, 2).map((q) => q.title);
        return [`You need ${need === 2 ? "two more things" : "one more thing"} for today's coin: ${todo.join(", ")}.`, open.length ? `The quickest wins on your list: ${open.join(" and ")}.` : "Pick whichever feels easiest and go."];
      }, go: ["#/quests", "Open daily quests"] },
      { id: "weak", label: "Where am I slipping?", run({ p }, h) {
        const days = CO.last(14);
        const n = { workout: 0, food: 0, brain: 0 };
        for (const d of days) { const t = CO.things(d, p); for (const k in n) if (t[k]) n[k]++; }
        const [low] = Object.entries(n).sort((a, b) => a[1] - b[1]);
        const names = { workout: "Workouts", food: "Food logs", brain: "Brain breaks" };
        h.card("Last 14 days", Object.entries(n).map(([k, v]) => [names[k], `${v} days`, v / 14]));
        const tips = { workout: "Even a short session counts. Ten minutes beats zero.", food: "Logging one meal is enough. Sizzle can help you make it quick.", brain: "A 4×4 Sudoku takes about two minutes. Ember has you covered." };
        return [`${names[low[0]]} are the one to nudge: ${low[1]} of 14 days.`, tips[low[0]]];
      } },
    ],
  },

  /* Blaze: strength training. */
  blaze: {
    role: "Training coach",
    async load() {
      const [p, focus, lib] = await Promise.all([CO.progress(), api(`focus?days=30&today=${CO.today()}`).catch(() => null), CO.library()]);
      return { p, focus, lib, plan: typeof activePlan === "function" ? activePlan() : null };
    },
    topics: [
      { id: "train", label: "How's my training?", run({ p, focus }, h) {
        const w = CO.last(7).filter((d) => p.days.has(d)).length, m = CO.last(30).filter((d) => p.days.has(d)).length;
        const prev = CO.last(60).slice(30).filter((d) => p.days.has(d)).length;
        const groups = (focus?.groups || []).filter((g) => g.sets);
        h.card("Training days", [["This week", `${w}`, w / 7], ["Last 30 days", `${m}`, m / 30], ["The 30 before", `${prev}`, prev / 30]]);
        const lines = [m > prev ? "You're training more often than the month before. That's the trend I like." : m < prev ? "A little less often than last month. No guilt, let's find a rhythm that sticks." : "Steady as ever compared to last month."];
        if (groups.length) lines.push(`Most of your work has gone to ${groups.sort((a, b) => b.sets - a.sets)[0].group.toLowerCase()}.`);
        return lines;
      } },
      { id: "neglect", label: "What am I neglecting?", run({ focus }, h) {
        const groups = focus?.groups || [];
        const total = groups.reduce((t, g) => t + g.sets, 0);
        if (!total) return ["I don't have sets to look at yet. Log a workout and I'll tell you what's lagging."];
        const sorted = [...groups].sort((a, b) => a.sets - b.sets);
        h.card("Sets, last 30 days", groups.slice().sort((a, b) => b.sets - a.sets).map((g) => [g.group, `${g.sets}`, g.sets / Math.max(...groups.map((x) => x.sets))]));
        const low = sorted.filter((g) => g.sets < total / groups.length / 2).slice(0, 2);
        if (!low.length) return ["Nothing is falling behind. Your work is spread nicely across the body."];
        return [`${low.map((g) => g.group).join(" and ")} ${low.length > 1 ? "are" : "is"} getting the least: ${low.map((g) => `${g.sets} ${g.sets === 1 ? "set" : "sets"}`).join(" and ")}.`, low[0].lastDay ? `Last time you trained ${low[0].group.toLowerCase()} was ${CO.ago(low[0].lastDay)}.` : `You haven't trained ${low[0].group.toLowerCase()} in the last 30 days.`, "Adding two or three sets there next session would even things out."];
      } },
      { id: "lifts", label: "Where am I getting stronger?", async run({ lib }, h) {
        const mine = lib.filter((x) => x.kind !== "cardio" && x.recentDays).sort((a, b) => b.recentDays.split(",").length - a.recentDays.split(",").length).slice(0, 3);
        if (!mine.length) return ["Log a few sets and I'll track your heaviest lift and your estimated 1RM for each exercise."];
        const rows = [], notes = [];
        for (const x of mine) {
          try {
            const { sets } = await api(`exercises/${x.id}`);
            const real = sets.filter((s) => s.weight > 0 && s.reps > 0 && !s.durationSec);
            if (!real.length) continue;
            const best = (list) => list.length ? Math.max(...list.map((s) => e1rm(toLb(s.weight, s.unit), s.reps))) : 0;
            const heavy = real.reduce((a, s) => toLb(s.weight, s.unit) > toLb(a.weight, a.unit) ? s : a);
            const cutoff = CO.back(28);
            const recent = best(real.filter((s) => s.day >= cutoff)), before = best(real.filter((s) => s.day < cutoff));
            rows.push([x.name, `${fmtWeightNum(heavy.weight)} ${heavy.unit} × ${heavy.reps}`, best(real) / (best(real) || 1)]);
            if (before && recent > before * 1.01) notes.push(`${x.name} is up: your est. 1RM beat the 28 days before.`);
          } catch { /* skip this one */ }
        }
        if (!rows.length) return ["Those exercises don't have weighted sets yet. Log some and I'll follow your progress."];
        h.card("Heaviest set", rows.map(([a, b]) => [a, b]));
        return notes.length ? [...notes.slice(0, 2), "That's real progress. Keep pushing."] : ["Holding steady lately. Try one more rep or a small weight jump on your first exercise this week."];
      } },
      { id: "plan", label: "Am I on plan?", run({ p, plan }, h) {
        if (!plan?.days?.length) return ["You don't have a plan yet. I can build one with you in a couple of minutes."];
        const planned = CO.last(7).filter((d) => d !== CO.today() && plan.days.some((x) => x.weekday === keyToDate(d).getDay()));
        const hit = planned.filter((d) => p.days.has(d)).length;
        const next = Array.from({ length: 7 }, (_, i) => addDay(CO.today(), i)).map((d) => ({ d, x: plan.days.find((x) => x.weekday === keyToDate(d).getDay()) })).find((o) => o.x && !(o.d === CO.today() && p.days.has(o.d)));
        h.card("Plan, last 7 days", [["Planned days done", `${hit} / ${planned.length}`, planned.length ? hit / planned.length : 0]]);
        const lines = [planned.length ? (hit === planned.length ? "You hit every planned day. Perfect." : `You made ${hit} of ${planned.length} planned days.`) : "No planned days came up this week so far."];
        if (next) lines.push(next.d === CO.today() ? `Today is ${next.x.name}. Ready when you are.` : `Next up is ${next.x.name} on ${keyToDate(next.d).toLocaleDateString("en-US", { weekday: "long" })}.`);
        return lines;
      }, go: ["#/workouts", "Open workouts"] },
    ],
  },

  /* Sizzle: food. */
  sizzle: {
    role: "Nutrition coach",
    async load() {
      const [n, g] = await Promise.all([
        api(`nutrition?from=${CO.back(6)}&to=${CO.today()}`).catch(() => ({ meals: [], foods: [] })),
        api("goals").catch(() => ({ goals: {} })),
      ]);
      const byDay = {};
      for (const m of n.meals) { const d = (byDay[m.day] ||= { kcal: 0, protein: 0, meals: new Set() }); d.kcal += m.kcal || 0; d.protein += m.protein || 0; d.meals.add(m.meal); }
      return { n, goals: g.goals || {}, byDay, logged: Object.keys(byDay).sort() };
    },
    topics: [
      { id: "eat", label: "How's my eating?", run({ goals, byDay, logged }, h) {
        if (!logged.length) return ["Log a meal and I'll tell you how it's going. Breakfast, a snack, anything."];
        const avg = Math.round(logged.reduce((t, d) => t + byDay[d].kcal, 0) / logged.length);
        const rows = [["Days logged", `${logged.length} / 7`, logged.length / 7], ["Average a day", `${avg.toLocaleString("en-US")} kcal`, goals.kcal ? avg / goals.kcal : undefined]];
        if (goals.kcal) rows.push(["Your goal", `${goals.kcal.toLocaleString("en-US")} kcal`]);
        h.card("Last 7 days", rows);
        if (!goals.kcal) return ["You haven't set a calorie goal, so I can't say if that's on target. Set one in your goals and I'll compare."];
        const diff = Math.round(((avg - goals.kcal) / goals.kcal) * 100);
        return Math.abs(diff) <= 8 ? ["Right on target. That's dialed in."] : diff > 0 ? [`You're running about ${diff}% over your goal on the days you log.`, "If that's not the plan, trimming a snack or a portion is plenty."] : [`You're about ${-diff}% under your goal on the days you log.`, "Under-eating makes training harder. A good snack could close the gap."];
      } },
      { id: "protein", label: "Protein check", run({ goals, byDay, logged }, h) {
        if (!logged.length) return ["No meals yet this week, so nothing to check. Log one and I'll count the protein."];
        const avg = Math.round(logged.reduce((t, d) => t + byDay[d].protein, 0) / logged.length);
        if (!goals.protein) { h.card("Protein", [["Average a day", `${avg} g`]]); return ["Set a protein goal and I'll tell you how many days you hit it."]; }
        const hit = logged.filter((d) => byDay[d].protein >= goals.protein * 0.9).length;
        h.card("Protein", [["Average a day", `${avg} g`, avg / goals.protein], ["Your goal", `${goals.protein} g`], ["Days near goal", `${hit} / ${logged.length}`, hit / logged.length]]);
        return avg >= goals.protein * 0.9 ? ["You're getting enough protein. Your muscles say thank you."] : [`You're about ${goals.protein - avg} g short on a typical day.`, "A Greek yogurt, eggs or a scoop of protein covers most of that."];
      } },
      { id: "foods", label: "What do I eat most?", run({ n }, h) {
        if (!n.foods.length) return ["Nothing logged this week, so I can't see your favorites yet."];
        h.card("Top foods this week", n.foods.map((f) => [f.name, f.times > 1 ? `${f.times}× · ${Math.round(f.kcal)} kcal` : `${Math.round(f.kcal)} kcal`]));
        return [`${n.foods[0].name} is your biggest source of calories.`, "Variety is good, so mix in something new when you can."];
      } },
      { id: "rhythm", label: "How's my meal rhythm?", run({ byDay, logged }, h) {
        if (!logged.length) return ["Log a few days and I'll show you which meals you tend to skip."];
        const count = {};
        for (const d of logged) for (const m of byDay[d].meals) count[m] = (count[m] || 0) + 1;
        const rows = Object.entries(count).sort((a, b) => b[1] - a[1]).map(([m, c]) => [CO.cap(m), `${c} / ${logged.length} days`, c / logged.length]);
        h.card("Meals logged", rows);
        const weak = rows.at(-1);
        return rows.length > 1 && weak ? [`${weak[0]} is the one that goes missing most. Logging it, even roughly, fills in the picture.`] : ["You're logging in one chunk a day. Spreading it out helps energy stay steady."];
      } },
    ],
  },

  /* Spark: cardio. */
  spark: {
    role: "Cardio coach",
    async load() {
      const lib = (await CO.library()).filter((x) => x.kind === "cardio");
      const mon = typeof mondayKey === "function" ? mondayKey() : CO.back(6);
      const [now, since] = await Promise.all([
        api(`coach/cardio?week=${mon}`).catch(() => ({ minutes: 0 })),
        api(`coach/cardio?week=${addDay(mon, -7)}`).catch(() => ({ minutes: 0 })),
      ]);
      const wkGoal = (coachProfile?.cardioGoalMin || 0) || 0;
      const days = new Set();
      for (const x of lib) for (const d of (x.recentDays || "").split(",")) if (d) days.add(d);
      return { lib, week: now.minutes, last: Math.max(0, since.minutes - now.minutes), goal: wkGoal, days };
    },
    topics: [
      { id: "goal", label: "Am I hitting my goal?", run({ week, goal }, h) {
        if (!goal) { h.card("This week", [["Minutes", `${week}`]]); return ["You haven't set a weekly cardio goal. Let's pick one: 90 to 150 minutes a week is a solid target for most people."]; }
        h.card("Weekly goal", [["This week", `${week} min`, week / goal], ["Goal", `${goal} min`]]);
        if (week >= goal) return ["Goal smashed. Anything extra is a bonus for your heart."];
        const left = goal - week, days = Math.max(1, 7 - ((new Date().getDay() + 6) % 7));
        return [`${left} minutes to go, and ${CO.plural(days, "day")} left in the week.`, `That's about ${Math.max(5, Math.ceil(left / days / 5) * 5)} minutes a day. Totally doable!`];
      } },
      { id: "trend", label: "This week vs last week", run({ week, last }, h) {
        h.card("Minutes", [["This week", `${week}`, Math.max(week, last) ? week / Math.max(week, last) : 0], ["Last week", `${last}`, Math.max(week, last) ? last / Math.max(week, last) : 0]]);
        if (!week && !last) return ["Nothing in either week. Let's change that with an easy 10 minutes."];
        return week >= last ? ["You're ahead of last week. Momentum!"] : [`You're ${last - week} minutes behind last week's pace, with time left to catch up.`];
      } },
      { id: "consistent", label: "How consistent am I?", run({ days }, h) {
        const a = CO.last(7).filter((d) => days.has(d)).length, b = CO.last(14).slice(7).filter((d) => days.has(d)).length;
        h.card("Active days", [["Last 7 days", `${a}`, a / 7], ["The 7 before", `${b}`, b / 7]]);
        return a >= 4 ? ["Four or more active days is excellent. Your heart loves a steady rhythm."] : a >= 2 ? ["Two or three days is a good base. One more day a week makes a real difference."] : ["Short, frequent sessions beat one big one. Try 10 minutes on three days."];
      } },
      { id: "next", label: "What should I do next?", run({ lib }, h) {
        const used = lib.filter((x) => x.lastDay);
        if (!used.length) return ["Pick any activity you enjoy, because the best cardio is the kind you'll actually do."];
        const stale = used.sort((a, b) => a.lastDay.localeCompare(b.lastDay))[0];
        const fav = used.slice().sort((a, b) => (b.dayCount || 0) - (a.dayCount || 0))[0];
        h.card("From your activities", [["Your favorite", `${fav.name}`], ["Haven't done in a while", `${stale.name} · ${CO.ago(stale.lastDay)}`]]);
        return [stale.id === fav.id ? `${fav.name} is your go-to. Keep it fresh by trying something new too.` : `Try ${stale.name} next. It's been ${CO.ago(stale.lastDay)} and mixing it up keeps things fun.`];
      }, go: ["#/cardio", "Start a session"] },
    ],
  },

  /* Ember: the brain. */
  ember: {
    role: "Brain coach",
    async load() {
      const p = await CO.progress().catch(() => ({ days: new Set(), feats: {} }));
      return { p };
    },
    topics: [
      { id: "habit", label: "How's my brain habit?", run({ p }, h) {
        const n7 = CO.last(7).filter((d) => (p.feats[d] || "").includes("b")).length, n30 = CO.last(30).filter((d) => (p.feats[d] || "").includes("b")).length;
        h.card("Brain break days", [["Last 7 days", `${n7}`, n7 / 7], ["Last 30 days", `${n30}`, n30 / 30]]);
        return n7 >= 4 ? ["That's a real habit. Keep the streak of curiosity going."] : n7 ? ["Good start. Aim for a break on one more day this week."] : ["Try one game today. A single Sudoku or Memory round counts."];
      } },
      { id: "best", label: "My best scores", run(_, h) {
        const rows = [];
        if (sudokuStats?.best) rows.push(["Sudoku top score", sudokuStats.best.toLocaleString("en-US")]);
        if (acStats.merge?.best) rows.push(["Heat Merge best", acStats.merge.best.toLocaleString("en-US")]);
        const mem = Math.max(0, ...Object.values(memStats?.best || {}));
        if (mem) rows.push(["Memory Match best", mem.toLocaleString("en-US")]);
        if (acStats.scramble?.score) rows.push(["Word Scramble", `Level ${acStats.scramble.level || 1} · ${acStats.scramble.score.toLocaleString("en-US")} pts`]);
        if (!rows.length) return ["No scores yet. Play a round of anything and I'll start keeping track."];
        h.card("Personal bests", rows);
        return ["Those are yours to beat. Every round is a chance to push them."];
      } },
      { id: "play", label: "Which game should I play?", run(_, h) {
        const plays = [["Sudoku", sudokuStats?.completed || 0, "sudoku"], ["Memory Match", memStats?.cleared || 0, "memory"], ["Heat Merge", acStats.merge?.plays || 0, "merge"], ["Word Scramble", acStats.scramble?.plays || 0, "scramble"]];
        const rare = plays.slice().sort((a, b) => a[1] - b[1])[0], top = plays.slice().sort((a, b) => b[1] - a[1])[0];
        h.card("Rounds played", plays.map(([n, c]) => [n, `${c}`, top[1] ? c / top[1] : 0]));
        return rare[1] === top[1] ? ["You're evenly spread. Pick whichever sounds fun!"] : [`You play ${top[0]} the most, but ${rare[0]} has barely seen you.`, "Different games stretch different parts of your brain, so give it a go."];
      }, go: ["#/brain", "Open the Academy"] },
      { id: "why", label: "Why does it matter?", run(_, h) {
        return ["Training your head helps you focus and stay sharp, and that helps in the gym too.", "Short, regular practice beats long, rare sessions. Two minutes a day is plenty."];
      } },
    ],
  },
};

// How each flame says hello: friendly and in character, nothing about your numbers yet.
const COACH_HELLO = {
  torch: ["Hey champ! Good to see you. What's on your mind?", "There you are! Captain's ready whenever you are.", "Hey, you! Let's light it up. What do you want to talk about?"],
  blaze: ["Hey! Good to see you. Ready to talk training?", "What's up! Let's build something great today.", "Yo! Blaze here. What are we working on?"],
  sizzle: ["Hi there! The kitchen's warm and I'm all ears. What shall we talk about?", "Hey you! Hungry for some tips?", "Hello, hello! Pull up a stool. What's cooking?"],
  spark: ["Hey hey! Ready to move? I've got energy to spare!", "There you are! Let's get that heart going. What's up?", "Hi! Spark here, all warmed up. What do you want to chat about?"],
  ember: ["Hello! Class is in session, and you're right on time.", "Oh, hi! I was just thinking about brains. What's on your mind?", "Welcome back, curious one! What shall we explore?"],
};
const COACH_THANKS = {
  torch: ["Anytime, champ. I'm always in your corner.", "That's what a captain is for. Keep it up!"],
  blaze: ["Anytime. Go build something today.", "You've got this. I'll be here when you're ready for more."],
  sizzle: ["Happy to help! Eat something good for me.", "Anytime! Don't forget to log that next meal."],
  spark: ["Anytime! Now go move, I believe in you.", "Whenever you're ready, I'm ready to run."],
  ember: ["Anytime! Keep that brain curious.", "Glad to help. Come play a round soon!"],
};
const COACH_BYE = {
  torch: ["Go light it up today!", "I'm right here whenever you need me.", "Proud of you. Keep that streak burning!"],
  blaze: ["Go get that session in.", "I'll be here when you need a plan.", "Train smart. Talk soon!"],
  sizzle: ["See you at the next meal!", "Eat well, I'll be cooking up tips.", "Log something tasty for me!"],
  spark: ["Go get those minutes. Catch you later!", "Keep moving, I'll cheer from here.", "Lace up soon. I'm ready when you are!"],
  ember: ["Come back and play a round soon!", "Stay curious. See you in class!", "Brains love a warm-up. Talk soon!"],
};
// After the chat closes, the flame's floating head says goodbye in a small bubble beside it.
function coachGoodbye(who) {
  const head = [...document.querySelectorAll('[data-act="squad-chat"]')].find((b) => b.dataset.who === who && b.offsetParent !== null);
  if (!head) return;
  $(".co-bye")?.remove();
  const r = head.getBoundingClientRect();
  const bub = document.createElement("div");
  bub.className = "co-bye";
  bub.dataset.who = who;
  bub.setAttribute("role", "status");
  bub.textContent = CO.pick(COACH_BYE[who] || COACH_BYE.ember);
  document.body.append(bub);
  const w = bub.offsetWidth, hgt = bub.offsetHeight;
  const left = r.left + r.width / 2 > innerWidth / 2;
  const x = left ? Math.max(8, r.left - w - 10) : Math.min(innerWidth - w - 8, r.right + 10);
  const y = Math.max(8, Math.min(innerHeight - hgt - 8, r.top + r.height / 2 - hgt / 2));
  bub.style.cssText = `left:${x}px;top:${y}px`;
  bub.classList.add(left ? "from-right" : "from-left");
  setTimeout(() => { bub.classList.add("out"); setTimeout(() => bub.remove(), 300); }, 4200);
}

// The sheet: the flame's bubbles, and a row of tappable answers.
function openCoaching(who = "ember") {
  if ($(".ec-sheet")) return;
  const c = CHATTERS[who], coach = COACHES[who] || COACHES.ember;
  const el = document.createElement("div");
  el.className = "ec-sheet";
  el.dataset.who = who;
  el.innerHTML = `<div class="ec-backdrop" data-ec="close"></div>
    <section class="ec-panel" role="dialog" aria-label="Coaching with ${c.name}">
      <header class="ec-head">${emberAvatar(who)}<span class="ec-who"><b>${c.name}</b><small><i></i>${coach.role}</small></span>
        <button type="button" class="icon-btn" data-ec="close" aria-label="Close">✕</button></header>
      <div class="ec-log" aria-live="polite"></div>
      <div class="ec-replies" role="group" aria-label="Things to ask ${c.name}"></div>
    </section>`;
  document.body.appendChild(el);
  const log = el.querySelector(".ec-log"), replies = el.querySelector(".ec-replies");
  let open = true;
  const wait = (ms) => new Promise((r) => setTimeout(r, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms));
  const toEnd = () => log.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
  // The answers row changes height (one button, then four), which squeezes the thread: keep the latest message in view.
  if (window.ResizeObserver) new ResizeObserver(() => { log.scrollTop = log.scrollHeight; }).observe(log);
  const fit = () => el.style.setProperty("--vvh", `${window.visualViewport?.height || window.innerHeight}px`);
  fit();
  window.visualViewport?.addEventListener("resize", fit);
  const close = () => { if (open) coachGoodbye(who); open = false; window.visualViewport?.removeEventListener("resize", fit); el.classList.add("out"); setTimeout(() => el.remove(), 220); };
  el.addEventListener("click", (e) => { if (e.target.closest('[data-ec="close"]')) close(); });
  el.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });

  const row = (html, mine) => { const r = document.createElement("div"); r.className = `ec-row${mine ? " me" : ""}`; r.innerHTML = mine ? html : `${emberAvatar(who)}${html}`; log.append(r); toEnd(); return r; };
  const you = (text) => row(`<div class="ec-msg">${esc(text)}</div>`, true);
  // A coach never sends more than two messages in a row: after two, they wait for a tap. A card counts as one.
  let run = 0;
  const MORE = ["Go on", "Tell me more", "And then?", "Okay, and?"];
  const more = () => new Promise((resolve) => {
    if (!open) return resolve();
    replies.innerHTML = `<button type="button" class="ec-chip go" data-more>${CO.pick(MORE)}</button>`;
    replies.classList.add("in");
    replies.onclick = (e) => {
      const b = e.target.closest("[data-more]");
      if (!b) return;
      e.stopPropagation();
      replies.onclick = null;
      replies.classList.remove("in");
      you(b.textContent);
      run = 0;
      setTimeout(resolve, 250);
    };
  });
  const turn = async () => { if (run >= 2 && open) await more(); run++; };
  // How long a person takes to type it: a beat to start, then about 24 characters a second, so a long message takes a while.
  const typingMs = (text) => Math.min(3200, 550 + text.length * 42);
  let queue = Promise.resolve();
  const enqueue = (fn) => (queue = queue.then(() => open && fn()).catch(() => {}));
  const say = (...lines) => enqueue(async () => {
    for (const line of lines.flat()) {
      if (!open) return;
      await turn();
      if (!open) return;
      const r = row(`<div class="ec-msg"><span class="ba-typing"><i></i><i></i><i></i></span></div>`);
      await wait(typingMs(line));
      if (!open) return;
      r.querySelector(".ec-msg").textContent = line;
      toEnd();
      await wait(220);
    }
  });
  // A small panel of numbers: label, value, and an optional bar.
  const cardNow = (title, rows) => enqueue(async () => {
    await turn();
    if (!open) return;
    const r = row(`<div class="ec-msg"><span class="ba-typing"><i></i><i></i><i></i></span></div>`);
    await wait(700);
    if (!open) return;
    r.querySelector(".ec-msg").outerHTML = `<div class="ec-card"><p class="ec-card-t">${esc(title)}</p>${rows.map(([label, value, pct]) => `<div class="ec-stat"><span>${esc(label)}</span><b>${esc(value)}</b>${pct == null ? "" : `<i style="--p:${Math.round(Math.max(0, Math.min(1, pct)) * 100)}%"></i>`}</div>`).join("")}</div>`;
    toEnd();
    await wait(220);
  });
  // A topic describes its graphic while it works things out; it is shown right after the coach's first line.
  let cards = [];
  const h = { say, card: (title, rows) => cards.push([title, rows]) };

  const showChips = (done, quiet = true) => {
    const list = coach.topics.filter((t) => t.id !== done);
    replies.innerHTML = list.map((t) => `<button type="button" class="ec-chip" data-topic="${t.id}">${esc(t.label)}</button>`).join("")
      + (quiet ? `<button type="button" class="ec-chip quiet" data-topic="bye">${done ? "Thanks, coach!" : "Maybe later"}</button>` : "");
    replies.classList.add("in");
  };
  let ctx = null, busy = false;
  replies.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-topic]");
    if (!b || busy) return;
    const id = b.dataset.topic, topic = coach.topics.find((t) => t.id === id);
    busy = true;
    replies.classList.remove("in");
    you(b.textContent);
    run = 0;
    if (!topic) {
      // "Thanks, coach!": a warm reply, and the chat stays open for whatever's next.
      await say(CO.pick(COACH_THANKS[who] || COACH_THANKS.ember));
      busy = false;
      if (open) showChips(null, false);
      return;
    }
    let lines = [];
    cards = [];
    try { lines = await topic.run(ctx, h) || []; } catch { lines = ["Hmm, I couldn't pull that up right now. Try again in a moment?"]; cards = []; }
    // A line, then the graphic that goes with it. Anything more waits for a tap.
    say(lines.slice(0, 1));
    for (const [t, r] of cards) cardNow(t, r);
    await say(lines.slice(1));
    busy = false;
    if (!open) return;
    showChips(id);
    if (topic.go) replies.insertAdjacentHTML("afterbegin", `<button type="button" class="ec-chip go" data-go="${topic.go[0]}">${esc(topic.go[1])}</button>`);
  });
  replies.addEventListener("click", (e) => {
    const g = e.target.closest("[data-go]");
    if (!g) return;
    open = false; // heading to the page: no goodbye needed
    close();
    location.hash = g.dataset.go;
  });

  (async () => {
    busy = true;
    const typing = row(`<div class="ec-msg"><span class="ba-typing"><i></i><i></i><i></i></span></div>`); // the flame is "typing" while the numbers load
    const started = Date.now();
    try { ctx = await coach.load(); } catch { ctx = null; }
    typing.remove();
    if (!open) return;
    await wait(Math.max(0, 900 - (Date.now() - started)));
    if (!ctx) { await say("I can't reach your numbers right now. Check your connection and tap me again."); busy = false; replies.innerHTML = `<button type="button" class="ec-chip quiet" data-topic="bye">Okay</button>`; replies.classList.add("in"); return; }
    await say(CO.pick(COACH_HELLO[who] || COACH_HELLO.ember)); // one friendly message to open; the buttons are the question
    busy = false;
    showChips(null);
  })();
}
