// The beta testers' feedback button and its dialog. app.js shows the button on sign-in. It's a whole
// button on Home and half of one everywhere else (style.css).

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
  feedbackButton.onclick = (e) => {
    e.stopPropagation(); // the pop-up it's sitting in mustn't treat this as a tap of its own
    const popup = [...document.querySelectorAll("dialog[open]:not(#feedback)")].at(-1);
    page = (location.hash || "#/") + (popup?.id ? ` (${popup.id})` : "");
    error.textContent = "";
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
      await api("feedback", { body: { kind: form.elements.kind.value, message, page } });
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
