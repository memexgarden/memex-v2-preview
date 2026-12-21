#!/bin/sh
set -eu

_memex_exec_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
_memex_exec_cli="$_memex_exec_dir/cli.mjs"

_memex_exec_node="${MEMEX_NODE_BIN:-}"
_memex_exec_prev=""
for _memex_exec_arg in "$@"; do
    if [ "$_memex_exec_prev" = "--node-bin" ]; then
        _memex_exec_node="$_memex_exec_arg"
        _memex_exec_prev=""
        continue
    fi
    case "$_memex_exec_arg" in
        --node-bin=*)
            _memex_exec_node="${_memex_exec_arg#--node-bin=}"
            ;;
        --node-bin)
            _memex_exec_prev="--node-bin"
            ;;
    esac
done
if [ -z "$_memex_exec_node" ]; then
    _memex_exec_node="node"
fi

# Preserve real stdout on fd 8 while reading the POSIX exec plan from fd 9.
# Fds 3..7 stay untouched so systemd socket activation (LISTEN_FDS) passes through.
exec 8>&1
_memex_exec_rc=0
_memex_exec_plan=$("$_memex_exec_node" "$_memex_exec_cli" exec --exec-plan-fd 9 --exec-pid "$$" "$@" 9>&1 1>&8 8>&-) || _memex_exec_rc=$?
exec 8>&-

if [ "$_memex_exec_rc" -ne 0 ]; then
    exit "$_memex_exec_rc"
fi
if [ -z "$_memex_exec_plan" ]; then
    printf '%s\n' '[launcher] Refusing to exec: launcher produced an empty exec plan.' >&2
    exit 1
fi

eval "$_memex_exec_plan"
