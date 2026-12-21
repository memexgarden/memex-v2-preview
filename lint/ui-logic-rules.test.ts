import assert from "node:assert/strict";
import test from "node:test";
import { lint } from "./lint-fixture.ts";

const page = (name: string) => `client/src/features/notes/ui/${name}.tsx`;
const only = (problems: string[], rule: string) =>
  problems.filter((problem) => problem.endsWith(`(${rule})`));

const use = (deps: string) =>
  `export function Page({ app, id, save }: any) {\n  return useLogic({ LogicClass: NotesLogic, deps: ${deps} });\n}\n`;

test("keeps values that are new on each render out of the deps of useLogic", async (context) => {
  const problems = await lint(context, {
    [page("arrow")]: use("{ onSave: () => save() }"),
    [page("function")]: use("{ onSave: function () {} }"),
    [page("instance")]: use("{ client: new Client() }"),
    [page("call")]: use("{ notes: app.notes.list() }"),
    [page("element")]: use("{ icon: <span /> }"),
    [page("regex")]: use("{ pattern: /a/ }"),
    [page("nested")]: use("{ services: { list: [() => 1] } }"),
    [page("typed")]: use("{ onSave: (() => save()) as any }"),
    [page("local")]:
      `export function Page({ save }: any) {\n  const deps = { onSave: () => save() };\n  return useLogic({ LogicClass: NotesLogic, deps });\n}\n`,

    [page("allowed")]: [
      "const DEPS = { make: () => 1 };",
      "export function Page({ app, id, save }: any) {",
      "  useLogic({ LogicClass: NotesLogic, deps: { ...app, id, key: String(id), list: [id], services: { api: app.api } }, inputs: { onSave: () => save() } });",
      "  useLogic({ LogicClass: NotesLogic, deps: DEPS });",
      "  let mutable = { onSave: () => save() };",
      "  mutable = { onSave: save };",
      "  return useLogic({ LogicClass: NotesLogic, deps: mutable });",
      "}",
    ].join("\n"),
    "client/src/features/notes/ui/page.test.tsx": use(
      "{ onSave: () => save() }",
    ),
  });

  assert.deepEqual(
    only(problems, "logic-deps"),
    [
      "arrow",
      "call",
      "element",
      "function",
      "instance",
      "local",
      "nested",
      "regex",
      "typed",
    ].map((name) => `${page(name)}: stack(logic-deps)`),
  );
});

const effect = (lines: string[]) =>
  `import { useEffect, useLayoutEffect as useLayout } from "react";\nexport function Page() {\n${lines.join("\n")}\n}\n`;

test("asks each effect for the reason that it is kept", async (context) => {
  const problems = await lint(context, {
    [page("none")]: effect(["  useEffect(() => {});"]),
    [page("short")]: effect(["  // Effect: DOM", "  useEffect(() => {});"]),
    [page("blank-line")]: effect([
      "  // Effect: window resize listener keeps the width in step",
      "",
      "  useEffect(() => {});",
    ]),
    [page("block-comment")]: effect([
      "  /* Effect: window resize listener keeps the width in step */",
      "  useEffect(() => {});",
    ]),
    [page("other-comment")]: effect([
      "  // Keeps the width in step with the window size",
      "  useEffect(() => {});",
    ]),
    [page("aliased")]: effect(["  useLayout(() => {});"]),
    [page("chosen")]: effect([
      "  const useBoth = Math.random() ? useEffect : useLayout;",
      "  const useAgain = useBoth;",
      "  useAgain(() => {});",
    ]),
    [page("trailing")]: effect([
      "  const x = 1; // Effect: window resize listener keeps the width in step",
      "  useEffect(() => {});",
      "  return x;",
    ]),

    [page("allowed")]: effect([
      "  // Effect: window resize listener keeps the width in step",
      "  useEffect(() => {});",
      "  // The first line says something else.",
      "  // Effect: the document title follows the",
      "  // name of the open note",
      "  // oxlint-disable-next-line react/exhaustive-deps",
      "  useLayout(() => {});",
      "  // Effect: a timer that unmount must stop",
      "  const stop = useEffect(() => {});",
      "  return stop;",
    ]),
    "client/src/features/notes/ui/page.test.tsx": effect([
      "  useEffect(() => {});",
    ]),
  });

  assert.deepEqual(
    only(problems, "effect-reason"),
    [
      "aliased",
      "blank-line",
      "block-comment",
      "chosen",
      "none",
      "other-comment",
      "short",
      "trailing",
    ].map((name) => `${page(name)}: stack(effect-reason)`),
  );
});

const handler = (body: string) =>
  `import { useCallback } from "react";\nexport const keep = useCallback;\n${body}\n`;

