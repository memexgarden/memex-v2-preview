import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

// Each case runs the check as CI does, in a small Git repository.
const SCRIPT = fileURLToPath(new URL("./check-effect.ts", import.meta.url));
const UI = "client/src/features/notes/ui";

const HEADER = [
  'import { Effect } from "effect";',
  'import { CachedLoad } from "../../core/logic/cached-load.js";',
  'import { KeyedSavesPlugin } from "../../core/logic/keyed-saves-plugin.js";',
  'import { Logic } from "@app/common/features/core/logic/logic";',
  "",
  "export class NotesLogic extends Logic<any, any> {",
  "  constructor(deps: any) {",
  "    super({ deps, plugins: { saves: () => new KeyedSavesPlugin() } });",
  "  }",
];
const CACHE = [
  "  private readonly cache = new CachedLoad({",
  "    signal: () => this.signal,",
  '    run: (work) => this.executeTask("loadAll", work),',
  "    fetch: async () => this.deps.api.list(),",
  "    store: () => undefined,",
  "  });",
];
const LOAD = [
  "  load() {",
  '    return this.executeTask("load", async () => {',
  "      const notes = await this.deps.api.list();",
  "      this.setState({ notes });",
  "    });",
  "  }",
];
const REMOVE = [
  "  remove(id: string) {",
  "    return this.plugins.saves.save(id, async () => {",
  "      await this.deps.api.remove(id);",
  '      this.deps.log.info("removed");',
  "    });",
  "  }",
];
const RENAME = [
  "  rename(title: string) {",
  "    this.setState({ title });",
  "  }",
];

const source = (...members: string[][]) =>
  [...HEADER, ...members.flatMap((member) => ["", ...member]), "}", ""].join(
    "\n",
  );
const LEGACY = source(CACHE, LOAD, REMOVE, RENAME);
const edit = (text: string, from: string, to: string) => {
  assert.ok(text.includes(from), from);
  return text.replace(from, to);
};

const LAZY_LOAD = [
  "  load() {",
  '    return this.executeTask("load", () =>',
  "      Effect.gen({ self: this }, function* () {",
  "        const notes = yield* Effect.tryPromise({",
  "          try: (signal) => this.deps.api.list({ all: true, signal }),",
  "          catch: (error) => error,",
  "        });",
  "        this.setState({ notes });",
  "      }),",
  "    );",
  "  }",
];

function git(repo: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
}

function write(repo: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  }
}

function repository(
  context: TestContext,
  files: Record<string, string>,
  branch = "main",
): string {
  const repo = mkdtempSync(path.join(os.tmpdir(), "check-effect-test-"));
  context.after(() => rmSync(repo, { recursive: true, force: true }));
  git(repo, "init", "--quiet", "--initial-branch", branch);
  git(repo, "config", "user.email", "test@example.test");
  git(repo, "config", "user.name", "Test");
  write(repo, files);
  git(repo, "add", "--all");
  git(repo, "commit", "--quiet", "-m", "base");
  git(repo, "switch", "--quiet", "-c", "feature");
  return repo;
}

function check(repo: string, args: string[] = [], env: NodeJS.ProcessEnv = {}) {
  const inherited = { ...process.env };
  for (const name of ["CI", "GITHUB_EVENT_NAME", "GITHUB_EVENT_PATH"]) {
    delete inherited[name];
  }
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: repo,
    encoding: "utf8",
    env: { ...inherited, ...env },
  });
  const findings = result.stderr.split("\n").flatMap((line) => {
    const match = /^(.+?:\d+):\d+: (\S+ \S+)/.exec(line);
    return match ? [`${match[1]} ${match[2]}`] : [];
  });
  return { ...result, findings };
}

const lineOf = (text: string, needle: string) =>
  text.split("\n").findIndex((line) => line.includes(needle)) + 1;

