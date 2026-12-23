import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PULL_IMPORT_SETTINGS } from "./pull-import-definitions";
import { setupObsidianTestApp } from "./test-obsidian-app";
import {
  createTestPlugin,
  IMPORT_DATA,
  OLD_CURSOR,
  PAGE_UPDATED_AT,
  seedImportPages,
} from "./test-obsidian-plugin";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    setupContext: vi.fn(),
    getDatabaseClient: vi.fn(),
    getSession: vi.fn(),
  },
}));

vi.mock("@/features/ui-theme/utils/shadow-root-styles", () => ({
  attachUiStylesToShadowRoot: () => undefined,
}));

vi.mock("../web/web-platform-setup", () => ({
  setupWebPlatformContext: () => mocks.setupContext(),
}));

vi.mock("@/features/core/live/setup/database-client", async (original) => ({
  ...(await original<
    typeof import("@/features/core/live/setup/database-client")
  >()),
  getDatabaseClient: () => mocks.getDatabaseClient(),
  getMemexAuthClient: () => ({
    getSession: () => mocks.getSession(),
    restoreSession: async () => undefined,
    subscribe: () => () => undefined,
  }),
}));

async function setupImport() {
  const app = await setupObsidianTestApp();
  await seedImportPages(app);
  mocks.setupContext.mockImplementation(async () => app.context);
  mocks.getDatabaseClient.mockReturnValue(app.db);
  mocks.getSession.mockResolvedValue(app.first);
  const host = createTestPlugin(IMPORT_DATA);
  return {
    app,
    ...host,
    cursor: () => Date.parse(host.savedImport().lastFetchedUpdatedAt ?? ""),
  };
}

describe("Obsidian pull import interruption", () => {
  it("finishes the batch and saves the cursor when the plugin unloads during its first note", async () => {
    const { plugin, vault, cursor } = await setupImport();
    const write = vault.holdNext("create", "Inbox");
    await plugin.onload();
    await write.reached;
    const unloaded = plugin.onunload();
    write.release();
    await unloaded;
    const notes = vault.notes("Inbox").map(([, text]) => text);
    expect(notes).toHaveLength(2);
    expect(notes.join()).toContain("As We May Think");
    expect(notes.join()).toContain("Zettelkasten");
    expect(cursor()).toBe(Date.parse(PAGE_UPDATED_AT));
  });

  it("stops before the first note and keeps the cursor when the plugin unloads", async () => {
    const { app, plugin, vault, savedImport } = await setupImport();
    const poll = app.holdNext("memex_poll_obsidian_imports");
    await plugin.onload();
    await poll.reached;
    // The first read after the poll is the template of the first note.
    const read = vault.holdNext(
      "read",
      DEFAULT_PULL_IMPORT_SETTINGS.templatesFolderPath,
    );
    poll.release();
    await read.reached;
    const unloaded = plugin.onunload();
    read.release();
    await unloaded;
    expect(vault.notes("Inbox")).toHaveLength(0);
    expect(savedImport().lastFetchedUpdatedAt).toBe(OLD_CURSOR);
  });

  it("finishes an accepted note and a folder rename after a pane closes", async () => {
    const { plugin, vault, createPane, savedImport, cursor } =
      await setupImport();
    const write = vault.holdNext("create", "Inbox");
    await plugin.onload();
    const pane = createPane();
    await pane.onOpen();
    await write.reached;
    await pane.onClose();
    write.release();
    await vi.waitFor(() => expect(cursor()).toBe(Date.parse(PAGE_UPDATED_AT)));
    expect(vault.notes("Inbox")).toHaveLength(2);

    vault.renameFolder("Inbox", "Archive");
    await vi.waitFor(() =>
      expect(savedImport().rules[0].targetFolderPath).toBe("Archive"),
    );
  });
});
