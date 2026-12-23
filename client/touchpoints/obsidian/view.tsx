import { Effect, Scope } from "effect";
import { ItemView, WorkspaceLeaf } from "obsidian";
import { ObsidianResourceScope } from "./obsidian-resource-scope";
import type { ObsidianRuntime } from "./runtime";
import type { ObsidianSidebarSessionCache } from "./sidebar-session-cache";
import {
  OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
  type MemexSidebarHostMessage,
} from "@/features/obsidian/utils/sidebar-iframe-bridge";

export const MEMEX_OBSIDIAN_VIEW_TYPE = "memex-sidebar";

export class MemexSidebarView extends ItemView {
  private readonly paneScope = new ObsidianResourceScope();

  constructor(
    leaf: WorkspaceLeaf,
    private readonly runtime: ObsidianRuntime,
    private readonly sidebarSessionCache: ObsidianSidebarSessionCache,
    private readonly pluginScope?: Scope.Scope,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return MEMEX_OBSIDIAN_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Memex Sidebar";
  }

  async onOpen(): Promise<void> {
    const scope = this.paneScope.open(this.pluginScope);
    await this.paneScope.runScoped(
      scope,
      Effect.gen({ self: this }, function* () {
        yield* this.runtime.ensureContextEffect();
        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => {
            this.sidebarSessionCache.dispose();
          }),
        );
        this.sidebarSessionCache.attach(this.contentEl);
      }),
    );
  }

  async onClose(): Promise<void> {
    await this.paneScope.close();
  }

  openSearchNotes(params: { contentEntityId: string; title: string }): void {
    const message: MemexSidebarHostMessage = {
      type: "memex:host:event",
      bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
      event: {
        type: "openSearchNotes",
        contentEntityId: params.contentEntityId,
        title: params.title,
      },
    };

    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ObsidianSidebarSessionCache.postMessage is an internal method, not window.postMessage, and takes only a message argument
    this.sidebarSessionCache.postMessage(message);
  }
}
