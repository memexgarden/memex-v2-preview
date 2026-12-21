# Memex self-hosting release specification

Status: implementation release candidate; not yet a public production release.

This guide describes the self-hosted runtime, installation and release
procedure. See the [installation guide](../../../.agents/core/deployment/install-memex.md)
for steps specific to the source and hosting provider.

Self-hosting is free by default. A non-developer can install the maintained
Memex stack on a Linux server or Railway without Docker and use the official
Chrome Web Store extension. Every environment
(local development, Linux VPS via `systemd`, and Railway via
Railpack) runs the exact same programs, pinned binary versions, scripts, and
configurations through `server/launcher/`; only the process-keeping layer
differs. Memex application behavior ships as maintained Node 24
bundles and web assets, with production `node_modules` installed on the target
from the pinned frozen lockfile. The existing macOS launcher is retained as
future local-hosting work, not as part of the V1 support or release contract.

## Resolved product decisions

- Ship one official Chrome Web Store extension. Do not create customer-specific
  extension builds.
- Let the extension select hosted Memex or any validated self-hosted instance.
- Request optional host permissions for exact origins learned from signed-in
  instance discovery. Keep `<all_urls>` optional rather than granting arbitrary
  backend access at install time.
- Do not use `externally_connectable` for pairing. Do not make
  `chrome.identity` or `chrome.scripting` part of the self-hosted auth flow.
- Use a deliberate Connect button on an instance-owned pairing page, an
  isolated-world content-script bridge, pending local state, and a server-side
  one-time code exchange.
- Standardize hosted, self-hosted, and local-development clients on a
  path-routed public origin. The former API, image, media, transcription, and
  viewer-proxy service subdomains are unsupported; no compatibility aliases or
  client fallback paths remain.
- Require ordinary DNS and HTTPS as the default server deployment. Cloudflare
  Tunnel, Tailscale Funnel, and similar products are optional networking
  choices, not Memex dependencies.
- Package the dashboard, auth, pairing, and admin web routes inside the
  self-hosted stack.
- Keep the infrastructure open and Memex application behavior closed.
- Run the exact same programs, pinned binary versions, scripts, and configs
  locally, on Linux VPSs (`systemd`), and on Railway (Railpack) via
  `server/launcher/` — with no Docker dependency anywhere.
- Install production `node_modules` on the target host from the pinned
  lockfiles (`pnpm install --frozen-lockfile --prod`), matching Railway builds,
  rather than shipping platform-specific `node_modules` inside release tarballs.
- Support local disk and S3-compatible storage in V1 through VersityGW.
- Treat obfuscation as reverse-engineering friction, not cryptographic secrecy.
- Defer cross-instance collaboration until the single-instance product is
  stable.

## Product boundary

### Supported V1 environments

- A small `amd64` or `arm64` Debian/Ubuntu Linux VPS/home server with `systemd`
  (no Docker required).
- Direct public ports 80/443 with a domain, or a user-operated tunnel that
  forwards one HTTPS origin to those ports.
- Railway, using the packaged Railpack IaC adapter (`railway/railway.ts`) and a
  custom HTTPS domain. Railway terminates public TLS and forwards only the
  Caddy edge proxy on port 8080.

The existing macOS launcher is not a supported V1 deployment target and is not
a release gate. It may become a separately supported local-hosting path later.

### User success path

1. The user receives the official installer or bootstrap link.
2. The installer installs OS prerequisites (Node 24 and PGDG-pinned
   `pgbackrest`), pinned runtime binaries, and frozen production
   `node_modules`. If it must download a release archive, it verifies the
   checksum when `--release-sha256` or `MEMEX_RELEASE_SHA256` supplies one.
3. The installer generates secrets and `/etc/memex/memex.env` for the URL
   given with `--url`, prepares the database, runs migrations, installs and
   starts `systemd` units (`memex.target`), waits for readiness, and opens or
   prints `<url>/get-started`.
4. The first person on `/get-started` creates the admin account (email and
   password), then chooses sign-up providers, AI, and social content settings.
5. The user points DNS at the server. Caddy obtains and renews TLS certificates.
6. The user adds the instance in the normal extension, grants its exact origin,
   signs in on the instance, and clicks Connect extension.
7. Updates are offered when a newer signed release exists.

### V1 non-goals

- No monorepo clone, source build, manual `.env` editing, or custom extension is
  required for an end user.
- No Docker or Kubernetes requirement.
- No Cloudflare account or Cloudflare runtime dependency.
- No database administration UI in the stack.
- No arbitrary third-party server plugins in the supported product stack.
- No compatibility promise for user-modified release bundles or unit files.
- No macOS local-hosting support commitment in V1.
- No cross-instance identity, search, sharing, or collaboration in V1.

## Public URL contract

The canonical origin is `https://memex.example.com`. All browser-visible
services live under it:

