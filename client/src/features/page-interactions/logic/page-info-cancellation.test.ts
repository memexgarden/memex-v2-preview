import { expect, it } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";

const PAGES = "content_entities";

/** A lookup of a page that nobody has saved, and a hold on its database reads. */
async function setup() {
  const app = await setupSharedReadApp();
  const caller = new AbortController();
  const { pageInteractions } = (
    app.bgModules as RemoteClient<(typeof app)["bgModules"]>
  )({ signal: caller.signal });
  const externalId = `https://example.com/${crypto.randomUUID()}`;
  app.paths.length = 0;

  /** Holds the answer of the page read with this number. */
  const holdPageRead = async (number: number) => {
    let gate = app.holdNext(PAGES);
    for (let passed = 1; passed < number; passed += 1) {
      await gate.reached;
      const next = app.holdNext(PAGES);
      gate.release();
      gate = next;
    }
    return { ...gate, request: await gate.reached };
  };
  return {
    ...app,
    caller,
    holdPageRead,
    readInfo: () =>
      pageInteractions.getContentInfoByExternalId({
        externalId,
        normalizedUrl: externalId,
      }),
  };
}

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 20));

it("calls a page that nobody has saved unsaved", async () => {
  const { paths, readInfo } = await setup();

  await expect(readInfo()).resolves.toEqual({ page: null, unsaved: true });
  expect(paths).toEqual([PAGES, PAGES, PAGES]);
});

it("starts no read for a caller that has already left", async () => {
  const { caller, paths, readInfo } = await setup();
  caller.abort();

  await expect(readInfo()).rejects.toBe(caller.signal.reason);
  await nextTask();
  expect(paths).toEqual([]);
});

it.each([
  ["library lookup", 1],
  ["alias lookup", 2],
  ["page lookup", 3],
])(
  "does not answer 'unsaved' when the caller leaves during the %s",
  async (_name, number) => {
    const { caller, holdPageRead, paths, readInfo } = await setup();
    const held = holdPageRead(number);
    const result = readInfo();
    const { request, release } = await held;
    caller.abort();

    await expect(result).rejects.toBe(caller.signal.reason);
    expect(request.signal.aborted).toBe(true);
    release();
    await nextTask();
    expect(paths).toHaveLength(number);
  },
);

it("does not answer 'unsaved' when the module closes", async () => {
  const { holdPageRead, modules, readInfo } = await setup();
  const held = holdPageRead(1);
  const result = expect(readInfo()).rejects.toMatchObject({
    name: "AbortError",
  });
  const { request } = await held;
  await modules.pageInteractions.cleanup();

  await result;
  expect(request.signal.aborted).toBe(true);
});