test("reports new and changed operations, and passes old ones, moves, and other changes", (context) => {
  const names = [
    "adjacent",
    "format",
    "edit",
    "delete",
    "new-task",
    "cache",
    "moved",
    "gone",
    "source",
    "target",
  ];
  const repo = repository(
    context,
    Object.fromEntries(
      names.map((name) => [
        `${UI}/${name}-logic.ts`,
        name === "target" ? source(RENAME) : LEGACY,
      ]),
    ),
  );
  const at = (name: string) => `${UI}/${name}-logic.ts`;
  const changed: Record<string, string> = {
    [at("adjacent")]: edit(LEGACY, "{ title }", "{ title: title.trim() }"),
    [at("format")]: edit(
      LEGACY,
      LOAD.slice(1, 5).join("\n"),
      [
        "    // Loads the notes.",
        "    return this.executeTask('load', async (): Promise<void> => {",
        "      type Notes = unknown[];",
        "      const notes = (await this.deps.api.list()) as Notes;",
        "",
        "      this.setState({",
        "        notes,",
        "      });",
        "    });",
      ].join("\n"),
    ),
    [at("edit")]: edit(LEGACY, "api.list();", "api.list({ all: true });"),
    [at("delete")]: edit(LEGACY, '\n      this.deps.log.info("removed");', ""),
    [at("new-task")]: edit(
      LEGACY,
      RENAME[0]!,
      '  refresh() {\n    return this.executeTask("refresh", async () => {\n      await this.deps.api.refresh();\n    });\n  }\n\n' +
        RENAME[0],
    ),
    [at("cache")]: edit(LEGACY, "api.list(),", "api.list({ all: true }),"),
    [at("source")]: source(CACHE, REMOVE, RENAME),
    [at("target")]: source(LOAD, RENAME),
    [at("lazy")]: source(LAZY_LOAD, [
      "  remove(id: string) {",
      "    return this.plugins.saves.save(id, () => this.removeEffect(id));",
      "  }",
      "  async submit(): Promise<void> {",
      "    await this.load();",
      "  }",
      "  write(id: string) {",
      "    return this.deps.api.save(id, async () => this.deps.api.flush());",
      "  }",
    ]),
    [at("waived")]: source([
      "  upload() {",
      "    // oxlint-disable-next-line stack/effect-factory -- The SDK resolves only a Promise. Follow-up: #123.",
      '    return this.executeTask("upload", async () => this.deps.sdk.upload());',
      "  }",
    ]),
    [`${UI}/notes-new.test.ts`]: source([
      '  load() { return this.executeTask("load", async () => {}); }',
    ]),
  };
  write(repo, changed);
  git(repo, "mv", at("moved"), at("renamed"));
  git(repo, "rm", "--quiet", at("gone"));
  const untracked = source([
    "  load() {",
    '    return this.executeTask("fresh", async () => {',
    "      await this.deps.api.fresh();",
    "    });",
    "  }",
  ]);
  const staged = source([
    "  approveAll() {",
    "    return this.plugins.saves.savePage(async () => {",
    "      await this.deps.api.approveAll();",
    "    });",
    "  }",
    "",
    ...CACHE.map((line) => line.replace("loadAll", "loadPage")),
  ]);
  write(repo, { [at("fresh")]: untracked, [at("staged")]: staged });
  git(repo, "add", at("staged"));

  const failed = check(repo);
  assert.equal(failed.status, 1, failed.stdout + failed.stderr);
  const line = (name: string, text: string, needle: string) =>
    `${at(name)}:${lineOf(text, needle)}`;
  assert.deepEqual(failed.findings, [
    `${line("cache", changed[at("cache")]!, "new CachedLoad")} This \`CachedLoad\``,
    `${line("delete", changed[at("delete")]!, "saves.save(")} \`this.plugins.saves.save\` gets`,
    `${line("edit", changed[at("edit")]!, '"load"')} \`this.executeTask\` gets`,
    `${line("fresh", untracked, '"fresh"')} \`this.executeTask\` gets`,
    `${line("new-task", changed[at("new-task")]!, '"refresh"')} \`this.executeTask\` gets`,
    `${line("staged", staged, "savePage(")} \`this.plugins.saves.savePage\` gets`,
    `${line("staged", staged, "new CachedLoad")} This \`CachedLoad\``,
  ]);
  assert.match(failed.stderr, /code-architecture\.md#effect-for-async-work/);

  // The same branch after the change to Effect.
  const lazyCache = (text: string) =>
    edit(
      edit(text, "run: (work)", "runEffect: (work)"),
      /fetch: async \(\) => this\.deps\.api\.list\([^)]*\),/.exec(text)![0],
      "fetch: () => Effect.succeed([]),",
    );
  write(repo, {
    [at("cache")]: lazyCache(changed[at("cache")]!),
    [at("delete")]: edit(
      changed[at("delete")]!,
      "save(id, async () => {\n      await this.deps.api.remove(id);\n    });",
      "save(id, () => this.removeEffect(id));",
    ),
    [at("edit")]: source(CACHE, LAZY_LOAD, REMOVE, RENAME),
    [at("fresh")]: source([
      "  load() {",
      '    return this.executeTask("fresh", () => this.freshEffect());',
      "  }",
    ]),
    [at("new-task")]: edit(
      changed[at("new-task")]!,
      '"refresh", async () => {\n      await this.deps.api.refresh();\n    });',
      '"refresh", () => this.refreshEffect());',
    ),
    [at("staged")]: lazyCache(
      edit(
        staged,
        "savePage(async () => {\n      await this.deps.api.approveAll();\n    });",
        "savePage(() => this.approveAllEffect());",
      ),
    ),
  });
  const passed = check(repo);
  assert.equal(passed.status, 0, passed.stdout + passed.stderr);
  assert.match(passed.stdout, /No new Promise factory/);
});

