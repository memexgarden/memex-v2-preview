import { vi } from "vitest";
import { serveContentSaves } from "@/features/global-ui-state/ui/test-fixtures/content-save-server";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { SaveOutboxStorageInterface } from "@/features/save-outbox/storage/types";

/** The real image Logic, with the files that the server has. */
export async function createTestImageSupportBackground(
  saveOutbox?: SaveOutboxStorageInterface,
) {
  const app = await setupSharedReadApp();
  if (saveOutbox) Object.assign(app.storage, { saveOutbox });
  const server = serveContentSaves(app);
  const captureError = vi
    .spyOn(app.services.errorHandling, "captureError")
    .mockReturnValue(undefined);
  return {
    logic: app.modules.imageSupport,
    captureError,
    files: server.files,
    pathOf: (imageId: string) => `images/${app.first.user.id}/${imageId}`,
    /** An upload of only the file must not add content to the library. */
    savedTypes: () => server.savedTypes(app.first.user.id),
    holdUpload: () => server.holdRequest("upload-image"),
  };
}
