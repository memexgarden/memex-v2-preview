# Linux VPS / Home Server installation (native `systemd`)

Use the selected release bundle and its native installer. The supported V1 target is an `amd64` or `arm64` Debian/Ubuntu Linux VPS or home server with `systemd` — no container runtime is required. The retained macOS launcher is not a supported V1 deployment target.

## 1. Preflight the host

Inspect without changing the machine:

```bash
uname -s
uname -m
systemctl --version
node -v || true
```

Also establish free disk capacity, whether ports 80/443 are already occupied, DNS control, firewall/router reachability, and where durable instance data (`/var/lib/memex` by default) and off-platform backups will live. Use numeric sizing from the current release documentation if present; otherwise do not invent a minimum.

Explain that `install.sh` installs OS prerequisites (Node 24 and PGDG-pinned `pgbackrest`), downloads pinned runtime binaries via `server/launcher/`, installs frozen production `node_modules`, and writes `systemd` units (`memex.target`). Ask for explicit consent before running it because it changes the host and requires root/`sudo`.

## 2. Run the install command

For a fork, copy the freshly built bundle to a new directory on the host.
Check that it contains `server/launcher/cli.mjs` and `release.env` before
running its `./install.sh --url <origin>` from that directory. Keep the
installed directory in place. Never use the download command for a fork.

For an official installation run this command on the host:

```bash
curl -fsSL https://github.com/memexgarden/memex/releases/latest/download/install.sh | sh -s -- --url https://memex.example.com
```

It downloads the latest release from GitHub and installs it at `/opt/memex/current`.

It asks no questions. It generates the secrets, writes `/etc/memex/memex.env` and the state files with restricted permissions, prepares Postgres and Qdrant via `server/launcher/`, runs migrations, installs and starts the `systemd` units (`memex.target`), waits until the instance is ready, and prints `${PUBLIC_ORIGIN}/get-started`.

The backup recovery key is in `/var/lib/memex/state/backup-recovery-key` (under `--home` when that is set). The installer does not display it; direct the user to store a copy off the server without copying it into chat.

## 3. Finish setup in the instance

Open `${PUBLIC_ORIGIN}/get-started` right after the install: until an admin exists, the first person who opens the instance can claim it. Guide the user through:

- **Admin account:** the email and password of the first administrator.
- **AI search, content types, sign-up providers:** the optional OpenRouter key, the social provider key, and Google, GitHub, or X sign-up credentials. Saving them restarts the services.

Storage (local disk or S3-compatible), and other instance settings, are in Settings after sign-in. Backups start daily and keep 7 copies.

For the default public deployment, DNS must point the chosen hostname to the host and TCP 80/443 must reach Caddy. Only Caddy is public. For a local-only instance, an HTTP localhost origin is allowed, but a remote browser or extension must still be able to reach it.

## 4. Verify and onboard

Use the bundled operator command for status and readiness:

```bash
/opt/memex/current/bin/memex status
/opt/memex/current/bin/memex ready
```

For an install from a copied bundle, run `bin/memex` from that bundle's root. The public checks are `${PUBLIC_ORIGIN}/.well-known/mem` and `${PUBLIC_ORIGIN}/readyz`; discovery must report the configured origin.

Open the public origin in the in-app browser, let the user sign in, and begin Memex client onboarding. Continue to `${PUBLIC_ORIGIN}/auth/extension-pairing` when prompted to connect the extension.
