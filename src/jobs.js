// A small job queue in D1.
//
// enqueue() saves a job. queueEmail() saves one and starts it right away in the background
// (ctx.waitUntil), so the request doesn't wait on the email provider. If a run fails, the job
// goes back to "pending" with a backoff, and the cron trigger (see wrangler.jsonc) retries it.
//
// To add a job type, add a handler to HANDLERS. Throw an error with `permanent = true` to fail
// without retrying.

import { sendEmail } from "./email.js";
import { renderEmail } from "./mailers.js";

const LOCK_MS = 2 * 60 * 1000; // a "running" job older than this is presumed dead
const BACKOFF_MS = 60 * 1000; // 1, 2, 4, 8 ... minutes
const MAX_BACKOFF_MS = 60 * 60 * 1000;

const HANDLERS = {
  async email(env, { to, template, data }, job) {
    const message = renderEmail(template, data);
    await sendEmail(env, { to, ...message, idempotencyKey: `job-${job.id}` });
  },
};

export async function enqueue(env, type, payload, { delayMs = 0, expiresAt = null, maxAttempts = 5 } = {}) {
  const now = Date.now();
  const row = await env.DB.prepare(
    `INSERT INTO jobs (type, payload, run_at, expires_at, max_attempts, created_at)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
  )
    .bind(type, JSON.stringify(payload), now + delayMs, expiresAt, maxAttempts, now)
    .first();
  return row.id;
}

// Save an email job and start it now. Without ctx, the caller must await runJob(env, id) itself.
export async function queueEmail(env, ctx, { to, template, data, expiresAt }) {
  const id = await enqueue(env, "email", { to, template, data }, { expiresAt });
  if (ctx) ctx.waitUntil(runJob(env, id));
  return id;
}

// Run one specific job if it's still pending.
export async function runJob(env, id) {
  const job = await env.DB.prepare(
    `UPDATE jobs SET status = 'running', attempts = attempts + 1, locked_until = ?
     WHERE id = ? AND status = 'pending' RETURNING *`,
  )
    .bind(Date.now() + LOCK_MS, id)
    .first();
  if (job) await execute(env, job);
}

// Run jobs that are due, plus any whose worker died mid-run. Called by the cron trigger.
export async function runDueJobs(env, limit = 25) {
  const now = Date.now();
  const { results } = await env.DB.prepare(
    `UPDATE jobs SET status = 'running', attempts = attempts + 1, locked_until = ?
     WHERE id IN (
       SELECT id FROM jobs
       WHERE (status = 'pending' AND run_at <= ?) OR (status = 'running' AND locked_until <= ?)
       ORDER BY run_at LIMIT ?
     ) RETURNING *`,
  )
    .bind(now + LOCK_MS, now, now, limit)
    .all();
  // One at a time keeps us well under Workers' subrequest limits.
  for (const job of results) await execute(env, job);
  return results.length;
}

async function execute(env, job) {
  if (job.expires_at && Date.now() > job.expires_at) return finish(env, job, "expired", "Expired before it could run.");
  if (job.attempts > job.max_attempts) return finish(env, job, "failed", job.last_error || "Too many attempts.");

  try {
    const handler = HANDLERS[job.type];
    if (!handler) throw Object.assign(new Error(`No handler for job type "${job.type}".`), { permanent: true });
    await handler(env, JSON.parse(job.payload), job);
    await finish(env, job, "done", null);
  } catch (e) {
    const message = String(e?.message || e).slice(0, 500);
    console.error(`job ${job.id} (${job.type}) attempt ${job.attempts} failed: ${message}`);
    if (e?.permanent || job.attempts >= job.max_attempts) return finish(env, job, "failed", message);
    const delay = Math.min(BACKOFF_MS * 2 ** (job.attempts - 1), MAX_BACKOFF_MS);
    await env.DB.prepare(
      "UPDATE jobs SET status = 'pending', run_at = ?, locked_until = NULL, last_error = ? WHERE id = ?",
    )
      .bind(Date.now() + delay, message, job.id)
      .run();
  }
}

// Payloads hold email addresses and reset links, so they're wiped once a job is finished.
function finish(env, job, status, error) {
  return env.DB.prepare(
    "UPDATE jobs SET status = ?, last_error = ?, payload = '{}', locked_until = NULL, finished_at = ? WHERE id = ?",
  )
    .bind(status, error, Date.now(), job.id)
    .run();
}

// Daily housekeeping: drop expired sessions, old reset links, rate-limit counters,
// year-old audit entries and old finished jobs.
export async function cleanup(env) {
  const now = Date.now();
  const day = 864e5;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
    env.DB.prepare("DELETE FROM password_resets WHERE expires_at < ?").bind(now - day),
    env.DB.prepare("DELETE FROM throttles WHERE created_at < ?").bind(now - day),
    env.DB.prepare("DELETE FROM view_as_handoffs WHERE expires_at < ?").bind(now),
    env.DB.prepare("DELETE FROM mfa_challenges WHERE expires_at < ?").bind(now),
    env.DB.prepare("DELETE FROM audit_log WHERE created_at < ?").bind(now - 365 * day),
    env.DB.prepare("DELETE FROM jobs WHERE status IN ('done', 'expired') AND finished_at < ?").bind(now - 30 * day),
    env.DB.prepare("DELETE FROM jobs WHERE status = 'failed' AND finished_at < ?").bind(now - 90 * day),
  ]);
}
