# Contributing to Memex

> **We are not taking external code contributions yet.** We are still
> preparing the repository and our process for them. Until then, you can
> help shape Memex like this:
>
> - Request a feature or report a bug on our
>   [feedback board](https://feedback.memex.garden/) or in
>   [GitHub issues](https://github.com/memexgarden/memex/issues).
> - Chat with us on our [help page](https://help.memex.garden/).

You are welcome to change your own copy of Memex. The
[README](README.md#vibe-extend-memex-by-yourself) explains how to extend your
instance with AI agents and keep it in sync with our updates.

## Branches

`main` is the only long-lived branch. Make a short-lived branch for each
change:

1. Start a branch from the latest `main`. The command makes a linked worktree,
   which is a second folder of the same repository, and prints its path. The
   commit hook refuses a commit outside such a worktree.

   ```bash
   # In a fork
   git remote add upstream https://github.com/memexgarden/memex.git  # one time
   pnpm install --frozen-lockfile
   git fetch upstream
   pnpm run memex:change start <name> upstream/main

   # In a clone of the Memex repository
   pnpm install --frozen-lockfile
   git fetch origin
   pnpm run memex:change start <name> origin/main
   ```

2. Open the pull request to `main`.
3. A maintainer adds the approved pull request to the
   [merge queue](docs/agents/ci.md#merge-queue), which tests it with the latest
   `main` and makes a merge commit.
4. Delete the branch after the merge.

Do not squash, rebase or force-push commits after a review starts. The next
review then reads only your new commits.

## Pull requests

Describe the change in the title. Under `## Intent`, say in one or two sentences
what changes for the person who uses Memex, and why. For example:

> ## Intent
>
> Keep the text of an unsent note when the sidebar closes. People lose a note
> when they close the sidebar by accident.

Also explain how you verified the change. Follow
[make-commits](.agents/core/publishing/make-commits.md) for commits. Keep
secrets and private details out of commits and pull requests.

Ask in an [issue](https://github.com/memexgarden/memex/issues) before you add a
dependency or change the database schema, because a maintainer must approve
both. For any other large change, an issue tells you whether we want it before
you write the code.

### Check the branch before you open a pull request

Commit your change. Then run these commands in the folder of your branch:

```bash
pnpm install --frozen-lockfile
node server/launcher/cli.mjs install node-deps
pnpm run pr:check
```

It runs each check that applies to the files of your branch: the fast checks
(types, lint, formatting, Effect usage and the secret check), the script tests,
Gitleaks, the app tests, the browser tests, the live start,
and the builds of the extension, mobile JavaScript,
Obsidian plugin, provider runtime, SDK and agent plugins. It stops at the first
failure. When a rendering input changes, it also measures dashboard rendering.
Run `pnpm run benchmark` to repeat the measurement on demand.

You need macOS or Linux on arm64 or x64, with Node.js 24, `pnpm` 12.29.0,
`git`, `curl` and `tar`. You do not need an AI subscription, a provider key,
Xcode, a simulator or a deployed app. A change of the app runs every test.
That takes about half an hour on a computer with four cores, and longer on a
slower one.

- The command compares your branch with the default branch of the `upstream`
  remote, or of `origin` when there is no `upstream`. In a fork, add the Memex
  repository as `upstream`.
- It downloads the Gitleaks release of CI and checks its checksum. It also
  installs Chromium for the app tests, the browser tests and the benchmark. Chromium needs
  a system that Playwright supports, such as Ubuntu 24.04. If Chromium cannot
  start on Linux, run `pnpm exec playwright install-deps chromium`.
- If the installation of `sharp` fails on Linux because it finds a `libvips` of
  your system, set `SHARP_IGNORE_GLOBAL_LIBVIPS=1` and install again.
- When your change affects the provider runtime, its build downloads about
  330 MB.
- For a change of the mobile app it runs the types, lint, unit tests and JavaScript builds. The
  native tests need a Mac and private keys, so a maintainer runs them.
- The output lists each check that did not apply and each check that a
  maintainer still runs, with the reason.

### What happens after you open it

1. **A maintainer reads the intent.** They tell you whether we want the change.
   For your first pull request, they also approve the run of hosted CI. That
   approval only starts the checks. It does not accept the change.
2. **Hosted CI runs the checks again** when the pull request is ready for
   review.
3. **Agents review the code.** This starts after the intent is accepted and the
   checks pass. A maintainer runs the agents on their own computer with their
   own models, so you need no AI subscription. The "Agent review" check of a
   pull request from a fork stays red until a maintainer signs off the review of
   the last commit. A new push makes it red again. You do not have to act on it.
4. **You get one round of feedback.** A maintainer collects the results in one
   review. It separates the required fixes from the suggestions, which you can
   skip.
5. **You push the fixes, and we check again.** The checks and the review cover
   the new commits. We aim for one round to spare you routine back-and-forth. A
   check that fails must still pass, and a new problem still needs a fix.
6. **A maintainer approves the last commit** and adds the pull request to the
   merge queue.

If only small mechanical fixes remain, a maintainer can offer to finish the pull
request for you. They do it only when you agree. Your commits keep you as their
author, and a new pull request links to yours. You can also say no and finish it
yourself. Questions about the design or the scope always come back to you.

## How we work

The repository rules and agent instructions live in [AGENTS.md](AGENTS.md).
They apply to people and to coding agents alike. For the architecture and the
code conventions, see:

- [docs/agents/code-architecture.md](docs/agents/code-architecture.md)
- [docs/for-agents-internal/writing-code.mdx](docs/for-agents-internal/writing-code.mdx)
- [docs/for-agents-internal/testing-logic-classes.mdx](docs/for-agents-internal/testing-logic-classes.mdx)

Report security problems as [SECURITY.md](SECURITY.md) says, not in a public
issue.

## Local development

Prerequisites:

- Node.js 24 and `pnpm` 12.29.0
- No Docker or container runtime is required. The native launcher in
  `server/launcher/` (`node server/launcher/cli.mjs`) downloads pinned runtime
  binaries into `.cache/native-backend` and runs plain PostgreSQL 17, PostgREST,
  Realtime, Qdrant, VersityGW object storage, Storage Gateway, Caddy gateway,
  Memex Auth, functions, background workers (including `sharp` image rendering
  and media transcription), and provider runtime on standard local ports.

Start each change as [Branches](#branches) says. In its folder, `pnpm run memex:dev` starts an isolated live preview.
Run focused black-box checks for changed behaviour during development
according to [Testing](docs/agents/testing.md). Keep the preview separate
from the test database.

For manual setup on the default ports, run these commands from the
repository root using Node.js 24 and pnpm 12.29.0.

```bash
pnpm install --frozen-lockfile
node server/launcher/cli.mjs install node-deps
```

### Common local setup

Run these from the repo root in separate terminals.

Terminal 1: local backend

```bash
pnpm run db:start
```

Terminal 2: web app / hosted dashboard dev server

```bash
pnpm run dev:web
```

Terminal 3: backend functions dev server

```bash
pnpm run dev:backend
```

This is the default setup if you are working on the hosted web app, shared app logic, or backend functions.

### Web dev command variants

Use the smallest web command that matches the runtime surface you are changing.

| Command                   | Use when                                                                                                            | Starts                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `pnpm run dev:web`        | Working on the normal website, hosted dashboard, auth pages, marketing pages, or shared web UI.                     | Vite web server on port `3002`.                                                                     |
| `pnpm run dev:web:mobile` | Working on the hosted web runtime used by the Expo mobile wrapper, mobile browser sidebar, or mobile save-url flow. | Vite web server, `sidebar-runtime`, `save-url-runtime`, and the optional iOS preview export bridge. |
| `pnpm run dev:web:viewer` | Working on the iframe-backed web annotation/content viewer.                                                         | Vite web server, `viewer-content-runtime`, and the optional local viewer proxy.                     |
| `pnpm run dev:web:full`   | You explicitly need all web-side runtimes at once.                                                                  | All web runtimes: mobile runtimes and viewer runtime.                                               |

`pnpm run dev:web:sidebar` is also available for the narrower mobile/sidebar runtime without save-url support.

### Backend dev command variants

Use the smallest backend command that matches the backend services you are changing.

| Command                        | Use when                                                                                                                    | Starts                                                                                                                                                                        |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm run dev:backend`         | Working on cloud functions, shared backend logic, auth/storage/database-backed features, or normal API flows.               | Native launcher stack (`node server/launcher/cli.mjs up`), `serve:functions`, `watch:prepare:functions`, `watch:runtime`, background workers logs, and provider runtime logs. |
| `pnpm run dev:backend:railway` | Working on features that need local Railway-style services, such as media transcription, PDF ingestion, or background jobs. | Same native launcher stack and watchers as `dev:backend` (background workers, transcription API, and provider runtime run via `server/launcher/`).                            |
| `pnpm run dev:backend:viewer`  | Working on backend plus the web annotation viewer proxy.                                                                    | Everything in `dev:backend` plus the local viewer proxy on `127.0.0.1:8787`.                                                                                                  |

The local Railway background workers listen on port `8082` by default so they can run alongside Expo/Metro on port `8081`. Override this with `BACKGROUND_WORKERS_PORT` if needed.

Typechecking is intentionally separate from runtime startup. Run `pnpm run check:backend:watch` in another terminal when you want a backend TypeScript watcher.

### Optional React DevTools

To inspect React component state in the hosted web app with the standalone React DevTools app, run this from the repo root in a separate terminal:

```bash
pnpm run dev:react-devtools
```

Then use the DevTools-enabled web command so Vite injects the local DevTools backend before React loads:

```bash
pnpm run dev:web:react-devtools
```

### Extension dev setup

If you are working on the extension instead of the hosted web app, use this setup:

Terminal 1: local backend

```bash
pnpm run db:start
```

Terminal 2: extension dev build/watch

```bash
pnpm run dev:ext
```

Terminal 3: backend functions dev server

```bash
pnpm run dev:backend
```

If you want a single command that also boots the local backend stack used by the extension, run:

```bash
pnpm run dev:ext:local-backend
```

### Optional mobile setup

If you are working on the hosted web runtime used inside the Expo mobile wrapper, run:

```bash
pnpm run dev:web:mobile
```

If you are working on the native Expo wrapper itself, start the local backend stack first, then run one of:

```bash
pnpm run dev:mobile
```

```bash
pnpm run dev:mobile:ios
```

```bash
pnpm run dev:mobile:android
```

### Notes

- If you only need to compile the cloud functions without starting the dev server, run:

```bash
pnpm run prepare:functions
```

- If you need a production-style backend build, run:

```bash
pnpm run build:backend
```

- Agent chat reaches the provider runtime through the same-origin development
  gateway at `/api/provider`. Run the provider runtime and the gateway with:

```bash
pnpm --filter server run serve:provider-runtime
pnpm run dev:edge
```

- Tests require the local backend.
- The test harness hard-fails if the resolved API URL is not local, and managed cleanup only deletes explicitly marked test users.
- Accounts named `test_*` are preserved unless they carry the explicit test marker.
- If you change the database schema, regenerate types with `pnpm run gen:database:types`.

## Backend env vars

- `VITE_MEMEX_PUBLIC_ORIGIN`: browser-visible Memex origin; the API and the other
  Memex services are derived from its canonical paths
- `VITE_MEMEX_PUBLISHABLE_KEY`: publishable key for client usage
- `VITE_SENTRY_DSN`: optional Sentry DSN baked into the web app and extension
  builds; unset turns client error reporting off
- `SENTRY_DSN`: optional Sentry DSN for the server, functions and workers;
  unset turns server error reporting off
- `MEMEX_API_URL`: Memex gateway URL for backend usage
- `MEMEX_ANON_KEY`: anonymous key for backend usage
- `MEMEX_SERVICE_ROLE_KEY`: service role key for backend usage
- `OPENROUTER_API_KEY` / `OPEN_ROUTER_API_KEY`: managed OpenRouter key for provider-runtime model ids such as `openai/gpt-5-nano`
- `OPENROUTER_BASE_URL` / `OPENROUTER_CHAT_URL`: optional OpenRouter-compatible base URL override for the provider runtime
