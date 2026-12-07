// The beta testers' feedback button and its dialog. app.js shows the button on sign-in. It's a whole
// button on Home and half of one everywhere else (style.css).

// A picture of the screen goes with each message. Browsers won't take a real screenshot without
// asking, so this draws one from a copy of the page. The copy is made at once (what they tapped on);
// the drawing happens after. Resolves to a JPEG data: URL.
function snapshotScreen() {
  const width = innerWidth;
  const height = innerHeight;
  const body = document.body.cloneNode(true);
  const live = [document.body, ...document.body.querySelectorAll("*")];
  const copies = [body, ...body.querySelectorAll("*")];
  const images = [];
  let layer = 1000; // for modal pop-ups and popovers, which sit above everything

  live.forEach((el, i) => {
    const copy = copies[i];
    const tag = el.tagName;
    if (el === feedbackButton || tag === "SCRIPT" || tag === "VIDEO") return copy.remove();
    // What's typed, picked and drawn doesn't come along with a copy.
    if (tag === "INPUT") {
      if (el.type === "password" || el.type === "file") copy.removeAttribute("value");
      else copy.setAttribute("value", el.value);
      copy.toggleAttribute("checked", el.checked);
    } else if (tag === "TEXTAREA") copy.textContent = el.value;
    else if (tag === "OPTION") copy.toggleAttribute("selected", el.selected);
    else if (tag === "CANVAS") {
      const img = document.createElement("img");
      for (const a of copy.attributes) img.setAttribute(a.name, a.value);
      try { img.src = el.toDataURL(); } catch { /* drawn from another site's picture */ }
      copy.replaceWith(img);
    } else if (tag === "IMG") images.push([el, copy]);

    // Scrolled lists show the part that was in view. (The page itself is handled below.)
    if (el !== document.body && (el.scrollTop || el.scrollLeft)) shiftChildren(el, copy, el.scrollLeft, el.scrollTop);

    // A copy isn't "open" the way the real one is, so pop-ups are pinned where they were.
    const popover = el.hasAttribute("popover");
    if (popover && !el.matches(":popover-open")) return copy.remove();
    const modal = tag === "DIALOG" && el.matches(":modal");
    if (!popover && !modal) return;
    const r = el.getBoundingClientRect();
    const display = getComputedStyle(el).display;
    copy.removeAttribute("popover");
    copy.style.cssText += `;display:${display};position:fixed;inset:auto;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;`
      + `max-width:none;max-height:none;margin:0;box-sizing:border-box;opacity:1;transform:none;translate:none;z-index:${++layer}`;
    if (modal) {
      const shade = document.createElement("div");
      shade.style.cssText = `position:fixed;inset:0;z-index:${layer - 1};background:${getComputedStyle(el, "::backdrop").backgroundColor}`;
      copy.before(shade);
    }
  });
  shiftChildren(document.body, body, scrollX, scrollY);

  const root = document.createElement("html");
  for (const a of document.documentElement.attributes) root.setAttribute(a.name, a.value);
  return drawSnapshot(root, body, images, width, height);
}

// Moves a box's contents as scrolling had. Fixed things don't scroll, so they stay.
function shiftChildren(el, copy, x, y) {
  if (!x && !y) return;
  [...el.children].forEach((child, i) => {
    const c = copy.children[i];
    const { position } = getComputedStyle(child);
    if (!c || (position !== "static" && position !== "relative")) return;
    c.style.position = "relative";
    c.style.left = `${-x}px`;
    c.style.top = `${-y}px`;
  });
}

const asDataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(blob);
});

async function drawSnapshot(root, body, images, width, height) {
  // The drawing can't load files, so pictures on screen are written into it. Other sites' pictures
  // (the exercise photos) are left blank.
  await Promise.all(images.map(async ([el, copy]) => {
    const src = el.currentSrc || el.src;
    if (src.startsWith("data:")) return;
    copy.removeAttribute("srcset");
    copy.removeAttribute("loading");
    copy.removeAttribute("src");
    const r = el.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > height || r.right < 0 || r.left > width) return;
    copy.style.width ||= `${el.offsetWidth}px`;
    copy.style.height ||= `${el.offsetHeight}px`;
    if (!src.startsWith(location.origin) && !src.startsWith("blob:")) return;
    try { copy.setAttribute("src", await asDataUrl(await (await fetch(src)).blob())); } catch { /* left blank */ }
  }));

  // Inside the drawing, :root is the picture itself, not the page.
  const css = (await (await fetch("/style.css")).text()).replaceAll(":root", "html");
  const style = document.createElement("style");
  style.textContent = `${css}\n*,*::before,*::after{animation:none!important;transition:none!important}`;
  const head = document.createElement("head");
  head.append(style);
  root.append(head, body);

  const page = new XMLSerializer().serializeToString(root).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${page}</foreignObject></svg>`;
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error("snapshot didn't draw"));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  const canvas = document.createElement("canvas");
  const scale = Math.min(1.5, devicePixelRatio || 1);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  const paint = () => ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  paint();
  await new Promise((resolve) => setTimeout(resolve, 150)); // Safari can miss pictures the first time
  paint();
  return canvas.toDataURL("image/jpeg", 0.7);
}

const feedbackButton = $("#fb-open"); // held here: a pop-up that redraws itself would drop it from the page

function showFeedbackButton(u) {
  feedbackButton.hidden = !u?.beta || !!u.viewAs; // an admin viewing as them can't send anything
}

// A modal pop-up (food, a brain game, stickers) blocks everything outside it, so the button moves
// into the newest one while it's open and back out afterwards.
{
  let stack = []; // open modal pop-ups, oldest first
  const place = () => {
    const open = [...document.querySelectorAll("dialog:modal:not(#feedback)")];
    stack = [...stack.filter((d) => open.includes(d)), ...open.filter((d) => !stack.includes(d))];
    const host = stack.at(-1) || document.body;
    if (feedbackButton.parentElement !== host) host.append(feedbackButton);
  };
  new MutationObserver(place).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
}

{
  const dlg = $("#feedback");
  const form = $("#fb-form");
  const error = form.querySelector(".error");
  const send = form.querySelector("button.primary");

  // A half-written message stays put if they close the dialog to look at the screen again.
  let page = ""; // the screen, and any pop-up on it, when they tapped the button
  let shot = null; // and a picture of it
  feedbackButton.onclick = (e) => {
    e.stopPropagation(); // the pop-up it's sitting in mustn't treat this as a tap of its own
    const popup = [...document.querySelectorAll("dialog[open]:not(#feedback)")].at(-1);
    page = (location.hash || "#/") + (popup?.id ? ` (${popup.id})` : "");
    error.textContent = "";
    try {
      shot = snapshotScreen().catch(() => null); // before the feedback box covers it
    } catch {
      shot = null; // the message matters more than the picture
    }
    dlg.showModal();
    form.elements.message.focus();
  };
  $("#fb-cancel").onclick = () => dlg.close();

  form.onsubmit = async (e) => {
    e.preventDefault();
    const message = form.elements.message.value.trim();
    if (!message) return (error.textContent = "Write a few words first.");
    error.textContent = "";
    send.disabled = true;
    try {
      const screenshot = await Promise.race([shot, new Promise((resolve) => setTimeout(resolve, 4000, null))]);
      await api("feedback", { body: { kind: form.elements.kind.value, message, page, screenshot } });
      form.reset();
      dlg.close();
      toast("Thanks! Your feedback was sent.");
    } catch (ex) {
      error.textContent = ex.message;
    } finally {
      send.disabled = false;
    }
  };
}

// app.js may have signed them in before this file ran.
showFeedbackButton(user);
