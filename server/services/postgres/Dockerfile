# syntax=docker/dockerfile:1.7
# Memex Postgres: the official postgres image plus the extensions the
# migrations create and pgBackRest for point-in-time recovery. Hosted and
# self-hosted Railway use this image. Local development uses the native
# PostgreSQL binaries pinned by the launcher.
FROM postgres:17.12-trixie AS sources
# Release and hosted builds use this directory as the context. Self-hosted
# Railway source builds use the repository root.
COPY . /build-context
RUN \
    set -eu; \
    if [ -d /build-context/server/services/postgres ]; then \
        source=/build-context/server/services/postgres; \
    else \
        source=/build-context; \
    fi; \
    install -D -m 0755 "$source/pitr/entrypoint.sh" /memex/entrypoint.sh; \
    install -D -m 0755 "$source/pitr/backup-loop.sh" /memex/backup-loop.sh

FROM postgres:17.12-trixie

# The image already trusts the PostgreSQL apt repository, which ships these.
# wal2json is the decoder Realtime uses for row changes.
RUN set -eu; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
        "postgresql-$PG_MAJOR-pgvector" \
        "postgresql-$PG_MAJOR-cron" \
        "postgresql-$PG_MAJOR-repack" \
        "postgresql-$PG_MAJOR-wal2json" \
        pgbackrest \
        dumb-init \
        ca-certificates \
        jq; \
    rm -rf /var/lib/apt/lists/*; \
    pgbackrest version; \
    dumb-init --version; \
    install -d -m 0750 -o postgres -g postgres /etc/pgbackrest; \
    install -m 0640 -o postgres -g postgres /dev/null /etc/pgbackrest/pgbackrest.conf; \
    mv /usr/local/bin/docker-entrypoint.sh /usr/local/bin/postgres-docker-entrypoint.sh

COPY --from=sources /memex/entrypoint.sh /usr/local/bin/docker-entrypoint.sh
COPY --from=sources /memex/backup-loop.sh /usr/local/bin/memex-pitr-backups

# A volume's root can hold lost+found, so the cluster lives one level below it.
ENV PGDATA=/var/lib/postgresql/data/pgdata

# Run dumb-init as PID 1 so Postgres never adopts orphaned processes, and
# rewrite SIGTERM (15) to SIGINT (2) so Railway's stop signal triggers Postgres
# fast shutdown instead of smart shutdown (which hangs on pooled connections).
# --single-child forwards signals only to the direct child (the postmaster after
# exec through docker-entrypoint.sh and gosu), not to Postgres child processes
# or pgBackRest archive_command children.
ENTRYPOINT ["/usr/bin/dumb-init", "--single-child", "--rewrite", "15:2", "--", "/usr/local/bin/docker-entrypoint.sh"]

# Realtime reads the write-ahead log logically, with wal2json for row changes;
# pg_cron runs the scheduled jobs of the migrations in the postgres database.
# Railway volumes fsync slowly (9-71 ms, spikes near 1 s), so commits do not
# wait for the WAL flush (a crash can lose the last ~0.6 s of commits, without
# corruption) and checkpoints run less often.
# Disable LLVM JIT (adds compilation overhead to short OLTP/search queries) and
# set random_page_cost=1.1 for SSD/NVMe storage so the planner favors indexes.
# Per-deployment cache sizing (shared_buffers, effective_cache_size) is passed
# via MEMEX_PERF_PG_SHARED_BUFFERS_MB and MEMEX_PERF_PG_EFFECTIVE_CACHE_SIZE_MB
# in docker-entrypoint.sh so small self-hosted and local clusters keep defaults.
CMD ["postgres", "-c", "wal_level=logical", "-c", "output_plugin_libraries=pgoutput,test_decoding,wal2json", "-c", "shared_preload_libraries=pg_cron", "-c", "cron.database_name=postgres", "-c", "synchronous_commit=off", "-c", "checkpoint_timeout=15min", "-c", "max_wal_size=4GB", "-c", "jit=off", "-c", "random_page_cost=1.1"]
