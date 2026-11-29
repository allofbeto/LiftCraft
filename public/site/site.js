// TorchRep marketing site: floating nav, scroll spy, reveal-on-scroll and the waitlist form.
(() => {
  // Where the app lives. Locally (site.localhost:port) it's localhost:port.
  const local = /(^|\.)localhost$/.test(location.hostname) || location.hostname === "127.0.0.1";
  const APP = local ? `${location.protocol}//localhost${location.port ? `:${location.port}` : ""}` : "https://app.torchrep.com";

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
    for (const a of document.querySelectorAll(".app-link")) a.href = APP;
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

    const links = [...document.querySelectorAll(".nav-links a")];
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

    /* ---------- waitlist form ---------- */
    const form = document.getElementById("join-form");
    const msg = form.querySelector(".form-msg");
    const btn = form.querySelector('button[type="submit"]');
    const say = (text, kind) => { msg.textContent = text; msg.className = `form-msg ${kind || ""}`; };
    const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

    form.addEventListener("input", (e) => e.target.removeAttribute("aria-invalid"));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      const bad = [];
      if (!data.firstName.trim()) bad.push("firstName");
      if (!data.lastName.trim()) bad.push("lastName");
      if (!EMAIL.test(data.email.trim())) bad.push("email");
      for (const name of ["firstName", "lastName", "email"]) {
        if (bad.includes(name)) form.elements[name].setAttribute("aria-invalid", "true");
        else form.elements[name].removeAttribute("aria-invalid");
      }
      if (bad.length) {
        say(bad.includes("email") && bad.length === 1 ? "That email doesn't look right." : "Please add your first name, last name and email.", "err");
        form.elements[bad[0]].focus();
        return;
      }
      btn.disabled = true;
      const label = btn.textContent;
      btn.textContent = "Joining…";
      say("");
      try {
        const res = await fetch("/api/waitlist", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(data),
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(out.error || "Something went wrong. Please try again.");
        form.classList.add("sent");
        say(`You're on the list, ${data.firstName.trim()}! We'll be in touch with early access.`, "ok");
      } catch (err) {
        say(err.message === "Failed to fetch" ? "Couldn't reach TorchRep. Check your connection and try again." : err.message, "err");
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    });
  });
})();