```text
https://memex.example.com/
https://memex.example.com/dashboard
https://memex.example.com/auth
https://memex.example.com/auth/extension-pairing
https://memex.example.com/admin
https://memex.example.com/api/*
https://memex.example.com/api/v1/functions/*
https://memex.example.com/api/v1/auth/*
https://memex.example.com/api/v1/rest/*
https://memex.example.com/api/v1/realtime/*
https://memex.example.com/api/v1/storage/*
https://memex.example.com/media/*
https://memex.example.com/api/provider/*
https://memex.example.com/api/transcription/*
https://memex.example.com/api/proxy?url=*
https://memex.example.com/.well-known/mem
```

The single-origin shape removes per-service CORS, cookie, extension permission,
and DNS setup branches. Discovery advertises every typed service URL, but V1
requires each URL to resolve to this canonical origin and path contract.

Hosted Memex uses the same Node-owned contract. Cloudflare forwards dynamic
requests without rewriting them, while the Node gateway owns API, Functions,
Auth, REST, Realtime, Storage, media, viewer-proxy, discovery, and runtime
dispatch. Local and self-hosted deployments use the same gateway behavior.

### DNS and TLS

The default deployment requires:

1. An `A` and/or `AAAA` record for the chosen hostname pointing to the server.
2. TCP ports 80 and 443 forwarded to the machine when it sits behind a router.
3. No proxy in front of Caddy unless the operator deliberately chooses one.

Caddy is the only public-facing process. It terminates TLS and forwards
requests unchanged to the Memex server. The Node gateway routes the API and
Memex paths internally. The rest-gateway, Postgres, VersityGW, Storage
gateway, workers, and application runtimes bind only to loopback (or private
Railway `.railway.internal` addresses on Railway).

On Railway, the same Caddyfile forwards to the environment-selected Memex
server upstream. Railway owns the public domain/TLS attachment, while Node
continues to own the shared path policy.

For a local-only instance, `http://localhost` is accepted by runtime validation.
Remote extension use still requires network reachability from the browser. A
tunnel may provide that reachability, but Memex neither provisions nor depends
on a specific tunnel vendor.

## Runtime architecture

```mermaid
flowchart LR
    Browser["Web app / mobile web view"] --> Caddy["Caddy: one public origin"]
    Extension["Official Chrome extension"] --> Caddy
    Caddy --> Server["Memex server"]
    Server --> Gateway["Memex rest-gateway (Caddy)"]
    Server --> Provider["Provider runtime (optional)"]
    Server --> Postgres["PostgreSQL 17"]
    Server --> Storage["Memex storage gateway"]
    Storage --> VersityGW["VersityGW (POSIX or external S3)"]
    Server --> Workers["Background jobs and media API"]
    Gateway --> Auth["Memex Auth"]
    Gateway --> Rest["PostgREST / Realtime / Storage"]
    Ops["Operations runner"] --> Launcher["server/launcher + systemd / Railway API"]
    Ops --> Postgres
```

### Infrastructure layer

`server/launcher/` is the single source of truth for every service, pinned
binary version, script, and configuration. Hosted Railway services (via
Railpack), self-hosted Linux VPS installs (`systemd` units generated by
`server/launcher/systemd.mjs`), and local development (`pnpm dev` /
`.cache/native-backend`) all run the exact same programs:

- `postgres`: pinned PostgreSQL 17 with `pgvector`, `pg_cron`, `pg_repack`,
  and `wal2json` (plus `pgbackrest` 2.60.1 from the official PGDG apt repo on
  Linux VPSs and Railway). Runs with `wal_level=logical`, `pg_cron` preloaded,
  and `cron.database_name=postgres`.
- `realtime`: pinned Realtime runtime. Connects as `memex_realtime`,
  creates `_realtime` and `realtime` schemas and API roles, and applies its
  migrations.
- `migrate`: applies `server/database/migrations` after Realtime is healthy,
  then grants `memex_auth_service` and `authenticator` their logins
  (`MEMEX_AUTH_DATABASE_PASSWORD`, `MEMEX_REST_DATABASE_PASSWORD`).
- `postgrest`: pinned PostgREST binary logged in as `authenticator`, exposing
  the `public` schema.
- `object-storage`: pinned VersityGW binary providing a uniform S3-compatible
  endpoint backed by either a local POSIX directory (`posix`) or an external
  S3 bucket (`s3`). On Railway, VersityGW automatically detects Railway bucket
  variables when explicit `MEMEX_OBJECT_STORAGE_S3_*` settings are not set,
  and binds dual-stack IPv6/IPv4 for `.railway.internal`.
- `core` (one always-on Node process hosting `auth`, `storage-gateway`,
  `functions-always-on`, `functions-serverless`, and `server` on their existing
  ports, with lazy module/function loading), `workers` (with pinned `ffmpeg`),
  `provider-runtime`, `gateway` (Caddy), `qdrant`, `ops`, and `public-proxy`
  (Railway Caddy edge).

The storage gateway reaches VersityGW (or an external S3 store directly)
through `MEMEX_S3_ENDPOINT`, `MEMEX_S3_REGION`, `MEMEX_S3_BUCKET`,
`MEMEX_S3_ACCESS_KEY_ID`, `MEMEX_S3_SECRET_ACCESS_KEY`, and
`MEMEX_S3_FORCE_PATH_STYLE`.

