#!/usr/bin/env bash
set -euo pipefail

# The initialization server only listens on a socket. Wait for the
# final postmaster before creating the stanza or starting a physical backup.
until pg_isready -q -h 127.0.0.1 -p "${PGPORT:-5432}" -U postgres -d postgres; do
    sleep 2
done
until pgbackrest --stanza=memex stanza-create; do
    echo 'PITR archive initialization failed. Retrying in one minute.' >&2
    sleep 60
done

backup_if_due() {
    local backup_type
    # Use completed backups in the bucket as the clock, including after a
    # redeploy. Time-based retention also keeps the base spanning day seven.
    # Weekly fulls only: the continuous WAL archive covers the days between,
    # and daily diffs re-uploaded every touched 1 GB segment file.
    backup_type=$(pgbackrest --stanza=memex --output=json info | jq -er '
        .[0].backup | map(select(.error != true)) |
        (map(select(.type == "full") | .timestamp.stop) | max // 0) as $full |
        if now - $full >= 7 * 86400 then "full" else "none" end
    ') || return 1
    if [[ $backup_type != none ]]; then
        pgbackrest --stanza=memex --type="$backup_type" backup
    fi
}

while true; do
    if backup_if_due; then
        sleep 900
    else
        echo 'PITR backup failed. Retrying in one minute.' >&2
        sleep 60
    fi
done
