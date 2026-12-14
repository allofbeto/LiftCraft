// Email templates. Each mailer takes plain data and returns { subject, html, text }.
// Data is stored in the jobs table and rendered when the job runs.

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const greet = (firstName) => (firstName ? `Hi ${firstName},` : "Hi,");

// "jordan@example.com" -> "jo****@example.com", so a notice to an old address doesn't reveal the new one in full.
const maskEmail = (email) => {
  const [name, domain] = String(email).split("@");
  return `${name.slice(0, 2)}${"*".repeat(Math.max(name.length - 2, 2))}@${domain}`;
};


// ---------- the TorchRep email layout ----------
// Table-based and inline-styled (what email clients render reliably), in the site's look: cream
// page, flame header with the white logo, the Torch Squad, rounded italic headings. Images are
// PNGs in public/email/ (many email clients can't show WebP) and load from the live site.
const CREAM = "#fff8f1";
const CREAM_2 = "#fff1e4";
const INK = "#17111d";
const INK_2 = "#4a4152";
const MUTED = "#6f6677";
const FIRE = "#ff6a13";
const FIRE_2 = "#ff9a1f";
const FONT = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const DISPLAY = "ui-rounded,'SF Pro Rounded','Nunito','Varela Round',-apple-system,'Segoe UI',sans-serif";
const SQUAD = ["spark-excited", "sizzle-delighted", "torch-excited", "ember-triumphant", "blaze-impressed"];