A database of an earlier stack release is not converted in place: the
migration runner refuses a database migrated before the 2026-11-27 baseline.
Such an installation moves by building a new database from the migrations and
copying its data (or migrating from an older self-hosted install via
`server/launcher/migrate-from-compose.mjs`).

When an update takes a pre-update backup, the operations runner saves an
encrypted archive under its state directory for manual recovery.

On Railway, the separate `migrate` service runs launcher `prepare` to apply
migrations and provision database logins. A migration error fails its
deployment. It performs neither a backup nor an automatic restore.

Point-in-time recovery uses `pgbackrest` (`2.60.1-1.pgdg*` from the PGDG apt
repository, identical on VPSs and Railway) managed by
`server/launcher/backup.mjs`. Set `MEMEX_PITR_MODE=archive` with an S3
repository (`MEMEX_PITR_S3_ENDPOINT`, `PGBACKREST_REPO1_S3_*`) to archive WAL
continuously and take weekly full backups;
`MEMEX_PITR_MODE=restore` starts a restored cluster as a standby.

### Closed Memex runtime bundle

`scripts/build-tools/build-self-hosted-runtime.mjs` packages the production
Node 24 bundles and app-only web bundle into the release tarball, launched via
`server/launcher/cli.mjs` across these services:

- `server`: public Memex HTTP server and static web app.
- `migrate`: schema migrations.
- `workers`: background jobs, transcription, and image conversion (using
  pinned `ffmpeg`) in one always-on Node process.
- `provider-runtime`: local/provider CLI execution.

Production `node_modules` are not shipped per platform inside the release
tarball. Instead, `install.sh` / `server/launcher/installer.mjs` installs them
on the target from the shipped pinned lockfiles using
`pnpm install --frozen-lockfile --prod` (matching Railway Railpack builds).

The build is bundled, minified, stripped of source maps and legal-comment
payloads. When obfuscation is enabled, browser assets receive a more
conservative obfuscation preset so they remain executable across browsers.

All registered backend functions are dispatched through the Node server at
`/api/v1/functions/:name`, including stream functions. The server reproduces the
Edge wrapper's CORS, auth, service-auth, request-size, dependency, and error
behavior rather than shipping readable Edge Function business logic.

### Optional profiles

- `agents`: enables the provider runtime service and its persistent workspace
  directory.

Setup preserves the media feature setting and configures a shared media token
for the server and workers.

### Operations controller

The shared operations runner (`client/touchpoints/self-hosting/ops/runner.mjs`)
handles CLI backups, restores, and updates. The server starts it for the
backups that **Settings → Admin → Backups** sets up. Its loop processes the
other request files; the Linux installer and Railway core startup omit the
loop. The Linux `systemd` timer runs pgBackRest.

For native updates, the runner verifies the release tarball, installs its
binaries and dependencies, updates the `/opt/memex/current` symlink, and runs
launcher `prepare --skip-seed`. With `systemd`, it reinstalls the units and
starts `memex.target`. Active services without socket activation can keep running.
For managed Railway updates, it calls `ops/railway-adapter.mjs` with an
environment-scoped Railway project token.

## Repository ownership

- `common/src/features/self-hosting/`: discovery, profile, pairing, compatibility,
  provider, and release schemas.
- `server/launcher/`: native binary installer, config, preparation, supervision,
  `systemd` unit generator, pgBackRest backup helper, and legacy data migration.
- `server/src/features/self-hosting/`: server, function dispatcher, static web,
  admin, diagnostics, and release runtimes.
- `server/src/features/social-content/`: provider-neutral social acquisition
  service and adapters.
- `client/src/features/self-hosting/extension/`: extension profiles, pairing bridge,
  compatibility UI signaling, and update coordinator.
- `client/src/features/self-hosting/web/`: pairing and admin web screens.
- `client/touchpoints/self-hosting/railway/`: native Railpack IaC runner
  (`railway.ts`, `deploy.sh`, `preflight.mjs`).
- `client/touchpoints/self-hosting/setup/`: `configure.mjs`, which writes the instance env file for the installer.
- `client/touchpoints/self-hosting/proxy/`: Caddy routing and redacted access logging.
- `client/touchpoints/self-hosting/ops/`: update, backup, restore, retention, and rollback runner.
- `client/touchpoints/self-hosting/runtime-dependencies/`: pinned production dependency lockfile installed on target hosts.
- `client/touchpoints/self-hosting/installers/`: macOS launcher and cloud-init seed.
- `scripts/build-tools/*self-hosted*`: build, obfuscation, signing, bundle, release, and
  installer tooling.

This folder owns packaging and orchestration. Shared product behavior remains
in its normal client/server/common modules; do not fork it under `client/touchpoints/self-hosting/`.

## Installation specification

### Release bundle

A release bundle contains:

