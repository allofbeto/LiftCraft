// The AI Coach: a chat with Blaze (training) and Sizzle (food) that ends in a weekly plan.
//
// #/coach shows the current plan, or starts the chat when there isn't one; #/coach/new always
// starts it. The chat is scripted, with tap-to-answer replies, so it's quick and every answer is
// one the server understands. Blaze's answers go to the server, which builds the training week
// (src/coach.js). Sizzle's work out calorie and macro targets in the app with the goal planner's
// math (plan-math.js), floors and all.
//
// The plan then shows on Home ("Today: Upper A") and on each exercise in it, with a weight to try
// worked out from the last session: hit the top of the rep range on every set, and it goes up.

let coachPlan; // the active plan, the newest draft, or null; undefined until loaded
let coachChat = null; // the chat in progress
let coachProfile = {}; // what the squad chat learned: goal, Spark's cardio target and kinds, Ember's brain breaks

async function loadCoach() {
  try {
    ({ plan: coachPlan, profile: coachProfile = {} } = await api("coach"));
  } catch {
    coachPlan = null;
  }
}
const activePlan = () => (coachPlan?.status === "active" ? coachPlan : null);

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const SQUAD_FACE = { blaze: "/squad/blaze-confident.webp", sizzle: "/squad/sizzle-delighted.webp", torch: "/squad/torch-excited.webp",
  spark: "/squad/spark-excited.webp", ember: "/squad/ember-curious.webp" };
const SQUAD_NAME = { blaze: "Blaze", sizzle: "Sizzle", torch: "Torch", spark: "Spark", ember: "Ember" };

// Mirrors splitOptions in src/coach.js: which splits fit a number of days, recommended first.
const COACH_SPLITS = {
  full: "Full body",
  ul: "Upper / Lower",
  ppl: "Push / Pull / Legs",
  ulppl: "Upper / Lower + Push / Pull / Legs",
  bro: "One body part a day",
};
const COACH_SPLIT_DETAIL = {
  full: "Every session works your whole body",
  ul: "Alternate upper body and lower body days",
  ppl: "Pushing, pulling and legs each get a day",
  ulppl: "Upper and lower, then push, pull and legs",
  bro: "Chest, back, legs, shoulders, arms",
};
function coachSplitOptions(count, experience) {
  const order = { 2: ["full"], 3: experience === "new" ? ["full", "ppl"] : ["ppl", "full"], 4: ["ul", "full"], 5: ["ulppl", "bro"], 6: ["ppl"] };
  return order[count] || [];
}

/* ---------- what Blaze and Spark know ---------- */

// What each goal means in the gym, in plain words.
const COACH_SCIENCE = {
  gain: "Building muscle is called hypertrophy. It means 3–4 hard sets of 6–12 reps, stopping a rep or two short of failure, 1–2 minutes of rest, and working each muscle about twice a week. Add a little weight or a rep whenever you can.",
  strength: "Getting stronger means lifting heavy: big lifts like squats, presses and deadlifts for 3–6 reps, with 2–3 minutes of rest so every set is a strong one. Lighter accessory work fills in around them.",
  lose: "To lose fat, food sets the pace and lifting protects your muscle while the fat comes off. Think 3–4 sets of 8–12 reps with 60–90 seconds of rest, plus some cardio from Spark.",
  tone: "Toning up is building a little muscle while losing a little fat. Moderate weights for 8–15 reps, 60–90 seconds of rest, and steady cardio.",
  maintain: "Staying where you are takes less than getting there: 2–3 sessions a week of 6–12 reps keeps your strength and muscle.",
};
// Days a week that suit each goal and level, and the weekdays that spread them out best.
const COACH_DAYS = {
  gain: { new: 3, some: 4, seasoned: 5 }, strength: { new: 3, some: 4, seasoned: 4 }, lose: { new: 3, some: 3, seasoned: 4 },
  tone: { new: 3, some: 3, seasoned: 4 }, maintain: { new: 2, some: 3, seasoned: 3 },
};
const COACH_PATTERNS = { 2: [1, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 5, 6], 6: [1, 2, 3, 4, 5, 6] };
function coachSuggest(c) {
  const n = COACH_DAYS[c.goal]?.[c.experience] || 3;
  return { n, weekdays: COACH_PATTERNS[n], split: coachSplitOptions(n, c.experience)[0] };
}
const dayList = (days) => days.map((d) => WEEKDAYS[d].slice(0, 3)).join(", ");
// Spark's weekly cardio minutes for each goal, and why.
const COACH_CARDIO = {
  lose: [150, "Cardio burns extra energy and keeps your heart strong. 150 minutes a week is a great base for losing fat, and more speeds it up."],
  tone: [120, "A couple of hours of cardio a week helps the fat come off while your lifting builds the shape."],
  gain: [60, "Keep cardio light while you build: about an hour a week of easy cardio keeps your heart healthy without eating into your gains."],
  strength: [60, "An hour a week of easy cardio helps you recover between heavy days and keeps your heart in shape."],
  maintain: [150, "150 minutes a week of moderate cardio is the health guideline, and brisk walks count!"],
};
const round10 = (n) => Math.max(10, Math.round(n / 10) * 10);
// Blaze's rest between sets for each goal: [big compound lifts, smaller ones], in seconds (src/coach.js DOSE).
const COACH_REST = { strength: [180, 90], gain: [120, 60], tone: [90, 60], lose: [90, 60], maintain: [120, 60] };
const COACH_REST_WHY = {
  strength: "heavy sets need your strength back, so longer is better.",
  gain: "enough to lift well again, short enough to keep the pump.",
  tone: "short rests keep your heart rate up.",
  lose: "short rests keep your heart rate up and the session moving.",
  maintain: "enough to keep every set solid.",
};
// Short button text for the chat (the goal planner keeps the longer versions).
const COACH_GOAL_SHORT = { lose: "Slim down, keep muscle", tone: "Lose fat, add muscle", gain: "Train to grow", strength: "Lift heavier", maintain: "Keep what I've built" };
const COACH_ACTIVITY_SHORT = { sedentary: "Desk job", light: "Workouts 1–3 days", moderate: "Workouts 3–5 days", active: "Hard, 6–7 days", extreme: "Physical job + training" };

/* ---------- the script ---------- */

// Sizzle works out targets unless they're keeping theirs, told her something that means a
// doctor should set them, or are under 18.
const coachNeedsFood = (c) => c.keepGoals !== "keep" && !c.care?.length && !(c.age > 0 && c.age < 18);

