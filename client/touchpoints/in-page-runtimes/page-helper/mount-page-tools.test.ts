// @vitest-environment happy-dom
import type { DetachedWindowAPI } from "happy-dom";
import { expect, it, vi } from "vitest";
import { buildTestUser } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { renderCapturedShortsDom } from "@/features/youtube/ui/test-captured-shorts-dom";
import { CallbackErrorHandlingService } from "@/features/error-handling/services/callback-error-handling-service";
import { toModule } from "@/features/mobile-sidebar-page/utils/page-bridge/scoped-module-sanitizers";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import type { MobilePageHelperHost } from "./bridge";
import { mountPageHelperTools } from "./mount-page-tools";

declare const happyDOM: DetachedWindowAPI;

type Options = Parameters<typeof mountPageHelperTools>[0];

/** Starts the page tools on an empty page, and records what the owner sees. */
function startTools(changes: {
  isCurrent?: Options["isCurrent"];
  attachPageTools?: MobilePageHelperHost["attachPageTools"];
  onMount?: Options["onMount"];
  transport?: Options["transport"];
}) {
  const steps: string[] = [];
  let tools: Parameters<Options["onMount"]>[0] | undefined;
  const started = mountPageHelperTools({
    transport: changes.transport ?? new DirectRpcTransport(),
    errorHandling: new CallbackErrorHandlingService({
      report: ({ context }) => steps.push(`report ${context}`),
    }),
    pageHelperHost: {
      attachPageTools:
        changes.attachPageTools ??
        (() => {
          steps.push("attach");
          return () => steps.push("detach");
        }),
      firstStateApplied: Promise.resolve(),
      cleanup: () => {},
    },
    baseUrl: "https://memex.garden",
    tabId: 1,
    renderMode: "viewer-frame",
    createMount: () => {
      const host = document.createElement("div");
      const shadow = host.attachShadow({ mode: "open" });
      const container = document.createElement("div");
      shadow.append(container);
      document.body.append(host);
      steps.push("mount");
      return { host, shadow, container };
    },
    removeMount: (mount) => {
      steps.push(`remove with ${mount.container.childElementCount} children`);
      mount.host.remove();
    },
    isCurrent: changes.isCurrent ?? (() => true),
    onMount: (mounted) => {
      tools = mounted;
      changes.onMount?.(mounted);
    },
    unmountContentScript: () => {},
  });
  return { steps, started, getTools: () => tools };
}

it("removes the page tools once after they started", async () => {
  const { steps, started, getTools } = startTools({});
  await started;
  expect(steps).toEqual(["mount", "attach"]);

  await Promise.all([getTools()?.cleanup(), getTools()?.cleanup()]);

  expect(steps.slice(2)).toEqual(["detach", "remove with 0 children"]);
  expect(document.body.childElementCount).toBe(0);
}, 30_000);

it("removes the page tools when the page does not accept them", async () => {
  const { steps, started } = startTools({
    attachPageTools: () => {
      throw new Error("The page changed");
    },
  });

  await expect(started).rejects.toThrow("The page changed");

  expect(steps).toEqual(["mount", "remove with 0 children"]);
}, 30_000);

it("does not attach page tools that their owner removed during the start", async () => {
  const { steps, started, getTools } = startTools({
    onMount: (tools) => void tools.cleanup(),
  });
  await started.catch(() => undefined);
  await getTools()?.cleanup();

  expect(steps).toEqual(["mount", "remove with 0 children"]);
}, 30_000);

it("mounts nothing for a page that is gone", async () => {
  const { steps, started, getTools } = startTools({ isCurrent: () => false });
  await started;

  expect(steps).toEqual([]);
  expect(getTools()).toBeUndefined();
}, 30_000);

it("stops a save when the account in the state of the page changes", async () => {
  happyDOM.setURL("https://www.youtube.com/shorts/qO_k1cFiMBM");
  renderCapturedShortsDom();
  const asked = Promise.withResolvers<void>();
  const settings = Promise.withResolvers<null>();
  const saves: unknown[] = [];
  const transport = new DirectRpcTransport();
  transport.register(
    "settings",
    toModule({
      getSettingsForSettingsRoute: () => {
        asked.resolve();
        return settings.promise;
      },
    }),
  );
  transport.register(
    "pageInteractions",
    toModule({
      saveYoutubeShortFromFeed: async (params: unknown) => {
        saves.push(params);
        return { processingRequestId: crypto.randomUUID() };
      },
    }),
  );
  const { steps, started, getTools } = startTools({ transport });
  await started;
  const { globalLogic, cleanup } = getTools()!;
  globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "user-1" }));
  document.getElementById("shorts-like-btn")!.click();
  await asked.promise;

  globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "user-2" }));
  settings.resolve(null);

  await vi.waitFor(() =>
    expect(saves.length + steps.length).toBeGreaterThan(2),
  );
  expect(saves).toEqual([]);
  expect(steps).toContain("report cs-youtube-short-save");
  await cleanup();
}, 30_000);