- `server/launcher/` and service configs/migrations;
- Node 24 runtime bundles and static web app;
- pinned `package.json` + `pnpm-lock.yaml` manifests for target-side frozen
  `node_modules` installation;
- Caddy configuration;
- instance configuration script and operations controller;
- `install.sh` installer and `bin/memex` operator CLI;
- `railway/` Railpack IaC scripts;
- release metadata (`release.env`) and compatibility bounds;
- release verification public key;
- `SHA256SUMS` for every shipped file.

The bundle contains the public key, never the signing private key.

### Linux and VPS path

`client/touchpoints/self-hosting/bootstrap.sh` accepts a bundle URL, expected
SHA-256, and optional install root. It downloads, verifies, extracts, and
starts `install.sh`.

`install.sh`:

- detects macOS/Linux and `arm64`/`x86_64`;
- installs OS prerequisites (Node 24 and PGDG-pinned `pgbackrest` on Linux);
- runs `server/launcher/cli.mjs install all --mode self-hosted` to install
  pinned binaries and frozen production `node_modules`;
- writes the env file with `setup/configure.mjs` for `--url <origin>` (or
  `MEMEX_PUBLIC_URL`, default `http://localhost:8088`), keeping an existing
  configuration;
- installs and enables `systemd` units (`memex.target`) on Linux, or starts the
  native launcher on macOS;
- waits until core is ready, then opens or prints `<origin>/get-started`;
- never asks the user to edit environment or unit files manually.

`client/touchpoints/self-hosting/installers/cloud-init.yaml` is the seed for
VPS one-click images.

### Railway path

`railway/railway.ts` defines the native Railpack service topology inline (one
Railway service per component, private DNS, persistent volumes, a Railway S3
bucket automatically wired into `object-storage`, sealed variables,
migrations, and the single public Caddy edge proxy).

After the normal setup values have produced `.env`, run `railway/deploy.sh`
from a directory linked to the target Railway project. It plans before
applying and is idempotent.

For Railway, write `.env` without starting a local Memex stack:

```sh
node client/touchpoints/self-hosting/setup/configure.mjs \
    --env-path .env --home ./memex-home --install-root . \
    --url https://memex.example.com
```

A Railway deployment has no writable env file, so `/get-started` cannot save
the admin there: set `MEMEX_ADMIN_EMAILS` in `.env` before deploying and sign
up with that address.

The `.env` must contain a Railway project token as
`MEMEX_RAILWAY_PROJECT_TOKEN` or `RAILWAY_TOKEN`. The deployment seals it into
the Memex server as `MEMEX_RAILWAY_PROJECT_TOKEN`; the operations runner uses
it only to read this project, update release variables, and trigger Railpack
redeploys. Account-wide tokens are not accepted by the runtime updater.

The linked Railway project must be dedicated to this Memex instance. Railway
IaC reconciles the entire environment, so `deploy.sh` refuses projects that
contain services outside the Memex plan. This prevents an install from
deleting unrelated Railway workloads.

Railway provisions a Railway S3 bucket and wires its reference variables into
`object-storage` (VersityGW) automatically, while external S3 overrides via
`MEMEX_OBJECT_STORAGE_S3_*` remain supported. Database and provider state
remain Railway volumes. Database migrations run in the separate `migrate`
service.

Release automation must substitute the real bundle URL and checksum before a
provider image is published.

### macOS path

The macOS package contains a universal `arm64` + `x86_64` launcher. The
launcher runs the native installer (`install.sh`, no Docker required) and
opens the local setup flow.

This path is retained for future local hosting. It is not built, signed,
notarized, supported, or validated as part of a V1 Linux server release.

When it is promoted to public distribution, it will require:

- Developer ID Application identity;
- Developer ID Installer identity;
- hardened-runtime signing;
- Apple notarization and stapling;
- clean-machine checks on Apple Silicon (`darwin-arm64`).

### Setup in the app

`install.sh` asks for nothing but the public URL. `setup/configure.mjs`:

- generates Postgres, JWT, encryption, provider, and service secrets;
- writes `/etc/memex/memex.env` (or `.env`) and state files with restricted
  permissions, with the instance name `My Memex`, local storage, and daily
  backups that keep 7 copies;
- starts a new instance on the Normal performance preset;
- generates or preserves the backup recovery key;
- keeps existing secrets and admin choices when it runs again.

The running instance then finishes setup on `/get-started`
(`server/src/features/self-hosting/instance-setup-runtime.ts`):

- `GET /api/setup/state` reports whether an admin exists and whether the
  instance settings step is still open;
- `POST /api/setup/admin` creates the first admin while none exists and saves
  `MEMEX_ADMIN_EMAILS`, which opens the instance settings step;
- the admin then verifies optional Google, GitHub, or X sign-up credentials
  (`/api/setup/provider-verification`) and saves the OpenRouter key and the
  social provider (`POST /api/setup/features`), which restarts changed
  services and records `instance-setup.json` in the state folder.

## Extension specification

### Backend profiles

