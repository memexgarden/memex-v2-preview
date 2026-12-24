import { vi } from "vitest";
import { serveContentSaves } from "@/features/global-ui-state/ui/test-fixtures/content-save-server";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { SaveOutboxStorageInterface } from "@/features/save-outbox/storage/types";

/** The real image Logic. `images` reads the uploads that the database has. */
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
    holdUpload: () => server.holdRequest("upload-image"),
    images: async () => {
      const rows = await server.saved(app.first.user.id);
      return rows.map(({ metadata }) => metadata);
    },
  };
}
