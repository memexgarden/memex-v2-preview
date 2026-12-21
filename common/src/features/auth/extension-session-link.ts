/**
 * Sign-in link between the Memex web app and the browser extension.
 *
 * The side that signs in (web app or extension) records a link with its
 * bearer token. The instance answers with an HttpOnly cookie that holds an
 * opaque link token. The other side sends that cookie to the session
 * endpoint and receives a separate session of its own. Signing out on either
 * side deletes the link so the other side does not sign in again.
 *
 * The paths are relative to the instance's auth API (`/api/v1/auth`). Memex
 * Auth (server/services/railway/auth/extension-session-link.mjs) serves them
 * and cannot import this file: keep both in step.
 */

/** POST with a bearer token records the link; DELETE removes it. */
export const EXTENSION_SESSION_LINK_PATH = 'extension-link'

/** POST with the link cookie returns a new session for the linked user. */
export const EXTENSION_SESSION_LINK_SESSION_PATH = 'extension-link/session'

/** Error code of the session endpoint when the browser has no valid link. */
export const EXTENSION_SESSION_LINK_MISSING_CODE = 'extension_link_not_found'

/**
 * Body of a successful session response: the same session shape as the
 * auth API's token endpoint. Recording and removing a link answer 204.
 */
export interface ExtensionSessionLinkSessionResponse {
    access_token: string
    token_type: 'bearer'
    refresh_token: string
    expires_in: number
    expires_at: number
    user: { id: string; is_anonymous?: boolean }
}

export interface ExtensionSessionLinkErrorResponse {
    code: string
    message: string
}
