# X (Twitter) API Work

This file applies to every backend change that calls the X API for a user:
`twitter/`, `x-sync/`, X profile setup in `users/`, and any new feature that
reads or writes X data on a user's behalf. Read it before adding or changing
such a call.

## Rule: saved own keys pay for all of the user's X work

A user can save their own X developer keys in Settings (API key, API key
secret, access token, access token secret). From that moment every X API
request made for that user must run on their keys, never on Memex's:

- App-only reads (posts, profiles) use the user's app token, derived from
  their API key and secret.
- User-context reads (bookmarks, likes, own posts, folders, followers,
  following) use their OAuth 1.0a access token.
- Webhooks and subscriptions, such as the X sync likes listener, are created
  on the user's own app, so X bills each event to them.

## How to comply

- Get the keys only through `resolveUserXApiAccess` in
  `twitter/utils/user-x-api-access.ts`. It returns `memex` or `own_keys` and is
  the single place that makes this decision. Do not read
  `storage.twitterCredentials` directly to pick keys.
- Never fall back to Memex's keys when the user has saved keys. If their keys
  are unusable, `resolveUserXApiAccess` throws; let the error reach the user.
- Pass the user id that owns the work (for example `billingUserId` in
  enrichment), not a service or admin identity.
- Anything created on an X app (webhooks, subscriptions) must be removed with
  that same app's keys. Changing or removing own keys goes through
  `manage-x-developer-credentials`, which calls X sync's
  `beforeOwnKeysChange` and `afterOwnKeysChange`. A new feature that keeps
  state on the user's app must hook in there as well.
- New per-user X calls must accept the token as a parameter (as
  `fetchTweet` and `fetchPublicXUserProfileByUsername` take `bearerToken`)
  instead of reading Memex's environment token.

## Not per-user, so Memex's keys are correct

- The Memex reply bot in `twitter-bot/` (Memex's own X account).
- Operator tools such as preloaded accounts. The operator dashboard in the
  separate `memex-admin` repo owns them; Memex core has none.
- Broadcast lookups with X's guest token and RapidAPI fetches for the Memex v1
  migration; neither uses Memex's X API keys.
