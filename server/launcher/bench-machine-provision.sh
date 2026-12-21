#!/bin/sh
# Runs as root inside the OrbStack bench machine; bench-machine.mjs calls it.
# Installs the self-hosted release with its own installer, as on a Linux
# server, then gives every service production's limits. Repeatable.
set -eu

bundle_dir=$1
release_id=$2
stage_dir=$3
public_url=$4
port_offset=$5

env_file=/etc/memex/memex.env
memex_home=/var/lib/memex
releases=/opt/memex/releases
current=/opt/memex/current
units_dir=/etc/systemd/system

# The first bench ran only Postgres and Qdrant here, next to a backend on the
# Mac. Its data is a clone from production, so it is not kept.
for unit in memex-bench-postgres.service memex-bench-qdrant.service; do
    if [ -f "$units_dir/$unit" ]; then
        systemctl disable --now "$unit" || true
        rm -f "$units_dir/$unit"
    fi
done
rm -rf /opt/memex-bench /etc/memex-bench /var/lib/memex-bench

# The release lives on the machine's disk; OrbStack's view of the Mac's files
# is much slower than a server's disk.
install -d -m 755 "$releases"
if [ ! -d "$releases/$release_id" ]; then
    rm -rf "$releases/$release_id.tmp"
    cp -a "$bundle_dir" "$releases/$release_id.tmp"
    mv "$releases/$release_id.tmp" "$releases/$release_id"
fi
ln -sfn "$releases/$release_id" "$current"
for old in "$releases"/*; do
    [ "$old" = "$releases/$release_id" ] || rm -rf "$old"
done

install -d -m 750 /etc/memex
# The installer prepares the database with a temporary Postgres of its own.
systemctl stop memex.target 2>/dev/null || true
if [ -f "$env_file" ] && grep -q '^JWT_SECRET=.' "$env_file"; then
    configure_args=--non-interactive
else
    # configure.mjs keeps values that are already set; its Qdrant URL
    # default ignores the port offset.
    printf 'MEMEX_LAUNCHER_PORT_OFFSET=%s\nQDRANT_URL=http://127.0.0.1:%s\n' \
        "$port_offset" "$((6333 + port_offset))" >"$env_file"
    configure_args="--url $public_url"
fi
# shellcheck disable=SC2086
sh "$current/install.sh" --install-dir "$current" --home "$memex_home" \
    --env-file "$env_file" --no-browser --no-start $configure_args

# Production sets only the performance values in performance.env; the
# installer's preset is removed so every other service uses its defaults.
sed -i -e '/^MEMEX_PERF_/d' -e '/^MEMEX_IDLE_SLEEP_MINUTES=/d' \
    -e '/^MEMEX_REALTIME_IDLE_SLEEP_MINUTES=/d' "$env_file"
cat "$stage_dir/performance.env" >>"$env_file"

node_bin=$(command -v node)
"$node_bin" "$current/server/launcher/cli.mjs" systemd install \
    --mode self-hosted --env-file "$env_file" --home "$memex_home" \
    --repo-root "$current" --node-bin "$node_bin" --user memex

for dropin in "$stage_dir"/dropin-*; do
    unit=${dropin##*/dropin-}
    install -d -m 755 "$units_dir/$unit.d"
    install -m 644 "$dropin" "$units_dir/$unit.d/50-bench-limits.conf"
done
if [ -f "$stage_dir/memex-bench-netem.service" ]; then
    install -m 644 "$stage_dir/memex-bench-netem.service" "$units_dir/memex-bench-netem.service"
elif [ -f "$units_dir/memex-bench-netem.service" ]; then
    systemctl disable --now memex-bench-netem.service || true
    rm -f "$units_dir/memex-bench-netem.service"
fi
systemctl daemon-reload
if [ -f "$units_dir/memex-bench-netem.service" ]; then
    systemctl enable memex-bench-netem.service >/dev/null 2>&1
    systemctl restart memex-bench-netem.service
fi
systemctl restart memex.target

# memex-db settings the launcher does not pass to Postgres.
psql_bin=$(find "$memex_home" -path '*/bin/psql' -type f | head -n 1)
pg_port=$(sed -n 's/^POSTGRES_PORT=//p' "$env_file" | tail -n 1)
pg_port=${pg_port:-$((54322 + port_offset))}
pg_password=$(sed -n 's/^POSTGRES_PASSWORD=//p' "$env_file" | tail -n 1 | tr -d '"')
for _ in $(seq 1 60); do
    PGPASSWORD=$pg_password "$psql_bin" -h 127.0.0.1 -p "$pg_port" -U postgres \
        -d postgres -Atqc 'select 1' >/dev/null 2>&1 && break
    sleep 1
done
PGPASSWORD=$pg_password "$psql_bin" -h 127.0.0.1 -p "$pg_port" -U postgres \
    -d postgres -v ON_ERROR_STOP=1 -q -f "$stage_dir/postgres-system.sql"
PGPASSWORD=$pg_password "$psql_bin" -h 127.0.0.1 -p "$pg_port" -U postgres \
    -d postgres -Atqc 'select pg_reload_conf()' >/dev/null
