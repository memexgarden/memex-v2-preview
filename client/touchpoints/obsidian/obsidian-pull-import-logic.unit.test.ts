import { Effect, Fiber } from "effect";
import type { TAbstractFile, TFile } from "obsidian";
import { describe, expect, it } from "vitest";
import { ObsidianPullImportLogic } from "./obsidian-pull-import-logic";
import {
  DEFAULT_PULL_IMPORT_SETTINGS,
  type PullImportSettings,
} from "./pull-import-definitions";

const OLD_CURSOR = "2026-12-22T00:00:00.000Z";
const NEW_CURSOR = "2026-12-23T10:00:00.000Z";
const PAGES = ["As_We_May_Think", "Zettelkasten"];

function createImport(options: {
  beforeTagRead?: () => Promise<void>;
  beforeNote?: () => Promise<void>;
}) {
  const files = new Map<string, string>();
  let settings: PullImportSettings = {
    ...DEFAULT_PULL_IMPORT_SETTINGS,
    enabled: true,
    lastFetchedUpdatedAt: OLD_CURSOR,
    rules: [
      {
        id: "rule-1",
        name: "Inbox",
        enabled: true,
        contentTypes: ["web"],
        targetFolderPath: "Inbox",
      },
    ],
  };
  const logic = new ObsidianPullImportLogic({
    storage: {
      pollImports: async () => ({
        items: PAGES.map((page) => ({
          rule_id: "rule-1",
          rule_order: 0,
          content_id: page,
          library_id: "lib-1",
          content_type: "web",
          updated_at: NEW_CURSOR,
          metadata: {
            title: page,
            url: `https://en.wikipedia.org/wiki/${page}`,
            tag_ids: ["tag-1"],
          },
        })),
        next_updated_at: NEW_CURSOR,
        blocked_at: null,
        has_more: false,
      }),
      loadTagNames: async () => {
        await options.beforeTagRead?.();
        return ["history"];
      },
    },
    vaultStorage: {
      getFolderPaths: () => [],
      ensureFolder: async () => undefined,
      getFile: (path) =>
        files.has(path) ? ({ path, name: path } as TAbstractFile) : null,
      isMarkdownFile: (file): file is TFile => file.path.endsWith(".md"),
      createFile: async (path, contents) => {
        if (path.startsWith("Inbox/")) await options.beforeNote?.();
        files.set(path, contents);
        return { path, name: path } as TFile;
      },
      readFile: async (file) => files.get(file.path) ?? "",
      processFile: async () => undefined,
      findMarkdownFile: async () => null,
    },
    timerService: { scheduleRepeating: () => 1, cancel: () => undefined },
    getSettings: () => settings,
    updateSettings: async (next) => {
      settings = next;
    },
  });
  return {
    logic,
    notes: () => [...files.keys()].filter((path) => path.startsWith("Inbox/")),
    cursor: () => settings.lastFetchedUpdatedAt,
  };
}

/** Interrupts the run while its first call to the returned step is waiting. */
function createStep() {
  let start!: () => void;
  let finish!: () => void;
  const started = new Promise<void>((resolve) => (start = resolve));
  const finished = new Promise<void>((resolve) => (finish = resolve));
  return {
    started,
    finish: () => finish(),
    wait: () => {
      start();
      return finished;
    },
  };
}

describe("ObsidianPullImportLogic interruption", () => {
  it("finishes the batch and saves the cursor after the first note write starts", async () => {
    const step = createStep();
    const run = createImport({ beforeNote: step.wait });
    const fiber = Effect.runFork(run.logic.runOnceEffect());
    await step.started;
    const interrupted = Effect.runPromise(Fiber.interrupt(fiber));
    step.finish();
    await interrupted;
    expect(run.notes()).toHaveLength(2);
    expect(run.cursor()).toBe(NEW_CURSOR);
  });

  it("stops before the first note write and keeps the cursor", async () => {
    const step = createStep();
    const run = createImport({ beforeTagRead: step.wait });
    const fiber = Effect.runFork(run.logic.runOnceEffect());
    await step.started;
    const interrupted = Effect.runPromise(Fiber.interrupt(fiber));
    step.finish();
    await interrupted;
    expect(run.notes()).toHaveLength(0);
    expect(run.cursor()).toBe(OLD_CURSOR);
  });
});
