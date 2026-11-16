// The body of the proxy's answer to a Server Action call without a session
// (lib/supabase/proxy.ts). Pure: imported by the proxy and by client code.
//
// Without a session the proxy redirects every non-public request to
// /auth/login. For a Server Action POST that redirect is followed by fetch,
// and the Next.js client then rejects the action call with the generic
// "An unexpected response was received from the server." Instead the proxy
// answers such a POST with 401 text/plain and this body; the Next.js client
// (server-action-reducer: status >= 400 and content-type text/plain) rejects
// the call with an Error whose message is this body, so client code can
// tell an expired session from any other failure. Still refused, nothing
// rendered or run.

export const ACTION_SESSION_EXPIRED = "session_expired";

/** True for the error a Server Action call rejects with when the session is gone. */
export function isActionSessionExpired(error: unknown): boolean {
  return error instanceof Error && error.message === ACTION_SESSION_EXPIRED;
}
