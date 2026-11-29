# Marketing screenshots

The phone screens on torchrep.com (`public/site/shots/*.webp`) are real screenshots of the app,
taken locally from a demo account. To retake them after the app changes:

1. Start the app locally: `npm run dev`.
2. Seed the demo account and two friends (local only):
   `python3 scripts/marketing/demo-seed.py > demo.json`
   It prints the demo account's session cookie and coach plan id. Then backdate the account so the
   level, streak and plan count from six weeks ago (use the plan id it printed):
   ```
   npx wrangler d1 execute DB --local --command "UPDATE users SET game_start='2026-10-17' WHERE email LIKE 'demo-%@example.test'; UPDATE users SET level_seen=30 WHERE email='demo-jordan@example.test'; UPDATE coach_plans SET started_at=<ms of the start day> WHERE id=<plan id>"
   ```
   Change TODAY in demo-seed.py and the dates above to the day you shoot.
3. Capture (iPhone size, 390 x 844 at 3x, dark mode). Run it once to clear first-time trophy
   banners, then again for the keepers:
   `node scripts/marketing/app-shots.mjs <cookie> out dark home=#/ meals=#/meals progress=#/progress coach=#/coach/plan squad=#/squad`
4. Resize each to 780 x 1688 and save as WebP into public/site/shots/ (e.g. `cwebp -q 84`).
5. Delete the demo users afterwards:
   `npx wrangler d1 execute DB --local --command "DELETE FROM users WHERE email LIKE 'demo-%@example.test'"`
