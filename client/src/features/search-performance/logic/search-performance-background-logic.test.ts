import { expect, it, vi } from "vitest";
import type { SearchPerformanceEvent } from "@app/common/features/search-performance/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

it("sends what waits during a failed batch in the same flush and reports the failure one time", async () => {
  const { modules, storage, services, second, switchTo } =
    await setupSharedReadApp();
  const { searchPerformance } = modules;
  const { auth } = services;
  auth.getCurrentUserWithAccessToken = async () => {
    const user = await auth.getCurrentUser();
    const session = await auth.getCurrentSession();
    return user && session
      ? { ...user, accessToken: session.accessToken }
      : null;
  };
  await searchPerformance.initialize();
  const captured = vi.spyOn(services.errorHandling, "captureError");
  const firstBatch = Promise.withResolvers<void>();
  const sent: number[] = [];
  vi.spyOn(
    storage.searchPerformance,
    "recordSearchPerformanceEvents",
  ).mockImplementation(async ({ events }) => {
    sent.push(events.length);
    if (sent.length === 1) await firstBatch.promise;
  });
  const record = () =>
    searchPerformance.recordSearchPerformanceEvent({
      id: crypto.randomUUID(),
    } as SearchPerformanceEvent);

  await Promise.all(Array.from({ length: 20 }, record));
  await expect.poll(() => sent).toEqual([20]);
  await record();
  firstBatch.reject(new Error("Server unavailable"));
  await expect.poll(() => sent).toEqual([20, 1]);

  // The events of an account do not go out with the token of the next one.
  await record();
  await switchTo(second);
  await searchPerformance.cleanup();
  expect(sent).toEqual([20, 1]);
  expect(captured).toHaveBeenCalledOnce();
}, 30_000);
