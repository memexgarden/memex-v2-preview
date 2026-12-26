import type { EventRef, WorkspaceLeaf } from "obsidian";
import { onTestFinished } from "vitest";
import MemexObsidianPlugin from "./main";
import type { MemexObsidianSettings } from "./pull-import-definitions";
import type { ObsidianTestApp } from "./test-obsidian-app";
import { createTestVault } from "./test-obsidian-vault";
import type { MemexSidebarView } from "./view";

export const OLD_CURSOR = "2026-12-22T00:00:00.000Z";
export const PAGE_UPDATED_AT = "2026-12-23T10:00:00.000Z";

/** Plugin data with one rule that imports web pages into `Inbox`. */
export const IMPORT_DATA = {
  pullImport: {
    enabled: true,
    pollIntervalMinutes: 5,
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
  },
};

/** Saves two indexed pages in the library of the signed-in account. */
export async function seedImportPages(app: ObsidianTestApp): Promise<void> {
  for (const title of ["As We May Think", "Zettelkasten"]) {
    const url = `https://en.wikipedia.org/wiki/${title.replaceAll(" ", "_")}`;
    const { rows } = await app.sql.query<{ id: string }>(
      `insert into public.content_entities(user_id,type,metadata,lifecycle_status,updated_at)
       values ($1,'web',$2::jsonb,'indexing-done',$3) returning id`,
      [app.first.user.id, JSON.stringify({ title, url }), PAGE_UPDATED_AT],
    );
    await app.sql.query(
      "insert into public.user_content_entities(user_id,content_id) values ($1,$2)",
      [app.first.user.id, rows[0].id],
    );
  }
}

/** The plugin with a stand-in for the Obsidian app and its data file. */
export function createTestPlugin(data: unknown = {}) {
  const vault = createTestVault();
  const workspaceEvents = new Set<EventRef>();
  const leaves: WorkspaceLeaf[] = [];
  const detachedLeaves: WorkspaceLeaf[] = [];
  const secrets = new Map<string, string>();
  let savedData = data;
  let createView: ((leaf: WorkspaceLeaf) => MemexSidebarView) | null = null;

  const plugin = new MemexObsidianPlugin();
  plugin.app = {
    vault: vault.vault,
    workspace: {
      on: () => {
        const ref: EventRef = {};
        workspaceEvents.add(ref);
        return ref;
      },
      offref: (ref) => {
        workspaceEvents.delete(ref);
      },
      onLayoutReady: () => undefined,
      getLeavesOfType: () => leaves,
      getRightLeaf: () => null,
      getLeaf: () => null,
      revealLeaf: async () => undefined,
    },
    secretStorage: {
      getSecret: (id) => secrets.get(id) ?? null,
      setSecret: (id, value) => {
        secrets.set(id, value);
      },
      listSecrets: () => [...secrets.keys()],
    },
  };
  plugin.manifest = {
    id: "memex",
    dir: ".obsidian/plugins/memex",
    name: "Memex",
    version: "1.0.0",
  };
  plugin.loadData = async () => savedData;
  plugin.saveData = async (next: unknown) => {
    savedData = structuredClone(next);
  };
  plugin.registerView = (_type, factory) => {
    createView = factory as NonNullable<typeof createView>;
  };
  onTestFinished(() => plugin.onunload());

  return {
    plugin,
    vault,
    workspaceEvents,
    detachedLeaves,
    /** The import settings in the data file of the plugin. */
    savedImport: () => (savedData as MemexObsidianSettings).pullImport,
    addLeaf: () => {
      const leaf: WorkspaceLeaf = {
        view: {
          contentEl: document.createElement("div"),
          getViewType: () => "memex-sidebar",
        },
        setViewState: async () => undefined,
        detach: () => {
          detachedLeaves.push(leaf);
        },
      };
      leaves.push(leaf);
    },
    createPane: () => {
      if (createView == null) throw new Error("The plugin has no view.");
      const pane = createView({} as WorkspaceLeaf);
      pane.contentEl = document.createElement("div");
      document.body.append(pane.contentEl);
      return pane;
    },
  };
}