The extension has a built-in hosted profile and persisted self-hosted profiles.
Each profile contains instance identity, every service URL, the public
key, compatibility bounds, permission origins, capabilities, and timestamps.

Adding an instance performs this sequence:

1. Normalize the user-entered origin.
2. Fetch `/.well-known/mem`.
3. Validate the complete discovery schema and URL consistency.
4. Compute exact permission patterns from all advertised service origins.
5. Ask Chrome for those optional host permissions.
6. Store the profile and compatibility state.
7. Apply its runtime config and open pairing.

The active profile updates API, function, image, media, transcription,
agent, provider, auth, and application URLs. Auth session storage uses the
instance ID, and user/auth caches are profile scoped. Removing a profile removes
local session/profile state; it never deletes server data.

### Manifest and permissions

The production MV3 manifest has:

- `optional_host_permissions: ["<all_urls>"]`, used to request exact instance
  origins at runtime;
- broad HTTPS/WSS `connect-src` so a stored profile can reach arbitrary secure
  domains and Realtime endpoints;
- localhost HTTP/WS allowances for local development;
- no `externally_connectable` entry;
- an existing all-page content script used by Memex page interaction features;
- the existing `scripting` permission for unrelated product behavior, not for
  self-hosted pairing.

CSP and `externally_connectable` are static manifest declarations, not optional
permissions. The implemented flow avoids the external-message declaration
entirely. Dynamic backend and image access is handled with optional host
permissions and runtime discovery.

### Auth pairing

The canonical auth surface remains standard web sign-in (Memex Auth) so it also
works for the web app and mobile app.

Pairing is deliberately user initiated:

1. The extension creates a random nonce and stores a short-lived pending record.
2. It opens the selected instance's `/auth/extension-pairing` route.
3. The user signs in against that instance's Memex Auth.
4. After login, the page requests a one-time server pairing code.
5. Only after the user clicks Connect extension does the page expose the small
   pairing envelope to the isolated-world content bridge.
6. The bridge sends an internal `chrome.runtime.sendMessage` to its own
   background service worker.
7. The background validates message shape, sender tab URL, configured origin,
   instance ID, pending nonce, expiry, and granted permission.
8. The extension exchanges the code with the same instance and persists the
   returned session under the profile-specific storage key.
9. The code and pending nonce are single use.

The page controls the DOM, so all bridge input is treated as hostile. Security
comes from the Chrome-authenticated content-script sender plus background and
server validation; no long-lived access or refresh token is placed in the DOM.

Email/password is the baseline. Google and GitHub are optional instance-owned
OAuth configurations. A hosted OAuth relay is not required. Provider setup is
still inherently dependent on each provider's callback-domain registration.

## Discovery and compatibility

`GET /.well-known/mem` is the source of truth for:

- stable instance ID and display name;
- server and protocol versions;
- minimum, maximum, and recommended extension versions;
- all browser-visible service URLs;
- public publishable key;
- exact extension permission origins;
- allowed extension IDs;
- enabled capabilities.

Clients send their extension version and supported protocol range on Memex
function requests. The server returns a structured HTTP `426` envelope when the
extension is too old, the server is too old, or protocol ranges do not overlap.
Compatibility is checked when a profile is added, activated, at startup, and
before relevant operations.

### Extension updates

Chrome Web Store extensions cannot safely force-install their own update. The
implemented coordinator does the strongest supported flow:

- calls `chrome.runtime.requestUpdateCheck()` when incompatibility warrants it;
- records throttled/no-update/update-available outcomes;
- listens to `chrome.runtime.onUpdateAvailable`;
- blocks incompatible server operations instead of repeatedly failing;
- reloads only when Chrome has made an update available and it is safe to do so;
- directs the user to the instance admin page when the server, not the
  extension, must be upgraded.

### Server updates

The server fetches the signed release manifest and verifies the configured
key ID, Ed25519 signature, and channel. It validates the format of the
manifest fields, including protocol and schema versions. It selects the
latest release newer than the installed version and offers it.

Applying an update:

1. Creates an encrypted backup unless the release sets `requiresBackup` to
   `false`.
2. Downloads the native release tarball and checks its SHA-256 digest.
3. Installs pinned runtime binaries and frozen production `node_modules` for
   the new release via `server/launcher/cli.mjs install all`.
4. Overwrites the current environment file and atomically replaces the
   `/opt/memex/current` symlink.
5. Runs migrations (`server/launcher/cli.mjs prepare --skip-seed`).
6. Reinstalls the `systemd` units and starts `memex.target`, or restarts
   services through the native launcher. On Railway the runner triggers
   Railpack redeploys in place of the native steps.
7. Checks the configured readiness URL.
8. Records success or records the failure with manual recovery instructions.

When an entitled update is available, instance administrators see a
non-dismissible full-screen notice on the dashboard. `Update now` queues the
update. `Continue without` dismisses that release for that administrator.
Both choices persist the instance-wide `Auto updates` setting.
When enabled, the server checks the signed release channel every 15 minutes and
queues entitled updates through the same operations controller. Update
preferences are stored in instance state and included in encrypted backups.

