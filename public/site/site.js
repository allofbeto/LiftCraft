// TorchRep marketing site: floating nav, scroll spy, reveal-on-scroll and the waitlist form (with its beta tester option).
(() => {
  // Where the app lives. Locally (localhost:port) it's app.localhost:port.
  const local = /(^|\.)localhost$/.test(location.hostname) || location.hostname === "127.0.0.1";
  const APP = local ? `${location.protocol}//app.localhost${location.port ? `:${location.port}` : ""}` : "https://app.torchrep.com";

  // Old app links (torchrep.com/#/coach, password-reset links, admin view-as links) belong to the app now.
  const toApp = () => {
    const h = location.hash;
    if (h.startsWith("#/") || h.includes("=")) { location.replace(APP + "/" + h); return true; }
    return false;
  };
  if (toApp()) return;
  addEventListener("hashchange", toApp);

  document.documentElement.classList.add("js");

  document.addEventListener("DOMContentLoaded", () => {
    const year = document.getElementById("year");
    if (year) year.textContent = new Date().getFullYear();

    /* ---------- nav ---------- */
    const wrap = document.querySelector(".nav-wrap");
    const nav = document.querySelector(".nav");
    const toggle = document.querySelector(".nav-toggle");
    const setOpen = (open) => { nav.classList.toggle("open", open); toggle.setAttribute("aria-expanded", String(open)); };
    toggle.addEventListener("click", () => setOpen(!nav.classList.contains("open")));
    document.addEventListener("click", (e) => { if (!nav.contains(e.target)) setOpen(false); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") setOpen(false); });

    document.querySelectorAll("a[data-app]").forEach((a) => { a.href = APP; });
    const links = [...document.querySelectorAll('.nav-links a[href^="#"]')];
    for (const a of links) a.addEventListener("click", () => setOpen(false));
    const onScroll = () => wrap.classList.toggle("scrolled", scrollY > 10);
    addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    // Highlight the section under the middle of the screen. #join counts as the last nav section.
    const sections = links.map((a) => document.querySelector(a.getAttribute("href")));
    const spy = () => {
      const mid = innerHeight * 0.4;
      let current = 0;
      sections.forEach((s, i) => { if (s && s.getBoundingClientRect().top <= mid) current = i; });
      links.forEach((a, i) => a.classList.toggle("active", i === current));
    };
    addEventListener("scroll", spy, { passive: true });
    spy();

    /* ---------- reveal ---------- */
    const io = "IntersectionObserver" in window && new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    }, { rootMargin: "0px 0px -8% 0px" });
    document.querySelectorAll(".reveal").forEach((el, i) => {
      el.style.transitionDelay = `${(i % 5) * 70}ms`;
      io ? io.observe(el) : el.classList.add("in");
    });

    /* ---------- the hero form: join the waitlist, and optionally apply to test ---------- */
    // One form. With the beta switch off it joins the waitlist; on, it applies to be a beta tester
    // (which also puts them on the waitlist, server side).
    const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    const form = document.getElementById("join-form");
    const msg = form.querySelector(".form-msg");
    const btn = form.querySelector('button[type="submit"]');
    const betaSwitch = document.getElementById("beta-toggle");
    const extra = document.getElementById("beta-extra");
    const deviceSet = document.getElementById("beta-device");
    const emailRow = form.querySelector(".join-email");
    const submitSlot = form.querySelector(".join-submit");
    const say = (text, kind) => { msg.textContent = text; msg.className = `form-msg ${kind || ""}`; };
    const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

    const setBeta = (on) => {
      betaSwitch.checked = on;
      extra.hidden = !on;
      // Applying: the button drops below the fields and the switch, so the form reads top to bottom.
      submitSlot.hidden = !on;
      (on ? submitSlot : emailRow).append(btn);
      btn.textContent = on ? "Join & Apply" : "Join the squad";
      if (!on) deviceSet.removeAttribute("aria-invalid");
      if (msg.classList.contains("err")) say("");
    };
    betaSwitch.addEventListener("change", () => setBeta(betaSwitch.checked));

    form.addEventListener("input", (e) => e.target.removeAttribute("aria-invalid"));
    form.addEventListener("change", (e) => { if (e.target.name === "device") deviceSet.removeAttribute("aria-invalid"); });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const beta = betaSwitch.checked;
      const data = Object.fromEntries(new FormData(form));
      const bad = [];
      if (!data.firstName.trim()) bad.push("firstName");
      if (!data.lastName.trim()) bad.push("lastName");
      if (!EMAIL.test(data.email.trim())) bad.push("email");
      for (const name of ["firstName", "lastName", "email"]) {
        if (bad.includes(name)) form.elements[name].setAttribute("aria-invalid", "true");
        else form.elements[name].removeAttribute("aria-invalid");
      }
      const noDevice = beta && !data.device;
      if (noDevice) deviceSet.setAttribute("aria-invalid", "true");
      if (bad.length || noDevice) {
        say(bad.length === 0 ? "Pick iPhone or Android so we know which beta to send you."
          : bad.includes("email") && bad.length === 1 ? "That email doesn't look right."
          : "Please add your first name, last name and email.", "err");
        (bad.length ? form.elements[bad[0]] : deviceSet.querySelector("input")).focus();
        return;
      }
      if (!beta) { delete data.device; delete data.training; }

      btn.disabled = true;
      const label = btn.textContent;
      btn.textContent = beta ? "Sending…" : "Joining…";
      say("");
      try {
        const res = await fetch(beta ? "/api/beta" : "/api/waitlist", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(data),
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(out.error || "Something went wrong. Please try again.");
        form.classList.add("sent");
        const name = data.firstName.trim();
        say(beta
          ? `You're on the list, ${name}, and your beta application is in! We'll get back to you within 24 hours.`
          : `You're on the list, ${name}! Check your inbox for a welcome from the Squad.`, "ok");
      } catch (err) {
        say(err.message === "Failed to fetch" ? "Couldn't reach TorchRep. Check your connection and try again." : err.message, "err");
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    });

    // Every "Join the Waitlist" and "Become a beta tester" link leads to this form.
    const goToForm = (beta) => {
      setOpen(false);
      if (beta && !form.classList.contains("sent")) setBeta(true);
      document.getElementById("home").scrollIntoView({ behavior: reduced() ? "auto" : "smooth" });
      if (!form.classList.contains("sent")) {
        const first = [...form.querySelectorAll("input[name=firstName], input[name=lastName], input[name=email]")].find((el) => !el.value.trim());
        setTimeout(() => (first || (beta ? deviceSet.querySelector("input") : form.elements.firstName)).focus({ preventScroll: true }), 400);
      }
    };
    for (const a of document.querySelectorAll(".waitlist-link")) a.addEventListener("click", (e) => { e.preventDefault(); goToForm(false); });
    for (const a of document.querySelectorAll(".beta-link")) a.addEventListener("click", (e) => { e.preventDefault(); goToForm(true); });
    // Shareable link: torchrep.com/#beta (the waitlist email uses it) opens the form with the switch on.
    const fromHash = () => {
      if (location.hash !== "#beta") return;
      history.replaceState(null, "", location.pathname + location.search);
      goToForm(true);
    };
    addEventListener("hashchange", fromHash);
    fromHash();
  });
})();