test("moves handler logic out of components and hooks", async (context) => {
  const problems = await lint(context, {
    [page("await")]: handler(
      "export function Page({ api }: any) {\n  const save = async () => { await api.save(); };\n  return <button onClick={save} />;\n}",
    ),
    [page("try")]: handler(
      "export function Page({ api }: any) {\n  function save() { try { api.save(); } catch {} }\n  return <button onClick={save} />;\n}",
    ),
    [page("loop")]: handler(
      "export function Page({ items }: any) {\n  return <button onClick={() => { for (const item of items) item.save(); }} />;\n}",
    ),
    [page("branches")]: handler(
      "export function Page({ a, b }: any) {\n  const go = useCallback(() => { if (a) a(); if (b) b(); }, [a, b]);\n  return <button onClick={go} />;\n}",
    ),
    [page("statements")]: handler(
      "export function useSave({ a }: any) {\n  const save = () => { a(1); a(2); a(3); a(4); };\n  return save;\n}",
    ),
    [page("nested-jsx")]: handler(
      "export function Page({ rows }: any) {\n  return <ul>{rows.map((row: any) => <button onClick={async () => { await row.save(); }} />)}</ul>;\n}",
    ),

    [page("allowed")]: handler(
      [
        "export function Page({ logic, a }: any) {",
        "  const short = () => { if (a) a(); logic.save(); };",
        "  const renderRow = (row: any) => { const x = row.a; const y = row.b; if (x) return <i />; if (y) return <b />; return null; };",
        "  return <button onClick={() => logic.save(a)} onBlur={short}>{renderRow(a)}</button>;",
        "}",
        "async function helper(api: any) { await api.save(); }",
        "export const all = [helper];",
      ].join("\n"),
    ),
    "client/src/features/notes/ui/page.test.tsx": handler(
      "export function Page({ api }: any) {\n  const save = async () => { await api.save(); };\n  return <button onClick={save} />;\n}",
    ),
  });

  assert.deepEqual(
    only(problems, "render-handler-logic"),
    ["await", "branches", "loop", "nested-jsx", "statements", "try"].map(
      (name) => `${page(name)}: stack(render-handler-logic)`,
    ),
  );
});

const provider = (lines: string[]) =>
  `import { createContext } from "react";\nconst Notes = createContext<unknown>(null);\nconst NotesContext = Notes;\nexport function Provider({ children }: any) {\n${lines.join("\n")}\n}\n`;

test("keeps the state of a Logic out of a context value", async (context) => {
  const owned =
    "  const { logic, state } = useLogic({ LogicClass: NotesLogic, deps: {} });";
  const problems = await lint(context, {
    [page("whole-result")]: provider([
      "  const notes = useLogic({ LogicClass: NotesLogic, deps: {} });",
      "  return <Notes.Provider value={notes}>{children}</Notes.Provider>;",
    ]),
    [page("logic-and-state")]: provider([
      owned,
      "  return <Notes.Provider value={{ logic, state }}>{children}</Notes.Provider>;",
    ]),
    [page("renamed-state")]: provider([
      "  const { state: notes } = useLogic({ LogicClass: NotesLogic, deps: {} });",
      "  return <Notes value={notes}>{children}</Notes>;",
    ]),
    [page("derived")]: provider([
      owned,
      "  const value = { logic, title: state.title };",
      "  return <NotesContext value={value}>{children}</NotesContext>;",
    ]),
    [page("observed")]: provider([
      "  const state = useLogicState(children.logic);",
      "  return <Notes.Provider value={state}>{children}</Notes.Provider>;",
    ]),
    [page("selected")]: provider([
      "  const title = useLogicState(children.logic).title;",
      "  return <Notes.Provider value={{ title }}>{children}</Notes.Provider>;",
    ]),

    [page("allowed")]: provider([
      owned,
      "  const notes = useLogic({ LogicClass: NotesLogic, deps: {} });",
      "  const other = { state: 1 };",
      "  return <Notes.Provider value={logic}><Notes.Provider value={notes.logic}><Notes.Provider value={other}><Panel value={state}>{children}</Panel></Notes.Provider></Notes.Provider></Notes.Provider>;",
    ]),
    "client/src/features/notes/ui/page.test.tsx": provider([
      owned,
      "  return <Notes.Provider value={{ logic, state }}>{children}</Notes.Provider>;",
    ]),
  });

  assert.deepEqual(
    only(problems, "context-logic-state"),
    [
      "derived",
      "logic-and-state",
      "observed",
      "renamed-state",
      "selected",
      "whole-result",
    ].map((name) => `${page(name)}: stack(context-logic-state)`),
  );
});