The separate admin UI continues to expose current version, entitlement, release
check, update request, and operation status. The operations controller consumes
authenticated request files rather than exposing host privilege through the
public server.

## Storage, media, and providers

### Storage modes

Files (images, PDFs, media and agent state) go through the Memex storage
gateway (`server/services/railway/storage-gateway`), which talks to VersityGW
(`object-storage`) or directly to any S3-compatible store. Each Memex bucket
is a key prefix in it: `images/`, `pdf-assets/`, `media/` and
`ai-runtime-state/`. The gateway reads only these variables:

- `MEMEX_S3_ENDPOINT`: the S3 endpoint URL; empty for AWS S3.
- `MEMEX_S3_REGION`
- `MEMEX_S3_BUCKET`
- `MEMEX_S3_ACCESS_KEY_ID` and `MEMEX_S3_SECRET_ACCESS_KEY`
- `MEMEX_S3_FORCE_PATH_STYLE`: `true` for stores that need path-style URLs.

By default, VersityGW serves a local POSIX directory under
`/var/lib/memex/data/object-storage` (included in encrypted backups). On
Railway, VersityGW automatically detects attached Railway bucket variables
when explicit `MEMEX_OBJECT_STORAGE_S3_*` settings are not provided, while
external S3 overrides remain supported. Credentials stay server-side and are
never included in discovery or the browser runtime config.

Image and media helpers read the selected profile/runtime config. Controlled
assets are served through `/media` or the storage gateway's `/api/v1/storage`
routes at the instance origin. The gateway renders resized images through
`memex-workers` (`BACKGROUND_WORKERS_URL`). Discovery-provided image/media origins are
included in the extension's optional permission request.

### Background work

The worker command runs the existing registered queues and scheduled jobs,
including PDF ingestion, auto-tagging, named-entity indexing, feeds, bulk
imports, and media transcription (using the launcher-pinned `ffmpeg` binary).
Shared env and service construction keep worker behavior aligned with function
dispatch.

### Social-content abstraction

Application code asks for normalized operations, not a vendor endpoint. Current
operation identifiers are:

- `youtube-transcript`;
- `youtube-video`;
- `youtube-audio` (Memex only);
- `youtube-channel`;
- `youtube-channel-search` (Memex only);
- `youtube-channel-videos`;
- `substack-publication-search` (Memex only);
- `x-post`;
- `x-profile`;
- `x-authenticated-profile` (Memex only);
- `instagram-post`;
- `instagram-profile`;
- `tiktok-post`;
- `rumble-video` (Memex only);
- `rumble-channel` (Memex only);
- `facebook-post`;
- `linkedin-post` (Memex only);
- `linkedin-company` (Memex only);
- `linkedin-profile` (Memex only);
- `reddit-post`;
- `reddit-comments`;
- `reddit-subreddit`;
- `web-json` (SocialCrawl only).

Adapters:

- `memex`: memex.garden's content API, paid with the memex.garden account of
  the server settings: a save first fetches the URL there, then replays it;
- `socialcrawl`: SocialCrawl's API;
- `disabled`: explicit unsupported state for installations with no provider.

The service normalizes request/response/error shapes, advertises available
operations in discovery, applies timeout and credential config centrally, and
keeps provider choice out of consuming features. The self-hosted Node runtime,
its workers, and the hosted functions services use the same wrappers and
existing consumer-facing service interfaces.

Provider selection is environment-only and uses the same variables in hosted
and self-hosted deployments:

- `MEMEX_SOCIAL_PROVIDER_MODE`: explicitly `memex`, `socialcrawl`, or
  `disabled`; it is never inferred from configured keys;
- `MEMEX_SOCIAL_PROVIDER_OPERATIONS` and
  `MEMEX_SOCIAL_PROVIDER_TIMEOUT_MS`: optional operation allowlist and timeout;
- `SOCIALCRAWL_API_KEY` and optional `SOCIALCRAWL_BASE_URL`: SocialCrawl.

Self-hosted setup defaults to `memex`. Selecting `socialcrawl` requires its
API key; `memex` needs a connected memex.garden account and supports only what
a save fetches (no channel search, channel video lists or `web-json`). A
configured key never changes the selected mode.

Provider parity is contractual, not assumed. Before enabling an adapter in a
public release, verify required fields, rate limits, content availability,
privacy terms, and failure semantics for every advertised operation.

## Release contents

The source is available under the [Memex license](../../../LICENSE).
The runtime build enables obfuscation only when
`MEMEX_SELF_HOSTED_OBFUSCATE=true`. Keep signing keys, credentials and
private build configuration outside the release archive.

## Backup, restore, and recovery

Backups contain:

- a custom-format PostgreSQL dump;
- the local VersityGW POSIX storage directory (when not using external S3);
- a restricted configuration snapshot suitable for recovery;
- metadata describing version, schema, reason, and completion state.

