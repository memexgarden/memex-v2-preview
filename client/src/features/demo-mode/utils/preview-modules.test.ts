import { expect, it, vi } from "vitest";
import {
  createRpcClient,
  createRpcServer,
  isAbortError,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { DemoShadowBackgroundLogic } from "../logic/demo-shadow-background-logic";
import { createPreviewLibraryModuleOverrides } from "./preview-modules";

it.each(["/picture.png", "/images/favicons/example.com"])(
  "ends the wait for the demo image %s when its reader closes",
  async (path) => {
    const app = await setupSharedReadApp();
    const requested = Promise.withResolvers<void>();
    // The server of the images never answers.
    vi.stubGlobal("fetch", () => {
      requested.resolve();
      return new Promise(() => undefined);
    });
    const transport = new DirectRpcTransport();
    createRpcServer(transport, { imageSupport: app.modules.imageSupport });
    const { imageSupport } = createPreviewLibraryModuleOverrides({
      modules: createRpcClient<BackgroundModuleRemoteInterfaces>(transport),
      ownerUserId: app.firstUser.id,
      store: {} as DemoShadowBackgroundLogic,
      previewLibrary: { entities: [], tags: [], assets: new Map() },
    });
    const reader = new AbortController();
    const ended = vi.fn();

    imageSupport!
      .fetchImage(
        { url: window.location.origin + path },
        { signal: reader.signal },
      )
      .catch(ended);
    await requested.promise;
    reader.abort();

    await vi.waitFor(() => expect(ended).toHaveBeenCalled());
    expect(isAbortError(ended.mock.lastCall?.[0])).toBe(true);
  },
  30_000,
);
