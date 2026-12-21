# Make commits

Make one commit for each feature, fix or improvement. Inspect the full diff
unless context already explains it. Group each independently reviewable,
reversible or cherry-pickable outcome with its tests, migrations, generated
files and docs. Never split one behavior by file type. Commit a fix that
works without a feature, with its regression test, apart from the feature,
so a template sync can take it.
Preserve unrelated work. Stage only matching files or hunks, never the whole
tree blindly. Review each
staged diff for scope and completeness before committing. Repeat per outcome.

## Commit messages

Write a specific plain-English subject without prefixes like `fix:`.
Describe the requested outcome including corrections. Give known reasons
and important changes in short bullets. Omit private details and process
instructions. For a fix that works without the feature, name the existing
problem in the subject and explain prerequisites in the body. A review fix
describes only its own purpose.

Use `git commit -F <message-file>` for multiline messages. Avoid literal
`\n` in `git commit -m`. Verify with `git log -1 --format=%B`.

```text
Prevent duplicate results across search pages

- Show each result once across consecutive pages.
- Order equal scores by result ID.
```

Avoid vague or mixed subjects such as `Update search and clean up some tests`.
