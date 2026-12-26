import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findBackgroundLogicBundleProblems } from "./background-logic-bundles";

const WEB_ONLY = [
  "auth/logic/connect-instance-approval-background-logic.ts",
  "demo-mode/logic/demo-shadow-background-logic.ts",
  "entitlements/logic/onboarding-offer-background-logic.ts",
  "demo-mode/logic/landing-demo-session-background-logic.ts",
  "website-session/logic/website-session-background-logic.ts",
  "blog/logic/blog-background-logic.ts",
  "marketing-image/logic/marketing-image-background-logic.ts",
];
const TAG_PICKER = "tag-picker/logic/tag-picker-background-logic.ts";

let rootDir: string;

function writeFeature(file: string, className: string) {
  const path = join(rootDir, "client/src/features", file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `export class ${className} {}\n`);
}

function pascal(file: string) {
  return (file.split("/").pop() ?? "")
    .replace(/\.ts$/, "")
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function featureId(file: string) {
  return join(rootDir, "client/src/features", file);
}

function makeContext(
  graph: Record<
    string,
    { entry?: boolean; imports?: string[]; lazy?: string[] }
  >,
) {
  return {
    getModuleIds: () => Object.keys(graph)[Symbol.iterator](),
    getModuleInfo: (id: string) => {
      const node = graph[id];
      return node
        ? {
            isEntry: node.entry ?? false,
            importedIds: node.imports ?? [],
            dynamicallyImportedIds: node.lazy ?? [],
          }
        : null;
    },
  };
}

function run(graph: Parameters<typeof makeContext>[0]) {
  return findBackgroundLogicBundleProblems({
    context: makeContext(graph),
    rootDir,
  });
}

const background = () =>
  join(rootDir, "client/touchpoints/extension/background.ts");
const contentScript = () =>
  join(rootDir, "client/touchpoints/extension/content-script.tsx");
const options = () => join(rootDir, "client/touchpoints/extension/options.tsx");

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), "background-logic-bundles-"));
  for (const file of [...WEB_ONLY, TAG_PICKER])
    writeFeature(file, pascal(file));
});

afterEach(() => {
  rmSync(rootDir, { recursive: true, force: true });
});

describe("findBackgroundLogicBundleProblems", () => {
  it("passes when only the background entry reaches Background Logic", () => {
    expect(
      run({
        [background()]: { entry: true, lazy: [featureId(TAG_PICKER)] },
        [contentScript()]: { entry: true },
        [featureId(TAG_PICKER)]: {},
      }),
    ).toEqual([]);
  });

  it("names the import chain when a content script reaches it lazily", () => {
    const helper = join(rootDir, "client/src/helper.ts");
    const problems = run({
      [background()]: { entry: true, imports: [featureId(TAG_PICKER)] },
      [contentScript()]: { entry: true, imports: [helper] },
      [helper]: { lazy: [featureId(TAG_PICKER)] },
      [featureId(TAG_PICKER)]: {},
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("content-script bundle");
    expect(problems[0]).toContain(
      "client/touchpoints/extension/content-script.tsx -> client/src/helper.ts -> client/src/features/tag-picker/logic/tag-picker-background-logic.ts",
    );
  });

  it("fails when options reach it statically", () => {
    const problems = run({
      [background()]: { entry: true, imports: [featureId(TAG_PICKER)] },
      [options()]: { entry: true, imports: [featureId(TAG_PICKER)] },
      [featureId(TAG_PICKER)]: {},
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("options bundle");
  });

  it("fails when the background entry does not reach a Background Logic file", () => {
    const problems = run({ [background()]: { entry: true } });
    expect(problems).toEqual([
      expect.stringContaining(
        "client/src/features/tag-picker/logic/tag-picker-background-logic.ts is Background Logic but the extension background worker does not register it.",
      ),
    ]);
  });

  it("ignores the test support files of Background Logic", () => {
    writeFeature(
      "tag-picker/logic/test-tag-picker-background-logic.ts",
      "TagPickerHarness",
    );
    expect(
      run({
        [background()]: { entry: true, imports: [featureId(TAG_PICKER)] },
        [featureId(TAG_PICKER)]: {},
      }),
    ).toEqual([]);
  });

  it("fails when a web-only entry is stale", () => {
    rmSync(featureId(WEB_ONLY[0]));
    const problems = run({
      [background()]: { entry: true, imports: [featureId(TAG_PICKER)] },
      [featureId(TAG_PICKER)]: {},
    });
    expect(problems).toEqual([
      expect.stringContaining(
        "connect-instance-approval-background-logic.ts is listed as web-only but is no longer",
      ),
    ]);
  });

  it("fails when a web-only module is reached by the background", () => {
    const problems = run({
      [background()]: {
        entry: true,
        imports: [featureId(TAG_PICKER), featureId(WEB_ONLY[1])],
      },
      [featureId(TAG_PICKER)]: {},
      [featureId(WEB_ONLY[1])]: {},
    });
    expect(problems).toEqual([
      expect.stringContaining(
        "demo-shadow-background-logic.ts is listed as web-only but the extension background worker reaches it",
      ),
    ]);
  });

  it("fails when the class name does not match the file name", () => {
    writeFeature(TAG_PICKER, "TagPickerLogic");
    const problems = run({
      [background()]: { entry: true, imports: [featureId(TAG_PICKER)] },
      [featureId(TAG_PICKER)]: {},
    });
    expect(problems).toEqual([
      expect.stringContaining(
        "must export a class named TagPickerBackgroundLogic",
      ),
    ]);
  });
});
