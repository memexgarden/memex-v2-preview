import { vi } from "vitest";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  setupSharedReadApp,
  runOnTestServer,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { SaveOutboxStorageInterface } from "@/features/save-outbox/storage/types";

runOnTestServer();

/** The real image Logic, with the files that the server has. */
export async function createTestImageSupportBackground(
  saveOutbox?: SaveOutboxStorageInterface,
) {
  const app = await setupSharedReadApp();
  if (saveOutbox) Object.assign(app.storage, { saveOutbox });
  const server = watchCloudCalls(app);
  const captureError = vi
    .spyOn(app.services.errorHandling, "captureError")
    .mockReturnValue(undefined);
  return {
    logic: app.modules.imageSupport,
    captureError,
    userId: app.first.user.id,
    files: () => server.storedFiles(app.first.user.id),
    filesOfNextAccount: () => server.storedFiles(app.second.user.id),
    signInNextAccount: () => app.switchTo(app.second),
    pathOf: (imageId: string) => `images/${app.first.user.id}/${imageId}`,
    /** An upload of only the file must not add content to the library. */
    savedTypes: () => server.savedTypes(app.first.user.id),
    holdUpload: () => server.holdRequest("upload-image"),
  };
}
