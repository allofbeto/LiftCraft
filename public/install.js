// Putting TorchRep on the phone's home screen, from the browser. Android's Chrome (and Edge,
// Samsung Internet) can install it in one tap once it offers to (beforeinstallprompt). iPhones
// can't be asked from a page, so there it's Torch walking them through Share, then Add to Home
// Screen. Home shows a card on phones until it's saved there (or waved off), and then never again;
// Profile's settings always have it.

const INSTALL_DISMISS = "torchrep-install-dismissed";
const INSTALL_DONE = "torchrep-install-done"; // saved to the home screen: Home's card never comes back
let installPrompt = null; // the browser's install offer, kept until they tap

const installUA = navigator.userAgent;
const installIOS = /iPhone|iPad|iPod/.test(installUA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const installPhone = installIOS || /Android/i.test(installUA);
const appInstalled = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const installFlag = (key) => {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
};
function markInstalled() {
  try { localStorage.setItem(INSTALL_DONE, "1"); } catch { /* storage blocked */ }
  $(".install-card")?.remove();
}
if (appInstalled()) markInstalled(); // opened from the home screen

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault(); // shown from our own button instead of the browser's mini bar
  installPrompt = e;
  if (user && !current?.view && !$(".install-card") && installHomeHtml()) renderHome(); // on Home: the card can now install
});

window.addEventListener("appinstalled", () => {
  installPrompt = null;
  markInstalled();
  $("#install-dlg")?.close();
  toast("TorchRep is on your home screen!");
});

function installHomeHtml() {
  if (appInstalled() || !installPhone || installFlag(INSTALL_DONE) || installFlag(INSTALL_DISMISS)) return "";
  return `<section class="coach-promo install-card">
    <button type="button" class="coach-promo-x" data-install="dismiss" aria-label="Hide this">✕</button>
    <div class="coach-promo-art">${idleSprite("torch", { small: true })}</div>
    <div class="coach-promo-text">
      <h2>Put TorchRep on your phone</h2>
      <p>Open it from your home screen like any app, full screen and one tap away.</p>
      <div class="coach-promo-actions"><button type="button" class="primary" data-install="open">Add to home screen</button></div>
    </div>
  </section>`;
}

// The steps for this phone and browser, when it can't be done in one tap.
function installSteps() {
  if (installIOS) {
    const chrome = /CriOS/.test(installUA);
    const other = /FxiOS|EdgiOS|OPiOS/.test(installUA);
    return {
      lead: other ? "Open torchrep.com in Safari first, then:" : "Three taps and it's there:",
      steps: [
        `Tap the <b>Share</b> button ${SHARE_GLYPH_IOS} ${chrome ? "at the top right, next to the address" : "at the bottom of the screen"}.`,
        `Scroll down and tap <b>Add to Home Screen</b>.`,
        `Tap <b>Add</b>. TorchRep is on your home screen.`,
      ],
    };
  }
  return {
    lead: "From your browser:",
    steps: [
      `Tap the menu <b>⋮</b> at the top right.`,
      `Tap <b>Add to Home screen</b> or <b>Install app</b>.`,
      `Tap <b>Install</b> (or <b>Add</b>). TorchRep is on your home screen.`,
    ],
  };
}
const SHARE_GLYPH_IOS = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-label="Share icon" style="vertical-align:-3px"><path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>`;

async function openInstall() {
  if (appInstalled()) return toast("You're already using the home screen app.");
  if (installPrompt) {
    const p = installPrompt;
    installPrompt = null; // the browser offers it once
    p.prompt();
    try {
      const { outcome } = await p.userChoice;
      if (outcome === "accepted") markInstalled();
      else toast("No problem. It's in Profile whenever you want it.");
    } catch {
      /* the browser closed it */
    }
    return;
  }
  let dlg = $("#install-dlg");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "install-dlg";
    dlg.className = "rest-dlg";
    dlg.setAttribute("aria-label", "Add TorchRep to your home screen");
    document.body.append(dlg);
  }
  const { lead, steps } = installSteps();
  dlg.innerHTML = `
    <div class="rest-card install-how">
      <button type="button" class="rest-hide" data-install="close">Close</button>
      <div class="rest-head">${idleSprite("torch", { small: true, cls: "rest-art" })}</div>
      <p class="rest-k">Add to home screen</p>
      <h2>TorchRep on your phone</h2>
      <p class="rest-sub">${lead}</p>
      <ol class="install-steps">${steps.map((t) => `<li>${t}</li>`).join("")}</ol>
      <button type="button" class="primary" data-install="added">I've added it</button>
      <button type="button" class="ghost" data-install="close">Not yet</button>
    </div>`;
  dlg.showModal();
}

document.addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-install]");
  if (!btn) return;
  const act = btn.dataset.install;
  if (act === "open") openInstall();
  else if (act === "close") $("#install-dlg")?.close();
  else if (act === "added") {
    markInstalled();
    $("#install-dlg")?.close();
    toast("Nice! Open TorchRep from your home screen from now on.");
  }
  else if (act === "dismiss") {
    try {
      localStorage.setItem(INSTALL_DISMISS, "1");
    } catch {
      /* storage blocked: it goes for now */
    }
    btn.closest(".install-card")?.remove();
    toast("It's in Profile whenever you want it.");
  }
});