test("a copy of an old operation fails in the check of a pull request in CI", (context) => {
  const repo = repository(context, { [`${UI}/old-logic.ts`]: LEGACY });
  const base = git(repo, "rev-parse", "main");
  write(repo, { [`${UI}/copy-logic.ts`]: LEGACY });
  git(repo, "add", "--all");
  git(repo, "commit", "--quiet", "-m", "copy");
  const head = git(repo, "rev-parse", "HEAD");
  // CI checks out the merge of the pull request into its base.
  git(repo, "switch", "--quiet", "--detach", "main");
  git(repo, "merge", "--quiet", "--no-ff", "-m", "merge", "feature");
  const event = path.join(repo, "..", `${path.basename(repo)}-event.json`);
  context.after(() => rmSync(event, { force: true }));
  const ci = (payload: object) => {
    writeFileSync(event, JSON.stringify(payload));
    return check(repo, [], {
      CI: "true",
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_EVENT_PATH: event,
    });
  };

  const merged = ci({
    pull_request: { base: { sha: base }, head: { sha: head } },
  });
  assert.equal(merged.status, 1, merged.stdout + merged.stderr);
  assert.equal(merged.findings.length, 3);
  assert.ok(
    merged.findings.every((finding) =>
      finding.startsWith(`${UI}/copy-logic.ts:`),
    ),
  );

  const unknownBase = ci({ pull_request: { base: { sha: "f".repeat(40) } } });
  assert.equal(unknownBase.status, 1);
  assert.match(unknownBase.stderr, /no base commit/);
});

test("says when it has no base, and fails without one in CI", (context) => {
  const repo = repository(context, { [`${UI}/old-logic.ts`]: LEGACY }, "trunk");
  write(repo, { [`${UI}/new-logic.ts`]: LEGACY });

  const local = check(repo);
  assert.equal(local.status, 0);
  assert.match(local.stdout, /did not run/);

  const ci = check(repo, [], { CI: "true" });
  assert.equal(ci.status, 1);
  assert.match(ci.stderr, /no base/);

  const wrong = check(repo, ["--base", "missing"]);
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /not a commit/);

  const explicit = check(repo, ["--base", "trunk"]);
  assert.equal(explicit.status, 1);
  assert.equal(explicit.findings.length, 3);
});

