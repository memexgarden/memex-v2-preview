#!/bin/sh
set -eu

bundle_url=${MEMEX_BUNDLE_URL:-}
bundle_sha256=${MEMEX_BUNDLE_SHA256:-}
install_root=${MEMEX_INSTALL_ROOT:-"$HOME/.memex-self-hosted"}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --bundle-url) bundle_url=$2; shift 2 ;;
        --sha256) bundle_sha256=$2; shift 2 ;;
        --install-root) install_root=$2; shift 2 ;;
        *) echo "Unknown option: $1" >&2; exit 64 ;;
    esac
done

[ -n "$bundle_url" ] || { echo "--bundle-url is required" >&2; exit 64; }
[ -n "$bundle_sha256" ] || { echo "--sha256 is required" >&2; exit 64; }
[ ! -e "$install_root/.env" ] || {
    echo "Memex is already installed at $install_root. Use its admin update screen." >&2
    exit 1
}

temporary=$(mktemp -d)
trap 'rm -rf "$temporary"' EXIT INT TERM
curl -fL "$bundle_url" -o "$temporary/bundle.tar.gz"
actual=$(openssl dgst -sha256 "$temporary/bundle.tar.gz" | awk '{print $NF}')
[ "$actual" = "$bundle_sha256" ] || {
    echo "Installer checksum mismatch" >&2
    exit 1
}
mkdir -p "$temporary/extracted"
tar -xzf "$temporary/bundle.tar.gz" -C "$temporary/extracted"
[ -d "$temporary/extracted/bundle" ] || {
    echo "Installer bundle is malformed" >&2
    exit 1
}
mkdir -p "$(dirname "$install_root")"
if [ -e "$install_root" ] || [ -L "$install_root" ]; then
    rmdir "$install_root" || {
        echo "Choose an empty Memex installation directory." >&2
        exit 1
    }
fi
mv "$temporary/extracted/bundle" "$install_root"
exec "$install_root/install.sh"
