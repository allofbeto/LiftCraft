#!/usr/bin/env bash
# Clear an admin's two-step sign-in (lost phone AND recovery codes). They set it up again at their next
# sign-in. Like roles, this can only be done here, never from the app, so one admin can't reset another's.
#
#   scripts/reset-mfa.sh you@example.com            # local dev database
#   scripts/reset-mfa.sh you@example.com --remote   # live database
set -euo pipefail

email="${1:-}"; where="${2:---local}"
if [[ -z "$email" || ! "$where" =~ ^--(local|remote)$ ]]; then
  echo "Usage: $0 <email> [--local|--remote]" >&2
  exit 1
fi
if [[ ! "$email" =~ ^[^[:space:]\'@]+@[^[:space:]\'@]+\.[^[:space:]\'@]+$ ]]; then
  echo "That doesn't look like an email address." >&2
  exit 1
fi
email="$(printf '%s' "$email" | tr '[:upper:]' '[:lower:]')"

cd "$(dirname "$0")/.."
npx wrangler d1 execute liftcraft-db "$where" --command \
  "INSERT INTO audit_log (created_at, actor_role, action, target_id)
     SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER), 'cli', 'mfa.reset', public_id FROM users WHERE email = '$email';
   DELETE FROM mfa_recovery_codes WHERE user_id IN (SELECT id FROM users WHERE email = '$email');
   DELETE FROM mfa_challenges WHERE user_id IN (SELECT id FROM users WHERE email = '$email');
   DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = '$email');
   UPDATE users SET mfa_secret = NULL, mfa_enabled_at = NULL, mfa_last_step = 0 WHERE email = '$email';
   SELECT public_id, email, mfa_enabled_at FROM users WHERE email = '$email';"
