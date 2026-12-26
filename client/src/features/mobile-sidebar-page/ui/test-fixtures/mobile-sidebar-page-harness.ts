import { onTestFinished } from "vitest";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import { MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT } from "@app/common/features/mobile-browser/types";
import type {
  ContentEntity,
  ContentReferences,
} from "@app/common/features/page-interactions/types";
import type { UserDoc } from "@app/common/features/users/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { createMobileSidebarPageRuntime } from "@/features/core/live/create-mobile-sidebar-page-runtime";
import {
  buildTestUser,
  setupGlobalUILogicTest,
  type GlobalUIHarnessRemote,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { MobileSidebarLayout } from "../../types";
import { MobileSidebarPageLogic } from "../logic";

export const PAGE_URL = "https://news.example.com/story";

const RPC = "MEMEX_MOBILE_CONTENT_SCRIPT_RPC_";

type Message = Record<string, unknown> & { type: string };
type RpcResponse = { id: string; result?: unknown; error?: unknown };
type PageHelper = Record<string, (...args: never[]) => unknown>;

/** A signed-in user with enough credits to save. */
export function buildPayingUser(credits = 5_000_000): UserDoc {
  return buildTestUser({
    entitlements: {
      createdAt: 1,
      updatedAt: 1,
      status: "active",
      usageBalancePaygMicros: credits,
      usageBalanceSubscriptionMicros: 0,
    } as UsageEntitlement,
  });
}

export function noteReferences(entities: ContentEntity[]): ContentReferences {
  return {
    contentEntities: entities,
    tagEntities: [],
    rootReferenceIds: entities.map(({ id }) => id),
  };
}

export function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** Lets started requests, relayed messages and state pushes finish. */
export async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/**
 * The app between the two web views. It relays the RPC messages, sets the
 * document of a page message itself, and drops a message to the website view
 * whose document is gone.
 */
class FakeApp {
  /** What the sidebar view sent to the app itself. */
  readonly messages: Message[] = [];
  /** The state and UI events that reached the page. */
  readonly pageEvents: { event: string; args: unknown[] }[] = [];
  /** The calls of the sidebar view that reached the page helper. */
  readonly pageHelperCalls: { id: string; method: string; args: unknown[] }[] =
    [];
  readonly cancelledPageHelperCallIds: string[] = [];
  /** The page helper that the website view runs; a missing method hangs. */
  pageHelper: PageHelper = {
    applyParentStateUpdate: () => undefined,
    extractPageContent: () => ({
      cleanedHtml: "<p>Story</p>",
      innerText: "Story",
    }),
  };
  private documentKey: string | null = null;
  private readonly pageCalls = new Map<
    string,
    { resolve(value: unknown): void; reject(error: Error): void }
  >();
  private lastPageCallId: string | null = null;

  receive = (serialized: string): void => {
    const message = JSON.parse(serialized) as Message;
    if (!message.type.startsWith(RPC)) {
      this.messages.push(message);
      return;
    }
    if (message.documentKey !== this.documentKey) {
      return;
    }
    if (message.type === `${RPC}EVENT`) {
      this.pageEvents.push(message.event as { event: string; args: unknown[] });
    } else if (message.type === `${RPC}RESPONSE`) {
      this.settlePageCall(message.response as RpcResponse);
    } else if (message.type === `${RPC}CANCEL`) {
      this.cancelledPageHelperCallIds.push(message.id as string);
    } else {
      void this.answerSidebarCall(
        message.request as { id: string; methodName: string; args: unknown[] },
      );
    }
  };

  /** A native message to the sidebar view. */
  send(message: Message): void {
    const view = window as Window & typeof globalThis;
    view.dispatchEvent(
      new view.CustomEvent(MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT, {
        detail: message,
      }),
    );
  }

  openPage(params: {
    url: string | null;
    title?: string | null;
    documentKey: string;
  }): void {
    this.documentKey = params.documentKey;
    this.send({
      type: "MEMEX_MOBILE_SIDEBAR_PAGE_CONTEXT",
      context: { title: "Story", ...params },
    });
  }

  startPageHelper(): void {
    this.send({
      type: "MEMEX_MOBILE_SIDEBAR_PAGE_HELPER_READY",
      documentKey: this.documentKey,
    });
  }

  runCommand(action: string, options: Record<string, unknown> = {}): void {
    this.send({ type: "MEMEX_MOBILE_SIDEBAR_COMMAND", action, ...options });
  }

  /** A call from a script of the website view, through the relay. */
  callFromPage(
    moduleName: string,
    methodName: string,
    ...args: unknown[]
  ): Promise<unknown> {
    const id = generateUUID();
    this.lastPageCallId = id;
    return new Promise((resolve, reject) => {
      this.pageCalls.set(id, { resolve, reject });
      this.sendFromPage("REQUEST", {
        request: {
          type: "RPC_REQUEST",
          id,
          moduleName,
          methodName,
          args: JSON.parse(JSON.stringify(args)) as unknown[],
        },
      });
    });
  }

  /** The script of the website view no longer needs its last call. */
  cancelLastCallFromPage(): void {
    this.sendFromPage("CANCEL", { id: this.lastPageCallId });
  }

  emitFromPage(moduleName: string, event: string, payload: unknown): void {
    this.sendFromPage("EVENT", {
      event: { type: "RPC_EVENT", moduleName, event, args: [payload] },
    });
  }

  private sendFromPage(kind: string, content: Record<string, unknown>): void {
    this.send({
      type: `${RPC}${kind}`,
      ...content,
      documentKey: this.documentKey,
    });
  }

  private settlePageCall(response: RpcResponse): void {
    const call = this.pageCalls.get(response.id);
    this.pageCalls.delete(response.id);
    if (response.error) {
      const { message } = response.error as { message?: string };
      call?.reject(new Error(message ?? String(response.error)));
    } else {
      call?.resolve(response.result);
    }
  }

  private async answerSidebarCall(request: {
    id: string;
    methodName: string;
    args: unknown[];
  }): Promise<void> {
    const documentKey = this.documentKey;
    this.pageHelperCalls.push({
      id: request.id,
      method: request.methodName,
      args: request.args,
    });
    const method = this.pageHelper[request.methodName];
    if (!method) return;
    const result = await method(...(request.args as never[]));
    this.send({
      type: `${RPC}RESPONSE`,
      response: { type: "RPC_RESPONSE", id: request.id, result },
      documentKey,
    });
  }
}

/**
 * The sidebar view with its real global Logic and native transport, next to
 * a website view behind the fake app. The page is not in the library and has
 * no notes, unless `remote` gives another answer.
 */
export async function openMobileSidebar(
  options: {
    layout?: MobileSidebarLayout;
    /** Null starts signed out. */
    user?: UserDoc | null;
    remote?: GlobalUIHarnessRemote;
  } = {},
) {
  const user = options.user === undefined ? buildPayingUser() : options.user;
  const harness = await setupGlobalUILogicTest({
    ...(user ? { initialUser: user } : {}),
    remote: {
      ...options.remote,
      pageInteractions: {
        getContentInfoByExternalId: async () => ({ page: null, unsaved: true }),
        getReferencesForContentId: async () => noteReferences([]),
        ...options.remote?.pageInteractions,
      },
    },
  });
  return openSidebarView(harness, options.layout);
}

/** The sidebar view on an app that already runs. */
export async function openSidebarView<
  App extends Pick<
    Awaited<ReturnType<typeof setupGlobalUILogicTest>>,
    "globalLogic" | "bgModules" | "capturedErrors"
  >,
>(harness: App, layout: MobileSidebarLayout = "overlay") {
  const { globalLogic } = harness;
  const events: ExtUIEvent[] = [];
  globalLogic.events.listen((event) => {
    events.push(event as ExtUIEvent);
  });

  const app = new FakeApp();
  const viewWindow = window as Window & {
    ReactNativeWebView?: { postMessage(message: string): void };
  };
  viewWindow.ReactNativeWebView = { postMessage: app.receive };
  const logic = new MobileSidebarPageLogic({
    context: {
      globalLogic,
      bgModules: harness.bgModules,
      events: globalLogic.events,
    } as unknown as OptionsContextType,
    layout,
    window,
    runtime: createMobileSidebarPageRuntime(window),
  });
  await logic.initialize();
  onTestFinished(async () => {
    await logic.cleanup();
    delete viewWindow.ReactNativeWebView;
  });

  /** The sidebar's code loaded and reports its surface. */
  const mountSidebar = async (isVisible = false) => {
    logic.handleSidebarPanelChange({ isVisible, widthPx: 380 });
    await settle();
  };
  const panelRequests = () =>
    app.messages.flatMap((message) =>
      message.type === "MEMEX_MOBILE_SIDEBAR_PANEL" ? [message.request] : [],
    );
  /** The reports to error tracking, as `context: message`. */
  const reports = () =>
    harness.capturedErrors.flatMap((event) =>
      event.type === "captureError"
        ? [
            `${event.options?.context}: ${(event.error as { message?: string }).message}`,
          ]
        : [],
    );
  return {
    ...harness,
    app,
    events,
    logic,
    mountSidebar,
    panelRequests,
    reports,
  };
}

/** Opens a page in the website view and waits until its scope resolved. */
export async function openResolvedPage(
  sidebar: Awaited<ReturnType<typeof openMobileSidebar>>,
  url = PAGE_URL,
): Promise<string> {
  sidebar.app.openPage({ url, documentKey: "document-1" });
  await settle();
  const pageId = sidebar.globalLogic.state.currentContentEntity;
  if (!pageId) throw new Error("The page did not resolve");
  return pageId;
}