test("in a project, skips the files that the template owns", (context) => {
  const owned = `${UI}/owned-logic.ts`;
  const own = `${UI}/own-logic.ts`;
  const taken = `${UI}/taken-logic.ts`;
  const repo = repository(context, {
    [owned]: LEGACY,
    [own]: LEGACY,
    [taken]: LEGACY,
    "scripts/template-paths.json": JSON.stringify({
      templateOwned: [owned, taken],
    }),
    "template-version.json": JSON.stringify({
      template: "https://example.test/template.git",
      commit: "0".repeat(40),
      skipped: [],
      ownPaths: [{ path: taken, reason: "The project changes it." }],
    }),
  });
  const changed = edit(LEGACY, "api.list();", "api.list({ all: true });");
  write(repo, { [owned]: changed, [own]: changed, [taken]: changed });

  const result = check(repo);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.deepEqual(
    result.findings.map((finding) => finding.split(":")[0]),
    [own, taken],
  );
});

test("passes when lint ignores every changed file", (context) => {
  const file = `${UI}/copied-logic.ts`;
  const repo = repository(context, {
    [file]: LEGACY,
    ".eslintignore": `${file}\n`,
  });
  write(repo, {
    [file]: edit(LEGACY, "api.list();", "api.list({ all: true });"),
  });

  const result = check(repo);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

const files = (result: { findings: string[] }) =>
  result.findings.map((finding) => finding.split(":")[0]);

test("checks the folders that a project lists in effectSourceRoots", (context) => {
  const web = "client/touchpoints/web/auth/entry-logic.ts";
  const mobile = "client/touchpoints/mobile/src/entry-logic.ts";
  const old = `${UI}/old-logic.ts`;
  const repo = repository(context, {
    [web]: LEGACY,
    [mobile]: LEGACY,
    [old]: LEGACY,
  });
  const changed = edit(LEGACY, "api.list();", "api.list({ all: true });");
  write(repo, {
    [web]: changed,
    [mobile]: changed,
    [old]: changed,
    "client/touchpoints/web/auth/entry-logic.test.ts": [
      "export class EntryLogic {",
      "  load() {",
      '    return this.executeTask("load", async () => { await this.deps.api.list(); });',
      "  }",
      "}",
      "",
    ].join("\n"),
  });

  const without = check(repo);
  assert.equal(without.status, 1, without.stdout + without.stderr);
  assert.deepEqual(files(without), [old]);

  write(repo, {
    "lint.project.json": JSON.stringify({
      effectSourceRoots: [
        "client/touchpoints/web",
        "client/touchpoints/mobile/src/",
      ],
    }),
  });
  const listed = check(repo);
  assert.equal(listed.status, 1, listed.stdout + listed.stderr);
  assert.deepEqual(files(listed), [mobile, web, old].toSorted());

  write(repo, {
    "lint.project.json": JSON.stringify({ effectSourceRoots: ["../outside"] }),
  });
  const outside = check(repo);
  assert.equal(outside.status, 1);
  assert.match(
    outside.stderr,
    /must be a folder path from the repository root/,
  );

  write(repo, {
    "lint.project.json": JSON.stringify({
      effectSourceRoots: ["client/missing"],
    }),
  });
  const missing = check(repo);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /does not exist/);
});

test("the check of a push compares with the commit before the push", (context) => {
  const repo = repository(context, { [`${UI}/old-logic.ts`]: LEGACY });
  const before = git(repo, "rev-parse", "HEAD");
  write(repo, {
    [`${UI}/old-logic.ts`]: edit(
      LEGACY,
      "api.list();",
      "api.list({ all: true });",
    ),
  });
  git(repo, "commit", "--quiet", "--all", "-m", "change");
  const event = path.join(repo, "..", `${path.basename(repo)}-push.json`);
  context.after(() => rmSync(event, { force: true }));
  const push = (payload: object) => {
    writeFileSync(event, JSON.stringify(payload));
    return check(repo, [], {
      CI: "true",
      GITHUB_EVENT_NAME: "push",
      GITHUB_EVENT_PATH: event,
    });
  };

  const changed = push({ before });
  assert.equal(changed.status, 1, changed.stdout + changed.stderr);
  assert.equal(changed.findings.length, 1);
  assert.match(changed.stderr, /the commit before the push/);

  const first = push({ before: "0".repeat(40) });
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.match(first.stdout, /did not run: this push made the branch/);

  const unknown = push({ before: "f".repeat(40) });
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /no commit from before the push/);
});
