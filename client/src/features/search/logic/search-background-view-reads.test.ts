import { expect, it, onTestFinished, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { SearchBackgroundRemoteInterface } from "./types";

const LIST = "list_library_resources";

/** The real search module over RPC, with a cloud read that does not end. */
async function setupViewReads() {
  const app = await setupSharedReadApp();
  const started = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<unknown>();
  onTestFinished(() => answer.resolve({}));
  app.cloud.setMockResponse("get-view", async () => {
    started.resolve();
    return answer.promise;
  });
  const calls = vi.spyOn(app.cloud, "callFunction");
  const cloudSignal = () =>
    (
      calls.mock.calls.find(([name]) => name === "get-view")?.[2] as
        { signal?: AbortSignal } | undefined
    )?.signal;
  const search = app.bgModules
    .search as RemoteClient<SearchBackgroundRemoteInterface>;
  return { ...app, search, cloudSignal, cloudStarted: started.promise };
}

it("ends only the selected read and stops its cloud request", async () => {
  const { search, holdNext, cloudSignal, cloudStarted } =
    await setupViewReads();
  const gate = holdNext(LIST);
  const list = new AbortController();
  const get = new AbortController();
  const listing = search({ signal: list.signal }).listViews({});
  const reading = search({ signal: get.signal }).getView({ token: "shared" });
  await Promise.all([gate.reached, cloudStarted]);
  list.abort();
  await expect(listing).rejects.toBe(list.signal.reason);
  expect(cloudSignal()?.aborted).toBe(false);
  get.abort();
  await expect(reading).rejects.toBe(get.signal.reason);
  expect(cloudSignal()?.aborted).toBe(true);
});

it("stops a pending shared view on sign-out and removes its listener", async () => {
  const { search, services, cloudSignal, cloudStarted } =
    await setupViewReads();
  const listeners = new Set<(user: null) => void>();
  services.auth.onAuthStateChanged = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const reading = search.getView({ token: "shared" });
  const rejection = expect(reading).rejects.toMatchObject({
    errorCode: "ACCOUNT_CHANGED",
  });
  await cloudStarted;
  expect(listeners.size).toBe(1);
  for (const notify of listeners) notify(null);
  await rejection;
  expect(cloudSignal()?.aborted).toBe(true);
  expect(listeners.size).toBe(0);
});

it("releases a pending account lookup without starting a database read", async () => {
  const { search, services, paths } = await setupViewReads();
  const lookup = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const readUser = services.auth.getCurrentUser;
  services.auth.getCurrentUser = async () => {
    started.resolve();
    await lookup.promise;
    return readUser();
  };
  const caller = new AbortController();
  const reading = search({ signal: caller.signal }).listViews({});
  await started.promise;
  caller.abort();
  await expect(reading).rejects.toBe(caller.signal.reason);
  lookup.resolve();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(paths).not.toContain(LIST);
});

it("gives the caller the database error", async () => {
  const { search, holdNext } = await setupViewReads();
  const gate = holdNext(LIST);
  const rejection = expect(search.listViews({})).rejects.toThrow(
    "Database unavailable",
  );
  await gate.reached;
  gate.fail(new Error("Database unavailable"));
  await rejection;
});

it("discards an answer if the account changed during the read", async () => {
  const { search, holdNext, switchTo, second } = await setupViewReads();
  const gate = holdNext(LIST);
  const rejection = expect(search.listViews({})).rejects.toMatchObject({
    errorCode: "ACCOUNT_CHANGED",
  });
  await gate.reached;
  await switchTo(second);
  gate.release();
  await rejection;
});
