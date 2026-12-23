# Issue tracking

Use [beads](../../docs/agents/beads.md) through `pnpm exec bd`. These rules
replace the instructions of beads. Never run bare `bd init` (it disables
secret checks), `bd prime`, `bd setup`, `bd hooks` or `bd remember`. When the
database is missing, [join](../../docs/agents/beads.md#join-a-project-that-uses-beads)
the project.

- Run `pnpm exec bd dolt pull` before any other beads command each session.
  After changes run `pnpm exec bd dolt push`. Neither needs permission. If
  the push is behind, pull and retry. Never use `bd dolt push --force`.
- Keep secrets and private data out of issues. Beads is authoritative. For
  GitHub mirrors use only `pnpm exec bd github sync --push-only`, then push
  Dolt again. Never run `bd github pull` or a sync without `--push-only`.
  Supply `GITHUB_TOKEN` through the environment. Never save `github.token`
  in tracked configuration.
- Single-session tasks need no issue. For tracked work use
  `pnpm exec bd ready`, `pnpm exec bd show <ID>` and
  `pnpm exec bd update <ID> --claim`. Record step-specific choices with
  `--design`. Finish with `pnpm exec bd close <ID> --reason="..."`.
- File unrelated problems with actionable descriptions. Report their IDs and
  continue without fixing them unless asked. Priorities range from 0
  (critical) to 4 (backlog).
- For multiple sessions or pull requests, create an epic and one actionable
  child per step. Record dependencies. Do not write plan files.

```sh
pnpm exec bd create --title="..." --description="..." --type=bug --priority=2
pnpm exec bd create --type=epic --title="..." --description="..."
pnpm exec bd create --parent=<epic ID> --type=task --title="..." --description="..."
pnpm exec bd dep add <step> <prerequisite>
```

File [release steps](../../docs/agents/beads.md#release-steps) in the same
change for each deployment requirement. End the commit subject with the ID
in parentheses. Give only their IDs in the handoff.
