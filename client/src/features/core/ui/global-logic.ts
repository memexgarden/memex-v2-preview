import {
  Logic,
  type LogicPluginFactories,
} from "@app/common/features/core/logic/logic";
import type { App } from "../types.js";
import { globalPluginFactories, type GlobalPlugins } from "./global-plugins.js";

type GlobalState = Record<never, never>;

/**
 * The UI state that lives as long as the app. The React provider owns it. A
 * local Logic reads it through a plugin's `reader`.
 */
export class GlobalLogic extends Logic<App, GlobalState, never, GlobalPlugins> {
  /**
   * @param plugins Replaces the plugin list. Only tests give it, to add a
   * plugin that the real list does not have yet.
   */
  constructor(
    deps: App,
    plugins: LogicPluginFactories<App, GlobalPlugins> = globalPluginFactories,
  ) {
    super({ deps, initialState: {}, plugins });
  }

  protected override async onInitialize(): Promise<void> {
    let lastUserId = this.plugins.auth.state.userId;
    this.registerCleanup(
      this.plugins.auth.subscribe(() => {
        const { userId } = this.plugins.auth.state;
        if (userId === lastUserId) {
          return;
        }
        lastUserId = userId;
        this.resetData();
      }),
    );
  }

  /**
   * Forgets the data of every plugin but `auth`. It runs when the user
   * changes, and when an error boundary retries, so that a page does not
   * render the data that made it fail.
   */
  resetData(): void {
    for (const [name, plugin] of Object.entries(this.plugins)) {
      if (name !== "auth") {
        (plugin as unknown as { reset(): void }).reset();
      }
    }
  }
}
