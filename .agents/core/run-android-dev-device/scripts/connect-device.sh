#!/usr/bin/env bash
set -euo pipefail

DEV_PACKAGE="garden.memex.mobile.dev"
DEV_CLIENT_LINK='exp+mobile-app://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081'
MEMEX_CLIENT_LINK='memex://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081'
REVERSE_PORTS="3002 54321 8080 8081 18083 18084"

usage() {
    cat <<'USAGE'
Usage: connect-device.sh [ANDROID_SERIAL]

Select one ready Android device or emulator, verify the Memex development
package, add local ADB reverse routes, and open the Expo dev client at Metro.

With no serial, exactly one ready device or emulator must be connected.
USAGE
}

fail() {
    printf 'Error: %s\n' "$*" >&2
    exit 1
}

if [ "$#" -gt 1 ]; then
    usage >&2
    exit 2
fi

if [ "$#" -eq 1 ]; then
    case "$1" in
        --help|-h)
            usage
            exit 0
            ;;
        -*)
            usage >&2
            exit 2
            ;;
    esac
fi

ADB_BIN="$(command -v adb || true)"
[ -n "$ADB_BIN" ] || fail "adb is not installed or is not on PATH."

device_listing="$($ADB_BIN devices -l 2>&1)" || fail "adb could not list devices:\n$device_listing"
ready_serials="$(printf '%s\n' "$device_listing" | awk 'NR > 1 && $2 == "device" { print $1 }')"
ready_count="$(printf '%s\n' "$ready_serials" | awk 'NF { count += 1 } END { print count + 0 }')"

if [ "$#" -eq 1 ]; then
    serial="$1"
    if ! printf '%s\n' "$ready_serials" | awk -v requested="$serial" '$1 == requested { found = 1 } END { exit found ? 0 : 1 }'; then
        fail "serial '$serial' is not a ready device. Connected devices:\n$device_listing"
    fi
else
    case "$ready_count" in
        0)
            fail "no ready Android device or emulator is connected. Connected devices:\n$device_listing"
            ;;
        1)
            serial="$ready_serials"
            ;;
        *)
            fail "multiple ready Android devices are connected; pass one serial. Connected devices:\n$device_listing"
            ;;
    esac
fi

package_path="$($ADB_BIN -s "$serial" shell pm path "$DEV_PACKAGE" 2>/dev/null | tr -d '\r' || true)"
case "$package_path" in
    package:*)
        printf 'Using ready device: %s\n' "$serial"
        printf 'Verified installed package: %s\n' "$DEV_PACKAGE"
        ;;
    *)
        fail "$DEV_PACKAGE is not installed on '$serial'. Build/install the debug app first; production package data is out of scope."
        ;;
esac

NC_BIN="$(command -v nc || true)"
if [ -z "$NC_BIN" ]; then
    printf 'Warning: nc is not available; host port checks were skipped.\n' >&2
fi

for port in $REVERSE_PORTS; do
    if [ -n "$NC_BIN" ] && ! "$NC_BIN" -z -w 1 127.0.0.1 "$port" >/dev/null 2>&1; then
        printf 'Warning: no host listener detected on 127.0.0.1:%s; adding the reverse route anyway.\n' "$port" >&2
    fi

    if ! "$ADB_BIN" -s "$serial" reverse "tcp:$port" "tcp:$port" >/dev/null; then
        fail "could not add ADB reverse route for tcp:$port."
    fi
    printf 'Added ADB reverse route: tcp:%s -> tcp:%s\n' "$port" "$port"
done

open_link() {
    link="$1"
    launch_output="$($ADB_BIN -s "$serial" shell am start -a android.intent.action.VIEW -d "$link" -p "$DEV_PACKAGE" 2>&1 || true)"
    case "$launch_output" in
        *"Error:"*|*"unable to resolve"*|*"No Activity found"*)
            return 1
            ;;
        *)
            printf '%s\n' "$launch_output"
            return 0
            ;;
    esac
}

if open_link "$DEV_CLIENT_LINK"; then
    printf 'Opened the Expo dev client with the exp+mobile-app scheme.\n'
elif open_link "$MEMEX_CLIENT_LINK"; then
    printf 'Opened the Expo dev client with the memex scheme.\n'
else
    fail "could not open the Expo dev client deep link on '$serial'."
fi
