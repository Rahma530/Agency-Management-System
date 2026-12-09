// Shared, tiny retry helper for transient failures — introduced 2026-12-09 after a day of reports
// (both from the owner and individual employees, mobile especially) of task-attachment uploads
// failing once or twice and then succeeding on a bare manual retry (re-clicking Create/Update Task
// again). That pattern is the signature of a flaky connection or a momentarily-busy mobile OS file
// provider (WhatsApp/Google Photos/iCloud-backed images read through a content:// or similar
// short-lived handle) — not a real, permanent failure — so the fix is to retry automatically,
// invisibly to the user, before ever surfacing an error.
//
// Deliberately generic (not Supabase-specific): used both for a Supabase Storage call (whose
// result is `{ data, error }`, never a thrown exception) and for a plain file-read Promise (which
// DOES throw). Two small wrappers below cover both shapes with the same backoff schedule.

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// Default: 3 attempts, short backoff (300ms, 900ms) — enough to ride out a brief mobile-network
// blip or a momentarily-locked file handle without making the user wait long for an eventual
// failure if the problem is NOT transient.
const DEFAULT_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY_MS = 300;

// For a Supabase Storage/PostgREST-style call that reports failure via `error` on its resolved
// result rather than throwing.
export async function withResultRetry<T extends { error: unknown }>(
  fn: () => Promise<T>,
  attempts: number = DEFAULT_ATTEMPTS,
  baseDelayMs: number = DEFAULT_BASE_DELAY_MS
): Promise<T> {
  let result = await fn();
  for (let attempt = 1; attempt < attempts && result.error; attempt++) {
    await sleep(baseDelayMs * attempt);
    result = await fn();
  }
  return result;
}

// For an operation that throws on failure (e.g. reading a File/Blob's bytes) rather than
// returning an `error` field.
export async function withThrowRetry<T>(
  fn: () => Promise<T>,
  attempts: number = DEFAULT_ATTEMPTS,
  baseDelayMs: number = DEFAULT_BASE_DELAY_MS
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < attempts - 1) await sleep(baseDelayMs * (attempt + 1));
    }
  }
  throw lastError;
}
