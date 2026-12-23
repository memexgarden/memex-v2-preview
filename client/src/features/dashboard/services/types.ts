import type { Effect } from "effect";
import type { WebMcpToolDefinition } from "@/features/webmcp/services/types";

export interface AppUpdateServiceInterface {
  isUpdateAvailable(signal?: AbortSignal): Effect.Effect<boolean, unknown>;
  /** Reloads the current URL into the deployed build. */
  reload(): Effect.Effect<void, unknown>;
}

export type DashboardInPageMcpHandlers = {
  search: (input: Record<string, unknown>) => Promise<unknown> | unknown;
  selectView: (input: Record<string, unknown>) => Promise<unknown> | unknown;
  openViews: () => Promise<unknown> | unknown;
  openSettings: () => Promise<unknown> | unknown;
};

export interface InPageMcpServiceDeps {
  document: Document;
  window: Window;
  handlers: DashboardInPageMcpHandlers;
}

export interface InPageMcpServiceInterface {
  /**
   * Serves the tools on the page. Returns the tools to register natively,
   * which is none when the browser has no native tool registration.
   */
  mount(): Promise<WebMcpToolDefinition[]>;
  unmount(): void;
}