Archives are encrypted with AES-256-CBC using the recovery key that setup
stores locally as `backup-recovery-key` in the state folder. Setup does not
display the key. Keep an external copy of it because losing both the server and the key makes
encrypted backups unusable.

An admin chooses where backups go in **Settings → Admin → Backups**: an
S3-compatible bucket, or a folder on the server outside the Memex home. Memex
tests the location before it saves it in `state/backup-settings.json`. Until
then no scheduled backups run. The same section downloads the recovery key.

To recover on a new server, install Memex, set the same backup location, and
replace the new `backup-recovery-key` with the old one. Then run
`memex restore <backup-id>`. The ID is the archive name without `.tar.gz.enc`.

Restore is intentionally destructive and requires explicit backup-ID
confirmation in the CLI. The controller:

1. On native deployments, stops writer services through `systemctl` or
   `server/launcher/cli.mjs`.
2. Renames the live database to a rollback database.
3. Creates the canonical database name required by `pg_cron`.
4. Restores as the `postgres` superuser with preserved ownership.
5. Swaps the local object store's data through a rollback snapshot where
   applicable.
6. On native deployments, starts services and checks readiness.
7. Deletes rollback state only after success.
8. On failure, attempts to restore the previous database and storage. On
   native deployments it also attempts to start services.

A new backup location gets a backup at once and then every 24 hours. A failed
scheduled backup is tried again after an hour.
Archives are gzip-compressed before encryption. It retains seven backups by
default and enforces seven as the maximum; setup may select a smaller value
between two and seven. Manual, scheduled, pre-migration, and pre-update backups
all count toward the same retention limit. An update takes a pre-update
backup unless the release sets `requiresBackup` to `false`. A resumed
update reuses its completed backup.

### PostgreSQL point-in-time recovery

Set `MEMEX_PITR_MODE=archive` on the database service to keep a rolling week of
PostgreSQL history using PGDG-pinned `pgbackrest` (`2.60.1-1.pgdg*`, managed by
`server/launcher/backup.mjs`). Supply a dedicated S3 bucket through
`MEMEX_PITR_S3_ENDPOINT` and the pgBackRest variables
`PGBACKREST_REPO1_S3_BUCKET`, `PGBACKREST_REPO1_S3_REGION`,
`PGBACKREST_REPO1_S3_KEY`, and `PGBACKREST_REPO1_S3_KEY_SECRET`. The first full
backup starts when PostgreSQL accepts connections. Scheduled runs take weekly
full backups and archive WAL continuously. Coverage
begins when the first full backup completes. Inspect the archive with
`pgbackrest --stanza=memex info`.

To recover, provision a clean PostgreSQL data directory, the source bucket
settings, and `MEMEX_PITR_MODE=restore`. Run
`pgbackrest --stanza=memex --type=time --target="<timestamp with UTC offset>" --target-action=pause restore`.
Start PostgreSQL on that directory in restore mode with application traffic and
scheduled jobs disabled. Verify that `pg_get_wal_replay_pause_state()` returns
`paused` and inspect the data. For a cutover, resume replay to finish recovery
at the selected target, then reconnect clients and enable jobs. Restore mode
keeps WAL uploads and backup scheduling off after promotion. Use a separate
bucket to enable archiving on the recovered instance.

## Security model

### Trust boundaries

