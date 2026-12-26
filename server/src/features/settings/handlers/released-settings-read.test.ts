import { expect, it, onTestFinished } from "vitest";
import { createBackendStorage } from "../../core/live/backend-storage";
import { openObjectStorage } from "../../core/live/object-storage";
import { createTestBackend } from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import { createTestBackendServices } from "../../core/tests/test-services";
import { createTestBackendWorkflows } from "../../core/tests/test-workflows";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { QdrantSearchStorage } from "../../search/storage/qdrant-search-storage";
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";
import {
  getCurrentUserSettings,
  getCurrentUserSettingsOptions,
} from "./get-current-user-settings";

const MODEL_DETAILS = /\/rpc\/memex_get_openrouter_shortlist_details$/;

it("stops the settings read when the caller leaves, and answers a caller that stays", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const { stack } = backend;
  const user = await backend.createUser();
  const open = () =>
    createCaller({
      backend,
      userId: user.id,
      buildDeps: (db) => {
        const storage = createBackendStorage({
          db,
          initDb: () => undefined,
          getServerTimestamp: Date.now,
          ...openObjectStorage({
            publicOrigin: stack.baseUrl,
            serviceKey: stack.serviceRoleKey,
            fetch,
          }),
          xSync: new XSyncStorage({ db, encryptionKey: "" }),
          searchQdrant: new QdrantSearchStorage({
            endpoint: stack.qdrantUrl,
            apiKey: stack.qdrantApiKey,
            collection: stack.qdrantCollection,
          }),
        });
        const services = createTestBackendServices({ db });
        const workflows = createTestBackendWorkflows({
          db,
          storage,
          services,
          getServerTimestamp: Date.now,
        });
        return { storage, services, ...workflows };
      },
    });
  const read = ({ call }: ReturnType<typeof open>) =>
    call(getCurrentUserSettings, {}, getCurrentUserSettingsOptions);

  const leaving = open();
  const left = await leaving.leaveDuringFirstAnswer(() => read(leaving));
  expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
  left.release();

  // A complete run takes longer than the rest of the released one.
  const staying = open();
  const { settings } = (await read(staying)) as {
    settings: { aiChat: { config: { selectedModelDetails: unknown } } };
  };
  expect(settings.aiChat.config.selectedModelDetails).toBeInstanceOf(Array);
  expect(staying.queries).toContainEqual(expect.stringMatching(MODEL_DETAILS));
  expect(leaving.queries).not.toContainEqual(
    expect.stringMatching(MODEL_DETAILS),
  );
});
