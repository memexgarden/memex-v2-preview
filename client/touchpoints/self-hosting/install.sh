#!/bin/sh
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
os=$(uname -s)
arch=$(uname -m)

# Defaults (override via environment variables or CLI flags)
pgbackrest_version=${MEMEX_PGBACKREST_VERSION:-2.60.1}
release_url=${MEMEX_RELEASE_URL:-https://releases.memex.garden/self-hosted/memex-self-hosted-latest.tar.gz}
release_sha256=${MEMEX_RELEASE_SHA256:-}
memex_home=${MEMEX_HOME:-/var/lib/memex}
env_file=${MEMEX_ENV_FILE:-/etc/memex/memex.env}
service_user=${MEMEX_SERVICE_USER:-memex}
public_url=${MEMEX_PUBLIC_URL:-}
non_interactive=${MEMEX_NON_INTERACTIVE:-false}
start_services=${MEMEX_START_SERVICES:-true}
no_browser=${MEMEX_NO_BROWSER:-false}

# If run from an unpacked self-hosted release or checkout containing the launcher,
# default install_dir to that tree unless MEMEX_INSTALL_DIR is set explicitly.
if [ -n "${MEMEX_INSTALL_DIR:-}" ]; then
    install_dir=$MEMEX_INSTALL_DIR
elif [ -f "$script_dir/server/launcher/cli.mjs" ]; then
    install_dir=$script_dir
elif [ -f "$script_dir/../../../server/launcher/cli.mjs" ]; then
    install_dir=$(CDPATH= cd -- "$script_dir/../../.." && pwd)
else
    install_dir=/opt/memex/current
fi

say() {
    printf '%s\n' "$*"
}

die() {
    printf 'Memex installer: %s\n' "$*" >&2
    exit 1
}

usage() {
    cat <<'EOF'
Memex Self-Hosted Native Installer (no Docker)

Usage:
  install.sh [options]

Options:
  --install-dir <path>    Install/release root (default: /opt/memex/current or bundle dir)
  --home <path>           Launcher state/data home (default: /var/lib/memex)
  --env-file <path>       Environment file path (default: /etc/memex/memex.env)
  --user <name>           Linux systemd service user (default: memex)
  --release-url <url>     Release tarball URL when installing outside a bundle
  --release-sha256 <hex>  Optional SHA-256 checksum for the release tarball
  --url <origin>          Public URL of this instance (default: http://localhost:8088;
                          HTTPS unless localhost). Also MEMEX_PUBLIC_URL.
  --non-interactive       Use the existing --env-file as it is (requires it)
  --no-browser            Print the setup URL instead of opening it
  --no-start              Install and enable systemd units without starting them now
  -h, --help              Show this help
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --install-dir)
            [ "$#" -ge 2 ] || die "--install-dir requires a value"
            install_dir=$2
            shift 2
            ;;
        --home)
            [ "$#" -ge 2 ] || die "--home requires a value"
            memex_home=$2
            shift 2
            ;;
        --env-file)
            [ "$#" -ge 2 ] || die "--env-file requires a value"
            env_file=$2
            shift 2
            ;;
        --user)
            [ "$#" -ge 2 ] || die "--user requires a value"
            service_user=$2
            shift 2
            ;;
        --release-url)
            [ "$#" -ge 2 ] || die "--release-url requires a value"
            release_url=$2
            shift 2
            ;;
        --release-sha256)
            [ "$#" -ge 2 ] || die "--release-sha256 requires a value"
            release_sha256=$2
            shift 2
            ;;
        --url)
            [ "$#" -ge 2 ] || die "--url requires a value"
            public_url=$2
            shift 2
            ;;
        --non-interactive)
            non_interactive=true
            shift
            ;;
        --no-browser)
            no_browser=true
            shift
            ;;
        --no-start)
            start_services=false
            shift
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            die "Unknown option: $1 (run with --help)"
            ;;
    esac
done

as_root() {
    if [ "$(id -u)" -eq 0 ]; then
        "$@"
    elif command -v sudo >/dev/null 2>&1; then
        sudo "$@"
    else
        die "This step requires root privileges. Re-run as root or install sudo."
    fi
}

# Linux installs keep the env file root- or service-owned; macOS runs as the user.
as_install_owner() {
    if [ "$os" = "Linux" ]; then
        as_root "$@"
    else
        "$@"
    fi
}

as_service_user() {
    as_root runuser -u "$service_user" -- "$@"
}

node_major() {
    bin=$1
    "$bin" -p "process.versions.node.split('.')[0]" 2>/dev/null || printf '0'
}

