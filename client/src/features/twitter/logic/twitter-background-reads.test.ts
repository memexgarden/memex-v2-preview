import { expect, it, onTestFinished, vi } from "vitest";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";

const POST_ID = "2042103584301420545";

it("does not submit a post lookup after its reader leaves", async () => {
  const { cloud, first, holdNext, modules, storage } =
    await setupSharedReadApp();
  const transport = new DirectRpcTransport();
  const unregister = createRpcServer(transport, { twitter: modules.twitter });
  onTestFinished(() => {
    unregister();
    transport.destroy();
  });
  const { twitter } =
    createRpcClient<BackgroundModuleRemoteInterfaces>(transport);
  const submit = vi.fn(async () => null);
  cloud.setMockResponse("fetch-tweet", submit);

  await twitter.fetchTweetById(POST_ID);
  expect(submit).toHaveBeenCalledOnce();

  const gate = holdNext("content_entities");
  const reader = new AbortController();
  const lookup = Promise.allSettled([
    twitter.fetchTweetById(POST_ID, { signal: reader.signal }),
  ]);
  await gate.reached;
  reader.abort();
  gate.release();
  expect((await lookup)[0].status).toBe("rejected");
  // The released read has finished when a later read has its result.
  await storage.pageInteractions.getContentEntityByExternalId(
    POST_ID,
    first.user.id,
  );
  expect(submit).toHaveBeenCalledOnce();
});
