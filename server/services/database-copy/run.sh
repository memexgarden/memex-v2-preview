#!/bin/sh
# CUTOVER_TARGET_URL is the new database. CUTOVER_SOURCE_URL, the old database,
# is only read. MEMEX_COPY_STEP is one or more of, in order:
#   schema         build the new database's schema
#   logins         give memex_auth_service and authenticator their logins, from
#                  MEMEX_AUTH_DATABASE_PASSWORD and MEMEX_REST_DATABASE_PASSWORD
#   copy           build it if needed, check, then copy the data into it
#   prepare-delta  once, before anything else writes to the new database
#   delta          what changed since MEMEX_DELTA_SINCE; rows created before
#                  MEMEX_DELTA_SWITCHED_AT (an ISO time, or now) existed at the copy
set -eu
: "${CUTOVER_TARGET_URL:?Set CUTOVER_TARGET_URL to the new database}"
steps=${MEMEX_COPY_STEP:?Set MEMEX_COPY_STEP}
for step in $steps; do
    case $step in
    schema) ;;
    logins)
        : "${MEMEX_AUTH_DATABASE_PASSWORD:?Set MEMEX_AUTH_DATABASE_PASSWORD to the Memex Auth login password}"
        : "${MEMEX_REST_DATABASE_PASSWORD:?Set MEMEX_REST_DATABASE_PASSWORD to the PostgREST login password}"
        ;;
    copy | prepare-delta) : "${CUTOVER_SOURCE_URL:?Set CUTOVER_SOURCE_URL to the old database}" ;;
    delta)
        : "${CUTOVER_SOURCE_URL:?Set CUTOVER_SOURCE_URL to the old database}"
        : "${MEMEX_DELTA_SINCE:?Set MEMEX_DELTA_SINCE to the time of the copy}"
        : "${MEMEX_DELTA_SWITCHED_AT:?Set MEMEX_DELTA_SWITCHED_AT to the switch time, or now}"
        ;;
    *) echo "Unknown MEMEX_COPY_STEP: $step" >&2; exit 2 ;;
    esac
done
cd /app
# Waits for the database and for the tables Realtime creates.
MEMEX_DATABASE_WAIT_TIMEOUT_MS=600000 node server/scripts/database/migrate.mjs \
    --migrations-only --database-url "$CUTOVER_TARGET_URL"
for step in $steps; do
    case $step in
    logins)
        MEMEX_STATE_ROOT=/tmp/memex-state node server/scripts/database/migrate.mjs \
            --database-url "$CUTOVER_TARGET_URL"
        ;;
    copy)
        # The check is for the log; the copy stops by itself on what it cannot copy.
        node server/scripts/database/cutover/index.mjs check || true
        node server/scripts/database/cutover/index.mjs copy --apply
        ;;
    prepare-delta) node server/scripts/database/cutover/index.mjs prepare-delta --apply ;;
    delta)
        node server/scripts/database/cutover/index.mjs delta --apply \
            --since "$MEMEX_DELTA_SINCE" --switched-at "$MEMEX_DELTA_SWITCHED_AT"
        ;;
    esac
    echo "Memex database $step step finished."
done
