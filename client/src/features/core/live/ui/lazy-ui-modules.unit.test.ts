// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import {
  lazyMemexStaticContent,
  preloadResultCardModulesInBackground,
} from "./lazy-ui-modules";

afterEach(() => vi.restoreAllMocks());

function startPreload(isBusy?: () => boolean) {
  const loading = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<never>();
  vi.spyOn(lazyMemexStaticContent, "load").mockImplementation(() => {
    loading.resolve();
    return reply.promise;
  });
  const owner = new AbortController();
  const errors: { error: unknown; context: string }[] = [];
  const done = preloadResultCardModulesInBackground({
    signal: owner.signal,
    deviceInfo: { isTouchDevice: false } as never,
    isBusy,
    onError: (error, context) => {
      errors.push({ error, context });
      owner.abort();
    },
  });
  return { loading: loading.promise, reply, owner, errors, done };
}

it("reports a module that cannot load", async () => {
  const { loading, reply, errors, done } = startPreload();
  await loading;
  const error = new Error("The chunk is gone");
  reply.reject(error);
  await done;
  expect(errors).toEqual([
    { error, context: "result-card:preload-static-content" },
  ]);
});

it("reports nothing for a load that fails after the owner closed", async () => {
  const { loading, reply, owner, errors, done } = startPreload();
  await loading;
  owner.abort();
  reply.reject(new Error("The chunk is gone"));
  await done;
  await new Promise((resolve) => setTimeout(resolve));
  expect(errors).toEqual([]);
});

it("reports an unexpected error of the preload itself", async () => {
  const error = new Error("The view state is broken");
  const { errors, done } = startPreload(() => {
    throw error;
  });
  await done;
  expect(errors).toEqual([{ error, context: "result-card:preload" }]);
});
