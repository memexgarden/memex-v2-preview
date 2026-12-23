// @vitest-environment jsdom

import { afterEach, expect, test, vi } from "vitest";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { createDemoContext } from "./create-demo-context";

const STORAGE_KEY = "memex-demo-shadow:session-1";
const demoMode = {
  enabled: true as const,
  slug: "research",
  shadowSessionId: "session-1",
};

let dispose: (() => unknown) | undefined;
afterEach(async () => {
  await dispose?.();
  dispose = undefined;
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

async function start() {
  const context = await createDemoContext({
    demoMode,
    modules: {
      tagPicker: { getTagFolders: async () => [] },
    } as unknown as BackgroundModuleRemoteInterfaces,
  });
  dispose = () => context.dispose();
  const { tagPicker } = context.modules;
  return {
    addFolder: () => tagPicker.createFolder("Papers", "", "folder-1"),
    folderNames: async () =>
      (await tagPicker.getTagFolders()).map((folder) => folder.name),
  };
}

test("keeps the demo data in the session storage of the tab", async () => {
  const { addFolder, folderNames } = await start();
  expect(await folderNames()).not.toContain("Papers");

  await addFolder();

  expect(await folderNames()).toContain("Papers");
  expect(window.sessionStorage.getItem(STORAGE_KEY)).toContain("Papers");
});

test("starts with the default data when the stored value is wrong", async () => {
  window.sessionStorage.setItem(STORAGE_KEY, "{");

  const { folderNames } = await start();

  expect(await folderNames()).toEqual(["Root"]);
});

test("reads the default data and reports a failed write when the browser blocks the storage", async () => {
  vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  });

  const { addFolder, folderNames } = await start();

  expect(await folderNames()).toEqual(["Root"]);
  await expect(addFolder()).rejects.toThrow("The operation is insecure.");
});
