# Extend and develop Memex

## Vibe extend Memex by yourself

Ask your coding agent to [install Memex](.agents/core/deployment/install-memex.md)
on your server. You can give it a fork to install or use the official release.
Keep a clone of the source for development. Your agent reads its instructions
and skills there. The running server only needs the deployed application.

1. **Describe your change.** [Memex change workflow](.agents/core/development/memex-change.md)
   sets up an independent preview, shares its link and checks the behaviour
   as you iterate. Your live version stays unchanged.
2. **Say “Publish this change”.** The agent reviews and checks the change,
   integrates it and deploys through your configured release process. It
   reports when the live version is ready or what needs your attention.

Ask to [update Memex](.agents/core/development/sync-source.md) to bring in new
features from upstream. Your fork keeps its starting point in
`memex-version.json` and each change's intent and checks in `customizations/`.
The agent asks when two intended outcomes conflict and verifies your changes
after updating. You can review the result locally before publishing.

## Custom instructions

Tell your agent “Whenever you create a feature, make sure it supports
keyboard shortcuts.” It saves the rule in
`.agents/project/development/AGENTS.md` in your fork and commits it there.
The next feature picks it up automatically. You can ask the agent to edit
or remove the rule later. Say “just for me” for a personal preference.

### Where instructions live

- **Core** comes from Memex: `.agents/core/`, which Memex shares with its
  boilerplate, and the Memex addendum in `.agents/memex/`. Only upstream
  updates change these rules.
- **Project** applies to everyone using the same project instructions.
  The default is your fork's `.agents/project/` directory. It needs no
  setup, index or application customization record. A private team can
  keep the same layout in a separate repository.
- **Personal** applies across linked worktrees of one clone. Only
  `.agents/personal/preferences.md` in the primary checkout is used.
  Git ignores it.

The agent reads the core guides first, then project guides, then personal
preferences. Each layer can configure choices left open by the preceding
ones. For example, a team can require approval for new dependencies. A
personal preference cannot turn off a required approval or black-box check.

| When the rule applies              | File inside the project directory |
| ---------------------------------- | --------------------------------- |
| Every task                         | `AGENTS.md`                       |
| Building a feature or fixing a bug | `development/AGENTS.md`           |
| Verifying behaviour                | `testing/AGENTS.md`               |
| Reviewing or handing off work      | `review/AGENTS.md`                |
| Merging or releasing               | `publishing/AGENTS.md`            |
| Installing or deploying            | `deployment/AGENTS.md`            |

Matching guides at the same paths in `.agents/core/` and `.agents/memex/` are
discovered first.
To inspect the active files, run `node scripts/dev/memex-instructions.mjs`
from the product root. Append one or more areas such as `development testing`
to narrow the list. Use `--target development` to see where a rule belongs.

### Private team instructions

Ask the agent to connect a trusted private repository. Keep its checkout
outside every product worktree. Include `.agents/project/AGENTS.md` there
as the team entry point. The scoped guides need no links. Connect once
per product clone from its root.

```sh
git config --local memex.projectInstructions /absolute/path/to/team/.agents/project
node scripts/dev/memex-instructions.mjs
```

All linked worktrees share the Git setting. Choose a single project source.
A missing configured entry point or competing source stops discovery.
Correct the path or disconnect deliberately with
`git config --local --unset memex.projectInstructions`. Keep credentials out
of all instructions. Never copy or symlink private guides into the product.

## Develop on Memex

You need Node.js 24 and `pnpm`. No Docker: the local backend downloads its
own pinned programs on the first start. Start each change on its own branch
in a linked worktree. From the source checkout run:

```bash
pnpm run memex:change start collection-colours HEAD
# In the directory printed above
pnpm run memex:dev
```

This starts the backend and watchers on separate ports. Use the printed
preview link. Rerun the command in the same worktree to recover the link.

For manual development on the default ports, install with `pnpm install`
and `node server/launcher/cli.mjs install node-deps`. Then start the parts you work on, each in its own terminal. The backend
comes first for every part.

| Part                                     | Commands                                                                                                                                                             |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend: database, search, auth, storage | `pnpm run db:start`                                                                                                                                                  |
| Backend functions and workers            | `pnpm run dev:backend`                                                                                                                                               |
| Web app (dashboard, settings, auth)      | `pnpm run dev:web`, then open `http://localhost:3002`                                                                                                                |
| Chrome extension                         | `pnpm run dev:ext`, then load `dist/client/extension-dev` with **Load unpacked** on `chrome://extensions`. `pnpm run dev:ext:local-backend` also starts the backend. |
| Reader and annotation viewer             | `pnpm run dev:web:viewer` and `pnpm run dev:backend:viewer`                                                                                                          |
| Mobile app                               | `pnpm run dev:web:mobile`, then `pnpm run dev:mobile:ios` or `pnpm run dev:mobile:android`                                                                           |
| Agent chat                               | `pnpm --filter server run serve:provider-runtime` and `pnpm run dev:edge`                                                                                            |
| Obsidian plugin                          | `pnpm run dev:obsidian:plugin`                                                                                                                                       |

[CONTRIBUTING.md](CONTRIBUTING.md#local-development) lists every variant of
these commands and the environment variables.

The same rules hold whether you write the code or your agent does: your
agent reads [`AGENTS.md`](AGENTS.md) and follows it. On an instance, each
change also gets its `customizations/` entry, as described above.

### Install your own build on a server

The [install command](README.md#install) uses our release. To run your own changes on a
server, configure [your release inputs](.agents/core/deployment/install-memex.md#select-the-source),
build the bundle from your copy and run its installer on a fresh target:

```bash
pnpm run build:self-hosted
pnpm run build:self-hosted:bundle
rsync -a build/self-hosting/bundle/ you@your-server:memex/
ssh you@your-server 'cd memex && ./install.sh --url https://memex.example.com'
```

### Publish a change

Say “Publish this change” to run the [publication workflow](.agents/core/development/memex-change.md#publish-this-change).
It verifies the change locally, merges it and checks the configured deployment.
A custom release needs its own update source.

For local verification alone, integrate the destination branch into your
change branch, commit and run `pnpm run publish:verify <base-ref>`. For
example, use `origin/main` when that is the fork's destination or `main`
for a local branch. Sign in to Claude Code and Codex for model review.
The command records evidence inside Git's worktree directory. It does
not push, post comments, merge or deploy. No CI account is required.

Add repository-specific review reporting and required checks to the
project publishing guide. In `deployment/AGENTS.md`, describe only the
steps your host adds or changes, such as staging, rollout order or health
checks. The agent inherits the remaining defaults and all safety gates.