const COACH_STEPS = [
  {
    who: "torch",
    say: () => coachChat?.welcome
      ? `Welcome to TorchRep, ${user.firstName}! I'm Torch, and this is the squad. Blaze runs your training, Spark your cardio, Ember keeps your head sharp and Sizzle sorts out food. We're really glad you're here. Want us to plan your first week together?`
      : coachPlan
      ? `Hey ${user.firstName}! The squad's here. What do you want to do?`
      : `Hey ${user.firstName}! The whole squad's here to set you up: Blaze for training, Spark for cardio, Ember for your head and Sizzle for food. About two minutes of tapping.`,
    ask: { type: "one", key: "route", options: () => coachChat?.welcome ? [
      { id: "chat", label: "Let's do it", detail: "About two minutes of tapping" },
      { id: "diy", label: "I'll set it up myself", detail: "Your days, your exercises" },
      { id: "explore", label: "Look around first", detail: "We'll be here when you're ready" },
    ] : [
      coachPlan && { id: "plan", label: activePlan() ? "See my plan" : "See the plan Blaze built", detail: activePlan() ? `${activePlan().splitName}, ${activePlan().days.length} days a week` : "Ready to start" },
      exercises.filter((x) => x.kind !== "cardio").length >= 2 && { id: "review", label: "Rate my routine", detail: "Blaze reviews your last 4 weeks" },
      { id: "chat", label: coachPlan ? "Build a new plan" : "Build me a plan", detail: "A few taps, we do the rest" },
      { id: "diy", label: activePlan() ? "Edit it myself" : "I'll do it myself", detail: "Your days, your exercises" },
    ].filter(Boolean) },
  },
  {
    who: "blaze", review: true, say: () => "First up: what are we chasing?",
    ask: { type: "one", key: "goal", options: () => Object.entries(PLAN_GOALS).map(([id, g]) => ({ id, label: g.name, detail: COACH_GOAL_SHORT[id] })) },
  },
  {
    who: "blaze", review: true, say: () => "How long have you been lifting?",
    ask: { type: "one", key: "experience", options: () => [
      { id: "new", label: "Just starting", detail: "Under 6 months" },
      { id: "some", label: "A while", detail: "6 months–2 years" },
      { id: "seasoned", label: "Years", detail: "2+ years" },
    ] },
  },
  { who: "blaze", say: (c) => COACH_SCIENCE[c.goal] },
  {
    who: "blaze",
    say: (c) => {
      const s = coachSuggest(c);
      return `For you I'd train ${s.n} days a week, ${COACH_SPLITS[s.split]}: ${dayList(s.weekdays)}. ${COACH_SPLIT_DETAIL[s.split]}.`;
    },
    ask: { type: "one", key: "schedule", options: () => [
      { id: "suggested", label: "Sounds good", detail: "Use that schedule" },
      { id: "own", label: "Pick my days", detail: "Choose them myself" },
      { id: "later", label: "Plan later", detail: "Goals now, plan later" },
    ] },
  },
  {
    who: "blaze", when: (c) => c.schedule === "own", say: () => "Which days can you train? Pick 2 to 6.",
    ask: { type: "many", key: "weekdays", min: 2, max: 6, options: () => WEEK_ORDER.map((d) => ({ id: d, label: WEEKDAYS[d].slice(0, 3) })) },
  },
  {
    who: "blaze",
    when: (c) => c.schedule === "own" && coachSplitOptions(c.weekdays.length, c.experience).length > 1,
    say: (c) => `${c.weekdays.length} days. Nice! How do you want to split them up?`,
    ask: { type: "one", key: "split", options: (c) => coachSplitOptions(c.weekdays.length, c.experience).map((id, i) => ({
      id, label: COACH_SPLITS[id] + (i === 0 ? " (my pick)" : ""), detail: COACH_SPLIT_DETAIL[id],
    })) },
  },
  {
    who: "blaze", when: (c) => c.schedule !== "later", say: () => "How long can each session be?",
    ask: { type: "one", key: "minutes", options: () => [
      { id: 30, label: "30 min" }, { id: 45, label: "45 min" }, { id: 60, label: "1 hour" }, { id: 75, label: "75+ min" },
    ] },
  },
  {
    who: "blaze", when: (c) => c.schedule !== "later", say: () => "Where are you training?",
    ask: { type: "one", key: "equipment", options: () => [
      { id: "gym", label: "Full gym", detail: "Machines and barbells" },
      { id: "home", label: "Home gym", detail: "Barbell and dumbbells" },
      { id: "dumbbells", label: "Dumbbells", detail: "Just dumbbells" },
      { id: "bodyweight", label: "No equipment", detail: "Bodyweight" },
    ] },
  },
  {
    who: "blaze", when: (c) => c.schedule !== "later",
    say: (c) => {
      const [big, small] = COACH_REST[c.goal];
      return `Rest between sets: ${COACH_REST_WHY[c.goal]} I'd rest ${fmtRest(big)} after big lifts and ${fmtRest(small)} after smaller ones. Want that, or your own?`;
    },
    ask: { type: "one", key: "rest", options: (c) => {
      const [big, small] = COACH_REST[c.goal];
      return [
        { id: "auto", label: "Blaze's pick", detail: `${fmtRest(big)} big · ${fmtRest(small)} small` },
        ...[60, 90, 120, 180].map((sec) => ({ id: sec, label: fmtRest(sec), detail: "Every set" })),
      ];
    } },
  },
  {
    who: "blaze", when: (c) => c.schedule !== "later", say: () => "Anything that hurts, or that I should go easy on?",
    ask: { type: "many", key: "limits", min: 0, none: "Nothing, I'm good", options: () => [
      { id: "back", label: "Lower back" }, { id: "knees", label: "Knees" }, { id: "shoulders", label: "Shoulders" },
      { id: "wrists", label: "Wrists/elbows" }, { id: "hips", label: "Hips" },
    ] },
  },
  {
    who: "blaze", when: (c) => c.schedule !== "later", say: () => "Anything else I should know? Like “bigger arms” or “training for a 5K”.",
    ask: { type: "text", key: "note", skip: "Nope, that's it", placeholder: "Optional" },
  },
  { who: "blaze", say: (c) => (c.schedule === "later" ? "No problem, I'll keep your answers for when you're ready. Spark, you're up!" : "Got it. Spark, you're up!") },
  {
    who: "spark", say: (c) => `Spark here! ${COACH_CARDIO[c.goal][1]}`,
    ask: { type: "one", key: "cardioGoalMin", options: (c) => {
      const r = COACH_CARDIO[c.goal][0];
      return [
        { id: r, label: `${r} min/week`, detail: "My pick" },
        { id: round10(r / 2), label: `${round10(r / 2)} min/week`, detail: "Start smaller" },
        { id: round10(r * 1.6), label: `${round10(r * 1.6)} min/week`, detail: "Go big" },
        { id: 0, label: "No cardio", detail: "Not for me" },
      ];
    } },
  },
  {
    who: "spark", when: (c) => c.cardioGoalMin > 0, say: () => "What do you like doing? Pick a few, and I'll keep them handy in Log cardio.",
    ask: { type: "many", key: "cardioKinds", min: 1, max: 12, options: () => CARDIO_ICON_CHOICES.filter((k) => k !== "flame").map((k) => ({ id: k, label: CARDIO_ICON_NAMES[k], art: cardioArt(k, 40) })) },
  },
  {
    who: "ember", say: () => "Ember here. Rest between sets is perfect for a quick puzzle: it keeps your head busy and the time flies. Want me to offer a brain break while you rest?",
    ask: { type: "one", key: "brainBreaks", options: () => [{ id: true, label: "Yes please", detail: "A 1-minute puzzle" }, { id: false, label: "No thanks", detail: "Just rest" }] },
  },
  {
    who: "ember", when: (c) => c.brainBreaks,
    say: () => "I've got four games: sudoku, a memory match, Heat Merge and Word Scramble. Which ones do you like? Pick as many as you want.",
    ask: { type: "many", key: "brainGame", min: 1, max: 4, options: () => [
      { id: "sudoku", label: "Sudoku", detail: "Numbers" },
      { id: "memory", label: "Memory", detail: "Flip and match" },
      { id: "merge", label: "Heat Merge", detail: "Slide and combine" },
      { id: "scramble", label: "Word Scramble", detail: "Swipe to find words" },
    ] },
  },
  { who: "ember", say: (c) => (c.brainBreaks
    ? `${{ memory: "Memory it is!", sudoku: "Sudoku it is!", merge: "Heat Merge it is!", scramble: "Word Scramble it is!" }[(c.brainGame || [])[0]] && c.brainGame.length === 1 ? { memory: "Memory it is!", sudoku: "Sudoku it is!", merge: "Heat Merge it is!", scramble: "Word Scramble it is!" }[c.brainGame[0]] : "Great picks!"} Look for me on the rest screen, and you can switch games anytime. Sizzle, you're up!`
    : "No worries. Sizzle, you're up!") },
  { who: "sizzle", say: () => "Hi! I'm Sizzle. Training is only half of it, so let's sort out your food." },
  {
    who: "sizzle",
    when: () => userGoals?.kcal > 0,
    say: () => `You already have daily targets: ${fmtNumber(userGoals.kcal)} calories, with ${fmtNumber(userGoals.protein || 0)} g protein, ${fmtNumber(userGoals.carbs || 0)} g carbs and ${fmtNumber(userGoals.fat || 0)} g fat. Keep them, or should I redo them for this plan?`,
    ask: { type: "one", key: "keepGoals", options: (c) => {
      const redo = { id: "redo", label: "Redo them", detail: "Fit them to this plan" };
      const keep = { id: "keep", label: "Keep mine", detail: "No changes" };
      return userGoals.plan === c.goal ? [keep, redo] : [redo, keep];
    } },
  },
  {
    who: "sizzle",
    when: (c) => c.keepGoals !== "keep",
    say: () => "Before I do the math: do any of these apply to you? (Medical means things like diabetes, or a heart or kidney condition.)",
    ask: { type: "many", key: "care", min: 0, none: "None of these", options: () => [
      { id: "pregnant", label: "Pregnant or nursing" },
      { id: "eating", label: "Eating disorder" },
      { id: "medical", label: "Medical condition" },
    ] },
  },
  {
    who: "sizzle",
    when: (c) => c.care?.length,
    say: (c) => c.care.includes("eating")
      ? "Thank you for telling me. I won't set calorie numbers for you. A doctor or dietitian is the best person for that, and you can log meals any way you like."
      : "Thanks for telling me. Calorie targets should come from your doctor or a dietitian, so I'll leave those to them. You can add them yourself in Goals anytime.",
  },
  {
    who: "sizzle", when: coachNeedsFood, say: () => "For the math, which formula should I use?",
    ask: { type: "one", key: "sex", options: () => [{ id: "male", label: "Male" }, { id: "female", label: "Female" }, { id: "", label: "Skip" }] },
  },
  {
    who: "sizzle", when: coachNeedsFood, say: () => "How old are you?",
    ask: { type: "number", key: "age", min: 13, max: 100, suffix: "years", whole: true },
  },
  {
    who: "sizzle", when: (c) => c.keepGoals !== "keep" && !c.care?.length && c.age < 18,
    say: () => "Calorie targets are made for adults, so I'll skip those. Eat plenty around your training. You're still growing!",
  },
  { who: "sizzle", when: coachNeedsFood, say: () => "How tall are you?", ask: { type: "height", key: "cm" } },
  {
    who: "sizzle", when: coachNeedsFood, say: () => "And what do you weigh right now?",
    ask: { type: "number", key: "weight", min: () => (bodyUnit() === "lb" ? 66 : 30), max: () => (bodyUnit() === "lb" ? 700 : 320), suffix: () => bodyUnit() },
  },
  {
    who: "sizzle", when: coachNeedsFood, say: () => "Outside of workouts, how active are your days?",
    ask: { type: "one", key: "activity", options: () => ACTIVITY_LEVELS.map((a) => ({ id: a.id, label: a.name, detail: COACH_ACTIVITY_SHORT[a.id] })) },
  },
  {
    who: "sizzle", when: (c) => coachNeedsFood(c) && goalHasWeight(c.goal),
    say: (c) => (c.goal === "lose" ? "How fast do you want to lose?" : "How fast do you want to gain?"),
    ask: { type: "one", key: "pace", options: (c) => PLAN_PACES[c.goal].map((p) => {
      const kg = (p.pct / 100) * coachKg(c);
      return { id: p.id, label: p.name, detail: `~${fmtOne(bodyUnit() === "lb" ? kg * LB_PER_KG : kg)} ${bodyUnit()}/week` };
    }) },
  },
  {
    who: "sizzle", when: coachNeedsFood, say: () => "Last one! How do you like to eat?",
    ask: { type: "one", key: "style", options: () => [
      { id: "balanced", label: "Balanced", detail: "A bit of everything" },
      { id: "protein", label: "High protein", detail: "Extra protein" },
      { id: "lowcarb", label: "Lower carb", detail: "More fat, fewer carbs" },
    ] },
  },
  {
    who: "sizzle", when: coachNeedsFood,
    say: (c) => {
      const m = coachMacros(c);
      return `Here's your fuel: ${fmtNumber(m.kcal)} calories a day, with ${m.protein} g protein, ${m.carbs} g carbs and ${m.fat} g fat. You'll see them on Meals.`;
    },
  },
  { who: "blaze", when: (c) => c.schedule !== "later", say: () => "Perfect. Give me a few seconds to build your week…", build: true },
  { who: "blaze", review: true, reviewOnly: true, say: () => "Let me take a look at your routine…", reviewing: true },
  {
    who: "torch", when: (c) => c.schedule === "later",
    say: () => "You're all set! Your goals are saved. Whenever you want your training plan, tap Blaze on Home and it's ready in a few seconds.", done: true,
  },
];

/* ---------- nutrition, with the goal planner's math ---------- */

const coachKg = (c) => (bodyUnit() === "lb" ? Number(c.weight) / LB_PER_KG : Number(c.weight));
function coachPerson(c) {
  const p = { sex: c.sex, age: Number(c.age), cm: Number(c.cm), kg: coachKg(c), activity: c.activity, goal: c.goal, pace: c.pace || "steady", bodyFat: 0 };
  p.goalKg = suggestGoalWeight(p);
  return p;
}
const coachMacros = (c) => planMacros(planCalories(coachPerson(c)).target, coachPerson(c), c.style);

/* ---------- the chat ---------- */

// Every chat asks every question: a new plan is a fresh start. What they picked last time is
// marked on its button ("Last time"), so returning people can tap straight through.
function newCoachChat() {
  const g = userGoals || {};
  const p = coachProfile || {};
  const latest = (bodyLogs || []).find((l) => l.weight != null);
  coachChat = {
    answers: {},
    trail: [], // answered step indexes, in order
    prev: {
      ...(p.goal || PLAN_GOALS[g.plan] ? { goal: p.goal || g.plan } : {}),
      ...(p.experience ? { experience: p.experience } : {}),
      ...(p.goal ? { cardioGoalMin: p.cardioGoalMin || 0, brainBreaks: !!p.brainBreaks } : {}),
      ...(p.brainGame ? { brainGame: p.brainGame === "either" ? ["sudoku", "memory", "merge", "scramble"] : p.brainGame.split(",") } : {}),
      ...(g.activity ? { activity: g.activity } : {}),
      ...(g.sex ? { sex: g.sex } : {}),
    },
    shown: 0, // messages already on screen, so only new ones animate in
    // Prefilled from the goal planner and body log, so returning people only confirm.
    defaults: {
      cm: g.heightCm || "",
      age: g.birthYear ? new Date().getFullYear() - g.birthYear : "",
      weight: latest ? fmtOne(convertWeight(latest.weight, latest.unit, bodyUnit())) : "",
    },
    building: false,
    built: null, // the plan from the server
    error: "",
    started: false,
  };
}

// The conversation so far, worked out from the answers: [{ who, text } | { me, text }], and the
// step waiting for an answer (or null when it reached the end).
function coachTranscript() {
  const c = coachChat.answers;
  const log = [];
  let pending = null;
  for (let i = 0; i < COACH_STEPS.length; i++) {
    const s = COACH_STEPS[i];
    // "Rate my routine" only needs the goal and experience; the plan chat skips the review.
    if (i > 0 && (c.route === "review" ? !s.review : s.reviewOnly)) continue;
    if (s.when && !s.when(c)) continue;
    log.push({ who: s.who, text: s.say(c) });
    if (s.ask) {
      if (!coachChat.trail.includes(i)) {
        pending = i;
        break;
      }
      log.push({ me: true, text: coachAnswerText(s, c) });
    }
    if (s.build) pending = "build";
    if (s.done) pending = "done";
    if (s.reviewing) pending = "review";
  }
  return { log, pending };
}

function coachAnswerText(s, c) {
  const v = c[s.ask.key];
  const opts = s.ask.options ? s.ask.options(c) : [];
  if (s.ask.type === "one") return opts.find((o) => o.id === v)?.label.replace(" (my pick)", "") ?? "";
  if (s.ask.type === "many") return v.length ? opts.filter((o) => v.includes(o.id)).map((o) => o.label).join(", ") : s.ask.none;
  if (s.ask.type === "text") return v || s.ask.skip;
  if (s.ask.type === "height") return bodyUnit() === "lb" ? `${Math.floor(Math.round(v / 2.54) / 12)} ft ${Math.round(v / 2.54) % 12} in` : `${Math.round(v)} cm`;
  const suffix = typeof s.ask.suffix === "function" ? s.ask.suffix() : s.ask.suffix;
  return `${v} ${suffix}`;
}

const bubble = (m, fresh) => m.me
  ? `<div class="cb me${fresh ? " fresh" : ""}"><div class="cb-text">${esc(m.text)}</div></div>`
  : `<div class="cb ${m.who}${fresh ? " fresh" : ""}"><img class="cb-face" src="${SQUAD_FACE[m.who]}" width="40" height="40" alt=""><div class="cb-text"><b>${SQUAD_NAME[m.who]}</b>${esc(m.text)}</div></div>`;

/* ---------- Calling the squad: the full-page moment before a new plan's chat ---------- */

const CALL_ORDER = ["blaze", "torch", "spark", "sizzle", "ember"];
const CALL_STEP = 300; // ms between each squad member arriving
let squadCall = null; // { done } while the call screen is up: a tap on Skip ends it early

