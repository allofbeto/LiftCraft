// The second sign-in step for admin accounts, shared by the app and the admin site.
//   mountMfa(el, { mfa, post, onDone, onBack })
//     el      an empty element to draw into
//     mfa     what /api/login returned: { challenge, mode: "verify" | "setup", secret?, uri? }
//     post    (body) => Promise of the /api/login/mfa response; rejects with an Error whose message is shown
//     onDone  (user) once signed in (after recovery codes are saved, when enrolling)
//     onBack  back to the password form
function mountMfa(el, { mfa, post, onDone, onBack }) {
  const setup = mfa.mode === "setup";
  el.innerHTML = `
    <form class="mfa-form" novalidate>
      <h2 class="auth-title">${setup ? "Set up two-step verification" : "Two-step verification"}</h2>
      <p class="auth-intro mfa-intro"></p>
      ${setup ? `<div class="mfa-setup">
        <p class="mfa-key-label">Your key</p>
        <code class="mfa-key" aria-label="Setup key"></code>
        <a class="mfa-open" href="#">Open in my authenticator app</a>
      </div>` : ""}
      <label><span class="mfa-label">6-digit code</span>
        <input name="code" inputmode="numeric" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="14" required></label>
      <p class="error" role="alert"></p>
      <button class="primary" type="submit">${setup ? "Turn on and sign in" : "Verify"}</button>
      ${setup ? "" : '<button class="link center mfa-toggle" type="button">Use a recovery code instead</button>'}
      <button class="link center mfa-back" type="button">Back to sign in</button>
    </form>`;

  const form = el.querySelector("form");
  const input = form.elements.code;
  form.querySelector(".mfa-intro").textContent = setup
    ? "Admin accounts need an authenticator app (Google Authenticator, 1Password, Authy or similar). Add this key to it, then enter the 6-digit code it shows."
    : "Enter the 6-digit code from your authenticator app.";
  if (setup) {
    form.querySelector(".mfa-key").textContent = mfa.secret.match(/.{1,4}/g).join(" ");
    form.querySelector(".mfa-open").href = mfa.uri;
  }
  input.focus();

  let recovery = false;
  form.querySelector(".mfa-toggle")?.addEventListener("click", (e) => {
    recovery = !recovery;
    form.querySelector(".mfa-label").textContent = recovery ? "Recovery code" : "6-digit code";
    form.querySelector(".mfa-intro").textContent = recovery
      ? "Enter one of the recovery codes you saved. Each one works once."
      : "Enter the 6-digit code from your authenticator app.";
    input.inputMode = recovery ? "text" : "numeric";
    input.value = "";
    e.target.textContent = recovery ? "Use my authenticator app instead" : "Use a recovery code instead";
    input.focus();
  });
  form.querySelector(".mfa-back").addEventListener("click", onBack);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = form.querySelector("button.primary");
    const err = form.querySelector(".error");
    err.textContent = "";
    btn.disabled = true;
    try {
      const data = await post({ challenge: mfa.challenge, code: input.value });
      if (data.recoveryCodes) showCodes(el, data.recoveryCodes, () => onDone(data.user));
      else onDone(data.user, data);
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
      if (/sign in again/i.test(ex.message)) {
        // The challenge is gone, so another code can't work: the button becomes the way back.
        btn.textContent = "Back to sign in";
        btn.type = "button";
        btn.onclick = onBack;
        return;
      }
      input.select();
    }
  });
}

// Shown once, right after enrolling. They can't be looked at again.
function showCodes(el, codes, next) {
  el.innerHTML = `
    <div class="mfa-form">
      <h2 class="auth-title">Save your recovery codes</h2>
      <p class="auth-intro">If you lose your phone, each of these signs you in once. They won't be shown again, so keep them somewhere safe (a password manager is ideal).</p>
      <ul class="mfa-codes"></ul>
      <button class="link center mfa-copy" type="button">Copy codes</button>
      <label class="terms-check"><input type="checkbox" class="mfa-saved"><span>I've saved these codes.</span></label>
      <button class="primary mfa-continue" type="button" disabled>Continue</button>
    </div>`;
  const list = el.querySelector(".mfa-codes");
  for (const c of codes) list.append(Object.assign(document.createElement("li"), { textContent: c }));
  const saved = el.querySelector(".mfa-saved");
  const go = el.querySelector(".mfa-continue");
  saved.onchange = () => (go.disabled = !saved.checked);
  go.onclick = next;
  el.querySelector(".mfa-copy").onclick = async (e) => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      e.target.textContent = "Copied";
    } catch {
      e.target.textContent = "Select the codes and copy them by hand";
    }
  };
}
