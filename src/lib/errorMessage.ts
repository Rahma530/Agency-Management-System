// Owner report (2026-12-12): recording an Upsell for مها المصممة failed with the generic
// "Something went wrong while recording this upsell." — hiding whatever record_client_upsell's
// real validation error actually was (e.g. "The new renewal value cannot be lower than the
// current value for an Upsell.").
//
// Root cause: every one of these catch blocks across the app does
//   err instanceof Error ? err.message : '<generic fallback>'
// but a failed supabase.rpc()/supabase.from() call never throws a real JS Error — it throws the
// raw PostgrestError object `{ message, details, hint, code }` returned by the client (see e.g.
// handleRecordRenewalUpsell in App.tsx: `if (error) { ...; throw error; }`, where `error` is that
// same raw object). `err instanceof Error` is false for it, so every single one of these catches
// was silently discarding the real, specific server-side error message and showing only its
// generic fallback instead — for every RPC failure, not just this one.
//
// Fix: a single shared helper that also recognizes "an object with a string .message", which
// covers both real Error instances and Postgrest/Supabase error objects, falling back to the
// caller's own generic message only when nothing usable is present at all.
export function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (
    typeof err === 'object' &&
    err !== null &&
    'message' in err &&
    typeof (err as { message: unknown }).message === 'string' &&
    (err as { message: string }).message.trim() !== ''
  ) {
    return (err as { message: string }).message;
  }
  return fallback;
}
