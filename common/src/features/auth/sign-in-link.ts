/**
 * One-time sign-in link to the Memex web app.
 *
 * A signed-in caller (for example an agent that created the account through
 * the API) asks the instance for a link. The link opens the web app's auth
 * page with a single-use token in the URL fragment; the page exchanges the
 * token for a new session of its own. The token lives five minutes.
 *
 * The paths are relative to the instance's auth API (`/api/v1/auth`). Memex
 * Auth (server/services/railway/auth/sign-in-link.mjs) serves them and cannot
 * import this file: keep both in step.
 */

/** POST with a session bearer token returns `{ url, expires_at }`. */
export const SIGN_IN_LINK_PATH = "sign-in-link";

/** POST `{ token }` returns the same session shape as a password sign-in. */
export const SIGN_IN_LINK_TOKEN_PATH = "token?grant_type=one_time_token";

/** The `mode` query value of the web app's auth page that a link opens. */
export const SIGN_IN_LINK_MODE = "sign-in-link";

/** The URL fragment parameter that carries the token. */
export const SIGN_IN_LINK_TOKEN_PARAM = "token";

/** Error code of the token exchange for an unknown, used or expired token. */
export const SIGN_IN_LINK_INVALID_CODE = "sign_in_link_invalid";