// Paints the call at once and resolves when the whole squad is in (or Skip is tapped).
function callTheSquad() {
  const calm = !motionOK();
  app.innerHTML = `<div class="sq-call" role="status" aria-live="polite" aria-label="Calling the squad">
    <div class="st-room" aria-hidden="true"></div><div class="sq-veil" aria-hidden="true"></div>
    <div class="sq-rings" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="sq-stage">
      <p class="sq-kicker">Building your plan</p>
      <h1 class="sq-title">Calling the squad<span class="sq-dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></h1>
      <div class="sq-crew">${CALL_ORDER.map((w, i) => {
        const [, name, aspect] = HOME_HEADS.find((h) => h[0] === w);
        return `<div class="sq-m" style="--i:${i}"><span class="hm-head sq-head" data-who="${w}" style="--bd:${6 + i}s; --bo:-${i * 1.7}s">
          <span class="hm-avwrap"><span class="hm-av"><span class="breath-sprite" style="--idle:url(/squad/${w}-breath.webp); aspect-ratio:${aspect}"><i></i><i></i><i></i></span></span><b class="sq-tick" aria-hidden="true">✓</b></span></span>
          <span class="sq-name">${name}</span></div>`;
      }).join("")}</div>
      <p class="sq-status" id="sq-status">Sending the signal…</p>
    </div>
    <button type="button" class="sq-skip" data-sq="skip">Skip</button></div>`;
  return new Promise((resolve) => {
    let finished = false;
    const timers = [];
    const finish = () => {
      if (finished) return;
      finished = true;
      timers.forEach(clearTimeout);
      squadCall = null;
      const box = $(".sq-call");
      if (box && !calm) { box.classList.add("out"); setTimeout(resolve, 260); } else resolve();
    };
    squadCall = { done: finish };
    if (calm) {
      for (const el of app.querySelectorAll(".sq-m")) el.classList.add("in");
      $("#sq-status").textContent = "The squad is here.";
      timers.push(setTimeout(finish, 900));
      return;
    }
    const say = (t) => { const el = $("#sq-status"); if (el) el.textContent = t; };
    CALL_ORDER.forEach((w, i) => {
      timers.push(setTimeout(() => { app.querySelector(`.sq-m[style*="--i:${i}"]`)?.classList.add("in"); say(`${SQUAD_NAME[w]} is in!`); }, 350 + i * CALL_STEP));
    });
    const end = 350 + CALL_ORDER.length * CALL_STEP;
    timers.push(setTimeout(() => { $(".sq-call")?.classList.add("ready"); say("The squad is ready. Let's build!"); }, end));
    timers.push(setTimeout(finish, end + 450));
  });
}
document.addEventListener("click", (ev) => { if (ev.target.closest("[data-sq=skip]")) squadCall?.done(); });

async function renderCoach() {
  const hash = location.hash;
  // Build a new plan: the squad gets called while everything loads behind it, and the chat opens after.
  const calling = hash === "#/coach/new" && current?.from !== "coach"; // a fresh start from anywhere outside the chat
  const called = calling ? callTheSquad() : null;
  if (userGoals == null) await loadGoals();
  if (!bodyLogs) await loadBody();
  if (coachPlan === undefined) await loadCoach();
  if (called) await called;
  if (current?.view !== "coach" || location.hash !== hash) return;
  if (hash.startsWith("#/coach/diy")) return renderDiy(hash === "#/coach/diy/edit");
  if (hash.startsWith("#/coach/history/")) return renderPlanHistory(Number(hash.split("/")[3]));
  if (hash === "#/coach/plan") return coachPlan ? drawCoachPlanScreen() : void (location.hash = "#/coach");
  if (hash === "#/coach/welcome") return renderOnboarding(); // a new member's first run: full screen (onboarding.js)
  if (!coachChat || coachChat.started || calling) newCoachChat(); // a finished chat never reopens, and calling the squad starts a fresh one
  if (hash === "#/coach/welcome" && !coachChat.trail.length) coachChat.welcome = true; // a new member's first hello
  // "Build my plan" goes straight into the plan chat; #/coach asks first.
  if (hash === "#/coach/new" && !coachChat.answers.route) {
    coachChat.answers.route = "chat";
    coachChat.trail = [0];
  }
  // The studio's "Rate my routine" skips the question too.
  if (hash === "#/coach/review" && coachChat.answers.route !== "review") {
    newCoachChat();
    coachChat.answers.route = "review";
    coachChat.trail = [0];
  }
  drawCoach();
}

/* ---------- Blaze's Studio (the flame in the middle of the tab bar) ---------- */

new Image().src = `/studio/gym-${document.documentElement.dataset.theme === "light" ? "light" : "dark"}.webp`;

async function renderStudio() {
  // The way in (from another tab): a purple glow blooms, the gym comes up through it, motes drift up, the pieces settle in.
  const intro = !!current?.intro;
  if (current) current.intro = false;
  const inPlan = !!current?.studioPlan;
  const head = inPlan
    ? `<header class="page-head st-sub-head"><button type="button" class="st-back" data-go="#/studio" aria-label="Back to the studio">‹</button><h1>Plan</h1></header>`
    : `<header class="page-head"><h1>Blaze's Studio</h1></header>`;
  const shell = (body) => `<div class="st-room" aria-hidden="true"></div>
    ${intro ? `<div class="st-flash" aria-hidden="true"></div><div class="st-motes" aria-hidden="true">${LAB_MOTES}</div>` : ""}
    <div class="st-page${intro ? " st-intro" : ""}">${topBarHtml()}${head}<div id="st-body">${body}</div></div>
    <div class="sz-chat" data-who="blaze" aria-live="polite">
      <p class="sz-say">This is where we build. What are we training?</p>
      <button type="button" class="sz-head" data-act="squad-chat" data-who="blaze" aria-label="Chat with Blaze"><span class="breath-sprite" style="--idle:url(/squad/blaze-breath.webp); aspect-ratio:300 / 305"><i></i><i></i><i></i></span></button>
    </div>`;
  if (intro) setTimeout(() => app.querySelectorAll(".st-flash, .st-motes").forEach((el) => el.remove()), 2800);
  setTimeout(() => $(".sz-chat")?.classList.add("calm"), 7000); // his bubble tucks away after a few seconds, the head stays
  const fill = (body) => {
    const box = $("#st-body");
    if (box && $(".st-page")) { box.innerHTML = body; $(".st-page > .page-head").outerHTML = head; }
    else { app.innerHTML = shell(body); fillTopStreak(); }
  };
  if (coachPlan === undefined) {
    app.innerHTML = shell(`<span class="skel skel-panel"></span>`);
    fillTopStreak();
    await loadCoach();
    if (current?.view !== "studio") return;
  }
  const plan = activePlan();
  const card = (attrs, title, blurb) => `<button type="button" class="ba-game" ${attrs}>
    <span class="ba-head studio"><span><b>${title}</b><small>${blurb}</small></span><span class="item-chev">${CHEVRON}</span></span></button>`;
  const tile = (go, icon, title, blurb) => `<button type="button" class="st-tile" data-go="${go}">
    <span class="st-tile-ic">${ico(icon)}</span><b>${title}</b><small>${blurb}</small></button>`;
  if (inPlan) {
    return fill(`
    ${coachPlan
      ? card(`data-go="#/coach/plan"`, plan ? "My plan" : "See the plan I built", plan ? `${esc(plan.splitName)}, ${plan.days.length} days a week` : "Ready to start")
      : ""}
    ${card(`data-go="#/coach/new"`, coachPlan ? "Build a new plan" : "Build me a plan", "A few taps, I do the rest")}
    ${card(`data-go="#/coach/diy${plan ? "/edit" : ""}"`, plan ? "Edit it myself" : "I'll do it myself", "Your days, your exercises")}
    ${exercises.filter((x) => x.kind !== "cardio").length >= 2 ? card(`data-go="#/coach/review"`, "Rate my routine", "I review your last 4 weeks") : ""}
    ${session ? "" : card(`data-social="challenge-ask"`, "Take on a challenge", "A one-off workout to push you")}`);
  }
  fill(`
    ${session ? sessionHomeHtml() : plan ? coachHomeHtml() : ""}
    <div class="st-grid">
      ${tile("#/studio/plan", "checklist", "Plan", plan ? esc(plan.splitName) : "Build or edit your week")}
      ${tile("#/progress/workouts", "chart", "Progress", "Trophies, lifts, history")}
      ${tile("#/progress/body", "muscle", "Body", "Weight and body fat")}
      ${tile("#/progress/nutrition", "salad", "Nutrition", "Targets and macros")}
    </div>`);
}

function drawCoach() {
  const { log, pending } = coachTranscript();
  const old = coachChat.shown;
  const prevTop = $(".coach-scroll")?.scrollTop; // keep the place on a redraw, so only new messages move
  app.innerHTML = `
    <div class="wiz coach">
      <div class="wiz-top coach-top">
        <button class="icon-btn" type="button" data-coach="close" aria-label="Close">✕</button>
        <div class="coach-title">${["torch", "blaze", "spark", "ember", "sizzle"].map((w) => `<img src="${SQUAD_FACE[w]}" width="28" height="28" alt="">`).join("")}<span>The squad</span></div>
        <button class="icon-btn" type="button" data-coach="undo" aria-label="Change my last answer" title="Change my last answer" ${coachChat.trail.length && !coachChat.building && !coachChat.started ? "" : "disabled"}>↶</button>
      </div>
      <div class="wiz-scroll coach-scroll"><div class="coach-log" aria-live="polite">
        ${log.map((m, i) => bubble(m, i >= old)).join("")}
        ${coachChat.built ? coachPlanCard(coachChat.built, { fresh: !coachChat.cardShown, intro: !coachChat.started }) : ""}
        ${coachChat.review ? coachReviewHtml(coachChat.review, !coachChat.cardShown) : ""}
        ${coachChat.started ? bubble({ who: "blaze", text: coachStartedLine(coachChat.built) }, !coachChat.doneShown) : ""}
        ${coachChat.building ? coachBuildingHtml() : ""}
        ${coachChat.reviewing ? `<div class="cb typing"><img class="cb-face" src="${SQUAD_FACE.blaze}" width="40" height="40" alt=""><div class="cb-text"><i></i><i></i><i></i></div></div>` : ""}
      </div></div>
      <div class="wiz-foot coach-foot"><div class="wiz-foot-inner">${coachFoot(pending)}</div></div>
    </div>`;
  coachChat.shown = log.length;
  coachChat.cardShown = !!(coachChat.built || coachChat.review);
  coachChat.doneShown = coachChat.started;
  // New messages arrive one at a time, like someone typing.
  const items = [...app.querySelectorAll(".cb.fresh, .coach-plan.fresh, .coach-review.fresh")];
  const foot = $(".coach-foot");
  foot.classList.add("wait");
  items.forEach((el, i) => (el.style.animationDelay = `${i * 380}ms`));
  setTimeout(() => foot.classList.remove("wait"), items.length * 380);
  const scroll = $(".coach-scroll");
  if (prevTop != null) scroll.scrollTop = prevTop;
  requestAnimationFrame(() => scroll.scrollTo({ top: scroll.scrollHeight, behavior: old && prevTop != null ? "smooth" : "auto" }));
  setTimeout(() => scroll.scrollTo({ top: scroll.scrollHeight, behavior: "smooth" }), items.length * 380 + 50);
  if (pending === "build" && !coachChat.building && !coachChat.built && !coachChat.error) coachBuild();
  if (pending === "review" && !coachChat.reviewing && !coachChat.review && !coachChat.error) coachReview();
  $("#coach-input")?.focus({ preventScroll: true });
}