find_node24() {
    if [ -n "${MEMEX_NODE_BIN:-}" ] && [ -x "$MEMEX_NODE_BIN" ]; then
        if [ "$(node_major "$MEMEX_NODE_BIN")" -ge 24 ]; then
            printf '%s' "$MEMEX_NODE_BIN"
            return 0
        fi
    fi
    if command -v node >/dev/null 2>&1; then
        found=$(command -v node)
        if [ "$(node_major "$found")" -ge 24 ]; then
            printf '%s' "$found"
            return 0
        fi
    fi
    for candidate in /opt/homebrew/opt/node@24/bin/node /usr/local/opt/node@24/bin/node /usr/bin/node; do
        if [ -x "$candidate" ] && [ "$(node_major "$candidate")" -ge 24 ]; then
            printf '%s' "$candidate"
            return 0
        fi
    done
    return 1
}

install_linux_os_prerequisites() {
    command -v apt-get >/dev/null 2>&1 || die "Linux automatic installation currently requires apt-get (Debian/Ubuntu)."

    say "Installing OS prerequisites (git, openssh-client, xz-utils, curl, ca-certificates)..."
    as_root apt-get update -qq
    as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        ca-certificates curl gnupg git openssh-client xz-utils lsb-release

    # Configure the official PGDG apt repository for pinned pgBackRest.
    # shellcheck disable=SC1091
    codename=$(. /etc/os-release 2>/dev/null && printf '%s' "${VERSION_CODENAME:-}")
    if [ -z "$codename" ] && command -v lsb_release >/dev/null 2>&1; then
        codename=$(lsb_release -cs)
    fi
    [ -n "$codename" ] || die "Could not determine Debian/Ubuntu release codename for PGDG apt repository."

    say "Configuring official PGDG apt repository for pgBackRest ${pgbackrest_version}..."
    as_root install -d /usr/share/postgresql-common/pgdg
    as_root curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
        -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
    pgdg_list="deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt ${codename}-pgdg main"
    printf '%s\n' "$pgdg_list" | as_root tee /etc/apt/sources.list.d/pgdg.list >/dev/null
    as_root apt-get update -qq

    say "Installing pinned pgBackRest (${pgbackrest_version})..."
    as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        "pgbackrest=${pgbackrest_version}-1.pgdg*"
}

ensure_node24() {
    if node_bin=$(find_node24); then
        say "Using Node.js $("$node_bin" -v) at $node_bin"
        return 0
    fi

    case "$os" in
        Linux)
            command -v apt-get >/dev/null 2>&1 || die "Node.js 24+ is required. Install Node.js 24 and re-run."
            say "Installing Node.js 24 from NodeSource..."
            tmp_nodesource=$(mktemp)
            trap 'rm -f "$tmp_nodesource"' EXIT INT TERM
            curl -fsSL https://deb.nodesource.com/setup_24.x -o "$tmp_nodesource"
            as_root sh "$tmp_nodesource"
            rm -f "$tmp_nodesource"
            as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends nodejs
            ;;
        Darwin)
            if command -v brew >/dev/null 2>&1; then
                say "Installing Node.js 24 via Homebrew..."
                brew install node@24
            else
                die "Node.js 24+ is required on macOS. Install it via Homebrew (brew install node@24) or https://nodejs.org and re-run."
            fi
            ;;
        *)
            die "Unsupported operating system: $os (macOS arm64 and Linux x64/arm64 are supported)."
            ;;
    esac

    node_bin=$(find_node24) || die "Node.js 24+ was installed but could not be found on PATH."
    say "Using Node.js $("$node_bin" -v) at $node_bin"
}

