#!/usr/bin/env bash
# Make an account an admin (or turn it back into a regular user).
# Roles can only be changed here, never from the app, so an admin can't promote or demote anyone.
#
#   scripts/set-role.sh you@example.com admin            # local dev database
#   scripts/set-role.sh you@example.com admin --remote   # live database
#   scripts/set-role.sh you@example.com user --remote    # remove admin
set -euo pipefail

email="${1:-}"; role="${2:-}"; where="${3:---local}"
if [[ -z "$email" || ! "$role" =~ ^(admin|user)$ || ! "$where" =~ ^--(local|remote)$ ]]; then
  echo "Usage: $0 <email> <admin|user> [--local|--remote]" >&2
  exit 1
fi
if [[ ! "$email" =~ ^[^[:space:]\'@]+@[^[:space:]\'@]+\.[^[:space:]\'@]+$ ]]; then
  echo "That doesn't look like an email address." >&2
  exit 1
fi
email="$(printf '%s' "$email" | tr '[:upper:]' '[:lower:]')"

cd "$(dirname "$0")/.."
npx wrangler d1 execute liftcraft-db "$where" --command \
  "UPDATE users SET role = '$role' WHERE email = '$email';
   INSERT INTO audit_log (created_at, actor_role, action, target_id, details)
     SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER), 'cli', 'role.set', public_id, '{\"role\":\"$role\"}'
     FROM users WHERE email = '$email';
   SELECT public_id, email, role FROM users WHERE email = '$email';"