function coachFoot(pending) {
  if (coachChat.started) return `<button class="primary wiz-next" type="button" data-coach="finish">Let's go</button>`;
  if (coachChat.built) {
    return `<p class="error" role="alert">${esc(coachChat.error)}</p>
      <button class="primary wiz-next" type="button" data-coach="start">Start this plan</button>
      <button class="ghost" type="button" data-coach="restart">Change my answers</button>`;
  }
  if (coachChat.error) return `<p class="error" role="alert">${esc(coachChat.error)}</p><button class="primary wiz-next" type="button" data-coach="retry">Try again</button>`;
  if (coachChat.review) {
    return `<button class="primary wiz-next" type="button" data-coach="routine-plan">Turn my routine into a plan</button>
      <button class="ghost" type="button" data-coach="to-chat">Build me a new plan instead</button>
      <button class="ghost" type="button" data-coach="close">Done</button>`;
  }
  if (pending === "review" && coachChat.error) return `<p class="error" role="alert">${esc(coachChat.error)}</p><button class="primary wiz-next" type="button" data-coach="retry-review">Try again</button>`;
  if (pending === "done") return `<p class="error" role="alert">${esc(coachChat.error)}</p><button class="primary wiz-next" type="button" data-coach="save-later">Finish</button>`;
  if (pending === "build" || pending === "review" || pending == null) return "";
  const s = COACH_STEPS[pending];
  const a = s.ask;
  const c = coachChat.answers;
  if (a.type === "one") {
    const opts = a.options(c);
    const prev = coachChat.prev?.[a.key];
    // Columns that keep every row full: 2 or 3 short ones side by side, longer ones two to a row
    // (a lone last one fills its row), and a stack when three don't fit across.
    const long = opts.some((o) => o.label.length > 11 || (o.detail || "").length > 16);
    const cols = opts.length === 1 ? 1 : opts.length === 3 ? (long ? 1 : 3) : 2;
    return `<div class="coach-chips one cols-${cols}">${opts.map((o) =>
      `<button type="button" class="coach-chip${prev !== undefined && o.id === prev ? " prev" : ""}" data-coach="one" data-v="${esc(JSON.stringify(o.id))}">${prev !== undefined && o.id === prev ? `<em class="coach-prev">Last time</em>` : ""}<strong>${esc(o.label)}</strong>${o.detail ? `<small>${esc(o.detail)}</small>` : ""}</button>`).join("")}</div>`;
  }
  if (a.type === "many") {
    const picked = coachChat.picking || [];
    const ok = picked.length >= a.min && (!a.max || picked.length <= a.max);
    return `<div class="coach-chips many${a.key === "weekdays" ? " days" : ""}${a.key === "cardioKinds" ? " kinds" : ""}">${a.options(c).map((o) =>
      `<button type="button" class="coach-chip${o.art ? " art" : ""}${picked.includes(o.id) ? " on" : ""}" aria-pressed="${picked.includes(o.id)}" data-coach="toggle" data-v="${esc(JSON.stringify(o.id))}">${o.art || ""}<strong>${esc(o.label)}</strong></button>`).join("")}</div>
      <div class="coach-row">
        ${a.none ? `<button type="button" class="ghost" data-coach="none">${esc(a.none)}</button>` : ""}
        <button type="button" class="primary" data-coach="many" ${ok && picked.length ? "" : "disabled"}>${a.key === "weekdays" && picked.length ? `Done: ${picked.length} day${picked.length === 1 ? "" : "s"}` : "Done"}</button>
      </div>`;
  }
  const err = `<p class="error" id="coach-error" role="alert"></p>`;
  if (a.type === "text") {
    return `<form class="coach-form" data-coach-form="text">${err}<div class="coach-row">
      <input id="coach-input" maxlength="200" placeholder="${esc(a.placeholder || "")}" autocomplete="off">
      <button class="primary" type="submit">Send</button></div>
      <button type="button" class="ghost" data-coach="skip">${esc(a.skip)}</button></form>`;
  }
  if (a.type === "height") {
    const cm = Number(c.cm || coachChat.defaults.cm) || 0;
    const inches = Math.round(cm / 2.54);
    return `<form class="coach-form" data-coach-form="height">${err}<div class="coach-row">${bodyUnit() === "lb"
      ? `<span class="wiz-input"><input id="coach-input" type="number" inputmode="numeric" value="${cm ? Math.floor(inches / 12) : ""}" aria-label="Feet"><em>ft</em></span>
         <span class="wiz-input"><input id="coach-input2" type="number" inputmode="numeric" value="${cm ? inches % 12 : ""}" aria-label="Inches"><em>in</em></span>`
      : `<span class="wiz-input"><input id="coach-input" type="number" inputmode="numeric" value="${cm ? Math.round(cm) : ""}" aria-label="Height"><em>cm</em></span>`}
      <button class="primary" type="submit">Send</button></div></form>`;
  }
  const suffix = typeof a.suffix === "function" ? a.suffix() : a.suffix;
  const value = c[a.key] ?? coachChat.defaults[a.key] ?? "";
  return `<form class="coach-form" data-coach-form="number">${err}<div class="coach-row">
    <span class="wiz-input"><input id="coach-input" ${a.key === "weight" ? "data-ghost " : ""}type="number" inputmode="${a.whole ? "numeric" : "decimal"}" step="any" value="${esc(String(value))}" aria-label="${esc(s.say(c))}"><em>${esc(suffix)}</em></span>
    <button class="primary" type="submit">Send</button></div></form>`;
}

function coachAnswer(value) {
  const { pending } = coachTranscript();
  const s = COACH_STEPS[pending];
  if (s.ask.key === "route" && (value === "diy" || value === "plan" || value === "explore")) {
    coachChat = null;
    location.hash = value === "explore" ? "#/" : value === "plan" ? "#/coach/plan" : activePlan() ? "#/coach/diy/edit" : "#/coach/diy"; // build or change it by hand
    return;
  }
  coachChat.answers[s.ask.key] = value;
  coachChat.trail.push(pending);
  coachChat.picking = null;
  // A different number of days needs a fresh split choice.
  if (s.ask.key === "weekdays") coachForget("split");
  // Blaze's suggested schedule fills in the days and split.
  if (s.ask.key === "schedule" && value === "suggested") {
    const sug = coachSuggest(coachChat.answers);
    Object.assign(coachChat.answers, { weekdays: sug.weekdays, split: sug.split });
  }
  drawCoach();
}

function coachForget(key) {
  const i = COACH_STEPS.findIndex((s) => s.ask?.key === key);
  coachChat.trail = coachChat.trail.filter((t) => t !== i);
  delete coachChat.answers[key];
}

function coachUndo() {
  const i = coachChat.trail.pop();
  if (i == null) return;
  const key = COACH_STEPS[i].ask.key;
  coachChat.picking = COACH_STEPS[i].ask.type === "many" ? coachChat.answers[key] : null;
  delete coachChat.answers[key];
  if (key === "schedule") {
    delete coachChat.answers.weekdays;
    delete coachChat.answers.split;
  }
  coachChat.shown = Infinity; // redraw without replaying
  coachChat.error = "";
  coachChat.built = null; // a changed answer means a new plan
  drawCoach();
}

function readCoachForm(form) {
  const kind = form.dataset.coachForm;
  const err = $("#coach-error");
  const { pending } = coachTranscript();
  const a = COACH_STEPS[pending].ask;
  if (kind === "text") return coachAnswer($("#coach-input").value.replace(/\s+/g, " ").trim());
  if (kind === "height") {
    const cm = bodyUnit() === "lb"
      ? (Number($("#coach-input").value) * 12 + Number($("#coach-input2").value || 0)) * 2.54
      : Number($("#coach-input").value);
    if (!(cm >= 120 && cm <= 230)) return (err.textContent = bodyUnit() === "lb" ? "Enter your height, like 5 ft 10 in." : "Enter your height in cm, like 178.");
    return coachAnswer(Math.round(cm * 10) / 10);
  }
  const v = Number($("#coach-input").value);
  const min = typeof a.min === "function" ? a.min() : a.min;
  const max = typeof a.max === "function" ? a.max() : a.max;
  if (!Number.isFinite(v) || v < min || v > max || (a.whole && !Number.isInteger(v))) {
    return (err.textContent = `Enter a number from ${min} to ${max}.`);
  }
  coachAnswer(v);
}

/* ---------- building and starting ---------- */

async function coachBuild() {
  const c = coachChat.answers;
  coachChat.building = true;
  coachChat.error = "";
  drawCoach();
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
    coachChat.built = plan;
    coachPlan = coachPlan?.status === "active" ? coachPlan : plan;
  } catch (e) {
    coachChat.error = e.message || "Blaze couldn't build your plan just now.";
  }
  coachChat.building = false;
  if (current?.view === "coach") drawCoach();
}

// Keeps what the chat learned, plan or no plan, and adds Spark's favorite cardio to the library.
async function coachSaveProfile(c, later) {
  ({ profile: coachProfile } = await api("coach/profile", {
    method: "PUT",
    body: { goal: c.goal, experience: c.experience, cardioGoalMin: c.cardioGoalMin || 0, cardioKinds: c.cardioKinds || [], brainBreaks: !!c.brainBreaks, brainGame: c.brainBreaks ? (Array.isArray(c.brainGame) && c.brainGame.length && c.brainGame.length < 4 ? c.brainGame.join(",") : "either") : "", planLater: later },
  }));
  const have = new Set(exercises.filter((x) => x.kind === "cardio").map((x) => cardioIcon(x.name, x.icon)));
  const NAMES = { run: "Running", walk: "Walking", bike: "Cycling", row: "Rowing", swim: "Swimming", yoga: "Yoga", climb: "Climbing", skate: "Skating", box: "Boxing", dance: "Dancing", hike: "Hiking" };
  for (const k of c.cardioGoalMin > 0 ? c.cardioKinds || [] : []) {
    if (have.has(k)) continue;
    const { exercise } = await api("exercises", { body: { name: NAMES[k], kind: "cardio", icon: k, bodyGroup: "Full body", intensity: k === "walk" || k === "yoga" ? "Light" : "Moderate",
      tracks: ["yoga", "box", "dance", "climb"].includes(k) ? "time" : "distance", distUnit: k === "swim" ? "m" : "mi" } });
    exercises.push(exercise);
  }
}

// "Build my plan later": the goals, food and squad settings are saved now.
async function coachSaveLater(btn) {
  const c = coachChat.answers;
  btn.disabled = true;
  try {
    await coachSaveProfile(c, true);
    if (coachNeedsFood(c)) await coachSaveGoals(c);
    coachChat = null;
    toast("Saved! Blaze will build your plan whenever you're ready.");
    location.hash = "#/";
  } catch (e) {
    coachChat.error = e.message;
    btn.disabled = false;
    drawCoach();
  }
}

async function coachStart(btn) {
  const c = coachChat.answers;
  btn.disabled = true;
  try {
    const { plan } = await api(`coach/plans/${coachChat.built.id}/start`, { body: {} });
    if (coachNeedsFood(c)) await coachSaveGoals(c);
    await coachSaveProfile(c, false);
    coachPlan = plan;
    coachChat.built = plan;
    coachChat.started = true;
    if (user.squad) user.squad.trainingDays = plan.days.length;
    await loadLibrary(); // the plan's new exercises
    drawCoach();
    squadBig({ moment: "blaze/plan", title: "Plan started!", icon: "fire" });
  } catch (e) {
    coachChat.error = e.message;
    btn.disabled = false;
    drawCoach();
  }
}

// Saves Sizzle's targets the way the goal planner does, with today's weight in the body log.
async function coachSaveGoals(c) {
  const p = coachPerson(c);
  const m = coachMacros(c);
  const unit = bodyUnit();
  const latest = (bodyLogs || []).find((l) => l.weight != null);
  if (!latest || Math.abs(convertWeight(latest.weight, latest.unit, unit) - Number(c.weight)) >= 0.1) {
    const today = localKey(new Date());
    const entry = (bodyLogs || []).find((l) => l.day === today);
    ({ logs: bodyLogs } = await api("body", { body: { day: today, weight: c.weight, unit, bodyFat: entry?.bodyFat ?? "" } }));
  }
  const goalWeight = goalHasWeight(c.goal) ? fmtOne(unit === "lb" ? p.goalKg * LB_PER_KG : p.goalKg) : c.goal === "maintain" ? c.weight : "";
  ({ goals: userGoals } = await api("goals", {
    method: "PUT",
    body: {
      sex: c.sex, birthYear: new Date().getFullYear() - p.age, heightCm: p.cm, activity: c.activity, plan: c.goal,
      pace: goalHasWeight(c.goal) ? c.pace : "", weight: goalWeight, weightUnit: unit, bodyFat: "",
      kcal: m.kcal, protein: m.protein, carbs: m.carbs, fat: m.fat,
    },
  }));
}

function coachStartedLine(plan) {
  const next = coachNextDay(plan);
  const where = "Each day has its own folder on Workouts now.";
  return next.today ? `Locked in! ${where} First session is today: ${next.day.name}. Let's go!` : `Locked in! ${where} See you ${WEEKDAYS[next.day.weekday]} for ${next.day.name}!`;
}

/* ---------- showing a plan ---------- */

// Today's session, or the next one.
function coachNextDay(plan) {
  const wd = new Date().getDay();
  for (let i = 0; i < 7; i++) {
    const day = plan.days.find((d) => d.weekday === (wd + i) % 7);
    if (day) return { day, today: i === 0, inDays: i };
  }
  return { day: plan.days[0], today: false, inDays: 0 };
}

