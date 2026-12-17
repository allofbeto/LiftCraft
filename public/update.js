// Picks up a new deploy without anyone having to close the app: asks which version is live, and
// reloads at the next moment that wouldn't lose anything.
(() => {
  const EVERY = 15 * 60 * 1000;
  let mine = null; // the version this page came from
  let stale = false;
  let checkedAt = 0;
  let writes = 0; // saves still on their way to the server

  const send = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const method = (init?.method || input?.method || "GET").toUpperCase();
    if (method === "GET" || method === "HEAD") return send(input, init);
    writes++;
    return send(input, init).finally(() => writes--);
  };

  const liveVersion = () => send("/api/version", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => d?.version || null, () => null);

  async function check() {
    checkedAt = Date.now();
    const v = await liveVersion();
    if (!v) return;
    mine ||= v;
    stale = v !== mine;
  }

  const unsentText = () => [...document.querySelectorAll("input, textarea")].some((el) =>
    !["checkbox", "radio", "hidden", "file", "button", "submit"].includes(el.type) &&
    el.value !== el.defaultValue && el.checkVisibility?.() !== false);

  // Only signed in (a reload would lose the step of a sign-up or a code from an email), and not
  // during anything that lives in the page alone or is running on a clock.
  const busy = () =>
    !user || writes > 0 || !navigator.onLine || document.visibilityState !== "visible" ||
    session || cs || holdRun ||
    ["coach", "plan", "share", "profile"].includes(current?.view) ||
    !!document.querySelector("dialog[open], .cs, .cs-ask, .tc-modal, .tc-reveal, .am-intro, .ec-sheet, .trophy-room, #toast:popover-open button") ||
    typing() || unsentText();

  async function apply() {
    if (!stale || busy()) return;
    // Asked again just before reloading: it also shows the connection is really there.
    const v = await liveVersion();
    if (v && v !== mine && !busy()) location.reload();
  }

  // Coming back to the app.
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible") return;
    if (Date.now() - checkedAt > 60 * 1000) await check();
    apply();
  });
  // Moving to another screen. The wait lets the last screen's saves start and finish.
  window.addEventListener("hashchange", () => setTimeout(apply, 1500));
  setInterval(() => document.visibilityState === "visible" && check(), EVERY);
  check();
})();