fetch_release_if_needed() {
    if [ -f "$install_dir/server/launcher/cli.mjs" ]; then
        say "Using Memex release at $install_dir"
        return 0
    fi

    [ -n "$release_url" ] || die "No local release found at $install_dir and MEMEX_RELEASE_URL is empty."
    command -v curl >/dev/null 2>&1 || die "curl is required to download the Memex release."
    command -v tar >/dev/null 2>&1 || die "tar is required to unpack the Memex release."

    tmp_release_dir=$(mktemp -d)
    trap 'rm -rf "$tmp_release_dir"' EXIT INT TERM
    archive_path="$tmp_release_dir/memex-self-hosted.tar.gz"

    say "Downloading Memex release from $release_url..."
    curl -fSL "$release_url" -o "$archive_path"

    if [ -n "$release_sha256" ]; then
        if command -v sha256sum >/dev/null 2>&1; then
            actual_sha=$(sha256sum "$archive_path" | awk '{print $1}')
        elif command -v shasum >/dev/null 2>&1; then
            actual_sha=$(shasum -a 256 "$archive_path" | awk '{print $1}')
        else
            die "sha256sum or shasum is required to verify MEMEX_RELEASE_SHA256."
        fi
        [ "$actual_sha" = "$release_sha256" ] || die "Release checksum mismatch (expected $release_sha256, got $actual_sha)."
    fi

    extract_dir="$tmp_release_dir/extracted"
    mkdir -p "$extract_dir"
    tar -xzf "$archive_path" -C "$extract_dir"

    if [ -f "$extract_dir/server/launcher/cli.mjs" ]; then
        unpacked_root=$extract_dir
    else
        unpacked_root=
        for candidate in "$extract_dir"/*; do
            if [ -f "$candidate/server/launcher/cli.mjs" ]; then
                unpacked_root=$candidate
                break
            fi
        done
        [ -n "$unpacked_root" ] || die "Downloaded release archive does not contain server/launcher/cli.mjs."
    fi

    release_parent=$(dirname "$install_dir")
    stamp=$(date -u +%Y%m%d%H%M%S)
    release_target="${release_parent}/releases/${stamp}"
    as_root mkdir -p "$release_target"
    as_root cp -R "$unpacked_root/." "$release_target/"
    as_root ln -sfn "$release_target" "$install_dir"
    rm -rf "$tmp_release_dir"
    say "Installed Memex release to $release_target (linked at $install_dir)"
}

ensure_service_user_and_dirs() {
    env_dir=$(dirname "$env_file")
    if [ "$os" = "Linux" ]; then
        if ! id "$service_user" >/dev/null 2>&1; then
            say "Creating system user '$service_user'..."
            as_root useradd --system --home-dir "$memex_home" --shell /usr/sbin/nologin --create-home "$service_user"
        fi
        service_uid=$(id -u "$service_user")
        service_gid=$(id -g "$service_user")
        as_root install -d -m 0750 -o "$service_uid" -g "$service_gid" "$memex_home"
        as_root install -d -m 0750 -o "$service_uid" -g "$service_gid" "$env_dir"
    else
        service_uid=$(id -u)
        service_gid=$(id -g)
        mkdir -p "$memex_home" "$env_dir"
    fi
}

# The service user owns the folders below, also while an older version runs.
# What root changes there by name can be a link to a file outside of them.
claim_env_file() {
    if as_root test -f "$env_file"; then
        as_root chown -h "${service_uid}:${service_gid}" "$env_file"
        as_service_user chmod 0600 "$env_file"
    fi
}

configure_instance() {
    if [ "$non_interactive" = "true" ]; then
        as_install_owner test -f "$env_file" || die "--non-interactive requires an existing env file at $env_file."
        say "Using existing configuration at $env_file (--non-interactive)."
        return 0
    fi

    # A re-run keeps the configuration unless a new URL is given.
    if [ -z "$public_url" ] && as_install_owner test -f "$env_file" && as_install_owner grep -q '^JWT_SECRET=.' "$env_file"; then
        say "Using existing configuration at $env_file."
        return 0
    fi

    configure_entry="$install_dir/client/touchpoints/self-hosting/setup/configure.mjs"
    [ -f "$configure_entry" ] || die "configure.mjs not found under $install_dir."

    if [ -f "$install_dir/release.env" ]; then
        set -a
        # shellcheck disable=SC1090
        . "$install_dir/release.env"
        set +a
    fi

    say "Writing Memex configuration to $env_file..."
    if [ "$os" = "Linux" ]; then
        as_root mkdir -p "$install_dir/secrets"
        as_service_user env \
            MEMEX_HOST_UID="$service_uid" \
            MEMEX_HOST_GID="$service_gid" \
            ${MEMEX_SERVER_VERSION:+MEMEX_SERVER_VERSION="$MEMEX_SERVER_VERSION"} \
            ${MEMEX_MIN_EXTENSION_VERSION:+MEMEX_MIN_EXTENSION_VERSION="$MEMEX_MIN_EXTENSION_VERSION"} \
            ${MEMEX_MAX_EXTENSION_VERSION:+MEMEX_MAX_EXTENSION_VERSION="$MEMEX_MAX_EXTENSION_VERSION"} \
            ${MEMEX_RECOMMENDED_EXTENSION_VERSION:+MEMEX_RECOMMENDED_EXTENSION_VERSION="$MEMEX_RECOMMENDED_EXTENSION_VERSION"} \
            ${MEMEX_SCHEMA_VERSION:+MEMEX_SCHEMA_VERSION="$MEMEX_SCHEMA_VERSION"} \
            ${MEMEX_RELEASE_MANIFEST_URL:+MEMEX_RELEASE_MANIFEST_URL="$MEMEX_RELEASE_MANIFEST_URL"} \
            ${MEMEX_RELEASE_KEY_ID:+MEMEX_RELEASE_KEY_ID="$MEMEX_RELEASE_KEY_ID"} \
            "$node_bin" "$configure_entry" \
                --env-path "$env_file" \
                --home "$memex_home" \
                --install-root "$install_dir" \
                ${public_url:+--url "$public_url"}
    else
        MEMEX_HOST_UID="$service_uid" \
        MEMEX_HOST_GID="$service_gid" \
            "$node_bin" "$configure_entry" \
                --env-path "$env_file" \
                --home "$memex_home" \
                --install-root "$install_dir" \
                ${public_url:+--url "$public_url"}
    fi
}

read_public_origin() {
    as_install_owner sed -n 's/^MEMEX_PUBLIC_ORIGIN=//p' "$env_file" | tr -d '"' | tail -n 1
}

open_setup_page() {
    origin=$(read_public_origin)
    [ -n "$origin" ] || die "MEMEX_PUBLIC_ORIGIN is missing from $env_file."
    setup_url="$origin/get-started"
    say ""
    say "Memex is running."
    say ""
    say "Next steps:"
    say "1. Complete setup: $setup_url"
    say "2. Install the Memex extension and open $origin/auth"
    if [ "$no_browser" = "true" ]; then
        return 0
    fi
    if [ "$os" = "Darwin" ]; then
        open "$setup_url" >/dev/null 2>&1 || true
    elif command -v xdg-open >/dev/null 2>&1 && [ -n "${DISPLAY:-}" ]; then
        xdg-open "$setup_url" >/dev/null 2>&1 || true
    fi
}

main() {
    say "Memex Self-Hosted Native Installer (${os}/${arch})"
    case "$os" in
        Linux)
            install_linux_os_prerequisites
            ;;
        Darwin)
            command -v git >/dev/null 2>&1 || die "git is required on macOS (install Xcode Command Line Tools)."
            command -v ssh >/dev/null 2>&1 || die "openssh-client (ssh) is required on macOS."
            ;;
        *)
            die "Unsupported operating system: $os"
            ;;
    esac

    ensure_node24
    fetch_release_if_needed
    ensure_service_user_and_dirs

    launcher_cli="$install_dir/server/launcher/cli.mjs"
    [ -f "$launcher_cli" ] || die "Launcher CLI missing at $launcher_cli."

    say "Installing pinned Memex runtime binaries via native launcher..."
    if [ "$os" = "Linux" ]; then
        as_root "$node_bin" "$launcher_cli" install all \
            --mode self-hosted \
            --home "$memex_home" \
            --repo-root "$install_dir"
        as_root chown -R "${service_uid}:${service_gid}" "$memex_home"
        claim_env_file
    else
        "$node_bin" "$launcher_cli" install all \
            --mode self-hosted \
            --home "$memex_home" \
            --repo-root "$install_dir"
    fi

    configure_instance

    say "Preparing PostgreSQL cluster and running migrations..."
    if [ "$os" = "Linux" ]; then
        # Postgres refuses to run initdb/postgres as root; run prepare as the service user.
        as_root su -s /bin/sh "$service_user" -c \
            "\"$node_bin\" \"$launcher_cli\" prepare --mode self-hosted --skip-seed --env-file \"$env_file\" --home \"$memex_home\" --repo-root \"$install_dir\""
    else
        "$node_bin" "$launcher_cli" prepare \
            --mode self-hosted \
            --skip-seed \
            --env-file "$env_file" \
            --home "$memex_home" \
            --repo-root "$install_dir"
    fi

    if [ "$os" = "Linux" ]; then
        say "Installing and enabling systemd units..."
        if [ "$start_services" = "true" ]; then
            as_root "$node_bin" "$launcher_cli" systemd install \
                --mode self-hosted \
                --env-file "$env_file" \
                --home "$memex_home" \
                --repo-root "$install_dir" \
                --node-bin "$node_bin" \
                --user "$service_user" \
                --start
        else
            as_root "$node_bin" "$launcher_cli" systemd install \
                --mode self-hosted \
                --env-file "$env_file" \
                --home "$memex_home" \
                --repo-root "$install_dir" \
                --node-bin "$node_bin" \
                --user "$service_user"
        fi
        say "Memex is installed under systemd (target: memex.target)."
        say "Inspect status with: systemctl status memex.target"
    elif [ "$start_services" = "true" ]; then
        say "Starting Memex services..."
        "$node_bin" "$launcher_cli" start all \
            --mode self-hosted \
            --env-file "$env_file" \
            --home "$memex_home" \
            --repo-root "$install_dir"
    fi

    if [ "$start_services" = "false" ]; then
        say "Memex is configured at $env_file. Start it with: memex start"
        return 0
    fi

    say "Waiting for Memex to be ready..."
    as_install_owner "$node_bin" "$launcher_cli" wait-ready core \
        --mode self-hosted \
        --env-file "$env_file" \
        --home "$memex_home" \
        --repo-root "$install_dir"
    open_setup_page
}

main "$@"