const fmtReps = (e) => (e.repsLow === e.repsHigh ? `${e.repsLow}` : `${e.repsLow}–${e.repsHigh}`);
// A hold's target in seconds: the plan's own, else by experience.
const holdTarget = (e) => e.holdSec || { new: 20, seasoned: 45 }[activePlan()?.answers?.experience] || 30;
// "3 × 8–12 · 1:30 rest", or "Cardio" (with its target) for a cardio exercise in the plan.
function planDose(e, { rest = " rest" } = {}) {
  const x = exercises.find((y) => y.id === e.exerciseId);
  if (x?.kind === "cardio") return targetText(x) ? `Cardio · ${targetText(x)}` : "Cardio";
  // A draft plan's new exercises aren't in the library yet, so their name says what they are.
  const hold = (x ? measureOf(x) : guessMeasure(e.name)) === "hold";
  return `${e.sets} × ${hold ? `${holdTarget(e)}s hold` : fmtReps(e)}${e.restSec ? ` · ${fmtRest(e.restSec)}${rest}` : ""}`;
}

// Each training day's color, in week order: the squad's colors.
const PLAN_DAY_COLORS = ["var(--torch)", "var(--blaze)", "var(--ember)", "var(--sizzle)", "var(--spark)", "var(--go)"];
// About how long a day takes: each set plus its rest, and a cardio exercise's target time.
function planDayMinutes(d) {
  const sec = d.exercises.reduce((t, e) => {
    const x = exercises.find((y) => y.id === e.exerciseId);
    if (x?.kind === "cardio") return t + (x.targetSec || 900);
    return t + e.sets * (40 + (e.restSec || 0));
  }, 0);
  return Math.max(10, Math.round(sec / 300) * 5);
}

function coachPlanCard(plan, { fresh = false, intro = false } = {}) {
  const days = [...plan.days].sort((a, b) => ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7));
  const color = new Map(days.map((d, i) => [d.weekday, PLAN_DAY_COLORS[i % PLAN_DAY_COLORS.length]]));
  const count = new Set(days.flatMap((d) => d.exercises.map((e) => e.ref || e.exerciseId))).size;
  const mins = days.map(planDayMinutes);
  const avg = Math.round(mins.reduce((a, b) => a + b, 0) / (mins.length || 1) / 5) * 5;
  const todayWd = new Date().getDay();
  return `<section class="coach-plan${fresh ? " fresh" : ""}${intro ? " intro" : ""}">
    <header class="cp-head">
      <div class="cp-art" aria-hidden="true">${["blaze", "spark", "torch", "ember", "sizzle"].map((w) => `<img src="${SQUAD_FACE[w]}" width="56" height="56" alt="">`).join("")}</div>
      <span class="duo-kicker">Your week</span>
      <h2>${esc(plan.splitName)}</h2>
      ${plan.summary ? `<p>${esc(plan.summary)}</p>` : ""}
    </header>
    <div class="cp-stats">
      <div><b>${days.length}</b><span>days a week</span></div>
      <div><b>${count}</b><span>exercises</span></div>
      <div><b>~${avg}</b><span>min a session</span></div>
    </div>
    <div class="cp-week" role="list" aria-label="Your week">${WEEK_ORDER.map((wd) => {
      const d = days.find((x) => x.weekday === wd);
      return `<div role="listitem" class="cp-wd${d ? " on" : ""}${wd === todayWd ? " today" : ""}" style="${d ? `--dc:${color.get(wd)}` : ""}">
        <b>${WEEKDAYS[wd].slice(0, 1)}</b><span>${d ? esc(d.name) : "Rest"}</span></div>`;
    }).join("")}</div>
    <div class="cp-days">${days.map((d, i) => `
      <article class="coach-day" style="--dc:${color.get(d.weekday)}; --i:${i}">
        <header><span class="cp-pill">${WEEKDAYS[d.weekday].slice(0, 3)}</span><h3>${esc(d.name)}</h3>
          <small>${d.exercises.length} exercises · ~${mins[i]} min</small></header>
        <ol>${d.exercises.map((e) => `<li><span>${esc(e.name)}</span><em>${esc(planDose(e))}</em></li>`).join("")}</ol>
      </article>`).join("")}</div>
    ${intro ? `<p class="cp-folders">${ico("folder")} Starting it gives each day its own folder on Workouts, repeating every week.</p>` : ""}
    ${plan.source === "template" ? `<p class="muted coach-note">Built from Blaze's standard templates. The AI coach wasn't available just now.</p>` : ""}
  </section>`;
}

// While Blaze builds: the squad's checklist, ticking along.
function coachBuildingHtml() {
  const steps = [
    ["blaze", "Picking exercises for your goal"],
    ["torch", "Setting sets, reps and rest"],
    ["spark", "Fitting in your cardio"],
    ["ember", "Lining up brain breaks"],
    ["blaze", "Laying out your week"],
  ];
  return `<section class="coach-building" aria-live="polite" aria-label="Building your plan">
    <div class="cbld-ring"><img src="${SQUAD_FACE.blaze}" width="64" height="64" alt=""></div>
    <h3>Building your week…</h3>
    <ol>${steps.map(([w, t], i) => `<li style="--i:${i}"><img src="${SQUAD_FACE[w]}" width="26" height="26" alt=""><span>${t}</span><i aria-hidden="true"></i></li>`).join("")}</ol>
  </section>`;
}

// #/coach with a plan: the plan, with ways to rebuild or end it.
function drawCoachPlanScreen() {
  const plan = coachPlan;
  const draft = plan.status === "draft";
  const gone = new Set(archived.map((x) => x.id)); // archived from here: out of the plan's view, restorable with Undo
  const days = [...plan.days].sort((a, b) => ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7)).map((d) => ({ ...d, exercises: d.exercises.filter((e) => !gone.has(e.exerciseId)) }));
  const color = new Map(days.map((d, i) => [d.weekday, PLAN_DAY_COLORS[i % PLAN_DAY_COLORS.length]]));
  const mins = days.map(planDayMinutes);
  const avg = Math.round(mins.reduce((a, b) => a + b, 0) / (mins.length || 1) / 5) * 5;
  const count = new Set(days.flatMap((d) => d.exercises.map((e) => e.ref || e.exerciseId))).size;
  const todayWd = new Date().getDay();
  const next = days.find((d) => d.weekday === coachNextDay(plan).day.weekday);
  const doneToday = (id) => exercises.find((x) => x.id === id)?.lastDay === localKey(new Date());
  const row = (e, d) => {
    const inLib = exercises.some((x) => x.id === e.exerciseId);
    const done = inLib && d.weekday === todayWd && doneToday(e.exerciseId);
    const inner = `<span class="mp-ex-name">${esc(e.name)}</span><em>${esc(planDose(e))}</em>`;
    if (!inLib) return `<li><span class="mp-ex">${inner}</span></li>`;
    return `<li class="mp-row" data-flip="ex:${d.weekday}:${e.exerciseId}" data-wd="${d.weekday}" data-id="${e.exerciseId}">
      <button type="button" class="mp-ex${done ? " done" : ""}" data-mp="toggle" aria-expanded="false">${inner}</button>
      <div class="mp-panel" hidden></div></li>`;
  };
  app.innerHTML = `<div class="st-room" aria-hidden="true"></div>
    <div class="st-page mp-page">
      ${topBarHtml()}
      <header class="page-head st-sub-head"><button type="button" class="st-back" data-go="#/studio/plan" aria-label="Back">‹</button><h1>${draft ? "New plan" : "My plan"}</h1></header>
      <section class="mp-hero">
        <span class="duo-kicker">${draft ? "Built and ready when you are" : `Started ${esc(whenText(localKey(new Date(plan.startedAt))))}`}</span>
        <h2>${esc(plan.splitName)}</h2>
        ${plan.summary ? `<p>${esc(plan.summary)}</p>` : ""}
        <div class="cp-stats">
          <div><b>${days.length}</b><span>days a week</span></div>
          <div><b>${count}</b><span>exercises</span></div>
          <div><b>~${avg}</b><span>min a session</span></div>
        </div>
        <div class="cp-week" role="list" aria-label="Your week">${WEEK_ORDER.map((wd) => {
          const d = days.find((x) => x.weekday === wd);
          return `<div role="listitem" class="cp-wd${d ? " on" : ""}${wd === todayWd ? " today" : ""}" style="${d ? `--dc:${color.get(wd)}` : ""}">
            <b>${WEEKDAYS[wd].slice(0, 1)}</b><span>${d ? esc(d.name) : "Rest"}</span></div>`;
        }).join("")}</div>
      </section>
      <div class="mp-days">${days.map((d, i) => `
        <details class="mp-day" data-wd="${d.weekday}" style="--dc:${color.get(d.weekday)}"${d === next ? " open" : ""}>
          <summary><span class="cp-pill">${WEEKDAYS[d.weekday].slice(0, 3)}</span>
            <span class="mp-day-t"><b>${esc(d.name)}</b><small>${d.exercises.length} exercises · ~${mins[i]} min</small></span>
            ${d.weekday === todayWd ? `<span class="mp-badge">Today</span>` : d === next ? `<span class="mp-badge soft">Next</span>` : ""}
            <span class="mp-chev">${CHEVRON}</span></summary>
          <ol>${d.exercises.map((e) => row(e, d)).join("")}</ol>
        </details>`).join("")}</div>
      ${plan.source === "template" ? `<p class="mp-note">Built from Blaze's standard templates. The AI coach wasn't available just now.</p>` : ""}
      <p class="error" id="coach-error" role="alert"></p>
      <div class="actions coach-actions mp-actions">
        ${draft ? `<button class="primary" data-coach="start-draft">Start this plan</button>` : ""}
        <button class="ghost" data-go="#/coach/diy/edit">Edit it myself</button>
        <button class="ghost" data-go="#/coach/new">Build a new plan</button>
        ${draft ? "" : `<button class="ghost danger-text" data-coach="end">End this plan</button>`}
      </div>
      <p class="mp-note">General fitness guidance, not medical advice. Stop any exercise that causes pain.</p>
    </div>`;
  fillTopStreak();
}

/* ---------- My plan: tap an exercise for its stats and quick actions ---------- */

const mpDetail = new Map(); // exercise id -> its logged sets, fetched the first time it's opened

function mpStatsHtml(x, logged) {
  const { sets, unit, weighted } = exerciseSummary(logged || []);
  const tile = (v, l) => `<div><b>${esc(String(v))}</b><span>${esc(l)}</span></div>`;
  const days = new Set((logged || []).map((s) => s.day)).size;
  if (!(logged || []).length) return `<p class="mp-empty">Not logged yet. Your numbers show up here after your first set.</p>`;
  const last = [...logged].sort((a, b) => b.day.localeCompare(a.day))[0];
  const bits = [];
  if (x.kind !== "cardio" && weighted) {
    const best = sets.filter((s) => s.e1rm !== null);
    const heavy = best.reduce((a, b) => (b.load > a.load ? b : a));
    bits.push(tile(`${Math.round(heavy.load)} ${unit}`, "Heaviest set"), tile(Math.max(...sets.map((s) => s.best)), "Most reps in a set"));
  } else if (sets.length) {
    bits.push(tile(Math.max(...sets.map((s) => s.best)), "Most reps in a set"));
  }
  bits.push(tile(logged.length, logged.length === 1 ? "Set logged" : "Sets logged"), tile(days, days === 1 ? "Day trained" : "Days trained"));
  return `<div class="mp-stats">${bits.slice(0, 4).join("")}</div><p class="mp-last">Last trained ${esc(whenText(last.day))}</p>`;
}

function mpPanelHtml(x, idx, count, logged) {
  return `<div class="mp-quick" role="group" aria-label="Quick actions">
      <button type="button" data-mp="up" aria-label="Move up" ${idx === 0 ? "disabled" : ""}>↑ Up</button>
      <button type="button" data-mp="down" aria-label="Move down" ${idx === count - 1 ? "disabled" : ""}>↓ Down</button>
      <button type="button" data-mp="archive">${ARCHIVE_ICON}<span>Archive</span></button>
    </div>
    ${[x.bodyGroup, x.intensity].filter(Boolean).length ? `<p class="mp-tags">${[x.bodyGroup, x.intensity].filter(Boolean).map((t) => `<span>${esc(String(t))}</span>`).join("")}</p>` : ""}
    ${logged === undefined ? `<span class="skel skel-stat"></span>` : mpStatsHtml(x, logged)}
    <div class="mp-links">
      <button type="button" class="mp-history" data-go="#/coach/history/${x.id}">View full history</button>
      <button type="button" class="link mp-open" data-go="#/exercise/${x.id}">Open exercise ${CHEVRON}</button>
    </div>`;
}

