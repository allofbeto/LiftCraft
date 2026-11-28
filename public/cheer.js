// The weight-PR celebration: when a set is heavier than anything logged before on that
// exercise, the mascot jumps for joy on a card that rises from the bottom (Duolingo-style).
// The art is a 16-frame strip built by scripts/build-cheer-sprite.py.

const CHEER_SRC = "/brand/mascot-cheer.webp";
const CHEER_AUTO_CLOSE_MS = 5000;
let cheerImage = null;
let cheerTimer = null;

// Loads the strip ahead of time (once), so it's ready the moment a PR happens.
function preloadCheer() {
  if (cheerImage) return;
  cheerImage = new Image();
  cheerImage.decoding = "async";
  cheerImage.src = CHEER_SRC;
}

// The heaviest weighted set ever logged on an exercise, from its day notes and any older
// structured entries, as { weight, unit, lb }. Null when nothing weighted is logged yet.
function heaviestLogged(detail) {
  let best = null;
  const consider = (weight, unit) => {
    if (weight == null || !Number.isFinite(Number(weight)) || !unit) return;
    const lb = unit === "kg" ? Number(weight) * LB_PER_KG : Number(weight);
    if (!best || lb > best.lb) best = { weight: Number(weight), unit, lb };
  };
  for (const note of Object.values(detail.notes || {})) {
    for (const s of parseSets(note || "")) consider(s.weight, s.unit);
  }
  for (const e of detail.entries || []) consider(e.weight, e.unit);
  return best;
}

// True when `weight unit` beats the previous best. The first weighted set ever doesn't count:
// there's nothing to beat yet.
function isWeightPR(previous, weight, unit) {
  const w = Number(weight);
  if (!previous || !Number.isFinite(w) || w <= 0) return false;
  const lb = unit === "kg" ? w * LB_PER_KG : w;
  return lb > previous.lb + 0.01;
}

const fmtWeight = (w, u) => `${Number(w.toFixed(2))} ${u}`;

function celebrateWeightPR({ weight, unit, previous, exerciseName }) {
  const dlg = document.querySelector("#cheer");
  if (!dlg) return;
  preloadCheer();
  const sprite = dlg.querySelector(".cheer-sprite");
  dlg.querySelector(".cheer-weight").textContent = `${fmtWeight(Number(weight), unit)}`;
  const gain = previous.unit === unit ? Number(weight) - previous.weight : null;
  dlg.querySelector(".cheer-sub").textContent =
    `${exerciseName} · ` +
    (gain !== null
      ? `up ${fmtWeight(gain, unit)} from ${fmtWeight(previous.weight, previous.unit)}`
      : `up from ${fmtWeight(previous.weight, previous.unit)}`);

  const show = () => {
    sprite.classList.remove("play");
    void sprite.offsetWidth; // restart the animation if it's already played before
    sprite.classList.add("play");
    if (!dlg.open) dlg.showModal();
    dlg.querySelector(".cheer-btn").focus();
    navigator.vibrate?.([30, 50, 30]);
    if (motionOK()) {
      requestAnimationFrame(() => {
        const r = sprite.getBoundingClientRect();
        flameBurst(r.left + r.width / 2, r.top + r.height * 0.55);
      });
    }
    clearTimeout(cheerTimer);
    cheerTimer = setTimeout(closeCheer, CHEER_AUTO_CLOSE_MS);
  };
  // Wait for the art so the card never shows an empty space, but don't wait forever.
  const ready = cheerImage.complete ? Promise.resolve() : cheerImage.decode().catch(() => {});
  Promise.race([ready, new Promise((r) => setTimeout(r, 600))]).then(show);
}

function closeCheer() {
  clearTimeout(cheerTimer);
  const dlg = document.querySelector("#cheer");
  if (dlg?.open) dlg.close();
}

(function wireCheer() {
  const dlg = document.querySelector("#cheer");
  if (!dlg) return;
  dlg.querySelector(".cheer-btn").onclick = closeCheer;
  // A tap anywhere, including the dimmed backdrop, closes it.
  dlg.addEventListener("click", closeCheer);
  dlg.addEventListener("close", () => clearTimeout(cheerTimer));
})();
