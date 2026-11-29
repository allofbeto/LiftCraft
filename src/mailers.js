// Email templates. Each mailer takes plain data and returns { subject, html, text }.
// Data is stored in the jobs table and rendered when the job runs.

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const FLAME = "#E8590C";

// Table-based, inline-styled layout: what email clients render reliably.
function layout({ preheader, body }) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f4f5;">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:12px;padding:32px 28px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2328;font-size:16px;line-height:1.5;">
<tr><td>
<p style="margin:0 0 24px;font-size:22px;font-weight:800;color:${FLAME};letter-spacing:-0.5px;">TorchRep</p>
${body}
</td></tr>
</table>
<p style="margin:16px 0 0;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;color:#71717a;">You're getting this because of your TorchRep account.</p>
</td></tr>
</table>
</body></html>`;
}

const p = (html) => `<p style="margin:0 0 16px;">${html}</p>`;
const small = (html) => `<p style="margin:16px 0 0;font-size:13px;color:#71717a;">${html}</p>`;
const button = (href, label) =>
  `<p style="margin:24px 0;"><a href="${esc(href)}" style="display:inline-block;background:${FLAME};color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:10px;">${esc(label)}</a></p>`;

const greet = (firstName) => (firstName ? `Hi ${firstName},` : "Hi,");

// "jordan@example.com" -> "jo****@example.com", so a notice to an old address doesn't reveal the new one in full.
const maskEmail = (email) => {
  const [name, domain] = String(email).split("@");
  return `${name.slice(0, 2)}${"*".repeat(Math.max(name.length - 2, 2))}@${domain}`;
};

const MAILERS = {
  password_reset({ firstName, link, minutes }) {
    return {
      subject: "Reset your TorchRep password",
      html: layout({
        preheader: `This link works for ${minutes} minutes.`,
        body:
          p(esc(greet(firstName))) +
          p("Someone asked to reset the password for your TorchRep account. Tap the button to choose a new one.") +
          button(link, "Reset password") +
          small(`This link works once and expires in ${esc(minutes)} minutes. If you didn't ask for this, you can ignore this email. Your password won't change.`) +
          small(`If the button doesn't work, paste this link into your browser:<br><span style="word-break:break-all;">${esc(link)}</span>`),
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
      html: layout({
        preheader: "If this was you, there's nothing else to do.",
        body:
          p(esc(greet(firstName))) +
          p("The password for your TorchRep account was just changed, and every other device was signed out.") +
          p("If this was you, there's nothing else to do.") +
          p(`<strong>If it wasn't you</strong>, reset your password right away from the log-in page.`) +
          button(appUrl, "Open TorchRep"),
      }),
      text: `${greet(firstName)}

The password for your TorchRep account was just changed, and every other device was signed out.

If this was you, there's nothing else to do.
If it wasn't you, reset your password right away from the log-in page: ${appUrl}`,
    };
  },

  account_deleted({ firstName }) {
    return {
      subject: "Your TorchRep account was deleted",
      html: layout({
        preheader: "Your account and all of its data are gone.",
        body:
          p(esc(greet(firstName))) +
          p("Your TorchRep account and everything in it (workouts, meals, recipes, body logs and goals) have been permanently deleted.") +
          p("Thanks for training with us. You're always welcome back with a new account.") +
          small("If you didn't ask for this, reply to this email right away."),
      }),
      text: `${greet(firstName)}

Your TorchRep account and everything in it (workouts, meals, recipes, body logs and goals) have been permanently deleted.

Thanks for training with us. You're always welcome back with a new account.

If you didn't ask for this, reply to this email right away.`,
    };
  },

  email_changed({ firstName, newEmail }) {
    const masked = maskEmail(newEmail);
    return {
      subject: "Your TorchRep email address was changed",
      html: layout({
        preheader: `Your account now uses ${masked}.`,
        body:
          p(esc(greet(firstName))) +
          p(`At your request, our support team changed the email on your TorchRep account to <strong>${esc(masked)}</strong>. This address won't get TorchRep emails anymore.`) +
          small("If you didn't ask for this, reply to this email right away."),
      }),
      text: `${greet(firstName)}

At your request, our support team changed the email on your TorchRep account to ${masked}. This address won't get TorchRep emails anymore.

If you didn't ask for this, reply to this email right away.`,
    };
  },

  welcome({ firstName, appUrl }) {
    return {
      subject: "Welcome to TorchRep",
      html: layout({
        preheader: "Your account is ready.",
        body:
          p(esc(greet(firstName))) +
          p("Welcome to TorchRep! Your account is ready. Log your first workout or meal whenever you're set.") +
          button(appUrl, "Open TorchRep"),
      }),
      text: `${greet(firstName)}

Welcome to TorchRep! Your account is ready. Log your first workout or meal whenever you're set.

${appUrl}`,
    };
  },

  // To the site owner (WAITLIST_TO) when someone joins the waitlist on torchrep.com.
  waitlist_signup({ firstName, lastName, email, total }) {
    const name = `${firstName} ${lastName}`.trim();
    return {
      subject: `New TorchRep waitlist signup: ${name}`,
      html: layout({
        preheader: `${name} (${email}) joined the waitlist.`,
        body:
          p("Someone just joined the TorchRep waitlist on torchrep.com.") +
          p(`<strong>First name:</strong> ${esc(firstName)}<br><strong>Last name:</strong> ${esc(lastName)}<br><strong>Email:</strong> <a href="mailto:${esc(email)}">${esc(email)}</a>`) +
          small(`That makes ${esc(total)} on the waitlist.`),
      }),
      text: `Someone just joined the TorchRep waitlist on torchrep.com.

First name: ${firstName}
Last name: ${lastName}
Email: ${email}

That makes ${total} on the waitlist.`,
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