function mpRefresh(li) {
  const x = exercises.find((y) => y.id === Number(li.dataset.id));
  const list = [...li.parentElement.querySelectorAll(".mp-row")];
  const panel = li.querySelector(".mp-panel");
  if (x && !panel.hidden) panel.innerHTML = mpPanelHtml(x, list.indexOf(li), list.length, mpDetail.get(x.id));
}

document.addEventListener("click", async (ev) => {
  const btn = ev.target.closest(".mp-page [data-mp]");
  if (!btn) return;
  const li = btn.closest(".mp-row");
  const id = Number(li.dataset.id);
  const x = exercises.find((y) => y.id === id);
  if (!x) return;
  const act = btn.dataset.mp;
  if (act === "toggle") {
    const panel = li.querySelector(".mp-panel");
    const open = panel.hidden;
    for (const o of li.closest(".mp-page").querySelectorAll(".mp-row")) {
      if (o === li) continue;
      o.querySelector(".mp-panel").hidden = true;
      o.querySelector("[data-mp=toggle]").setAttribute("aria-expanded", "false");
    }
    panel.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    if (open) {
      mpRefresh(li);
      if (!mpDetail.has(id)) {
        try { mpDetail.set(id, (await api(`exercises/${id}`)).sets || []); } catch { mpDetail.set(id, []); }
        if (!panel.hidden) mpRefresh(li);
      }
    }
    return;
  }
  if (act === "archive") {
    await setArchived(x, true);
    await collapseOut(li);
    li.remove();
    toast(`Archived ${x.name}`, { action: "Undo", onAction: () => setArchived(x, false).then(() => current?.view === "coach" && drawCoachPlanScreen()) });
    return;
  }
  // Up or down: swap the rows now, then tell the server. A failure puts it back.
  const dir = act === "up" ? -1 : 1;
  const sib = dir < 0 ? li.previousElementSibling : li.nextElementSibling;
  if (!sib?.classList.contains("mp-row")) return;
  const wd = Number(li.dataset.wd);
  flip(li.closest(".mp-page"), ".mp-row", () => {
    if (dir < 0) li.parentElement.insertBefore(li, sib);
    else li.parentElement.insertBefore(sib, li);
  });
  mpRefresh(li);
  const day = coachPlan.days.find((d) => d.weekday === wd);
  const i = day.exercises.findIndex((e) => e.exerciseId === id);
  const swap = (a, b) => ([day.exercises[a], day.exercises[b]] = [day.exercises[b], day.exercises[a]]);
  const j = day.exercises.findIndex((e) => e.exerciseId === Number(sib.dataset.id));
  swap(i, j);
  try { await api(`coach/plans/${coachPlan.id}/move`, { method: "PUT", body: { weekday: wd, exerciseId: id, dir } }); }
  catch (ex) { swap(i, j); toast(ex.message, { error: true }); drawCoachPlanScreen(); }
});


/* ---------- Full history for one exercise in My plan: stats, a timeline, and Blaze's read on it ---------- */

const agoText = (day) => {
  const n = Math.round((keyToDate(localKey(new Date())) - keyToDate(day)) / 864e5);
  return n <= 0 ? "Today" : n === 1 ? "Yesterday" : n < 14 ? `${n} days ago` : n < 60 ? `${Math.round(n / 7)} weeks ago` : `${Math.round(n / 30)} months ago`;
};
const HISTORY_SHOWN = 10; // sessions in the timeline before "Show older"

// The sessions, oldest first, each with its sets and whether it set a new best.
function historySessions(logged, summary) {
  const byDay = new Map();
  for (const s of logged) {
    if (!byDay.has(s.day)) byDay.set(s.day, []);
    byDay.get(s.day).push(s);
  }
  const scored = new Map();
  for (const s of summary.sets) scored.set(s.day, Math.max(scored.get(s.day) ?? 0, (summary.weighted ? s.load : s.best) ?? 0));
  let best = 0;
  return [...byDay.keys()].sort().map((day) => {
    const score = scored.get(day) ?? 0;
    const pr = score > best && best > 0; // the first session isn't a record, it's a start
    best = Math.max(best, score);
    return { day, sets: byDay.get(day).sort((a, b) => (a.loggedAt || "").localeCompare(b.loggedAt || "") || a.id - b.id), score, pr };
  });
}

// Blaze's read on it: plain rules over the history and the plan's own targets, no model call.
function blazeTips(x, sessions, summary, planEx) {
  if (!sessions.length) return ["No sets logged yet. Log your first one and I'll start reading your numbers."];
  const tips = [];
  const last = sessions.at(-1);
  const daysAgo = Math.round((keyToDate(localKey(new Date())) - keyToDate(last.day)) / 864e5);
  const working = summary.sets.filter((s) => s.day === last.day);
  const hi = planEx?.repsHigh;
  const unit = summary.unit;
  const bump = (w) => Math.round((w + (unit === "kg" ? 2.5 : 5)) * 2) / 2;
  if (daysAgo >= 14) tips.push(`It's been ${daysAgo} days. Ease back in: start about 10% lighter and build up over a couple of sessions.`);
  if (last.pr && sessions.length > 1) tips.push(`New best in your last session. Nice work! Don't chase another one right away, repeat it first.`);
  if (summary.weighted && hi && working.length && working.every((s) => s.best >= hi) && working.length >= (planEx.sets || 1) && daysAgo < 14) {
    const top = working.reduce((a, b) => (b.load > a.load ? b : a));
    tips.push(`You hit ${hi} reps on every set at ${fmtWeightNum(Math.round(top.load * 2) / 2)} ${unit}. Ready to go up: try ${fmtWeightNum(bump(Math.round(top.load * 2) / 2))} ${unit} next time.`);
  } else if (!summary.weighted && hi && working.length && working.every((s) => s.best >= hi) && daysAgo < 14) {
    tips.push(`You reached ${hi} reps on every set. Add a rep to each set, or move to a harder version of this one.`);
  }
  const lastThree = sessions.slice(-3);
  if (sessions.length >= 4 && lastThree.every((s) => s.score && !s.pr)) {
    tips.push(`Your last 3 sessions haven't beaten your best. Try a lighter week (about 10% off), or swap the rep range for a while, then come back stronger.`);
  }
  if (sessions.length >= 2 && !tips.length && daysAgo < 14) {
    tips.push(summary.sets.length ? "Steady work. Aim to add one rep or a little weight on one set next time, small steps add up." : "Steady work. Try to beat your last session's time or add a little more next time.");
  }
  if (!tips.length) tips.push("Good start. A few more sessions and I can spot your trend.");
  return tips.slice(0, 3);
}

