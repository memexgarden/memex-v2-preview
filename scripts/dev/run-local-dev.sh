#!/usr/bin/env bash

set -euo pipefail

export NVM_DIR="$HOME/.nvm"
unset npm_config_prefix NPM_CONFIG_PREFIX
# shellcheck source=/dev/null
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh" # This loads nvm

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd -- "${script_dir}/../.." && pwd)"

cd "${repo_root}"

log() {
    printf '[dev] %s\n' "$1"
}

fail() {
    printf '[dev] %s\n' "$1" >&2
    exit 1
}

load_required_node_version() {
    local required_node_version
    required_node_version="$(tr -d '[:space:]' < .nvmrc)"

    if [[ -z "${required_node_version}" ]]; then
        fail 'The repository .nvmrc file is empty.'
    fi

    if [[ -n "${NVM_DIR:-}" && -s "${NVM_DIR}/nvm.sh" ]]; then
        # nvm is a shell function, so its initialization script must be sourced.
        # shellcheck source=/dev/null
        source "${NVM_DIR}/nvm.sh"
    elif [[ -s "${HOME}/.nvm/nvm.sh" ]]; then
        # shellcheck source=/dev/null
        source "${HOME}/.nvm/nvm.sh"
    fi

    if command -v nvm >/dev/null 2>&1; then
        if ! nvm use "${required_node_version}"; then
            log "Installing Node ${required_node_version}."
            nvm install "${required_node_version}"
            nvm use "${required_node_version}"
        fi
        return
    fi

    local current_node_major
    current_node_major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)"
    if [[ "${current_node_major}" != '24' ]]; then
        fail "Node ${required_node_version} is required. Install nvm or select Node 24 before running pnpm run dev."
    fi
}

require_command() {
    local command_name="$1"
    if ! command -v "${command_name}" >/dev/null 2>&1; then
        fail "Required command '${command_name}' is not installed or is not on PATH."
    fi
}

load_required_node_version
require_command pnpm

if [[ "${1:-}" == --worktree ]]; then
    # Keep hosted database, service, and launcher overrides out of the preview.
    # memex-preview runs the frozen install in this clean environment.
    exec env -i HOME="$HOME" PATH="$PATH" USER="${USER:-}" TMPDIR="${TMPDIR:-/tmp}" \
        pnpm_config_prefer_offline=true \
        LANG="${LANG:-en_US.UTF-8}" TERM="${TERM:-dumb}" \
        ${MEMEX_DEV_KEEP_AFTER_SESSION:+MEMEX_DEV_KEEP_AFTER_SESSION="$MEMEX_DEV_KEEP_AFTER_SESSION"} \
        ${MEMEX_IDLE_SLEEP_MINUTES:+MEMEX_IDLE_SLEEP_MINUTES="$MEMEX_IDLE_SLEEP_MINUTES"} \
        ${MEMEX_REALTIME_IDLE_SLEEP_MINUTES:+MEMEX_REALTIME_IDLE_SLEEP_MINUTES="$MEMEX_REALTIME_IDLE_SLEEP_MINUTES"} \
        node scripts/dev/memex-preview.mjs
fi

log 'Installing monorepo dependencies.'
pnpm install --prefer-offline

log 'Starting the local backend.'
node server/launcher/cli.mjs up

log 'Starting the web, extension, and local backend watchers.'
exec node scripts/dev/run-local-dev-processes.mjs
