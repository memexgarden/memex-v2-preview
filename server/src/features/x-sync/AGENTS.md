# X Sync

Every X API call here follows `server/src/features/twitter/AGENTS.md`: once a
user saves their own X keys, all of their sync work, including the likes
webhook and its subscription, runs on their own X app.

- `connection.authMode` records the connection's configured key source.
  `authorize` and `afterOwnKeysChange` try to apply the source selected by
  `resolveUserXApiAccess`. If a connection uses Memex keys and the new own keys
  belong to a different X account, the mode stays `memex` and
  `afterOwnKeysChange` records the sync failure.
- Memex keys use Memex's webhook (`X_SYNC_WEBHOOK_ID`). Own keys use a webhook
  registered on the user's app at `x-sync-webhook/<own_webhook_key>`; requests
  on that path are verified with the user's API key secret.
- Sync and import run only while the connection is enabled and has usable keys.
  The first rejected credential turns the connection off with its reason
  (`turnOff`). Only a reconnect turns it on again.
