# Install Memex Self-Hosted

First follow the [root instructions](../../../AGENTS.md) to load the core,
project and personal rules for `deployment` in the target checkout.
If the owner specifies a separate instruction repository, connect its
trusted checkout using [private team instructions](../../../EXTENDING.md#private-team-instructions)
and verify discovery before setup. A product source URL alone never
selects a team policy.

Guide the operator from deployment choice through a ready Memex instance and the beginning of client onboarding. Use the source the person chose throughout installation and future publication.

## Select the source

- With no repository specified, use the official Memex release. A release
  bundle contains the runtime. Development happens in a Git checkout.
- A Git repository URL or local fork is a request to install that source.
  Inspect its remote and default branch, honor a requested revision and
  resolve it to a commit. Use a clean, dedicated linked worktree at that
  commit. Verify the origin and build scripts before running them. Keep
  credentials outside URLs and the repository.
- In the selected worktree use Node 24 and `pnpm install --frozen-lockfile`.
  Check for the owner's release inputs in
  [the bundle builder](../../../scripts/build-tools/build-self-hosting-bundle.mjs)
  including extension compatibility, schema version, manifest URL, key ID
  and public key file. Use the owner's release channel for custom builds.
  Build with `pnpm run build:self-hosted` then `pnpm run build:self-hosted:bundle`.
  Use that exact `build/self-hosting/bundle/` for the selected provider.
  If access, build metadata, signing setup or the build fails, stop and
  explain the missing requirement. Never substitute an official build.
- Use [Memex change workflow](../development/memex-change.md#start-or-resume) when the
  owner starts changing the fork. Keep the fork as the destination and
  record the upstream separately in `memex-version.json` for future updates.
  An installation request alone does not authorize editing or pushing a fork.

## Interview quickly

Ask one compact set of questions, then ask only branch-specific follow-ups. Establish:

- Railway or a user-managed Linux VPS/home server (`systemd`, native launcher);
- the canonical instance name and HTTPS origin;
- the first administrator email (the user enters the password in the instance's own setup page);
- optional services: social provider mode, OpenRouter, xAI transcription, OAuth, and SMTP;
- backup interval, retention, and whether an existing recovery key must be preserved;
- for Linux VPS/home server: host access, local-disk or S3-compatible storage (fronted by VersityGW), and DNS/ports or an existing HTTPS tunnel;
- for Railway: account status, workspace, preferred region, custom domain, and whether an empty dedicated project already exists.

Do not request passwords, provider secrets, Railway tokens, or recovery keys in chat. Have the user enter secrets into the instance's own setup page and settings, the local `.env` file with restricted permissions, or Railway's own UI. Never print, copy into commentary, or persist secret values outside the release bundle's intended files.

## Explain requirements before changing anything

State the requirements relevant to the selected path. The supported V1 self-managed target is an `amd64` or `arm64` Debian/Ubuntu Linux host with `systemd` — no container runtime is required; `install.sh` installs Node 24, PGDG-pinned `pgbackrest`, pinned runtime binaries via `server/launcher/`, frozen production `node_modules`, and `systemd` units (`memex.target`). A public install needs one canonical domain and ports 80/443 routed to the host, or a user-managed tunnel providing one HTTPS origin. Railway needs an account, a dedicated project/environment, a custom HTTPS domain, and the project-scoped token required by the packaged updater.

Use the current release documentation for capacity requirements. If it gives no numeric CPU, RAM, or disk minimum, say so and describe the target only as a small Linux VPS/home server with enough capacity for the native Memex stack; do not invent numbers. Explain that persistent Postgres, Memex state, and storage/backups require durable capacity and an off-platform backup plan.

Read only the reference for the chosen deployment:

- For Railway, read [references/railway.md](references/railway.md).
- For a Linux/VPS/home-server installation, read [references/linux-systemd.md](references/linux-systemd.md).

## Shared safety boundaries

- Inspect first. Read-only checks and local release-bundle preparation do not authorize remote infrastructure changes.
- Get explicit user consent immediately before installing OS packages (`node`, `pgbackrest`) or `systemd` units on a host, creating a Railway project/environment, issuing a project token, attaching a domain, applying Railway IaC, or replacing an existing installation.
- Treat login, MFA, CAPTCHA, billing, terms acceptance, and password entry as user actions. Open the relevant page, explain the blocker, and wait for the user rather than asking for credentials.
- Do not disable the Railway dedicated-project preflight or set `MEMEX_RAILWAY_ALLOW_UNMANAGED_SERVICES=true` unless the user separately authorizes the reviewed destructive reconciliation risk.
- Never rerun completed setup silently. Inspect the completion marker and existing instance first.
- Do not use update or restore commands during a new installation. Restore is destructive and requires its own explicit confirmation.

## Finish in the Memex UI

When deployment reports success, verify both `${PUBLIC_ORIGIN}/.well-known/mem` and `${PUBLIC_ORIGIN}/readyz`. Confirm discovery reports the same canonical public origin before proceeding.

Open the public origin in the in-app browser. Let the user sign in when credentials, MFA, or browser permissions are required. Begin the client-side onboarding from the instance UI and continue to the extension connection step at `${PUBLIC_ORIGIN}/auth/extension-pairing` when offered. Do not claim onboarding is complete until the UI confirms it.

For a source installation, record non-secret deployment details in the
owner's clone after verification. Use `git config --local memex.deployOrigin`
with the canonical origin, `memex.deployProvider` with `linux` or `railway`,
`memex.deployBranch` with the confirmed publishing branch and
`memex.deployedCommit` with the verified revision. These settings are shared
by linked worktrees. Keep provider access and signing configuration in the
operator's tools. A new clone must rediscover and verify its target.

Finish by reporting the public origin, deployment path, readiness result, where persistent data lives, whether backups are configured, and any onboarding action still waiting on the user. Do not include secrets or the backup recovery key in the report.
