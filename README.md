# TorchRep (LiftCraft)

A workout and meal tracker that runs on Cloudflare Workers with a D1 (SQLite) database.

## Start the app locally

Do these steps in order, in a terminal opened in this folder. The **first time** takes all of them.
**After that**, you only need steps 2 and 5.

### 1. One-time setup

```sh
# Node 22 comes from nvm. If `nvm` isn't found, install it from https://github.com/nvm-sh/nvm first.
nvm install 22

# Install the project's packages (wrangler, the Anthropic SDK and zod).
npm install
```

### 2. Pick the right Node version (every new terminal)

```sh
nvm use
```

This reads `.nvmrc` and switches to Node 22. If you see `command not found: node` or
`command not found: npm`, you skipped this step.

### 3. Create `.dev.vars` (one time)

This file holds your local secrets. Git ignores it, so never commit it. Create it in the project root:

```sh
ANTHROPIC_API_KEY=sk-ant-...      # needed for food label scans and the coach
FDC_API_KEY=...                   # USDA food search (free key: https://fdc.nal.usda.gov/api-key-signup)
SIGNUP_CODE_REQUIRED=false        # lets you sign up locally without a beta code
# RESEND_API_KEY=...              # optional. Without it, emails print in the terminal instead of sending.
```

The app still starts without the API keys. Only the features that need them stop working.

### 4. Set up the local database (first time, and whenever `migrations/` gets a new file)

```sh
npx wrangler d1 migrations apply liftcraft-db --local
```

Answer `y` if it asks. This touches only your local copy and never the live database.

### 5. Start it

```sh
npm run dev
```

Leave this terminal running, then open:

| What | Address |
| --- | --- |
| The app | http://app.localhost:8787 |
| Marketing site | http://localhost:8787 |
| Admin panel | http://admin.localhost:8787 |

To stop the server, press `Ctrl+C` in that terminal.

### 6. Make yourself an admin (optional, one time)

Sign up in the app first, then run this with your own email address:

```sh
npx wrangler d1 execute liftcraft-db --local --command "UPDATE users SET role='admin' WHERE email='you@example.com'"
```

### Admin two-step sign-in

Admin accounts (on the admin site or the app) sign in with their password and then a 6-digit code from an
authenticator app. The first sign-in shows a key to add to the app and 8 one-time recovery codes. Authenticator
secrets are encrypted with `MFA_ENCRYPTION_KEY`, so put a long random string in `.dev.vars` (and, for the live
site, `npx wrangler secret put MFA_ENCRYPTION_KEY` **before** deploying, or admins can't sign in):

```sh
printf 'MFA_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)" >> .dev.vars
```

Lost phone and recovery codes? `scripts/reset-mfa.sh you@example.com [--remote]` clears it, and they set it up again.
Don't change `MFA_ENCRYPTION_KEY` once admins are enrolled; their codes stop working until you reset them.

### If something goes wrong

| You see | Fix |
| --- | --- |
| `command not found: node` / `npm` | Run `nvm use` (step 2). |
| `no such table: ...` | Run the migration command in step 4. |
| `Address already in use` / port 8787 busy | Another dev server is running. Stop it with `Ctrl+C`, or run `lsof -ti :8787 \| xargs kill`. |
| Sign-up asks for a beta code | Add `SIGNUP_CODE_REQUIRED=false` to `.dev.vars` and restart `npm run dev`. |
| Food scan or coach errors | Check `ANTHROPIC_API_KEY` in `.dev.vars`, then restart. |
| `app.localhost` won't load | Use Chrome or Firefox. Safari sometimes doesn't resolve `*.localhost`. |
| Things act strangely after pulling new code | Run `npm install` and step 4 again, then restart. |

## Deploy (live site)

```sh
npx wrangler d1 migrations apply liftcraft-db --remote   # only if there are new migrations
npm run deploy
```

This deploys to the real torchrep.com. Set the live secrets once with `npx wrangler secret put ANTHROPIC_API_KEY`
(and the same for `FDC_API_KEY` and `RESEND_API_KEY`).
