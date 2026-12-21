import assert from "node:assert/strict";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { lint, lintDirectory } from "./lint-fixture.ts";

const ui = (name: string) => `client/src/features/notes/ui/${name}`;
const only = (problems: string[], rule: string) =>
  problems.filter((problem) => problem.endsWith(`(${rule})`));

/** A copy of `lint/` beside a `lint.project.json`, which the plugins read. */
async function withProjectFile(context: TestContext, options: object) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lint-api-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  await cp(lintDirectory, path.join(directory, "lint"), { recursive: true });
  await writeFile(
    path.join(directory, "lint.project.json"),
    JSON.stringify(options),
  );
  return path.join(directory, "lint");
}

const call = (expression: string) =>
  `export async function run(deps: any, api: any) {\n  await ${expression};\n}\n`;

test("sends each write from a global plugin, or from a route of the no-cache list", async (context) => {
  const files = {
    [ui("notes-logic.ts")]: call('deps.api.notes[":noteId"].$put({})'),
    [ui("notes-page.tsx")]: call("api.notes.$post({})"),
    [ui("sign-in-logic.ts")]: call("deps.api.session.$post({})"),
    [ui("tags-logic.ts")]: call("deps.api.tags.$delete({})"),
    [ui("notes-global-plugin.ts")]: call('deps.api.notes[":noteId"].$put({})'),
    [ui("notes-logic.test.ts")]: call("deps.api.notes.$post({})"),
    "client/src/features/core/tests/seed.ts": call("api.notes.$post({})"),
    [ui("other-logic.ts")]: call("deps.client.notes.$post({})"),
    [ui("alias-logic.ts")]: [
      "export async function run(deps: any) {",
      '  const endpoint = deps.api.notes[":noteId"] as any;',
      "  const notes = endpoint;",
      "  await notes.$put({});",
      "}",
    ].join("\n"),
  };
  const plugins = await withProjectFile(context, {
    noCacheRoutes: [
      { route: "DELETE /api/tags", reason: "No cache has tags." },
    ],
  });

  assert.deepEqual(
    only(await lint(context, files, { plugins }), "api-writes"),
    [
      `${ui("alias-logic.ts")}: architecture(api-writes)`,
      `${ui("notes-logic.ts")}: architecture(api-writes)`,
      `${ui("notes-page.tsx")}: architecture(api-writes)`,
    ],
  );
  assert.deepEqual(only(await lint(context, files), "api-writes"), [
    `${ui("alias-logic.ts")}: architecture(api-writes)`,
    `${ui("notes-logic.ts")}: architecture(api-writes)`,
    `${ui("notes-page.tsx")}: architecture(api-writes)`,
    `${ui("tags-logic.ts")}: architecture(api-writes)`,
  ]);
});

test("loads server data in a global plugin, or in a file of the local-load list", async (context) => {
  const files = {
    [ui("notes-logic.ts")]: call("deps.api.notes.$get()"),
    [ui("export-logic.ts")]: call("deps.api.notes.export.$get()"),
    [ui("notes-global-plugin.ts")]: call("deps.api.notes.$get()"),
    [ui("notes-logic.test.ts")]: call("deps.api.notes.$get()"),
  };
  const plugins = await withProjectFile(context, {
    localLoads: [
      { file: ui("export-logic.ts"), reason: "One short export task." },
    ],
  });

  assert.deepEqual(only(await lint(context, files, { plugins }), "api-reads"), [
    `${ui("notes-logic.ts")}: architecture(api-reads)`,
  ]);
});

test("keeps components from reading a whole cache map", async (context) => {
  const problems = await lint(context, {
    [ui("notes-list.tsx")]: [
      "export function List({ state, notesById }: any) {",
      "  const a = Object.values(state.notesById);",
      "  const b = Object.keys(notesById);",
      "  const c = Object.entries(state.notes);",
      "  return [a, b, c];",
      "}",
    ].join("\n"),
    [ui("notes-logic.ts")]:
      "export const ids = (state: any) => Object.keys(state.notesById);\n",
  });

  assert.deepEqual(only(problems, "cache-map-reads"), [
    `${ui("notes-list.tsx")}: architecture(cache-map-reads)`,
    `${ui("notes-list.tsx")}: architecture(cache-map-reads)`,
  ]);
});

test("stops the names that change envelopes replaced, and a reload after a write", async (context) => {
  const files = {
    [ui("notes-global-plugin.ts")]: [
      "export function start(deps: any, load: any) {",
      "  deps.apiWriteEvents.listen(() => load.invalidate());",
      "}",
    ].join("\n"),
    "server/src/features/notes/handlers/notes-handlers.ts":
      "export const announceNoteChange = 1;\n",
  };
  const plugins = await withProjectFile(context, {
    removedNames: ["announceNoteChange"],
  });

  assert.deepEqual(
    only(await lint(context, files, { plugins }), "removed-names"),
    [
      `${ui("notes-global-plugin.ts")}: architecture(removed-names)`,
      `${ui("notes-global-plugin.ts")}: architecture(removed-names)`,
      "server/src/features/notes/handlers/notes-handlers.ts: architecture(removed-names)",
    ],
  );
});

test("refuses a no-cache route without a reason", async (context) => {
  const plugins = await withProjectFile(context, {
    noCacheRoutes: [{ route: "POST /api/tags", reason: " " }],
  });

  await assert.rejects(
    lint(context, { [ui("a.ts")]: "export {};\n" }, { plugins }),
  );
});