- The public internet reaches only Caddy (`edge-proxy`).
- Caddy forwards requests unchanged to the Node server over loopback (or
  Railway's private network).
- Anon/publishable keys are public by design; service-role keys are
  never sent to browsers.
- Admin APIs require a valid Memex Auth user whose email is in the configured
  admin list.
- Until an instance has an admin, the first person who opens `/auth` or
  `/get-started` can claim it. Claim a new instance right after the install.
- Pairing requires user action, configured origin, pending nonce, and one-time
  code exchange.
- Release documents require trusted Ed25519 signatures.
- Signed SHA-256 release tarballs and pinned binary checksums define
  production releases.
- Logs and support bundles redact key/secret/token/password-like environment
  values and authorization headers.
- The operations runner manages `/opt/memex/current` and `systemd` unit
  restarts on the host.

### Required release hardening

- Keep Postgres, PostgREST, Qdrant, VersityGW, and Caddy's admin interface off
  public interfaces.
- Rotate all generated credentials on reinstall or suspected compromise.
- Store production signing keys outside the repository and CI logs.
- Verify every release artifact checksum and pinned binary manifest before
  signing a release.
- Perform an external review of pairing, admin authorization, update/rollback,
  Caddy routing, and `systemd` service privileges before general availability.
- Publish a supported-version and security-update policy.

## Admin and operator surfaces

Public unauthenticated endpoints:

- `GET /.well-known/mem`;
- `GET /healthz`;
- `GET /readyz`;
- `GET /version`;
- `GET /api/compatibility` with client metadata.

Authenticated admin endpoints:

- `GET /api/admin/status`;
- `GET /api/admin/updates`;
- `POST /api/admin/updates/check`;
- `POST /api/admin/updates/request`;
- `PUT /api/admin/updates/preferences`;
- `GET /api/admin/diagnostics`;
- `GET|PUT|POST /api/admin/backups`;
- `GET /api/admin/backups/recovery-key`;
- `GET|PUT /api/admin/features`: OpenRouter key, sign-in providers; no
  secrets returned; a save needs a restart;
- `GET|POST|PUT|DELETE /api/admin/memex-services`, `PUT .../api-key`
  (`{"apiKey"}`): the paying memex.garden account;
- `POST /api/admin/restart`.

The installed `bin/memex` CLI supports:

```text
memex start
memex stop
memex restart
memex status
memex logs [service]
memex backup
memex backups
memex restore <backup-id>
memex update <release-record.json>
memex ready
memex setup
memex diagnostics [destination.tar.gz]
```

`memex update` takes a JSON file with one release record from the manifest.

The admin UI is the normal surface; the CLI is for when the web app or proxy is
down.

## Release pipeline

### Build artifacts

Relevant repository commands:

```text
pnpm run build:self-hosted
pnpm run build:self-hosted:bundle
pnpm run build:self-hosted:macos-installer
pnpm run release:self-hosted
```

Supporting scripts generate function options, signing key pairs,
signed release manifests, runtime/web bundles, checksums,
and native release tarballs.

`build:self-hosted:macos-installer` is retained for the future macOS path. It is
not part of the V1 Linux release command sequence.

V1 Linux release inputs include:

- native release tarball URLs and SHA-256 digests (`linux-amd64`,
  `linux-arm64`, optional `darwin-arm64`);
- minimum, maximum, and recommended extension versions;
- protocol and schema versions;
- stable/beta release channel and manifest URL;
- release key ID plus public key;
- private signing key supplied only to the trusted signing step.

### Release order

1. Choose the compatibility window against an already available or approved
   extension version.
2. Build the self-hosted web/runtime without source maps
   (`pnpm run build:self-hosted`).
3. Package the native release bundle (`pnpm run build:self-hosted:bundle`),
   including `server/launcher/`, runtime bundles, and frozen
   `pnpm-lock.yaml` dependency manifests.
4. Verify bundle `SHA256SUMS` from a clean extraction.
5. Sign the release manifest with the production release key.
6. Upload immutable release tarball assets and the channel manifest.
7. Install on clean Linux `amd64` and `arm64` machines, pair the store
   extension, back up, update, restore, and inspect diagnostics.
8. Apply the same release to an empty Railway project via `railway/deploy.sh`
   and verify the custom domain, migrations, auto-detected Railway bucket,
   persistence, and extension pairing.
9. Publish only after verifying both installations against the signed artifacts.

### Compatibility release rule

Never publish a server whose minimum extension version is unavailable to the
intended Chrome population. Prefer additive protocol changes, release the
extension first, observe adoption, and only then raise the server minimum.
Emergency server fixes should stay inside the current protocol range whenever
possible.

## Known constraints and residual risks

- Obfuscated code is still recoverable by a determined host administrator.
- A full self-hosted stack still requires enough RAM, disk, and operational
  stability for Postgres, Qdrant, and the services; the installer cannot
  make an undersized machine reliable.
- Home hosting depends on power, internet, router configuration, DNS, and
  backups that Memex does not control.
- Unattended host updates require privileges to update `/opt/memex/current`
  and restart `systemd` units.
- Chrome controls extension rollout timing; Memex can request/check/reload an
  available update but cannot bypass Chrome Web Store policy.
- OAuth setup remains provider-specific and may be too technical for some
  non-developers.
- S3 compatibility varies by vendor despite a common API surface.
- Social providers can change undocumented payloads, availability, pricing, and
  terms independently of Memex.
- The self-hosted Node viewer proxy enforces redirect, timeout, and response-size
  limits but currently buffers bounded responses and does not reproduce the
  hosted edge proxy's cache, request coalescing, or retry behavior.
- Cross-instance links currently identify content only inside one instance.
- No support promise applies to user-modified release bundles, migrations,
  `systemd` unit files, or database schema.

## Future: cross-instance collaboration

Discovery already uses stable instance IDs so federation can be
added later without changing local identity. Future work will need explicit
remote instance identity, user identity mapping, signed invitations, capability
negotiation, revocation, encrypted transport, conflict semantics, moderation,
and abuse controls.

Do not overload current sharing URLs or Memex Auth user IDs as federation IDs.
Keep federation disabled in discovery until a separately reviewed protocol is
implemented.

## References

- Chrome permissions:
  https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions
- Chrome match patterns:
  https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns
- Chrome extension CSP:
  https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy
- Chrome update lifecycle:
  https://developer.chrome.com/docs/extensions/develop/concepts/extensions-update-lifecycle
- Chrome runtime update API:
  https://developer.chrome.com/docs/extensions/reference/api/runtime#method-requestUpdateCheck
- VersityGW:
  https://github.com/versity/versitygw
- SocialCrawl:
  https://socialcrawl.dev/
