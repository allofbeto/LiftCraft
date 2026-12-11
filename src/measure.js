// How a strength exercise is logged: weight x reps, bodyweight reps, a timed hold, or assisted
// (the weight is help, so less is better). public/measure.js has the same guess.
export const MEASURES = ["weight", "reps", "hold", "assisted"];

// The likely type from a name, for exercises added without picking one.
export function guessMeasure(name) {
  const n = String(name || "").toLowerCase();
  const pullOrDip = /pull[- ]?ups?\b|pullups?|chin[- ]?ups?\b|\bdips?\b/.test(n);
  if (/assisted/.test(n) && !/band/.test(n) && pullOrDip) return "assisted";
  if (/cable|machine|barbell|dumbbell|kettlebell|weighted|smith|ez[- ]?bar/.test(n)) return "weight";
  if (/push[- ]?up.*plank|plank.*push[- ]?up/.test(n)) return "reps";
  if (/plank|side bridge|wall sit|dead hang|\bl[- ]sit\b|hollow (body )?hold|isometric hold/.test(n)) return "hold";
  if (pullOrDip || /sit[- ]?ups?\b|crunch|push[- ]?ups?\b|pushups?|burpee|leg raise|superman|mountain climber|jumping jack/.test(n)) return "reps";
  return "weight";
}
