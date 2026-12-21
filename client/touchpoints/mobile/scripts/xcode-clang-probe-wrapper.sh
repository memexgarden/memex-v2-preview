#!/usr/bin/env bash
set -euo pipefail

real_clang="/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/clang"

is_probe=false
has_verbose=false
has_preprocess=false
has_macros=false
for arg in "$@"; do
    case "$arg" in
        -v) has_verbose=true ;;
        -E) has_preprocess=true ;;
        -dM) has_macros=true ;;
    esac
done

if [[ "$has_verbose" == "true" && "$has_preprocess" == "true" && "$has_macros" == "true" ]]; then
    is_probe=true
fi

if [[ "$is_probe" == "true" ]]; then
    exec "$real_clang" "$@" 2>/dev/null
fi

exec "$real_clang" "$@"