function brandLayout({ siteUrl = "https://torchrep.com", preheader, heading, body, footer }) {
  const site = esc(siteUrl);
  const squad = SQUAD.map(
    (name) =>
      `<td align="center" width="20%" style="padding:0 2px;"><img src="${site}/email/${name}.png" width="${name === "torch-excited" ? 96 : 72}" alt="" style="display:block;width:${name === "torch-excited" ? 96 : 72}px;max-width:100%;height:auto;border:0;"></td>`,
  ).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>TorchRep</title></head>
<body style="margin:0;padding:0;background:${CREAM};">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${CREAM}" style="background:${CREAM};padding:28px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:24px;overflow:hidden;border:1px solid #f0e2d4;font-family:${FONT};color:${INK};font-size:16px;line-height:1.6;">
<tr><td align="center" bgcolor="${FIRE}" style="background:${FIRE};background-image:linear-gradient(120deg,${FIRE_2},${FIRE} 55%,#e8590c);padding:30px 24px 26px;">
<a href="${site}" style="text-decoration:none;"><img src="${site}/email/logo-white.png" width="200" alt="TorchRep" style="display:block;width:200px;height:auto;border:0;color:#ffffff;font:900 italic 30px ${DISPLAY};"></a>
<p style="margin:12px 0 0;font-size:14px;font-weight:600;color:#fff4ea;letter-spacing:.3px;">Train your body. Sharpen your mind. Fuel your fire.</p>
</td></tr>
<tr><td bgcolor="${CREAM_2}" style="background:${CREAM_2};padding:18px 20px 6px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr valign="bottom">${squad}</tr></table>
</td></tr>
<tr><td style="padding:34px 34px 30px;">
<h1 style="margin:0 0 18px;font-family:${DISPLAY};font-weight:900;font-style:italic;font-size:30px;line-height:1.1;letter-spacing:-.5px;color:${INK};">${heading}</h1>
${body}
</td></tr>
</table>
<p style="margin:18px auto 0;max-width:480px;font-family:${FONT};font-size:12px;line-height:1.5;color:${MUTED};">${footer}<br>
<a href="${site}" style="color:${MUTED};">torchrep.com</a> · © ${new Date().getFullYear()} TorchRep</p>
</td></tr>
</table>
</body></html>`;
}

const bp = (html) => `<p style="margin:0 0 16px;color:${INK_2};">${html}</p>`;
const bbutton = (href, label) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0;"><tr><td bgcolor="${FIRE}" style="border-radius:999px;background:${FIRE};background-image:linear-gradient(180deg,${FIRE_2},${FIRE});">
<a href="${esc(href)}" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">${esc(label)}</a></td></tr></table>`;
const bsmall = (html) => `<p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:${MUTED};">${html}</p>`;
const ACCOUNT_FOOTER = "You're getting this because of your TorchRep account.";
// A checklist on a cream card: [ [title, detail], ... ]
const checklist = (title, items) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${CREAM}" style="background:${CREAM};border-radius:18px;margin:8px 0 4px;"><tr><td style="padding:20px 22px 8px;">
<p style="margin:0 0 12px;font-family:${DISPLAY};font-weight:900;font-style:italic;font-size:18px;color:${INK};">${esc(title)}</p>
${items
  .map(
    ([t, d]) =>
      `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 12px;"><tr valign="top">
<td width="30" style="padding-top:1px;"><span style="display:inline-block;width:20px;height:20px;line-height:20px;border-radius:50%;background:${FIRE};color:#ffffff;font-size:12px;font-weight:800;text-align:center;">&#10003;</span></td>
<td style="font-size:15px;line-height:1.45;color:${INK_2};"><strong style="color:${INK};">${esc(t)}</strong><br>${esc(d)}</td></tr></table>`,
  )
  .join("")}
</td></tr></table>`;
const signoff = () =>
  `<p style="margin:26px 0 0;color:${INK_2};">See you soon,<br><strong style="color:${INK};">Torch &amp; the Squad</strong></p>`;
// Owner notices: label/value rows.
const details = (rows) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${CREAM}" style="background:${CREAM};border-radius:18px;margin:0 0 16px;"><tr><td style="padding:16px 22px;">
${rows
  .filter(([, v]) => v)
  .map(([k, v]) => `<p style="margin:6px 0;font-size:15px;color:${INK_2};"><strong style="color:${INK};">${esc(k)}:</strong> ${v}</p>`)
  .join("")}
</td></tr></table>`;

const DEVICE_LABEL = { iphone: "iPhone", android: "Android" };
const TRAINING_LABEL = { new: "Just getting started", some: "1–2 times a week", regular: "3–4 times a week", daily: "5+ times a week" };
const WHATS_COMING = [
  ["Personalized training", "Plans built around your goal, with rest timers and guided sets."],
  ["Nutrition & hydration", "Meals, macros and water, tracked without the guesswork."],
  ["Mental fitness", "Daily puzzles and brain breaks between sets."],
  ["Streaks & trophies", "Quests, XP, streaks and friends to keep you coming back."],
];

const MAILERS = {
  password_reset({ firstName, link, minutes }) {
    return {
      subject: "Reset your TorchRep password",
      html: brandLayout({
        preheader: `This link works for ${minutes} minutes.`,
        heading: "Reset your password",
        body:
          bp(`Hi ${esc(firstName || "there")}, someone asked to reset the password for your TorchRep account. Tap the button to choose a new one.`) +
          bbutton(link, "Reset password") +
          bsmall(`This link works once and expires in ${esc(minutes)} minutes. If you didn't ask for this, you can ignore this email. Your password won't change.`) +
          bsmall(`If the button doesn't work, paste this link into your browser:<br><span style="word-break:break-all;">${esc(link)}</span>`),
        footer: ACCOUNT_FOOTER,
      }),
      text: `${greet(firstName)}

Someone asked to reset the password for your TorchRep account. Open this link to choose a new one:

${link}

This link works once and expires in ${minutes} minutes. If you didn't ask for this, you can ignore this email. Your password won't change.`,
    };
  },

  password_changed({ firstName, appUrl }) {
    return {
      subject: "Your TorchRep password was changed",
      html: brandLayout({
        preheader: "If this was you, there's nothing else to do.",
        heading: "Your password was changed",
        body:
          bp(`Hi ${esc(firstName || "there")}, the password for your TorchRep account was just changed, and every other device was signed out.`) +
          bp("If this was you, there's nothing else to do.") +
          bp(`<strong style="color:${INK};">If it wasn't you</strong>, reset your password right away from the log-in page.`) +
          bbutton(appUrl, "Open TorchRep"),
        footer: ACCOUNT_FOOTER,
      }),
      text: `${greet(firstName)}

The password for your TorchRep account was just changed, and every other device was signed out.

If this was you, there's nothing else to do.
If it wasn't you, reset your password right away from the log-in page: ${appUrl}`,
    };
  },

  account_locked({ firstName, duration, appUrl }) {
    return {
      subject: "Your TorchRep account was temporarily locked",
      html: brandLayout({
        preheader: `Too many wrong passwords. It unlocks on its own in about ${duration}.`,
        heading: "Your account is locked for now",
        body:
          bp(`Hi ${esc(firstName || "there")}, someone entered the wrong password for your TorchRep account several times in a row, so we locked it to keep your data safe.`) +
          bp(`It unlocks on its own in about ${esc(duration)}. Nothing in your account was changed.`) +
          bp(`<strong style="color:${INK};">If it was you</strong>, wait, or choose "Forgot password" on the log-in page to reset it and get back in right away.`) +
          bp(`<strong style="color:${INK};">If it wasn't you</strong>, reset your password now so whoever was guessing is shut out for good.`) +
          bbutton(appUrl, "Open TorchRep"),
        footer: ACCOUNT_FOOTER,
      }),
      text: `${greet(firstName)}

Someone entered the wrong password for your TorchRep account several times in a row, so we locked it to keep your data safe. It unlocks on its own in about ${duration}. Nothing in your account was changed.

If it was you, wait, or choose "Forgot password" on the log-in page to get back in right away.
If it wasn't you, reset your password now: ${appUrl}`,
    };
  },

  account_deleted({ firstName }) {
    return {
      subject: "Your TorchRep account was deleted",
      html: brandLayout({
        preheader: "Your account and all of its data are gone.",
        heading: "Your account was deleted",
        body:
          bp(`Hi ${esc(firstName || "there")}, your TorchRep account and everything in it (workouts, meals, recipes, body logs and goals) have been permanently deleted.`) +
          bp("Thanks for training with us. The Squad will miss you, and you're always welcome back with a new account.") +
          bsmall("If you didn't ask for this, reply to this email right away."),
        footer: "You're getting this because your TorchRep account was deleted.",
      }),
      text: `${greet(firstName)}

Your TorchRep account and everything in it (workouts, meals, recipes, body logs and goals) have been permanently deleted.

Thanks for training with us. The Squad will miss you, and you're always welcome back with a new account.

If you didn't ask for this, reply to this email right away.`,
    };
  },

  email_changed({ firstName, newEmail }) {
    const masked = maskEmail(newEmail);
    return {
      subject: "Your TorchRep email address was changed",
      html: brandLayout({
        preheader: `Your account now uses ${masked}.`,
        heading: "Your email was changed",
        body:
          bp(`Hi ${esc(firstName || "there")}, at your request, our support team changed the email on your TorchRep account to <strong style="color:${INK};">${esc(masked)}</strong>.`) +
          bp("This address won't get TorchRep emails anymore.") +
          bsmall("If you didn't ask for this, reply to this email right away."),
        footer: ACCOUNT_FOOTER,
      }),
      text: `${greet(firstName)}

At your request, our support team changed the email on your TorchRep account to ${masked}. This address won't get TorchRep emails anymore.

If you didn't ask for this, reply to this email right away.`,
    };
  },

  welcome({ firstName, appUrl }) {
    const steps = [
      ["Chat with the Squad", "Tell them your goal and your week, and they'll build your plan."],
      ["Log your first workout", "Rest timers and guided sets take it from there."],
      ["Track a meal and some water", "Sizzle keeps an eye on your protein."],
    ];
    return {
      subject: "Welcome to TorchRep",
      html: brandLayout({
        preheader: "Your account is ready. The Squad is waiting.",
        heading: `Welcome to TorchRep, ${esc(firstName || "friend")}!`,
        body:
          bp("Your account is ready, and the Torch Squad is fired up to train with you.") +
          checklist("Start here", steps) +
          bbutton(appUrl, "Open TorchRep") +
          signoff(),
        footer: ACCOUNT_FOOTER,
      }),
      text: `Welcome to TorchRep, ${firstName || "friend"}!

Your account is ready, and the Torch Squad is fired up to train with you.

Start here:
${steps.map(([t, d]) => `- ${t}: ${d}`).join("\n")}

${appUrl}

See you soon,
Torch & the Squad`,
    };
  },

  // To the person who joined the waitlist on torchrep.com.
  waitlist_welcome({ firstName, siteUrl }) {
    const site = siteUrl || "https://torchrep.com";
    return {
      subject: "Thanks for joining the TorchRep waitlist",
      html: brandLayout({
        siteUrl: site,
        preheader: "Stay tuned: you'll be among the first to know when TorchRep opens.",
        heading: `Thanks for joining, ${esc(firstName)}!`,
        body:
          bp("You're officially on the TorchRep waitlist. The Torch Squad is putting the finishing touches on the app, and you'll be among the first to hear when the doors open.") +
          bp(`<strong style="color:${INK};">Stay tuned.</strong> We'll send sneak peeks, launch news and early-access perks to this inbox, so keep an eye out for us.`) +
          checklist("What's coming", WHATS_COMING) +
          bp(`<strong style="color:${INK};">Can't wait?</strong> We're letting a small group in early to help test the app. Apply to be a beta tester and you could get in before everyone else.`) +
          bbutton(`${site}/#beta`, "Become a Beta Tester") +
          signoff(),
        footer: "You're getting this because you joined the TorchRep waitlist at torchrep.com. If that wasn't you, you can ignore this email.",
      }),
      text: `Thanks for joining, ${firstName}!

You're officially on the TorchRep waitlist. The Torch Squad is putting the finishing touches on the app, and you'll be among the first to hear when the doors open.

Stay tuned. We'll send sneak peeks, launch news and early-access perks to this inbox, so keep an eye out for us.

What's coming:
${WHATS_COMING.map(([t, d]) => `- ${t}: ${d}`).join("\n")}

Can't wait? We're letting a small group in early to help test the app. Apply to be a beta tester:
${site}/#beta

See you soon,
Torch & the Squad

You're getting this because you joined the TorchRep waitlist at torchrep.com. If that wasn't you, you can ignore this email.`,
    };
  },

  // To the person who applied to be a beta tester on torchrep.com. They're on the waitlist too.
  beta_welcome({ firstName, siteUrl }) {
    const site = siteUrl || "https://torchrep.com";
    const steps = [
      ["We review your application", "You'll hear back from us within 24 hours."],
      ["You get your invite", "If you're in, we'll email you a beta code and everything you need to get started."],
      ["You help shape TorchRep", "Try features first and tell us what works and what doesn't."],
    ];
    return {
      subject: "Thanks for applying to test TorchRep",
      html: brandLayout({
        siteUrl: site,
        preheader: "We got your beta tester application. You'll hear back within 24 hours.",
        heading: `Thanks for applying, ${esc(firstName)}!`,
        body:
          bp("We got your application to become a TorchRep beta tester. The Squad is fired up to have you.") +
          bp(`<strong style="color:${INK};">You'll hear back from us within 24 hours.</strong> Keep an eye on your inbox. Our reply will come from this address.`) +
          checklist("What happens next", steps) +
          bp("We've also added you to the TorchRep waitlist, so you'll get launch news either way.") +
          bbutton(site, "Visit torchrep.com") +
          signoff(),
        footer: "You're getting this because you applied to be a TorchRep beta tester at torchrep.com. If that wasn't you, you can ignore this email.",
      }),
      text: `Thanks for applying, ${firstName}!

We got your application to become a TorchRep beta tester. The Squad is fired up to have you.

You'll hear back from us within 24 hours. Keep an eye on your inbox. Our reply will come from this address.

What happens next:
${steps.map(([t, d]) => `- ${t}: ${d}`).join("\n")}

We've also added you to the TorchRep waitlist, so you'll get launch news either way.

See you soon,
Torch & the Squad

You're getting this because you applied to be a TorchRep beta tester at torchrep.com. If that wasn't you, you can ignore this email.`,
    };
  },

  // To an approved beta tester who doesn't have an account yet: their one-time sign-up code.
  beta_invite({ firstName, code, link, appUrl }) {
    const steps = [
      ["Tap Create your account", "Your code is already filled in."],
      ["Pick a password", "Use this email address, or any other."],
      ["Chat with the Squad", "Tell them your goal and they'll build your first plan."],
    ];
    return {
      subject: "You're in: your TorchRep beta code",
      html: brandLayout({
        preheader: `Your beta code is ${code}. It works once.`,
        heading: `You're in, ${esc(firstName)}!`,
        body:
          bp("Your beta tester application was approved. Welcome to the TorchRep beta. You're one of the first people to train with the Torch Squad.") +
          `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 4px;"><tr><td align="center" bgcolor="${CREAM}" style="background:${CREAM};border:2px dashed ${FIRE_2};border-radius:18px;padding:18px 12px;">
<p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:${MUTED};">Your beta code</p>
<p style="margin:0;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:32px;font-weight:800;letter-spacing:4px;color:${FIRE};">${esc(code)}</p>
</td></tr></table>` +
          bbutton(link, "Create your account") +
          checklist("Getting started", steps) +
          `<p style="margin:16px 0 0;font-size:13px;color:${MUTED};">The code works once, so keep it to yourself. If the button doesn't work, go to <a href="${esc(appUrl)}" style="color:${FIRE};">${esc(appUrl.replace(/^https?:\/\//, ""))}</a>, tap Sign up and enter the code.</p>` +
          signoff(),
        footer: "You're getting this because you applied to be a TorchRep beta tester at torchrep.com.",
      }),
      text: `You're in, ${firstName}!

Your beta tester application was approved. Welcome to the TorchRep beta.

Your beta code: ${code}

Create your account (the code is filled in for you):
${link}

Getting started:
${steps.map(([t, d]) => `- ${t}: ${d}`).join("\n")}

The code works once, so keep it to yourself. If the link doesn't work, go to ${appUrl}, tap Sign up and enter the code.

See you soon,
Torch & the Squad`,
    };
  },

  // To an approved beta tester who already had an account: it's a tester account now.
  beta_access({ firstName, appUrl }) {
    return {
      subject: "You're a TorchRep beta tester",
      html: brandLayout({
        preheader: "Your account is now part of the TorchRep beta.",
        heading: `You're in, ${esc(firstName)}!`,
        body:
          bp("Your beta tester application was approved. You already have a TorchRep account, so there's no code to enter. Your account is part of the beta now.") +
          bp("Log in as usual. New features will show up for you before anyone else. Tell us what you think of them.") +
          bbutton(appUrl, "Open TorchRep") +
          signoff(),
        footer: "You're getting this because you applied to be a TorchRep beta tester at torchrep.com.",
      }),
      text: `You're in, ${firstName}!

Your beta tester application was approved. You already have a TorchRep account, so there's no code to enter. Your account is part of the beta now.

Log in as usual. New features will show up for you before anyone else. Tell us what you think of them.

${appUrl}

See you soon,
Torch & the Squad`,
    };
  },

  // To the site owner (WAITLIST_TO) when someone joins the waitlist on torchrep.com.
  waitlist_signup({ firstName, lastName, email, total }) {
    const name = `${firstName} ${lastName}`.trim();
    return {
      subject: `New TorchRep waitlist signup: ${name}`,
      html: brandLayout({
        preheader: `${name} (${email}) joined the waitlist.`,
        heading: "New waitlist signup",
        body:
          bp("Someone just joined the TorchRep waitlist on torchrep.com.") +
          details([
            ["First name", esc(firstName)],
            ["Last name", esc(lastName)],
            ["Email", `<a href="mailto:${esc(email)}" style="color:${FIRE};">${esc(email)}</a>`],
          ]) +
          bp(`That makes <strong style="color:${INK};">${esc(total)}</strong> on the waitlist.`),
        footer: "Sent from the waitlist form on torchrep.com.",
      }),
      text: `Someone just joined the TorchRep waitlist on torchrep.com.

First name: ${firstName}
Last name: ${lastName}
Email: ${email}

That makes ${total} on the waitlist.`,
    };
  },

  // To the site owner (WAITLIST_TO) when someone applies to be a beta tester on torchrep.com.
  beta_signup({ firstName, lastName, email, device, training, note, total }) {
    const name = `${firstName} ${lastName}`.trim();
    const deviceLabel = DEVICE_LABEL[device] || device;
    const trainingLabel = TRAINING_LABEL[training] || "";
    return {
      subject: `New TorchRep beta tester: ${name}`,
      html: brandLayout({
        preheader: `${name} (${email}, ${deviceLabel}) applied to be a beta tester.`,
        heading: "New beta tester application",
        body:
          bp("Someone just applied to be a TorchRep beta tester on torchrep.com.") +
          details([
            ["First name", esc(firstName)],
            ["Last name", esc(lastName)],
            ["Email", `<a href="mailto:${esc(email)}" style="color:${FIRE};">${esc(email)}</a>`],
            ["Phone", esc(deviceLabel)],
            ["Trains", esc(trainingLabel)],
            ["Note", esc(note)],
          ]) +
          bp(`That makes <strong style="color:${INK};">${esc(total)}</strong> beta tester applications.`),
        footer: "Sent from the beta tester form on torchrep.com.",
      }),
      text: `Someone just applied to be a TorchRep beta tester on torchrep.com.

First name: ${firstName}
Last name: ${lastName}
Email: ${email}
Phone: ${deviceLabel}${trainingLabel ? `\nTrains: ${trainingLabel}` : ""}${note ? `\nNote: ${note}` : ""}

That makes ${total} beta tester applications.`,
    };
  },

  // To a beta tester when the owner marks their feedback done and chooses to tell them what was done.
  feedback_done({ firstName, topic, note, original, siteUrl }) {
    const site = siteUrl || "https://torchrep.com";
    const quote = (text) =>
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;"><tr><td style="border-left:4px solid ${FIRE};background:${CREAM};border-radius:0 14px 14px 0;padding:14px 18px;font-size:15px;line-height:1.55;color:${INK_2};">${esc(text).replace(/\n/g, "<br>")}</td></tr></table>`;
    return {
      subject: `You sparked a change! \u2014 ${topic}`,
      html: brandLayout({
        siteUrl: site,
        preheader: `Here's what we did about your feedback on ${topic}.`,
        heading: "You sparked a change!",
        body:
          bp(`${esc(greet(firstName))}`) +
          bp(`Thanks for telling us about <strong style="color:${INK};">${esc(topic)}</strong>. Because you took the time, we did something about it. Here's what happened:`) +
          quote(note) +
          (original ? bp(`<span style="font-size:13px;color:${MUTED};">What you sent us:</span>`) + `<p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:${MUTED};font-style:italic;">\u201c${esc(original)}\u201d</p>` : "") +
          bp("Keep the feedback coming. Every note helps the whole Squad get better.") +
          bbutton(site, "Open TorchRep") +
          signoff(),
        footer: "You're getting this because you sent feedback from the TorchRep app.",
      }),
      text: `${greet(firstName)}

Thanks for telling us about "${topic}". Because you took the time, we did something about it. Here's what happened:

${note}
${original ? `\nWhat you sent us: "${original}"\n` : ""}
Keep the feedback coming. Every note helps the whole Squad get better.

Open TorchRep: ${site}

See you soon,
Torch & the Squad`,
    };
  },

  // To the site owner (WAITLIST_TO) when a beta tester sends feedback from the app.
  feedback({ name, email, kind, message, page, device }) {
    const label = { bug: "Bug", idea: "Idea" }[kind] || "Feedback";
    return {
      subject: `TorchRep ${label.toLowerCase()} from ${name}`,
      html: brandLayout({
        preheader: String(message).slice(0, 120),
        heading: `${label} from a beta tester`,
        body: bp(esc(message).replace(/\n/g, "<br>")) + details([
          ["From", esc(name)],
          ["Email", `<a href="mailto:${esc(email)}" style="color:${FIRE};">${esc(email)}</a>`],
          ["Screen", esc(page)],
          ["Device", esc(device)],
        ]),
        footer: "Sent from the feedback button in the TorchRep app.",
      }),
      text: `${label} from ${name} (${email})

${message}

Screen: ${page}
Device: ${device}`,
    };
  },
};

export function renderEmail(template, data) {
  const mailer = MAILERS[template];
  if (!mailer) {
    const err = new Error(`Unknown email template "${template}".`);
    err.permanent = true;
    throw err;
  }
  return mailer(data || {});
}
