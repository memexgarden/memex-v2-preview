#!/usr/bin/env bash
set -euo pipefail

upstream=/usr/local/bin/postgres-docker-entrypoint.sh

# Optional per-deployment cache sizing (same env vars as server/launcher).
# Positive integers in MB; unset keeps the cluster's default.
append_pg_mb_arg() {
    local env_name=$1
    local pg_setting=$2
    local raw=${!env_name:-}
    raw=${raw#"${raw%%[![:space:]]*}"}
    raw=${raw%"${raw##*[![:space:]]}"}
    if [[ -z $raw ]]; then
        return 0
    fi
    if [[ ! $raw =~ ^[1-9][0-9]*$ ]]; then
        echo "$env_name must be a positive integer in MB (got '$raw')." >&2
        exit 1
    fi
    pg_tuning_args+=(-c "${pg_setting}=${raw}MB")
}

if [[ ${1:-} == postgres ]]; then
    pg_tuning_args=()
    append_pg_mb_arg MEMEX_PERF_PG_SHARED_BUFFERS_MB shared_buffers
    append_pg_mb_arg MEMEX_PERF_PG_EFFECTIVE_CACHE_SIZE_MB effective_cache_size
    if (( ${#pg_tuning_args[@]} > 0 )); then
        set -- "$@" "${pg_tuning_args[@]}"
    fi
fi

mode=${MEMEX_PITR_MODE:-off}
if [[ $mode == off || ( ${1:-} != postgres && ${1:-} != pgbackrest ) ]]; then
    exec "$upstream" "$@"
fi
if [[ $mode != archive && $mode != restore ]]; then
    echo 'MEMEX_PITR_MODE must be off, archive, or restore.' >&2
    exit 1
fi

: "${PGBACKREST_REPO1_S3_BUCKET:?PITR requires an archive bucket}"
: "${PGBACKREST_REPO1_S3_REGION:?PITR requires the bucket region}"
: "${PGBACKREST_REPO1_S3_KEY:?PITR requires a bucket access key}"
: "${PGBACKREST_REPO1_S3_KEY_SECRET:?PITR requires a bucket secret key}"
: "${MEMEX_PITR_S3_ENDPOINT:?PITR requires the HTTPS S3 endpoint}"
endpoint=${MEMEX_PITR_S3_ENDPOINT#https://}
endpoint=${endpoint%/}
if [[ ! $endpoint =~ ^[a-zA-Z0-9.-]+(:[0-9]+)?$ ]]; then
    echo 'Invalid PITR S3 endpoint. Use a hostname or HTTPS origin.' >&2
    exit 1
fi

# Secrets are supplied through pgBackRest's environment on every invocation.
cat > /etc/pgbackrest/pgbackrest.conf <<EOF
[global]
repo1-type=s3
repo1-s3-endpoint=$endpoint
repo1-path=/postgres
repo1-bundle=y
repo1-retention-full-type=time
repo1-retention-full=7
compress-type=zst
log-level-file=off

[global:backup]
process-max=2

[memex]
pg1-path=$PGDATA
pg1-port=${PGPORT:-5432}
pg1-socket-path=/var/run/postgresql
pg1-user=postgres
EOF

if [[ $1 == pgbackrest ]]; then
    if [[ $(id -u) == 0 ]]; then exec gosu postgres "$@"; fi
    exec "$@"
fi
if [[ $mode == restore ]]; then
    if [[ ! -s $PGDATA/PG_VERSION ]]; then
        echo 'Restore a base backup into the destination volume before starting PostgreSQL.' >&2
        exit 1
    fi
    exec "$upstream" "$@" -c archive_mode=off -c hot_standby=on
fi
if [[ -e $PGDATA/recovery.signal || -e $PGDATA/standby.signal ]]; then
    echo 'Use restore mode for a recovery or standby volume.' >&2
    exit 1
fi

# Double-fork so the backup loop is reparented to PID 1 (dumb-init) instead of
# remaining a direct child of the postmaster after exec (a killed direct child
# makes PostgreSQL trigger crash recovery).
if [[ $(id -u) == 0 ]]; then
    (gosu postgres /usr/local/bin/memex-pitr-backups &)
else
    (/usr/local/bin/memex-pitr-backups &)
fi
exec "$upstream" "$@" -c archive_mode=on -c archive_timeout=300s \
    -c 'archive_command=pgbackrest --stanza=memex archive-push "%p"'