function historySpark(sessions, unit, weighted) {
  const pts = sessions.filter((s) => s.score);
  if (pts.length < 2) return "";
  const W = 300, H = 84, P = 8;
  const lo = Math.min(...pts.map((p) => p.score)), hi = Math.max(...pts.map((p) => p.score));
  const xy = pts.map((p, i) => [P + (i / (pts.length - 1)) * (W - 2 * P), H - P - (hi === lo ? 0.5 : (p.score - lo) / (hi - lo)) * (H - 2 * P)]);
  return `<section class="mh-card"><h3>${weighted ? "Heaviest set over time" : "Best set over time"}</h3>
    <svg class="mh-spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="${weighted ? "Heaviest set" : "Best reps"} over ${pts.length} sessions, from ${Math.round(pts[0].score)} to ${Math.round(pts.at(-1).score)}${weighted ? ` ${unit}` : ""}" preserveAspectRatio="none">
      <polyline points="${xy.map((p) => p.map((n) => n.toFixed(1)).join(",")).join(" ")}" fill="none" stroke="var(--torch)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      ${xy.map((p, i) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${pts[i].pr ? 4.5 : 3}" fill="${pts[i].pr ? "var(--go)" : "var(--torch)"}"/>`).join("")}
    </svg>
    <p class="mh-range"><span>${shortDay(pts[0].day)} · ${Math.round(pts[0].score)}${weighted ? ` ${unit}` : ""}</span><span>${shortDay(pts.at(-1).day)} · ${Math.round(pts.at(-1).score)}${weighted ? ` ${unit}` : ""}</span></p></section>`;
}

async function renderPlanHistory(id) {
  const head = (title, sub = "") => `<div class="st-room" aria-hidden="true"></div>
    <div class="st-page mp-page mh-page">${topBarHtml()}
      <header class="page-head st-sub-head"><button type="button" class="st-back" data-go="#/coach/plan" aria-label="Back to my plan">‹</button><h1>${esc(title)}</h1></header>
      ${sub ? `<p class="mh-sub">${esc(sub)}</p>` : ""}`;
  app.innerHTML = `${head("History")}<span class="skel skel-panel"></span><span class="skel skel-stat"></span></div>`;
  fillTopStreak();
  let data;
  try { data = await api(`exercises/${id}`); } catch (ex) {
    if (current?.view !== "coach") return;
    app.innerHTML = `${head("History")}<div class="empty">${esc(ex.message)}</div></div>`;
    return fillTopStreak();
  }
  if (current?.view !== "coach") return;
  const x = data.exercise;
  const logged = data.sets || [];
  mpDetail.set(id, logged);
  const summary = exerciseSummary(logged);
  const sessions = historySessions(logged, summary);
  const planEx = coachPlan?.days.flatMap((d) => d.exercises).find((e) => e.exerciseId === id);
  const tips = blazeTips(x, sessions, summary, planEx);
  const tile = (v, l) => `<div><b>${esc(String(v))}</b><span>${esc(l)}</span></div>`;
  const tiles = [];
  if (summary.weighted) {
    const withLoad = summary.sets.filter((s) => s.e1rm !== null);
    const heavy = withLoad.reduce((a, b) => (b.load > a.load ? b : a));
    tiles.push(tile(`${Math.round(heavy.load)} ${summary.unit}`, "Heaviest set"));
  }
  if (summary.sets.length) tiles.push(tile(Math.max(...summary.sets.map((s) => s.best)), "Most reps in a set"));
  tiles.push(tile(logged.length, "Sets logged"), tile(sessions.length, "Days trained"));
  if (sessions.length) tiles.push(tile(shortDay(sessions[0].day), "First trained"), tile(shortDay(sessions.at(-1).day), "Last trained"));
  if (tiles.length % 3 && sessions.length) tiles.push(tile(Math.round((logged.length / sessions.length) * 10) / 10, "Sets per day")); // keeps the last row full
  const cols = tiles.length % 3 === 0 ? 3 : 2;
  const sub = [x.equipment, x.muscle, x.bodyGroup].filter(Boolean).join(" · ");
  const rows = [...sessions].reverse();
  const item = (s, i) => `<li class="mh-item${s.pr ? " pr" : ""}"${i >= HISTORY_SHOWN ? " hidden data-older" : ""}>
      <span class="mh-dot" aria-hidden="true"></span>
      <div class="mh-when"><b>${esc(keyToDate(s.day).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }))}</b><small>${esc(agoText(s.day))}</small>${s.pr ? `<span class="mh-pr">New best</span>` : ""}</div>
      <ol>${s.sets.map((t) => `<li>${esc(setText(t))}</li>`).join("")}</ol></li>`;
  app.innerHTML = `${head(x.name, sub)}
    <section class="mh-blaze">
      <img src="${SQUAD_FACE.blaze}" width="44" height="44" alt="">
      <div><b>Blaze's read</b>${tips.map((t) => `<p>${esc(t)}</p>`).join("")}</div>
    </section>
    <div class="mh-card"><div class="mp-stats mh-stats" style="--cols:${cols}">${tiles.join("")}</div></div>
    ${historySpark(sessions, summary.unit, summary.weighted)}
    <section class="mh-card"><h3>Timeline</h3>
      ${rows.length ? `<ul class="mh-timeline">${rows.map(item).join("")}</ul>
        ${rows.length > HISTORY_SHOWN ? `<button type="button" class="ghost mh-more" data-mh="more">Show older (${rows.length - HISTORY_SHOWN})</button>` : ""}`
        : `<p class="mp-empty">Nothing logged yet.</p>`}
    </section>
    <div class="actions coach-actions mp-actions"><button class="ghost" data-go="#/exercise/${x.id}">Open exercise</button></div></div>`;
  fillTopStreak();
}

document.addEventListener("click", (ev) => {
  const btn = ev.target.closest(".mh-page [data-mh=more]");
  if (!btn) return;
  for (const li of btn.closest(".mh-page").querySelectorAll("[data-older]")) li.hidden = false;
  btn.remove();
});

/* ---------- Home and the exercise screen ---------- */

const COACH_DISMISS = "coach-promo-dismissed";

// The "Want a plan?" card shows until it's dismissed or a plan starts; then Home shows a second
// row of tiles (Blaze, Spark, share) in its place.
function coachPromoVisible() {
  if (activePlan() || coachPlan === undefined) return false;
  if (coachPlan?.status === "draft") return true;
  try { return localStorage.getItem(COACH_DISMISS) !== "1"; } catch { return true; }
}

// Nothing to train yet (no folders, no exercises): signing in starts the squad's plan chat, so
// they plan their workouts with the squad first.
const needsSquadPlan = () => !folders.length && !exercises.length;

function coachHomeHtml() {
  const plan = activePlan();
  if (!plan) {
    if (!coachPromoVisible()) return "";
    const draft = coachPlan?.status === "draft";
    const later = coachProfile?.planLater;
    return `<section class="coach-promo">
      <button type="button" class="coach-promo-x" data-coach="dismiss" aria-label="Hide this">✕</button>
      <div class="coach-promo-art">${idleSprite("blaze", { small: true })}${idleSprite("spark", { small: true })}${idleSprite("sizzle", { small: true })}</div>
      <div class="coach-promo-text">
        <h2>${draft ? "Your plan is ready" : later ? "Ready for your plan?" : "Want a plan?"}</h2>
        <p>${draft ? "Blaze built your week. Take a look and start it."
          : later ? "Blaze has your answers. Pick your days and it's built in seconds."
          : "Chat with the squad: training, cardio, brain breaks and food targets in about two minutes. Or build it yourself."}</p>
        <div class="coach-promo-actions">
          <button class="primary" data-go="#/coach${draft ? "/plan" : "/new"}">${draft ? "See my plan" : "Build my plan"}</button>
          ${draft || later ? "" : `<button class="ghost" data-coach="later-home">Plan later</button>`}
        </div>
      </div>
    </section>`;
  }
  const { day: nextDay, today, inDays } = coachNextDay(plan);
  const gone = new Set(archived.map((x) => x.id)); // archived from My plan: not on today's list either
  const day = { ...nextDay, exercises: nextDay.exercises.filter((e) => !gone.has(e.exerciseId)) };
  const doneToday = (id) => exercises.find((x) => x.id === id)?.lastDay === localKey(new Date());
  const rows = day.exercises.map((e) => {
    const done = today && doneToday(e.exerciseId);
    return `<button class="coach-ex${done ? " done" : ""}" data-go="#/exercise/${e.exerciseId}">
      <span class="coach-check" aria-hidden="true">${done ? "✓" : ""}</span>
      <span class="coach-ex-name">${esc(e.name)}</span><em>${esc(planDose(e, { rest: "" }))}</em>${done ? `<span class="sr-only">Done</span>` : ""}
    </button>`;
  }).join("");
  const left = today ? day.exercises.filter((e) => !doneToday(e.exerciseId)).length : 0;
  const head = today
    ? `<span class="duo-kicker">Today</span><h2>${esc(day.name)}</h2><p>${left ? `${left} of ${day.exercises.length} left` : "All done. Great work!"}</p>`
    : `<span class="duo-kicker">Rest day</span><h2>Next: ${esc(day.name)}</h2><p>${inDays === 1 ? "Tomorrow" : WEEKDAYS[day.weekday]}</p>`;
  const guided = today && left && !session
    ? `<button type="button" class="duo-btn duo-btn-go sess-start" data-sess="start-plan"><span class="sess-play" aria-hidden="true">${ico("play")}</span><span>Start guided workout</span><small>Rest timer between sets · Blaze calls the next one</small></button>`
    : "";
  return `<section class="coach-today${today ? "" : " rest"}">
    <header>${head}<button class="duo-link" data-go="#/coach/plan">Plan</button></header>
    ${today ? `<div class="coach-ex-list">${rows}</div>` : ""}
    ${guided}
  </section>`;
}

// The plan's line for one exercise: sets and reps, and a weight to try from the last session.
function coachTargetHtml(x, sets) {
  const plan = activePlan();
  if (!plan || x.kind === "cardio") return "";
  const wd = new Date().getDay();
  const days = plan.days.filter((d) => d.exercises.some((e) => e.exerciseId === x.id));
  if (!days.length) return "";
  const day = days.find((d) => d.weekday === wd) || days[0];
  const e = day.exercises.find((y) => y.exerciseId === x.id);
  const measure = measureOf(x);
  const t = measure === "weight" || measure === "reps" ? coachNextWeight(sets, e) : null;
  const help = measure === "assisted" ? sets.findLast((s) => s.style === "assisted") : null;
  const weight = measure === "hold" ? "beat your longest"
    : measure === "assisted" ? (help?.weight ? `Last help: <b>${fmtNumber(help.weight)} ${help.unit}</b>. Try a little less` : "Pick enough help for clean reps")
    : t
      ? t.up ? `Try <b>${fmtNumber(t.weight)} ${t.unit}</b>: you earned +${t.step}` : `Stay at <b>${fmtNumber(t.weight)} ${t.unit}</b> and beat your reps`
      : measure === "reps" ? "beat your reps" : `Pick a weight you could do about ${e.repsHigh + 2} times`;
  return `<div class="coach-strip">
    <img src="${SQUAD_FACE.blaze}" width="36" height="36" alt="">
    <div><span class="coach-strip-k">Plan · ${esc(day.name)}</span>
      <span class="coach-strip-v"><b>${e.sets} × ${measure === "hold" ? `${holdTarget(e)}s` : fmtReps(e)}</b> · ${weight}</span>
      ${e.tip ? `<small>${esc(e.tip)}</small>` : ""}</div>
  </div>`;
}

// Double progression: once every planned set reaches the top of the rep range at a weight, add
// the smallest jump. Looks at the last day logged before today.
function coachNextWeight(sets, e) {
  const today = localKey(new Date());
  const before = sets.filter((s) => s.day < today && s.weight != null && !s.style && s.durationSec == null);
  if (!before.length) return null;
  const last = before.reduce((m, s) => (s.day > m ? s.day : m), "");
  const day = before.filter((s) => s.day === last);
  const top = Math.max(...day.map((s) => s.weight));
  const atTop = day.filter((s) => s.weight === top);
  const reps = (s) => s.reps ?? Math.min(s.repsLeft ?? 0, s.repsRight ?? 0);
  const unit = atTop[0].unit;
  const step = unit === "kg" ? 2.5 : 5;
  const up = atTop.length >= e.sets && atTop.every((s) => reps(s) >= e.repsHigh);
  return { weight: up ? top + step : top, unit, up, step: `${step} ${unit}` };
}

/* ---------- wiring ---------- */

document.addEventListener("click", async (ev) => {
  const btn = ev.target.closest("[data-coach]");
  if (!btn) return;
  const act = btn.dataset.coach;
  if (act === "dismiss") {
    try { localStorage.setItem(COACH_DISMISS, "1"); } catch { /* storage blocked */ }
    renderHome(); // the Blaze, Spark and share tiles take its place
    markViewIn(app);
    return;
  }
  if (act === "later-home") {
    // Not now: the card goes, and My plan on Home opens the squad whenever they're ready.
    try { localStorage.setItem(COACH_DISMISS, "1"); } catch { /* storage blocked */ }
    renderHome();
    markViewIn(app);
    toast("No problem. Tap Get a plan whenever you're ready.");
    return;
  }
  if (act === "end") {
    if (!confirm("End this plan? Your exercises and everything you've logged stay.")) return;
    await api(`coach/plans/${coachPlan.id}`, { method: "DELETE" });
    coachPlan = null;
    location.hash = "#/";
    return;
  }
  if (act === "start-draft") {
    btn.disabled = true;
    try {
      ({ plan: coachPlan } = await api(`coach/plans/${coachPlan.id}/start`, { body: {} }));
      if (user.squad) user.squad.trainingDays = coachPlan.days.length;
      await loadLibrary();
      squadBig({ moment: "blaze/plan", title: "Plan started!", icon: "fire" });
      location.hash = "#/";
    } catch (e) {
      $("#coach-error").textContent = e.message;
      btn.disabled = false;
    }
    return;
  }
  if (!coachChat) return;
  if (act === "close" || act === "finish") {
    coachChat = null;
    location.hash = "#/";
  } else if (act === "undo") coachUndo();
  else if (act === "one") coachAnswer(JSON.parse(btn.dataset.v));
  else if (act === "toggle") {
    const v = JSON.parse(btn.dataset.v);
    const { pending } = coachTranscript();
    const max = COACH_STEPS[pending].ask.max;
    const picked = coachChat.picking || [];
    coachChat.picking = picked.includes(v) ? picked.filter((p) => p !== v) : max && picked.length >= max ? picked : [...picked, v];
    $(".coach-foot .wiz-foot-inner").innerHTML = coachFoot(pending);
  } else if (act === "many") {
    const { pending } = coachTranscript();
    const order = COACH_STEPS[pending].ask.options(coachChat.answers).map((o) => o.id);
    coachAnswer([...(coachChat.picking || [])].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
  } else if (act === "none") coachAnswer([]);
  else if (act === "skip") coachAnswer("");
  else if (act === "retry") {
    coachChat.error = "";
    coachBuild();
  } else if (act === "restart") {
    newCoachChat();
    drawCoach();
  } else if (act === "start") coachStart(btn);
  else if (act === "save-later") coachSaveLater(btn);
  else if (act === "retry-review") {
    coachChat.error = "";
    coachReview();
  } else if (act === "routine-plan") routineToPlan();
  else if (act === "to-chat") {
    // Same goal and experience, now through the plan chat.
    coachChat.answers.route = "chat";
    coachChat.review = null;
    coachChat.shown = Infinity;
    drawCoach();
  }
});

document.addEventListener("submit", (ev) => {
  if (!ev.target.dataset?.coachForm) return;
  ev.preventDefault();
  readCoachForm(ev.target);
});

/* ---------- building a plan yourself (#/coach/diy, or #/coach/diy/edit for the current plan) ---------- */

// Sets, reps and rest to start each exercise from, by goal (src/coach.js DOSE, the compound row).
const DIY_DOSE = { strength: [4, 3, 6, 180], gain: [3, 6, 10, 120], tone: [3, 8, 12, 90], lose: [3, 8, 12, 90], maintain: [3, 6, 10, 120] };
const DIY_RESTS = [0, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300];
let diy = null; // { goal, days: { [weekday]: { name, exercises: [{ exerciseId, sets, repsLow, repsHigh, restSec }] } }, error }

function renderDiy(edit) {
  const plan = edit ? coachPlan : null;
  if (!diy || edit !== diy.edit) {
    const goal = plan?.answers?.goal || coachProfile?.goal || (PLAN_GOALS[userGoals?.plan] ? userGoals.plan : "gain");
    diy = { edit, goal, days: {}, error: "" };
    for (const d of plan?.days || []) {
      diy.days[d.weekday] = { name: d.name, exercises: d.exercises.filter((e) => exercises.some((x) => x.id === e.exerciseId))
        .map((e) => ({ exerciseId: e.exerciseId, sets: e.sets, repsLow: e.repsLow, repsHigh: e.repsHigh, holdSec: e.holdSec, restSec: e.restSec ?? 90 })) };
    }
  }
  drawDiy();
}

const diyDose = () => DIY_DOSE[diy.goal] || DIY_DOSE.maintain;
const diyItem = (exerciseId) => {
  const x = exercises.find((y) => y.id === exerciseId);
  const [sets, repsLow, repsHigh, restSec] = diyDose();
  return x?.kind === "cardio" ? { exerciseId, sets: 1, repsLow: 1, repsHigh: 1, restSec: 0 } : { exerciseId, sets, repsLow, repsHigh, restSec };
};

function drawDiy() {
  const picked = WEEK_ORDER.filter((d) => diy.days[d]);
  const sug = coachSuggest({ goal: diy.goal, experience: coachProfile?.experience || "some" });
  const lib = exercises.slice().sort((a, b) => a.name.localeCompare(b.name));
  const exOptions = lib.map((x) => `<option value="${x.id}">${esc(x.name)}${x.kind === "cardio" ? " (cardio)" : ""}</option>`).join("");
  const folderOptions = folders.filter((f) => exercises.some((x) => x.folderId === f.id))
    .map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join("");
  app.innerHTML = `
    ${topbar("", { back: coachPlan ? "#/coach/plan" : "#/coach" })}
    <div class="diy">
      <header class="page-head"><h1>${diy.edit ? "Edit your plan" : "Build your own plan"}</h1><p>Pick your days, then what you'll do on each. Guided workouts use your sets and rest.</p></header>
      <div class="diy-goals" role="group" aria-label="Goal">${Object.entries(PLAN_GOALS).map(([id, g]) =>
        `<button type="button" class="diy-goal${id === diy.goal ? " on" : ""}" data-diy="goal" data-v="${id}" aria-pressed="${id === diy.goal}">${esc(g.name)}</button>`).join("")}</div>
      <div class="diy-tip">
        <img src="${SQUAD_FACE.blaze}" width="40" height="40" alt="">
        <div><b>Blaze's tip</b><p>${esc(COACH_SCIENCE[diy.goal])}</p>
          <p class="diy-sug">Suggested: ${sug.n} days, ${esc(COACH_SPLITS[sug.split])} (${dayList(sug.weekdays)}).
            <button type="button" class="link" data-diy="use-days">Use these days</button></p></div>
      </div>
      <h2 class="duo-h2">Your days</h2>
      <div class="exl-week diy-week" role="group" aria-label="Training days">${WEEK_ORDER.map((d) =>
        `<button type="button" class="wk${diy.days[d] ? " on" : ""}" data-diy="day" data-v="${d}" aria-pressed="${!!diy.days[d]}" aria-label="${WEEKDAYS[d]}"><b>${WEEKDAYS[d][0]}</b><i aria-hidden="true"></i></button>`).join("")}</div>
      ${picked.length ? "" : `<p class="muted diy-empty">Tap the days you'll train.</p>`}
      ${picked.map((d) => {
        const day = diy.days[d];
        return `<section class="diy-day" data-wd="${d}">
          <header><span class="diy-wd">${WEEKDAYS[d]}</span>
            <input class="diy-name" data-diy-f="name" value="${esc(day.name)}" maxlength="40" placeholder="Name it, like Push or Legs" aria-label="${WEEKDAYS[d]}'s name"></header>
          ${day.exercises.map((e, i) => {
            const x = exercises.find((y) => y.id === e.exerciseId);
            const cardio = x?.kind === "cardio";
            return `<div class="diy-ex" data-i="${i}">
              <span class="diy-ex-name">${esc(x?.name || "")}</span>
              ${cardio ? `<span class="diy-ex-cardio">Cardio</span>` : `
              <label>Sets<input data-diy-f="sets" data-ghost type="number" inputmode="numeric" min="1" max="10" value="${e.sets}"></label>
              ${measureOf(x) === "hold"
                ? `<label>Seconds<input data-diy-f="hold" data-ghost type="number" inputmode="numeric" min="5" max="600" value="${holdTarget(e)}"></label>`
                : `<label>Reps<input data-diy-f="reps" data-ghost inputmode="numeric" value="${e.repsLow === e.repsHigh ? e.repsLow : `${e.repsLow}-${e.repsHigh}`}" maxlength="5"></label>`}
              <label>Rest<select data-diy-f="rest">${DIY_RESTS.map((r) => `<option value="${r}"${r === e.restSec ? " selected" : ""}>${r ? fmtRest(r) : "None"}</option>`).join("")}</select></label>`}
              <button type="button" class="icon-btn" data-diy="remove" aria-label="Remove ${esc(x?.name || "")}">✕</button>
            </div>`;
          }).join("")}
          <div class="diy-add">
            <select data-diy-f="add" aria-label="Add an exercise"><option value="">+ Add an exercise…</option>${exOptions}</select>
            ${folderOptions ? `<select data-diy-f="folder" aria-label="Add a whole folder"><option value="">+ Add a folder…</option>${folderOptions}</select>` : ""}
          </div>
        </section>`;
      }).join("")}
      ${lib.length ? "" : `<p class="muted">You don't have any exercises yet. Add some from Workouts first, then come back.</p>`}
      <p class="error" role="alert">${esc(diy.error)}</p>
      <div class="actions"><button type="button" class="primary" data-diy="save" ${picked.length ? "" : "disabled"}>${diy.edit ? "Save my plan" : "Start my plan"}</button></div>
    </div>`;
}

document.addEventListener("click", async (ev) => {
  const btn = ev.target.closest("[data-diy]");
  if (!btn || !diy) return;
  const act = btn.dataset.diy;
  if (act === "goal") {
    diy.goal = btn.dataset.v;
  } else if (act === "day") {
    const d = Number(btn.dataset.v);
    if (diy.days[d]) delete diy.days[d];
    else diy.days[d] = { name: "", exercises: [] };
  } else if (act === "use-days") {
    const sug = coachSuggest({ goal: diy.goal, experience: coachProfile?.experience || "some" });
    const kept = {};
    for (const d of sug.weekdays) kept[d] = diy.days[d] || { name: "", exercises: [] };
    diy.days = kept;
  } else if (act === "remove") {
    const d = Number(btn.closest(".diy-day").dataset.wd);
    diy.days[d].exercises.splice(Number(btn.closest(".diy-ex").dataset.i), 1);
  } else if (act === "save") {
    return saveDiy(btn);
  }
  drawDiy();
});

document.addEventListener("change", (ev) => {
  const el = ev.target.closest("[data-diy-f]");
  if (!el || !diy) return;
  const d = Number(el.closest(".diy-day")?.dataset.wd);
  const day = diy.days[d];
  if (!day) return;
  const f = el.dataset.diyF;
  const e = day.exercises[Number(el.closest(".diy-ex")?.dataset.i)];
  if (f === "name") return void (day.name = el.value.trim());
  if (f === "add" && el.value) {
    const id = Number(el.value);
    if (!day.exercises.some((x) => x.exerciseId === id)) day.exercises.push(diyItem(id));
    if (!day.name) day.name = exercises.find((x) => x.id === id)?.folderId != null ? folders.find((fo) => fo.id === exercises.find((x) => x.id === id).folderId)?.name || "" : "";
  } else if (f === "folder" && el.value) {
    const fid = Number(el.value);
    for (const x of exercises.filter((y) => y.folderId === fid)) if (!day.exercises.some((y) => y.exerciseId === x.id)) day.exercises.push(diyItem(x.id));
    if (!day.name) day.name = folders.find((fo) => fo.id === fid)?.name || "";
  } else if (e && f === "sets") {
    e.sets = Math.min(10, Math.max(1, Math.round(Number(el.value)) || 1));
  } else if (e && f === "hold") {
    e.holdSec = Math.min(600, Math.max(5, Math.round(Number(el.value)) || 30));
  } else if (e && f === "reps") {
    const [lo, hi] = el.value.split(/[^\d]+/).filter(Boolean).map(Number);
    e.repsLow = Math.min(50, Math.max(1, lo || e.repsLow));
    e.repsHigh = Math.min(50, Math.max(e.repsLow, hi || lo || e.repsHigh));
  } else if (e && f === "rest") {
    e.restSec = Number(el.value);
    return;
  } else return;
  drawDiy();
});

async function saveDiy(btn) {
  btn.disabled = true;
  diy.error = "";
  const days = WEEK_ORDER.filter((d) => diy.days[d]).map((d, n) => ({
    weekday: d, name: diy.days[d].name || `Workout ${String.fromCharCode(65 + n)}`, exercises: diy.days[d].exercises,
  }));
  try {
    const { plan: draft } = await api("coach/plans", { body: { manual: { goal: diy.goal, days } } });
    const { plan } = await api(`coach/plans/${draft.id}/start`, { body: {} });
    coachPlan = plan;
    if (user.squad) user.squad.trainingDays = plan.days.length;
    ({ profile: coachProfile } = await api("coach/profile", { method: "PUT", body: { ...coachProfile, goal: diy.goal, planLater: false } }));
    const edited = diy.edit;
    diy = null;
    if (!edited) squadBig({ moment: "blaze/plan", title: "Plan started!", icon: "fire" });
    else toast("Plan saved");
    location.hash = "#/coach/plan";
  } catch (e) {
    diy.error = e.message;
    drawDiy();
  }
}

/* ---------- Spark's weekly cardio on Home ---------- */

let cardioWeek = null; // { week, minutes }
const mondayKey = () => {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localKey(d);
};

async function loadCardioWeek() {
  if (!(coachProfile?.cardioGoalMin > 0)) return;
  try {
    const week = mondayKey();
    const { minutes } = await api(`coach/cardio?week=${week}`);
    cardioWeek = { week, minutes };
    const el = $("#spark-week");
    if (el) el.outerHTML = cardioWeekHtml();
  } catch {
    /* the card just waits */
  }
}

function cardioWeekHtml() {
  const goal = coachProfile?.cardioGoalMin;
  if (!(goal > 0)) return "";
  const m = cardioWeek?.week === mondayKey() ? cardioWeek.minutes : null;
  const done = m != null && m >= goal;
  return `<button type="button" class="spark-week${done ? " done" : ""}" id="spark-week" data-act="home-cardio">
    <img src="${SQUAD_FACE.spark}" width="40" height="40" alt="">
    <span class="sw-main"><span class="sw-k">${done ? "Cardio goal hit this week!" : "Cardio this week"}</span>
      <span class="sw-bar"><i style="width:${m == null ? 0 : Math.min(100, (m / goal) * 100)}%"></i></span></span>
    <span class="sw-v">${m == null ? "" : `<b>${m}</b> / ${goal} min`}</span>
  </button>`;
}


/* ---------- rate my routine ---------- */

async function coachReview() {
  const c = coachChat.answers;
  coachChat.reviewing = true;
  coachChat.error = "";
  drawCoach();
  try {
    const { review } = await api("coach/review", {
      body: { goal: c.goal, experience: c.experience, cardioGoalMin: coachProfile?.cardioGoalMin || 0 },
    });
    coachChat.review = review;
    // Keep the goal and experience for next time, without touching the rest of the profile.
    api("coach/profile", { method: "PUT", body: { ...coachProfile, goal: c.goal, experience: c.experience } })
      .then((r) => (coachProfile = r.profile)).catch(() => {});
  } catch (e) {
    coachChat.error = e.message || "Blaze couldn't look at your routine just now.";
  }
  coachChat.reviewing = false;
  if (current?.view === "coach") drawCoach();
}

function coachReviewHtml(r, fresh) {
  return `<section class="coach-review${fresh ? " fresh" : ""}">
    <header>
      <span class="rv-score" style="--p:${r.score / 10}"><b>${r.score}</b><small>/10</small></span>
      <div><span class="duo-kicker">Blaze's rating</span><h3>${esc(r.headline)}</h3></div>
    </header>
    <h4>What's working</h4>
    <ul class="rv-good">${r.strengths.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
    <h4>Blaze's recommendations</h4>
    <ol class="rv-fix">${r.fixes.map((f) => `<li><b>${esc(f.title)}</b><span>${esc(f.detail)}</span></li>`).join("")}</ol>
    <div class="rv-cardio"><img src="${SQUAD_FACE.spark}" width="36" height="36" alt=""><p><b>Spark on cardio</b>${esc(r.cardio)}</p></div>
    ${r.source === "rules" ? `<p class="muted coach-note">From Blaze's checklist. The AI coach wasn't available just now.</p>` : ""}
  </section>`;
}

// "Turn my routine into a plan": the builder, filled in from their folders on the days they
// usually train them (or Blaze's suggested days when there's no pattern yet).
function routineToPlan() {
  const c = coachChat.answers;
  diy = { edit: false, goal: c.goal || "maintain", days: {}, error: "" };
  const filled = folders.map((f) => ({ f, list: exercises.filter((x) => x.folderId === f.id) })).filter((o) => o.list.length);
  const tally = {}; // weekday -> folder id -> times trained
  for (const { f, list } of filled) {
    const days = new Set(list.flatMap((x) => (x.recentDays || "").split(",").filter(Boolean)));
    for (const d of days) {
      const wd = keyToDate(d).getDay();
      tally[wd] = tally[wd] || {};
      tally[wd][f.id] = (tally[wd][f.id] || 0) + 1;
    }
  }
  const usual = Object.entries(tally).map(([wd, byF]) => [Number(wd), Number(Object.entries(byF).sort((a, b) => b[1] - a[1])[0][0])]);
  const plan = usual.length >= 2 ? usual
    : coachSuggest({ goal: diy.goal, experience: c.experience || "some" }).weekdays.map((wd, i) => [wd, filled[i % Math.max(1, filled.length)]?.f.id]);
  for (const [wd, fid] of plan) {
    const f = folders.find((y) => y.id === fid);
    if (!f) continue;
    diy.days[wd] = { name: f.name, exercises: exercises.filter((x) => x.folderId === fid).map((x) => diyItem(x.id)) };
  }
  coachChat = null;
  location.hash = "#/coach/diy";
}
