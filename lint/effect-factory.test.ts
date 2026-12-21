import assert from "node:assert/strict";
import test from "node:test";
import { lint } from "./lint-fixture.ts";

const RULE = "stack(effect-factory)";
const file = (name: string) => `client/src/features/notes/ui/${name}.ts`;
const logic = (
  members: string[],
  plugins = "saves: () => new KeyedSavesPlugin()",
) =>
  [
    'import { Effect } from "effect";',
    "export class NotesLogic extends Logic<any, any> {",
    `  constructor(deps: any) { super({ deps, plugins: { ${plugins} } }); }`,
    ...members,
    "}",
    "",
  ].join("\n");

test("finds the inline async factories of tasks, keyed saves, and the run option of a cache", async (context) => {
  const problems = await lint(
    context,
    {
      [file("task-logic")]: logic([
        '  load() { return this.executeTask("load", async () => { await this.deps.api.get(); }); }',
      ]),
      [file("function-logic")]: logic([
        '  load() { return this.executeTask("load", async function () { await get(); }); }',
      ]),
      [file("saves-logic")]: logic([
        "  remove(id: string) { return this.plugins.saves.save(id, async () => { await this.deps.api.remove(id); }); }",
      ]),
      [file("page-logic")]: logic(
        [
          "  approveAll() { return this.plugins.rows.savePage(async () => { await this.deps.api.approve(); }); }",
        ],
        "rows: () => { return new KeyedSavesPlugin(); }",
      ),
      [file("cache-plugin")]: logic([
        '  private readonly load = new CachedLoad({ signal: () => this.signal, run: (work) => this.executeTask("load", work), fetch: () => Effect.succeed(1), store: () => {} });',
      ]),
      [file("allowed-logic")]: logic(
        [
          '  load() { return this.executeTask("load", () => this.loadEffect()); }',
          '  save() { return this.executeTask("save", () => Effect.gen({ self: this }, function* () { yield* Effect.tryPromise({ try: async (signal) => this.deps.sdk.send({ signal }), catch: (error) => error }); })); }',
          "  remove(id: string) { return this.plugins.saves.save(id, () => this.removeEffect(id)); }",
          "  write(id: string) { return this.deps.api.save(id, async () => { await get(); }); }",
          "  edit(id: string) { return this.plugins.draft.save(id, async () => { await get(); }); }",
          "  other(id: string) { const { saves } = this.plugins; return saves.save(id, async () => { await get(); }); }",
          '  async submit() { await this.executeTask("submit", () => this.submitEffect()); }',
          '  private readonly cache = new CachedLoad({ signal: () => this.signal, runEffect: (work) => this.executeTask("load", work), fetch: async () => 1, store: () => {} });',
        ],
        "saves: () => new KeyedSavesPlugin(), draft: () => new NoteDraftPlugin()",
      ),
      [file("task-logic.test")]: logic([
        '  load() { return this.executeTask("load", async () => { await get(); }); }',
      ]),
      "client/touchpoints/web/auth/entry-logic.ts": logic([
        '  load() { return this.executeTask("load", async () => { await get(); }); }',
      ]),
      "client/touchpoints/web/auth/entry-logic.test.ts": logic([
        '  load() { return this.executeTask("load", async () => { await get(); }); }',
      ]),
    },
    { rules: { "stack/effect-factory": "error" } },
  );

  assert.deepEqual(
    problems.filter((problem) => problem.endsWith(RULE)),
    [
      "client/src/features/notes/ui/cache-plugin.ts: stack(effect-factory)",
      "client/src/features/notes/ui/function-logic.ts: stack(effect-factory)",
      "client/src/features/notes/ui/page-logic.ts: stack(effect-factory)",
      "client/src/features/notes/ui/saves-logic.ts: stack(effect-factory)",
      "client/src/features/notes/ui/task-logic.ts: stack(effect-factory)",
      "client/touchpoints/web/auth/entry-logic.ts: stack(effect-factory)",
    ],
  );
});

test("is off in the lint of the whole tree, so old code passes", async (context) => {
  const problems = await lint(context, {
    [file("task-logic")]: logic([
      '  load() { return this.executeTask("load", async () => { await get(); }); }',
    ]),
  });

  assert.deepEqual(
    problems.filter((problem) => problem.endsWith(RULE)),
    [],
  );
});
