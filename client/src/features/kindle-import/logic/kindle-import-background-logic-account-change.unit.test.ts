import { expect, it } from "vitest";
import {
  LIBRARY_ROUTES,
  createKindleImportBackgroundLogic,
  notebookPayload,
  userSettingsWithKindle,
} from "./test-kindle-import-background-logic";

/** A first sync of "user-1" that waits for the answer of one request. */
async function setup(heldRequest: string, heldCall = 1) {
  const harness = createKindleImportBackgroundLogic({
    storedSettings: userSettingsWithKindle({ enabled: true }),
    fetchRoutes: { ...LIBRARY_ROUTES },
    enrichedBooks: [],
  });
  harness.browser.notebookResponses.push(notebookPayload());
  const { callFunction } = harness.deps.services.cloudFunctions;
  const answer = callFunction.getMockImplementation();
  if (!answer) throw new Error("The harness has no cloud function");
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let calls = 0;
  callFunction.mockImplementation(async (name, payload, options) => {
    if (name === heldRequest && ++calls === heldCall) {
      reached.resolve();
      await release.promise;
    }
    return answer(name, payload, options);
  });
  await harness.logic.initialize();
  const syncing = harness.logic.manualSync();
  await reached.promise;
  const settingsWrites = harness.setUserSettings.mock.calls.length;
  return {
    ...harness,
    callFunction,
    syncing,
    release: () => release.resolve(),
    laterSettingsWrites: () =>
      harness.setUserSettings.mock.calls.slice(settingsWrites),
  };
}

it.each([
  ["the book data", "enrich-kindle-clippings-books", 0],
  ["the books", "save-content-entity", 1],
])(
  "saves nothing in an account that signs in during the request for %s",
  async (_name, request, savedBatches) => {
    const sync = await setup(request);
    sync.signIn("user-2");
    sync.release();

    await expect(sync.syncing).rejects.toThrow("Your account changed.");
    expect(sync.savedBatches).toHaveLength(savedBatches);
    expect(sync.laterSettingsWrites()).toEqual([]);
    expect(sync.captureError).toHaveBeenCalledTimes(1);
    expect(sync.warn).not.toHaveBeenCalledWith(
      "Kindle import save attempt failed; retrying",
      expect.anything(),
    );
    expect(sync.logic.state).toMatchObject({
      isSyncing: false,
      settings: null,
    });
  },
);

it("does not store the result of a sync for an account that signs in during the last save", async () => {
  const sync = await setup("save-content-entity", 2);
  sync.signIn("user-2");
  sync.release();

  await expect(sync.syncing).rejects.toThrow("Your account changed.");
  expect(sync.savedBatches).toHaveLength(2);
  expect(sync.laterSettingsWrites()).toEqual([]);
  expect(sync.captureError).toHaveBeenCalledTimes(1);
});

it("sends each request of a sync with the session of its account", async () => {
  const sync = await setup("save-content-entity");
  sync.release();
  await sync.syncing;

  expect(
    sync.callFunction.mock.calls.map(([name, , options]) => [name, options]),
  ).toEqual([
    ["enrich-kindle-clippings-books", { accessToken: "token-user-1" }],
    ["save-content-entity", { accessToken: "token-user-1" }],
    ["save-content-entity", { accessToken: "token-user-1" }],
  ]);
});
